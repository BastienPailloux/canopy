import type { WorktreeGroups } from '../../shared/worktreeGroups'
import { GROUP_ICON_SVG } from './groupIcons'
import { Popover, type Anchor } from './Popover'
import { canCreateGroup, GROUP_LIMIT, groupOf } from './worktreeGroups'

// A row moved to another group is rendered anew: the focus goes back to it by its path.
const rowOf = (path: string) => (): HTMLElement | null => document.querySelector<HTMLElement>(`[data-testid="worktree"][data-path="${CSS.escape(path)}"]`)

/** « Déplacer vers… » of a worktree row: each group, no group, or a new group. */
export function MoveMenu(props: { at: Anchor; path: string; groups: WorktreeGroups; onMove: (groupId: string | null) => void; onNewGroup: () => void; onClose: () => void }): React.JSX.Element {
  const current = groupOf(props.groups, props.path)
  const pick = (fn: () => void) => (): void => { props.onClose(); fn() }
  return (
    <Popover at={props.at} onClose={props.onClose} className="menu-pop" role="menu" label="Déplacer vers…" testId="move-menu" opener={rowOf(props.path)}>
      <span className="menu-pop-title" aria-hidden="true">Déplacer vers…</span>
      {props.groups.groups.map((g) => (
        <button key={g.id} role="menuitemradio" aria-checked={g.id === current} onClick={pick(() => props.onMove(g.id))}>
          <span className="menu-pop-icon" style={{ color: `var(--group-${g.color})` }} aria-hidden="true">{GROUP_ICON_SVG[g.icon]}</span>
          <span className="menu-pop-label">{g.name}</span>
        </button>
      ))}
      <button role="menuitemradio" aria-checked={current === null} onClick={pick(() => props.onMove(null))}>
        <span className="menu-pop-icon" aria-hidden="true" />
        <span className="menu-pop-label">Aucun groupe</span>
      </button>
      <hr />
      <button role="menuitem" onClick={pick(props.onNewGroup)} disabled={!canCreateGroup(props.groups)} title={canCreateGroup(props.groups) ? undefined : GROUP_LIMIT}>
        <span className="menu-pop-icon" aria-hidden="true" />
        <span className="menu-pop-label">Nouveau groupe…</span>
      </button>
    </Popover>
  )
}
