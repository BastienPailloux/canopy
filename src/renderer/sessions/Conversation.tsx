import { useVirtualizer } from '@tanstack/react-virtual'
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { type ConversationMatch, findMatches, locate, matchRanges } from './conversationSearch'
import { ConversationSearchBar } from './ConversationSearchBar'
import { Markdown } from './Markdown'
import { PermissionCard } from './PermissionCard'
import { pinnedLabel, pinnedUserIndex, workflowLabel } from './pinnedPrompt'
import { QuestionCard, questionsOf } from './QuestionCard'
import { interrupt, type SessionTab, useSessions } from './sessionStore'
import { followAfterScroll, followAfterWheel, stillFollowing } from './follow'
import { ToolCard } from './ToolCard'
import type { TranscriptItem } from './transcript'

const ESTIMATED_ROW_PX = 72
const OVERSCAN_ROWS = 8
const MATCH = 'conversation-match'
const MATCH_CURRENT = 'conversation-match-current'
/** Stands for the last occurrence, whatever arrives: a new query starts from the latest message. */
const LAST = Number.MAX_SAFE_INTEGER

interface SearchState { query: string; current: number; focusSeq: number }

// Chips (recording, PDF) are labels, not the message: the search does not see them either.
const SKIPPED = '.rec-chip, .doc-chips'

function textNodes(row: Element): Text[] {
  const nodes: Text[] = []
  const walker = document.createTreeWalker(row, NodeFilter.SHOW_TEXT, {
    acceptNode: (n) => (n.parentElement?.closest(SKIPPED) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT)
  })
  for (let n = walker.nextNode(); n; n = walker.nextNode()) nodes.push(n as Text)
  return nodes
}

function clearHighlights(): void {
  CSS.highlights.delete(MATCH)
  CSS.highlights.delete(MATCH_CURRENT)
}

/**
 * Highlights the query in the rows on screen, from their rendered text: the virtualized rows
 * off screen are not in the page. The current occurrence is the `nth` one of its row.
 */
function highlightRows(list: HTMLElement, items: TranscriptItem[], query: string, target: ConversationMatch | undefined): void {
  const all: Range[] = []
  const current: Range[] = []
  for (const row of list.querySelectorAll<HTMLElement>('[data-index]')) {
    const index = Number(row.dataset.index)
    const kind = items[index]?.kind
    if (kind !== 'user' && kind !== 'assistant') continue
    const nodes = textNodes(row)
    const lengths = nodes.map((n) => n.data.length)
    matchRanges(nodes.map((n) => n.data).join(''), query).forEach(([start, end], nth) => {
      const [a, oa] = locate(lengths, start)
      const [b, ob] = locate(lengths, end)
      const range = new Range()
      range.setStart(nodes[a], oa)
      range.setEnd(nodes[b], ob)
      if (target?.index === index && target.nth === nth) current.push(range)
      else all.push(range)
    })
  }
  CSS.highlights.set(MATCH, new Highlight(...all))
  CSS.highlights.set(MATCH_CURRENT, new Highlight(...current))
}

const Item = memo(function Item(props: { item: TranscriptItem; cwd: string; onInterrupt?: () => void }): React.JSX.Element {
  const { item, cwd, onInterrupt } = props
  switch (item.kind) {
    case 'user':
      return (
        <div className="msg-user" data-testid="user-message">
          {item.images.map((img, i) => <img key={i} alt="Image jointe" src={`data:${img.mediaType};base64,${img.base64}`} />)}
          {item.recordings?.map((r, i) => (
            <div key={i} className="rec-chip">
              <span className="rec-chip-label">Enregistrement</span>
              <span>{Math.round(r.durationMs / 1000)} s</span>
              <div className="rec-chip-frames" data-testid="user-recording">
                {r.frames.map((f, j) => <img key={j} alt="Image de l'enregistrement" src={`data:${f.mediaType};base64,${f.base64}`} />)}
              </div>
            </div>
          ))}
          {item.documents && (
            <div className="doc-chips">
              {item.documents.map((d, i) => (
                <span key={i} className="doc-chip" title={d.name}>
                  <span className="doc-chip-kind">PDF</span>
                  <span className="doc-chip-name">{d.name}</span>
                </span>
              ))}
            </div>
          )}
          {item.workflow
            ? (
              <details className="msg-workflow" data-testid="workflow-message">
                <summary>{workflowLabel(item.workflow)}</summary>
                <div className="msg-workflow-prompt">{item.text}</div>
              </details>
            )
            : item.text}
        </div>
      )
    case 'assistant':
      return <div className="msg-assistant" data-testid="assistant-message"><Markdown text={item.text} /></div>
    case 'tool':
      return <ToolCard item={item} cwd={cwd} onInterrupt={onInterrupt} />
    case 'notice':
      return <p className="msg-notice" data-testid="notice">{item.text}</p>
  }
})

function PendingRequests(props: { localId?: string }): React.JSX.Element | null {
  const { localId } = props
  const permissions = useSessions((s) => s.permissions)
  const mine = permissions.filter((p) => p.localId === localId)
  if (!localId || mine.length === 0) return null
  return (
    <div className="pending">
      {mine.map((p) => {
        const questions = p.toolName === 'AskUserQuestion' ? questionsOf(p.input) : null
        return questions
          ? <QuestionCard key={p.requestId} request={p} questions={questions} />
          : <PermissionCard key={p.requestId} request={p} />
      })}
    </div>
  )
}

