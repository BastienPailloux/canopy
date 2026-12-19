import { beforeEach, describe, expect, it } from 'vitest'
import { createCwdLock, createMergedWatch, runExclusive, type MergedWatchDeps } from '../../../src/main/github/mergedWatch'
import type { BranchPrState } from '../../../src/main/git/pr'
import type { CleanupOutcome, CleanupRequest, CleanupStep, PrDetail, PrSummary } from '../../../src/shared/pr'
import type { Worktree } from '../../../src/shared/types'

const OID = 'a'.repeat(40)
const remoteOk: CleanupStep = { step: 'remote', ok: true }
const localOk: CleanupStep = { step: 'local', ok: true }

let calls: unknown[][]
let events: [string, unknown][]
let tick: (() => void) | null
let period: number | null
let states: Map<string, BranchPrState> | null | Error
let latest: PrSummary | null
let ancestor: boolean | null
let outcome: CleanupOutcome
let removeError: Error | null
let ignored: string[]
let tabMerges: Record<string, number>
let list: Worktree[]

const deps = (over: Partial<MergedWatchDeps> = {}): MergedWatchDeps => ({
  store: { tabMerge: (wt) => tabMerges[wt] },
  gateway: {
    branchStates: async (repo) => {
      calls.push(['branchStates', repo])
      if (states instanceof Error) throw states
      return states
    },
    find: async (_cwd, branch) => { calls.push(['find', branch]); return branch === 'feat/x' ? latest : null },
    view: async (_cwd, n) => ({ number: n, state: 'merged', head: 'feat/x', headOid: OID } as PrDetail),
  },
  worktrees: async () => list,
  ignoredWork: async () => ignored,
  isAncestor: async (cwd, oid) => { calls.push(['isAncestor', cwd, oid]); return ancestor },
  cleanup: async (cwd: string, req: CleanupRequest) => { calls.push(['cleanup', cwd, req]); return outcome },
  remove: async (repo, cwd) => { calls.push(['remove', repo, cwd]); if (removeError) throw removeError },
  deleteLocal: async (repo, branch) => { calls.push(['deleteLocal', repo, branch]); return localOk },
  lock: createCwdLock(),
  broadcast: (e, p) => { events.push([e, p]) },
  setInterval: (fn, ms) => { tick = fn; period = ms; return 1 },
  ...over,
})

const event = (result: unknown): [string, unknown] =>
  ['worktree:autoClosed', { repo: '/r', cwd: '/r/wt', number: 87, branch: 'feat/x', result }]
const named = (n: string): unknown[][] => calls.filter((c) => c[0] === n)

beforeEach(() => {
  calls = []
  events = []
  tick = null
  period = null
  states = new Map([['feat/x', 'merged']])
  latest = { number: 87, state: 'merged', title: 't', url: 'u' }
  ancestor = true
  outcome = { kind: 'proposeRemoval', steps: [remoteOk] }
  removeError = null
  ignored = []
  tabMerges = {}
  list = [
    { path: '/r', branch: 'main', head: 'b'.repeat(40), isMain: true },
    { path: '/r/wt', branch: 'feat/x', head: OID, isMain: false },
  ]
})

