import { create } from 'zustand'
import type { NewWorktree } from '../../shared/api'
import type { Workspace, Worktree } from '../../shared/types'
import { EMPTY_GROUPS, type WorktreeGroups } from '../../shared/worktreeGroups'
import { useApp } from '../store'
import { moveTo, prune } from './worktreeGroups'

/** Only a 'ready' store may save: groups that were not read must never be written over the stored ones. */
interface GroupsState { folder: string | null; groups: WorktreeGroups; error: string | null; status: 'loading' | 'ready' | 'failed' }

export const useGroups = create<GroupsState>(() => ({ folder: null, groups: EMPTY_GROUPS, error: null, status: 'loading' }))

const message = (e: unknown): string => (e instanceof Error ? e.message : String(e))

// A save always goes to the folder the groups were loaded for, even if another folder opened since.
function save(folder: string, groups: WorktreeGroups): void {
  window.canopy.setWorktreeGroups(folder, groups).then(
    () => { if (useGroups.getState().folder === folder) useGroups.setState({ error: null }) },
    (e) => { if (useGroups.getState().folder === folder) useGroups.setState({ error: `Enregistrement des groupes impossible : ${message(e)}` }) }
  )
}

/**
 * Applies `fn` to the groups; `null` or the same object means nothing to do. Paths of worktrees that are gone are
 * dropped, but only after a complete scan: a repo that could not be read, or past the limit, has no entries at all.
 */
export function updateGroups(fn: (g: WorktreeGroups) => WorktreeGroups | null): void {
  const { folder, groups, status } = useGroups.getState()
  if (folder === null || status !== 'ready') return
  const next = fn(groups)
  if (next === null || next === groups) return
  const workspace = useApp.getState().workspace
  // The worktrees of an unread repo may live anywhere: skipping the whole prune is the only safe rule.
  const complete = workspace !== null && workspace.failed.length === 0 && !workspace.truncated
  const pruned = complete ? prune(next, workspace.entries.map((e) => e.worktree.path)) : next
  useGroups.setState({ groups: pruned })
  save(folder, pruned)
}

// Paths forgotten while the groups of `pendingFolder` are not readable yet; applied when a load succeeds.
let pending = new Set<string>()
let pendingFolder: string | null = null

/** Takes a deleted worktree out of its group; no prune, the workspace may still list it. Queued until the groups are loaded. */
export function forgetPath(path: string): void {
  const { folder, groups, status } = useGroups.getState()
  if (folder === null) return
  if (status !== 'ready') {
    if (pendingFolder !== folder) { pending = new Set(); pendingFolder = folder }
    pending.add(path)
    return
  }
  const next = moveTo(groups, path, null)
  if (next === groups) return
  useGroups.setState({ groups: next })
  save(folder, next)
}

/**
 * Creates a worktree that arrives ungrouped: one removed outside Canopy never went through `forgetPath`, and a new
 * worktree at its path would come back in its old group.
 */
export async function createWorktree(repo: string, o: NewWorktree): Promise<Worktree> {
  const wt = await window.canopy.createWorktree(repo, o)
  forgetPath(wt.path)
  return wt
}

/** Loads the groups of each folder the app opens; a failed read is tried again at the next workspace change. Returns the stop function. */
export function connectGroups(): () => void {
  let token = 0
  let current: string | null = null
  let seen: Workspace | null = null
  const sync = (workspace: Workspace | null): void => {
    const root = workspace?.root ?? null
    const retry = root !== null && root === current && workspace !== seen && useGroups.getState().status === 'failed'
    seen = workspace
    if (root === current && !retry) return
    current = root
    if (!retry) { pending = new Set(); pendingFolder = null }
    const mine = ++token
    // A retry keeps its error on screen until a read succeeds.
    useGroups.setState(retry ? { status: 'loading' } : { folder: root, groups: EMPTY_GROUPS, error: null, status: 'loading' })
    if (root === null) return
    window.canopy.worktreeGroups(root).then(
      (groups) => {
        if (mine !== token) return
        let next = groups
        if (pendingFolder === root) for (const p of pending) next = moveTo(next, p, null)
        pending = new Set(); pendingFolder = null
        useGroups.setState({ groups: next, error: null, status: 'ready' })
        if (next !== groups) save(root, next)
      },
      (e) => { if (mine === token) useGroups.setState({ status: 'failed', error: `Lecture des groupes impossible : ${message(e)}` }) }
    )
  }
  sync(useApp.getState().workspace)
  return useApp.subscribe((s) => sync(s.workspace))
}
