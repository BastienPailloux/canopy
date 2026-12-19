import { PRIORITY_LABEL, STATUS_LABEL, STATUS_ORDER, ticketKey, type TicketKey, type TicketListEntry, type TicketPriority, type TicketSource, type TicketStatus } from '../../shared/tickets'
import { listGroup, statusGroup, type LinearIssue, type LinearListState } from '../../shared/linear'

export interface Row {
  key: TicketKey
  source: TicketSource
  id: string
  title: string
  status: TicketStatus
  /** Linear's own status name when it differs from the group label. */
  statusName?: string
  priority: TicketPriority
  labels: string[]
  pending: boolean
  /** Local id of the parent ticket. */
  parent?: string
  /** A local ticket with at least one active blocker. */
  blocked?: boolean
  /** ISO date of the last change, empty when unknown. */
  updated: string
}

export interface Filters {
  status: 'all' | TicketStatus
  source: 'all' | TicketSource
  priority: 'all' | TicketPriority
  query: string
}

export const NO_FILTERS: Filters = { status: 'all', source: 'all', priority: 'all', query: '' }

/**
 * Local tickets then Linear issues, local ones in `blocked` flagged. An issue whose status is hidden (canceled, duplicate) is left out, unless main keeps
 * it (`kept`: launched) or it has an unsent edit: then it shows in Terminé with its Linear status name (`listGroup`).
 */
export function mergeRows(
  local: TicketListEntry[], linear: LinearIssue[], pendingIds: Set<string>, kept: Set<string> = new Set(), blocked: Set<string> = new Set()
): Row[] {
  const rows: Row[] = []
  for (const e of local) {
    if (e.kind !== 'ticket') continue
    const t = e.ticket
    rows.push({ key: ticketKey('local', t.id), source: 'local', id: t.id, title: t.title, status: t.status, priority: t.priority, labels: t.labels, pending: false, updated: t.updated, ...(t.parent ? { parent: t.parent } : {}), ...(blocked.has(t.id) ? { blocked: true } : {}) })
  }
  for (const i of linear) {
    const status = listGroup(i.status, kept.has(i.id) || pendingIds.has(i.id))
    if (!status) continue
    rows.push({
      key: ticketKey('linear', i.id), source: 'linear', id: i.id, title: i.title, status,
      ...(i.status.name !== STATUS_LABEL[status] ? { statusName: i.status.name } : {}),
      priority: i.priority, labels: i.labels, pending: pendingIds.has(i.id), updated: i.updatedAt
    })
  }
  return rows
}

const fold = (s: string): string => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()

export function filterRows(rows: Row[], f: Filters): Row[] {
  const q = fold(f.query.trim())
  return rows.filter((r) =>
    (f.status === 'all' || r.status === f.status) &&
    (f.source === 'all' || r.source === f.source) &&
    (f.priority === 'all' || r.priority === f.priority) &&
    (!q || fold(r.title).includes(q) || fold(r.id).includes(q) || r.labels.some((l) => fold(l).includes(q))))
}

export type SortKey = 'priority' | 'updated' | 'id' | 'title'

export interface Sort { key: SortKey; dir: 'asc' | 'desc' }

export const SORT_KEYS: SortKey[] = ['priority', 'updated', 'id', 'title']

export const SORT_LABEL: Record<SortKey, string> = { priority: 'Priorité', updated: 'Mise à jour', id: 'Identifiant', title: 'Titre' }

export const DEFAULT_SORT: Sort = { key: 'priority', dir: 'desc' }

/** The direction a newly chosen column starts in: what matters most first. */
export function defaultDir(key: SortKey): Sort['dir'] {
  return key === 'priority' || key === 'updated' ? 'desc' : 'asc'
}

const PRIORITY_RANK: Record<TicketPriority, number> = { low: 0, medium: 1, high: 2, urgent: 3, none: NaN }

const collator = new Intl.Collator('fr', { numeric: true })

/** `CAN-2` before `CAN-10`. One collation for every id shape, so the order stays total (a comparator mixing two is not). */
const compareIds = (a: string, b: string): number => collator.compare(a, b)

const titleCollator = new Intl.Collator('fr', { numeric: true, sensitivity: 'base' })

/** Ascending numbers, missing ones (NaN) last whatever the direction, like Linear's « No priority ». */
function compareNumbers(a: number, b: number, dir: Sort['dir']): number {
  const na = Number.isNaN(a)
  const nb = Number.isNaN(b)
  if (na || nb) return na === nb ? 0 : na ? 1 : -1
  return dir === 'asc' ? a - b : b - a
}

function compareBy(a: Row, b: Row, sort: Sort): number {
  switch (sort.key) {
    case 'priority': return compareNumbers(PRIORITY_RANK[a.priority], PRIORITY_RANK[b.priority], sort.dir)
    case 'updated': return compareNumbers(Date.parse(a.updated), Date.parse(b.updated), sort.dir)
    case 'id': return sort.dir === 'asc' ? compareIds(a.id, b.id) : compareIds(b.id, a.id)
    case 'title': {
      const c = titleCollator.compare(a.title, b.title)
      return sort.dir === 'asc' ? c : -c
    }
  }
}

/** A new sorted list; ties break by id so a Linear refresh never reshuffles equal rows. */
export function sortRows(rows: Row[], sort: Sort): Row[] {
  return [...rows].sort((a, b) => compareBy(a, b, sort) || compareIds(a.id, b.id))
}

// Built once: shortDate runs for every row on every render.
const dayMonth = new Intl.DateTimeFormat('fr-FR', { day: 'numeric', month: 'short' })
const dayMonthYear = new Intl.DateTimeFormat('fr-FR', { day: 'numeric', month: 'short', year: 'numeric' })

/** `7 déc.` this year, `2 mars 2025` otherwise; empty when the date is unknown. */
export function shortDate(iso: string, now: Date): string {
  const t = Date.parse(iso)
  if (Number.isNaN(t)) return ''
  const d = new Date(t)
  return (d.getFullYear() === now.getFullYear() ? dayMonth : dayMonthYear).format(d)
}

export function groupRows(rows: Row[]): { status: TicketStatus; rows: Row[] }[] {
  return STATUS_ORDER.map((status) => ({ status, rows: rows.filter((r) => r.status === status) })).filter((g) => g.rows.length > 0)
}

/** Linear tickets not done, for the count next to local open tickets. */
export function openLinearCount(linear: LinearIssue[]): number {
  return linear.filter((i) => { const g = statusGroup(i.status); return g !== null && g !== 'done' }).length
}

export const priorityName = (p: TicketPriority): string => PRIORITY_LABEL[p]

const hhmm = (d: Date): string => `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`

export function syncLabel(s: LinearListState, now: Date): string {
  if (s.expired) return 'Connexion Linear expirée — Reconnecter'
  const at = s.fetchedAt ? new Date(s.fetchedAt) : null
  if (s.error) return at ? `Linear · liste du ${hhmm(at)} — ${s.error}` : `Linear — ${s.error}`
  if (!at) return 'Linear · pas encore synchronisé'
  const min = Math.floor((now.getTime() - at.getTime()) / 60_000)
  return min < 1 ? 'Linear · synchro à l’instant' : `Linear · synchro il y a ${min} min`
}
