import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { EMPTY_GROUPS, type WorktreeGroups } from '../../src/shared/worktreeGroups'
import type { Workspace } from '../../src/shared/types'
import { connectGroups, createWorktree, forgetPath, updateGroups, useGroups } from '../../src/renderer/shell/groupStore'
import { useApp } from '../../src/renderer/store'

const group = (paths: string[]): WorktreeGroups => ({ groups: [{ id: 'g1', name: 'Pause', icon: 'pause', color: 'gray', collapsed: false, paths }] })
const ws = (root: string, paths: string[], over: Partial<Workspace> = {}): Workspace =>
  ({ root, truncated: false, failed: [], entries: paths.map((p) => ({ worktree: { path: p } })), ...over } as unknown as Workspace)
const flush = async (): Promise<void> => { for (let i = 0; i < 10; i++) await Promise.resolve() }

describe('group store', () => {
  let stop: (() => void) | null
  let load: ReturnType<typeof vi.fn>
  let save: ReturnType<typeof vi.fn>
  let create: ReturnType<typeof vi.fn>

  beforeEach(() => {
    stop = null
    load = vi.fn(async () => EMPTY_GROUPS)
    save = vi.fn(async () => undefined)
    create = vi.fn(async (_repo: string, o: { name: string }) => ({ path: `/a/.worktrees/${o.name}`, branch: o.name, head: 'abc', isMain: false }))
    useApp.setState({ workspace: null })
    useGroups.setState({ folder: null, groups: EMPTY_GROUPS, error: null, status: 'loading' })
    vi.stubGlobal('window', { canopy: { worktreeGroups: load, setWorktreeGroups: save, createWorktree: create } })
  })
  afterEach(() => { stop?.(); vi.unstubAllGlobals() })

  it('loads the groups of the opened folder', async () => {
    load.mockResolvedValue(group(['/a/x']))
    stop = connectGroups()
    useApp.setState({ workspace: ws('/a', ['/a/x']) })
    await flush()
    expect(load).toHaveBeenCalledWith('/a')
    expect(useGroups.getState().folder).toBe('/a')
    expect(useGroups.getState().groups).toEqual(group(['/a/x']))
  })

  it('ignores a late load of the previous folder', async () => {
    let resolveA!: (g: WorktreeGroups) => void
    load.mockImplementation((f: string) => f === '/a' ? new Promise((r) => { resolveA = r }) : Promise.resolve(group(['/b/y'])))
    stop = connectGroups()
    useApp.setState({ workspace: ws('/a', ['/a/x']) })
    useApp.setState({ workspace: ws('/b', ['/b/y']) })
    await flush()
    resolveA(group(['/a/x']))
    await flush()
    expect(useGroups.getState().folder).toBe('/b')
    expect(useGroups.getState().groups).toEqual(group(['/b/y']))
  })

  it('resets when the workspace closes', async () => {
    load.mockResolvedValue(group(['/a/x']))
    stop = connectGroups()
    useApp.setState({ workspace: ws('/a', ['/a/x']) })
    await flush()
    useApp.setState({ workspace: null })
    expect(useGroups.getState()).toMatchObject({ folder: null, groups: EMPTY_GROUPS, error: null })
  })

  it('keeps empty groups and reports a failed load', async () => {
    load.mockRejectedValue(new Error('boom'))
    stop = connectGroups()
    useApp.setState({ workspace: ws('/a', []) })
    await flush()
    expect(useGroups.getState().groups).toBe(EMPTY_GROUPS)
    expect(useGroups.getState().error).toBe('Lecture des groupes impossible : boom')
  })

  it('retries a failed load on the next workspace change of the same folder', async () => {
    load.mockRejectedValueOnce(new Error('boom')).mockResolvedValue(group(['/a/x']))
    stop = connectGroups()
    const first = ws('/a', ['/a/x'])
    useApp.setState({ workspace: first })
    await flush()
    expect(useGroups.getState().status).toBe('failed')
    // Not a workspace change: no new read.
    useApp.setState({ workspace: first, dialog: null })
    await flush()
    expect(load).toHaveBeenCalledTimes(1)
    useApp.setState({ workspace: ws('/a', ['/a/x']) })
    await flush()
    expect(load).toHaveBeenCalledTimes(2)
    expect(useGroups.getState()).toMatchObject({ folder: '/a', groups: group(['/a/x']), error: null, status: 'ready' })
  })

  it('saves under the folder it was loaded for', async () => {
    stop = connectGroups()
    useApp.setState({ workspace: ws('/a', ['/a/x']) })
    await flush()
    updateGroups(() => group(['/a/x']))
    useApp.setState({ workspace: ws('/b', ['/b/y']) })
    expect(save).toHaveBeenCalledWith('/a', group(['/a/x']))
  })

  it('updateGroups prunes paths missing from the workspace before saving', async () => {
    stop = connectGroups()
    useApp.setState({ workspace: ws('/a', ['/a/x']) })
    await flush()
    updateGroups(() => group(['/a/x', '/a/gone']))
    expect(save).toHaveBeenCalledWith('/a', group(['/a/x']))
    expect(useGroups.getState().groups).toEqual(group(['/a/x']))
  })

  it('updateGroups keeps every path while a repo of the folder could not be read', async () => {
    // First scan of the session: the unreadable repo /a/b has no entries at all, its grouped worktree must stay.
    load.mockResolvedValue(group(['/a/x', '/a/b/.worktrees/y']))
    stop = connectGroups()
    useApp.setState({ workspace: ws('/a', ['/a/x'], { failed: ['/a/b'] }) })
    await flush()
    updateGroups((g) => ({ groups: g.groups.map((x) => ({ ...x, collapsed: true })) }))
    expect(save).toHaveBeenCalledWith('/a', { groups: [{ ...group([]).groups[0], collapsed: true, paths: ['/a/x', '/a/b/.worktrees/y'] }] })
  })

  it('updateGroups keeps every path while the folder lists only its first repos', async () => {
    load.mockResolvedValue(group(['/a/x', '/a/z/.worktrees/y']))
    stop = connectGroups()
    useApp.setState({ workspace: ws('/a', ['/a/x'], { truncated: true }) })
    await flush()
    updateGroups((g) => ({ groups: g.groups.map((x) => ({ ...x, collapsed: true })) }))
    expect(save).toHaveBeenCalledWith('/a', { groups: [{ ...group([]).groups[0], collapsed: true, paths: ['/a/x', '/a/z/.worktrees/y'] }] })
  })

  it('a null update saves nothing', async () => {
    stop = connectGroups()
    useApp.setState({ workspace: ws('/a', ['/a/x']) })
    await flush()
    updateGroups(() => null)
    updateGroups((g) => g)
    expect(save).not.toHaveBeenCalled()
  })

  it('does nothing without a folder', () => {
    updateGroups(() => group([]))
    expect(save).not.toHaveBeenCalled()
  })

  it('a failed save sets the error and keeps the new state, a later save clears it', async () => {
    stop = connectGroups()
    useApp.setState({ workspace: ws('/a', ['/a/x']) })
    await flush()
    save.mockRejectedValueOnce(new Error('disque plein'))
    updateGroups(() => group(['/a/x']))
    await flush()
    expect(useGroups.getState().error).toBe('Enregistrement des groupes impossible : disque plein')
    expect(useGroups.getState().groups).toEqual(group(['/a/x']))
    updateGroups(() => group([]))
    await flush()
    expect(useGroups.getState().error).toBeNull()
  })

  it('forgetPath removes the path and saves, even while the workspace still lists it', async () => {
    load.mockResolvedValue(group(['/a/x']))
    stop = connectGroups()
    useApp.setState({ workspace: ws('/a', ['/a/x']) })
    await flush()
    forgetPath('/a/x')
    expect(save).toHaveBeenCalledWith('/a', group([]))
    expect(useGroups.getState().groups).toEqual(group([]))
  })

  it('a worktree created at the path of a vanished grouped one arrives ungrouped', async () => {
    // Removed outside Canopy, the old worktree never went through forgetPath: its path is still in the group.
    load.mockResolvedValue(group(['/a/.worktrees/x']))
    stop = connectGroups()
    useApp.setState({ workspace: ws('/a', ['/a']) })
    await flush()
    const wt = await createWorktree('/a', { name: 'x', branch: 'x' })
    expect(create).toHaveBeenCalledWith('/a', { name: 'x', branch: 'x' })
    expect(wt.path).toBe('/a/.worktrees/x')
    expect(useGroups.getState().groups).toEqual(group([]))
    expect(save).toHaveBeenCalledWith('/a', group([]))
  })

  it('a failed creation leaves the groups alone', async () => {
    load.mockResolvedValue(group(['/a/.worktrees/x']))
    create.mockRejectedValueOnce(new Error('existe déjà'))
    stop = connectGroups()
    useApp.setState({ workspace: ws('/a', ['/a']) })
    await flush()
    await expect(createWorktree('/a', { name: 'x', branch: 'x' })).rejects.toThrow('existe déjà')
    expect(save).not.toHaveBeenCalled()
  })

  it('an update before the load resolves saves nothing and the loaded groups show', async () => {
    let resolve!: (g: WorktreeGroups) => void
    load.mockImplementation(() => new Promise((r) => { resolve = r }))
    stop = connectGroups()
    useApp.setState({ workspace: ws('/a', ['/a/x']) })
    updateGroups(() => group(['/a/x']))
    expect(save).not.toHaveBeenCalled()
    resolve(group(['/a/x']))
    await flush()
    expect(useGroups.getState().groups).toEqual(group(['/a/x']))
    expect(useGroups.getState().status).toBe('ready')
  })

  it('an update after a failed load saves nothing', async () => {
    load.mockRejectedValue(new Error('boom'))
    stop = connectGroups()
    useApp.setState({ workspace: ws('/a', ['/a/x']) })
    await flush()
    expect(useGroups.getState().status).toBe('failed')
    updateGroups(() => group(['/a/x']))
    forgetPath('/a/x')
    expect(save).not.toHaveBeenCalled()
    expect(useGroups.getState().groups).toBe(EMPTY_GROUPS)
  })

  it('a late save error for the previous folder does not set the error on the new one', async () => {
    let reject!: (e: Error) => void
    stop = connectGroups()
    useApp.setState({ workspace: ws('/a', ['/a/x']) })
    await flush()
    save.mockImplementationOnce(() => new Promise((_, r) => { reject = r }))
    updateGroups(() => group(['/a/x']))
    useApp.setState({ workspace: ws('/b', ['/b/y']) })
    await flush()
    reject(new Error('late'))
    await flush()
    expect(useGroups.getState().folder).toBe('/b')
    expect(useGroups.getState().error).toBeNull()
  })

  describe('forgetting while the groups load', () => {
    it('a path forgotten during the load leaves its group once loaded (and is saved)', async () => {
      let resolve!: (g: WorktreeGroups) => void
      load.mockImplementation(() => new Promise((r) => { resolve = r }))
      stop = connectGroups()
      useApp.setState({ workspace: ws('/a', ['/a/x']) })
      forgetPath('/a/x')
      expect(save).not.toHaveBeenCalled()
      resolve(group(['/a/x']))
      await flush()
      expect(useGroups.getState().status).toBe('ready')
      expect(useGroups.getState().groups).toEqual(group([]))
      expect(save).toHaveBeenCalledTimes(1)
      expect(save).toHaveBeenCalledWith('/a', group([]))
    })

    it('a path forgotten after a failed load leaves its group after the retry', async () => {
      load.mockRejectedValueOnce(new Error('boom'))
      load.mockResolvedValue(group(['/a/x']))
      stop = connectGroups()
      useApp.setState({ workspace: ws('/a', ['/a/x']) })
      await flush()
      expect(useGroups.getState().status).toBe('failed')
      forgetPath('/a/x')
      expect(save).not.toHaveBeenCalled()
      useApp.setState({ workspace: ws('/a', ['/a/x']) })
      await flush()
      expect(useGroups.getState().status).toBe('ready')
      expect(useGroups.getState().groups).toEqual(group([]))
      expect(save).toHaveBeenCalledWith('/a', group([]))
    })

    it('pending forgets do not carry over to another folder', async () => {
      load.mockImplementation(async (f: string) => group([f === '/a' ? '/a/x' : '/b/x']))
      stop = connectGroups()
      useApp.setState({ workspace: ws('/a', ['/a/x']) })
      forgetPath('/b/x')
      useApp.setState({ workspace: ws('/b', ['/b/x']) })
      await flush()
      expect(useGroups.getState().groups).toEqual(group(['/b/x']))
      expect(save).not.toHaveBeenCalled()
    })
  })
})
