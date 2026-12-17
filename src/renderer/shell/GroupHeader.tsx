import { useId, useRef, useState } from 'react'
import type { DraggableAttributes, DraggableSyntheticListeners } from '@dnd-kit/core'
import type { WorktreeStatus } from '../../shared/types'
import type { WorktreeGroup } from '../../shared/worktreeGroups'
import { GroupIconMark } from './groupIcons'
import { Popover, type Anchor } from './Popover'
import { STATUS_LABEL } from './useStatuses'

const chevron = (
  <svg aria-hidden="true" width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
    <path d="M9 6l6 6-6 6" />
  </svg>
)

const moreIcon = (
  <svg aria-hidden="true" width="14" height="14" viewBox="0 0 24 24" fill="currentColor" stroke="none">
    <circle cx="5" cy="12" r="1.8" /><circle cx="12" cy="12" r="1.8" /><circle cx="19" cy="12" r="1.8" />
  </svg>
)

const gripIcon = (
  <svg aria-hidden="true" width="10" height="14" viewBox="0 0 10 16" fill="currentColor" stroke="none">
    <circle cx="3" cy="3" r="1.3" /><circle cx="7" cy="3" r="1.3" /><circle cx="3" cy="8" r="1.3" /><circle cx="7" cy="8" r="1.3" />
    <circle cx="3" cy="13" r="1.3" /><circle cx="7" cy="13" r="1.3" />
  </svg>
)

/** What makes a header draggable: the pointer grabs the whole header, the keyboard only its handle. */
export interface HeaderDrag {
  handleRef: (el: HTMLElement | null) => void
  attributes: DraggableAttributes
  listeners: DraggableSyntheticListeners
}

/**
 * Enter keeps a valid name; a refused one leaves the field open with the reason. Leaving the field keeps a valid name
 * and drops a refused one, Escape drops it.
 */
function NameInput(props: { name: string; check: (name: string) => string | null; onDone: (name: string | null) => void }): React.JSX.Element {
  // Unmounting after Enter or Escape may still fire a blur: only the first outcome counts.
  const done = useRef(false)
  const [error, setError] = useState<string | null>(null)
  const errorId = useId()
  const finish = (name: string | null): void => {
    if (done.current) return
    done.current = true
    props.onDone(name)
  }
  return (
    <>
      <input className="wt-group-input" data-testid="group-name-input" aria-label="Nom du groupe" defaultValue={props.name} maxLength={60}
        aria-invalid={error !== null || undefined} aria-describedby={error !== null ? errorId : undefined}
        autoFocus onFocus={(e) => e.currentTarget.select()} onChange={() => setError(null)}
        onBlur={(e) => finish(props.check(e.currentTarget.value) === null ? e.currentTarget.value : null)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault()
            const refused = props.check(e.currentTarget.value)
            if (refused === null) finish(e.currentTarget.value)
            else setError(refused)
          }
          if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); finish(null) }
        }} />
      {error !== null && <span className="wt-group-error" id={errorId} role="alert" data-testid="group-name-error">{error}</span>}
    </>
  )
}

