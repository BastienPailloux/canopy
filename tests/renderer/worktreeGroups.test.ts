import { describe, expect, it } from 'vitest'
import { EMPTY_GROUPS, type WorktreeGroup, type WorktreeGroups } from '../../src/shared/worktreeGroups'
import type { WorkspaceEntry } from '../../src/shared/types'
import type { EntrySection } from '../../src/renderer/shell/workspaceList'
import {
  canCreateGroup, createGroup, defaultGroupName, deleteGroup, groupOf, groupStatus, isGroupable, layoutGroups, moveGroup, moveTo,
  nameError, prune, renameGroup, setCollapsed, setLook, toggleGroup
} from '../../src/renderer/shell/worktreeGroups'

const grp = (id: string, name: string, paths: string[] = []): WorktreeGroup => ({ id, name, icon: 'folder', color: 'gray', collapsed: false, paths })
const groups = (...g: WorktreeGroup[]): WorktreeGroups => ({ groups: g })
const entry = (path: string, group: WorkspaceEntry['group'] = 'other', feature?: string): WorkspaceEntry => ({
  repo: '/r', repoName: 'r', group, ...(feature ? { feature } : {}),
  worktree: { path, branch: path.slice(1), head: '0123456789', isMain: group === 'main' || group === 'space' }
})
const single = (...entries: WorkspaceEntry[]): EntrySection[] => [{ id: 'all', title: null, entries }]

describe('isGroupable', () => {
  it('rejects main worktrees and main or space entries', () => {
    expect(isGroupable(entry('/a'))).toBe(true)
    expect(isGroupable(entry('/m', 'main'))).toBe(false)
    expect(isGroupable(entry('/s', 'space'))).toBe(false)
    const e = entry('/x'); e.worktree.isMain = true
    expect(isGroupable(e)).toBe(false)
  })
})

describe('createGroup / defaultGroupName', () => {
  it('names new groups « Nouveau groupe », then numbers, skipping taken ones', () => {
    let g = createGroup(EMPTY_GROUPS, 'a')
    expect(g.groups[0]).toEqual({ id: 'a', name: 'Nouveau groupe', icon: 'folder', color: 'gray', collapsed: false, paths: [] })
    g = createGroup(g, 'b')
    expect(g.groups[1].name).toBe('Nouveau groupe 2')
    g = createGroup(g, 'c')
    expect(g.groups[2].name).toBe('Nouveau groupe 3')
    expect(defaultGroupName(groups(grp('x', 'nouveau groupe'), grp('y', 'Nouveau groupe 3')))).toBe('Nouveau groupe 2')
  })
  it('does not mutate the input and uses a given name', () => {
    const g = createGroup(EMPTY_GROUPS, 'a', '  Bloqué ')
    expect(EMPTY_GROUPS.groups).toEqual([])
    expect(g.groups[0].name).toBe('Bloqué')
  })
  it('falls back to the default name when the given one is empty or taken', () => {
    const g = groups(grp('a', 'Bloqué'))
    expect(createGroup(g, 'b', 'bloqué').groups[1].name).toBe('Nouveau groupe')
    expect(createGroup(g, 'b', '  ').groups[1].name).toBe('Nouveau groupe')
  })
  it('stops at MAX_GROUPS', () => {
    let g = EMPTY_GROUPS
    for (let i = 0; i < 50; i++) g = createGroup(g, `id${i}`)
    expect(g.groups).toHaveLength(50)
    expect(createGroup(g, 'more')).toBe(g)
  })
})

describe('nameError', () => {
  const g = groups(grp('a', 'Bloqué'), grp('b', 'Tests'))
  it('says why a name is refused', () => {
    expect(nameError(g, 'b', '  ')).toBe('Le nom ne peut pas être vide')
    expect(nameError(g, 'b', ' bloqué ')).toBe('Un groupe porte déjà ce nom')
    expect(nameError(g, 'b', 'x'.repeat(61))).toBe('60 caractères au plus')
  })
  it('accepts a free name and its own name in another case', () => {
    expect(nameError(g, 'b', 'Revue')).toBeNull()
    expect(nameError(g, 'a', 'BLOQUÉ')).toBeNull()
  })
})

