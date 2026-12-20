import type { CheckOutcome, PrUser } from './pr'

/** Why a PR waits for the viewer: a review asked of them (or of one of their teams), or an assignment. */
export type ReviewReason = 'review' | 'assigned'

/** An open PR waiting for the viewer, as GitHub's search returns it. */
export interface ReviewQueuePr {
  /** The base repo, on GitHub. */
  owner: string
  name: string
  number: number
  title: string
  url: string
  author: PrUser
  head: string
  /** The head's repo; null when the fork was deleted. */
  headRepo: { owner: string; name: string } | null
  /** The head lives in another repo than the base, or in a deleted one. */
  fork: boolean
  draft: boolean
  updatedAt: string
  /** The head commit's check rollup; null without checks. */
  checks: CheckOutcome | null
  reasons: ReviewReason[]
  /** The author is not an owner, member or collaborator of the base repo (or GitHub did not say): testing runs a stranger's code. */
  outsider: boolean
}

/** A queued PR with the repo open in Canopy it belongs to. */
export interface ReviewQueueItem extends ReviewQueuePr {
  /** Main checkout of the matching repo; null: not open in Canopy (« non ouverte »). */
  repo: string | null
}

/** `pr:reviewQueue` and the `pr:reviewQueueChanged` payload. */
export interface ReviewQueue {
  /** Newest update first. Kept from the last read when a refresh fails. */
  items: ReviewQueueItem[]
  /** ISO time of the last successful read; null: never read. */
  fetchedAt: string | null
  /** gh missing or logged out: `error` says what to do, `items` is empty. */
  unavailable: boolean
  /** What the last refresh failed with; null when it worked. */
  error: string | null
  /** Review worktrees whose review is over, offered for cleanup. Kept from the last read when a refresh fails. */
  done: ReviewDone[]
}

/** A worktree « Tester » created for a PR under review: what its cleanup needs once the review is over. */
export interface ReviewMark {
  /** Main checkout of its repo. */
  root: string
  /** The PR's base repo, on GitHub. */
  owner: string
  name: string
  number: number
  title: string
  /** Its local branch: `pr/<n>-…` for a fork. */
  branch: string
  fork: boolean
}

/** Why a review is over: the PR was merged, closed, or left the queue while open (my review sent). */
export type ReviewDoneReason = 'merged' | 'closed' | 'reviewed'

/** A review worktree whose review is over. */
export interface ReviewDone extends ReviewMark {
  path: string
  reason: ReviewDoneReason
}

/** Shown instead of the list when gh is missing or logged out. */
export const GH_LOGIN_HINT = 'Connecte gh avec gh auth login'

/** GitHub names are case-insensitive: `Acme/Web` is `acme/web`. */
export const sameRepo = (a: { owner: string; name: string }, b: { owner: string; name: string }): boolean =>
  a.owner.toLowerCase() === b.owner.toLowerCase() && a.name.toLowerCase() === b.name.toLowerCase()