export function Conversation(props: { tab: SessionTab }): React.JSX.Element {
  const { tab } = props
  const { items } = tab.transcript
  const scroller = useRef<HTMLDivElement>(null)
  const list = useRef<HTMLDivElement>(null)
  const following = useRef(true)
  /** Where the last follow left the scroll. */
  const autoTop = useRef<number | undefined>(undefined)
  /** The scroll at the last scroll event, to tell a scroll down from a scroll up. */
  const lastTop = useRef(0)
  const [pinned, setPinned] = useState<number>()
  const rows = useVirtualizer({
    count: items.length,
    getScrollElement: () => scroller.current,
    estimateSize: () => ESTIMATED_ROW_PX,
    overscan: OVERSCAN_ROWS,
    // The list's top padding: without it, scrolling to a row stops short and shows the one before.
    scrollMargin: list.current?.offsetTop ?? 0
  })
  const total = rows.getTotalSize()
  const onInterrupt = useCallback(() => interrupt(tab.id), [tab.id])
  const [search, setSearch] = useState<SearchState | null>(null)
  const query = search?.query ?? ''
  const matches = useMemo(() => (search ? findMatches(items, query) : []), [items, query, search !== null])
  const currentIndex = matches.length ? Math.min(search?.current ?? 0, matches.length - 1) : -1
  const target = currentIndex >= 0 ? matches[currentIndex] : undefined

  // Only while Sessions is shown, and not from the menu: a menu ⌘F would take it from Monaco in Code.
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (!(e.metaKey && !e.shiftKey && !e.altKey && !e.ctrlKey && e.key.toLowerCase() === 'f')) return
      if (document.querySelector('[aria-modal="true"]')) return
      e.preventDefault()
      setSearch((s) => ({ query: s?.query ?? '', current: s?.current ?? LAST, focusSeq: (s?.focusSeq ?? 0) + 1 }))
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  useLayoutEffect(() => {
    const el = scroller.current
    if (!el) return
    following.current = stillFollowing(following.current, el, autoTop.current)
    if (!following.current) return
    el.scrollTop = el.scrollHeight
    autoTop.current = el.scrollTop
  })

  const onScroll = (): void => {
    const el = scroller.current
    if (!el) return
    following.current = followAfterScroll(following.current, el, lastTop.current)
    lastTop.current = el.scrollTop
    // The rendered range may still be stale here, measurements are not.
    const row = rows.getVirtualItemForOffset(el.scrollTop)
    setPinned(row ? pinnedUserIndex(items, [row], el.scrollTop) : undefined)
  }

  // Brings the current occurrence on screen; the list stops following the end meanwhile.
  useEffect(() => {
    if (!target) return
    following.current = false
    rows.scrollToIndex(target.index, { align: 'center' })
  }, [target?.index, target?.nth, query])

  // After every render: scrolling and streaming mount other rows, whose text must be highlighted too.
  useEffect(() => {
    if (!search || !list.current || !matches.length) { clearHighlights(); return }
    highlightRows(list.current, items, query, target)
  })
  useEffect(() => clearHighlights, [])

  const step = (delta: 1 | -1): void => {
    if (!matches.length) return
    setSearch((s) => s && { ...s, current: (currentIndex + delta + matches.length) % matches.length })
  }
  const closeSearch = (): void => {
    setSearch(null)
    clearHighlights()
    document.getElementById('composer')?.focus()
  }
  const position = !search || !query.trim() ? null : matches.length ? `${currentIndex + 1} / ${matches.length}` : 'Aucun résultat'

  const onWheel = (event: React.WheelEvent): void => {
    const el = scroller.current
    if (el) following.current = followAfterWheel(following.current, event.deltaY, el)
  }

  const goToPinned = (): void => {
    if (pinned === undefined) return
    following.current = false
    rows.scrollToIndex(pinned, { align: 'start' })
  }

  const pinnedItem = pinned === undefined ? undefined : items[pinned]

  return (
    <>
      <div className="conversation" ref={scroller} onScroll={onScroll} onWheel={onWheel} data-testid="conversation">
        {search && (
          <ConversationSearchBar query={query} position={position} focusSeq={search.focusSeq}
            onQuery={(q) => setSearch((s) => s && { ...s, query: q, current: LAST })}
            onStep={step} onClose={closeSearch} />
        )}
        {/* Hidden while searching: both stick to the top right. */}
        {!search && pinnedItem?.kind === 'user' && (
          <div className="pinned-prompt-anchor">
            <button type="button" className="pinned-prompt" data-testid="pinned-prompt"
              title="Revenir à ce message" onClick={goToPinned}>
              {pinnedLabel(pinnedItem)}
            </button>
          </div>
        )}
        <div className="conversation-rows" ref={list} style={{ height: total }}>
          {rows.getVirtualItems().map((row) => {
            const item = items[row.index]
            const tight = item.kind === 'tool' && items[row.index + 1]?.kind === 'tool'
            return (
              <div key={row.key} ref={rows.measureElement} data-index={row.index} data-tight={tight}
                className="conversation-row" style={{ transform: `translateY(${row.start - rows.options.scrollMargin}px)` }}>
                <Item item={item} cwd={tab.cwd} onInterrupt={tab.localId ? onInterrupt : undefined} />
              </div>
            )
          })}
        </div>
      </div>
      <PendingRequests localId={tab.localId} />
    </>
  )
}
