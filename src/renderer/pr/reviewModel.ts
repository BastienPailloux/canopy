import type { CheckOutcome } from '../../shared/pr'
import type { ReviewQueue, ReviewQueueItem, ReviewReason } from '../../shared/reviewQueue'
import type { Worktree } from '../../shared/types'

/** All the repos, or only the one shown. */
export type ReviewScope = 'all' | 'repo'

export interface ReviewFilter { scope: ReviewScope; hideDrafts: boolean }

/** Why a PR of a repo not open in Canopy can only be seen on GitHub. */
export const NOT_OPEN_HINT = 'Ouvre ce dépôt dans Canopy pour la tester'

/** The PRs the filters keep, in the queue's order. */
export function filterQueue(items: ReviewQueueItem[], f: ReviewFilter, currentRepo: string | null): ReviewQueueItem[] {
  return items.filter((i) => (f.scope === 'all' || (currentRepo !== null && i.repo === currentRepo)) && !(f.hideDrafts && i.draft))
}

/**
 * The worktree of `worktrees` (those of the PR's repo) already on the PR's branch. Never for a fork: `patch-1` there
 * says nothing of a local `patch-1`.
 */
export function localWorktree(item: ReviewQueueItem, worktrees: Worktree[]): Worktree | null {
  if (item.repo === null || item.fork) return null
  return worktrees.find((w) => w.branch === item.head) ?? null
}

/** What a row offers: a repo open in Canopy can test and open the PR, once it has a worktree; another only GitHub. */
export type RowActions = { local: false; hint: string } | { local: true; worktree: Worktree | null }

export function rowActions(item: ReviewQueueItem, worktree: Worktree | null): RowActions {
  return item.repo === null ? { local: false, hint: NOT_OPEN_HINT } : { local: true, worktree }
}

export function reasonText(reasons: ReviewReason[]): string {
  const review = reasons.includes('review')
  const assigned = reasons.includes('assigned')
  if (review && assigned) return 'Relecture demandée · assignée'
  return review ? 'Relecture demandée' : 'Assignée'
}

const CHECKS: Record<CheckOutcome, string> = { success: 'Checks OK', failure: 'Checks en échec', pending: 'Checks en cours', neutral: 'Checks neutres' }

export const checksText = (c: CheckOutcome | null): string => (c === null ? 'Sans checks' : CHECKS[c])

/** What the screen shows below its alerts. */
export type ScreenState = 'loading' | 'unknown' | 'unavailable' | 'empty' | 'filtered' | 'list'

/**
 * `shown`: the PRs the filters keep. A queue never read (`fetchedAt` null: the first read failed) is `unknown`, never
 * « Aucune PR ne t'attend » : nothing is known of it.
 */
export function screenState(queue: ReviewQueue | null, ipcError: string | null, shown: number): ScreenState {
  if (queue === null) return ipcError ? 'unknown' : 'loading'
  if (queue.unavailable) return 'unavailable'
  if (queue.fetchedAt === null) return 'unknown'
  if (queue.items.length === 0) return 'empty'
  return shown === 0 ? 'filtered' : 'list'
}
