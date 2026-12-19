import { create } from 'zustand'
import type { ReviewQueue, ReviewQueueItem } from '../../shared/reviewQueue'
import { isUnder, type WorkspaceEntry, type Worktree } from '../../shared/types'
import { selectRepoFlow } from '../shell/repoActions'
import { useApp } from '../store'
import { testPR } from '../terminal/terminalStore'
import { errorText } from './mergeModel'
import { localWorktree, type ReviewScope } from './reviewModel'

interface ReviewState {
  /** Null until main has answered once. */
  queue: ReviewQueue | null
  /** A « Rafraîchir » asked here is running. */
  refreshing: boolean
  scope: ReviewScope
  hideDrafts: boolean
  /** Worktrees of the queue's repos other than the shown one, whose list `useApp` already holds. */
  worktrees: Record<string, Worktree[]>
  /** Why the last read asked here failed (the IPC itself, not GitHub: that one is in `queue.error`). */
  error: string | null
}

export const useReview = create<ReviewState>(() => ({ queue: null, refreshing: false, scope: 'all', hideDrafts: false, worktrees: {}, error: null }))

/** The badge: every PR waiting, whatever the filters. */
export const reviewCount = (s: Pick<ReviewState, 'queue'>): number => s.queue?.items.length ?? 0

let listing = 0

/** The worktrees of every repo of the queue but the shown one, to say which PR already has its own. */
async function listWorktrees(queue: ReviewQueue): Promise<void> {
  const mine = ++listing
  const shown = useApp.getState().repo
  const repos = [...new Set(queue.items.flatMap((i) => (i.repo !== null && i.repo !== shown ? [i.repo] : [])))]
  const lists = await Promise.all(repos.map(async (r) => [r, await window.canopy.listWorktrees(r).catch((): Worktree[] => [])] as const))
  if (mine === listing) useReview.setState({ worktrees: Object.fromEntries(lists) })
}

/** Main's answer to a refresh and its broadcasts can cross: an older read never replaces a newer one. */
function take(next: ReviewQueue): void {
  const current = useReview.getState().queue
  if (current?.fetchedAt && next.fetchedAt && next.fetchedAt < current.fetchedAt) return
  useReview.setState({ queue: next, error: null })
  void listWorktrees(next)
}

/** Asks GitHub again; the list stays as it was when it fails. */
export async function refreshReview(): Promise<void> {
  useReview.setState({ refreshing: true })
  try {
    take(await window.canopy.reviewQueue())
  } catch (e) {
    useReview.setState({ error: errorText(e) })
  } finally {
    useReview.setState({ refreshing: false })
  }
}

/** Reads the queue once, then follows `pr:reviewQueueChanged`; returns the undo. */
export function connectReview(): () => void {
  const off = window.canopy.on('pr:reviewQueueChanged', (q) => take(q as ReviewQueue))
  void refreshReview()
  // Another repo shown: its worktrees come from `useApp`, the one left needs its own list.
  const unsub = useApp.subscribe((s, prev) => {
    const queue = useReview.getState().queue
    if (s.repo !== prev.repo && queue) void listWorktrees(queue)
  })
  return () => { off(); unsub(); listing++ }
}

/** The worktree already on the PR's branch, if any. */
export function worktreeFor(item: ReviewQueueItem): Worktree | null {
  if (item.repo === null) return null
  const app = useApp.getState()
  return localWorktree(item, item.repo === app.repo ? app.worktrees : useReview.getState().worktrees[item.repo] ?? [])
}

const findEntry = (path: string): WorkspaceEntry | undefined => useApp.getState().workspace?.entries.find((e) => e.worktree.path === path)

/** Shows the PR's worktree on the PR tab, opening its folder first if another is shown. False when it cannot. */
export async function openReviewItem(item: ReviewQueueItem): Promise<boolean> {
  const wt = worktreeFor(item)
  if (!wt || item.repo === null) return false
  if (!findEntry(wt.path)) {
    const repo = item.repo
    // Recent folders come most recent first: the one Canopy would open again.
    const folder = (await window.canopy.recentRepos().catch((): string[] => [])).find((f) => isUnder([f], repo))
    if (!folder || !(await selectRepoFlow(folder))) return false
  }
  const entry = findEntry(wt.path)
  if (!entry) return false
  useApp.getState().selectEntry(entry)
  useApp.getState().setView('pr')
  return true
}

/** « Tester »: opens the PR like « Ouvrir », then runs « Tester la PR » in its worktree. */
export async function testReviewItem(item: ReviewQueueItem): Promise<boolean> {
  if (!(await openReviewItem(item))) return false
  const cwd = useApp.getState().worktree
  // testPR shows its own failures in the terminal panel.
  if (cwd) await testPR(cwd)
  return true
}
