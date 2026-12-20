import { SHORTCUTS, shortcutEnabled, workflowRank, type ShortcutId } from '../../shared/shortcuts'
import { captureJustDone, newTab, requestComposerFocus, startCaptureIn } from '../sessions/sessionStore'
import { launchWorkflowAt } from '../sessions/workflowLaunch'
import type { Workspace, Worktree } from '../../shared/types'
import { useApp, type AppDialog, type View } from '../store'
import { useLayout } from './layoutStore'
import { groupEntries } from './workspaceList'
import { useGroups } from './groupStore'
import { layoutGroups } from './worktreeGroups'
import type { WorktreeGroups } from '../../shared/worktreeGroups'

/** Keeps the main process told of what is active, so that it greys the menu entries that would do nothing. */
export function connectShortcutContext(): () => void {
  let sent = ''
  const report = (): void => {
    const { repo, worktree } = useApp.getState()
    const ctx = { repo: repo !== null, worktree: worktree !== null }
    const key = `${ctx.repo}:${ctx.worktree}`
    if (key === sent) return
    sent = key
    void window.canopy.reportShortcutContext(ctx).catch(() => { sent = '' })
  }
  report()
  return useApp.subscribe(report)
}

/** The worktree `step` away from `current` in `paths`, in a loop; the first one when `current` is not listed. */
export function nextWorktree(paths: string[], current: string | null, step: 1 | -1): string | null {
  if (paths.length === 0) return null
  const at = current === null ? -1 : paths.indexOf(current)
  if (at === -1) return paths[0]
  return paths[(at + step + paths.length) % paths.length]
}

/**
 * The worktrees ⌃⇥ walks: those of `repo` in the sidebar's order (ungrouped ones, then each group), without the space
 * entry nor those a collapsed group hides, but `active` stays where its group stands so the walk can start from it.
 * The live list says what exists; what it has that the last scan has not seen yet comes last.
 */
export function worktreeCycle(workspace: Workspace | null, repo: string, live: Worktree[], groups: WorktreeGroups, active: string | null): string[] {
  const exists = new Set(live.map((w) => w.path))
  const hidden = new Set(groups.groups.filter((g) => g.collapsed).flatMap((g) => g.paths).filter((p) => p !== active))
  const layout = workspace ? layoutGroups(groupEntries(workspace), groups) : { ungrouped: [], groups: [] }
  const shown = [...layout.ungrouped, ...layout.groups].flatMap((s) => s.entries)
    .filter((e) => e.repo === repo && e.group !== 'space' && exists.has(e.worktree.path))
    .map((e) => e.worktree.path)
  return [...new Set([...shown, ...live.map((w) => w.path)])].filter((p) => !hidden.has(p))
}

export interface ShortcutDeps {
  /** A dialog is in front: nothing may change behind it. */
  modalOpen: () => boolean
  newTab: (cwd: string) => string
  /** The `n`-th workflow of the active repo, launched in `cwd`. */
  launchWorkflowAt: (n: number, cwd: string) => void
}

const VIEWS: Partial<Record<ShortcutId, View>> = { 'view-sessions': 'sessions', 'view-code': 'code', 'view-tickets': 'tickets', 'view-mockups': 'mockups', 'view-deps': 'deps', 'view-review': 'review' }

/** The screens with the worktree sidebar, hidden by Code in full screen; elsewhere the app shows the dialogs the sidebar would. */
export const showsSidebar = (view: View, focus: boolean): boolean => view === 'sessions' || view === 'review' || (view === 'code' && !focus)

/** ⌘B: Code in full screen and back. From another screen it shows Code in full screen. */
function toggleCodeFocus(): void {
  const app = useApp.getState()
  const layout = useLayout.getState()
  if (app.view !== 'code') {
    app.setView('code')
    layout.update({ focus: true })
  } else if (layout.focus) {
    // Everything comes back, the file list too: a folded list would look like full screen had not ended.
    layout.update({ focus: false, treeRail: false })
  } else {
    layout.update({ focus: true })
  }
}
const DIALOGS: Partial<Record<ShortcutId, AppDialog>> = { 'new-worktree': 'new-worktree', 'new-ticket': 'new-ticket', help: 'shortcuts' }

/** Carries out a shortcut from the app menu on what the page shows. */
export function runShortcut(id: ShortcutId, deps: ShortcutDeps): void {
  const app = useApp.getState()
  // The one exception to the modal rule: the help shortcut closes the help it opened.
  if (id === 'help' && app.dialog === 'shortcuts') { app.setDialog(null); return }
  if (deps.modalOpen()) return
  const shortcut = SHORTCUTS.find((s) => s.id === id)
  // The menu greys these, but an accelerator can still arrive before the page has said what is active.
  if (!shortcut || !shortcutEnabled(shortcut, { repo: app.repo !== null, worktree: app.worktree !== null })) return
  const view = VIEWS[id]
  if (view) { app.setView(view); return }
  const dialog = DIALOGS[id]
  if (dialog) { app.setDialog(dialog); return }
  const worktree = app.worktree
  if (worktree === null) return
  const rank = workflowRank(id)
  if (rank !== null) {
    deps.launchWorkflowAt(rank, worktree)
  } else if (id === 'code-focus') {
    toggleCodeFocus()
  } else if (id === 'worktree-next' || id === 'worktree-previous') {
    const next = nextWorktree(app.repo === null ? [] : worktreeCycle(app.workspace, app.repo, app.worktrees, useGroups.getState().groups, worktree), worktree, id === 'worktree-next' ? 1 : -1)
    if (next) app.setWorktree(next)
  } else if (id === 'new-session') {
    deps.newTab(worktree)
    app.setView('sessions')
  } else if (id === 'dictation') {
    app.setView('sessions')
    // The composer starts dictation once it holds the focus: before that, macOS would dictate into nothing.
    requestComposerFocus(worktree, true)
  } else if (id === 'capture-screenshot' || id === 'capture-recording') {
    if (captureJustDone()) return
    app.setView('sessions')
    startCaptureIn(worktree, id === 'capture-screenshot' ? 'screenshot' : 'recording')
  }
}

const isShortcutId = (v: unknown): v is ShortcutId => SHORTCUTS.some((s) => s.id === v)

/** Listens to the shortcuts of the app menu. */
export function connectShortcuts(): () => void {
  const deps: ShortcutDeps = {
    modalOpen: () => document.querySelector('[aria-modal="true"]') !== null,
    newTab,
    launchWorkflowAt: (n, cwd) => { void launchWorkflowAt(n, cwd) }
  }
  return window.canopy.on('menu:shortcut', (id) => { if (isShortcutId(id)) runShortcut(id, deps) })
}
