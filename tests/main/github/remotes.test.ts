import { execFileSync } from 'node:child_process'
import { afterEach, expect, test } from 'vitest'
import { attachRepos, githubRemotes, localRepos, parseGithubRemote, remoteNameFor } from '../../../src/main/github/remotes'
import type { ReviewQueuePr } from '../../../src/shared/reviewQueue'
import { createRepo, type TestRepo } from '../../helpers/repo'

test('parses GitHub remote URLs in every usual form', () => {
  const acme = { owner: 'acme', name: 'passports' }
  expect(parseGithubRemote('git@github.com:acme/passports.git')).toEqual(acme)
  expect(parseGithubRemote('git@github.com:acme/passports')).toEqual(acme)
  expect(parseGithubRemote('github.com:acme/passports.git')).toEqual(acme)
  expect(parseGithubRemote('https://github.com/acme/passports.git')).toEqual(acme)
  expect(parseGithubRemote('https://github.com/acme/passports/')).toEqual(acme)
  expect(parseGithubRemote('https://user@github.com/acme/passports')).toEqual(acme)
  expect(parseGithubRemote('ssh://git@github.com/acme/passports.git')).toEqual(acme)
  expect(parseGithubRemote('ssh://git@ssh.github.com:443/acme/passports.git')).toEqual(acme)
  expect(parseGithubRemote('git://github.com/acme/passports.git')).toEqual(acme)
  expect(parseGithubRemote('https://github.com/acme/my.repo.git')).toEqual({ owner: 'acme', name: 'my.repo' })
})

test('other hosts and paths are not GitHub repos', () => {
  expect(parseGithubRemote('git@gitlab.com:acme/passports.git')).toBeNull()
  expect(parseGithubRemote('https://github.com.evil.com/acme/passports')).toBeNull()
  expect(parseGithubRemote('https://github.com/acme')).toBeNull()
  expect(parseGithubRemote('https://github.com/acme/passports/extra')).toBeNull()
  expect(parseGithubRemote('/Users/me/passports')).toBeNull()
  expect(parseGithubRemote('')).toBeNull()
})

const pr = (owner: string, name: string, number: number): ReviewQueuePr => ({
  owner, name, number, title: 't', url: `https://github.com/${owner}/${name}/pull/${number}`, author: { login: 'a', bot: false },
  head: 'b', headRepo: { owner, name }, fork: false, draft: false, updatedAt: '2026-12-18T00:00:00Z', checks: null, reasons: ['review'], outsider: false,
})

test('attaches each PR to the open repo whose remote is its base, case ignored', () => {
  const items = attachRepos([pr('acme', 'passports', 1), pr('Acme', 'Web', 2), pr('acme', 'docs', 3)], [
    { repo: '/code/passports', remotes: [{ owner: 'acme', name: 'passports' }] },
    { repo: '/code/web', remotes: [{ owner: 'me', name: 'web' }, { owner: 'acme', name: 'web' }] },
  ])
  expect(items.map((i) => [i.number, i.repo])).toEqual([[1, '/code/passports'], [2, '/code/web'], [3, null]])
})

test('the first open repo wins when two have the same remote', () => {
  const items = attachRepos([pr('acme', 'passports', 1)], [
    { repo: '/code/a', remotes: [{ owner: 'acme', name: 'passports' }] },
    { repo: '/code/b', remotes: [{ owner: 'acme', name: 'passports' }] },
  ])
  expect(items[0].repo).toBe('/code/a')
})

let repo: TestRepo | undefined
afterEach(async () => { await repo?.cleanup(); repo = undefined })

test('reads the GitHub remotes of a repo, skipping the others', async () => {
  repo = await createRepo()
  execFileSync('git', ['remote', 'add', 'origin', 'git@github.com:acme/passports.git'], { cwd: repo.path })
  execFileSync('git', ['remote', 'add', 'upstream', 'https://github.com/upstream-org/passports'], { cwd: repo.path })
  execFileSync('git', ['remote', 'add', 'mirror', 'https://gitlab.com/acme/passports'], { cwd: repo.path })
  expect(await githubRemotes(repo.path)).toEqual([{ owner: 'acme', name: 'passports' }, { owner: 'upstream-org', name: 'passports' }])
})

test('remoteNameFor names the first remote pointing to a GitHub repo, case aside', async () => {
  repo = await createRepo()
  execFileSync('git', ['remote', 'add', 'origin', 'git@github.com:me/passports.git'], { cwd: repo.path })
  execFileSync('git', ['remote', 'add', 'upstream', 'https://github.com/acme/passports.git'], { cwd: repo.path })
  expect(await remoteNameFor(repo.path, { owner: 'Acme', name: 'Passports' })).toBe('upstream')
  expect(await remoteNameFor(repo.path, { owner: 'me', name: 'passports' })).toBe('origin')
  expect(await remoteNameFor(repo.path, { owner: 'other', name: 'passports' })).toBeNull()
})

test('a repo without remotes has none', async () => {
  repo = await createRepo()
  expect(await githubRemotes(repo.path)).toEqual([])
})

test('localRepos reads each repo once, in order; one that cannot be read has no remote', async () => {
  repo = await createRepo()
  execFileSync('git', ['remote', 'add', 'origin', 'git@github.com:acme/passports.git'], { cwd: repo.path })
  expect(await localRepos([repo.path, '/no/such/repo', repo.path])).toEqual([
    { repo: repo.path, remotes: [{ owner: 'acme', name: 'passports' }] },
    { repo: '/no/such/repo', remotes: [] },
  ])
})
