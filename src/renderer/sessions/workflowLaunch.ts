import { launchText, workflowsFor, type Workflow } from '../../shared/workflows'
import { branchBaseOf } from '../code/branchBaseStore'
import { loadWorkflowContext } from '../shell/settings/workflowContext'
import { useApp } from '../store'
import { ensureTab, newTab, sendWorkflow, showComposerError, useSessions } from './sessionStore'

/**
 * Launches `w` in the worktree `cwd`: renders its prompt there, then sends it to the selected session (`tabId` when the
 * composer of that tab launched it) or to a new one in the workflow's mode. A value missing sends nothing and says why
 * above the composer. A workflow outside the active repo's scope is never launched, whoever asks.
 */
export async function launchWorkflow(w: Workflow, cwd: string, o: { tabId?: string } = {}): Promise<void> {
  const { repo, worktrees } = useApp.getState()
  const worktree = worktrees.find((x) => x.path === cwd)
  if (!repo || !worktree || workflowsFor([w], repo).length === 0) return
  useApp.getState().setView('sessions')
  // The PR target, as « Créer la PR » takes it: a stacked branch's own base first.
  const stacked = worktree.branch ? await branchBaseOf(cwd, worktree.branch) : null
  const rendered = launchText(w.prompt, await loadWorkflowContext(repo, worktree, stacked))
  if (!rendered.ok) {
    showComposerError(cwd, `Workflow « ${w.name} » non lancé : ${rendered.error}`)
    return
  }
  const mode = w.mode === 'session' ? undefined : w.mode
  if (w.target === 'new') {
    await sendWorkflow(newTab(cwd, mode ? { mode } : {}), rendered.text, { name: w.name })
    return
  }
  const { tabs } = useSessions.getState()
  const from = o.tabId && tabs[o.tabId]?.cwd === cwd ? o.tabId : undefined
  if (!from) ensureTab(cwd)
  await sendWorkflow(from ?? useSessions.getState().active[cwd], rendered.text, { name: w.name, mode })
}

/** ⌥⌘1 to ⌥⌘9: the `n`-th workflow (from 1) offered in the active repo. None there: says so, the key would seem broken. */
export async function launchWorkflowAt(n: number, cwd: string): Promise<void> {
  let list: Workflow[]
  try {
    list = await window.canopy.workflows()
  } catch (e) {
    fail(cwd, `Workflows illisibles : ${e instanceof Error ? e.message : String(e)}`)
    return
  }
  const w = workflowsFor(list, useApp.getState().repo)[n - 1]
  if (w) await launchWorkflow(w, cwd)
  else fail(cwd, `Aucun workflow n° ${n} pour ce dépôt : ⌥⌘${n} lance le ${n === 1 ? '1er' : `${n}e`} de la liste des réglages.`)
}

function fail(cwd: string, message: string): void {
  useApp.getState().setView('sessions')
  showComposerError(cwd, message)
}
