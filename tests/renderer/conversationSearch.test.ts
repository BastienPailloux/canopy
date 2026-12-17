import { describe, expect, it } from 'vitest'
import { findMatches, foldWithMap, locate, matchRanges } from '../../src/renderer/sessions/conversationSearch'
import type { TranscriptItem } from '../../src/renderer/sessions/transcript'

describe('foldWithMap', () => {
  it('maps each folded character back to the original text', () => {
    expect(foldWithMap('Été')).toEqual({ folded: 'ete', origin: [0, 1, 2, 3] })
  })

  it('keeps offsets right when the text is already decomposed', () => {
    const { folded, origin } = foldWithMap('ét')
    expect(folded).toBe('et')
    expect(origin).toEqual([0, 2, 3])
  })
})

describe('matchRanges', () => {
  it('ignores case and accents', () => {
    expect(matchRanges('Réponse REPONSE', 'reponse')).toEqual([[0, 7], [8, 15]])
  })

  it('returns original offsets for decomposed text', () => {
    expect(matchRanges('été', 'ete')).toEqual([[0, 4]])
  })

  it('does not overlap', () => {
    expect(matchRanges('aaaa', 'aa')).toEqual([[0, 2], [2, 4]])
  })

  it('finds nothing for a blank query', () => {
    expect(matchRanges('a b', '  ')).toEqual([])
  })
})

describe('findMatches', () => {
  const items: TranscriptItem[] = [
    { kind: 'user', text: 'chat et chat', images: [] },
    { kind: 'tool', id: 't', name: 'Bash', input: { command: 'chat' }, running: false },
    { kind: 'notice', text: 'chat' },
    { kind: 'assistant', text: 'Un **Chat**', streaming: false }
  ]

  it('searches only messages, numbered within each row', () => {
    expect(findMatches(items, 'chat')).toEqual([{ index: 0, nth: 0 }, { index: 0, nth: 1 }, { index: 3, nth: 0 }])
  })

  it('finds nothing for a blank query', () => {
    expect(findMatches(items, '  ')).toEqual([])
  })
})

describe('locate', () => {
  it('keeps an offset at a boundary in the node before', () => {
    expect(locate([3, 4], 3)).toEqual([0, 3])
  })

  it('moves past the boundary into the next node', () => {
    expect(locate([3, 4], 4)).toEqual([1, 1])
  })

  it('clamps past the end to the last node', () => {
    expect(locate([3, 4], 9)).toEqual([1, 4])
  })
})
