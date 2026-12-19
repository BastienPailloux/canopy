import { describe, expect, it } from 'vitest'
import type { Ticket, TicketListEntry } from '../../src/shared/tickets'
import { listGroup, type LinearIssue, type LinearListState } from '../../src/shared/linear'
import { DEFAULT_SORT, defaultDir, filterRows, groupRows, mergeRows, shortDate, sortRows, syncLabel, type Filters, type Sort } from '../../src/renderer/tickets/listModel'

const local = (id: string, title = id, priority: Ticket['priority'] = 'none', status: Ticket['status'] = 'todo', updated = '', labels: string[] = []): TicketListEntry => ({
  kind: 'ticket',
  ticket: { id, title, description: '', status, priority, labels, subtasks: [], created: '', updated, archived: false } as Ticket
})
const issue = (id: string, name = 'En cours', type: LinearIssue['status']['type'] = 'started', title = id, priority: LinearIssue['priority'] = 'none', updatedAt = ''): LinearIssue => ({
  id, uuid: id, title, description: '', url: '', status: { id: null, name, type }, priority, labels: ['x'], assignee: null,
  team: { id: 't', name: 'T' }, parentId: null, cycle: null, project: null, updatedAt
})
const all: Filters = { status: 'all', source: 'all', priority: 'all', query: '' }

describe('mergeRows', () => {
  it('local and linear CAN-7 stay distinct', () => {
    const rows = mergeRows([local('CAN-7')], [issue('CAN-7')], new Set())
    expect(rows.map((r) => r.key)).toEqual(['local:CAN-7', 'linear:CAN-7'])
  })
  it('QA lands in in_review with its name', () => {
    const [r] = mergeRows([], [issue('A-1', 'QA')], new Set())
    expect(r.status).toBe('in_review')
    expect(r.statusName).toBe('QA')
  })
  it('no statusName when equal to the group label', () => {
    expect(mergeRows([], [issue('A-1', 'En cours')], new Set())[0].statusName).toBeUndefined()
  })
  it('a kept issue (launched) with a hidden status shows in Terminé with its Linear status name', () => {
    const rows = mergeRows([], [issue('A-1', 'Canceled', 'canceled'), issue('A-2', 'Duplicate', 'duplicate')], new Set(), new Set(['A-1', 'A-2']))
    expect(rows.map((r) => [r.id, r.status, r.statusName])).toEqual([['A-1', 'done', 'Canceled'], ['A-2', 'done', 'Duplicate']])
  })
  it('an issue with an unsent edit and a hidden status stays, flagged', () => {
    const rows = mergeRows([], [issue('A-1', 'Canceled', 'canceled')], new Set(['A-1']))
    expect(rows.map((r) => [r.id, r.status, r.pending])).toEqual([['A-1', 'done', true]])
  })
  it('the same rule as main', () => {
    expect(listGroup({ name: 'Canceled', type: 'canceled' }, false)).toBeNull()
    expect(listGroup({ name: 'Canceled', type: 'canceled' }, true)).toBe('done')
    expect(listGroup({ name: 'QA', type: 'started' }, false)).toBe('in_review')
  })
  it('hides canceled issues, flags pending, skips unreadable', () => {
    const rows = mergeRows([{ kind: 'unreadable', file: 'x', error: 'e' }], [issue('A-1', 'Annulé', 'canceled'), issue('A-2')], new Set(['A-2']))
    expect(rows.map((r) => [r.key, r.pending])).toEqual([['linear:A-2', true]])
  })
})

describe('filterRows', () => {
  const rows = mergeRows([local('L-1', 'Local', 'high')], [
    issue('ENG-482', 'En cours', 'started', 'Export CSV des Factures', 'high'), issue('ENG-1', 'En cours', 'started', 'Autre')
  ], new Set())
  it('source', () => expect(filterRows(rows, { ...all, source: 'linear' }).every((r) => r.source === 'linear')).toBe(true))
  it('priority', () => expect(filterRows(rows, { ...all, priority: 'high' }).map((r) => r.id)).toEqual(['L-1', 'ENG-482']))
  it('query on title, accent and case insensitive', () => expect(filterRows(rows, { ...all, query: 'facture' }).map((r) => r.id)).toEqual(['ENG-482']))
  it('query on id', () => expect(filterRows(rows, { ...all, query: 'eng-48' }).map((r) => r.id)).toEqual(['ENG-482']))
  it('status', () => expect(filterRows(rows, { ...all, status: 'todo' }).map((r) => r.id)).toEqual(['L-1']))
})

