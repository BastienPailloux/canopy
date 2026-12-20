import { expect, test } from 'vitest'
import { createReviewQueue, type ReviewQueueDeps } from '../../../src/main/github/reviewQueue'
import { GH_LOGIN_HINT, type ReviewDone, type ReviewQueuePr } from '../../../src/shared/reviewQueue'

const pr = (number: number, reasons: ReviewQueuePr['reasons'] = ['review']): ReviewQueuePr => ({
  owner: 'acme', name: 'passports', number, title: `PR ${number}`, url: `https://github.com/acme/passports/pull/${number}`,
  author: { login: 'camille-r', bot: false }, head: `feat/${number}`, headRepo: { owner: 'acme', name: 'passports' },
  fork: false, draft: false, updatedAt: '2026-12-18T00:00:00Z', checks: null, reasons, outsider: false,
})

/** A queue over a GitHub answering what `answers` holds at each call; ticks and events recorded. */
function setup(answers: (ReviewQueuePr[] | Error)[], o: Partial<ReviewQueueDeps> = {}) {
  const events: { event: string; payload: unknown }[] = []
  const ticks: (() => void)[] = []
  let calls = 0
  let focused = true
  const queue = createReviewQueue({
    fetch: async () => {
      const a = answers[Math.min(calls++, answers.length - 1)]
      if (a instanceof Error) throw a
      return a
    },
    localRepos: async () => [{ repo: '/code/passports', remotes: [{ owner: 'acme', name: 'passports' }] }],
    broadcast: (event, payload) => events.push({ event, payload }),
    setInterval: (fn, ms) => { expect(ms).toBe(5 * 60_000); ticks.push(fn) },
    focused: () => focused,
    now: () => new Date('2026-12-19T10:00:00Z'),
    ...o,
  })
  return { queue, events, ticks, calls: () => calls, setFocused: (f: boolean) => { focused = f } }
}

const loggedOut = (): Error => new Error('GitHub (gh) : To get started with GitHub CLI, please run:  gh auth login')

test('refresh reads GitHub, attaches the open repos and caches the result', async () => {
  const { queue } = setup([[pr(1, ['review', 'assigned'])]])
  expect(queue.current()).toEqual({ items: [], fetchedAt: null, unavailable: false, error: null, done: [] })
  const q = await queue.refresh()
  expect(q).toEqual({ items: [{ ...pr(1, ['review', 'assigned']), repo: '/code/passports' }], fetchedAt: '2026-12-19T10:00:00.000Z', unavailable: false, error: null, done: [] })
  expect(queue.current()).toEqual(q)
})

test('a PR no longer asked of me is gone at the next refresh', async () => {
  const { queue, events } = setup([[pr(1), pr(2)], [pr(2)]])
  await queue.refresh()
  const q = await queue.refresh()
  expect(q.items.map((i) => i.number)).toEqual([2])
  expect(events.map((e) => e.event)).toEqual(['pr:reviewQueueChanged', 'pr:reviewQueueChanged'])
  expect(events[1].payload).toEqual(q)
})

test('an unchanged list is not broadcast again', async () => {
  const { queue, events } = setup([[pr(1)]])
  await queue.refresh()
  await queue.refresh()
  expect(events).toHaveLength(1)
})

test('gh logged out or missing: the login hint instead of the list, no rejection', async () => {
  const missing = Object.assign(new Error('spawn gh ENOENT'), { code: 'ENOENT' })
  for (const e of [loggedOut(), missing]) {
    const { queue } = setup([[pr(1)], e])
    await queue.refresh()
    expect(await queue.refresh()).toEqual({ items: [], fetchedAt: '2026-12-19T10:00:00.000Z', unavailable: true, error: GH_LOGIN_HINT, done: [] })
  }
})

