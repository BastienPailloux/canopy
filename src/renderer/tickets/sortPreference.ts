import { DEFAULT_SORT, SORT_KEYS, type Sort } from './listModel'

const KEY = 'canopy.ticketSort'

/** The sort the tickets list opens with: the last one chosen, priority first until then. */
export function preferredSort(): Sort {
  try {
    const v: unknown = JSON.parse(localStorage.getItem(KEY) ?? 'null')
    if (v && typeof v === 'object') {
      const { key, dir } = v as Record<string, unknown>
      if (SORT_KEYS.includes(key as Sort['key']) && (dir === 'asc' || dir === 'desc')) return { key: key as Sort['key'], dir }
    }
  } catch { /* unreadable: the default */ }
  return DEFAULT_SORT
}

export function rememberSort(sort: Sort): void {
  try { localStorage.setItem(KEY, JSON.stringify(sort)) } catch { /* not saved: the next opening uses the previous sort */ }
}
