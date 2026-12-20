import type { PrWorktree, PrWorktreeOutcome } from '../../shared/pr'
import type { Worktree } from '../../shared/types'
import { git } from './exec'
import { FETCH_ENV, fetchArgs, hasUnknownLocalConfig, isPartialClone, localConfig } from './fetchGuard'
import { createWorktree, hasRef, listWorktrees, mainWorktreeRoot } from './worktrees'

/** What GitHub says of the PR to open. */
export interface PrHead {
  number: number
  title: string
  /** Its head branch, in the fork's repo when `fork`. */
  head: string
  /** The branch it merges into, on origin. */
  base: string
  /** The head lives in another repo: only `refs/pull/<n>/head` reaches ours. */
  fork: boolean
  /** The base repo on GitHub, as gh resolved it. */
  repo: { owner: string; name: string }
}

/**
 * The push remote of a fork PR's branch, which also marks it as ours: `git push` fails, even where
 * `push.autoSetupRemote` would create the branch on origin, and git's error quotes it, which says why.
 * Absolute and under a file: a relative name would be a path in the worktree, where the fork could ship a repo whose
 * hooks the push would run.
 */
export const REVIEW_PUSH_REMOTE = '/dev/null/canopy-relecture-seule-pas-de-push'

const FETCH_TIMEOUT_MS = 120_000
const SLUG_MAX = 40

/** A branch name git would take, that no argument parser mistakes for a flag. Checked before any git runs. */
export function isPrBranchName(v: unknown): v is string {
  return typeof v === 'string' && v !== '' && v.length <= 255 && !v.startsWith('-') && !v.startsWith('/') && !v.endsWith('/') &&
    !v.endsWith('.') && !v.endsWith('.lock') && !v.includes('..') && !v.includes('@{') && !v.includes('//') &&
    // eslint-disable-next-line no-control-regex
    !/[\x00-\x20\x7f~^:?*[\\]/.test(v) && v !== '@'
}

/** Same repo: its head branch. A fork: `pr/<n>-<title slug>`, as its head (often `main`) says nothing of ours. */
export function prBranchName(pr: PrHead): string {
  if (!pr.fork) return pr.head
  const slug = pr.title.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+/, '').slice(0, SLUG_MAX).replace(/-+$/, '')
  return slug === '' ? `pr/${pr.number}` : `pr/${pr.number}-${slug}`
}

/** Where the head of PR `n` is fetched. */
export const pullRef = (n: number): string => `refs/canopy/pull/${n}`

/** A branch Canopy made for a fork PR: never one of the user's own. */
export const isReviewBranch = async (root: string, branch: string): Promise<boolean> =>
  (await git(root, ['config', '--get', `branch.${branch}.pushRemote`], { okCodes: [1] })).trim() === REVIEW_PUSH_REMOTE

/** The local branch a fork PR was opened on before, whatever its title was then; never a branch of the user's own. */
async function existingForkBranch(root: string, n: number): Promise<string | null> {
  const out = await git(root, ['for-each-ref', '--format=%(refname)', `refs/heads/pr/${n}`, `refs/heads/pr/${n}-*`])
  for (const ref of out.split('\n').filter((r) => r !== '')) {
    const branch = ref.slice('refs/heads/'.length)
    if (await isReviewBranch(root, branch)) return branch
  }
  return null
}

/** A remote name git reads as a remote: never a flag, a path or a URL. */
const isRemoteName = (v: string): boolean => /^[A-Za-z0-9_][A-Za-z0-9._-]{0,99}$/.test(v) && !v.endsWith('.lock')

/** git's first line of stderr, not the whole command line. */
function fetchFailure(e: unknown): Error {
  const stderr = typeof (e as { stderr?: unknown })?.stderr === 'string' ? (e as { stderr: string }).stderr : ''
  const line = (stderr.trim() || (e instanceof Error ? e.message : String(e))).split('\n')[0].trim().replace(/^fatal: /, '').slice(0, 200)
  return new Error(`PR non récupérée : ${line}`)
}

const isAncestorOf = (cwd: string, a: string, b: string): Promise<boolean> =>
  git(cwd, ['merge-base', '--is-ancestor', a, b]).then(() => true, () => false)