describe('groupRows', () => {
  it('follows STATUS_ORDER and drops empty groups', () => {
    const rows = mergeRows([local('A', 'A', 'none', 'done'), local('B', 'B', 'none', 'todo')], [issue('C')], new Set())
    expect(groupRows(rows).map((g) => g.status)).toEqual(['in_progress', 'todo', 'done'])
  })
})

describe('mergeRows updated', () => {
  it('takes ticket.updated and issue.updatedAt', () => {
    const rows = mergeRows([local('L-1', 'L', 'none', 'todo', '2026-12-01T10:00:00Z')], [issue('A-1', 'En cours', 'started', 'A', 'none', '2026-12-02T10:00:00Z')], new Set())
    expect(rows.map((r) => r.updated)).toEqual(['2026-12-01T10:00:00Z', '2026-12-02T10:00:00Z'])
  })
})

describe('filterRows labels', () => {
  const rows = mergeRows([local('L-1', 'Un', 'none', 'todo', '', ['Sécurité']), local('L-2', 'Deux')], [], new Set())
  it('matches a label, ignoring case and accents', () => expect(filterRows(rows, { ...all, query: 'securite' }).map((r) => r.id)).toEqual(['L-1']))
  it('no match', () => expect(filterRows(rows, { ...all, query: 'zzz' })).toEqual([]))
})

describe('sortRows', () => {
  const rows = mergeRows([
    local('REP-10', 'beta', 'low'), local('REP-2', 'Alpha', 'urgent'), local('REP-3', 'émile', 'none'), local('REP-1', 'delta', 'high')
  ], [], new Set())
  const ids = (s: Sort): string[] => sortRows(rows, s).map((r) => r.id)
  it('priority desc: most urgent first, none last', () => expect(ids({ key: 'priority', dir: 'desc' })).toEqual(['REP-2', 'REP-1', 'REP-10', 'REP-3']))
  it('priority asc: least urgent first, none still last', () => expect(ids({ key: 'priority', dir: 'asc' })).toEqual(['REP-10', 'REP-1', 'REP-2', 'REP-3']))
  it('id compares the number numerically', () => expect(ids({ key: 'id', dir: 'asc' })).toEqual(['REP-1', 'REP-2', 'REP-3', 'REP-10']))
  it('id desc', () => expect(ids({ key: 'id', dir: 'desc' })).toEqual(['REP-10', 'REP-3', 'REP-2', 'REP-1']))
  it('title ignores case and accents', () => expect(ids({ key: 'title', dir: 'asc' })).toEqual(['REP-2', 'REP-10', 'REP-1', 'REP-3']))
  it('ties break by id ascending whatever the direction', () => {
    const same = mergeRows([local('A-3'), local('A-1'), local('A-2')], [], new Set())
    expect(sortRows(same, { key: 'priority', dir: 'desc' }).map((r) => r.id)).toEqual(['A-1', 'A-2', 'A-3'])
    expect(sortRows(same, { key: 'priority', dir: 'asc' }).map((r) => r.id)).toEqual(['A-1', 'A-2', 'A-3'])
  })
  it('updated: most recent first, empty or invalid dates last in both directions', () => {
    const dated = mergeRows([
      local('D-1', 'a', 'none', 'todo', '2026-12-01T10:00:00Z'), local('D-2', 'b', 'none', 'todo', ''),
      local('D-3', 'c', 'none', 'todo', '2026-12-05T10:00:00Z'), local('D-4', 'd', 'none', 'todo', 'nope')
    ], [], new Set())
    expect(sortRows(dated, { key: 'updated', dir: 'desc' }).map((r) => r.id)).toEqual(['D-3', 'D-1', 'D-2', 'D-4'])
    expect(sortRows(dated, { key: 'updated', dir: 'asc' }).map((r) => r.id)).toEqual(['D-1', 'D-3', 'D-2', 'D-4'])
  })
  it('mixed prefixes and ids without a number give a total order', () => {
    const mixed = mergeRows([local('B-1'), local('A-10'), local('X'), local('A-9')], [], new Set())
    expect(sortRows(mixed, { key: 'id', dir: 'asc' }).map((r) => r.id)).toEqual(['A-9', 'A-10', 'B-1', 'X'])
  })
  it('the id order stays total with digits in a prefix and ids without a number', () => {
    const odd = mergeRows([local('X10-1'), local('X5'), local('X2-1')], [], new Set())
    const asc = sortRows(odd, { key: 'id', dir: 'asc' }).map((r) => r.id)
    expect(asc).toEqual(['X2-1', 'X5', 'X10-1'])
    expect(sortRows([...odd].reverse(), { key: 'id', dir: 'asc' }).map((r) => r.id)).toEqual(asc)
  })
  it('title compares numbers inside titles numerically', () => {
    const steps = mergeRows([local('S-1', 'Étape 10'), local('S-2', 'Étape 2')], [], new Set())
    expect(sortRows(steps, { key: 'title', dir: 'asc' }).map((r) => r.title)).toEqual(['Étape 2', 'Étape 10'])
  })
  it('does not mutate its input', () => {
    const before = rows.map((r) => r.id)
    sortRows(rows, DEFAULT_SORT)
    expect(rows.map((r) => r.id)).toEqual(before)
  })
  it('keeps the sorted order inside each group', () => {
    const mixed = mergeRows([local('G-1', 'a', 'low', 'done'), local('G-2', 'b', 'urgent', 'todo'), local('G-3', 'c', 'high', 'done'), local('G-4', 'd', 'none', 'todo')], [], new Set())
    expect(groupRows(sortRows(mixed, DEFAULT_SORT)).map((g) => [g.status, g.rows.map((r) => r.id)])).toEqual([['todo', ['G-2', 'G-4']], ['done', ['G-3', 'G-1']]])
  })
})

