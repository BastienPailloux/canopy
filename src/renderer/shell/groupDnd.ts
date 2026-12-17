import type { WorktreeGroups } from '../../shared/worktreeGroups'

export type DropTarget =
  | { kind: 'row'; path: string; groupId: string | null; index?: number }
  | { kind: 'group'; id: string; index: number }

/** Draggable and droppable ids of the list. */
export const rowId = (path: string): string => `row:${path}`
export const groupId = (id: string): string => `group:${id}`
export const groupBodyId = (id: string): string => `group-body:${id}`
export const UNGROUPED_ID = 'ungrouped'

const after = (id: string, prefix: string): string | null => (id.startsWith(prefix) ? id.slice(prefix.length) : null)

/** Where the dragged item stands against the hovered one, in window coordinates. */
export interface DropGeometry { draggedY: number; overTop: number; overHeight: number }

/**
 * The move a drop asks for, or `null` when it would change nothing. `index` counts in the target list once the row is
 * out of it (as `moveTo`). A row from another list lands after the hovered row when its centre is below that row's middle.
 */
export function dropTarget(activeId: string, overId: string, g: WorktreeGroups, at?: DropGeometry): DropTarget | null {
  const dragged = after(activeId, 'group:')
  if (dragged !== null) {
    const target = after(overId, 'group:')
    const from = g.groups.findIndex((x) => x.id === dragged)
    const index = g.groups.findIndex((x) => x.id === target)
    return from < 0 || index < 0 || index === from ? null : { kind: 'group', id: dragged, index }
  }
  const path = after(activeId, 'row:')
  if (path === null) return null
  const current = g.groups.find((x) => x.paths.includes(path)) ?? null
  const overRow = after(overId, 'row:')
  if (overRow !== null) {
    if (overRow === path) return null
    const target = g.groups.find((x) => x.paths.includes(overRow))
    if (!target) return current === null ? null : { kind: 'row', path, groupId: null }
    const index = target.paths.indexOf(overRow)
    // Inside its own list the row takes the hovered row's place (as `arrayMove`): before or after follows the direction.
    if (target === current) return current.paths.indexOf(path) === index ? null : { kind: 'row', path, groupId: target.id, index }
    const below = at !== undefined && at.draggedY > at.overTop + at.overHeight / 2
    return { kind: 'row', path, groupId: target.id, index: below ? index + 1 : index }
  }
  if (overId === UNGROUPED_ID) return current === null ? null : { kind: 'row', path, groupId: null }
  const id = after(overId, 'group:') ?? after(overId, 'group-body:')
  const target = g.groups.find((x) => x.id === id)
  if (!target) return null
  return target === current && target.paths.at(-1) === path ? null : { kind: 'row', path, groupId: target.id }
}
