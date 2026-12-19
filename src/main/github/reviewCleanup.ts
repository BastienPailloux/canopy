import type { PrState } from '../../shared/pr'
import { git } from '../git/exec'
import { isReviewBranch, pullRef } from '../git/prWorktree'
import { hasRef, listWorktrees } from '../git/worktrees'
import type { CwdLock } from './mergedWatch'
import { sameRepo, type ReviewDone, type ReviewMark, type ReviewQueuePr } from '../../shared/reviewQueue'

export interface FinishedReviewsDeps {
  marks: Record<string, ReviewMark>
  /** The PRs still waiting for me, as GitHub just said. */
  queue: ReviewQueuePr[]
  prState: (m: ReviewMark) => Promise<PrState>
  /** Worktree paths of the repo at `root`; null when they cannot be read. */
  listed: (root: string) => Promise<string[] | null>
  /** Drops the mark of a worktree that no longer exists. */
  forget: (path: string) => void
}

const REASON: Record<PrState, ReviewDone['reason']> = { merged: 'merged', closed: 'closed', open: 'reviewed', draft: 'reviewed' }

/**
 * The review worktrees whose PR left the queue: merged, closed, or my review sent. A PR whose state cannot be read is
 * left out, asked again next time: offering a cleanup on a guess is not worth it. A worktree gone from git's list
 * loses its mark; one of a repo git cannot list keeps it.
 */
export async function finishedReviews(d: FinishedReviewsDeps): Promise<ReviewDone[]> {
  const waiting = (m: ReviewMark): boolean => d.queue.some((q) => q.number === m.number && sameRepo(q, m))
  const entries = Object.entries(d.marks).filter(([, m]) => !waiting(m))
  const lists = new Map<string, Promise<string[] | null>>()
  const listOf = (root: string): Promise<string[] | null> => {
    if (!lists.has(root)) lists.set(root, d.listed(root).catch(() => null))
    return lists.get(root)!
  }
  const found = await Promise.all(entries.map(async ([path, m]): Promise<ReviewDone | null> => {
    const list = await listOf(m.root)
    if (list === null) return null
    if (!list.includes(path)) {
      d.forget(path)
      return null
    }
    const state = await d.prState(m).catch(() => null)
    return state === null ? null : { ...m, path, reason: REASON[state] }
  }))
  return found.filter((f): f is ReviewDone => f !== null)
}

/**
 * What a review worktree's commits are counted from before a removal: a fork's branch has no upstream, and against the
 * base every commit of the PR would count as lost. The PR head fetched holds them all; gone (deleted, a new clone),
 * the base still counts them, more than are at stake, rather than blocking the cleanup.
 */
export async function risksBase(root: string, mark: ReviewMark | undefined, base: string): Promise<string> {
  if (!mark?.fork || !(await hasRef(root, pullRef(mark.number)))) return base
  return pullRef(mark.number)
}

/** Deletes the `pr/<n>-…` branch made for a fork PR, only if Canopy made it and no worktree has it. */
export async function deleteReviewBranch(root: string, branch: string): Promise<boolean> {
  if (!(await isReviewBranch(root, branch))) return false
  if ((await listWorktrees(root)).some((w) => w.branch === branch)) return false
  await git(root, ['branch', '-D', '--', branch])
  return true
}

/** Drops the head of PR `n` fetched by « Tester »: it keeps a fork's objects from being collected. Testing again fetches it anew. */
export async function deletePullRef(root: string, n: number): Promise<void> {
  await git(root, ['update-ref', '-d', pullRef(n)])
}

export interface RemoveReviewDeps {
  marks: () => Record<string, ReviewMark>
  /**
   * Removes the worktree, stops its sessions, terminals and services, forgets what the store kept for it (the review
   * queue is then read again).
   */
  remove: (repo: string, path: string, force: boolean) => Promise<void>
  deleteBranch: (root: string, branch: string) => Promise<boolean>
  deletePullRef: (root: string, n: number) => Promise<void>
  /** Shared with the merged-PR watch: one cleanup per worktree at a time. */
  lock: CwdLock
}

/**
 * « Supprimer le worktree et arrêter ses services », once the user confirmed in the dialog that showed the risks.
 * Only a worktree marked for review, removed from the repo the mark names: the renderer says which one, not where.
 */
export async function removeReviewWorktree(d: RemoveReviewDeps, path: string, force: boolean): Promise<void> {
  const mark = Object.hasOwn(d.marks(), path) ? d.marks()[path] : undefined
  if (!mark) throw new Error('Ce worktree n’a pas été ouvert pour une relecture : rien n’a été supprimé')
  const ran = await d.lock.tryRun(path, async () => {
    await d.remove(mark.root, path, force)
    // The worktree is gone either way: refs left behind are only clutter.
    if (mark.fork) await d.deleteBranch(mark.root, mark.branch).catch(() => false)
    await d.deletePullRef(mark.root, mark.number).catch(() => undefined)
    return true
  })
  if (ran === null) throw new Error('Un nettoyage de ce worktree est déjà en cours')
}
