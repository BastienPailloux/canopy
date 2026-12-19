import { useEffect, useMemo, useRef, useState } from 'react'
import { blockerParts, PRIORITY_LABEL, ticketKey, type Blocker, type BlockersInfo, type LaunchTarget, type Ticket } from '../../shared/tickets'
import { useMockups } from '../mockups/mockupStore'
import { useApp } from '../store'
import { linearBranchName, type LinearIssue } from '../../shared/linear'
import { blockersStamp, forceConfirmText } from './blockersModel'
import { defaultBranchName, runLaunch, runLinearLaunch } from './launchFlow'
import { LaunchWhere } from './LaunchWhere'
import { useTickets } from './ticketStore'
import type { RepoRefs } from './TicketsScreen'

/** Where and how to launch `ticket`: a new worktree or a free existing one, the branch name, then one click. */
export function LaunchPanel(props: { repo: string; ticket?: Ticket; issue?: LinearIssue; refs: RepoRefs; focus: number }): React.JSX.Element {
  const { repo, refs } = props
  const ticket = props.ticket ?? props.issue
  if (!ticket) throw new Error('LaunchPanel: no ticket')
  const isLinear = props.issue !== undefined
  const [target, setTarget] = useState<LaunchTarget | null>(null)
  const [name, setName] = useState(() => (props.issue ? linearBranchName(props.issue) : defaultBranchName(ticket as Ticket)))
  const [startClaude, setStartClaude] = useState(true)
  const allMockups = useMockups((s) => s.list)
  // A mockup links a local ticket by its ID only: a Linear issue may carry the same ID (CAN-7), so it gets none.
  const mockups = useMemo(() => (isLinear ? [] : allMockups.filter((m) => m.ticket === ticket.id)), [allMockups, isLinear, ticket.id])
  const [joinMockups, setJoinMockups] = useState(true)
  const [inProgress, setInProgress] = useState(props.ticket !== undefined && props.ticket.status !== 'in_progress' && props.ticket.status !== 'in_review')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const launchBtn = useRef<HTMLButtonElement>(null)
  const inFlight = useRef(false)
  const branch = name.trim()
  const blockers = useBlockers(repo, props.ticket)
  const held = blockers.checking || blockers.active.length > 0
  const canLaunch = !busy && target !== null && !held
  const canForce = !busy && target !== null && !blockers.checking && blockers.active.length > 0

  const launch = async (force = false): Promise<void> => {
    if (!(force ? canForce : canLaunch) || !target || inFlight.current) return
    if (force && !window.confirm(forceConfirmText(ticket.id, blockers.active))) return
    inFlight.current = true
    setBusy(true)
    setError(null)
    try {
      if (isLinear) await runLinearLaunch(repo, { id: ticket.id, branch, target }, { startClaude })
      else {
        await runLaunch(repo, { id: ticket.id, branch, target, setInProgress: inProgress, ...(force ? { force } : {}) },
          { startClaude, mockups: joinMockups ? mockups : [] })
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
      setBusy(false)
      inFlight.current = false
    }
  }
  const latest = useRef(launch)
  latest.current = launch

  // ⌘↵ launches, unless a dialog is in front.
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.key !== 'Enter' || !(e.metaKey || e.ctrlKey) || document.querySelector('[aria-modal="true"]')) return
      e.preventDefault()
      void latest.current()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  // "Lancer" on a row: the button takes the focus once it can, once per request.
  const focused = useRef(0)
  useEffect(() => {
    if (props.focus === 0 || focused.current === props.focus || !canLaunch) return
    focused.current = props.focus
    launchBtn.current?.focus()
  }, [props.focus, canLaunch])

  const meta = [PRIORITY_LABEL[ticket.priority], ...ticket.labels].join(' · ')
  const openKey = ticketKey(isLinear ? 'linear' : 'local', ticket.id)
  return (
    <div className="launch">
      <div className="launch-ticket">
        <span className="ticket-id mono">{ticket.id}</span>
        <h2>{ticket.title}</h2>
        <span className="launch-meta">{meta}</span>
        <button className="link" onClick={() => useApp.getState().setOpenTicket(openKey)}>Voir et modifier le ticket</button>
      </div>

      {blockers.shown && <BlockersNote state={blockers} />}

      <LaunchWhere repo={repo} refs={refs} branch={name} onBranch={setName} onTarget={setTarget} stackOn={blockers.info?.stackOn?.branch} />

      <section className="launch-checks">
        <label className="check">
          <input type="checkbox" checked={startClaude} onChange={(e) => setStartClaude(e.target.checked)} />
          Démarrer Claude Code avec la description du ticket
        </label>
        {mockups.length > 0 && (
          <label className="check">
            <input type="checkbox" checked={joinMockups && startClaude} disabled={!startClaude} onChange={(e) => setJoinMockups(e.target.checked)} />
            Joindre les maquettes liées ({mockups.length})
          </label>
        )}
        {!isLinear && <label className="check">
          <input type="checkbox" checked={inProgress} onChange={(e) => setInProgress(e.target.checked)} />
          Passer le ticket « En cours »
        </label>}
      </section>

      {error && <p className="launch-error" role="alert">{error}</p>}

      <div className="launch-actions">
        <button ref={launchBtn} className="primary launch-go" disabled={!canLaunch} onClick={() => void launch()}>
          {busy ? 'Lancement…' : <>Lancer <span className="mono">{ticket.id}</span> <kbd>⌘↵</kbd></>}
        </button>
        {blockers.active.length > 0 && (
          <button className="secondary launch-force" disabled={!canForce} onClick={() => void launch(true)}>Lancer quand même</button>
        )}
      </div>
    </div>
  )
}

