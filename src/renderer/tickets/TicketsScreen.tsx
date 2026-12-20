import { useEffect, useMemo, useRef, useState } from 'react'
import { PRIORITIES, PRIORITY_LABEL, STATUS_LABEL, parseTicketKey, type Ticket, type TicketStatus } from '../../shared/tickets'
import type { BaseRef, Worktree } from '../../shared/types'
import { useApp } from '../store'
import { blockersStamp } from './blockersModel'
import { LaunchPanel } from './LaunchPanel'
import { linearActive, refreshLinear, useLinear } from './linearStore'
import { SORT_KEYS, SORT_LABEL, defaultDir, filterRows, groupRows, mergeRows, shortDate, sortRows, syncLabel, type Filters, type Row as ListRow, type Sort, type SortKey } from './listModel'
import { preferredSort, rememberSort } from './sortPreference'
import { useTicketFilters, useTickets } from './ticketStore'

type Filter = 'all' | TicketStatus
const FILTERS: Filter[] = ['all', 'todo', 'in_progress', 'backlog']
const FILTERS_LINEAR: Filter[] = ['all', 'todo', 'in_progress', 'in_review', 'backlog']

/** What the screen and the launch panel read of the repo: its branches, its worktrees, its default base. */
export interface RepoRefs {
  /** Local and remote branches, remote ones as `origin/x`. */
  branches: string[]
  worktrees: Worktree[]
  defaultBase: BaseRef | null
}

const NO_REFS: RepoRefs = { branches: [], worktrees: [], defaultBase: null }

/** Read again whenever the tickets change: a launch changes both. */
export function useRepoRefs(repo: string, stamp: unknown): RepoRefs {
  const [state, setState] = useState<{ repo: string; refs: RepoRefs }>({ repo: '', refs: NO_REFS })
  useEffect(() => {
    if (!repo) return
    let live = true
    void Promise.all([
      window.canopy.codeBranches(repo).catch((): string[] => []),
      window.canopy.listWorktrees(repo).catch((): Worktree[] => []),
      window.canopy.defaultBase(repo).catch(() => null)
    ]).then(([branches, worktrees, defaultBase]) => { if (live) setState({ repo, refs: { branches, worktrees, defaultBase } }) })
    return () => { live = false }
  }, [repo, stamp])
  return state.repo === repo ? state.refs : NO_REFS
}

/**
 * Ids of the local tickets with an active blocker, read again whenever the tickets change. A failed read flags none:
 * the launch panel and main still check before a launch.
 */
export function useBlockedTickets(repo: string, stamp: unknown): Set<string> {
  const [state, setState] = useState<{ repo: string; ids: Set<string> }>({ repo: '', ids: new Set() })
  useEffect(() => {
    if (!repo) return
    let live = true
    window.canopy.blockedTickets(repo).then(
      (ids) => { if (live) setState({ repo, ids: new Set(ids) }) },
      () => { if (live) setState({ repo, ids: new Set() }) }
    )
    return () => { live = false }
  }, [repo, stamp])
  return state.repo === repo ? state.ids : EMPTY
}

const EMPTY = new Set<string>()

/** The worktree of the ticket's branch, if that branch is still a local one and its worktree still listed. */
export function linkedWorktree(t: Pick<Ticket, 'branch' | 'worktree'>, refs: RepoRefs): Worktree | null {
  if (!t.branch || !t.worktree || !refs.branches.includes(t.branch) || t.branch.startsWith('origin/')) return null
  return refs.worktrees.find((w) => w.path === t.worktree) ?? null
}

function StatusIcon({ status }: { status: TicketStatus }): React.JSX.Element {
  return <span className="status-icon" data-status={status} aria-hidden="true" />
}

const fullDate = (iso: string): string => {
  const t = Date.parse(iso)
  return Number.isNaN(t) ? '' : new Date(t).toLocaleString('fr-FR', { dateStyle: 'long', timeStyle: 'short' })
}

/** The column headers above the list; a click sorts by that column, a second one flips the direction. */
function ColumnHeaders({ sort, onSort }: { sort: Sort; onSort: (s: Sort) => void }): React.JSX.Element {
  const cell = (key: SortKey, className: string): React.JSX.Element => {
    const active = sort.key === key
    return (
      <span role="columnheader" className={className} aria-sort={active ? (sort.dir === 'asc' ? 'ascending' : 'descending') : 'none'}>
        <button className="column-sort" data-active={active}
          onClick={() => onSort(active ? { key, dir: sort.dir === 'asc' ? 'desc' : 'asc' } : { key, dir: defaultDir(key) })}>
          {SORT_LABEL[key]}{active && <span className="arrow" aria-hidden="true">{sort.dir === 'asc' ? '↑' : '↓'}</span>}
        </button>
      </span>
    )
  }
  return (
    <div className="ticket-columns" role="row">
      {cell('id', 'col-id')}
      {cell('title', 'col-title')}
      {cell('priority', 'col-priority')}
      {cell('updated', 'col-updated')}
      <span role="columnheader" className="col-action" aria-label="Action" />
    </div>
  )
}

