export const GROUP_COLORS = ['gray', 'red', 'orange', 'yellow', 'green', 'teal', 'blue', 'purple'] as const
export const GROUP_ICONS = ['folder', 'pause', 'lock', 'flask', 'lightbulb', 'bug', 'star', 'flag',
  'clock', 'rocket', 'eye', 'bookmark', 'inbox', 'archive', 'tag', 'heart'] as const
export type GroupColor = typeof GROUP_COLORS[number]
export type GroupIcon = typeof GROUP_ICONS[number]

export interface WorktreeGroup {
  id: string
  name: string
  icon: GroupIcon
  color: GroupColor
  collapsed: boolean
  /** Absolute worktree paths; a path belongs to at most one group. */
  paths: string[]
}
export interface WorktreeGroups { groups: WorktreeGroup[] }

export const MAX_GROUPS = 50
export const MAX_GROUP_PATHS = 2000
export const MAX_GROUP_NAME = 60
/** Ids are UUIDs from the renderer; the cap only bounds what the store file can be made to hold. */
export const MAX_GROUP_ID = 64
export const MAX_GROUP_PATH = 4096

export const EMPTY_GROUPS: WorktreeGroups = { groups: [] }

// shared is bundled for the renderer: no node:path, macOS-only absolute check
const isPath = (p: unknown): p is string => typeof p === 'string' && p.startsWith('/') && p.length <= MAX_GROUP_PATH
const isId = (v: unknown): v is string => typeof v === 'string' && v.length > 0 && v.length <= MAX_GROUP_ID
const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)
const isColor = (v: unknown): v is GroupColor => (GROUP_COLORS as readonly unknown[]).includes(v)
const isIcon = (v: unknown): v is GroupIcon => (GROUP_ICONS as readonly unknown[]).includes(v)

/** Lenient read of the store file: repairs what it can and drops the rest, never throws. */
export function readGroups(raw: unknown): WorktreeGroups {
  if (!isObject(raw) || !Array.isArray(raw.groups)) return { groups: [] }
  const groups: WorktreeGroup[] = []
  const ids = new Set<string>()
  const names = new Set<string>()
  const seenPaths = new Set<string>()
  let total = 0
  for (const g of raw.groups) {
    if (groups.length >= MAX_GROUPS) break
    if (!isObject(g) || !isId(g.id) || typeof g.name !== 'string') continue
    const name = g.name.trim().slice(0, MAX_GROUP_NAME).trim()
    if (!name || ids.has(g.id) || names.has(name.toLowerCase())) continue
    const paths: string[] = []
    if (Array.isArray(g.paths)) {
      for (const p of g.paths) {
        if (total >= MAX_GROUP_PATHS) break
        if (!isPath(p) || seenPaths.has(p)) continue
        seenPaths.add(p)
        paths.push(p)
        total++
      }
    }
    ids.add(g.id)
    names.add(name.toLowerCase())
    groups.push({
      id: g.id,
      name,
      icon: isIcon(g.icon) ? g.icon : 'folder',
      color: isColor(g.color) ? g.color : 'gray',
      collapsed: g.collapsed === true,
      paths
    })
  }
  return { groups }
}

/** Strict validation of a value received over IPC: throws instead of repairing. */
export function parseGroups(raw: unknown): WorktreeGroups {
  const fail = (): never => { throw new Error('Groupes invalides') }
  if (!isObject(raw) || !Array.isArray(raw.groups) || raw.groups.length > MAX_GROUPS) return fail()
  const ids = new Set<string>()
  const names = new Set<string>()
  const seenPaths = new Set<string>()
  const groups: WorktreeGroup[] = []
  for (const g of raw.groups) {
    if (!isObject(g) || !isId(g.id) || typeof g.name !== 'string') return fail()
    if (typeof g.collapsed !== 'boolean' || !isIcon(g.icon) || !isColor(g.color) || !Array.isArray(g.paths)) return fail()
    if (g.name.length === 0 || g.name.length > MAX_GROUP_NAME || g.name.trim() !== g.name) return fail()
    const key = g.name.toLowerCase()
    if (ids.has(g.id) || names.has(key)) return fail()
    // Checked before the walk: a huge array is refused without reading it.
    if (g.paths.length > MAX_GROUP_PATHS - seenPaths.size) return fail()
    ids.add(g.id)
    names.add(key)
    for (const p of g.paths) {
      if (!isPath(p) || seenPaths.has(p)) return fail()
      seenPaths.add(p)
    }
    groups.push({ id: g.id, name: g.name, icon: g.icon, color: g.color, collapsed: g.collapsed, paths: [...g.paths] as string[] })
  }
  return { groups }
}
