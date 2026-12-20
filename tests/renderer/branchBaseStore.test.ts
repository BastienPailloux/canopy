import { beforeEach, expect, test, vi } from 'vitest'
import { answerFor, branchBaseOf, ensureBranchBase, resetBranchBases, useBranchBases } from '../../src/renderer/code/branchBaseStore'

const branchBase = vi.fn()
beforeEach(() => {
  resetBranchBases()
  branchBase.mockReset()
  ;(globalThis as unknown as { window: unknown }).window = { canopy: { branchBase } }
})
const settle = (): Promise<void> => new Promise((r) => setTimeout(r))

test('one IPC call per key; a lost base is served to a second consumer', async () => {
  branchBase.mockResolvedValueOnce({ lost: 'feat/gone' }).mockResolvedValue(null)
  ensureBranchBase('/w', 'feat/a')
  ensureBranchBase('/w', 'feat/a')
  await settle()
  ensureBranchBase('/w', 'feat/a')
  expect(branchBase).toHaveBeenCalledTimes(1)
  expect(answerFor(useBranchBases.getState().answers, '/w', 'feat/a')).toEqual({ base: null, lost: 'feat/gone' })
})

test('a new branch label asks again, and a failure is retried', async () => {
  branchBase.mockRejectedValueOnce(new Error('x')).mockResolvedValue({ base: 'feat/p' })
  ensureBranchBase('/w', 'feat/a')
  await settle()
  ensureBranchBase('/w', 'feat/a')
  await settle()
  expect(answerFor(useBranchBases.getState().answers, '/w', 'feat/a').base).toBe('feat/p')
  ensureBranchBase('/w', 'feat/b')
  expect(branchBase).toHaveBeenCalledTimes(3)
})

test('branchBaseOf waits for the answer, shares the call in flight, and gives null on failure', async () => {
  branchBase.mockResolvedValueOnce({ base: 'feat/p' })
  ensureBranchBase('/w', 'feat/a')
  expect(await branchBaseOf('/w', 'feat/a')).toBe('feat/p')
  expect(await branchBaseOf('/w', 'feat/a')).toBe('feat/p')
  expect(branchBase).toHaveBeenCalledTimes(1)
  branchBase.mockRejectedValueOnce(new Error('x'))
  expect(await branchBaseOf('/w', 'feat/b')).toBeNull()
})
