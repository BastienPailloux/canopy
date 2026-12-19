import { blockerMessage, type Blocker, type BlockersInfo, type Ticket } from '../../shared/tickets'
import type { PrState } from '../../shared/pr'
import { git } from '../git/exec'
import type { BranchPrState } from '../git/pr'
import { cachedBaseRef } from '../git/sharedReads'
import { hasRef, mainWorktreeRoot } from '../git/worktrees'
import type { PrGateway } from '../github/gateway'
import type { TicketStore } from './store'

/** What reading the blockers asks GitHub: the repo-wide PR list, and one branch's PR when that list left it out. */
export type BlockerPrs = Pick<PrGateway, 'branchStates' | 'find'>

export interface BlockerDeps {
  tickets: Pick<TicketStore, 'list'>
  prs: BlockerPrs
}

const FOUND: Record<PrState, BranchPrState> = { open: 'open', draft: 'open', merged: 'merged', closed: 'closed' }

/**
 * The PR state of a branch: one repo-wide gh call for every branch asked, then `find` for a branch it left out (it holds
 * the 200 newest PRs). `unknown` when gh cannot tell: missing, logged out, offline.
 */
function prLookup(prs: BlockerPrs, root: string): (branch: string) => Promise<BranchPrState | 'none' | 'unknown'> {
  let states: Promise<Map<string, BranchPrState> | null> | undefined
  // One `find` per branch, however many tickets wait for it.
  const found = new Map<string, Promise<BranchPrState | 'none' | 'unknown'>>()
  return async (branch) => {
    states ??= prs.branchStates(root).catch(() => null)
    const map = await states
    if (map === null) return 'unknown'
    const s = map.get(branch)
    if (s) return s
    // A branch is free text in a hand-edited ticket: one that gh would read as an option is not asked about.
    if (branch.startsWith('-')) return 'none'
    let p = found.get(branch)
    if (!p) {
      p = prs.find(root, branch).then((pr) => (pr ? FOUND[pr.state] : 'none' as const), () => 'unknown' as const)
      found.set(branch, p)
    }
    return p
  }
}

type Lookup = ReturnType<typeof prLookup>

async function evaluate(byId: Map<string, Ticket | 'unreadable'>, ids: string[], lookup: Lookup): Promise<Blocker[]> {
  return Promise.all(ids.map(async (id): Promise<Blocker> => {
    const t = byId.get(id)
    // Archived or deleted: nothing left to wait for.
    if (t === undefined) return { id, state: 'lifted', reason: 'missing' }
    if (t === 'unreadable') return { id, state: 'active', reason: 'unknown' }
    const base = { id, title: t.title }
    if (t.status === 'done') return { ...base, state: 'lifted', reason: 'done' }
    if (!t.branch) return { ...base, state: 'active', reason: 'no-branch' }
    const branch = t.branch
    const s = await lookup(branch)
    if (s === 'open') return { ...base, state: 'lifted', reason: 'pr-open', branch }
    if (s === 'merged') return { ...base, state: 'lifted', reason: 'pr-merged', branch }
    if (s === 'closed') return { ...base, state: 'active', reason: 'pr-closed', branch }
    if (s === 'none') return { ...base, state: 'active', reason: 'no-pr', branch }
    return { ...base, state: 'active', reason: 'unknown', branch }
  }))
}

async function ticketsById(tickets: BlockerDeps['tickets'], root: string): Promise<Map<string, Ticket | 'unreadable'>> {
  const byId = new Map<string, Ticket | 'unreadable'>()
  for (const e of await tickets.list(root)) {
    if (e.kind === 'ticket') byId.set(e.ticket.id, e.ticket)
    else byId.set(e.file.replace(/\.md$/, ''), 'unreadable')
  }
  return byId
}

/** The state of each blocker of `t`, in its `blockedBy` order. */
export async function ticketBlockers(tickets: BlockerDeps['tickets'], root: string, t: Ticket, prs: BlockerPrs): Promise<Blocker[]> {
  if (!t.blockedBy?.length) return []
  return evaluate(await ticketsById(tickets, root), t.blockedBy, prLookup(prs, root))
}

/** Main's refusal of a launch held by `active` blockers. */
export function blockedError(active: Blocker[]): Error {
  return new Error(active.map(blockerMessage).join(' · '))
}

/** The branch to start from for `branch`: the local one, else its `origin` copy; null when neither exists. */
async function startRef(root: string, branch: string): Promise<{ name: string; ref: string } | null> {
  if (await hasRef(root, `refs/heads/${branch}`)) return { name: branch, ref: `refs/heads/${branch}` }
  if (await hasRef(root, `refs/remotes/origin/${branch}`)) return { name: `origin/${branch}`, ref: `refs/remotes/origin/${branch}` }
  return null
}

/**
 * When every blocker is lifted and some by an open PR, the branch to stack on: among those PRs' branches, the one with
 * most commits not in the repo's default branch, as the launch's « branche la plus avancée ».
 */
async function stackOn(root: string, blockers: Blocker[]): Promise<BlockersInfo['stackOn']> {
  if (blockers.some((b) => b.state === 'active')) return null
  const def = await cachedBaseRef(root).catch(() => null)
  let best: { branch: string; ticket: string; ahead: number } | null = null
  for (const b of blockers) {
    if (b.reason !== 'pr-open' || !b.branch) continue
    const ref = await startRef(root, b.branch)
    if (!ref) continue
    // Full ref names: a branch written by hand in a ticket cannot pass for an option.
    const ahead = def ? parseInt(await git(root, ['rev-list', '--count', `${def.ref}..${ref.ref}`]).catch(() => '0'), 10) || 0 : 0
    if (best === null || ahead > best.ahead) best = { branch: ref.name, ticket: b.id, ahead }
  }
  return best && { branch: best.branch, ticket: best.ticket }
}

/** The blockers of ticket `id` and the branch to stack on, for the launch panel. */
export async function blockersInfo(deps: BlockerDeps, repo: string, id: string): Promise<BlockersInfo> {
  const root = await mainWorktreeRoot(repo)
  const byId = await ticketsById(deps.tickets, root)
  const t = byId.get(id)
  if (t === undefined) throw new Error(`Ticket introuvable : ${id}`)
  if (t === 'unreadable') throw new Error(`Ticket illisible : ${id}`)
  if (!t.blockedBy?.length) return { blockers: [], stackOn: null }
  const blockers = await evaluate(byId, t.blockedBy, prLookup(deps.prs, root))
  return { blockers, stackOn: await stackOn(root, blockers) }
}

/** Ids of the repo's tickets that have at least one active blocker; gh is asked once for them all. */
export async function blockedTickets(deps: BlockerDeps, repo: string): Promise<string[]> {
  const root = await mainWorktreeRoot(repo)
  const byId = await ticketsById(deps.tickets, root)
  const lookup = prLookup(deps.prs, root)
  const out: string[] = []
  for (const t of byId.values()) {
    if (t === 'unreadable' || !t.blockedBy?.length) continue
    if ((await evaluate(byId, t.blockedBy, lookup)).some((b) => b.state === 'active')) out.push(t.id)
  }
  return out
}
