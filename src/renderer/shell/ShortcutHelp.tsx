import { useRef } from 'react'
import { displayKeys, SHORTCUTS, type ShortcutId } from '../../shared/shortcuts'
import { useApp } from '../store'
import { useModal } from './useModal'

const workflows = SHORTCUTS.filter((s) => s.menu === 'workflows')
const workflowKeys = workflows.map((s) => displayKeys(s.accelerator))

interface Row { keys: string; label: string }

/** The help's sections; every shortcut of the menu belongs to one. */
export const HELP_GROUPS: { title: string; ids: ShortcutId[]; /** One row shown for all of `ids`. */ summary?: Row; extra?: Row[] }[] = [
  { title: 'Écrans', ids: ['view-sessions', 'view-code', 'view-tickets', 'view-mockups', 'view-deps', 'view-review', 'code-focus'] },
  { title: 'Worktrees et sessions', ids: ['worktree-next', 'worktree-previous', 'new-worktree', 'new-session'], extra: [{ keys: '⌘W', label: "Fermer l'onglet" }] },
  { title: 'Tickets', ids: ['new-ticket'], extra: [{ keys: '⌘F', label: 'Rechercher un ticket (Tickets)' }] },
  {
    title: 'Saisie et recherche',
    ids: ['dictation', 'capture-screenshot', 'capture-recording'],
    extra: [
      { keys: '⌘↵', label: 'Envoyer' },
      { keys: '⌘K', label: 'Rechercher' },
      { keys: '⌘F', label: 'Rechercher dans la conversation (Sessions)' },
      { keys: '⌘P', label: 'Ouvrir un fichier (Code)' },
      { keys: '⇧⌘F', label: 'Rechercher dans les fichiers (Code)' },
      { keys: '⌃`', label: 'Terminal' }
    ]
  },
  // One line for the nine: what each launches depends on the workflows of the repo.
  {
    title: 'Workflows',
    ids: workflows.map((s) => s.id),
    summary: { keys: `${workflowKeys[0]} … ${workflowKeys.at(-1)}`, label: 'Lancer le workflow 1 à 9 de la liste du dépôt' }
  },
  { title: 'Aide', ids: ['help'] }
]

const rowsOf = (ids: ShortcutId[]): Row[] =>
  ids.flatMap((id) => SHORTCUTS.filter((s) => s.id === id).map((s) => ({ keys: displayKeys(s.accelerator), label: s.label })))

/** ⇧⌘H: every shortcut, read from the same table as the menu. */
export function ShortcutHelp(): React.JSX.Element {
  const setDialog = useApp((s) => s.setDialog)
  const close = (): void => setDialog(null)
  const dialog = useRef<HTMLDivElement>(null)
  useModal(dialog, close)
  return (
    <div className="overlay" onMouseDown={(e) => { if (e.target === e.currentTarget) close() }}>
      <div ref={dialog} className="dialog shortcut-help" role="dialog" aria-modal="true" aria-label="Raccourcis clavier" tabIndex={-1}>
        <h2>Raccourcis clavier</h2>
        {HELP_GROUPS.map((g) => (
          <table key={g.title}>
            <caption>{g.title}</caption>
            <tbody>
              {[...(g.summary ? [g.summary] : rowsOf(g.ids)), ...(g.extra ?? [])].map((r) => (
                <tr key={r.keys}><td className="keys mono">{r.keys}</td><td>{r.label}</td></tr>
              ))}
            </tbody>
          </table>
        ))}
        <div className="actions">
          <button type="button" className="primary" onClick={close}>Fermer</button>
        </div>
      </div>
    </div>
  )
}
