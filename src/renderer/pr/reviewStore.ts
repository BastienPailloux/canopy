import { create } from 'zustand'
import type { ReviewDone, ReviewQueue, ReviewQueueItem } from '../../shared/reviewQueue'
import { isUnder, type WorkspaceEntry, type Worktree } from '../../shared/types'
import { selectRepoFlow } from '../shell/repoActions'
import { forget } from '../shell/useWorktrees'
import { useApp } from '../store'
import { runPrTest, selectTerminal, setTerminalsOpen } from '../terminal/terminalStore'
import { rescan } from '../tickets/launchFlow'
import { errorText } from './mergeModel'
import { isTesting, localWorktree, needsWarning, testKey, updateNote, type ReviewScope, type TestState } from './reviewModel'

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
  /** « Tester » of each PR, by `testKey`: kept after the screen is left, so a failure still shows on return. */
  tests: Record<string, TestState>
  /** PRs (`testKey`) whose outsider warning was accepted: it is asked once, before the first test. */
  warned: string[]
}

export const useReview = create<ReviewState>(() => ({
  queue: null, refreshing: false, scope: 'all', hideDrafts: false, worktrees: {}, error: null, tests: {}, warned: []
}))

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

/** Selects the worktree at `path` of `repo`, opening its folder first if another is shown. False when it cannot. */
async function showWorktree(repo: string, path: string): Promise<boolean> {
  if (!findEntry(path)) {
    if (!useApp.getState().workspace?.entries.some((e) => e.repo === repo)) {
      // Recent folders come most recent first: the one Canopy would open again.
      const folder = (await window.canopy.recentRepos().catch((): string[] => [])).find((f) => isUnder([f], repo))
      if (!folder || !(await selectRepoFlow(folder))) return false
    }
    // Just created: the open folder's last scan does not have it yet.
    if (!findEntry(path)) await rescan(repo)
  }
  const entry = findEntry(path)
  if (!entry) return false
  useApp.getState().selectEntry(entry)
  return true
}

/** Shows the PR's worktree on the PR tab, opening its folder first if another is shown. False when it cannot. */
export async function openReviewItem(item: ReviewQueueItem): Promise<boolean> {
  const wt = worktreeFor(item)
  if (!wt || item.repo === null || !(await showWorktree(item.repo, wt.path))) return false
  useApp.getState().setView('pr')
  return true
}

const setTest = (key: string, t: TestState | null): void => {
  useReview.setState((s) => {
    const { [key]: _old, ...rest } = s.tests
    return { tests: t === null ? rest : { ...rest, [key]: t } }
  })
}

/** The outsider warning answered « Annuler »: the row is as before. */
export const cancelTest = (item: ReviewQueueItem): void => setTest(testKey(item), null)

/**
 * « Tester »: the PR fetched into its worktree, which gets selected, then its setup and services, then the app in the
 * browser and the PR tab. Each step shows in the row; a failure stops there and shows its terminal, removing nothing.
 * Someone else's code (a fork, an outsider) waits on the warning first, until `confirmed`.
 */
export async function testReviewItem(item: ReviewQueueItem, o: { confirmed?: boolean } = {}): Promise<void> {
  const repo = item.repo
  if (repo === null) return
  const key = testKey(item)
  if (isTesting(useReview.getState().tests[key])) return
  if (needsWarning(item) && !useReview.getState().warned.includes(key)) {
    if (!o.confirmed) {
      setTest(key, { stage: 'warn' })
      return
    }
    useReview.setState((s) => ({ warned: [...s.warned, key] }))
  }
  setTest(key, { stage: 'fetching' })
  let opened
  try {
    opened = await window.canopy.prOpenWorktree(repo, item.number)
  } catch (e) {
    setTest(key, { stage: 'failed', step: 'fetching', message: errorText(e) })
    return
  }
  const cwd = opened.worktree.path
  if (!(await showWorktree(repo, cwd))) {
    setTest(key, { stage: 'failed', step: 'fetching', message: 'Worktree introuvable : actualise la liste.' })
    return
  }
  // New commits may bring new dependencies: the setup runs again even on a PR already launched.
  const fresh = opened.outcome === 'created' || opened.outcome === 'updated'
  const outcome = await runPrTest(cwd, { onStep: (stage) => setTest(key, { stage }), fresh })
  switch (outcome.kind) {
    case 'nothing':
      setTest(key, { stage: 'unconfigured' })
      return
    case 'refused':
      setTest(key, { stage: 'refused' })
      return
    case 'failed':
      setTest(key, { stage: 'failed', step: outcome.step, message: outcome.message })
      if (outcome.terminal) {
        setTerminalsOpen(true)
        selectTerminal(cwd, outcome.terminal)
        // The terminal panel lives in Sessions.
        if (useApp.getState().worktree === cwd) useApp.getState().setView('sessions')
      }
      return
    case 'ready': {
      const port = outcome.services[0]?.port
      const url = port === undefined ? null : `http://localhost:${port}`
      setTest(key, { stage: 'ready', url, note: updateNote(opened.outcome) })
      if (url) void window.canopy.openExternal(url).catch(() => undefined)
      if (useApp.getState().worktree === cwd) useApp.getState().setView('pr')
    }
  }
}

/**
 * « Supprimer le worktree et arrêter ses services », confirmed in the removal dialog: main removes it with what runs
 * there. Rejects with main's reason, the line staying, for the dialog to show.
 */
export async function cleanReview(done: ReviewDone, force: boolean): Promise<void> {
  await window.canopy.prRemoveReviewWorktree(done.path, force)
  forget(done.path)
  useReview.setState((s) => (s.queue ? { queue: { ...s.queue, done: s.queue.done.filter((d) => d.path !== done.path) } } : {}))
  await rescan(done.root)
}