describe('defaultDir', () => {
  it('desc for priority and updated, asc for id and title', () => {
    expect(defaultDir('priority')).toBe('desc')
    expect(defaultDir('updated')).toBe('desc')
    expect(defaultDir('id')).toBe('asc')
    expect(defaultDir('title')).toBe('asc')
  })
})

describe('shortDate', () => {
  // Local dates: the expected text does not depend on the machine's time zone.
  const now = new Date(2026, 11, 7, 12)
  it('same year: day and short month', () => expect(shortDate(new Date(2026, 11, 7, 9).toISOString(), now)).toBe('7 déc.'))
  it('other year: with the year', () => expect(shortDate(new Date(2025, 2, 2, 9).toISOString(), now)).toBe('2 mars 2025'))
  it('empty or invalid: empty string', () => {
    expect(shortDate('', now)).toBe('')
    expect(shortDate('nope', now)).toBe('')
  })
})

describe('syncLabel', () => {
  const base: LinearListState = { issues: [], fetchedAt: '2026-11-08T14:00:00', error: null, expired: false, departures: [], kept: [] }
  const now = new Date('2026-11-08T14:01:10')
  it('minutes', () => expect(syncLabel(base, now)).toBe('Linear · synchro il y a 1 min'))
  it('just now', () => expect(syncLabel(base, new Date('2026-11-08T14:00:20'))).toBe('Linear · synchro à l’instant'))
  it('error', () => expect(syncLabel({ ...base, fetchedAt: '2026-11-08T14:02:00', error: 'réseau' }, now)).toBe('Linear · liste du 14:02 — réseau'))
  it('expired', () => expect(syncLabel({ ...base, expired: true }, now)).toBe('Connexion Linear expirée — Reconnecter'))
  it('never synced', () => expect(syncLabel({ ...base, fetchedAt: null }, now)).toBe('Linear · pas encore synchronisé'))
})

describe('blocked rows', () => {
  it('flags the local tickets main says are blocked', () => {
    const rows = mergeRows([local('CAN-1'), local('CAN-2')], [issue('CAN-1')], new Set(), new Set(), new Set(['CAN-1']))
    expect(rows.map((r) => [r.key, r.blocked ?? false])).toEqual([['local:CAN-1', true], ['local:CAN-2', false], ['linear:CAN-1', false]])
  })
})
