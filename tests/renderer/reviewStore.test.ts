import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { connectReview, openReviewItem, refreshReview, reviewCount, testReviewItem, useReview, worktreeFor } from '../../src/renderer/pr/reviewStore'
import { testPR } from '../../src/renderer/terminal/terminalStore'
import { useApp } from '../../src/renderer/store'
import type { ReviewQueue, ReviewQueueItem } from '../../src/shared/reviewQueue'
import type { Workspace, Worktree } from '../../src/shared/types'

// « Tester la PR » runs setup and services: only whether and where it is asked matters here.
vi.mock('../../src/renderer/terminal/terminalStore', async (original) => ({
  ...(await original<typeof import('../../src/renderer/terminal/terminalStore')>()),
  testPR: vi.fn(async () => undefined)
}))

const flush = async (): Promise<void> => { for (let i = 0; i < 10; i++) await Promise.resolve() }
const item = (over: Partial<ReviewQueueItem> = {}): ReviewQueueItem => ({
  owner: 'acme', name: 'passports', number: 87, title: 'feat: gtin', url: 'https://github.com/acme/passports/pull/87',
  author: { login: 'camille', bot: false }, head: 'feat/gtin', headRepo: { owner: 'acme', name: 'passports' }, fork: false,
  draft: false, updatedAt: '2026-12-18T09:00:00Z', checks: 'success', reasons: ['review'], repo: '/r', ...over
})
const queue = (items: ReviewQueueItem[], fetchedAt = '2026-12-19T10:00:00Z'): ReviewQueue => ({ items, fetchedAt, unavailable: false, error: null })
const wt = (path: string, branch: string | null, isMain = false): Worktree => ({ path, branch, head: 'abc', isMain })
const workspace = (root: string, repo: string, worktrees: Worktree[]): Workspace => ({
  root, truncated: false, failed: [],
  entries: worktrees.map((w) => ({ repo, repoName: 'r', worktree: w, group: w.isMain ? 'main' : 'feature' }))
})

