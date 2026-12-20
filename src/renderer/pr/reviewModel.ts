import type { CheckOutcome, PrWorktreeOutcome } from '../../shared/pr'
import type { ReviewDoneReason, ReviewQueue, ReviewQueueItem, ReviewReason } from '../../shared/reviewQueue'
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

/** Where « Tester » is for a PR: a step under way, its end, or the warning it waits on. */
export type TestState =
  | { stage: 'warn' }
  | { stage: 'fetching' | 'installing' | 'starting' }
  | { stage: 'ready'; url: string | null; note: string | null }
  | { stage: 'unconfigured' }
  | { stage: 'refused' }
  | { stage: 'failed'; step: 'fetching' | 'installing' | 'starting'; message: string }

/** A PR across repos: GitHub names are case-insensitive. */
export const testKey = (i: Pick<ReviewQueueItem, 'owner' | 'name' | 'number'>): string => `${i.owner}/${i.name}#${i.number}`.toLowerCase()

const FAILED_AT = { fetching: 'Échec à la récupération', installing: "Échec à l'installation", starting: 'Échec au démarrage' } as const
const STEPS = { fetching: 'Récupération…', installing: 'Installation…', starting: 'Démarrage…' } as const

/** The status the row shows; empty while the warning waits. */
export function testStatus(t: TestState): string {
  switch (t.stage) {
    case 'warn': return ''
    case 'ready': return 'Prêt'
    case 'unconfigured': return 'Rien à lancer'
    case 'refused': return 'Non approuvé : rien n’a été lancé'
    case 'failed': return FAILED_AT[t.step]
    default: return STEPS[t.stage]
  }
}

export const isTesting = (t: TestState | undefined): boolean =>
  t !== undefined && (t.stage === 'fetching' || t.stage === 'installing' || t.stage === 'starting')

/** Testing runs the PR's code, install scripts included: someone else's code is said first. */
export const needsWarning = (i: Pick<ReviewQueueItem, 'fork' | 'outsider'>): boolean => i.fork || i.outsider

export const outsiderWarning = (i: Pick<ReviewQueueItem, 'author'>): string =>
  `Ce code vient de ${i.author.login}, hors de ton équipe. Le tester exécute son code sur ta machine, scripts d’installation compris.`

/** What the row adds once ready when the worktree was left as it was: the code tested is not the PR's latest. */
export function updateNote(outcome: PrWorktreeOutcome): string | null {
  if (outcome === 'dirty') return 'Worktree non mis à jour : il a des modifications locales.'
  if (outcome === 'diverged') return 'Worktree non mis à jour : sa branche a divergé de la PR.'
  return null
}

const DONE: Record<ReviewDoneReason, string> = { merged: 'Mergée', closed: 'Fermée', reviewed: 'Plus à relire' }

/** Why a review worktree is offered for cleanup. */
export const doneText = (r: ReviewDoneReason): string => DONE[r]
