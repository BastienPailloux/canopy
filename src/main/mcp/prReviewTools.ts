import type { PermissionMode } from '@anthropic-ai/claude-agent-sdk'
import { CLAUDE_SIGNATURE, isCopilot, isViewerClaudeReply, type PrDetail, type PrSummary, type PrThread } from '../../shared/pr'
import { dataNote, fenced, threadComments, threadLocation } from '../../shared/prText'
import type { PrGateway } from '../github/gateway'
import { refuseInPlanMode } from './canopyTools'

/** One `gh` call per poll: a review takes minutes, and every poll is a GraphQL query. */
export const POLL_MS = 30_000
export const DEFAULT_WAIT_MINUTES = 15
export const MAX_WAIT_MINUTES = 30

export interface PrReviewToolDeps {
  /** The session's worktree: its branch names the PR. */
  cwd: string
  mode: () => PermissionMode
  gateway: Pick<PrGateway, 'find' | 'view' | 'act'>
  /** The checked-out branch, null on a detached HEAD. */
  branch: (cwd: string) => Promise<string | null>
  /** Aborted when the session is interrupted or ends: read at each call, a new turn has a new signal. */
  signal: () => AbortSignal
}

type Args = Record<string, unknown>

const INTERRUPTED = 'Attente interrompue.'

/** Copilot only for now: the reviewer the request in `gateway.act` knows how to ask through REST. */
function reviewerOf(v: unknown): 'copilot' {
  if (v === undefined || v === 'copilot') return 'copilot'
  throw new Error(`Relecteur inconnu : ${String(v)}. Relecteurs possibles : copilot`)
}

/**
 * What identifies a review: the timeline gives none, and GitHub's own timestamps are free of the local clock's skew.
 * The parser drops a COMMENTED review with no body (the envelope of its threads): one made of threads alone is never
 * seen and the wait times out. Copilot always writes a summary.
 */
const reviewKey = (r: { at: string; state: string; body: string }): string => `${r.at}\n${r.state}\n${r.body}`

const copilotReviews = (pr: PrDetail) =>
  pr.timeline.flatMap((i) => (i.kind === 'review' && isCopilot(i.author.login) ? [i] : []))

function threadText(pr: PrDetail, thread: PrThread, n: number): string {
  const first = thread.comments[0]
  return [
    `Fil ${n} sur \`${threadLocation(thread)}\`${thread.outdated ? ' (le code a changé depuis)' : ''}` +
      (first ? `, réponse : \`gh api -X POST repos/${pr.repo.owner}/${pr.repo.name}/pulls/${pr.number}/comments/${first.databaseId}/replies -F body=@-\`` : '') + '.',
    dataNote('l\'extrait du diff commenté'),
    fenced(thread.diffHunk, 'diff'),
    dataNote('le fil de commentaires des relecteurs, dans l\'ordre'),
    fenced(threadComments(thread)),
  ].join('\n')
}

/** The review and the PR's unresolved threads, GitHub's text fenced as data like `threadPrompt`. */
function reviewText(pr: PrDetail, review: { state: string; body: string }): string {
  const unresolved = pr.timeline.flatMap((i) => (i.kind === 'thread' && !i.thread.resolved ? [i.thread] : []))
  // Claude is told not to resolve threads: those it answered come back unresolved at every round.
  // Only the viewer's own comments: anyone can type the signature, Claude replies under the viewer's account.
  const answered = unresolved.filter((t) => { const last = t.comments.at(-1); return last !== undefined && isViewerClaudeReply(last, pr.viewerLogin) })
  const threads = unresolved.filter((t) => !answered.includes(t))
  return [
    `Revue de Copilot soumise sur la PR #${pr.number} (${pr.url}) : ${review.state}.`,
    '',
    dataNote('le texte de la revue'),
    fenced(review.body.trimEnd() || '(vide)'),
    '',
    threads.length === 0 ? 'Aucun fil non résolu à traiter.' : `${threads.length} fil(s) non résolu(s) :`,
    ...threads.flatMap((t, i) => ['', threadText(pr, t, i + 1)]),
    ...(answered.length ? ['', answered.length === 1
      ? '1 fil non résolu déjà répondu par Claude, non repris.'
      : `${answered.length} fils non résolus déjà répondus par Claude, non repris.`] : []),
    ...(threads.length ? ['', `Une réponse dans un fil passe par stdin et finit par la ligne « ${CLAUDE_SIGNATURE} ». Ne résous pas les fils.`] : []),
  ].join('\n')
}