describe('reviewStore', () => {
  let canopy: Record<string, ReturnType<typeof vi.fn>>
  let listeners: Record<string, (p: unknown) => void>

  beforeEach(() => {
    listeners = {}
    canopy = {
      reviewQueue: vi.fn(async () => queue([item()])),
      listWorktrees: vi.fn(async () => []),
      recentRepos: vi.fn(async () => []),
      selectRepo: vi.fn(async (p: string) => p),
      scanWorkspace: vi.fn(),
      lastEntry: vi.fn(async () => null),
      on: vi.fn((name: string, fn: (p: unknown) => void) => { listeners[name] = fn; return () => { delete listeners[name] } })
    }
    vi.stubGlobal('window', { canopy })
    vi.mocked(testPR).mockClear()
    useReview.setState({ queue: null, refreshing: false, scope: 'all', hideDrafts: false, worktrees: {}, error: null })
    useApp.setState({ repo: '/r', worktree: '/r', worktrees: [wt('/r', 'main', true)], workspace: workspace('/r', '/r', [wt('/r', 'main', true)]), view: 'sessions' })
  })
  afterEach(() => { vi.unstubAllGlobals() })

  it('reads the queue on connect and counts its PRs', async () => {
    const stop = connectReview()
    await flush()
    expect(canopy.reviewQueue).toHaveBeenCalledTimes(1)
    expect(reviewCount(useReview.getState())).toBe(1)
    stop()
  })

  it('takes each pr:reviewQueueChanged without asking again', async () => {
    const stop = connectReview()
    await flush()
    listeners['pr:reviewQueueChanged'](queue([], '2026-12-19T10:05:00Z'))
    expect(reviewCount(useReview.getState())).toBe(0)
    expect(canopy.reviewQueue).toHaveBeenCalledTimes(1)
    stop()
    expect(listeners['pr:reviewQueueChanged']).toBeUndefined()
  })

  it('keeps a newer queue over an older one answered late', async () => {
    let answer!: (q: ReviewQueue) => void
    canopy.reviewQueue.mockImplementationOnce(() => new Promise((r) => { answer = r }))
    const stop = connectReview()
    listeners['pr:reviewQueueChanged'](queue([item(), item({ number: 90 })], '2026-12-19T10:05:00Z'))
    answer(queue([item()], '2026-12-19T10:00:00Z'))
    await flush()
    expect(reviewCount(useReview.getState())).toBe(2)
    stop()
  })

  it('a failed refresh keeps the list and says why', async () => {
    const stop = connectReview()
    await flush()
    canopy.reviewQueue.mockRejectedValueOnce(new Error("Error invoking remote method 'pr:reviewQueue': Error: boom"))
    await refreshReview()
    expect(reviewCount(useReview.getState())).toBe(1)
    expect(useReview.getState().error).toBe('boom')
    expect(useReview.getState().refreshing).toBe(false)
    stop()
  })

  it('finds the local worktree in the shown repo, and lists those of other repos', async () => {
    useApp.setState({ worktrees: [wt('/r', 'main', true), wt('/r/.worktrees/gtin', 'feat/gtin')] })
    canopy.reviewQueue.mockResolvedValueOnce(queue([item(), item({ number: 5, repo: '/o', head: 'fix/x' }), item({ number: 6, repo: null })]))
    canopy.listWorktrees.mockImplementation(async (repo: string) => (repo === '/o' ? [wt('/o', 'main', true), wt('/o/.worktrees/x', 'fix/x')] : []))
    const stop = connectReview()
    await flush()
    expect(canopy.listWorktrees).toHaveBeenCalledTimes(1)
    expect(canopy.listWorktrees).toHaveBeenCalledWith('/o')
    const [a, b, c] = useReview.getState().queue!.items
    expect(worktreeFor(a)?.path).toBe('/r/.worktrees/gtin')
    expect(worktreeFor(b)?.path).toBe('/o/.worktrees/x')
    expect(worktreeFor(c)).toBeNull()
    stop()
  })

  it('opens a PR of the shown folder on its worktree and the PR tab', async () => {
    const ws = workspace('/r', '/r', [wt('/r', 'main', true), wt('/r/.worktrees/gtin', 'feat/gtin')])
    useApp.setState({ workspace: ws, worktrees: ws.entries.map((e) => e.worktree) })
    expect(await openReviewItem(item())).toBe(true)
    expect(useApp.getState().worktree).toBe('/r/.worktrees/gtin')
    expect(useApp.getState().view).toBe('pr')
    expect(canopy.selectRepo).not.toHaveBeenCalled()
  })

  it('opens the folder of a PR of another repo first', async () => {
    const other = workspace('/code', '/code/o', [wt('/code/o', 'main', true), wt('/code/o/.worktrees/x', 'fix/x')])
    useReview.setState({ worktrees: { '/code/o': other.entries.map((e) => e.worktree) } })
    canopy.recentRepos.mockResolvedValue(['/r', '/code'])
    canopy.scanWorkspace.mockResolvedValue(other)
    expect(await openReviewItem(item({ repo: '/code/o', head: 'fix/x' }))).toBe(true)
    expect(canopy.selectRepo).toHaveBeenCalledWith('/code')
    expect(useApp.getState().repo).toBe('/code/o')
    expect(useApp.getState().worktree).toBe('/code/o/.worktrees/x')
    expect(useApp.getState().view).toBe('pr')
  })

  it('opens nothing without a local worktree', async () => {
    expect(await openReviewItem(item())).toBe(false)
    expect(await openReviewItem(item({ repo: null }))).toBe(false)
    expect(useApp.getState().view).toBe('sessions')
  })

  it('« Tester » opens the PR worktree on the PR tab, then tests it there', async () => {
    const ws = workspace('/r', '/r', [wt('/r', 'main', true), wt('/r/.worktrees/gtin', 'feat/gtin')])
    useApp.setState({ workspace: ws, worktrees: ws.entries.map((e) => e.worktree) })
    vi.mocked(testPR).mockImplementationOnce(async () => {
      // Selected first: the terminals it starts belong to that worktree.
      expect(useApp.getState().worktree).toBe('/r/.worktrees/gtin')
      expect(useApp.getState().view).toBe('pr')
    })
    expect(await testReviewItem(item())).toBe(true)
    expect(testPR).toHaveBeenCalledTimes(1)
    expect(testPR).toHaveBeenCalledWith('/r/.worktrees/gtin')
  })

  it('« Tester » runs nothing without a worktree to open', async () => {
    expect(await testReviewItem(item())).toBe(false)
    expect(await testReviewItem(item({ repo: null }))).toBe(false)
    expect(testPR).not.toHaveBeenCalled()
    expect(useApp.getState().view).toBe('sessions')
  })
})