function Row(props: {
  row: ListRow
  now: Date
  badge: boolean
  branch: string | undefined
  selected: boolean
  linked: Worktree | null
  onOpen: () => void
  onLaunch: () => void
  onOpenLinked: (w: Worktree) => void
}): React.JSX.Element {
  const { row, linked } = props
  return (
    <div className="ticket-row" role="row" aria-selected={props.selected} data-testid={row.source === 'local' ? `ticket-${row.id}` : `ticket-linear-${row.id}`} data-source={row.source} title="Ouvrir le ticket"
      tabIndex={0} onClick={props.onOpen}
      onKeyDown={(e) => {
        // Only the row itself: Enter on its Lancer or branch button must do what that button does.
        if (e.target !== e.currentTarget || (e.key !== 'Enter' && e.key !== ' ')) return
        e.preventDefault()
        props.onOpen()
      }}>
      <span role="cell" className="ticket-id mono" title={row.id}>{row.id}</span>
      <span role="cell" className="ticket-main">
        <span className="ticket-text">
          <span className="ticket-title" title={row.title}>{row.title}</span>
          {row.parent && <span className="ticket-parent mono" title={`Sous-ticket de ${row.parent}`}>↳ {row.parent}</span>}
        </span>
        {row.blocked && <span className="blocked-mark" title="Un ticket bloquant n’a pas encore de PR">bloqué</span>}
        {row.statusName && <span className="status-name">{row.statusName}</span>}
        {row.labels.map((l) => <span key={l} className="chip">{l}</span>)}
        {row.pending && <span className="pending-mark" title="Modifications pas encore envoyées à Linear">non envoyé</span>}
        {props.badge && <span className="source-badge" data-source={row.source}>{row.source === 'linear' ? 'Linear' : 'Local'}</span>}
      </span>
      <span role="cell" className="ticket-priority">{row.priority !== 'none' ? PRIORITY_LABEL[row.priority] : ''}</span>
      <span role="cell" className="ticket-updated" title={fullDate(row.updated)}>{shortDate(row.updated, props.now)}</span>
      <span role="cell" className="ticket-action">
      {linked
        ? (
          <button className="branch-link mono" title={`${props.branch}\nOuvrir ${linked.path} dans Sessions`}
            onClick={(e) => { e.stopPropagation(); props.onOpenLinked(linked) }}>{props.branch}</button>
        )
        : (
          <button className="launch-btn" onClick={(e) => { e.stopPropagation(); props.onLaunch() }}>
            <span className="play" aria-hidden="true">▶</span> Lancer
          </button>
        )}
      </span>
    </div>
  )
}

const DEPARTURE_TEXT = {
  reassigned: 'n’est plus assigné à toi',
  canceled: 'a été annulé',
  missing: 'est introuvable'
} as const

function SyncHeader(): React.JSX.Element {
  const repo = useApp((s) => s.repo)
  const list = useLinear((s) => s.list)
  const [now, setNow] = useState(() => new Date())
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 30_000)
    return () => clearInterval(t)
  }, [])
  const refresh = async (): Promise<void> => {
    if (!repo || busy) return
    setBusy(true)
    try { await refreshLinear() }
    finally { setBusy(false) }
  }
  const reconnect = (): void => {
    void window.canopy.linearConnect().then((connection) => useLinear.setState({ connection }), () => undefined)
  }
  return (
    <span className="sync-label" data-testid="linear-sync" data-error={list.error !== null || list.expired}>
      {list.expired
        ? <>Connexion Linear expirée — <button className="link" onClick={reconnect}>Reconnecter</button></>
        : syncLabel(list, now)}
      <button className="refresh" aria-label="Rafraîchir Linear" title="Rafraîchir" disabled={busy || list.expired} onClick={() => void refresh()}>⟳</button>
    </span>
  )
}

