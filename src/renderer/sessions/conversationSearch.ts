import type { TranscriptItem } from './transcript'

const foldChar = (c: string): string => c.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()

/**
 * The text without case or accents, with `origin[i]` the index in `text` of folded character `i`
 * (and `origin[folded.length] === text.length`). Folded one character at a time, so offsets stay
 * right whatever the text's normalization.
 */
export function foldWithMap(text: string): { folded: string; origin: number[] } {
  let folded = ''
  const origin: number[] = []
  let i = 0
  for (const c of text) {
    const f = foldChar(c)
    for (let k = 0; k < f.length; k++) origin.push(i)
    folded += f
    i += c.length
  }
  origin.push(text.length)
  return { folded, origin }
}

/** Where `query` occurs in `text`, ignoring case and accents, as `[start, end)` offsets of `text`. */
export function matchRanges(text: string, query: string): [number, number][] {
  const q = foldWithMap(query.trim()).folded
  if (!q) return []
  const { folded, origin } = foldWithMap(text)
  const ranges: [number, number][] = []
  for (let s = folded.indexOf(q); s !== -1; s = folded.indexOf(q, s + q.length)) {
    ranges.push([origin[s], origin[s + q.length]])
  }
  return ranges
}

/** One occurrence: the transcript row, and its rank within that row. */
export interface ConversationMatch { index: number; nth: number }

/** Every occurrence of `query` in the conversation's messages, tools and notices left out. */
export function findMatches(items: TranscriptItem[], query: string): ConversationMatch[] {
  if (!query.trim()) return []
  return items.flatMap((item, index) =>
    item.kind === 'user' || item.kind === 'assistant'
      ? matchRanges(item.text, query).map((_, nth) => ({ index, nth }))
      : [])
}

/**
 * The node and local offset of `offset` in text split into nodes of `lengths`. An offset at a
 * boundary stays at the end of the node before, so a range never ends at the start of a node.
 */
export function locate(lengths: number[], offset: number): [number, number] {
  let rest = offset
  for (let n = 0; n < lengths.length; n++) {
    if (rest <= lengths[n]) return [n, rest]
    rest -= lengths[n]
  }
  const last = lengths.length - 1
  return [last, lengths[last] ?? 0]
}
