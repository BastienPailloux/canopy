import type { PrState } from '../../shared/pr'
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
