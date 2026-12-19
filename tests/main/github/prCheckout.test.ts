import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { dirname, join } from 'node:path'
import { afterEach, expect, it } from 'vitest'
import { checkoutPr } from '../../../src/main/github/prCheckout'
import type { PrHead } from '../../../src/main/git/prWorktree'
import type { ReviewMark } from '../../../src/shared/reviewQueue'
import { createRepo, type TestRepo } from '../../helpers/repo'

const run = promisify(execFile)
const ENV = { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_SYSTEM: '/dev/null' }
const git = async (cwd: string, args: string[]): Promise<string> => (await run('git', args, { cwd, env: ENV })).stdout.trim()

let repo: TestRepo | undefined
afterEach(async () => { await repo?.cleanup() })

const ACME = 'https://github.com/acme/web.git'

/**
 * A repo whose origin, acme/web on GitHub as its URL says, has `main`, `develop` and a PR #5 from `feat/x`.
 * `insteadOf` sends the fetch to the local bare repo: config the repo must be trusted for.
 */
async function setup(): Promise<string> {
  repo = await createRepo({ remote: true })
  await git(repo.path, ['remote', 'set-url', 'origin', ACME])
  await git(repo.path, ['config', `url.${join(dirname(repo.path), 'remote.git')}.insteadOf`, ACME])
  await git(repo.path, ['push', 'origin', 'HEAD:refs/heads/develop'])
  await git(repo.path, ['switch', '-c', 'feat/x'])
  const sha = await repo.commit('x.txt', 'x\n')
  await git(repo.path, ['push', 'origin', 'HEAD:refs/heads/feat/x', 'HEAD:refs/pull/5/head'])
  await git(repo.path, ['switch', 'main'])
  await git(repo.path, ['branch', '-D', 'feat/x'])
  return sha
}

function deps(head: Omit<PrHead, 'repo'> & Partial<Pick<PrHead, 'repo'>>) {
  const bases: [string, string, string | null][] = []
  const recorded: [string, string][] = []
  const marks = new Map<string, ReviewMark>()
  return {
    bases, recorded, marks,
    d: {
      prHead: async (_cwd: string, n: number) => ({ repo: { owner: 'acme', name: 'web' }, ...head, number: n }),
      store: {
        setBranchBase: (root: string, branch: string, base: string | null) => { bases.push([root, branch, base]) },
        recordBranch: (wt: string, branch: string) => { recorded.push([wt, branch]) },
        setReviewWorktree: (wt: string, m: ReviewMark | null) => { if (m === null) marks.delete(wt); else marks.set(wt, m) }
      },
      trusted: async () => true
    }
  }
}

it('remembers a base other than the repo default as the branch base, for the diff and the PR tab', async () => {
  const sha = await setup()
  const { d, bases, recorded } = deps({ number: 5, title: 't', head: 'feat/x', base: 'develop', fork: false })
  const r = await checkoutPr(d, repo!.path, 5)
  expect(await git(r.worktree.path, ['rev-parse', 'HEAD'])).toBe(sha)
  expect(bases).toEqual([[repo!.path, 'feat/x', 'origin/develop']])
  expect(recorded).toEqual([[r.worktree.path, 'feat/x']])
})

it('forgets any stale base when the PR goes into the default branch', async () => {
  await setup()
  const { d, bases } = deps({ number: 5, title: 't', head: 'feat/x', base: 'main', fork: false })
  await checkoutPr(d, repo!.path, 5)
  expect(bases).toEqual([[repo!.path, 'feat/x', null]])
})

it('works from any worktree of the repo and remembers under its main root', async () => {
  await setup()
  const { d, bases } = deps({ number: 5, title: 't', head: 'feat/x', base: 'develop', fork: false })
  const first = await checkoutPr(d, repo!.path, 5)
  bases.length = 0
  const again = await checkoutPr(d, first.worktree.path, 5)
  expect(again.worktree.path).toBe(first.worktree.path)
  expect(bases[0][0]).toBe(repo!.path)
})

it('fetches from the remote pointing to the PR base repo, when origin is my own fork', async () => {
  const sha = await setup()
  await git(repo!.path, ['remote', 'rename', 'origin', 'upstream'])
  await git(repo!.path, ['remote', 'add', 'origin', 'https://github.com/me/web.git'])
  const { d, bases } = deps({ number: 5, title: 't', head: 'feat/x', base: 'develop', fork: false })
  const r = await checkoutPr(d, repo!.path, 5)
  expect(await git(r.worktree.path, ['rev-parse', 'HEAD'])).toBe(sha)
  expect(r.base).toBe('upstream/develop')
  expect(bases).toEqual([[repo!.path, 'feat/x', 'upstream/develop']])
})

it('refuses a PR of a repo none of the remotes points to', async () => {
  await setup()
  const { d } = deps({ number: 5, title: 't', head: 'feat/x', base: 'develop', fork: false, repo: { owner: 'other', name: 'web' } })
  await expect(checkoutPr(d, repo!.path, 5)).rejects.toThrow('Aucun remote de ce dépôt ne pointe vers other/web')
})

it('remembers the base repo main when the repo default is my fork main', async () => {
  await setup()
  await git(repo!.path, ['remote', 'rename', 'origin', 'upstream'])
  await git(repo!.path, ['remote', 'add', 'origin', 'https://github.com/me/web.git'])
  await git(repo!.path, ['update-ref', 'refs/remotes/origin/main', 'HEAD'])
  const { d, bases } = deps({ number: 5, title: 't', head: 'feat/x', base: 'main', fork: false })
  await checkoutPr(d, repo!.path, 5)
  expect(bases).toEqual([[repo!.path, 'feat/x', 'upstream/main']])
})

it('marks the worktree it created as opened for review, with what its cleanup needs', async () => {
  await setup()
  const { d, marks } = deps({ number: 5, title: 'feat: x', head: 'feat/x', base: 'develop', fork: false })
  const r = await checkoutPr(d, repo!.path, 5)
  expect([...marks]).toEqual([[r.worktree.path, { root: repo!.path, owner: 'acme', name: 'web', number: 5, title: 'feat: x', branch: 'feat/x', fork: false }]])
})

it('never marks a worktree that was already on the PR branch: it may be my own work', async () => {
  await setup()
  await git(repo!.path, ['fetch', 'origin', 'feat/x:feat/x'])
  await git(repo!.path, ['worktree', 'add', join(dirname(repo!.path), 'mine'), 'feat/x'])
  const { d, marks } = deps({ number: 5, title: 't', head: 'feat/x', base: 'develop', fork: false })
  await checkoutPr(d, repo!.path, 5)
  expect(marks.size).toBe(0)
})
