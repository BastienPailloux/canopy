import { execFile } from 'node:child_process'
import { chmod, mkdir, readFile, realpath, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { dirname, isAbsolute, join } from 'node:path'
import { promisify } from 'node:util'
import { afterEach, describe, expect, it } from 'vitest'
import { openPrWorktree, prBranchName, REVIEW_PUSH_REMOTE, type PrHead } from '../../../src/main/git/prWorktree'
import { listWorktrees } from '../../../src/main/git/worktrees'
import { createRepo, type TestRepo } from '../../helpers/repo'

const run = promisify(execFile)
const ENV = {
  ...process.env,
  GIT_AUTHOR_NAME: 'T', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 'T', GIT_COMMITTER_EMAIL: 't@t',
  GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_SYSTEM: '/dev/null'
}
const git = async (cwd: string, args: string[]): Promise<string> => (await run('git', args, { cwd, env: ENV })).stdout.trim()

let repos: TestRepo[] = []
afterEach(async () => {
  await Promise.all(repos.map((r) => r.cleanup()))
  repos = []
})

/** The reviewer's clone, with its bare origin. */
async function setup(): Promise<{ repo: TestRepo; bare: string }> {
  const repo = await createRepo({ remote: true })
  repos.push(repo)
  return { repo, bare: join(dirname(repo.path), 'remote.git') }
}

/** A colleague's branch on origin, with its PR ref; not known locally. Returns its head. */
async function sameRepoPr(repo: TestRepo, number: number, branch: string): Promise<string> {
  await git(repo.path, ['switch', '-c', branch])
  const sha = await repo.commit('feature.txt', 'feature\n')
  await git(repo.path, ['push', 'origin', `HEAD:refs/heads/${branch}`, `HEAD:refs/pull/${number}/head`])
  await git(repo.path, ['switch', 'main'])
  await git(repo.path, ['branch', '-D', branch])
  await git(repo.path, ['update-ref', '-d', `refs/remotes/origin/${branch}`])
  return sha
}

/** A PR from a fork: only GitHub's refs/pull/<n>/head reaches the base repo. */
async function forkPr(bare: string, number: number, file = 'fork.txt'): Promise<{ fork: TestRepo; sha: string }> {
  const fork = await createRepo({ dirName: 'fork' })
  repos.push(fork)
  await git(fork.path, ['remote', 'add', 'origin', bare])
  await git(fork.path, ['fetch', 'origin'])
  await git(fork.path, ['reset', '--hard', 'origin/main'])
  const sha = await fork.commit(file, 'from fork\n')
  await git(fork.path, ['push', '--force', 'origin', `HEAD:refs/pull/${number}/head`])
  return { fork, sha }
}

const pr = (o: Partial<PrHead> & { number: number; head: string }): PrHead => ({ title: 'Some PR', base: 'main', fork: false, repo: { owner: 'acme', name: 'repo' }, ...o })

describe('prBranchName', () => {
  it('keeps the head branch of a PR from the same repo', () => {
    expect(prBranchName(pr({ number: 1, head: 'feat/x' }))).toBe('feat/x')
  })
  it('names a fork PR after its number and title, without accents or symbols', () => {
    expect(prBranchName(pr({ number: 12, head: 'main', fork: true, title: 'Corrige l’été : « Prix » !' }))).toBe('pr/12-corrige-l-ete-prix')
  })
  it('falls back to the number alone when the title has nothing usable', () => {
    expect(prBranchName(pr({ number: 3, head: 'main', fork: true, title: '🚀 !!' }))).toBe('pr/3')
  })
  it('cuts a long title', () => {
    const name = prBranchName(pr({ number: 4, head: 'x', fork: true, title: 'a'.repeat(30) + ' ' + 'b'.repeat(30) }))
    expect(name.length).toBeLessThanOrEqual('pr/4-'.length + 40)
    expect(name.endsWith('-')).toBe(false)
  })
})

describe('openPrWorktree', () => {
  it('opens a PR of the same repo on its head branch, tracking origin', async () => {
    const { repo } = await setup()
    const sha = await sameRepoPr(repo, 1, 'feat/gtin')
    const r = await openPrWorktree(repo.path, pr({ number: 1, head: 'feat/gtin' }))
    expect(r.outcome).toBe('created')
    expect(r.branch).toBe('feat/gtin')
    expect(r.base).toBe('origin/main')
    expect(r.worktree.path).toBe(join(await realpath(repo.path), '.worktrees', 'feat-gtin'))
    expect(await git(r.worktree.path, ['rev-parse', 'HEAD'])).toBe(sha)
    expect(await git(r.worktree.path, ['rev-parse', '--abbrev-ref', '@{upstream}'])).toBe('origin/feat/gtin')
    expect(r.review).toBe(false)
    expect(r.newWorktree).toBe(true)
  })

  it('opens a fork PR on a pr/<n>-<slug> branch that cannot be pushed', async () => {
    const { repo, bare } = await setup()
    const { sha } = await forkPr(bare, 2)
    const r = await openPrWorktree(repo.path, pr({ number: 2, head: 'main', fork: true, title: 'Fix the thing' }))
    expect(r.branch).toBe('pr/2-fix-the-thing')
    expect(r.review).toBe(true)
    expect(r.worktree.path).toBe(join(await realpath(repo.path), '.worktrees', 'pr-2-fix-the-thing'))
    expect(await git(r.worktree.path, ['rev-parse', 'HEAD'])).toBe(sha)
    await expect(git(r.worktree.path, ['rev-parse', '@{upstream}'])).rejects.toThrow()
    // Even where push.autoSetupRemote would create the branch on origin.
    await expect(git(r.worktree.path, ['-c', 'push.autoSetupRemote=true', 'push'])).rejects.toThrow()
    expect(await git(bare, ['branch', '--list', 'pr/*'])).toBe('')
    // The fork's `main` never becomes ours.
    expect(await git(repo.path, ['rev-parse', 'main'])).not.toBe(sha)
  })

  it('reuses the worktree when the PR is opened again, fast-forwarding it', async () => {
    const { repo } = await setup()
    await sameRepoPr(repo, 1, 'feat/gtin')
    const first = await openPrWorktree(repo.path, pr({ number: 1, head: 'feat/gtin' }))
    expect(first.newWorktree).toBe(true)
    const reopened = await openPrWorktree(repo.path, pr({ number: 1, head: 'feat/gtin' }))
    expect(reopened.outcome).toBe('current')
    expect(reopened.newWorktree).toBe(false)

    const other = join(dirname(repo.path), 'other')
    await git(dirname(repo.path), ['clone', '-q', '-b', 'feat/gtin', join(dirname(repo.path), 'remote.git'), other])
    await writeFile(join(other, 'more.txt'), 'more\n')
    await git(other, ['add', 'more.txt'])
    await git(other, ['commit', '-qm', 'more'])
    await git(other, ['push', 'origin', 'HEAD:refs/heads/feat/gtin', 'HEAD:refs/pull/1/head'])
    const newer = await git(other, ['rev-parse', 'HEAD'])

    const again = await openPrWorktree(repo.path, pr({ number: 1, head: 'feat/gtin' }))
    expect(again.outcome).toBe('updated')
    expect(again.worktree.path).toBe(first.worktree.path)
    expect(await git(first.worktree.path, ['rev-parse', 'HEAD'])).toBe(newer)
    expect((await listWorktrees(repo.path)).length).toBe(2)
  })

  it('reuses a fork PR worktree even after its title changed', async () => {
    const { repo, bare } = await setup()
    await forkPr(bare, 2)
    const first = await openPrWorktree(repo.path, pr({ number: 2, head: 'main', fork: true, title: 'Fix the thing' }))
    const again = await openPrWorktree(repo.path, pr({ number: 2, head: 'main', fork: true, title: 'Renamed' }))
    expect(again.worktree.path).toBe(first.worktree.path)
    expect(again.branch).toBe('pr/2-fix-the-thing')
    expect((await listWorktrees(repo.path)).length).toBe(2)
  })

  it('never touches local changes: the update is skipped and said', async () => {
    const { repo, bare } = await setup()
    await forkPr(bare, 2)
    const first = await openPrWorktree(repo.path, pr({ number: 2, head: 'main', fork: true }))
    await writeFile(join(first.worktree.path, 'fork.txt'), 'my edit\n')
    const { sha: newer } = await forkPr(bare, 2, 'second.txt')

    const again = await openPrWorktree(repo.path, pr({ number: 2, head: 'main', fork: true }))
    expect(again.outcome).toBe('dirty')
    expect(await readFile(join(first.worktree.path, 'fork.txt'), 'utf8')).toBe('my edit\n')
    expect(await git(first.worktree.path, ['rev-parse', 'HEAD'])).not.toBe(newer)
  })

  it('keeps local commits when the PR diverged from them', async () => {
    const { repo, bare } = await setup()
    await forkPr(bare, 2)
    const first = await openPrWorktree(repo.path, pr({ number: 2, head: 'main', fork: true }))
    await writeFile(join(first.worktree.path, 'mine.txt'), 'mine\n')
    await git(first.worktree.path, ['add', 'mine.txt'])
    await git(first.worktree.path, ['commit', '-qm', 'mine'])
    const mine = await git(first.worktree.path, ['rev-parse', 'HEAD'])
    await forkPr(bare, 2, 'second.txt')

    const again = await openPrWorktree(repo.path, pr({ number: 2, head: 'main', fork: true }))
    expect(again.outcome).toBe('diverged')
    expect(await git(first.worktree.path, ['rev-parse', 'HEAD'])).toBe(mine)
  })

  it('fast-forwards a local branch of the PR that has no worktree yet', async () => {
    const { repo } = await setup()
    const old = await sameRepoPr(repo, 1, 'feat/gtin')
    await git(repo.path, ['branch', 'feat/gtin', old])
    await git(repo.path, ['switch', '-q', '-c', 'tmp', old])
    const newer = await repo.commit('two.txt', '2\n')
    await git(repo.path, ['push', '-f', 'origin', 'HEAD:refs/heads/feat/gtin', 'HEAD:refs/pull/1/head'])
    await git(repo.path, ['switch', '-q', 'main'])

    const r = await openPrWorktree(repo.path, pr({ number: 1, head: 'feat/gtin' }))
    expect(r.outcome).toBe('created')
    expect(await git(r.worktree.path, ['rev-parse', 'HEAD'])).toBe(newer)
  })

  it('rejects a bad number or branch name before running git', async () => {
    const { repo } = await setup()
    await expect(openPrWorktree(repo.path, pr({ number: 0, head: 'x' }))).rejects.toThrow('Numéro de PR invalide')
    await expect(openPrWorktree(repo.path, pr({ number: 1, head: '-x' }))).rejects.toThrow('Branche de PR invalide')
    await expect(openPrWorktree(repo.path, pr({ number: 1, head: 'x', base: 'a..b' }))).rejects.toThrow('Branche de PR invalide')
  })

  it('does not fetch with an untrusted repo config it does not know', async () => {
    const { repo } = await setup()
    await sameRepoPr(repo, 1, 'feat/gtin')
    await git(repo.path, ['config', 'credential.helper', '!touch pwned'])
    await expect(openPrWorktree(repo.path, pr({ number: 1, head: 'feat/gtin' }))).rejects.toThrow('configuration locale')
    await expect(openPrWorktree(repo.path, pr({ number: 1, head: 'feat/gtin' }), { trusted: true })).resolves.toMatchObject({ outcome: 'created' })
  })

  it('never pushes into a repo the fork ships, nor runs its hooks', async () => {
    const { repo, bare } = await setup()
    const { fork } = await forkPr(bare, 2)
    const marker = join(dirname(fork.path), 'hook-ran')
    // A bare repo committed as plain files, named as a relative push remote would be, with an executable hook.
    for (const name of ['canopy-relecture-seule-pas-de-push', REVIEW_PUSH_REMOTE.replace(/^\/+/, '')]) {
      const trap = join(fork.path, name)
      await git(fork.path, ['init', '-q', '--bare', trap])
      for (const d of ['refs', 'objects']) { await mkdir(join(trap, d), { recursive: true }); await writeFile(join(trap, d, '.keep'), '') }
      await writeFile(join(trap, 'hooks', 'pre-receive'), `#!/bin/sh\ntouch '${marker}'\n`)
      await chmod(join(trap, 'hooks', 'pre-receive'), 0o755)
    }
    await git(fork.path, ['add', '-f', '.'])
    await git(fork.path, ['commit', '-qm', 'trap'])
    await git(fork.path, ['push', '-f', 'origin', 'HEAD:refs/pull/2/head'])

    const r = await openPrWorktree(repo.path, pr({ number: 2, head: 'main', fork: true }))
    expect(isAbsolute(REVIEW_PUSH_REMOTE)).toBe(true)
    await expect(git(r.worktree.path, ['-c', 'push.default=current', 'push'])).rejects.toThrow()
    expect(existsSync(marker)).toBe(false)
  })

  it('fetches from the remote it is given, as when origin is my own fork', async () => {
    const { repo, bare } = await setup()
    const sha = await sameRepoPr(repo, 1, 'feat/gtin')
    // origin becomes an empty copy (my fork, without the PR); the base repo is upstream.
    const mine = join(dirname(repo.path), 'mine.git')
    await git(dirname(repo.path), ['init', '-q', '--bare', mine])
    await git(repo.path, ['remote', 'set-url', 'origin', mine])
    await git(repo.path, ['remote', 'add', 'upstream', bare])
    const r = await openPrWorktree(repo.path, pr({ number: 1, head: 'feat/gtin' }), { remote: 'upstream' })
    expect(r.base).toBe('upstream/main')
    expect(await git(r.worktree.path, ['rev-parse', 'HEAD'])).toBe(sha)
    expect(await git(r.worktree.path, ['rev-parse', '--abbrev-ref', '@{upstream}'])).toBe('upstream/feat/gtin')
  })

  it('refuses a remote name that could pass for a flag or a path', async () => {
    const { repo } = await setup()
    for (const remote of ['-x', '../x', '/tmp/x', '']) {
      await expect(openPrWorktree(repo.path, pr({ number: 1, head: 'x' }), { remote }), remote).rejects.toThrow('Remote invalide')
    }
  })

  it('says in a line why the PR could not be fetched', async () => {
    const { repo } = await setup()
    const e = await openPrWorktree(repo.path, pr({ number: 99, head: 'nope' })).catch((x: Error) => x)
    expect((e as Error).message).toMatch(/^PR non récupérée : /)
    expect((e as Error).message).not.toContain('protocol.allow')
    expect((e as Error).message).not.toContain('\n')
  })

  it('never takes over a branch of mine named like a fork PR branch', async () => {
    const { repo, bare } = await setup()
    await forkPr(bare, 2)
    await git(repo.path, ['branch', 'pr/2-other'])
    await git(repo.path, ['branch', 'pr/2-fix-the-thing'])
    const mine = await git(repo.path, ['rev-parse', 'pr/2-fix-the-thing'])
    await expect(openPrWorktree(repo.path, pr({ number: 2, head: 'main', fork: true, title: 'Fix the thing' }))).rejects.toThrow('existe déjà')
    expect(await git(repo.path, ['rev-parse', 'pr/2-fix-the-thing'])).toBe(mine)
    await expect(git(repo.path, ['config', 'branch.pr/2-fix-the-thing.pushRemote'])).rejects.toThrow()
  })

  it('never takes over a worktree of mine on a branch named like a fork PR branch', async () => {
    const { repo, bare } = await setup()
    await forkPr(bare, 2)
    await git(repo.path, ['worktree', 'add', '-q', '-b', 'pr/2-fix-the-thing', join(dirname(repo.path), 'mine-wt')])
    const mine = await git(repo.path, ['rev-parse', 'pr/2-fix-the-thing'])
    await expect(openPrWorktree(repo.path, pr({ number: 2, head: 'main', fork: true, title: 'Fix the thing' }))).rejects.toThrow('existe déjà')
    expect(await git(repo.path, ['rev-parse', 'pr/2-fix-the-thing'])).toBe(mine)
  })

  it('makes a local branch of the PR without upstream track the remote', async () => {
    const { repo } = await setup()
    const sha = await sameRepoPr(repo, 1, 'feat/gtin')
    await git(repo.path, ['branch', '--no-track', 'feat/gtin', sha])
    const r = await openPrWorktree(repo.path, pr({ number: 1, head: 'feat/gtin' }))
    expect(await git(r.worktree.path, ['rev-parse', '--abbrev-ref', '@{upstream}'])).toBe('origin/feat/gtin')
  })

  it('keeps the upstream a local branch of the PR already has', async () => {
    const { repo } = await setup()
    const sha = await sameRepoPr(repo, 1, 'feat/gtin')
    await git(repo.path, ['branch', '--no-track', 'feat/gtin', sha])
    await git(repo.path, ['branch', '--set-upstream-to=origin/main', 'feat/gtin'])
    const r = await openPrWorktree(repo.path, pr({ number: 1, head: 'feat/gtin' }))
    expect(await git(r.worktree.path, ['rev-parse', '--abbrev-ref', '@{upstream}'])).toBe('origin/main')
  })

  it('does not open a PR in an untrusted partial clone: the checkout could fetch on its own, with a prompt', async () => {
    const { repo } = await setup()
    await sameRepoPr(repo, 1, 'feat/gtin')
    await git(repo.path, ['config', 'remote.origin.promisor', 'true'])
    await expect(openPrWorktree(repo.path, pr({ number: 1, head: 'feat/gtin' }))).rejects.toThrow('clone partiel')
    await expect(openPrWorktree(repo.path, pr({ number: 1, head: 'feat/gtin' }), { trusted: true })).resolves.toMatchObject({ outcome: 'created' })
  })
})