/** Resolves after `ms`, or rejects as soon as one of `signals` aborts. */
function sleep(ms: number, signals: AbortSignal[]): Promise<void> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(done, ms)
    const onAbort = (): void => { clearTimeout(timer); off(); reject(new Error(INTERRUPTED)) }
    function off(): void { for (const s of signals) s.removeEventListener('abort', onAbort) }
    function done(): void { off(); resolve() }
    for (const s of signals) s.addEventListener('abort', onAbort, { once: true })
  })
}

/** `request_pr_review` and `wait_pr_review` of one session's `canopy` server. */
export function createPrReviewTools(deps: PrReviewToolDeps) {
  /** Copilot reviews already on the PR when it was last asked, per PR: a review in that set is not the awaited one. */
  const asked = new Map<number, Set<string>>()

  async function prOfBranch(): Promise<PrSummary> {
    const branch = await deps.branch(deps.cwd)
    if (!branch) throw new Error("La session n'est pas sur une branche.")
    const pr = await deps.gateway.find(deps.cwd, branch)
    if (!pr) throw new Error(`Aucune PR pour la branche ${branch}.`)
    if (pr.state === 'merged' || pr.state === 'closed') throw new Error(`La PR #${pr.number} est ${pr.state === 'merged' ? 'mergée' : 'fermée'}.`)
    return pr
  }

  async function requestPrReview(args: Args) {
    refuseInPlanMode(deps.mode())
    reviewerOf(args.reviewer)
    const pr = await prOfBranch()
    const before = new Set(copilotReviews(await deps.gateway.view(deps.cwd, pr.number)).map(reviewKey))
    await deps.gateway.act(deps.cwd, pr.number, { type: 'reviewers', add: ['copilot'], remove: [] })
    asked.set(pr.number, before)
    return { pr: pr.number, url: pr.url, result: 'Revue demandée à Copilot : attends-la avec wait_pr_review.' }
  }

  async function waitPrReview(args: Args, requestSignal?: AbortSignal): Promise<string> {
    reviewerOf(args.reviewer)
    const minutes = args.timeoutMinutes === undefined ? DEFAULT_WAIT_MINUTES : args.timeoutMinutes
    if (typeof minutes !== 'number' || !Number.isInteger(minutes) || minutes < 1 || minutes > MAX_WAIT_MINUTES) {
      throw new Error(`Délai invalide : un nombre entier de minutes entre 1 et ${MAX_WAIT_MINUTES}.`)
    }
    const signals = [deps.signal(), ...(requestSignal ? [requestSignal] : [])]
    const aborted = (): boolean => signals.some((s) => s.aborted)
    if (aborted()) throw new Error(INTERRUPTED)

    const pr = await prOfBranch()
    let seen = asked.get(pr.number)
    const deadline = Date.now() + minutes * 60_000
    for (;;) {
      if (aborted()) throw new Error(INTERRUPTED)
      let detail: PrDetail | undefined
      try {
        detail = await deps.gateway.view(deps.cwd, pr.number)
      } catch {
        // Offline for a moment: the next poll tries again, the deadline still holds.
      }
      if (aborted()) throw new Error(INTERRUPTED)
      if (detail) {
        const reviews = copilotReviews(detail)
        if (!seen) {
          // Not asked in this session (the PR tab, an earlier session): nothing comes unless Copilot is pending,
          // and only a review submitted from now on is the awaited one.
          if (!detail.reviewers.some((r) => isCopilot(r.login) && r.status === 'pending')) {
            return `Copilot n'a pas de revue en attente sur la PR #${pr.number} : demande-la avec request_pr_review.`
          }
          seen = new Set(reviews.map(reviewKey))
        } else {
          const fresh = reviews.filter((r) => !seen!.has(reviewKey(r))).at(-1)
          if (fresh) {
            asked.delete(pr.number)
            return reviewText(detail, fresh)
          }
        }
      }
      const left = deadline - Date.now()
      if (left <= 0) return `Aucune revue de Copilot après ${minutes} min.`
      await sleep(Math.min(POLL_MS, left), signals)
    }
  }

  return { request_pr_review: requestPrReview, wait_pr_review: waitPrReview }
}