describe('createMergedWatch', () => {
  it('polls every 60 s once started', () => {
    const w = createMergedWatch(deps())
    w.start()
    expect(period).toBe(60_000)
    expect(tick).not.toBeNull()
  })

  it('polls when a repo is first added, not when added again', async () => {
    const w = createMergedWatch(deps())
    w.addRepo('/r')
    await w.poll()
    w.addRepo('/r')
    await w.poll()
    expect(named('branchStates').length).toBe(2)
    expect(named('cleanup').length).toBe(1)
  })

  it('removes the worktree of a merged PR, then its local branch, and says so', async () => {
    const w = createMergedWatch(deps())
    w.addRepo('/r')
    await w.poll()
    expect(named('cleanup')).toEqual([['cleanup', '/r/wt', { number: 87, branch: 'feat/x', headOid: OID }]])
    const order = calls.filter((c) => c[0] === 'remove' || c[0] === 'deleteLocal')
    expect(order).toEqual([['remove', '/r', '/r/wt'], ['deleteLocal', '/r', 'feat/x']])
    expect(events).toEqual([event({ kind: 'removed', steps: [remoteOk], local: localOk })])
  })

  it('tries a PR once per run', async () => {
    const w = createMergedWatch(deps())
    w.addRepo('/r')
    await w.poll()
    await w.poll()
    expect(named('cleanup').length).toBe(1)
    expect(events.length).toBe(1)
  })

  it('never touches the main checkout', async () => {
    list = [{ path: '/r', branch: 'feat/x', head: OID, isMain: true }]
    const w = createMergedWatch(deps())
    w.addRepo('/r')
    await w.poll()
    expect(named('cleanup')).toEqual([])
    expect(events).toEqual([])
  })

  it('leaves a PR merged from the tab to the tab', async () => {
    tabMerges = { '/r/wt': 87 }
    const w = createMergedWatch(deps())
    w.addRepo('/r')
    await w.poll()
    expect(named('cleanup')).toEqual([])
    expect(events).toEqual([])
    await w.poll()
    expect(named('find').length).toBe(1)
  })

  it('keeps a worktree with commits after the merge', async () => {
    ancestor = false
    const w = createMergedWatch(deps())
    w.addRepo('/r')
    await w.poll()
    expect(named('isAncestor')).toEqual([['isAncestor', '/r/wt', OID]])
    expect(named('cleanup')).toEqual([])
    expect(events).toEqual([event({ kind: 'ahead' })])
  })

  it('waits, saying nothing, while the merged head is not fetched, then handles it', async () => {
    ancestor = null
    const w = createMergedWatch(deps())
    w.addRepo('/r')
    await w.poll()
    expect(named('cleanup')).toEqual([])
    expect(events).toEqual([])
    ancestor = true
    await w.poll()
    expect(named('cleanup').length).toBe(1)
  })

  it.each<CleanupOutcome>([
    { kind: 'dirty', files: 2 },
    { kind: 'switched', branch: 'feat/other', steps: [remoteOk, { step: 'switch', ok: true }] },
    { kind: 'failed', steps: [{ step: 'check', ok: false, message: 'non' }] },
  ])('relays a $kind cleanup as it is, removing nothing', async (o) => {
    outcome = o
    const w = createMergedWatch(deps())
    w.addRepo('/r')
    await w.poll()
    expect(named('remove')).toEqual([])
    expect(named('deleteLocal')).toEqual([])
    expect(events).toEqual([event(o)])
  })

  it('keeps a worktree holding files git ignores, and names them', async () => {
    ignored = ['.env', 'local.db']
    const w = createMergedWatch(deps())
    w.addRepo('/r')
    await w.poll()
    expect(named('remove')).toEqual([])
    expect(named('deleteLocal')).toEqual([])
    expect(events).toEqual([event({ kind: 'ignored', steps: [remoteOk], files: ['.env', 'local.db'] })])
  })

  it('asks gh nothing more for a kept worktree until its HEAD moves', async () => {
    ancestor = false
    const w = createMergedWatch(deps())
    w.addRepo('/r')
    await w.poll()
    await w.poll()
    expect(named('find').length).toBe(1)
    list = [list[0], { ...list[1], head: 'c'.repeat(40) }]
    await w.poll()
    expect(named('find').length).toBe(2)
  })

  it('handles a kept worktree again once its HEAD moves back to the merged head', async () => {
    ancestor = false
    const w = createMergedWatch(deps())
    w.addRepo('/r')
    await w.poll()
    expect(events).toEqual([event({ kind: 'ahead' })])
    ancestor = true
    list = [list[0], { ...list[1], head: 'c'.repeat(40) }]
    await w.poll()
    expect(named('cleanup').length).toBe(1)
    await w.poll()
    expect(named('find').length).toBe(2)
  })

  it('reports a removal git refused, and keeps the local branch', async () => {
    removeError = new Error('contient des fichiers modifiés')
    const w = createMergedWatch(deps())
    w.addRepo('/r')
    await w.poll()
    expect(named('deleteLocal')).toEqual([])
    expect(events).toEqual([event({ kind: 'removeFailed', steps: [remoteOk], message: 'contient des fichiers modifiés' })])
  })

  it('skips a repo gh cannot read, and tries it again next poll', async () => {
    states = new Error('offline')
    const w = createMergedWatch(deps())
    w.addRepo('/r')
    await w.poll()
    states = null
    await w.poll()
    expect(named('cleanup')).toEqual([])
    states = new Map([['feat/x', 'merged']])
    await w.poll()
    expect(named('cleanup').length).toBe(1)
  })

  it('does nothing when the branch has a newer PR still open', async () => {
    latest = { number: 88, state: 'open', title: 't', url: 'u' }
    const w = createMergedWatch(deps())
    w.addRepo('/r')
    await w.poll()
    expect(named('cleanup')).toEqual([])
    expect(events).toEqual([])
  })

  it('waits while another cleanup holds the worktree, then handles it', async () => {
    const lock = createCwdLock()
    let release!: () => void
    const held = lock.tryRun('/r/wt', () => new Promise<void>((r) => { release = r }))
    const w = createMergedWatch(deps({ lock }))
    w.addRepo('/r')
    await w.poll()
    expect(named('cleanup')).toEqual([])
    release()
    await held
    await w.poll()
    expect(named('cleanup').length).toBe(1)
  })

  it('asks once per HEAD about a branch missing from the repo-wide list (past its 200 newest PRs)', async () => {
    states = new Map()
    const w = createMergedWatch(deps())
    w.addRepo('/r')
    await w.poll()
    expect(named('find')).toEqual([['find', 'feat/x']])
    expect(named('cleanup').length).toBe(1)
    await w.poll()
    expect(named('find').length).toBe(1)
  })

  it('stops watching a repo that lists no worktree any more', async () => {
    const w = createMergedWatch(deps())
    list = []
    w.addRepo('/r')
    await w.poll()
    list = [{ path: '/r', branch: 'main', head: 'b'.repeat(40), isMain: true }]
    await w.poll()
    expect(named('branchStates').length).toBe(0)
    w.addRepo('/r')
    await w.poll()
    expect(named('branchStates').length).toBe(1)
  })

  it('runs one poll at a time', async () => {
    const w = createMergedWatch(deps())
    w.addRepo('/r')
    await Promise.all([w.poll(), w.poll()])
    expect(named('cleanup').length).toBe(1)
  })

  it('goes on with the other worktrees when one throws', async () => {
    list = [...list, { path: '/r/wt2', branch: 'feat/y', head: OID, isMain: false }]
    states = new Map([['feat/x', 'merged'], ['feat/y', 'merged']])
    const w = createMergedWatch(deps({
      gateway: {
        branchStates: async () => states as Map<string, BranchPrState>,
        find: async (_cwd, branch) => {
          if (branch === 'feat/y') throw new Error('boom')
          return latest
        },
        view: async (_cwd, n) => ({ number: n, state: 'merged', head: 'feat/x', headOid: OID } as PrDetail),
      },
    }))
    w.addRepo('/r')
    await w.poll()
    expect(named('cleanup').length).toBe(1)
  })
})

describe('createCwdLock', () => {
  it('refuses a held key, and releases it even when the work fails', async () => {
    const lock = createCwdLock()
    let release!: () => void
    const held = lock.tryRun('/a', () => new Promise<void>((r) => { release = r }))
    expect(await lock.tryRun('/a', async () => 1)).toBeNull()
    expect(await lock.tryRun('/b', async () => 2)).toBe(2)
    release()
    await held
    await expect(lock.tryRun('/a', async () => { throw new Error('x') })).rejects.toThrow('x')
    expect(await lock.tryRun('/a', async () => 3)).toBe(3)
  })
})

describe('runExclusive', () => {
  it('runs while nobody holds the worktree, and says so when someone does, running nothing', async () => {
    const lock = createCwdLock()
    expect(await runExclusive(lock, '/w', async () => 7)).toBe(7)
    let release!: () => void
    const held = lock.tryRun('/w', () => new Promise<void>((ok) => { release = ok }))
    let ran = false
    await expect(runExclusive(lock, '/w', async () => { ran = true })).rejects.toThrow('Un nettoyage de ce worktree est déjà en cours')
    expect(ran).toBe(false)
    release()
    await held
  })
})
