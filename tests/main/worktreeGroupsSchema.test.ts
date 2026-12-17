import { describe, it, expect } from 'vitest'
import { EMPTY_GROUPS, readGroups, parseGroups } from '../../src/shared/worktreeGroups'

const g = (over: Record<string, unknown> = {}) => ({
  id: 'a', name: 'Alpha', icon: 'bug', color: 'red', collapsed: true, paths: ['/r/a'], ...over
})
const many = (n: number, f: (i: number) => Record<string, unknown> = () => ({})) =>
  Array.from({ length: n }, (_, i) => g({ id: `id${i}`, name: `n${i}`, paths: [], ...f(i) }))

describe('readGroups', () => {
  it('keeps a valid value as is', () => {
    const v = { groups: [g(), g({ id: 'b', name: 'Beta', paths: ['/r/b'] })] }
    expect(readGroups(v)).toEqual(v)
  })
  it('drops a group without a string id or with an empty name, keeps the others', () => {
    const r = readGroups({ groups: [g({ id: 3 }), g({ id: 'b', name: '  ' }), g({ id: 'c', name: 'C', paths: [] })] })
    expect(r.groups.map(x => x.id)).toEqual(['c'])
  })
  it('trims names and cuts them to 60 chars', () => {
    const r = readGroups({ groups: [g({ name: `  ${'x'.repeat(80)}  ` })] })
    expect(r.groups[0].name).toBe('x'.repeat(60))
  })
  it('unknown icon or colour falls back to folder / gray', () => {
    const r = readGroups({ groups: [g({ icon: 'nope', color: 'pink' })] })
    expect(r.groups[0]).toMatchObject({ icon: 'folder', color: 'gray' })
  })
  it('a path in two groups stays in the first only; non-string and relative paths are dropped', () => {
    const r = readGroups({ groups: [g({ paths: ['/r/a', 3, 'rel/p'] }), g({ id: 'b', name: 'B', paths: ['/r/a', '/r/b'] })] })
    expect(r.groups.map(x => x.paths)).toEqual([['/r/a'], ['/r/b']])
  })
  it('non-array paths becomes []', () => {
    expect(readGroups({ groups: [g({ paths: 'x' })] }).groups[0].paths).toEqual([])
  })
  it('non-boolean collapsed becomes false', () => {
    expect(readGroups({ groups: [g({ collapsed: 'yes' })] }).groups[0].collapsed).toBe(false)
  })
  it('keeps the first 50 groups and stops adding paths at 2000 in total', () => {
    expect(readGroups({ groups: many(60) }).groups).toHaveLength(50)
    const r = readGroups({ groups: [g({ paths: Array.from({ length: 1500 }, (_, i) => `/p${i}`) }), g({ id: 'b', name: 'B', paths: Array.from({ length: 1500 }, (_, i) => `/q${i}`) })] })
    expect(r.groups.reduce((n, x) => n + x.paths.length, 0)).toBe(2000)
  })
  it('drops a later duplicate id or case-insensitive duplicate name', () => {
    const r = readGroups({ groups: [g(), g({ name: 'Other', paths: ['/x'] }), g({ id: 'b', name: 'ALPHA', paths: ['/y'] })] })
    expect(r.groups.map(x => x.id)).toEqual(['a'])
    expect(r.groups[0].paths).toEqual(['/r/a'])
  })
  it('drops a group with an empty id or an id over 64 chars, and paths over 4096 chars', () => {
    const long = `/${'p'.repeat(4096)}`
    const edge = `/${'p'.repeat(4095)}`
    const r = readGroups({ groups: [g({ id: '' }), g({ id: 'x'.repeat(65), name: 'B' }), g({ id: 'y'.repeat(64), name: 'C', paths: [long, edge, '/ok'] })] })
    expect(r.groups.map(x => x.id)).toEqual(['y'.repeat(64)])
    expect(r.groups[0].paths).toEqual([edge, '/ok'])
  })
  it('anything not { groups: [...] } gives EMPTY_GROUPS', () => {
    for (const v of [null, 3, 'x', [], {}, { groups: 'x' }]) expect(readGroups(v)).toEqual(EMPTY_GROUPS)
  })
})

describe('parseGroups', () => {
  it('accepts a valid value', () => {
    const v = { groups: [g()] }
    expect(parseGroups(v)).toEqual(v)
  })
  it('accepts a 64-char id and a 4096-char path', () => {
    const v = { groups: [g({ id: 'x'.repeat(64), paths: [`/${'p'.repeat(4095)}`] })] }
    expect(parseGroups(v)).toEqual(v)
  })
  const bad: [string, unknown][] = [
    ['51 groups', { groups: many(51) }],
    ['2001 paths', { groups: [g({ paths: Array.from({ length: 2001 }, (_, i) => `/p${i}`) })] }],
    ['empty name', { groups: [g({ name: '' })] }],
    ['61-char name', { groups: [g({ name: 'x'.repeat(61) })] }],
    ['duplicate name', { groups: [g(), g({ id: 'b', name: 'alpha', paths: [] })] }],
    ['unknown icon', { groups: [g({ icon: 'nope' })] }],
    ['unknown colour', { groups: [g({ color: 'pink' })] }],
    ['relative path', { groups: [g({ paths: ['rel'] })] }],
    ['duplicate path', { groups: [g({ paths: ['/a', '/a'] })] }],
    ['duplicate id', { groups: [g(), g({ name: 'B', paths: [] })] }],
    ['missing field', { groups: [{ id: 'a', name: 'A', icon: 'bug', color: 'red', paths: [] }] }],
    ['empty id', { groups: [g({ id: '' })] }],
    ['65-char id', { groups: [g({ id: 'x'.repeat(65) })] }],
    ['4097-char path', { groups: [g({ paths: [`/${'p'.repeat(4096)}`] })] }],
    ['not an object', null]
  ]
  for (const [label, v] of bad) {
    it(`throws on ${label}`, () => {
      expect(() => parseGroups(v)).toThrow('Groupes invalides')
    })
  }
  it('rejects too many paths before reading any of them', () => {
    // Reading an element would throw another error: the length alone must be enough.
    const unread = (n: number): string[] => {
      const paths = Array.from({ length: n }, (_, i) => `/q${i}`)
      Object.defineProperty(paths, 0, { get: () => { throw new Error('read') } })
      return paths
    }
    expect(() => parseGroups({ groups: [g({ paths: unread(2001) })] })).toThrow('Groupes invalides')
    const first = Array.from({ length: 1500 }, (_, i) => `/p${i}`)
    expect(() => parseGroups({ groups: [g({ paths: first }), g({ id: 'b', name: 'B', paths: unread(501) })] })).toThrow('Groupes invalides')
  })
})