describe('canCreateGroup', () => {
  it('is false at 50 groups', () => {
    expect(canCreateGroup(groups(...Array.from({ length: 49 }, (_, i) => grp(`g${i}`, `G${i}`))))).toBe(true)
    expect(canCreateGroup(groups(...Array.from({ length: 50 }, (_, i) => grp(`g${i}`, `G${i}`))))).toBe(false)
  })
})

describe('renameGroup', () => {
  const g = groups(grp('a', 'Bloqué'), grp('b', 'Tests'))
  it('trims', () => expect(renameGroup(g, 'b', '  Revue ')?.groups[1].name).toBe('Revue'))
  it('returns null for empty, taken or too long names', () => {
    expect(renameGroup(g, 'b', '  ')).toBeNull()
    expect(renameGroup(g, 'b', 'bloqué')).toBeNull()
    expect(renameGroup(g, 'b', 'x'.repeat(61))).toBeNull()
  })
  it('allows a case change of its own name', () => expect(renameGroup(g, 'a', 'BLOQUÉ')?.groups[0].name).toBe('BLOQUÉ'))
  it('returns the same object when the name is unchanged or the group is unknown', () => {
    expect(renameGroup(g, 'a', 'Bloqué')).toBe(g)
    expect(renameGroup(g, 'zz', 'Autre')).toBe(g)
  })
})

describe('setLook / toggle / collapse / delete', () => {
  const g = groups(grp('a', 'A', ['/p']), grp('b', 'B'))
  it('sets icon and color, same object when unchanged', () => {
    expect(setLook(g, 'a', { icon: 'bug', color: 'red' }).groups[0]).toMatchObject({ icon: 'bug', color: 'red' })
    expect(setLook(g, 'a', { icon: 'folder' })).toBe(g)
    expect(setLook(g, 'zz', { icon: 'bug' })).toBe(g)
  })
  it('toggles and sets collapsed', () => {
    expect(toggleGroup(g, 'a').groups[0].collapsed).toBe(true)
    expect(setCollapsed(g, 'a', true).groups[0].collapsed).toBe(true)
    expect(setCollapsed(g, 'a', false)).toBe(g)
    expect(g.groups[0].collapsed).toBe(false)
  })
  it('deleting a group frees its paths', () => {
    const d = deleteGroup(g, 'a')
    expect(d.groups.map((x) => x.id)).toEqual(['b'])
    expect(groupOf(d, '/p')).toBeNull()
    expect(deleteGroup(g, 'zz')).toBe(g)
  })
})

describe('moveTo / groupOf', () => {
  const base = groups(grp('a', 'A', ['/p', '/q']), grp('b', 'B', ['/x', '/y']))
  it('moves across groups at an index', () => {
    const g = moveTo(base, '/p', 'b', 1)
    expect(g.groups[0].paths).toEqual(['/q'])
    expect(g.groups[1].paths).toEqual(['/x', '/p', '/y'])
    expect(base.groups[0].paths).toEqual(['/p', '/q'])
  })
  it('reorders within a group', () => {
    expect(moveTo(base, '/q', 'a', 0).groups[0].paths).toEqual(['/q', '/p'])
  })
  it('removes with a null group', () => {
    const g = moveTo(base, '/p', null)
    expect(groupOf(g, '/p')).toBeNull()
    expect(moveTo(base, '/zz', null)).toBe(base)
  })
  it('appends when the index is past the end or missing', () => {
    expect(moveTo(base, '/p', 'b', 99).groups[1].paths).toEqual(['/x', '/y', '/p'])
    expect(moveTo(base, '/p', 'b').groups[1].paths).toEqual(['/x', '/y', '/p'])
  })
  it('ignores an unknown group', () => expect(moveTo(base, '/p', 'zz')).toBe(base))
  it('groupOf finds the group id', () => {
    expect(groupOf(base, '/y')).toBe('b')
    expect(groupOf(base, '/none')).toBeNull()
  })
})

