import { describe, expect, test, vi } from 'vitest'
import { forgetWorktree, OrphanTracker, removeAndStop, type LiveProcesses } from '../../src/main/worktreeLife'
import type { Workspace, WorkspaceEntry, Worktree } from '../../src/shared/types'

const wt = (path: string): Worktree => ({ path, branch: path.slice(1), head: 'abc', isMain: false })

function live(counts: Record<string, { sessions: number; terminals: number }> = {}): LiveProcesses {
  return {
    sessions: (cwd) => counts[cwd]?.sessions ?? 0,
    terminals: (cwd) => counts[cwd]?.terminals ?? 0,
    stopSessions: vi.fn<(cwd: string) => void>(),
    killTerminals: vi.fn<(cwd: string) => void>()
  }
}

test('a confirmed removal stops the sessions and terminals of the worktree', async () => {
  const processes = live()
  const remove = vi.fn(async () => undefined)
  await removeAndStop('/repo', '/wt', true, processes, remove)
  expect(remove).toHaveBeenCalledWith('/repo', '/wt', true)
  expect(processes.stopSessions).toHaveBeenCalledWith('/wt')
  expect(processes.killTerminals).toHaveBeenCalledWith('/wt')
})

test('a removal git refuses stops nothing', async () => {
  const processes = live()
  await expect(removeAndStop('/repo', '/wt', false, processes, async () => { throw new Error('dirty') })).rejects.toThrow('dirty')
  expect(processes.stopSessions).not.toHaveBeenCalled()
  expect(processes.killTerminals).not.toHaveBeenCalled()
})

test('a worktree gone from the list with live processes is an orphan, with its counts', () => {
  const tracker = new OrphanTracker()
  tracker.observe('/repo', [wt('/a'), wt('/b')])
  tracker.observe('/repo', [wt('/a')])
  expect(tracker.orphans('/repo', live({ '/b': { sessions: 1, terminals: 2 } }))).toEqual([{ ...wt('/b'), repo: '/repo', sessions: 1, terminals: 2 }])
})

test('a worktree gone with nothing running is forgotten, for good', () => {
  const tracker = new OrphanTracker()
  tracker.observe('/repo', [wt('/a'), wt('/b')])
  tracker.observe('/repo', [wt('/a')])
  expect(tracker.orphans('/repo', live())).toEqual([])
  expect(tracker.orphans('/repo', live({ '/b': { sessions: 1, terminals: 0 } }))).toEqual([])
})

test('a worktree still listed, or of another repo, is no orphan', () => {
  const tracker = new OrphanTracker()
  tracker.observe('/repo', [wt('/a')])
  tracker.observe('/other', [wt('/b')])
  tracker.observe('/other', [])
  expect(tracker.orphans('/repo', live({ '/a': { sessions: 1, terminals: 0 }, '/b': { sessions: 1, terminals: 0 } }))).toEqual([])
})

test('a worktree that comes back is no orphan any more', () => {
  const tracker = new OrphanTracker()
  tracker.observe('/repo', [wt('/a')])
  tracker.observe('/repo', [])
  tracker.observe('/repo', [wt('/a')])
  expect(tracker.orphans('/repo', live({ '/a': { sessions: 1, terminals: 0 } }))).toEqual([])
})

describe('OrphanTracker across a workspace', () => {
  const entry = (repo: string, path: string): WorkspaceEntry => ({ repo, repoName: repo, group: 'main', worktree: wt(path) })
  const scan = (entries: WorkspaceEntry[], more: Partial<Workspace> = {}): Workspace => ({ root: '/ws', entries, truncated: false, failed: [], ...more })
  const running = live({ '/ws/b': { sessions: 1, terminals: 0 } })

  test('tracks every repo of a scan, active or not', () => {
    const tracker = new OrphanTracker()
    tracker.observeScan(scan([entry('/ws/a', '/ws/a'), entry('/ws/b', '/ws/b'), entry('/ws/b', '/ws/b-wt')]))
    tracker.observeScan(scan([entry('/ws/a', '/ws/a'), entry('/ws/b', '/ws/b')]))
    expect(tracker.orphansUnder('/ws', live({ '/ws/b-wt': { sessions: 0, terminals: 1 } }))).toEqual([{ ...wt('/ws/b-wt'), repo: '/ws/b', sessions: 0, terminals: 1 }])
  })

  test('a repo the scan no longer finds leaves its running worktrees as orphans', () => {
    const tracker = new OrphanTracker()
    tracker.observeScan(scan([entry('/ws/a', '/ws/a'), entry('/ws/b', '/ws/b')]))
    tracker.observeScan(scan([entry('/ws/a', '/ws/a')]))
    expect(tracker.orphansUnder('/ws', running)).toEqual([{ ...wt('/ws/b'), repo: '/ws/b', sessions: 1, terminals: 0 }])
    expect(tracker.repos('/ws')).toEqual(['/ws/a', '/ws/b'])
  })

  test('a repo that could not be read, or a scan cut at its limit, proves nothing', () => {
    const tracker = new OrphanTracker()
    tracker.observeScan(scan([entry('/ws/a', '/ws/a'), entry('/ws/b', '/ws/b')]))
    tracker.observeScan(scan([entry('/ws/a', '/ws/a')], { failed: ['/ws/b'] }))
    expect(tracker.orphansUnder('/ws', running)).toEqual([])
    tracker.observeScan(scan([entry('/ws/a', '/ws/a')], { truncated: true }))
    expect(tracker.orphansUnder('/ws', running)).toEqual([])
  })

  test('nothing is known of a folder never scanned', () => {
    expect(new OrphanTracker().orphansUnder('/ws', running)).toEqual([])
  })
})

test('a removed worktree leaves nothing in the store: branch history, merges, ports, review mark', async () => {
  const { mkdtemp, rm } = await import('node:fs/promises')
  const { tmpdir } = await import('node:os')
  const { join } = await import('node:path')
  const { AppStore } = await import('../../src/main/appStore')
  const dir = await mkdtemp(join(tmpdir(), 'canopy-forget-'))
  try {
    const store = new AppStore(join(dir, 'state.json'))
    store.recordBranch('/wt', 'feat/x')
    store.setTabMerge('/wt', 87)
    store.setAutoMerge('/wt', { number: 87, branch: 'feat/x', headOid: 'abc', cleanup: true })
    store.setPorts('/wt', { web: 4100 })
    store.setPorts('/other', { web: 4101 })
    store.setReviewWorktree('/wt', { root: '/r', owner: 'acme', name: 'web', number: 87, title: 't', branch: 'feat/x', fork: false })
    expect(forgetWorktree(store, '/wt')).toBe(true)
    expect(forgetWorktree(store, '/never-reviewed')).toBe(false)
    expect(store.branchHistory('/wt')).toEqual([])
    expect(store.tabMerge('/wt')).toBeUndefined()
    expect(store.autoMerges).toEqual({})
    expect(store.ports).toEqual({ '/other': { web: 4101 } })
    expect(store.reviewWorktrees()).toEqual({})
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})