/** Fast-forwards the worktree at `path` to `sha`; anything else would lose local work, and is only reported. */
async function update(path: string, sha: string, trusted: boolean): Promise<PrWorktreeOutcome> {
  const head = (await git(path, ['rev-parse', 'HEAD'])).trim()
  if (head === sha) return 'current'
  if ((await git(path, ['status', '--porcelain', '-z'])) !== '') return 'dirty'
  if (!(await isAncestorOf(path, head, sha))) return 'diverged'
  await git(path, ['merge', '--ff-only', '--quiet', sha], { trusted })
  return 'updated'
}

/**
 * Opens PR `pr` of the repo at `repo` in a worktree under `.worktrees/`, or brings the one already on its branch up
 * to date. The fetch never prompts, and an untrusted repo's own config must hold only keys known to run nothing.
 * Its filters and hooks run only if `trusted`, as for `createWorktree`.
 */
export async function openPrWorktree(repo: string, pr: PrHead, o: { trusted?: boolean; remote?: string } = {}): Promise<PrWorktree> {
  if (!Number.isSafeInteger(pr.number) || pr.number <= 0) throw new Error('Numéro de PR invalide')
  if (!isPrBranchName(pr.head) || !isPrBranchName(pr.base)) throw new Error('Branche de PR invalide')
  const remote = o.remote ?? 'origin'
  if (!isRemoteName(remote)) throw new Error('Remote invalide')
  const trusted = o.trusted === true
  const root = await mainWorktreeRoot(repo)
  if (!trusted) {
    const config = await localConfig(root)
    if (hasUnknownLocalConfig(config)) throw new Error('PR non récupérée : la configuration locale du dépôt n’est pas approuvée et pourrait lancer des commandes')
    // The checkout would fetch missing objects on its own, out of FETCH_ENV: it could hang on a prompt.
    if (isPartialClone(config)) throw new Error('PR non récupérée : dépôt non approuvé en clone partiel, le checkout pourrait récupérer des objets sans garde')
  }

  const refspecs = [`+refs/pull/${pr.number}/head:${pullRef(pr.number)}`, `+refs/heads/${pr.base}:refs/remotes/${remote}/${pr.base}`]
  if (!pr.fork) refspecs.push(`+refs/heads/${pr.head}:refs/remotes/${remote}/${pr.head}`)
  await git(root, fetchArgs(refspecs, remote), { env: FETCH_ENV, timeoutMs: FETCH_TIMEOUT_MS }).catch((e: unknown) => { throw fetchFailure(e) })
  const sha = (await git(root, ['rev-parse', '--verify', `${pullRef(pr.number)}^{commit}`])).trim()

  const branch = (pr.fork ? await existingForkBranch(root, pr.number) : null) ?? prBranchName(pr)
  const result = (worktree: Worktree, outcome: PrWorktreeOutcome, newWorktree: boolean): PrWorktree =>
    ({ worktree, branch, base: `${remote}/${pr.base}`, outcome, review: pr.fork, newWorktree })

  const taken = (): Error => new Error(`La branche "${branch}" existe déjà et n’est pas celle de cette PR`)
  const open = (await listWorktrees(root)).find((w) => w.branch === branch)
  if (open) {
    if (pr.fork && !(await isReviewBranch(root, branch))) throw taken()
    return result(open, await update(open.path, sha, trusted), false)
  }

  let outcome: PrWorktreeOutcome = 'created'
  if (await hasRef(root, `refs/heads/${branch}`)) {
    if (pr.fork && !(await isReviewBranch(root, branch))) throw taken()
    const tip = (await git(root, ['rev-parse', `refs/heads/${branch}`])).trim()
    if (tip !== sha) {
      // Compare-and-swap on the old tip: a commit made meanwhile is never overwritten.
      if (await isAncestorOf(root, tip, sha)) await git(root, ['update-ref', `refs/heads/${branch}`, sha, tip])
      else outcome = 'diverged'
    }
    // Tracks the PR's remote like a new one, unless the user set an upstream of their own.
    const tracked = await git(root, ['config', '--get', `branch.${branch}.merge`], { okCodes: [1] })
    if (!pr.fork && tracked.trim() === '') await git(root, ['branch', `--set-upstream-to=${remote}/${pr.head}`, '--', branch])
  } else {
    await git(root, ['branch', '--no-track', '--', branch, sha])
    if (pr.fork) await git(root, ['config', `branch.${branch}.pushRemote`, REVIEW_PUSH_REMOTE])
    else await git(root, ['branch', `--set-upstream-to=${remote}/${pr.head}`, '--', branch])
  }
  const worktree = await createWorktree(root, { name: branch.replace(/\//g, '-'), branch, existing: true, trusted })
  return result(worktree, outcome, true)
}
