import { expect, test } from 'vitest'
import { isViewerClaudeReply, type PrComment } from '../../src/shared/pr'

test('only the viewer\'s own signed comments show as Claude\'s', () => {
  const c = (login: string, body: string): PrComment => ({ id: 'x', databaseId: 1, author: { login, bot: false }, body, createdAt: '' })
  expect(isViewerClaudeReply(c('basti', 'Fixed.\n\n— Claude via Canopy'), 'basti')).toBe(true)
  // Anyone can type the signature: someone else's comment stays theirs.
  expect(isViewerClaudeReply(c('mallory', 'Fixed.\n\n— Claude via Canopy'), 'basti')).toBe(false)
  expect(isViewerClaudeReply(c('basti', 'Fixed. — Claude via Canopy'), 'basti')).toBe(false)
})
