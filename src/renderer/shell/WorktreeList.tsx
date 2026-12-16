import { Fragment, memo, useCallback, useMemo, useState, type CSSProperties } from 'react'
import {
  closestCenter, DndContext, DragOverlay, KeyboardSensor, PointerSensor, pointerWithin, useDroppable, useSensor, useSensors,
  type Active, type Announcements, type CollisionDetection, type DragEndEvent, type DragOverEvent, type DragStartEvent, type Over, type ScreenReaderInstructions
} from '@dnd-kit/core'
import { SortableContext, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy, type SortingStrategy } from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import type { OrphanedWorktree } from '../../shared/api'
import { MAX_WORKSPACE_REPOS, type Workspace, type WorkspaceEntry, type WorktreeStatus } from '../../shared/types'
import { basename, useApp, worktreeLabel } from '../store'
import { ticketKey } from '../../shared/tickets'
import { useLinear } from '../tickets/linearStore'
import { useTickets } from '../tickets/ticketStore'
import { NewWorktreeDialog } from './NewWorktreeDialog'
import { railInitials } from './panelWidths'
import { RemoveWorktreeDialog } from './RemoveWorktreeDialog'
import { STATUS_LABEL, useStatuses } from './useStatuses'
import { SwitchBranchDialog } from './SwitchBranchDialog'
import { forget, useWorktrees, type StatsEntry } from './useWorktrees'
import { entryLabel, groupEntries, isSingleRepo } from './workspaceList'
import { GroupHeader, GroupHeaderGhost, GroupMenu, GroupRailButton } from './GroupHeader'
import { dropTarget, groupBodyId, groupId, rowId, UNGROUPED_ID, type DropGeometry } from './groupDnd'
import { GroupLookPicker } from './GroupLookPicker'
import { MoveMenu } from './MoveMenu'
import type { Anchor } from './Popover'
import { updateGroups, useGroups } from './groupStore'
import { canCreateGroup, createGroup, deleteGroup, GROUP_LIMIT, groupStatus, isGroupable, layoutGroups, moveGroup, moveTo, nameError, renameGroup, setCollapsed, setLook, toggleGroup, type GroupSection } from './worktreeGroups'

const plusIcon = (
  <svg aria-hidden="true" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
    <path d="M12 5v14M5 12h14" />
  </svg>
)

const folderPlusIcon = (
  <svg aria-hidden="true" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <path d="M3 6.5A1.5 1.5 0 0 1 4.5 5H9l2 2.5h8.5A1.5 1.5 0 0 1 21 9v9.5a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 18.5z" />
    <path d="M12 11v6M9 14h6" />
  </svg>
)

const trashIcon = (
  <svg aria-hidden="true" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <path d="M3 6h18M8 6V4h8v2M6 6l1 14h10l1-14" />
  </svg>
)

const branchIcon = (
  <svg aria-hidden="true" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <circle cx="6" cy="5" r="2.5" /><circle cx="6" cy="19" r="2.5" /><circle cx="18" cy="7" r="2.5" />
    <path d="M6 7.5v9M18 9.5c0 4-12 2-12 7" />
  </svg>
)

/** A worktree in the rail: its initials and status dot, named on hover. */
function RailRow(props: { label: string; status: WorktreeStatus; statusText: string; active: boolean; onPick: () => void; testId: string; path: string; onMenu?: (at: Anchor) => void }): React.JSX.Element {
  return (
    <div className="wt-row" onContextMenu={menuHandler(props.onMenu)}>
      <button className="wt wt-rail" aria-current={props.active} aria-label={props.label} title={`${props.label} · ${props.statusText}`}
        onClick={props.onPick} data-testid={props.testId} data-path={props.path}>
        <span className="dot" data-status={props.status} aria-hidden="true" />
        {railInitials(props.label)}
      </button>
    </div>
  )
}

/** Right-click opens the row's menu, when it has one. */
const menuHandler = (onMenu?: (at: Anchor) => void) => onMenu && ((e: React.MouseEvent): void => {
  e.preventDefault()
  onMenu({ x: e.clientX, y: e.clientY })
})

