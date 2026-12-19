import type { Worktree } from '../../../shared/types'
import type { WorkflowContext } from '../../../shared/workflows'
import { linkedTicket } from '../../pr/mergeModel'
import { useLinear } from '../../tickets/linearStore'
import { contextFor } from './workflowModel'

const orNull = <T>(p: Promise<T>): Promise<T | null> => p.catch(() => null)

/**
 * What a workflow knows of a worktree: its branch, its base (the PR target, as « Créer la PR » takes it: the branch's own
 * base `stackedBase` if it has one, else the repo's default), the ticket launched on the branch and its PR. A read that
 * fails leaves the value unknown: the render then says which.
 */
export async function loadWorkflowContext(repo: string, worktree: Pick<Worktree, 'path' | 'branch'>, stackedBase: string | null): Promise<WorkflowContext> {
  const { branch, path } = worktree
  const [base, links, tickets, pr] = await Promise.all([
    stackedBase ?? orNull(window.canopy.defaultBase(path)).then((b) => b?.name ?? null),
    branch ? orNull(window.canopy.linearLinks(repo)) : null,
    branch ? orNull(window.canopy.listTickets(repo)) : null,
    branch ? orNull(window.canopy.prFind(path)) : null
  ])
  const linked = branch ? linkedTicket(branch, links ?? {}, tickets ?? []) : null
  let ticket: WorkflowContext['ticket'] = null
  if (linked?.source === 'local') ticket = { key: linked.id, title: linked.title ?? linked.id }
  // The issues already listed, not a call to Linear: a full read fetches every sub-issue and comment for one title.
  else if (linked) ticket = { key: linked.id, title: useLinear.getState().list.issues.find((i) => i.id === linked.id)?.title ?? linked.id }
  return contextFor({ branch, base, ticket, pr })
}
