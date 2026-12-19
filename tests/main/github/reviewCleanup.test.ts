import { execFile } from 'node:child_process'
import { dirname, join } from 'node:path'
import { promisify } from 'node:util'
import { afterEach, describe, expect, it } from 'vitest'
import { REVIEW_PUSH_REMOTE } from '../../../src/main/git/prWorktree'
import { createCwdLock } from '../../../src/main/github/mergedWatch'
import { deletePullRef, deleteReviewBranch, finishedReviews, removeReviewWorktree, risksBase } from '../../../src/main/github/reviewCleanup'
import type { PrState } from '../../../src/shared/pr'
import type { ReviewMark, ReviewQueuePr } from '../../../src/shared/reviewQueue'
import { createRepo, type TestRepo } from '../../helpers/repo'

const exec = promisify(execFile)
const ENV = { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_SYSTEM: '/dev/null' }

const mark = (number: number, over: Partial<ReviewMark> = {}): ReviewMark =>
  ({ root: '/r', owner: 'acme', name: 'web', number, title: `PR ${number}`, branch: `feat/${number}`, fork: false, ...over })

const queued = (number: number, over: Partial<ReviewQueuePr> = {}): ReviewQueuePr => ({
  owner: 'acme', name: 'web', number, title: `PR ${number}`, url: `https://github.com/acme/web/pull/${number}`,
  author: { login: 'camille-r', bot: false }, head: `feat/${number}`, headRepo: { owner: 'acme', name: 'web' },
  fork: false, draft: false, updatedAt: '2026-12-18T00:00:00Z', checks: null, reasons: ['review'], outsider: false, ...over,
})

function run(marks: Record<string, ReviewMark>, o: { queue?: ReviewQueuePr[]; states?: Record<number, PrState | Error>; listed?: string[] | null } = {}) {
  const forgotten: string[] = []
  const asked: number[] = []
  const done = finishedReviews({
    marks,
    queue: o.queue ?? [],
    prState: async (m) => {
      asked.push(m.number)
      const s = o.states?.[m.number] ?? 'open'
      if (s instanceof Error) throw s
      return s
    },
    listed: async () => (o.listed === undefined ? Object.keys(marks) : o.listed),
    forget: (p) => { forgotten.push(p) },
  })
  return { done, forgotten, asked }
}

describe('finishedReviews', () => {
  it('leaves out a PR still waiting in the queue, whatever the case of its repo', async () => {
    const { done, asked } = run({ '/r/.worktrees/a': mark(1) }, { queue: [queued(1, { owner: 'Acme', name: 'Web' })] })
    expect(await done).toEqual([])
    expect(asked).toEqual([])
  })

  it('says why a review is over: merged, closed, or no longer asked of me', async () => {
    const marks = { '/w/1': mark(1), '/w/2': mark(2), '/w/3': mark(3), '/w/4': mark(4) }
    const { done } = run(marks, { states: { 1: 'merged', 2: 'closed', 3: 'open', 4: 'draft' } })
    expect((await done).map((d) => [d.path, d.reason])).toEqual([['/w/1', 'merged'], ['/w/2', 'closed'], ['/w/3', 'reviewed'], ['/w/4', 'reviewed']])
    expect((await done)[0]).toEqual({ ...mark(1), path: '/w/1', reason: 'merged' })
  })

  it('a PR whose state cannot be read is not offered, and asked again next time', async () => {
    const { done, forgotten } = run({ '/w/1': mark(1) }, { states: { 1: new Error('offline') } })
    expect(await done).toEqual([])
    expect(forgotten).toEqual([])
  })

  it('forgets the mark of a worktree removed outside Canopy', async () => {
    const { done, forgotten, asked } = run({ '/w/1': mark(1), '/w/2': mark(2) }, { listed: ['/w/2'], states: { 2: 'merged' } })
    expect((await done).map((d) => d.path)).toEqual(['/w/2'])
    expect(forgotten).toEqual(['/w/1'])
    expect(asked).toEqual([2])
  })

  it('a repo whose worktrees cannot be listed forgets nothing and offers nothing', async () => {
    const { done, forgotten } = run({ '/w/1': mark(1) }, { listed: null, states: { 1: 'merged' } })
    expect(await done).toEqual([])
    expect(forgotten).toEqual([])
  })
})

describe('risksBase', () => {
  let repo: TestRepo | undefined
  afterEach(async () => { await repo?.cleanup(); repo = undefined })

  it('counts a fork worktree commits from the PR head fetched, its branch having no upstream', async () => {
    repo = await createRepo()
    await exec('git', ['update-ref', 'refs/canopy/pull/91', 'HEAD'], { cwd: repo.path, env: ENV })
    expect(await risksBase(repo.path, mark(91, { fork: true }), 'origin/main')).toBe('refs/canopy/pull/91')
    expect(await risksBase(repo.path, mark(5), 'origin/main')).toBe('origin/main')
    expect(await risksBase(repo.path, undefined, 'origin/main')).toBe('origin/main')
  })

  it('falls back to the base when the PR head is no longer there, rather than blocking the cleanup', async () => {
    repo = await createRepo()
    expect(await risksBase(repo.path, mark(91, { fork: true }), 'origin/main')).toBe('origin/main')
  })
})

