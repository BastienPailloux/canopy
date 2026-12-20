import { blockerMessage, wouldCycle, type Blocker, type Ticket, type TicketListEntry } from '../../shared/tickets'

const fold = (s: string): string => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()

/** The text of a candidate in the « Bloqué par » search list. */
export const candidateLabel = (t: Pick<Ticket, 'id' | 'title'>): string => `${t.id} · ${t.title}`

/**
 * Tickets `self` may wait for, matching `query` (id or title): not itself, not one of its blockers already, none that
 * waits for it already (main would refuse the loop).
 */
export function blockerCandidates(self: string, tickets: Ticket[], query: string): Ticket[] {
  const me = tickets.find((x) => x.id === self)
  const q = fold(query.trim())
  return tickets.filter((x) => x.id !== self && !me?.blockedBy?.includes(x.id) && !wouldCycle(self, x.id, tickets) &&
    (q === '' || fold(`${x.id} ${x.title}`).includes(q)))
}

/** The candidate the typed text names: its id, its list text, or the only one it matches. */
export function resolveBlocker(input: string, candidates: Ticket[]): string | null {
  const q = input.trim()
  if (q === '') return null
  const exact = candidates.find((x) => x.id.toLowerCase() === q.toLowerCase() || candidateLabel(x) === q)
  if (exact) return exact.id
  const hits = candidates.filter((x) => fold(`${x.id} ${x.title}`).includes(fold(q)))
  return hits.length === 1 ? hits[0].id : null
}

/** The confirmation « Lancer quand même » asks, recalling every active blocker. */
export function forceConfirmText(id: string, active: Pick<Blocker, 'id' | 'reason'>[]): string {
  return `Lancer ${id} malgré ses bloquants ?\n\n${active.map(blockerMessage).join('\n')}\n\nLa session partira d’une base qui ne contient peut-être pas leur travail.`
}

/**
 * What the state of blockers depends on: who waits for whom, branches and statuses. Blocker reads (gh calls) follow it,
 * not every save: typing in an editor writes the ticket every half second.
 */
export function blockersStamp(entries: TicketListEntry[]): string {
  return JSON.stringify(entries.flatMap((e) => (e.kind === 'ticket'
    ? [[e.ticket.id, e.ticket.blockedBy ?? [], e.ticket.branch ?? '', e.ticket.status]]
    : [])))
}
