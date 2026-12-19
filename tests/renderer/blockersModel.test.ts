import { describe, expect, it } from 'vitest'
import { blockerCandidates, blockersStamp, forceConfirmText, resolveBlocker } from '../../src/renderer/tickets/blockersModel'
import type { Ticket } from '../../src/shared/tickets'

const t = (id: string, title: string, blockedBy?: string[]) => ({ id, title, ...(blockedBy ? { blockedBy } : {}) }) as Ticket

const all = [t('CAN-1', 'Export JSON'), t('CAN-2', 'Écran de réglages', ['CAN-1']), t('CAN-3', 'Import CSV', ['CAN-2']), t('CAN-4', 'Autre')]

describe('blockerCandidates', () => {
  it('leaves out the ticket itself, its blockers, and those that would close a loop', () => {
    expect(blockerCandidates('CAN-2', all, '').map((x) => x.id)).toEqual(['CAN-4'])
    expect(blockerCandidates('CAN-1', all, '').map((x) => x.id)).toEqual(['CAN-4'])
    expect(blockerCandidates('CAN-4', all, '').map((x) => x.id)).toEqual(['CAN-1', 'CAN-2', 'CAN-3'])
  })

  it('filters by id or title, case and accents ignored', () => {
    expect(blockerCandidates('CAN-4', all, 'ecran').map((x) => x.id)).toEqual(['CAN-2'])
    expect(blockerCandidates('CAN-4', all, 'can-3').map((x) => x.id)).toEqual(['CAN-3'])
  })
})

describe('resolveBlocker', () => {
  const candidates = blockerCandidates('CAN-4', all, '')
  it('an exact id, the option text, or a single match', () => {
    expect(resolveBlocker('can-1', candidates)).toBe('CAN-1')
    expect(resolveBlocker('CAN-2 · Écran de réglages', candidates)).toBe('CAN-2')
    expect(resolveBlocker('import', candidates)).toBe('CAN-3')
  })
  it('nothing when ambiguous or unknown', () => {
    expect(resolveBlocker('CAN', candidates)).toBeNull()
    expect(resolveBlocker('zzz', candidates)).toBeNull()
    expect(resolveBlocker('  ', candidates)).toBeNull()
  })
})

describe('forceConfirmText', () => {
  it('recalls every active blocker', () => {
    expect(forceConfirmText('CAN-4', [{ id: 'CAN-1', reason: 'no-branch' }, { id: 'CAN-2', reason: 'unknown' }])).toBe(
      'Lancer CAN-4 malgré ses bloquants ?\n\nBloqué par CAN-1 : pas encore de PR\nImpossible de vérifier la PR de CAN-2\n\nLa session partira d’une base qui ne contient peut-être pas leur travail.'
    )
  })
})

describe('blockersStamp', () => {
  const entry = (over: Partial<Ticket>) => ({ kind: 'ticket' as const, ticket: { id: 'CAN-1', title: 'T', description: '', status: 'todo', priority: 'none', labels: [], subtasks: [], created: '', updated: '1', archived: false, ...over } as Ticket })
  it('changes with what decides a blocker, not with other edits', () => {
    const base = blockersStamp([entry({})])
    expect(blockersStamp([entry({ description: 'tapé', updated: '2', title: 'Autre' })])).toBe(base)
    expect(blockersStamp([entry({ status: 'done' })])).not.toBe(base)
    expect(blockersStamp([entry({ branch: 'feat/a' })])).not.toBe(base)
    expect(blockersStamp([entry({ blockedBy: ['CAN-2'] })])).not.toBe(base)
    expect(blockersStamp([entry({}), entry({ id: 'CAN-2' })])).not.toBe(base)
  })
})
