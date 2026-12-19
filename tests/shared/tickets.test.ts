import { describe, expect, it } from 'vitest'
import { blockerMessage, blocksOf, wouldCycle } from '../../src/shared/tickets'

const t = (id: string, blockedBy?: string[]) => ({ id, ...(blockedBy ? { blockedBy } : {}) })

describe('blocksOf', () => {
  it('is the inverse of blockedBy, sorted by number', () => {
    const all = [t('CAN-1'), t('CAN-10', ['CAN-1']), t('CAN-2', ['CAN-1', 'CAN-3']), t('CAN-3')]
    expect(blocksOf('CAN-1', all)).toEqual(['CAN-2', 'CAN-10'])
    expect(blocksOf('CAN-3', all)).toEqual(['CAN-2'])
    expect(blocksOf('CAN-2', all)).toEqual([])
  })
})

describe('wouldCycle', () => {
  it('says whether adding a blocker closes a loop', () => {
    const all = [t('CAN-1'), t('CAN-2', ['CAN-1']), t('CAN-3', ['CAN-2'])]
    expect(wouldCycle('CAN-1', 'CAN-3', all)).toBe(true)
    expect(wouldCycle('CAN-1', 'CAN-2', all)).toBe(true)
    expect(wouldCycle('CAN-3', 'CAN-1', all)).toBe(false)
    expect(wouldCycle('CAN-1', 'CAN-1', all)).toBe(true)
  })

  it('ends on a loop already there', () => {
    const all = [t('CAN-1', ['CAN-2']), t('CAN-2', ['CAN-1']), t('CAN-3')]
    expect(wouldCycle('CAN-3', 'CAN-1', all)).toBe(false)
  })
})

describe('blockerMessage', () => {
  it('says why a blocker blocks', () => {
    expect(blockerMessage({ id: 'CAN-12', reason: 'no-branch' })).toBe('Bloqué par CAN-12 : pas encore de PR')
    expect(blockerMessage({ id: 'CAN-12', reason: 'no-pr' })).toBe('Bloqué par CAN-12 : pas encore de PR')
    expect(blockerMessage({ id: 'CAN-12', reason: 'pr-closed' })).toBe('Bloqué par CAN-12 : PR fermée sans merge')
    expect(blockerMessage({ id: 'CAN-12', reason: 'unknown' })).toBe('Impossible de vérifier la PR de CAN-12')
  })
})