/** Memoized with stable callbacks that take the entry: a drag or a status poll re-renders only the rows that changed. */
const Row = memo(function Row(props: {
  e: WorkspaceEntry; ticketId?: string; ticketSource?: 'local' | 'linear'; label: string; idleMain: string; entry?: StatsEntry; ports?: Record<string, number>
  status: WorktreeStatus; active: boolean; rail: boolean; draggable: boolean
  onPick: (e: WorkspaceEntry) => void; onSwitch: (e: WorkspaceEntry) => void; onRemove: (e: WorkspaceEntry) => void; onMenu?: (path: string, at: Anchor) => void
}): React.JSX.Element {
  const { e, entry } = props
  const w = e.worktree
  const onPick = (): void => props.onPick(e)
  const onMenu = props.onMenu && ((at: Anchor): void => props.onMenu!(w.path, at))
  const sortable = useSortable({ id: rowId(w.path), disabled: !props.draggable, attributes: { roleDescription: 'worktree déplaçable' } })
  const stats = entry?.stats
  const statusText = w.isMain && props.status === 'idle' ? props.idleMain : STATUS_LABEL[props.status]
  if (props.rail) {
    return <RailRow label={props.label} status={props.status} statusText={statusText} active={props.active} onPick={onPick} testId="worktree" path={w.path} onMenu={onMenu} />
  }
  const drag = props.draggable ? { ...sortable.attributes, ...sortable.listeners } : {}
  return (
    <div className="wt-row" ref={sortable.setNodeRef} data-dragging={sortable.isDragging || undefined} onContextMenu={menuHandler(onMenu)}
      style={{ transform: CSS.Translate.toString(sortable.transform), transition: sortable.transition }}>
      <button className="wt" ref={sortable.setActivatorNodeRef} {...drag} aria-current={props.active} onClick={onPick} data-testid="worktree" data-path={w.path}>
        <span className="dot" data-status={props.status} aria-hidden="true" />
        <span className="col">
          <span className="name" title={props.label}>{props.label}</span>
          <span className="status" data-status={props.status} data-testid="worktree-status">{statusText}</span>
          <span className="numbers">
            {stats && stats.added > 0 && <span className="add">+{stats.added}</span>}
            {stats && stats.deleted > 0 && <span className="del">−{stats.deleted}</span>}
            {stats && (
              <span className="ahead">{stats.ahead === 0 ? 'à jour' : `${stats.ahead} commit${stats.ahead > 1 ? 's' : ''}`}</span>
            )}
            {Object.entries(props.ports ?? {}).map(([service, port]) => (
              <span key={service} className="port mono" title={`${service} : localhost:${port}`} data-testid="worktree-port">:{port}</span>
            ))}
            {stats?.setAside && (
              <span className="warn" title="Modifications mises de côté lors d'un changement de branche et pas réappliquées. Elles sont dans git stash." data-testid="worktree-set-aside">mis de côté</span>
            )}
            {entry?.error !== undefined && (
              <span className="warn" title={entry.error} data-testid="worktree-error">
                {stats ? 'données périmées' : 'état illisible'}
              </span>
            )}
          </span>
        </span>
      </button>
      <button className="wt-switch" data-alone={w.isMain} aria-label={`Changer la branche de ${props.label}`} title="Changer de branche" onClick={() => props.onSwitch(e)}>
        {branchIcon}
      </button>
      {props.ticketId !== undefined && (
        <button className="wt-ticket mono" aria-label={`Ouvrir le ticket ${props.ticketId}`} title={`Ouvrir le ticket ${props.ticketId}`} data-testid="worktree-ticket"
          onClick={(ev) => {
            ev.stopPropagation()
            useApp.getState().setView('tickets')
            useApp.getState().setOpenTicket(ticketKey(props.ticketSource ?? 'local', props.ticketId!))
          }}>{props.ticketId}</button>
      )}
      {!w.isMain && (
        <button className="wt-remove" aria-label={`Supprimer ${props.label}`} onClick={() => props.onRemove(e)}>
          {trashIcon}
        </button>
      )}
    </div>
  )
})

