import { describe, expect, it } from 'vitest'
import { finishedReviews } from '../../../src/main/github/reviewCleanup'
import type { PrState } from '../../../src/shared/pr'
import type { ReviewMark, ReviewQueuePr } from '../../../src/shared/reviewQueue'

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
