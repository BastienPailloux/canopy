import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cancelTest, cleanReview, connectReview, openReviewItem, refreshReview, reviewCount, testReviewItem, useReview, worktreeFor } from '../../src/renderer/pr/reviewStore'
import { testKey, type TestState } from '../../src/renderer/pr/reviewModel'
import { runPrTest, useTerminals } from '../../src/renderer/terminal/terminalStore'
import type { TerminalInfo } from '../../src/shared/api'
import type { PrWorktree } from '../../src/shared/pr'
import { useApp } from '../../src/renderer/store'
import type { ReviewDone, ReviewQueue, ReviewQueueItem } from '../../src/shared/reviewQueue'
import type { Workspace, Worktree } from '../../src/shared/types'

// Setup and services are terminalStore's: only whether, where and with what outcome they run matters here.
vi.mock('../../src/renderer/terminal/terminalStore', async (original) => ({
  ...(await original<typeof import('../../src/renderer/terminal/terminalStore')>()),
  runPrTest: vi.fn()
}))

const flush = async (): Promise<void> => { for (let i = 0; i < 10; i++) await Promise.resolve() }
const item = (over: Partial<ReviewQueueItem> = {}): ReviewQueueItem => ({
  owner: 'acme', name: 'passports', number: 87, title: 'feat: gtin', url: 'https://github.com/acme/passports/pull/87',
  author: { login: 'camille', bot: false }, head: 'feat/gtin', headRepo: { owner: 'acme', name: 'passports' }, fork: false,
  draft: false, updatedAt: '2026-12-18T09:00:00Z', checks: 'success', reasons: ['review'], outsider: false, repo: '/r', ...over
})
const queue = (items: ReviewQueueItem[], fetchedAt = '2026-12-19T10:00:00Z'): ReviewQueue => ({ items, fetchedAt, unavailable: false, error: null, done: [] })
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
    useReview.setState({ queue: null, refreshing: false, scope: 'all', hideDrafts: false, worktrees: {}, error: null, tests: {}, warned: [] })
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

  describe('« Tester »', () => {
    const GTIN = '/r/.worktrees/gtin'
    const opened = (over: Partial<PrWorktree> = {}): PrWorktree =>
      ({ worktree: wt(GTIN, 'feat/gtin'), branch: 'feat/gtin', base: 'origin/main', outcome: 'created', review: false, newWorktree: true, ...over })
    const web: TerminalInfo = { id: 'term-2', cwd: GTIN, label: 'web', kind: 'service', running: true, port: 4100 }
    const state = (i = item()): TestState | undefined => useReview.getState().tests[testKey(i)]

    beforeEach(() => {
      // The new worktree shows up in the next scan.
      const ws = workspace('/r', '/r', [wt('/r', 'main', true), wt(GTIN, 'feat/gtin')])
      Object.assign(canopy, {
        prOpenWorktree: vi.fn(async () => opened()),
        openExternal: vi.fn(async () => undefined),
        scanWorkspace: vi.fn(async () => ws),
        listWorktrees: vi.fn(async () => ws.entries.map((e) => e.worktree))
      })
      useApp.setState({ view: 'review' })
      useReview.setState({ tests: {}, warned: [] })
      useTerminals.setState({ open: false, terms: {}, active: {}, notices: {} })
      vi.mocked(runPrTest).mockReset()
      vi.mocked(runPrTest).mockImplementation(async () => ({ kind: 'ready', services: [web] }))
    })

    it('one click: opens the PR in its worktree, selects it, runs it, opens the app, then the PR tab', async () => {
      const steps: Array<string | undefined> = []
      vi.mocked(runPrTest).mockImplementationOnce(async (cwd, o) => {
        // Selected first: the terminals it starts belong to that worktree; the row still shows the progress.
        expect(useApp.getState().worktree).toBe(GTIN)
        expect(useApp.getState().view).toBe('review')
        steps.push(state()?.stage)
        o.onStep('installing')
        steps.push(state()?.stage)
        o.onStep('starting')
        steps.push(state()?.stage)
        expect(cwd).toBe(GTIN)
        return { kind: 'ready', services: [web] }
      })
      await testReviewItem(item())
      expect(canopy.prOpenWorktree).toHaveBeenCalledWith('/r', 87)
      expect(steps).toEqual(['fetching', 'installing', 'starting'])
      expect(canopy.openExternal).toHaveBeenCalledWith('http://localhost:4100')
      expect(useApp.getState().view).toBe('pr')
      expect(state()).toEqual({ stage: 'ready', url: 'http://localhost:4100', note: null })
    })

    it('reruns the setup when the fetch brought new code, not when the worktree was already current', async () => {
      canopy.prOpenWorktree.mockResolvedValueOnce(opened({ outcome: 'updated' }))
      await testReviewItem(item())
      expect(vi.mocked(runPrTest).mock.calls[0][1]).toMatchObject({ fresh: true })
      canopy.prOpenWorktree.mockResolvedValueOnce(opened({ outcome: 'current' }))
      await testReviewItem(item())
      expect(vi.mocked(runPrTest).mock.calls[1][1]).toMatchObject({ fresh: false })
    })

    it('a second « Tester » while one runs does nothing', async () => {
      let answer!: (w: PrWorktree) => void
      canopy.prOpenWorktree.mockImplementationOnce(() => new Promise((r) => { answer = r }))
      const first = testReviewItem(item())
      await testReviewItem(item())
      answer(opened())
      await first
      expect(canopy.prOpenWorktree).toHaveBeenCalledTimes(1)
      expect(runPrTest).toHaveBeenCalledTimes(1)
    })

    it('a fork or an outsider waits on the warning before anything runs, once per PR', async () => {
      const fork = item({ fork: true })
      await testReviewItem(fork)
      expect(state(fork)).toEqual({ stage: 'warn' })
      expect(canopy.prOpenWorktree).not.toHaveBeenCalled()
      expect(runPrTest).not.toHaveBeenCalled()
      await testReviewItem(fork, { confirmed: true })
      expect(runPrTest).toHaveBeenCalledTimes(1)
      // Already warned: the next test goes straight on.
      await testReviewItem(fork)
      expect(runPrTest).toHaveBeenCalledTimes(2)
    })

    it('the warning cancelled leaves nothing behind', async () => {
      const outsider = item({ outsider: true })
      await testReviewItem(outsider)
      cancelTest(outsider)
      expect(state(outsider)).toBeUndefined()
      await testReviewItem(outsider)
      expect(state(outsider)).toEqual({ stage: 'warn' })
    })

    it('a failed fetch stops there and says why', async () => {
      canopy.prOpenWorktree.mockRejectedValueOnce(new Error("Error invoking remote method 'pr:openWorktree': Error: PR non récupérée : boom"))
      await testReviewItem(item())
      expect(state()).toEqual({ stage: 'failed', step: 'fetching', message: 'PR non récupérée : boom' })
      expect(runPrTest).not.toHaveBeenCalled()
      expect(useApp.getState().view).toBe('review')
    })

    it('a failed setup marks the PR and shows its terminal, removing nothing', async () => {
      vi.mocked(runPrTest).mockResolvedValueOnce({ kind: 'failed', step: 'installing', message: 'Le setup a échoué (code 1).', terminal: 'term-1' })
      await testReviewItem(item())
      expect(state()).toEqual({ stage: 'failed', step: 'installing', message: 'Le setup a échoué (code 1).' })
      expect(useTerminals.getState().open).toBe(true)
      expect(useTerminals.getState().active[GTIN]).toBe('term-1')
      expect(useApp.getState().worktree).toBe(GTIN)
      expect(useApp.getState().view).toBe('sessions')
      expect(canopy.openExternal).not.toHaveBeenCalled()
    })

    it('nothing to run: the worktree is selected and the row offers the settings', async () => {
      vi.mocked(runPrTest).mockResolvedValueOnce({ kind: 'nothing' })
      await testReviewItem(item())
      expect(state()).toEqual({ stage: 'unconfigured' })
      expect(useApp.getState().worktree).toBe(GTIN)
      expect(useApp.getState().view).toBe('review')
    })

    it('a config refused runs nothing and says so', async () => {
      vi.mocked(runPrTest).mockResolvedValueOnce({ kind: 'refused' })
      await testReviewItem(item())
      expect(state()).toEqual({ stage: 'refused' })
      expect(canopy.openExternal).not.toHaveBeenCalled()
    })

    it('a worktree left as it was is said once ready', async () => {
      canopy.prOpenWorktree.mockResolvedValueOnce(opened({ outcome: 'dirty' }))
      await testReviewItem(item())
      expect(state()).toMatchObject({ stage: 'ready', note: 'Worktree non mis à jour : il a des modifications locales.' })
    })

    it('a setup alone, with no service, is ready with nothing to open', async () => {
      vi.mocked(runPrTest).mockResolvedValueOnce({ kind: 'ready', services: [] })
      await testReviewItem(item())
      expect(state()).toEqual({ stage: 'ready', url: null, note: null })
      expect(canopy.openExternal).not.toHaveBeenCalled()
      expect(useApp.getState().view).toBe('pr')
    })

    it('a PR of a repo not open in Canopy runs nothing', async () => {
      await testReviewItem(item({ repo: null }))
      expect(canopy.prOpenWorktree).not.toHaveBeenCalled()
    })
  })

  describe('relectures terminées', () => {
    const done = (over: Partial<ReviewDone> = {}): ReviewDone => ({
      root: '/r', owner: 'acme', name: 'passports', number: 87, title: 'feat: gtin', branch: 'feat/gtin', fork: false,
      path: '/r/.worktrees/gtin', reason: 'merged', ...over,
    })

    it('removes the worktree through main, drops the line and lists the worktrees again', async () => {
      canopy.prRemoveReviewWorktree = vi.fn(async () => undefined)
      canopy.listWorktrees = vi.fn(async () => [wt('/r', 'main', true)])
      canopy.scanWorkspace = vi.fn(async () => null)
      useReview.setState({ queue: { ...queue([]), done: [done(), done({ number: 91, path: '/r/.worktrees/pr-91' })] } })
      await cleanReview(done(), true)
      expect(canopy.prRemoveReviewWorktree).toHaveBeenCalledWith('/r/.worktrees/gtin', true)
      expect(useReview.getState().queue?.done.map((d) => d.number)).toEqual([91])
      expect(canopy.listWorktrees).toHaveBeenCalledWith('/r')
    })

    it('a refused removal keeps the line and rejects for the dialog to say why', async () => {
      canopy.prRemoveReviewWorktree = vi.fn(async () => { throw new Error('dirty') })
      useReview.setState({ queue: { ...queue([]), done: [done()] } })
      await expect(cleanReview(done(), false)).rejects.toThrow('dirty')
      expect(useReview.getState().queue?.done).toHaveLength(1)
    })
  })
})
