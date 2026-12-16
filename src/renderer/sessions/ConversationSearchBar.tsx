import { useEffect, useRef } from 'react'

const Chevron = (props: { d: string }): React.JSX.Element => (
  <svg aria-hidden="true" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
    <path d={props.d} />
  </svg>
)

/**
 * The ⌘F bar over the conversation. `position` is "3 / 12", "Aucun résultat", or null while
 * the query is blank. `focusSeq` changes on each ⌘F so a second press selects the query again.
 */
export function ConversationSearchBar(props: {
  query: string
  onQuery: (query: string) => void
  position: string | null
  focusSeq: number
  onStep: (delta: 1 | -1) => void
  onClose: () => void
}): React.JSX.Element {
  const { query, onQuery, position, focusSeq, onStep, onClose } = props
  const input = useRef<HTMLInputElement>(null)
  useEffect(() => {
    input.current?.focus()
    input.current?.select()
  }, [focusSeq])
  const empty = position === null || !position.includes('/')

  return (
    <div className="conversation-search-anchor">
      {/* Escape on the whole bar: a click on a button moves the focus off the field. */}
      <div className="conversation-search" role="search"
        onKeyDown={(e) => { if (e.key === 'Escape') { e.preventDefault(); onClose() } }}>
        <input ref={input} type="text" aria-label="Rechercher dans la conversation" placeholder="Rechercher…"
          value={query} spellCheck={false}
          onChange={(e) => onQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') { e.preventDefault(); onStep(e.shiftKey ? -1 : 1) }
          }} />
        {position !== null && <span className="conversation-search-count" data-testid="conversation-search-count">{position}</span>}
        <button type="button" className="conversation-search-btn" aria-label="Précédent" title="Précédent (⇧↵)" disabled={empty} onClick={() => onStep(-1)}>
          <Chevron d="M18 15l-6-6-6 6" />
        </button>
        <button type="button" className="conversation-search-btn" aria-label="Suivant" title="Suivant (↵)" disabled={empty} onClick={() => onStep(1)}>
          <Chevron d="M6 9l6 6 6-6" />
        </button>
        <button type="button" className="conversation-search-btn" aria-label="Fermer la recherche" title="Fermer (Échap)" onClick={onClose}>
          <Chevron d="M18 6L6 18M6 6l12 12" />
        </button>
      </div>
    </div>
  )
}
