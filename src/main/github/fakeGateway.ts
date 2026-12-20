import { appendFileSync, existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { isCopilot, type PrDetail, type PrOptions, type PrReviewState, type PrState, type PrThread } from '../../shared/pr'
import type { ReviewQueuePr } from '../../shared/reviewQueue'
import type { BranchPrState } from '../git/pr'
import { ghGateway, type PrGateway } from './gateway'

interface Fixture {
  detail: PrDetail
  options: PrOptions
  /** Other branches' PR states, for the cleanup tests. The head's own comes from the PR. */
  branchStates?: Record<string, BranchPrState>
  failedLog?: string
  /** A merge queue takes the PR: `merge` goes through and leaves it open. */
  mergeQueue?: boolean
  /** The PRs waiting for the viewer; a review sent on `detail` drops its `review` reason. */
  reviewQueue?: ReviewQueuePr[]
  /** `reviewQueue` rejects as gh does when logged out. */
  reviewQueueUnavailable?: boolean
  /** Copilot's review: submitted `afterMs` after it is requested, with its threads, read by the next `view`. */
  copilotReview?: { afterMs: number; state: PrReviewState; body: string; threads?: PrThread[] }
}

export interface FakeGatewayOptions {
  /** `tests/fixtures/gh/pr.json`: a `PrDetail` and its `PrOptions`. */
  file: string
  /** Every action that goes through is appended as one JSON line `{ number, action }`. */
  logFile?: string
  /** While this file exists, every call rejects (checked on each call). */
  failFile?: string
}

const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T
const BRANCH_STATE: Record<PrState, BranchPrState> = { open: 'open', draft: 'open', merged: 'merged', closed: 'closed' }

/** e2e: one PR held in memory, changed by the actions the tab sends. */
export function fakeGateway(o: FakeGatewayOptions): PrGateway {
  const fixture = JSON.parse(readFileSync(o.file, 'utf8')) as Fixture
  const pr = fixture.detail
  let queue = fixture.reviewQueue ?? []
  /** States of the queue's other PRs of the fixture repo, set by `close` and `merge` on their number. */
  const others = new Map<number, PrState>()
  const isFixtureRepo = (r: { owner: string; name: string }): boolean => r.owner === pr.repo.owner && r.name === pr.repo.name
  const stateOf = (n: number): PrState => (n === pr.number ? pr.state : others.get(n) ?? 'open')
  const ended = (s: PrState): boolean => s === 'merged' || s === 'closed'
  const guard = (): void => {
    if (o.failFile && existsSync(o.failFile)) throw new Error('GitHub (gh) : hors ligne')
  }
  const at = (): string => new Date().toISOString()
  let seq = 0
  const me = (): { login: string; bot: boolean } => ({ login: pr.viewerLogin, bot: false })
  /** When Copilot's review was requested; cleared once it is delivered. */
  let copilotAsked: number | null = null
  const deliverCopilot = (): void => {
    const r = fixture.copilotReview
    if (!r || copilotAsked === null || Date.now() < copilotAsked + r.afterMs) return
    copilotAsked = null
    pr.timeline.push({ kind: 'review', at: at(), author: { login: 'Copilot', bot: true }, state: r.state, body: r.body })
    for (const thread of r.threads ?? []) pr.timeline.push({ kind: 'thread', at: at(), thread: clone(thread) })
    for (const rv of pr.reviewers) if (isCopilot(rv.login)) rv.status = r.state === 'APPROVED' ? 'approved' : r.state === 'CHANGES_REQUESTED' ? 'changes' : 'commented'
  }

  return {
    async find(_cwd, branch) {
      guard()
      return branch === pr.head ? { number: pr.number, state: pr.state, title: pr.title, url: pr.url } : null
    },
    async view() {
      guard()
      deliverCopilot()
      return clone(pr)
    },
    async options() {
      guard()
      return clone(fixture.options)
    },
    async failedLog() {
      guard()
      return fixture.failedLog ?? [
        '✕ products › GET /products/:gtin returns 404 for unknown GTIN',
        'Expected status 404, received 422',
        'at tests/e2e/products.spec.ts:41',
      ].join('\n')
    },
    async remoteTip(_cwd, branch) {
      guard()
      if (branch !== pr.head) throw new Error('GitHub (gh) : HTTP 404 Not Found')
      return pr.headOid
    },
    async branchStates() {
      guard()
      const states = new Map<string, BranchPrState>(Object.entries(fixture.branchStates ?? {}))
      if (!states.has(pr.head)) states.set(pr.head, BRANCH_STATE[pr.state])
      return states
    },
    async prHead(_cwd, number) {
      guard()
      const repo = { owner: pr.repo.owner, name: pr.repo.name }
      if (number === pr.number) return { number, title: pr.title, head: pr.head, base: pr.base, fork: false, repo }
      // The queue's other PRs of the same repo, so that « Tester » can open them; they merge into the PR's base.
      const queued = queue.find((q) => q.number === number && q.owner === repo.owner && q.name === repo.name)
      if (!queued) throw new Error('GitHub (gh) : no pull requests found')
      return { number, title: queued.title, head: queued.head, base: pr.base, fork: queued.fork, repo }
    },
    async reviewQueue() {
      guard()
      if (fixture.reviewQueueUnavailable) throw new Error('GitHub (gh) : To get started with GitHub CLI, please run:  gh auth login')
      // GitHub's search lists open PRs only.
      return clone(queue.filter((q) => !(isFixtureRepo(q) && ended(stateOf(q.number)))))
    },
    async prState(_cwd, repo, number) {
      guard()
      return isFixtureRepo(repo) ? stateOf(number) : 'open'
    },
    async act(_cwd, number, a) {
      guard()
      if (o.logFile) appendFileSync(o.logFile, JSON.stringify({ number, action: a }) + '\n')
      // Another queued PR: only its state is held.
      if (number !== pr.number && (a.type === 'close' || a.type === 'merge')) {
        others.set(number, a.type === 'close' ? 'closed' : 'merged')
        return { ok: true }
      }
      switch (a.type) {
        case 'comment':
          pr.timeline.push({ kind: 'comment', at: at(), comment: { id: `IC_new${++seq}`, databaseId: 9000 + seq, author: me(), body: a.body, createdAt: at() } })
          break
        case 'reply': {
          const t = pr.timeline.flatMap((i) => (i.kind === 'thread' ? [i.thread] : [])).find((th) => th.comments[0]?.databaseId === a.commentId)
          if (!t) throw new Error('GitHub (gh) : fil introuvable')
          t.comments.push({ id: `RC_new${++seq}`, databaseId: 90000 + seq, author: me(), body: a.body, createdAt: at() })
          break
        }
        case 'resolve': {
          const t = pr.timeline.flatMap((i) => (i.kind === 'thread' ? [i.thread] : [])).find((th) => th.id === a.threadId)
          if (!t) throw new Error('GitHub (gh) : fil introuvable')
          t.resolved = a.resolved
          break
        }
        case 'review':
          pr.timeline.push({ kind: 'review', at: at(), author: me(), state: a.event === 'APPROVE' ? 'APPROVED' : 'CHANGES_REQUESTED', body: a.body })
          pr.reviewDecision = a.event === 'APPROVE' ? 'APPROVED' : 'CHANGES_REQUESTED'
          // GitHub drops the request once the review is in
          queue = queue
            .map((q) => (q.owner === pr.repo.owner && q.name === pr.repo.name && q.number === pr.number ? { ...q, reasons: q.reasons.filter((r) => r !== 'review') } : q))
            .filter((q) => q.reasons.length > 0)
          break
        case 'editBody':
          pr.body = a.body
          break
        case 'draft':
          pr.state = a.draft ? 'draft' : 'open'
          break
        case 'close':
          pr.state = 'closed'
          break
        case 'reopen':
          pr.state = 'open'
          break
        case 'reviewers':
          pr.reviewers = pr.reviewers.filter((r) => !a.remove.includes(r.login))
          for (const login of a.add) if (!pr.reviewers.some((r) => r.login === login)) pr.reviewers.push({ login, kind: login.includes('/') ? 'team' : 'user', status: 'pending' })
          // A new request, even after an earlier review, is pending again until Copilot answers.
          for (const r of pr.reviewers) if (isCopilot(r.login) && a.add.some(isCopilot)) r.status = 'pending'
          if (a.add.some(isCopilot)) copilotAsked = Date.now()
          break
        case 'assignees':
          pr.assignees = [...pr.assignees.filter((l) => !a.remove.includes(l)), ...a.add.filter((l) => !pr.assignees.includes(l))]
          break
        case 'labels':
          pr.labels = [...pr.labels.filter((l) => !a.remove.includes(l)), ...a.add.filter((l) => !pr.labels.includes(l))]
          break
        case 'viewed': {
          const f = pr.files.find((x) => x.path === a.path)
          if (f) f.viewed = a.viewed
          break
        }
        case 'rerun':
          for (const c of pr.checks) if (c.run && c.run.runId === a.runId && (a.jobId === null ? c.outcome === 'failure' : c.run.jobId === a.jobId)) c.outcome = 'pending'
          break
        case 'updateBranch':
          break
        case 'merge':
          if (!fixture.mergeQueue) pr.state = 'merged'
          break
        case 'autoMerge':
          pr.autoMerge = a.enable
          break
        case 'revert':
          return { ok: true, url: `https://github.com/${pr.repo.owner}/${pr.repo.name}/pull/999` }
        case 'deleteRemoteBranch':
          break
      }
      return { ok: true }
    },
  }
}

/** `CANOPY_FAKE_GH` (a `pr.json`, with `_LOG` and `_FAIL`) replaces `gh` in an unpackaged app. */
export function selectPrGateway(o: { isPackaged: boolean; env: NodeJS.ProcessEnv }): PrGateway {
  const file = o.isPackaged ? undefined : o.env.CANOPY_FAKE_GH
  if (!file) return ghGateway()
  return fakeGateway({ file: resolve(file), logFile: o.env.CANOPY_FAKE_GH_LOG, failFile: o.env.CANOPY_FAKE_GH_FAIL })
}
