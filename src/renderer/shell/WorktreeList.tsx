import { Fragment, useMemo, useState, type CSSProperties } from 'react'
import type { OrphanedWorktree } from '../../shared/api'
import { MAX_WORKSPACE_REPOS, type Workspace, type WorkspaceEntry, type Worktree, type WorktreeStatus } from '../../shared/types'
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
import { GroupHeader, GroupMenu, GroupRailButton } from './GroupHeader'
import { GroupLookPicker } from './GroupLookPicker'
import { MoveMenu } from './MoveMenu'
import type { Anchor } from './Popover'
import { updateGroups, useGroups } from './groupStore'
import { createGroup, deleteGroup, groupStatus, isGroupable, layoutGroups, moveTo, renameGroup, setCollapsed, setLook, toggleGroup } from './worktreeGroups'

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

function Row(props: { w: Worktree; ticketId?: string; ticketSource?: 'local' | 'linear'; label: string; idleMain: string; entry?: StatsEntry; ports?: Record<string, number>; status: WorktreeStatus; active: boolean; rail: boolean; onPick: () => void; onSwitch: () => void; onRemove: () => void; onMenu?: (at: Anchor) => void }): React.JSX.Element {
  const { w, entry } = props
  const stats = entry?.stats
  const statusText = w.isMain && props.status === 'idle' ? props.idleMain : STATUS_LABEL[props.status]
  if (props.rail) {
    return <RailRow label={props.label} status={props.status} statusText={statusText} active={props.active} onPick={props.onPick} testId="worktree" path={w.path} onMenu={props.onMenu} />
  }
  return (
    <div className="wt-row" onContextMenu={menuHandler(props.onMenu)}>
      <button className="wt" aria-current={props.active} onClick={props.onPick} data-testid="worktree" data-path={w.path}>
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
      <button className="wt-switch" data-alone={w.isMain} aria-label={`Changer la branche de ${props.label}`} title="Changer de branche" onClick={props.onSwitch}>
        {branchIcon}
      </button>
      {props.ticketId !== undefined && (
        <button className="wt-ticket mono" aria-label={`Ouvrir le ticket ${props.ticketId}`} title={`Ouvrir le ticket ${props.ticketId}`} data-testid="worktree-ticket"
          onClick={(e) => {
            e.stopPropagation()
            useApp.getState().setView('tickets')
            useApp.getState().setOpenTicket(ticketKey(props.ticketSource ?? 'local', props.ticketId!))
          }}>{props.ticketId}</button>
      )}
      {!w.isMain && (
        <button className="wt-remove" aria-label={`Supprimer ${props.label}`} onClick={props.onRemove}>
          {trashIcon}
        </button>
      )}
    </div>
  )
}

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

  /** Creates a group, around `path` if given, and opens its name. */
  const newGroup = (path?: string): void => {
    const id = crypto.randomUUID()
    updateGroups((g) => (path === undefined ? createGroup(g, id) : moveTo(createGroup(g, id), path, id)))
    if (useGroups.getState().groups.groups.some((x) => x.id === id)) setEditing(id)
  }
  const openGroupMenu = (id: string, at: Anchor): void =>
    setMenu((m) => (m?.kind === 'group' && m.id === id ? null : { kind: 'group', id, at }))

  const row = (e: WorkspaceEntry): React.JSX.Element => {
    const { path } = e.worktree
    const ticket = e.repo === repo && e.worktree.branch ? ticketByBranch.get(e.worktree.branch) : undefined
    return (
      <Row key={path} w={e.worktree} ticketId={ticket?.id} ticketSource={ticket?.source} label={entryLabel(e, single)} idleMain={single ? 'Principal' : worktreeLabel(e.worktree)}
        entry={entries[path]} ports={ports[path]} status={statuses[path] ?? 'idle'} active={path === active} rail={rail}
        onPick={() => selectEntry(e)} onSwitch={() => setSwitching(e)} onRemove={() => setRemoving(e)}
        onMenu={ready && isGroupable(e) ? (at) => setMenu({ kind: 'move', path, at }) : undefined} />
    )
  }
  const ungroupedCount = layout.ungrouped.reduce((n, s) => n + s.entries.length, 0)
  const menuGroup = menu && menu.kind !== 'move' ? groups.groups.find((g) => g.id === menu.id) : undefined

  return (
    <>
      <div className="sidebar-head">
        <span className="title">Worktrees · {workspace.entries.length}</span>
        <span className="sidebar-actions">
          {!rail && (
            <button className="icon-btn" aria-label="Nouveau groupe" title="Nouveau groupe" data-testid="group-new" disabled={!ready} onClick={() => newGroup()}>{folderPlusIcon}</button>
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
        <div className="wt-rows" data-testid={hasGroups ? 'ungrouped' : undefined}>
          {/* In a folder of repos the section titles already name the ungrouped entries. */}
          {hasGroups && single && <h3 className="wt-section">Sans groupe</h3>}
          {layout.ungrouped.map((section) => (
            <Fragment key={section.id}>
              {section.title !== null && <h3 className="wt-section" title={section.title} data-testid="worktree-section-title">{section.title}</h3>}
              {section.entries.map(row)}
            </Fragment>
          ))}
          {hasGroups && single && ungroupedCount === 0 && !rail && DROP_HINT}
        </div>
        {layout.groups.map(({ group, entries: members }) => {
          const status = groupStatus(members.map((e) => statuses[e.worktree.path] ?? 'idle'))
          const hidesActive = group.collapsed && members.some((e) => e.worktree.path === active)
          return (
            <section key={group.id} className="wt-group" data-testid="group" data-group-id={group.id} data-collapsed={String(group.collapsed)}
              style={{ '--group-color': `var(--group-${group.color})` } as CSSProperties}>
              {rail ? (
                group.collapsed
                  ? <GroupRailButton group={group} count={members.length} status={status} active={hidesActive} onExpand={() => updateGroups((g) => setCollapsed(g, group.id, false))} />
                  : <div className="wt-group-sep" aria-hidden="true" />
              ) : (
                <GroupHeader group={group} count={members.length} status={status} active={hidesActive} editing={editing === group.id} ready={ready}
                  onToggle={() => updateGroups((g) => toggleGroup(g, group.id))}
                  onEdit={() => setEditing(group.id)}
                  onRename={(name) => {
                    setEditing(null)
                    if (name !== null) updateGroups((g) => renameGroup(g, group.id, name))
                  }}
                  onMenu={(at) => openGroupMenu(group.id, at)} />
              )}
              {!group.collapsed && (
                <div className="wt-rows wt-group-rows">
                  {members.map(row)}
                  {members.length === 0 && !rail && DROP_HINT}
                </div>
              )}
            </section>
          )
        })}
        <Orphans active={active} single={single} rail={rail} />
      </div>
      {menu?.kind === 'move' && (
        <MoveMenu at={menu.at} path={menu.path} groups={groups} onClose={() => setMenu(null)}
          onMove={(id) => updateGroups((g) => moveTo(g, menu.path, id))} onNewGroup={() => newGroup(menu.path)} />
      )}
      {menu?.kind === 'group' && menuGroup && (
        <GroupMenu at={menu.at} group={menuGroup} onClose={() => setMenu(null)}
          onRename={() => setEditing(menuGroup.id)}
          onLook={() => setMenu({ kind: 'look', id: menuGroup.id, at: menu.at })}
          onDelete={() => updateGroups((g) => deleteGroup(g, menuGroup.id))} />
      )}
      {menu?.kind === 'look' && menuGroup && (
        <GroupLookPicker at={menu.at} group={menuGroup} onClose={() => setMenu(null)} onLook={(look) => updateGroups((g) => setLook(g, menuGroup.id, look))} />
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
