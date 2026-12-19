import type { AppStore } from '../appStore'
import { resolveBaseRef } from '../git/refs'
import type { PrWorktree } from '../../shared/pr'
import { openPrWorktree } from '../git/prWorktree'
import { mainWorktreeRoot } from '../git/worktrees'
import type { PrGateway } from './gateway'
import { remoteNameFor } from './remotes'

export interface CheckoutPrDeps {
  prHead: PrGateway['prHead']
  store: Pick<AppStore, 'setBranchBase' | 'recordBranch' | 'setReviewWorktree'>
  /** Whether the repo config at `cwd` was approved: its filters and hooks may run on the checkout. */
  trusted: (cwd: string) => Promise<boolean>
}

/**
 * Opens PR `number` of the repo holding `repo` in a worktree, GitHub saying what its branches are, fetched from the
 * remote pointing to its base repo. Its base is
 * remembered as the branch's own unless it is the repo's default one: the diff and the PR tab then compare to it.
 * A worktree it creates is marked for review, to be offered for cleanup once the review is over.
 */
export async function checkoutPr(d: CheckoutPrDeps, repo: string, number: number): Promise<PrWorktree> {
  const root = await mainWorktreeRoot(repo)
  const head = await d.prHead(root, number)
  // origin may be the user's own fork: the PR's refs are on the remote of the repo gh read it from.
  const remote = await remoteNameFor(root, head.repo)
  if (remote === null) throw new Error(`Aucun remote de ce dépôt ne pointe vers ${head.repo.owner}/${head.repo.name}`)
  const opened = await openPrWorktree(root, head, { trusted: await d.trusted(root), remote })
  const def = await resolveBaseRef(root).catch(() => null)
  // By ref: `main` of the base repo is not `origin/main` when origin is my fork.
  const stacked = opened.base !== def?.ref
  // Null too: a base remembered for this branch before (an older PR) would be wrong now.
  d.store.setBranchBase(root, opened.branch, stacked ? opened.base : null)
  d.store.recordBranch(opened.worktree.path, opened.branch)
  if (opened.newWorktree) {
    d.store.setReviewWorktree(opened.worktree.path, { root, owner: head.repo.owner, name: head.repo.name, number, title: head.title, branch: opened.branch, fork: head.fork })
  }
  return opened
}