describe('deletePullRef', () => {
  let repo: TestRepo | undefined
  afterEach(async () => { await repo?.cleanup(); repo = undefined })

  it('drops the PR head fetched, which kept the fork objects alive; gone already is fine', async () => {
    repo = await createRepo()
    const git = (args: string[]) => exec('git', args, { cwd: repo!.path, env: ENV }).then((r) => r.stdout.trim())
    await git(['update-ref', 'refs/canopy/pull/91', 'HEAD'])
    await git(['update-ref', 'refs/canopy/pull/92', 'HEAD'])
    await deletePullRef(repo.path, 91)
    await deletePullRef(repo.path, 91)
    expect(await git(['for-each-ref', '--format=%(refname)', 'refs/canopy'])).toBe('refs/canopy/pull/92')
  })
})

describe('deleteReviewBranch', () => {
  let repo: TestRepo | undefined
  afterEach(async () => { await repo?.cleanup(); repo = undefined })
  const git = async (args: string[]): Promise<string> => (await exec('git', args, { cwd: repo!.path, env: ENV })).stdout.trim()
  const branches = (): Promise<string> => git(['branch', '--list', 'pr/*', '--format=%(refname:short)'])

  it('deletes the branch of a fork PR, marked as Canopy made it', async () => {
    repo = await createRepo()
    await git(['branch', 'pr/91-dark-mode'])
    await git(['config', 'branch.pr/91-dark-mode.pushRemote', REVIEW_PUSH_REMOTE])
    expect(await deleteReviewBranch(repo.path, 'pr/91-dark-mode')).toBe(true)
    expect(await branches()).toBe('')
  })

  it('never a branch without the mark: it may be my own', async () => {
    repo = await createRepo()
    await git(['branch', 'pr/91-mine'])
    expect(await deleteReviewBranch(repo.path, 'pr/91-mine')).toBe(false)
    expect(await branches()).toBe('pr/91-mine')
  })

  it('never a branch still open in a worktree', async () => {
    repo = await createRepo()
    await git(['branch', 'pr/91-dark-mode'])
    await git(['config', 'branch.pr/91-dark-mode.pushRemote', REVIEW_PUSH_REMOTE])
    await git(['worktree', 'add', join(dirname(repo.path), 'held'), 'pr/91-dark-mode'])
    expect(await deleteReviewBranch(repo.path, 'pr/91-dark-mode')).toBe(false)
    expect(await branches()).toBe('pr/91-dark-mode')
  })
})

describe('removeReviewWorktree', () => {
  const setup = (marks: Record<string, ReviewMark>) => {
    const calls: unknown[][] = []
    const d = {
      marks: () => marks,
      remove: async (repo: string, path: string, force: boolean) => { calls.push(['remove', repo, path, force]) },
      deleteBranch: async (root: string, branch: string) => { calls.push(['deleteBranch', root, branch]); return true },
      deletePullRef: async (root: string, n: number) => { calls.push(['deletePullRef', root, n]) },
      lock: createCwdLock(),
    }
    return { d, calls }
  }

  it('refuses a worktree not opened for a review, removing nothing', async () => {
    const { d, calls } = setup({})
    await expect(removeReviewWorktree(d, '/r/.worktrees/mine', false)).rejects.toThrow('pas été ouvert pour une relecture')
    expect(calls).toEqual([])
  })

  it('removes a fork worktree in its own repo, then its pr/<n> branch and the PR head fetched', async () => {
    const { d, calls } = setup({ '/r/.worktrees/pr-91': mark(91, { fork: true, branch: 'pr/91-dark-mode' }) })
    await removeReviewWorktree(d, '/r/.worktrees/pr-91', true)
    expect(calls).toEqual([['remove', '/r', '/r/.worktrees/pr-91', true], ['deleteBranch', '/r', 'pr/91-dark-mode'], ['deletePullRef', '/r', 91]])
  })

  it('keeps the branch of a PR of the same repo', async () => {
    const { d, calls } = setup({ '/r/.worktrees/a': mark(5) })
    await removeReviewWorktree(d, '/r/.worktrees/a', false)
    expect(calls).toEqual([['remove', '/r', '/r/.worktrees/a', false], ['deletePullRef', '/r', 5]])
  })

  it('a removal git refuses deletes no branch', async () => {
    const { d, calls } = setup({ '/w': mark(91, { fork: true }) })
    d.remove = async () => { throw new Error('dirty') }
    await expect(removeReviewWorktree(d, '/w', false)).rejects.toThrow('dirty')
    expect(calls).toEqual([])
  })

  it('refs git fails to delete do not undo the removal', async () => {
    const { d, calls } = setup({ '/w': mark(91, { fork: true }) })
    d.deleteBranch = async () => { throw new Error('locked') }
    d.deletePullRef = async () => { throw new Error('locked') }
    await removeReviewWorktree(d, '/w', false)
    expect(calls).toEqual([['remove', '/r', '/w', false]])
  })

  it('waits for no one: a cleanup of the same worktree under way (the merged-PR watch) is said, nothing run', async () => {
    const { d, calls } = setup({ '/w': mark(5) })
    let release!: () => void
    const held = d.lock.tryRun('/w', () => new Promise<void>((ok) => { release = ok }))
    await expect(removeReviewWorktree(d, '/w', false)).rejects.toThrow('déjà en cours')
    expect(calls).toEqual([])
    release()
    await held
  })
})
