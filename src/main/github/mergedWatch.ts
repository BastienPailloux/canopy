import type { AutoClosedEvent, CleanupOutcome, CleanupRequest, CleanupStep } from '../../shared/pr'
import type { Worktree } from '../../shared/types'
import type { AppStore } from '../appStore'
import type { PrGateway } from './gateway'

const POLL_MS = 60_000

/** One cleanup per worktree at a time, whoever starts it: the tab (`pr:cleanup`) or the merged-PR watch. */
export interface CwdLock {
  /** Runs `fn` holding `cwd`; null, without running it, when `cwd` is already held. */
  tryRun<T>(cwd: string, fn: () => Promise<T>): Promise<T | null>
}

/** `fn` holding `cwd`; rejects, without running it, while another cleanup or removal of the worktree is under way. */
export async function runExclusive<T>(lock: CwdLock, cwd: string, fn: () => Promise<T>): Promise<T> {
  let ran = false
  const result = await lock.tryRun(cwd, async () => {
    ran = true
    return fn()
  })
  if (!ran) throw new Error('Un nettoyage de ce worktree est déjà en cours')
  return result as T
}

export function createCwdLock(): CwdLock {
  const held = new Set<string>()
  return {
    async tryRun(cwd, fn) {
      if (held.has(cwd)) return null
      held.add(cwd)
      try {
        return await fn()
      } finally {
        held.delete(cwd)
      }
    },
  }
}

export interface MergedWatchDeps {
  store: Pick<AppStore, 'tabMerge'>
  gateway: Pick<PrGateway, 'branchStates' | 'find' | 'view'>
  worktrees: (repo: string) => Promise<Worktree[]>
  /** Files git ignores that a removal would delete, past what an install or a build brings back. */
  ignoredWork: (cwd: string) => Promise<string[]>
  /** Whether HEAD of `cwd` is `headOid` or one of its ancestors; null while `headOid` is not fetched. */
  isAncestor: (cwd: string, headOid: string) => Promise<boolean | null>
  cleanup: (cwd: string, req: CleanupRequest) => Promise<CleanupOutcome>
  /** Removes the worktree (no --force), stops what ran there, forgets its stored state. */
  remove: (repo: string, cwd: string) => Promise<void>
  deleteLocal: (repo: string, branch: string) => Promise<CleanupStep>
  lock: CwdLock
  broadcast: (event: string, payload: unknown) => void
  setInterval: (fn: () => void, ms: number) => unknown
}

export interface MergedWatch {
  /** Polls every 60 s from now on. */
  start(): void
  /** A repo (its main checkout) to watch; a new one triggers a poll. */
  addRepo(repo: string): void
  poll(): Promise<void>
}

const messageOf = (e: unknown): string => (e instanceof Error ? e.message : String(e))

/**
 * Closes the worktrees whose PR GitHub merged outside the tab: the cleanup of a tab merge, without its dialog. What
 * the tab merged is left to the tab, whose box and dialog the user answers. A worktree whose HEAD went past the merged
 * head is kept: its branch was taken up again. A worktree is handled once per HEAD, whatever came of it, so one kept
 * for its local work is neither reported nor asked to gh every minute; a new HEAD, or a restart, tries it again.
 */
export function createMergedWatch(d: MergedWatchDeps): MergedWatch {
  const repos = new Set<string>()
  /** Worktrees already handled, by path, branch and HEAD. */
  const settled = new Set<string>()
  /** Worktrees whose branch the repo-wide list (200 newest PRs) left out, already asked about at this HEAD. */
  const probed = new Set<string>()
  const atOf = (w: Worktree): string => `${w.path}#${w.branch}#${w.head}`
  let running: Promise<void> | null = null

  /** Null: not decided yet, the merged head is not fetched. */
  const close = async (repo: string, cwd: string, req: CleanupRequest): Promise<AutoClosedEvent['result'] | null> => {
    const ancestor = await d.isAncestor(cwd, req.headOid)
    if (ancestor === null) return null
    if (!ancestor) return { kind: 'ahead' }
    const outcome = await d.cleanup(cwd, req)
    if (outcome.kind !== 'proposeRemoval') return outcome
    const files = await d.ignoredWork(cwd)
    if (files.length > 0) return { kind: 'ignored', steps: outcome.steps, files }
    try {
      await d.remove(repo, cwd)
    } catch (e) {
      return { kind: 'removeFailed', steps: outcome.steps, message: messageOf(e) }
    }
    return { kind: 'removed', steps: outcome.steps, local: await d.deleteLocal(repo, req.branch) }
  }

  const check = async (repo: string, w: Worktree): Promise<void> => {
    const branch = w.branch
    if (branch === null) return
    const at = atOf(w)
    if (settled.has(at)) return
    // offline, or a newer PR of the reused branch: asked again next poll
    const pr = await d.gateway.find(w.path, branch)
    if (pr === null || pr.state !== 'merged') return
    // The tab's, box unchecked or dialog cancelled: never asked again at this HEAD.
    if (d.store.tabMerge(w.path) === pr.number) {
      settled.add(at)
      return
    }
    const detail = await d.gateway.view(w.path, pr.number)
    if (detail.state !== 'merged' || detail.number !== pr.number || detail.head !== branch) return
    const req = { number: pr.number, branch, headOid: detail.headOid }
    const result = await d.lock.tryRun(w.path, () => close(repo, w.path, req))
    // Another cleanup holds it, or the merged head is not fetched: tried again next poll.
    if (result === null) return
    settled.add(at)
    const event: AutoClosedEvent = { repo, cwd: w.path, number: pr.number, branch, result }
    d.broadcast('worktree:autoClosed', event)
  }

  const pollRepo = async (repo: string): Promise<void> => {
    const list = await d.worktrees(repo).catch((): Worktree[] => [])
    // Gone, or no longer a repo: not polled again until it is listed anew.
    if (list.length === 0) {
      repos.delete(repo)
      return
    }
    const states = await d.gateway.branchStates(repo).catch(() => null)
    if (states === null) return
    const merged = list.filter((w) => {
      if (w.isMain || w.branch === null) return false
      if (states.has(w.branch)) return states.get(w.branch) === 'merged'
      // An older merged PR is past the list's page: asked on its own, once per HEAD.
      if (probed.has(atOf(w))) return false
      probed.add(atOf(w))
      return true
    })
    // One at a time: each may switch branches or remove worktrees of the same repo.
    for (const w of merged) await check(repo, w).catch(() => undefined)
  }

  const poll = (): Promise<void> => {
    running ??= Promise.all([...repos].map(pollRepo))
      .then(() => undefined)
      .finally(() => { running = null })
    return running
  }

  return {
    start() {
      d.setInterval(() => { void poll() }, POLL_MS)
    },
    addRepo(repo) {
      if (repos.has(repo)) return
      repos.add(repo)
      void poll()
    },
    poll,
  }
}
