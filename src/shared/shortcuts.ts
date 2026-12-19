export type ShortcutId =
  | 'view-sessions' | 'view-code' | 'view-tickets' | 'view-mockups' | 'view-deps' | 'view-review'
  | 'worktree-next' | 'worktree-previous'
  | 'new-worktree' | 'new-session' | 'new-ticket' | 'dictation' | 'capture-screenshot' | 'capture-recording'
  | 'code-focus'
  | WorkflowShortcutId
  | 'help'

/** ⌥⌘1 to ⌥⌘9: the workflows of the active repo, in the user's order. */
export type WorkflowShortcutId = `workflow-${1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9}`

export const WORKFLOW_SHORTCUTS = 9

/** A global shortcut: an app menu entry, so that it fires before Monaco or xterm can take the keys. */
export interface Shortcut {
  id: ShortcutId
  /** Electron accelerator syntax. */
  accelerator: string
  label: string
  /** The app menu it sits in. */
  menu: 'go' | 'file' | 'view' | 'workflows' | 'help'
  /** What must be active for it to do anything; its menu entry is greyed otherwise. */
  needs: 'repo' | 'worktree' | null
}

/** One table for the menu and the help list, so that the two never disagree. */
export const SHORTCUTS: readonly Shortcut[] = [
  { id: 'view-sessions', accelerator: 'CmdOrCtrl+1', label: 'Sessions', menu: 'go', needs: 'repo' },
  { id: 'view-code', accelerator: 'CmdOrCtrl+2', label: 'Code', menu: 'go', needs: 'repo' },
  { id: 'view-tickets', accelerator: 'CmdOrCtrl+3', label: 'Tickets', menu: 'go', needs: 'repo' },
  { id: 'view-mockups', accelerator: 'CmdOrCtrl+4', label: 'Maquettes', menu: 'go', needs: 'repo' },
  { id: 'view-deps', accelerator: 'CmdOrCtrl+5', label: 'Dépendances', menu: 'go', needs: 'repo' },
  { id: 'view-review', accelerator: 'CmdOrCtrl+6', label: 'À relire', menu: 'go', needs: 'repo' },
  { id: 'worktree-next', accelerator: 'Ctrl+Tab', label: 'Worktree suivant', menu: 'go', needs: 'worktree' },
  { id: 'worktree-previous', accelerator: 'Ctrl+Shift+Tab', label: 'Worktree précédent', menu: 'go', needs: 'worktree' },
  { id: 'new-worktree', accelerator: 'CmdOrCtrl+Shift+N', label: 'Nouveau worktree…', menu: 'file', needs: 'repo' },
  { id: 'new-session', accelerator: 'CmdOrCtrl+T', label: 'Nouvelle session', menu: 'file', needs: 'worktree' },
  { id: 'new-ticket', accelerator: 'CmdOrCtrl+Shift+T', label: 'Nouveau ticket…', menu: 'file', needs: 'repo' },
  { id: 'dictation', accelerator: 'CmdOrCtrl+Shift+D', label: 'Dicter un message', menu: 'file', needs: 'worktree' },
  // ⇧⌘4 and ⇧⌘5 belong to macOS: ⌥ keeps the same digits, easy to remember.
  { id: 'capture-screenshot', accelerator: 'CmdOrCtrl+Alt+Shift+4', label: "Capture d'écran…", menu: 'file', needs: 'worktree' },
  { id: 'capture-recording', accelerator: 'CmdOrCtrl+Alt+Shift+5', label: "Enregistrer l'écran…", menu: 'file', needs: 'worktree' },
  { id: 'code-focus', accelerator: 'CmdOrCtrl+B', label: 'Code en plein écran', menu: 'view', needs: 'worktree' },
  // ⌘1 to ⌘5 are the screens: ⌥ keeps the digits for the workflows. Their names change with the repo, the menu stays generic.
  ...Array.from({ length: WORKFLOW_SHORTCUTS }, (_, i): Shortcut => ({
    id: `workflow-${i + 1}` as WorkflowShortcutId, accelerator: `CmdOrCtrl+Alt+${i + 1}`, label: `Lancer le workflow ${i + 1}`, menu: 'workflows', needs: 'worktree'
  })),
  { id: 'help', accelerator: 'CmdOrCtrl+Shift+H', label: 'Raccourcis clavier', menu: 'help', needs: null }
]

const GLYPHS: Record<string, string> = { Ctrl: '⌃', Alt: '⌥', Shift: '⇧', CmdOrCtrl: '⌘', Cmd: '⌘', Tab: '⇥', Enter: '↵' }
// macOS writes modifiers in this order whatever order the accelerator uses.
const ORDER = ['Ctrl', 'Alt', 'Shift', 'CmdOrCtrl', 'Cmd']

/** An accelerator as macOS shows it: `CmdOrCtrl+Shift+N` → `⇧⌘N`. */
export function displayKeys(accelerator: string): string {
  const parts = accelerator.split('+')
  const key = parts.pop() ?? ''
  const mods = parts.sort((a, b) => ORDER.indexOf(a) - ORDER.indexOf(b))
  return [...mods, key].map((p) => GLYPHS[p] ?? p).join('')
}

/** The rank (from 1) of a workflow shortcut, else null. */
export function workflowRank(id: ShortcutId): number | null {
  const m = /^workflow-([1-9])$/.exec(id)
  return m ? Number(m[1]) : null
}

/** What is active in the page, as far as the shortcuts care. */
export interface ShortcutContext { repo: boolean; worktree: boolean }

export function shortcutEnabled(s: Shortcut, ctx: ShortcutContext): boolean {
  return s.needs === null || ctx[s.needs]
}

/**
 * ⌃⇥ and ⌃⇧⇥ in the terminal: xterm would send them to the shell and cancel the event, and then the menu never sees
 * them. The ⌘ shortcuts need nothing: xterm lets ⌘ combinations through.
 */
export function leftToMenu(e: { key: string; ctrlKey: boolean; metaKey: boolean; altKey: boolean }): boolean {
  return e.key === 'Tab' && e.ctrlKey && !e.metaKey && !e.altKey
}
