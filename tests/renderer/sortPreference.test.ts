import { beforeEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_SORT } from '../../src/renderer/tickets/listModel'
import { preferredSort, rememberSort } from '../../src/renderer/tickets/sortPreference'

let storage: Map<string, string>

beforeEach(() => {
  storage = new Map()
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => storage.get(k) ?? null,
    setItem: (k: string, v: string) => { storage.set(k, v) }
  })
})

describe('preferredSort', () => {
  it('is the default when nothing was chosen yet', () => {
    expect(preferredSort()).toEqual(DEFAULT_SORT)
  })

  it('is the last sort chosen', () => {
    rememberSort({ key: 'title', dir: 'asc' })
    expect(preferredSort()).toEqual({ key: 'title', dir: 'asc' })
  })

  it('falls back to the default on an invalid stored value', () => {
    for (const v of ['{', '{"key":"cycle","dir":"asc"}', '{"key":"id","dir":"up"}', 'null', '"id"']) {
      storage.set('canopy.ticketSort', v)
      expect(preferredSort()).toEqual(DEFAULT_SORT)
    }
  })

  it('survives a storage that throws', () => {
    vi.stubGlobal('localStorage', {
      getItem: () => { throw new Error('blocked') },
      setItem: () => { throw new Error('blocked') }
    })
    expect(preferredSort()).toEqual(DEFAULT_SORT)
    expect(() => rememberSort({ key: 'id', dir: 'asc' })).not.toThrow()
  })
})