test('offline: the last list stays, with the error', async () => {
  const { queue } = setup([[pr(1)], new Error('GitHub (gh) : error connecting to api.github.com')])
  await queue.refresh()
  const q = await queue.refresh()
  expect(q.items.map((i) => i.number)).toEqual([1])
  expect(q).toMatchObject({ unavailable: false, error: 'GitHub (gh) : error connecting to api.github.com' })
})

test('the open repos failing to read leaves every PR « non ouverte »', async () => {
  const { queue } = setup([[pr(1)]], { localRepos: async () => { throw new Error('boom') } })
  expect((await queue.refresh()).items[0].repo).toBeNull()
})

test('a refresh asked during a read reads again after it: that read may predate a review just sent', async () => {
  const { queue, calls } = setup([[pr(1), pr(2)], [pr(2)]])
  const first = queue.refresh()
  // asked while the first read runs: they share the one read that follows it
  const [second, third] = [queue.refresh(), queue.refresh()]
  expect((await first).items.map((i) => i.number)).toEqual([1, 2])
  expect((await second).items.map((i) => i.number)).toEqual([2])
  expect(await third).toEqual(await second)
  expect(calls()).toBe(2)
})

test('a read started as the first ends serves the callers queued behind it, and every promise settles', async () => {
  const { queue, calls } = setup([[pr(1)], [pr(2)], [pr(3)]])
  const first = queue.refresh()
  // the first caller asks again as soon as its read ends, before the queued callers' turn
  const chained = first.then(() => queue.refresh())
  const queued = queue.refresh()
  const [a, b] = await Promise.all([chained, queued])
  expect(a.items.map((i) => i.number)).toEqual([2])
  expect(b).toEqual(a)
  expect(calls()).toBe(2)
})

test('every 5 minutes, refreshes only while the window has the focus', async () => {
  const { queue, ticks, calls, setFocused } = setup([[pr(1)]])
  queue.start()
  expect(ticks).toHaveLength(1)
  setFocused(false)
  ticks[0]()
  await new Promise((r) => setTimeout(r, 0))
  expect(calls()).toBe(0)
  setFocused(true)
  ticks[0]()
  await new Promise((r) => setTimeout(r, 0))
  expect(calls()).toBe(1)
})

const finished = (number: number): ReviewDone => ({
  root: '/code/passports', owner: 'acme', name: 'passports', number, title: `PR ${number}`, branch: `feat/${number}`, fork: false,
  path: `/code/passports/.worktrees/${number}`, reason: 'merged',
})

test('each read says which review worktrees are done, from the PRs GitHub still lists', async () => {
  const seen: number[][] = []
  const { queue, events } = setup([[pr(1), pr(2)], [pr(2)]], {
    done: async (prs) => { seen.push(prs.map((p) => p.number)); return prs.length === 1 ? [finished(1)] : [] },
  })
  await queue.refresh()
  const q = await queue.refresh()
  expect(seen).toEqual([[1, 2], [2]])
  expect(q.done).toEqual([finished(1)])
  expect(events[1].payload).toEqual(q)
})

test('a review done is news even when the list is the same', async () => {
  let answer: ReviewDone[] = []
  const { queue, events } = setup([[pr(2)]], { done: async () => answer })
  await queue.refresh()
  answer = [finished(1)]
  await queue.refresh()
  expect(events).toHaveLength(2)
})

test('a failed read keeps the reviews done; gh logged out empties them', async () => {
  const { queue } = setup([[pr(2)], new Error('offline'), loggedOut()], { done: async () => [finished(1)] })
  await queue.refresh()
  expect((await queue.refresh()).done).toEqual([finished(1)])
  expect((await queue.refresh()).done).toEqual([])
})

test('the reviews done failing to compute leaves them as they were', async () => {
  let fail = false
  const { queue } = setup([[pr(2)]], { done: async () => { if (fail) throw new Error('boom'); return [finished(1)] } })
  await queue.refresh()
  fail = true
  const q = await queue.refresh()
  expect(q.done).toEqual([finished(1)])
  expect(q.error).toBeNull()
})