describe('moveGroup', () => {
  const g = groups(grp('a', 'A'), grp('b', 'B'), grp('c', 'C'))
  it('puts a group at an index and keeps the others in order', () => {
    expect(moveGroup(g, 'c', 0).groups.map((x) => x.id)).toEqual(['c', 'a', 'b'])
    expect(moveGroup(g, 'a', 99).groups.map((x) => x.id)).toEqual(['b', 'c', 'a'])
  })
  it('returns the same object when nothing moves', () => {
    expect(moveGroup(g, 'a', 0)).toBe(g)
    expect(moveGroup(g, 'zz', 0)).toBe(g)
  })
})

describe('prune', () => {
  const g = groups(grp('a', 'A', ['/p', '/gone']), grp('b', 'B', ['/q']))
  it('keeps only known paths', () => {
    expect(prune(g, ['/p', '/q']).groups.map((x) => x.paths)).toEqual([['/p'], ['/q']])
  })
  it('returns the same object when nothing is dropped', () => {
    expect(prune(g, ['/p', '/gone', '/q', '/other'])).toBe(g)
  })
})

describe('groupStatus', () => {
  it('summarizes by priority', () => {
    expect(groupStatus([])).toBe('idle')
    expect(groupStatus(['idle', 'pr_open', 'working'])).toBe('working')
    expect(groupStatus(['working', 'waiting', 'idle'])).toBe('waiting')
    expect(groupStatus(['idle', 'pr_open'])).toBe('pr_open')
  })
})

describe('layoutGroups', () => {
  const a = entry('/a'); const b = entry('/b'); const c = entry('/c'); const m = entry('/m', 'main')
  it('takes grouped entries out of a single repo list and orders groups by paths', () => {
    const l = layoutGroups(single(m, a, b, c), groups(grp('g', 'G', ['/c', '/gone', '/a'])))
    expect(l.ungrouped).toHaveLength(1)
    expect(l.ungrouped[0].entries).toEqual([m, b])
    expect(l.groups).toHaveLength(1)
    expect(l.groups[0].group.id).toBe('g')
    expect(l.groups[0].entries).toEqual([c, a])
  })
  it('skips a main entry listed in paths and keeps it ungrouped', () => {
    const l = layoutGroups(single(m, a), groups(grp('g', 'G', ['/m', '/a'])))
    expect(l.ungrouped[0].entries).toEqual([m])
    expect(l.groups[0].entries).toEqual([a])
  })
  it('keeps the single section even when emptied', () => {
    const l = layoutGroups(single(a), groups(grp('g', 'G', ['/a'])))
    expect(l.ungrouped).toEqual([{ id: 'all', title: null, entries: [] }])
  })
  it('keeps empty groups', () => {
    expect(layoutGroups(single(a), groups(grp('g', 'G'))).groups[0].entries).toEqual([])
  })
  it('drops emptied sections in a multi-repo workspace and keeps the order of the others', () => {
    const f1 = entry('/f1', 'feature', 'one'); const f2 = entry('/f2', 'feature', 'two'); const o = entry('/o')
    const sections: EntrySection[] = [
      { id: 'main', title: 'Principal', entries: [m] },
      { id: 'feature:one', title: 'one', entries: [f1] },
      { id: 'feature:two', title: 'two', entries: [f2] },
      { id: 'other', title: 'Autres', entries: [o] }
    ]
    const l = layoutGroups(sections, groups(grp('g', 'G', ['/f1'])))
    expect(l.ungrouped.map((s) => s.id)).toEqual(['main', 'feature:two', 'other'])
    expect(l.groups[0].entries).toEqual([f1])
  })
})