const count = (n: number, one: string, many: string): string => `${n} ${n > 1 ? many : one}`

function liveText(w: OrphanedWorktree): string {
  return [
    ...(w.sessions > 0 ? [count(w.sessions, 'session', 'sessions')] : []),
    ...(w.terminals > 0 ? [count(w.terminals, 'terminal', 'terminaux')] : [])
  ].join(', ')
}

/** Deleted from outside while something runs there: reachable until that ends, closed from its tabs. */
function Orphans(props: { active: string | null; single: boolean; rail: boolean }): React.JSX.Element | null {
  const orphans = useApp((s) => s.orphans)
  const selectOrphan = useApp((s) => s.selectOrphan)
  if (orphans.length === 0) return null
  const label = (w: OrphanedWorktree): string => (props.single ? worktreeLabel(w) : `${basename(w.repo)} · ${worktreeLabel(w)}`)
  return (
    <>
      <p className="list-error" role="alert" data-testid="orphan-notice">
        {orphans.map((w) => `« ${label(w)} » a disparu du disque : ${liveText(w)} encore actif${w.sessions + w.terminals > 1 ? 's' : ''}.`).join(' ')}
      </p>
      {orphans.map((w) => props.rail ? (
        <RailRow key={w.path} label={label(w)} status="waiting" statusText={`Dossier disparu · ${liveText(w)}`} active={w.path === props.active}
          onPick={() => selectOrphan(w)} testId="worktree-orphan" path={w.path} />
      ) : (
        <div key={w.path} className="wt-row">
          <button className="wt" aria-current={w.path === props.active} onClick={() => selectOrphan(w)} data-testid="worktree-orphan" data-path={w.path}>
            <span className="dot" data-status="waiting" aria-hidden="true" />
            <span className="col">
              <span className="name" title={w.path}>{label(w)}</span>
              <span className="status">Dossier disparu · {liveText(w)}</span>
            </span>
          </button>
        </div>
      ))}
    </>
  )
}

/** The ungrouped list keeps its automatic order: its rows never make room for a drop. */
const keepOrder: SortingStrategy = () => null

const pickOrder = (id: string): number => (id.startsWith('row:') ? 0 : id.startsWith('group-body:') ? 1 : id.startsWith('group:') ? 2 : 3)

/** A group only lands on another group; a row on what is under the pointer, the row first, then its group, then the ungrouped list. */
const collide: CollisionDetection = (args) => {
  const draggingGroup = String(args.active.id).startsWith('group:')
  const droppableContainers = draggingGroup ? args.droppableContainers.filter((c) => String(c.id).startsWith('group:')) : args.droppableContainers
  const scoped = { ...args, droppableContainers }
  // The keyboard moves without a pointer.
  if (!args.pointerCoordinates) return closestCenter(scoped)
  return pointerWithin(scoped).sort((a, b) => pickOrder(String(a.id)) - pickOrder(String(b.id)))
}

/** The dragged item's centre against the hovered one, for a row that lands before or after it. */
const geometry = (a: Active, over: Over): DropGeometry | undefined => {
  const r = a.rect.current.translated
  return r ? { draggedY: r.top + r.height / 2, overTop: over.rect.top, overHeight: over.rect.height } : undefined
}

/** Space picks up, so that Enter still selects a row. */
const KEYBOARD_CODES = { start: ['Space'], cancel: ['Escape'], end: ['Space', 'Enter'] }

const SCREEN_READER: ScreenReaderInstructions = {
  draggable: 'Espace pour saisir. Pendant le déplacement, les flèches choisissent la place, Espace dépose, Échap annule.'
}

/** Everything outside groups, one drop target. It must render inside the `DndContext` for its droppable to register. */
function UngroupedList(props: { items: string[]; droppable: boolean; dropOver: boolean; testId?: string; children: React.ReactNode }): React.JSX.Element {
  const drop = useDroppable({ id: UNGROUPED_ID, disabled: !props.droppable })
  return (
    <SortableContext items={props.items} strategy={keepOrder}>
      <div ref={drop.setNodeRef} className="wt-rows" data-testid={props.testId} data-drop-over={props.dropOver || undefined}>
        {props.children}
      </div>
    </SortableContext>
  )
}

