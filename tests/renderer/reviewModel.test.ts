import { describe, expect, it } from 'vitest'
import { checksText, filterQueue, localWorktree, reasonText, rowActions, screenState, NOT_OPEN_HINT } from '../../src/renderer/pr/reviewModel'
import type { ReviewQueue, ReviewQueueItem } from '../../src/shared/reviewQueue'
import type { Worktree } from '../../src/shared/types'

const item = (over: Partial<ReviewQueueItem> = {}): ReviewQueueItem => ({
  owner: 'acme', name: 'passports', number: 87, title: 'feat: gtin', url: 'https://github.com/acme/passports/pull/87',
  author: { login: 'camille', bot: false }, head: 'feat/gtin', headRepo: { owner: 'acme', name: 'passports' }, fork: false,
  draft: false, updatedAt: '2026-12-18T09:00:00Z', checks: 'success', reasons: ['review'], repo: '/r', ...over
})
const wt = (path: string, branch: string | null): Worktree => ({ path, branch, head: 'abc', isMain: false })

describe('filterQueue', () => {
  const items = [item({ number: 1 }), item({ number: 2, repo: '/other' }), item({ number: 3, draft: true }), item({ number: 4, repo: null })]

  it('keeps everything by default', () => {
    expect(filterQueue(items, { scope: 'all', hideDrafts: false }, '/r').map((i) => i.number)).toEqual([1, 2, 3, 4])
  })

  it('keeps the current repo only', () => {
    expect(filterQueue(items, { scope: 'repo', hideDrafts: false }, '/r').map((i) => i.number)).toEqual([1, 3])
  })

  it('hides drafts', () => {
    expect(filterQueue(items, { scope: 'all', hideDrafts: true }, '/r').map((i) => i.number)).toEqual([1, 2, 4])
  })

  it('without a current repo, the repo scope keeps nothing', () => {
    expect(filterQueue(items, { scope: 'repo', hideDrafts: false }, null)).toEqual([])
  })
})

describe('localWorktree', () => {
  it('is the worktree on the PR branch', () => {
    expect(localWorktree(item(), [wt('/r', 'main'), wt('/r/.worktrees/gtin', 'feat/gtin')])?.path).toBe('/r/.worktrees/gtin')
  })

  it('is none for a fork: its branch name says nothing of a local one', () => {
    expect(localWorktree(item({ fork: true, head: 'patch-1' }), [wt('/w', 'patch-1')])).toBeNull()
  })

  it('is none for a repo not open in Canopy, or without the branch', () => {
    expect(localWorktree(item({ repo: null }), [wt('/w', 'feat/gtin')])).toBeNull()
    expect(localWorktree(item(), [wt('/r', 'main')])).toBeNull()
  })
})

describe('rowActions', () => {
  it('a repo not open in Canopy only goes to GitHub, and says why', () => {
    expect(rowActions(item({ repo: null }), null)).toEqual({ local: false, hint: NOT_OPEN_HINT })
    expect(NOT_OPEN_HINT).toBe('Ouvre ce dépôt dans Canopy pour la tester')
  })

  it('an open repo can test and open, once there is a worktree', () => {
    const w = wt('/w', 'feat/gtin')
    expect(rowActions(item(), w)).toEqual({ local: true, worktree: w })
    expect(rowActions(item(), null)).toEqual({ local: true, worktree: null })
  })
})

describe('labels', () => {
  it('names why the PR waits', () => {
    expect(reasonText(['review'])).toBe('Relecture demandée')
    expect(reasonText(['assigned'])).toBe('Assignée')
    expect(reasonText(['review', 'assigned'])).toBe('Relecture demandée · assignée')
  })

  it('names the checks', () => {
    expect(checksText('success')).toBe('Checks OK')
    expect(checksText('failure')).toBe('Checks en échec')
    expect(checksText('pending')).toBe('Checks en cours')
    expect(checksText('neutral')).toBe('Checks neutres')
    expect(checksText(null)).toBe('Sans checks')
  })
})

describe('screenState', () => {
  const q = (over: Partial<ReviewQueue> = {}): ReviewQueue => ({ items: [item()], fetchedAt: '2026-12-19T10:00:00Z', unavailable: false, error: null, ...over })

  it('loads until main answers, unless asking failed', () => {
    expect(screenState(null, null, 0)).toBe('loading')
    expect(screenState(null, 'boom', 0)).toBe('unknown')
  })

  it('a queue never read is unknown, not empty', () => {
    expect(screenState(q({ items: [], fetchedAt: null, error: 'hors ligne' }), null, 0)).toBe('unknown')
  })

  it('gh logged out is unavailable', () => {
    expect(screenState(q({ items: [], unavailable: true, error: 'Connecte gh avec gh auth login' }), null, 0)).toBe('unavailable')
  })

  it('tells an empty queue from one the filters empty', () => {
    expect(screenState(q({ items: [] }), null, 0)).toBe('empty')
    expect(screenState(q(), null, 0)).toBe('filtered')
    expect(screenState(q(), null, 1)).toBe('list')
  })

  it('a failed refresh still shows the last list', () => {
    expect(screenState(q({ error: 'hors ligne' }), null, 1)).toBe('list')
  })
})
