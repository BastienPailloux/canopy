import { GH_LOGIN_HINT, type ReviewDone, type ReviewQueue, type ReviewQueuePr } from '../../shared/reviewQueue'
import { isGhUnavailable } from './gateway'
import { attachRepos, type LocalRepo } from './remotes'

const REFRESH_MS = 5 * 60_000

export interface ReviewQueueDeps {
  fetch: () => Promise<ReviewQueuePr[]>
  /** The repos open in Canopy, most recent first, with their GitHub remotes. */
  localRepos: () => Promise<LocalRepo[]>
  broadcast: (event: string, payload: unknown) => void
  setInterval: (fn: () => void, ms: number) => unknown
  /** Whether a Canopy window has the focus: in the background, nobody looks at the list. */
  focused: () => boolean
  now: () => Date
  /** The review worktrees whose review is over, given the PRs still waiting. */
  done?: (prs: ReviewQueuePr[]) => Promise<ReviewDone[]>
}

export interface ReviewQueueService {
  /** The cached queue, without asking GitHub. */
  current(): ReviewQueue
  /** Asks GitHub again; never rejects (a failure is in `error`). Asked during a read, reads once more after it. */
  refresh(): Promise<ReviewQueue>
  /** Refreshes every 5 minutes while focused. */
  start(): void
}

const messageOf = (e: unknown): string => (e instanceof Error ? e.message : String(e))
/** What the renderer would see change: the read time alone is not news. */
const contentOf = (q: ReviewQueue): string => JSON.stringify([q.items, q.unavailable, q.error, q.done])

/** The PRs waiting for the viewer, kept in memory; each change goes out as `pr:reviewQueueChanged`. */
export function createReviewQueue(d: ReviewQueueDeps): ReviewQueueService {
  let queue: ReviewQueue = { items: [], fetchedAt: null, unavailable: false, error: null, done: [] }
  let running: Promise<ReviewQueue> | null = null
  let again: Promise<ReviewQueue> | null = null

  const read = async (): Promise<ReviewQueue> => {
    try {
      const prs = await d.fetch()
      // Unreadable remotes only cost the « open » mark: the list itself is GitHub's.
      const locals = await d.localRepos().catch((): LocalRepo[] => [])
      // Not computable this time: the last ones are still the best guess.
      const done = d.done ? await d.done(prs).catch(() => queue.done) : []
      return { items: attachRepos(prs, locals), fetchedAt: d.now().toISOString(), unavailable: false, error: null, done }
    } catch (e) {
      if (isGhUnavailable(e)) return { ...queue, items: [], unavailable: true, error: GH_LOGIN_HINT, done: [] }
      // Offline, GitHub down: the last list is still the best guess.
      return { ...queue, unavailable: false, error: messageOf(e) }
    }
  }

  const once = (): Promise<ReviewQueue> =>
    read().then((next) => {
      const changed = contentOf(next) !== contentOf(queue)
      queue = next
      if (changed) d.broadcast('pr:reviewQueueChanged', queue)
      return queue
    })

  const refresh = (): Promise<ReviewQueue> => {
    if (!running) {
      running = once().finally(() => { running = null })
      return running
    }
    // The read under way may predate what the caller just did (a review sent): one more after it, shared by all who ask meanwhile.
    again ??= running.then(() => {
      again = null
      // A read someone started as the last one ended began after these callers asked: it serves them too.
      return running ?? refresh()
    })
    return again
  }

  return {
    current: () => queue,
    refresh,
    start() {
      d.setInterval(() => { if (d.focused()) void refresh() }, REFRESH_MS)
    },
  }
}
