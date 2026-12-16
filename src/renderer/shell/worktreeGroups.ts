import type { WorkspaceEntry, WorktreeStatus } from '../../shared/types'
import { MAX_GROUPS, MAX_GROUP_NAME, type GroupColor, type GroupIcon, type WorktreeGroup, type WorktreeGroups } from '../../shared/worktreeGroups'
import type { EntrySection } from './workspaceList'

const DEFAULT_NAME = 'Nouveau groupe'

/** Main repos and the parent space stay out of groups. */
export const isGroupable = (e: WorkspaceEntry): boolean => !e.worktree.isMain && e.group !== 'main' && e.group !== 'space'

const taken = (g: WorktreeGroups, name: string, exceptId?: string): boolean =>
  g.groups.some((x) => x.id !== exceptId && x.name.toLowerCase() === name.toLowerCase())

export function defaultGroupName(g: WorktreeGroups): string {
  if (!taken(g, DEFAULT_NAME)) return DEFAULT_NAME
  for (let n = 2; ; n++) if (!taken(g, `${DEFAULT_NAME} ${n}`)) return `${DEFAULT_NAME} ${n}`
}

export const canCreateGroup = (g: WorktreeGroups): boolean => g.groups.length < MAX_GROUPS
/** Why « Nouveau groupe » is off once `canCreateGroup` is false. */
export const GROUP_LIMIT = `${MAX_GROUPS} groupes au plus`

/** Why `name` cannot be the name of group `id`, or `null` when it can. */
export function nameError(g: WorktreeGroups, id: string, name: string): string | null {
  const n = name.trim()
  if (!n) return 'Le nom ne peut pas être vide'
  if (n.length > MAX_GROUP_NAME) return `${MAX_GROUP_NAME} caractères au plus`
  return taken(g, n, id) ? 'Un groupe porte déjà ce nom' : null
}

/** Names that the main-process validator would refuse fall back to the default one. */
export function createGroup(g: WorktreeGroups, id: string, name?: string): WorktreeGroups {
  if (!canCreateGroup(g)) return g
  const wanted = name?.trim() ?? ''
  const final = wanted && wanted.length <= MAX_GROUP_NAME && !taken(g, wanted) ? wanted : defaultGroupName(g)
  return { groups: [...g.groups, { id, name: final, icon: 'folder', color: 'gray', collapsed: false, paths: [] }] }
}

const update = (g: WorktreeGroups, id: string, change: (x: WorktreeGroup) => WorktreeGroup): WorktreeGroups => {
  const i = g.groups.findIndex((x) => x.id === id)
  if (i < 0) return g
  const next = change(g.groups[i])
  return next === g.groups[i] ? g : { groups: g.groups.map((x, j) => (j === i ? next : x)) }
}

export function renameGroup(g: WorktreeGroups, id: string, name: string): WorktreeGroups | null {
  if (nameError(g, id, name) !== null) return null
  const n = name.trim()
  return update(g, id, (x) => (x.name === n ? x : { ...x, name: n }))
}

export const setLook = (g: WorktreeGroups, id: string, look: { icon?: GroupIcon; color?: GroupColor }): WorktreeGroups =>
  update(g, id, (x) => {
    const icon = look.icon ?? x.icon
    const color = look.color ?? x.color
    return icon === x.icon && color === x.color ? x : { ...x, icon, color }
  })

export const setCollapsed = (g: WorktreeGroups, id: string, collapsed: boolean): WorktreeGroups =>
  update(g, id, (x) => (x.collapsed === collapsed ? x : { ...x, collapsed }))

export const toggleGroup = (g: WorktreeGroups, id: string): WorktreeGroups =>
  update(g, id, (x) => ({ ...x, collapsed: !x.collapsed }))

export function deleteGroup(g: WorktreeGroups, id: string): WorktreeGroups {
  return g.groups.some((x) => x.id === id) ? { groups: g.groups.filter((x) => x.id !== id) } : g
}

export const groupOf = (g: WorktreeGroups, path: string): string | null => g.groups.find((x) => x.paths.includes(path))?.id ?? null

/** `index` counts in the target list once the path is taken out of it; past the end appends. Whether the path may be grouped is the caller's call. */
export function moveTo(g: WorktreeGroups, path: string, groupId: string | null, index?: number): WorktreeGroups {
  if (groupId !== null && !g.groups.some((x) => x.id === groupId)) return g
  if (groupId === null && groupOf(g, path) === null) return g
  return {
    groups: g.groups.map((x) => {
      const rest = x.paths.filter((p) => p !== path)
      if (x.id !== groupId) return rest.length === x.paths.length ? x : { ...x, paths: rest }
      const at = index === undefined ? rest.length : Math.max(0, Math.min(index, rest.length))
      return { ...x, paths: [...rest.slice(0, at), path, ...rest.slice(at)] }
    })
  }
}

export function moveGroup(g: WorktreeGroups, id: string, index: number): WorktreeGroups {
  const from = g.groups.findIndex((x) => x.id === id)
  if (from < 0) return g
  const rest = g.groups.filter((x) => x.id !== id)
  const at = Math.max(0, Math.min(index, rest.length))
  if (at === from) return g
  return { groups: [...rest.slice(0, at), g.groups[from], ...rest.slice(at)] }
}

/** Forgets worktrees that no longer exist. */
export function prune(g: WorktreeGroups, known: string[]): WorktreeGroups {
  const set = new Set(known)
  if (g.groups.every((x) => x.paths.every((p) => set.has(p)))) return g
  return { groups: g.groups.map((x) => (x.paths.every((p) => set.has(p)) ? x : { ...x, paths: x.paths.filter((p) => set.has(p)) })) }
}

/** What a collapsed group shows: the most urgent status of its worktrees. */
export function groupStatus(statuses: WorktreeStatus[]): WorktreeStatus {
  for (const s of ['waiting', 'working', 'pr_open'] as const) if (statuses.includes(s)) return s
  return 'idle'
}

export interface GroupSection { group: WorktreeGroup; entries: WorkspaceEntry[] }
export interface GroupLayout { ungrouped: EntrySection[]; groups: GroupSection[] }

export function layoutGroups(sections: EntrySection[], g: WorktreeGroups): GroupLayout {
  const grouped = new Set(g.groups.flatMap((x) => x.paths))
  const byPath = new Map<string, WorkspaceEntry>()
  for (const s of sections) for (const e of s.entries) if (isGroupable(e)) byPath.set(e.worktree.path, e)
  const isGrouped = (e: WorkspaceEntry): boolean => isGroupable(e) && grouped.has(e.worktree.path)
  // A lone untitled section is the « Sans groupe » drop target: it stays even when empty.
  const keepEmpty = sections.length === 1 && sections[0].title === null
  const ungrouped = sections
    .map((s) => ({ ...s, entries: s.entries.filter((e) => !isGrouped(e)) }))
    .filter((s) => keepEmpty || s.entries.length > 0)
  const groups = g.groups.map((group) => ({
    group,
    entries: group.paths.flatMap((p) => { const e = byPath.get(p); return e ? [e] : [] })
  }))
  return { ungrouped, groups }
}