/** A group of the full list or the rail: sortable by its header, a drop target by its body. Callbacks take the group id, to stay stable. */
const GroupBlock = memo(function GroupBlock(props: {
  section: GroupSection
  rail: boolean
  draggable: boolean
  dropOver: boolean
  status: WorktreeStatus
  active: boolean
  editing: boolean
  ready: boolean
  row: (e: WorkspaceEntry) => React.JSX.Element
  onExpand: (id: string) => void
  onToggle: (id: string) => void
  onEdit: (id: string) => void
  onRename: (id: string, name: string | null) => void
  nameError: (id: string, name: string) => string | null
  onMenu: (id: string, at: Anchor) => void
}): React.JSX.Element {
  const { group, entries: members } = props.section
  const fixed = !props.draggable || props.editing
  const sortable = useSortable({ id: groupId(group.id), disabled: fixed, attributes: { roleDescription: 'groupe déplaçable' } })
  const body = useDroppable({ id: groupBodyId(group.id), disabled: !props.draggable || group.collapsed })
  const paths = useMemo(() => members.filter(isGroupable).map((e) => rowId(e.worktree.path)), [members])
  return (
    <section ref={sortable.setNodeRef} className="wt-group" data-testid="group" data-group-id={group.id} data-collapsed={String(group.collapsed)}
      data-drop-over={props.dropOver || undefined} data-dragging={sortable.isDragging || undefined}
      style={{ '--group-color': `var(--group-${group.color})`, transform: CSS.Translate.toString(sortable.transform), transition: sortable.transition } as CSSProperties}>
      {props.rail ? (
        group.collapsed
          ? <GroupRailButton group={group} count={members.length} status={props.status} active={props.active} onExpand={() => props.onExpand(group.id)} />
          : <div className="wt-group-sep" aria-hidden="true" />
      ) : (
        <GroupHeader group={group} count={members.length} status={props.status} active={props.active} editing={props.editing} ready={props.ready}
          onToggle={() => props.onToggle(group.id)} onEdit={() => props.onEdit(group.id)} onRename={(name) => props.onRename(group.id, name)}
          nameError={(name) => props.nameError(group.id, name)} onMenu={(at) => props.onMenu(group.id, at)}
          drag={fixed ? undefined : { handleRef: sortable.setActivatorNodeRef, attributes: sortable.attributes, listeners: sortable.listeners }} />
      )}
      {!group.collapsed && (
        <SortableContext items={paths} strategy={verticalListSortingStrategy}>
          <div ref={body.setNodeRef} className="wt-rows wt-group-rows">
            {members.map(props.row)}
            {members.length === 0 && !props.rail && DROP_HINT}
          </div>
        </SortableContext>
      )}
    </section>
  )
})

/** The open popover of the list: one at a time. */
type OpenMenu = { kind: 'group' | 'look'; id: string; at: Anchor } | { kind: 'move'; path: string; at: Anchor }

const DROP_HINT = <p className="wt-drop-hint" data-testid="drop-hint">Glisse un worktree ici</p>