/** The header of a group in the full list: toggle, icon, name, count, aggregated status and its « … » menu. */
export function GroupHeader(props: {
  group: WorktreeGroup
  count: number
  status: WorktreeStatus
  /** The active worktree hides in this collapsed group. */
  active: boolean
  editing: boolean
  /** Changes are possible only once the groups are loaded. */
  ready: boolean
  onToggle: () => void
  onEdit: () => void
  onRename: (name: string | null) => void
  /** Why a name would be refused, `null` when it would be kept. */
  nameError: (name: string) => string | null
  onMenu: (at: Anchor) => void
  /** Absent when the group cannot be dragged. */
  drag?: HeaderDrag
}): React.JSX.Element {
  const { group, drag } = props
  return (
    <div className="wt-group-head" data-testid="group-header" aria-current={props.active ? 'true' : undefined} {...drag?.listeners}
      onContextMenu={(e) => { e.preventDefault(); if (props.ready) props.onMenu({ x: e.clientX, y: e.clientY }) }}>
      {drag && (
        <button ref={drag.handleRef} className="wt-group-handle" data-testid="group-handle" {...drag.attributes} aria-label={`Déplacer le groupe ${group.name}`} title="Glisser pour déplacer">
          {gripIcon}
        </button>
      )}
      <button className="wt-group-toggle" aria-expanded={!group.collapsed} aria-label={`${group.collapsed ? 'Déplier' : 'Replier'} ${group.name}`} onClick={props.onToggle}>
        <span className="wt-group-chevron" aria-hidden="true">{chevron}</span>
        <GroupIconMark icon={group.icon} color={group.color} />
      </button>
      {props.editing ? (
        <NameInput name={group.name} check={props.nameError} onDone={props.onRename} />
      ) : (
        <span className="wt-group-name" data-testid="group-name" title={group.name} onDoubleClick={() => { if (props.ready) props.onEdit() }}>{group.name}</span>
      )}
      <span className="wt-group-count" aria-label={`${props.count} worktree${props.count > 1 ? 's' : ''}`}>
        <span aria-hidden="true">· </span><span data-testid="group-count">{props.count}</span>
      </span>
      <span className="dot" data-status={props.status} data-testid="group-status" title={STATUS_LABEL[props.status]} />
      <button className="wt-group-more" aria-label={`Actions du groupe ${group.name}`} aria-haspopup="menu" disabled={!props.ready}
        onMouseDown={(e) => e.stopPropagation()}
        onClick={(e) => {
          const box = e.currentTarget.getBoundingClientRect()
          props.onMenu({ x: box.left, y: box.bottom + 4 })
        }}>
        {moreIcon}
      </button>
    </div>
  )
}

/** What follows the pointer while a header is dragged. */
export function GroupHeaderGhost(props: { group: WorktreeGroup; count: number }): React.JSX.Element {
  return (
    <div className="wt-group-head wt-drag-ghost">
      <span className="wt-group-handle" aria-hidden="true">{gripIcon}</span>
      <GroupIconMark icon={props.group.icon} color={props.group.color} />
      <span className="wt-group-name">{props.group.name}</span>
      <span className="wt-group-count">· {props.count}</span>
    </div>
  )
}

/** A collapsed group in the rail: its icon and status in one button that opens it. */
export function GroupRailButton(props: { group: WorktreeGroup; count: number; status: WorktreeStatus; active: boolean; onExpand: () => void }): React.JSX.Element {
  const { group } = props
  return (
    <button className="wt-group-rail" aria-current={props.active} aria-label={`Déplier ${group.name}`} title={`${group.name} · ${props.count} · ${STATUS_LABEL[props.status]}`}
      data-testid="group-rail" onClick={props.onExpand}>
      <GroupIconMark icon={group.icon} color={group.color} />
      <span className="dot" data-status={props.status} data-testid="group-status" aria-hidden="true" />
    </button>
  )
}

/** « … » of a group header, also its right-click menu. */
export function GroupMenu(props: { at: Anchor; group: WorktreeGroup; onRename: () => void; onLook: () => void; onDelete: () => void; onClose: () => void }): React.JSX.Element {
  const pick = (fn: () => void) => (): void => { props.onClose(); fn() }
  return (
    <Popover at={props.at} onClose={props.onClose} className="menu-pop" role="menu" label={`Groupe ${props.group.name}`} testId="group-menu">
      <button role="menuitem" onClick={pick(props.onRename)}>Renommer</button>
      <button role="menuitem" onClick={pick(props.onLook)}>Icône et couleur…</button>
      <hr />
      <button role="menuitem" className="danger" onClick={pick(props.onDelete)}>Supprimer le groupe</button>
    </Popover>
  )
}
