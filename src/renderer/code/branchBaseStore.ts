import { create } from 'zustand'

export interface BranchBaseAnswer { base: string | null; lost: string | null }

const NONE: BranchBaseAnswer = { base: null, lost: null }

export const useBranchBases = create<{ answers: Record<string, BranchBaseAnswer> }>(() => ({ answers: {} }))

/** The calls made or in flight, by key. */
const asked = new Map<string, Promise<void>>()

export const branchBaseKey = (cwd: string, branch: string): string => `${cwd}\0${branch}`

/**
 * Asks main for the base of `branch` once per key: main reports a lost base only once, so the answer is kept for every view.
 * A failed read is forgotten so that the next consumer asks again.
 */
export function ensureBranchBase(cwd: string, branch: string): void {
  const key = branchBaseKey(cwd, branch)
  if (asked.has(key)) return
  asked.set(key, window.canopy.branchBase(cwd).then(
    (r) => useBranchBases.setState((s) => ({ answers: { ...s.answers, [key]: { base: r && 'base' in r ? r.base : null, lost: r && 'lost' in r ? r.lost : null } } })),
    () => { asked.delete(key) }
  ))
}

/** The base of `branch` once known, through the same cache: null when it has none or the read failed. */
export async function branchBaseOf(cwd: string, branch: string): Promise<string | null> {
  ensureBranchBase(cwd, branch)
  await asked.get(branchBaseKey(cwd, branch))
  return answerFor(useBranchBases.getState().answers, cwd, branch).base
}

export const answerFor = (answers: Record<string, BranchBaseAnswer>, cwd: string, branch: string): BranchBaseAnswer =>
  answers[branchBaseKey(cwd, branch)] ?? NONE

/** For tests. */
export function resetBranchBases(): void {
  asked.clear()
  useBranchBases.setState({ answers: {} })
}
