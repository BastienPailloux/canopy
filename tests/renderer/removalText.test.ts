import { expect, test } from 'vitest'
import { removalWarnings } from '../../src/renderer/shell/removalText'

const NONE = { dirty: 0, unpushed: 0, ignored: [] as string[], sessions: 0, terminals: 0 }

test('nothing at stake says nothing', () => {
  expect(removalWarnings(NONE, 'feat/a')).toEqual([])
})

test('uncommitted files are lost', () => {
  expect(removalWarnings({ ...NONE, dirty: 1 }, 'feat/a')).toEqual(['1 fichier non commité sera perdu.'])
  expect(removalWarnings({ ...NONE, dirty: 2 }, 'feat/a')).toEqual(['2 fichiers non commités seront perdus.'])
})

test('unpushed commits stay on the branch: they are not lost', () => {
  const [text] = removalWarnings({ ...NONE, unpushed: 2 }, 'feat/a')
  expect(text).toBe('2 commits non poussés restent sur la branche feat/a, sans être sur le remote.')
  expect(text).not.toContain('perdu')
})

test('live sessions and terminals are stopped', () => {
  expect(removalWarnings({ ...NONE, sessions: 1, terminals: 2 }, 'feat/a')).toEqual(['1 session Claude et 2 terminaux actifs seront arrêtés.'])
  expect(removalWarnings({ ...NONE, sessions: 2 }, 'feat/a')).toEqual(['2 sessions Claude seront arrêtées.'])
  expect(removalWarnings({ ...NONE, terminals: 1 }, 'feat/a')).toEqual(['1 terminal actif sera arrêté.'])
})

test('unsaved buffers and unsent messages are lost', () => {
  expect(removalWarnings(NONE, 'feat/a', { buffers: 2, messages: 1 })).toEqual(['2 fichiers non enregistrés et 1 brouillon de message seront perdus.'])
  expect(removalWarnings(NONE, 'feat/a', { buffers: 1, messages: 0 })).toEqual(['1 fichier non enregistré sera perdu.'])
  expect(removalWarnings(NONE, 'feat/a', { buffers: 0, messages: 2 })).toEqual(['2 brouillons de message seront perdus.'])
})

test('on a detached HEAD, commits on no branch are lost, with a way out', () => {
  const [text] = removalWarnings({ ...NONE, unpushed: 2 }, null)
  expect(text).toBe("2 commits ne sont sur aucune branche et seront perdus. Crée d'abord une branche pour les garder.")
  expect(removalWarnings({ ...NONE, unpushed: 1 }, null)[0]).toContain("1 commit n'est sur aucune branche")
  expect(removalWarnings(NONE, null)).toEqual([])
})

test('files git ignores are deleted with the worktree: named, at most three', () => {
  expect(removalWarnings({ ...NONE, ignored: ['.env.local'] }, 'feat/a')).toEqual(['1 fichier ignoré par git sera perdu : .env.local.'])
  expect(removalWarnings({ ...NONE, ignored: ['.env.local', 'data.db'] }, 'feat/a')).toEqual(['2 fichiers ignorés par git seront perdus : .env.local, data.db.'])
  expect(removalWarnings({ ...NONE, ignored: ['a', 'b', 'c', 'd'] }, 'feat/a')).toEqual(['4 fichiers ignorés par git seront perdus : a, b, c…'])
})

test('a branch deleted with the worktree takes its unpushed commits along', () => {
  expect(removalWarnings({ ...NONE, unpushed: 2 }, 'pr/91-x', undefined, { deletesBranch: true }))
    .toEqual(['2 commits non poussés seront perdus avec la branche pr/91-x, supprimée avec le worktree.'])
  expect(removalWarnings({ ...NONE, unpushed: 1 }, 'pr/91-x', undefined, { deletesBranch: true }))
    .toEqual(['1 commit non poussé sera perdu avec la branche pr/91-x, supprimée avec le worktree.'])
})