interface BlockersState {
  /** The ticket has blockers: the panel says what they are. */
  shown: boolean
  checking: boolean
  info: BlockersInfo | null
  /** Blockers that hold the launch; all of them, as unknown, when they could not be read. */
  active: Pick<Blocker, 'id' | 'reason'>[]
  error: string | null
}

const NONE: BlockersState = { shown: false, checking: false, info: null, active: [], error: null }

/** The blockers of a local ticket, read from main again when what decides them changes (a blocker launched, done…). */
function useBlockers(repo: string, ticket: Ticket | undefined): BlockersState {
  const entries = useTickets((s) => s.entries)
  const stamp = useMemo(() => blockersStamp(entries), [entries])
  const ids = ticket?.blockedBy ?? []
  // A result answers for these blockers in this state of the tickets: any change makes it stale until read again.
  const key = ids.length ? `${ids.join(',')}\0${stamp}` : ''
  const [state, setState] = useState<{ key: string; info: BlockersInfo | null; error: string | null } | null>(null)
  useEffect(() => {
    if (!ticket || key === '') return
    let live = true
    window.canopy.ticketBlockers(repo, ticket.id).then(
      (info) => { if (live) setState({ key, info, error: null }) },
      (e: unknown) => { if (live) setState({ key, info: null, error: e instanceof Error ? e.message : String(e) }) }
    )
    return () => { live = false }
  }, [repo, ticket?.id, key])
  if (!ticket || key === '') return NONE
  // Stale (other blockers, or a blocker changed since): checking again, launch held meanwhile.
  if (!state || state.key !== key) return { shown: true, checking: true, info: null, active: [], error: null }
  const active = state.info
    ? state.info.blockers.filter((b) => b.state === 'active')
    : ids.map((id) => ({ id, reason: 'unknown' as const }))
  return { shown: true, checking: false, info: state.info, active, error: state.error }
}

/** What holds the launch, each blocker's id a link to it; or, all lifted, where the launch stacks. */
function BlockersNote({ state }: { state: BlockersState }): React.JSX.Element {
  const open = (id: string): void => useApp.getState().setOpenTicket(ticketKey('local', id))
  const stack = state.info?.stackOn
  return (
    <section className="launch-blockers" aria-label="Bloquants" data-testid="launch-blockers">
      {state.checking && <p className="launch-muted">Vérification des bloquants…</p>}
      {state.error && <p className="launch-blocked">Bloquants illisibles : {state.error}</p>}
      {state.active.map((b) => {
        const [before, after] = blockerParts(b.reason)
        return (
          <p key={b.id} className="launch-blocked" role="alert">
            {before}<button className="link" onClick={() => open(b.id)}>{b.id}</button>{after}
          </p>
        )
      })}
      {!state.checking && state.active.length === 0 && (
        <p className="launch-muted">
          {stack
            ? <>Bloquants levés : la PR de {stack.ticket} est ouverte, le lancement part de <span className="mono">{stack.branch}</span>.</>
            : 'Bloquants levés.'}
        </p>
      )}
    </section>
  )
}