export function WorktreeList({ repo, workspace, rail }: { repo: string; workspace: Workspace; rail: boolean }): React.JSX.Element {
  const active = useApp((s) => s.worktree)
  const openError = useApp((s) => s.openError)
  const setWorktree = useApp((s) => s.setWorktree)
  const selectEntry = useApp((s) => s.selectEntry)
  const { entries, ports, listError, sync } = useWorktrees(repo, workspace.root)
  const statuses = useStatuses()
  const creating = useApp((s) => s.dialog === 'new-worktree')
  const setDialog = useApp((s) => s.setDialog)
  const [removing, setRemoving] = useState<WorkspaceEntry | null>(null)
  const [switching, setSwitching] = useState<WorkspaceEntry | null>(null)
  const groups = useGroups((s) => s.groups)
  const groupError = useGroups((s) => s.error)
  const ready = useGroups((s) => s.status === 'ready')
  const [menu, setMenu] = useState<OpenMenu | null>(null)
  const [editing, setEditing] = useState<string | null>(null)
  const [dragged, setDragged] = useState<string | null>(null)
  const [dropZone, setDropZone] = useState<string | null>(null)
  const ticketEntries = useTickets((s) => s.entries)
  const linearLinks = useLinear((s) => s.links)
  const ticketByBranch = useMemo(() => {
    const m = new Map<string, { id: string; source: 'local' | 'linear' }>()
    for (const [id, link] of Object.entries(linearLinks)) m.set(link.branch, { id, source: 'linear' })
    for (const t of ticketEntries) if (t.kind === 'ticket' && t.ticket.branch) m.set(t.ticket.branch, { id: t.ticket.id, source: 'local' })
    return m
  }, [ticketEntries, linearLinks])
  const layout = useMemo(() => layoutGroups(groupEntries(workspace), groups), [workspace, groups])
  const single = isSingleRepo(workspace)
  const hasGroups = groups.groups.length > 0
  const canDrag = ready && !rail && hasGroups
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 5 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates, keyboardCodes: KEYBOARD_CODES })
  )

  /** Creates a group, around `path` if given, and opens its name. */
  const newGroup = (path?: string): void => {
    const id = crypto.randomUUID()
    updateGroups((g) => (path === undefined ? createGroup(g, id) : moveTo(createGroup(g, id), path, id)))
    // The rail shows no names: an editing id set there would open the field later, out of the blue.
    if (!rail && useGroups.getState().groups.groups.some((x) => x.id === id)) setEditing(id)
  }
  // Stable callbacks for the memoized rows and groups.
  const openGroupMenu = useCallback((id: string, at: Anchor): void =>
    setMenu((m) => (m?.kind === 'group' && m.id === id ? null : { kind: 'group', id, at })), [])
  const openMoveMenu = useCallback((path: string, at: Anchor): void => setMenu({ kind: 'move', path, at }), [])
  const expandGroup = useCallback((id: string): void => updateGroups((g) => setCollapsed(g, id, false)), [])
  const toggle = useCallback((id: string): void => updateGroups((g) => toggleGroup(g, id)), [])
  const rename = useCallback((id: string, name: string | null): void => {
    setEditing(null)
    if (name !== null) updateGroups((g) => renameGroup(g, id, name))
  }, [])
  const checkName = useCallback((id: string, name: string): string | null => nameError(useGroups.getState().groups, id, name), [])

  const row = useCallback((e: WorkspaceEntry): React.JSX.Element => {
    const { path } = e.worktree
    const ticket = e.repo === repo && e.worktree.branch ? ticketByBranch.get(e.worktree.branch) : undefined
    return (
      <Row key={path} e={e} ticketId={ticket?.id} ticketSource={ticket?.source} label={entryLabel(e, single)} idleMain={single ? 'Principal' : worktreeLabel(e.worktree)}
        entry={entries[path]} ports={ports[path]} status={statuses[path] ?? 'idle'} active={path === active} rail={rail} draggable={canDrag && isGroupable(e)}
        onPick={selectEntry} onSwitch={setSwitching} onRemove={setRemoving} onMenu={ready && isGroupable(e) ? openMoveMenu : undefined} />
    )
  }, [repo, ticketByBranch, single, entries, ports, statuses, active, rail, canDrag, ready, selectEntry, openMoveMenu])
  const menuGroup = menu && menu.kind !== 'move' ? groups.groups.find((g) => g.id === menu.id) : undefined
  const ungroupedRows = useMemo(() => layout.ungrouped.flatMap((s) => s.entries).filter(isGroupable).map((e) => rowId(e.worktree.path)), [layout])
  const groupIds = useMemo(() => groups.groups.map((g) => groupId(g.id)), [groups])

  const labelOf = (id: string): string => {
    if (id === UNGROUPED_ID) return single ? '« Sans groupe »' : 'la liste'
    const g = groups.groups.find((x) => id === groupId(x.id) || id === groupBodyId(x.id))
    if (g) return `« ${g.name} »`
    const e = workspace.entries.find((x) => rowId(x.worktree.path) === id)
    return e ? `« ${entryLabel(e, single)} »` : ''
  }
  /** Where a row would land: a group id or the ungrouped list. */
  const zoneOf = (overId: string): string | null => {
    if (overId === UNGROUPED_ID) return UNGROUPED_ID
    const g = groups.groups.find((x) => overId === groupId(x.id) || overId === groupBodyId(x.id) || x.paths.some((p) => rowId(p) === overId))
    return g ? g.id : overId.startsWith('row:') ? UNGROUPED_ID : null
  }
  const announcements: Announcements = {
    onDragStart: ({ active: a }) => `${String(a.id).startsWith('group:') ? 'Groupe' : 'Worktree'} ${labelOf(String(a.id))} saisi.`,
    onDragOver: ({ over }) => (over ? `Au-dessus de ${labelOf(String(over.id))}.` : 'Hors de toute zone.'),
    onDragEnd: ({ active: a, over }) => {
      const t = over ? dropTarget(String(a.id), String(over.id), groups, geometry(a, over)) : null
      if (!t) return 'Déplacement annulé.'
      if (t.kind === 'group') return `Groupe déplacé en position ${t.index + 1}.`
      return t.groupId === null ? 'Retiré de son groupe.' : `Déplacé dans ${labelOf(groupId(t.groupId))}.`
    },
    onDragCancel: () => 'Déplacement annulé.'
  }
  const onDragStart = ({ active: a }: DragStartEvent): void => { setDragged(String(a.id)); setMenu(null) }
  const onDragOver = ({ active: a, over }: DragOverEvent): void =>
    setDropZone(over && String(a.id).startsWith('row:') ? zoneOf(String(over.id)) : null)
  const onDragEnd = ({ active: a, over }: DragEndEvent): void => {
    setDragged(null)
    setDropZone(null)
    if (!over) return
    const at = geometry(a, over)
    updateGroups((g) => {
      const t = dropTarget(String(a.id), String(over.id), g, at)
      if (!t) return null
      return t.kind === 'row' ? moveTo(g, t.path, t.groupId, t.index) : moveGroup(g, t.id, t.index)
    })
  }
  const onDragCancel = (): void => { setDragged(null); setDropZone(null) }
  const draggedEntry = dragged?.startsWith('row:') ? workspace.entries.find((e) => rowId(e.worktree.path) === dragged) : undefined
  const draggedGroup = dragged?.startsWith('group:') ? layout.groups.find((x) => groupId(x.group.id) === dragged) : undefined

  return (
    <>
      <div className="sidebar-head">
        <span className="title">Worktrees · {workspace.entries.length}</span>
        <span className="sidebar-actions">
          {!rail && (
            <button className="icon-btn" aria-label="Nouveau groupe" title={canCreateGroup(groups) ? 'Nouveau groupe' : GROUP_LIMIT} data-testid="group-new"
              disabled={!ready || !canCreateGroup(groups)} onClick={() => newGroup()}>{folderPlusIcon}</button>
          )}
          <button className="icon-btn" aria-label="Nouveau worktree" onClick={() => setDialog('new-worktree')}>{plusIcon}</button>
        </span>
      </div>
      {openError && <p className="list-error" role="alert">{openError}</p>}
      {listError && <p className="list-error" role="alert">Liste indisponible : {listError}</p>}
      {groupError && <p className="list-error" role="alert">{groupError}</p>}
      {workspace.truncated && (
        <p className="list-notice" role="status" data-testid="workspace-truncated">Trop de repos dans ce dossier : seuls les {MAX_WORKSPACE_REPOS} premiers sont listés.</p>
      )}
      {workspace.failed.length > 0 && (
        <p className="list-notice" role="status" data-testid="workspace-failed" title={workspace.failed.join('\n')}>
          Lecture impossible de {workspace.failed.map(basename).join(', ')} : dernières données conservées.
        </p>
      )}
      <div className="wt-list">
        <DndContext sensors={sensors} collisionDetection={collide} accessibility={{ announcements, screenReaderInstructions: SCREEN_READER }}
          onDragStart={onDragStart} onDragOver={onDragOver} onDragEnd={onDragEnd} onDragCancel={onDragCancel}>
          <UngroupedList items={ungroupedRows} droppable={canDrag} dropOver={dropZone === UNGROUPED_ID} testId={hasGroups ? 'ungrouped' : undefined}>
            {/* In a folder of repos the section titles already name the ungrouped entries. */}
            {hasGroups && single && <h3 className="wt-section">Sans groupe</h3>}
            {layout.ungrouped.map((section) => (
              <Fragment key={section.id}>
                {section.title !== null && <h3 className="wt-section" title={section.title} data-testid="worktree-section-title">{section.title}</h3>}
                {section.entries.map(row)}
              </Fragment>
            ))}
          </UngroupedList>
          <SortableContext items={groupIds} strategy={verticalListSortingStrategy}>
            {layout.groups.map((section) => {
              const { group, entries: members } = section
              return (
                <GroupBlock key={group.id} section={section} rail={rail} draggable={canDrag} dropOver={dropZone === group.id} ready={ready}
                  status={groupStatus(members.map((e) => statuses[e.worktree.path] ?? 'idle'))}
                  active={group.collapsed && members.some((e) => e.worktree.path === active)}
                  editing={editing === group.id} row={row} onExpand={expandGroup} onToggle={toggle} onEdit={setEditing}
                  onRename={rename} nameError={checkName} onMenu={openGroupMenu} />
              )
            })}
          </SortableContext>
          <DragOverlay dropAnimation={null}>
            {draggedEntry && (
              <div className="wt wt-drag-ghost">
                <span className="dot" data-status={statuses[draggedEntry.worktree.path] ?? 'idle'} aria-hidden="true" />
                <span className="col"><span className="name">{entryLabel(draggedEntry, single)}</span></span>
              </div>
            )}
            {draggedGroup && <GroupHeaderGhost group={draggedGroup.group} count={draggedGroup.entries.length} />}
          </DragOverlay>
        </DndContext>
        <Orphans active={active} single={single} rail={rail} />
      </div>
      {/* Keyed per opening: a popover takes the focus and its opener when it mounts, not when another replaces it. */}
      {menu?.kind === 'move' && (
        <MoveMenu key={menu.path} at={menu.at} path={menu.path} groups={groups} onClose={() => setMenu(null)}
          onMove={(id) => updateGroups((g) => moveTo(g, menu.path, id))} onNewGroup={() => newGroup(menu.path)} />
      )}
      {menu?.kind === 'group' && menuGroup && (
        <GroupMenu key={`${menu.kind}:${menu.id}`} at={menu.at} group={menuGroup} onClose={() => setMenu(null)}
          onRename={() => setEditing(menuGroup.id)}
          onLook={() => setMenu({ kind: 'look', id: menuGroup.id, at: menu.at })}
          onDelete={() => updateGroups((g) => deleteGroup(g, menuGroup.id))} />
      )}
      {menu?.kind === 'look' && menuGroup && (
        <GroupLookPicker key={`${menu.kind}:${menu.id}`} at={menu.at} group={menuGroup} onClose={() => setMenu(null)} onLook={(look) => updateGroups((g) => setLook(g, menuGroup.id, look))} />
      )}
      {creating && (
        <NewWorktreeDialog repo={repo} onClose={() => setDialog(null)}
          onCreated={(path) => {
            setDialog(null)
            void sync().then(() => setWorktree(path))
          }} />
      )}
      {switching && (
        <SwitchBranchDialog worktree={switching.worktree} onClose={() => setSwitching(null)} onSwitched={() => void sync()} />
      )}
      {removing && (
        <RemoveWorktreeDialog repo={removing.repo} worktree={removing.worktree} onClose={() => setRemoving(null)}
          onRemoved={() => { forget(removing.worktree.path); setRemoving(null); void sync() }} />
      )}
    </>
  )
}
