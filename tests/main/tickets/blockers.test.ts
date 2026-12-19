import { execFileSync } from 'node:child_process'
import { mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { fakeGateway } from '../../../src/main/github/fakeGateway'
import type { PrGateway } from '../../../src/main/github/gateway'
import type { BranchPrState } from '../../../src/main/git/pr'
import { blockedTickets, blockersInfo, ticketBlockers } from '../../../src/main/tickets/blockers'
import { TicketStore } from '../../../src/main/tickets/store'
import type { PrState } from '../../../src/shared/pr'
import type { TicketFields } from '../../../src/shared/tickets'
import { createRepo, type TestRepo } from '../../helpers/repo'

const env = {
  ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t',
  GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_SYSTEM: '/dev/null'
}
const git = (cwd: string, ...args: string[]): string => execFileSync('git', args, { cwd, env, stdio: 'pipe' }).toString()

const fields = (over: Partial<TicketFields> = {}): TicketFields => ({
  title: 'Ticket', description: '', status: 'todo', priority: 'none', labels: [], subtasks: [], ...over,
})

/** A gateway answering from `states` (branch → PR state), `find` for the branches the repo-wide list leaves out. */
function gateway(states: Record<string, BranchPrState> | null, found: Record<string, PrState> = {}, failFind = false): Pick<PrGateway, 'branchStates' | 'find'> {
  return {
    branchStates: async () => (states ? new Map(Object.entries(states)) : null),
    find: async (_cwd, branch) => {
      if (failFind) throw new Error('GitHub (gh) : hors ligne')
      const s = found[branch]
      return s ? { number: 1, state: s, title: 't', url: 'u' } : null
    },
  }
}

let repo: TestRepo
let tickets: TicketStore
beforeEach(async () => {
  repo = await createRepo({ dirName: 'canopy' })
  tickets = new TicketStore()
})
afterEach(() => repo.cleanup())

/** A blocker A with `over`, and B blocked by A. */
async function pair(over: Partial<TicketFields> = {}) {
  const a = await tickets.create(repo.path, fields({ title: 'A', ...over }))
  const b = await tickets.create(repo.path, fields({ title: 'B', blockedBy: [a.id] }))
  return { a, b }
}

describe('ticketBlockers', () => {
  it('lifted when the branch has an open PR', async () => {
    const { a, b } = await pair({ branch: 'feat/a' })
    expect(await ticketBlockers(tickets, repo.path, b, gateway({ 'feat/a': 'open' })))
      .toEqual([{ id: a.id, title: 'A', state: 'lifted', reason: 'pr-open', branch: 'feat/a' }])
  })

  it('lifted when the PR is merged', async () => {
    const { b } = await pair({ branch: 'feat/a' })
    expect((await ticketBlockers(tickets, repo.path, b, gateway({ 'feat/a': 'merged' })))[0]).toMatchObject({ state: 'lifted', reason: 'pr-merged' })
  })

  it('lifted when the blocker is done, without asking gh', async () => {
    const { b } = await pair({ branch: 'feat/a', status: 'done' })
    expect((await ticketBlockers(tickets, repo.path, b, gateway(null)))[0]).toMatchObject({ state: 'lifted', reason: 'done' })
  })

  it('active without a branch', async () => {
    const { b } = await pair()
    expect((await ticketBlockers(tickets, repo.path, b, gateway({})))[0]).toMatchObject({ state: 'active', reason: 'no-branch' })
  })

  it('active when the branch has no PR', async () => {
    const { b } = await pair({ branch: 'feat/a' })
    expect((await ticketBlockers(tickets, repo.path, b, gateway({})))[0]).toMatchObject({ state: 'active', reason: 'no-pr' })
  })

  it('asks gh for a branch the repo-wide list left out', async () => {
    const { b } = await pair({ branch: 'feat/a' })
    expect((await ticketBlockers(tickets, repo.path, b, gateway({}, { 'feat/a': 'draft' })))[0]).toMatchObject({ state: 'lifted', reason: 'pr-open' })
  })

  it('active when the PR was closed without merge', async () => {
    const { b } = await pair({ branch: 'feat/a' })
    expect((await ticketBlockers(tickets, repo.path, b, gateway({ 'feat/a': 'closed' })))[0]).toMatchObject({ state: 'active', reason: 'pr-closed' })
  })

  it('active, as unknown, when gh fails', async () => {
    const { b } = await pair({ branch: 'feat/a' })
    expect((await ticketBlockers(tickets, repo.path, b, gateway(null)))[0]).toMatchObject({ state: 'active', reason: 'unknown' })
    expect((await ticketBlockers(tickets, repo.path, b, gateway({}, {}, true)))[0]).toMatchObject({ state: 'active', reason: 'unknown' })
  })

  it('active, as unknown, with the fake gh failing (CANOPY_FAKE_GH_FAIL)', async () => {
    const { b } = await pair({ branch: 'feat/gtin-lookup' })
    const failFile = join(await mkdtemp(join(tmpdir(), 'canopy-gh-')), 'fail')
    const gw = fakeGateway({ file: join(__dirname, '../../fixtures/gh/pr.json'), failFile })
    expect((await ticketBlockers(tickets, repo.path, b, gw))[0]).toMatchObject({ state: 'lifted', reason: 'pr-open' })
    await writeFile(failFile, '')
    expect((await ticketBlockers(tickets, repo.path, b, gw))[0]).toMatchObject({ state: 'active', reason: 'unknown' })
  })

  it('a hand-written branch that reads as an option never reaches gh', async () => {
    const { b } = await pair({ branch: '--web' })
    const asked: string[] = []
    const gw = { branchStates: async () => new Map<string, BranchPrState>(), find: async (_c: string, br: string) => { asked.push(br); return null } }
    expect((await ticketBlockers(tickets, repo.path, b, gw))[0]).toMatchObject({ state: 'active', reason: 'no-pr' })
    expect(asked).toEqual([])
  })

  it('lifted when the blocker is gone (archived)', async () => {
    const { a, b } = await pair()
    await tickets.archive(repo.path, a.id)
    expect((await ticketBlockers(tickets, repo.path, b, gateway({})))[0]).toMatchObject({ id: a.id, state: 'lifted', reason: 'missing' })
  })

  it('asks gh once for several blockers', async () => {
    const a = await tickets.create(repo.path, fields({ branch: 'feat/a' }))
    const c = await tickets.create(repo.path, fields({ branch: 'feat/c' }))
    const b = await tickets.create(repo.path, fields({ blockedBy: [a.id, c.id] }))
    let calls = 0
    const gw = gateway({ 'feat/a': 'open', 'feat/c': 'closed' })
    const counted = { ...gw, branchStates: (r: string) => { calls++; return gw.branchStates(r) } }
    const list = await ticketBlockers(tickets, repo.path, b, counted)
    expect(list.map((x) => x.reason)).toEqual(['pr-open', 'pr-closed'])
    expect(calls).toBe(1)
  })
})

describe('blockedTickets asks gh once per branch', () => {
  it('a branch the repo-wide list left out is looked up once for all its dependents', async () => {
    const a = await tickets.create(repo.path, fields({ branch: 'feat/a' }))
    await tickets.create(repo.path, fields({ blockedBy: [a.id] }))
    await tickets.create(repo.path, fields({ blockedBy: [a.id] }))
    const asked: string[] = []
    const gw = { branchStates: async () => new Map<string, BranchPrState>(), find: async (_c: string, br: string) => { asked.push(br); return null } }
    await blockedTickets({ tickets, prs: gw }, repo.path)
    expect(asked).toEqual(['feat/a'])
  })
})

describe('blockersInfo', () => {
  it('stacks on the branch of a blocker lifted by an open PR', async () => {
    const { a, b } = await pair({ branch: 'feat/a' })
    git(repo.path, 'branch', 'feat/a')
    const info = await blockersInfo({ tickets, prs: gateway({ 'feat/a': 'open' }) }, repo.path, b.id)
    expect(info.stackOn).toEqual({ branch: 'feat/a', ticket: a.id })
  })

  it('takes the remote branch when there is no local one', async () => {
    const { b } = await pair({ branch: 'feat/a' })
    git(repo.path, 'update-ref', 'refs/remotes/origin/feat/a', 'HEAD')
    const info = await blockersInfo({ tickets, prs: gateway({ 'feat/a': 'open' }) }, repo.path, b.id)
    expect(info.stackOn?.branch).toBe('origin/feat/a')
  })

  it('among several open PRs, the branch most ahead', async () => {
    const a = await tickets.create(repo.path, fields({ branch: 'feat/a' }))
    const c = await tickets.create(repo.path, fields({ branch: 'feat/c' }))
    const b = await tickets.create(repo.path, fields({ blockedBy: [a.id, c.id] }))
    git(repo.path, 'branch', 'feat/a')
    git(repo.path, 'checkout', '-q', '-b', 'feat/c')
    await repo.commit('c.txt', 'c')
    await repo.commit('c2.txt', 'c')
    git(repo.path, 'checkout', '-q', 'main')
    const info = await blockersInfo({ tickets, prs: gateway({ 'feat/a': 'open', 'feat/c': 'open' }) }, repo.path, b.id)
    expect(info.stackOn).toEqual({ branch: 'feat/c', ticket: c.id })
  })

  it('no stacking when a blocker is still active, or merged', async () => {
    const { b } = await pair({ branch: 'feat/a' })
    git(repo.path, 'branch', 'feat/a')
    expect((await blockersInfo({ tickets, prs: gateway({ 'feat/a': 'merged' }) }, repo.path, b.id)).stackOn).toBeNull()
    const c = await tickets.create(repo.path, fields())
    await tickets.patch(repo.path, b.id, { blockedBy: [...(b.blockedBy ?? []), c.id] })
    expect((await blockersInfo({ tickets, prs: gateway({ 'feat/a': 'open' }) }, repo.path, b.id)).stackOn).toBeNull()
  })

  it('a ticket without blockers asks nothing', async () => {
    const t = await tickets.create(repo.path, fields())
    expect(await blockersInfo({ tickets, prs: gateway(null) }, repo.path, t.id)).toEqual({ blockers: [], stackOn: null })
  })
})

describe('blockedTickets', () => {
  it('ids of the tickets with at least one active blocker', async () => {
    const a = await tickets.create(repo.path, fields({ branch: 'feat/a' }))
    const c = await tickets.create(repo.path, fields())
    const b = await tickets.create(repo.path, fields({ blockedBy: [a.id] }))
    const d = await tickets.create(repo.path, fields({ blockedBy: [a.id, c.id] }))
    expect(await blockedTickets({ tickets, prs: gateway({ 'feat/a': 'open' }) }, repo.path)).toEqual([d.id])
    expect(await blockedTickets({ tickets, prs: gateway({}) }, repo.path)).toEqual([b.id, d.id])
  })
})