/** Screen 3: the repo's tickets by status, and the panel that launches the selected one. */
export function TicketsScreen(): React.JSX.Element {
  const repo = useApp((s) => s.repo)
  const selectedKey = useApp((s) => s.selectedTicket)
  const { entries, error, loaded } = useTickets()
  const connection = useLinear((s) => s.connection)
  const list = useLinear((s) => s.list)
  const pending = useLinear((s) => s.pending)
  const links = useLinear((s) => s.links)
  const linear = linearActive({ connection, list })
  const filters = useTicketFilters()
  const [doneOpen, setDoneOpen] = useState(false)
  const [sort, setSort] = useState<Sort>(preferredSort)
  const searchRef = useRef<HTMLInputElement>(null)
  // Only while this screen is mounted, and not from the menu: a menu ⌘F would take it from Monaco in Code.
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (!(e.metaKey && !e.shiftKey && !e.altKey && !e.ctrlKey && e.key.toLowerCase() === 'f')) return
      if (document.querySelector('[aria-modal="true"]')) return
      e.preventDefault()
      searchRef.current?.focus()
      searchRef.current?.select()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])
  const chooseSort = (s: Sort): void => { setSort(s); rememberSort(s) }
  // Read once per render: the dates only need to know the current year.
  const now = new Date()
  /** The ticket whose launch button must take the focus, numbered so a second click asks again. */
  const [focusReq, setFocusReq] = useState<{ id: string; seq: number } | null>(null)
  const refs = useRepoRefs(repo ?? '', entries)
  const blocked = useBlockedTickets(repo ?? '', useMemo(() => blockersStamp(entries), [entries]))

  const tickets = useMemo(() => entries.flatMap((e) => (e.kind === 'ticket' ? [e.ticket] : [])), [entries])
  const unreadable = entries.flatMap((e) => (e.kind === 'unreadable' ? [e] : []))
  const pendingIds = useMemo(() => new Set(pending.map((p) => p.id)), [pending])
  // Without a connection the screen is the local one: no Linear row, whatever a stale cache holds.
  const kept = useMemo(() => new Set(list.kept ?? []), [list.kept])
  const all = useMemo(() => mergeRows(entries, linear ? list.issues : [], pendingIds, kept, blocked), [entries, linear, list.issues, pendingIds, kept, blocked])
  const groups = useMemo(
    () => groupRows(sortRows(filterRows(all, linear ? filters : { ...filters, source: 'all', priority: 'all' }), sort)),
    [all, linear, filters, sort])
  const count = (f: Filter): number => (f === 'all' ? all.filter((r) => r.status !== 'done').length : all.filter((r) => r.status === f).length)
  const parsed = selectedKey ? parseTicketKey(selectedKey) : null
  const selected = parsed?.source === 'local' ? tickets.find((t) => t.id === parsed.id) ?? null : null
  const selectedIssue = parsed?.source === 'linear' ? list.issues.find((i) => i.id === parsed.id) ?? null : null

  const app = useApp.getState()
  const openLinked = (w: Worktree): void => {
    app.setWorktree(w.path)
    app.setView('sessions')
  }
  useEffect(() => { if (!linear && filters.status === 'in_review') useTicketFilters.setState({ status: 'all' }) }, [linear, filters.status])
  const set = (patch: Partial<Filters>): void => useTicketFilters.setState(patch)
  const tabs = linear ? FILTERS_LINEAR : FILTERS

  return (
    <div className="tickets-screen">
      <div className="tickets-main">
        <div className="tickets-head">
          <h1>Mes tickets</h1>
          <button className="primary new-ticket" onClick={() => app.setOpenTicket('new')}>+ Nouveau ticket</button>
          {linear && <SyncHeader />}
          <div className="segmented" role="tablist" aria-label="Filtrer les tickets">
            {tabs.map((f) => (
              <button key={f} role="tab" aria-selected={filters.status === f} onClick={() => set({ status: f })}>
                {f === 'all' ? 'Tous' : STATUS_LABEL[f]} · {count(f)}
              </button>
            ))}
          </div>
          <div className="filters-2">
            {linear && (
              <div className="filters-linear" data-testid="linear-filters">
                <div className="segmented" role="group" aria-label="Source">
                  {(['all', 'linear', 'local'] as const).map((s) => (
                    <button key={s} aria-pressed={filters.source === s} onClick={() => set({ source: s })}>
                      {s === 'all' ? 'Toutes sources' : s === 'linear' ? 'Linear' : 'Local'}
                    </button>
                  ))}
                </div>
                <select aria-label="Priorité" value={filters.priority} onChange={(e) => set({ priority: e.target.value as Filters['priority'] })}>
                  <option value="all">Priorité : toutes</option>
                  {PRIORITIES.map((p) => <option key={p} value={p}>{PRIORITY_LABEL[p]}</option>)}
                </select>
              </div>
            )}
            <input ref={searchRef} type="search" className="ticket-search" placeholder="Rechercher…  ⌘F" aria-label="Rechercher un ticket" value={filters.query}
              onChange={(e) => set({ query: e.target.value })}
              onKeyDown={(e) => { if (e.key === 'Escape') set({ query: '' }) }} />
            <div className="sort-control">
              <select aria-label="Trier par" value={sort.key} onChange={(e) => { const key = e.target.value as SortKey; chooseSort({ key, dir: defaultDir(key) }) }}>
                {SORT_KEYS.map((k) => <option key={k} value={k}>Trier par : {SORT_LABEL[k]}</option>)}
              </select>
              <button className="sort-dir" aria-label={sort.dir === 'asc' ? 'Passer en ordre décroissant' : 'Passer en ordre croissant'}
                title={sort.dir === 'asc' ? 'Ordre croissant — cliquer pour inverser' : 'Ordre décroissant — cliquer pour inverser'}
                onClick={() => chooseSort({ ...sort, dir: sort.dir === 'asc' ? 'desc' : 'asc' })}>{sort.dir === 'asc' ? '↑' : '↓'}</button>
            </div>
          </div>
        </div>
        <div className="tickets-list">
          {error && <p className="tickets-error" role="alert">Lecture des tickets impossible : {error}</p>}
          {unreadable.map((u) => (
            <p key={u.file} className="ticket-unreadable" role="status" title={u.error}>Fichier illisible : {u.file}</p>
          ))}
          {list.departures.map((d) => (
            <p key={d.id} className="departure-notice" role="status">
              <span>{d.id} {DEPARTURE_TEXT[d.reason]}</span>
              <button className="dismiss" aria-label={`Fermer l’avis ${d.id}`} onClick={() => void window.canopy.linearAckDepartures([d.id])}>×</button>
            </p>
          ))}
          {!loaded && <p className="tickets-empty">Chargement…</p>}
          {loaded && groups.length === 0 && !error && (
            <p className="tickets-empty">{all.length === 0 ? 'Aucun ticket pour l’instant.' : 'Aucun ticket dans ce filtre.'}</p>
          )}
          {groups.length > 0 && (
            <div role="table" aria-label="Tickets" className="ticket-table">
              <ColumnHeaders sort={sort} onSort={chooseSort} />
              {groups.map((g) => {
                const done = g.status === 'done'
                // A search hit must show: a collapsed group would hide it behind a count.
                const open = !done || doneOpen || filters.query.trim() !== ''
                return (
                  <section key={g.status} className="ticket-group" role="rowgroup" aria-label={STATUS_LABEL[g.status]}>
                    {/* A rowgroup may only hold rows: the heading gets a full-width row so table navigation reaches it. */}
                    <div role="row">
                      <div role="cell" aria-colspan={5}>
                        {done
                          ? (
                            <button className="group-head toggle" aria-expanded={open} onClick={() => setDoneOpen(!doneOpen)}>
                              <span className="chevron" aria-hidden="true">{open ? '▾' : '▸'}</span>
                              <StatusIcon status={g.status} />
                              <span className="name">{STATUS_LABEL[g.status]} · {g.rows.length}</span>
                            </button>
                          )
                          : (
                            <h3 className="group-head">
                              <StatusIcon status={g.status} />
                              <span className="name">{STATUS_LABEL[g.status]}</span>
                              <span className="n">{g.rows.length}</span>
                            </h3>
                          )}
                      </div>
                    </div>
                    {open && g.rows.map((r) => {
                      const link = r.source === 'linear' ? links[r.id] : tickets.find((t) => t.id === r.id)
                      return (
                        <Row key={r.key} row={r} now={now} badge={linear} branch={link?.branch} selected={r.key === selectedKey}
                          linked={link ? linkedWorktree(link, refs) : null}
                          onOpen={() => { app.setSelectedTicket(r.key); setFocusReq(null); app.setOpenTicket(r.key) }}
                          onLaunch={() => { app.setSelectedTicket(r.key); setFocusReq((q) => ({ id: r.key, seq: (q?.seq ?? 0) + 1 })) }}
                          onOpenLinked={openLinked} />
                      )
                    })}
                  </section>
                )
              })}
            </div>
          )}
        </div>
      </div>
      <aside className="launch-panel" aria-label="Lancement">
        {selected && repo
          ? <LaunchPanel key={`${repo}\0${selected.id}`} repo={repo} ticket={selected} refs={refs} focus={focusReq?.id === selectedKey ? focusReq.seq : 0} />
          : selectedIssue && repo
            ? <LaunchPanel key={`${repo}\0linear:${selectedIssue.id}`} repo={repo} issue={selectedIssue} refs={refs} focus={focusReq?.id === selectedKey ? focusReq.seq : 0} />
            : <p className="launch-empty">Clique sur « Lancer » à côté d’un ticket pour préparer son lancement.</p>}
      </aside>
    </div>
  )
}
