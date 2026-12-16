import { describe, expect, it } from 'vitest'
import type { WorktreeGroup, WorktreeGroups } from '../../src/shared/worktreeGroups'
import { dropTarget } from '../../src/renderer/shell/groupDnd'

const grp = (id: string, paths: string[] = [], collapsed = false): WorktreeGroup => ({ id, name: id, icon: 'folder', color: 'gray', collapsed, paths })
const g: WorktreeGroups = { groups: [grp('a', ['/a1', '/a2']), grp('b', ['/b1', '/b2', '/b3']), grp('c', [], true), grp('d')] }

describe('dropTarget', () => {
  it('puts a row at the position of the row it is dropped on', () => {
    expect(dropTarget('row:/a1', 'row:/b3', g)).toEqual({ kind: 'row', path: '/a1', groupId: 'b', index: 2 })
    // Inside its own group, the row takes the place of the one it covers.
    expect(dropTarget('row:/b1', 'row:/b3', g)).toEqual({ kind: 'row', path: '/b1', groupId: 'b', index: 2 })
    expect(dropTarget('row:/u', 'row:/a2', g)).toEqual({ kind: 'row', path: '/u', groupId: 'a', index: 1 })
  })

  it('from another list, puts a row after the hovered row when its centre is below that row\'s middle', () => {
    const row = { overTop: 100, overHeight: 40 }
    expect(dropTarget('row:/a1', 'row:/b3', g, { draggedY: 125, ...row })).toEqual({ kind: 'row', path: '/a1', groupId: 'b', index: 3 })
    expect(dropTarget('row:/a1', 'row:/b3', g, { draggedY: 115, ...row })).toEqual({ kind: 'row', path: '/a1', groupId: 'b', index: 2 })
    expect(dropTarget('row:/u', 'row:/a1', g, { draggedY: 130, ...row })).toEqual({ kind: 'row', path: '/u', groupId: 'a', index: 1 })
    // Inside its own list the row takes the place of the one it covers, wherever its centre.
    expect(dropTarget('row:/b1', 'row:/b3', g, { draggedY: 135, ...row })).toEqual({ kind: 'row', path: '/b1', groupId: 'b', index: 2 })
    expect(dropTarget('row:/b3', 'row:/b1', g, { draggedY: 105, ...row })).toEqual({ kind: 'row', path: '/b3', groupId: 'b', index: 0 })
  })

  it('appends a row dropped on a group header, also a collapsed one', () => {
    expect(dropTarget('row:/a1', 'group:b', g)).toEqual({ kind: 'row', path: '/a1', groupId: 'b' })
    expect(dropTarget('row:/a1', 'group:c', g)).toEqual({ kind: 'row', path: '/a1', groupId: 'c' })
  })

  it('appends a row dropped in the body of a group, even empty', () => {
    expect(dropTarget('row:/u', 'group-body:d', g)).toEqual({ kind: 'row', path: '/u', groupId: 'd' })
    expect(dropTarget('row:/a1', 'group-body:b', g)).toEqual({ kind: 'row', path: '/a1', groupId: 'b' })
  })

  it('takes a row out of its group when dropped on the ungrouped list or an ungrouped row', () => {
    expect(dropTarget('row:/a1', 'ungrouped', g)).toEqual({ kind: 'row', path: '/a1', groupId: null })
    expect(dropTarget('row:/a1', 'row:/u', g)).toEqual({ kind: 'row', path: '/a1', groupId: null })
  })

  it('moves a group to the place of the group it is dropped on', () => {
    expect(dropTarget('group:a', 'group:c', g)).toEqual({ kind: 'group', id: 'a', index: 2 })
    expect(dropTarget('group:d', 'group:a', g)).toEqual({ kind: 'group', id: 'd', index: 0 })
  })

  it('ignores a group dropped on a row or the ungrouped list, and anything dropped on itself', () => {
    expect(dropTarget('group:a', 'row:/b1', g)).toBeNull()
    expect(dropTarget('group:a', 'ungrouped', g)).toBeNull()
    expect(dropTarget('group:a', 'group-body:b', g)).toBeNull()
    expect(dropTarget('group:a', 'group:a', g)).toBeNull()
    expect(dropTarget('row:/a1', 'row:/a1', g)).toBeNull()
  })

  it('ignores drops that change nothing', () => {
    expect(dropTarget('row:/b3', 'group:b', g)).toBeNull()
    expect(dropTarget('row:/b3', 'group-body:b', g)).toBeNull()
    expect(dropTarget('row:/u', 'ungrouped', g)).toBeNull()
    expect(dropTarget('row:/u', 'row:/v', g)).toBeNull()
  })

  it('ignores unknown groups and ids', () => {
    expect(dropTarget('row:/a1', 'group:zz', g)).toBeNull()
    expect(dropTarget('group:zz', 'group:a', g)).toBeNull()
    expect(dropTarget('group:a', 'group:zz', g)).toBeNull()
    expect(dropTarget('other', 'ungrouped', g)).toBeNull()
  })
})
