import type { CanopyApi } from '../../shared/api'
import type { AutoClosedEvent, CleanupOutcome, CleanupStep, PrDetail, PrState } from '../../shared/pr'
import { errorText, plural, type linkedTicket } from './mergeModel'

export interface AfterMergeDeps {
  api: Pick<CanopyApi, 'linearIssue' | 'linearTeamOptions' | 'linearSave' | 'patchTicket' | 'prCleanup' | 'prDeleteLocalBranch'>
  /** Shows the removal dialog of the worktree at `path`, with its risks: true once removed, false when cancelled. */
  confirmRemoval: (repo: string, path: string) => Promise<boolean>
}

export interface AfterMergeInput {
  /** The worktree of the PR's branch. */
  cwd: string
  /** Its main checkout: where tickets live and worktrees are removed from. */
  repo: string
  isMain: boolean
  /** A `PrDetail` from the tab; an auto-merge passes what main said GitHub merged. */
  pr: Pick<PrDetail, 'number' | 'head' | 'headOid'>
  /** « Supprimer la branche distante et le worktree après le merge » was checked. */
  cleanup: boolean
  ticket: ReturnType<typeof linkedTicket>
}


/** Moves the linked ticket to Done: a Linear issue by its status alone (never its description), a local one by its file. */
export async function ticketDone(t: NonNullable<AfterMergeInput['ticket']>, repo: string, api: AfterMergeDeps['api']): Promise<string> {
  try {
    if (t.source === 'local') {
      await api.patchTicket(repo, t.id, { status: 'done' })
      return `${t.id} passé en Done`
    }
    const issue = await api.linearIssue(t.id)
    if (issue.status.type === 'completed') return `${t.id} déjà en Done`
    const done = (await api.linearTeamOptions(issue.team.id)).statuses.find((s) => s.type === 'completed')
    if (!done) return `${t.id} non passé en Done : aucun statut terminé dans l'équipe ${issue.team.name}`
    const saved = await api.linearSave(t.id, { statusId: done.id })
    return saved.kind === 'pending' ? `${t.id} passera en Done dès que Linear répondra` : `${t.id} passé en Done`
  } catch (e) {
    return `${t.id} non passé en Done : ${errorText(e)}`
  }
}

const DONE: Partial<Record<CleanupStep['step'], string>> = {
  remote: 'Branche distante supprimée', local: 'Branche locale supprimée', update: 'Branche de base mise à jour'
}
const FAILED: Record<CleanupStep['step'], string> = {
  check: 'Nettoyage non fait', remote: 'Branche distante conservée', switch: 'Bascule impossible', local: 'Branche locale conservée', update: 'Base non mise à jour'
}

/** One line per step; `switchedTo`: the branch the worktree is now on. */
function stepLines(steps: CleanupStep[], switchedTo?: string): string[] {
  return steps.flatMap((s) => {
    if (!s.ok) {
      const prefix = FAILED[s.step]
      // Main's messages for these are whole sentences already.
      if (!s.message) return [prefix]
      return [s.step === 'local' || s.step === 'check' || s.message.startsWith(prefix) ? s.message : `${prefix} : ${s.message}`]
    }
    const done = s.step === 'switch' ? (switchedTo ? `Worktree basculé sur ${switchedTo}` : undefined) : DONE[s.step]
    return [done, s.message].filter((l): l is string => !!l)
  })
}

/** The lines of a cleanup that ended without asking anything. */
export function outcomeLines(outcome: Exclude<CleanupOutcome, { kind: 'proposeRemoval' }>): string[] {
  switch (outcome.kind) {
    case 'dirty':
      if (outcome.setAside) {
        const files = outcome.files > 0 ? `${plural(outcome.files, 'fichier', 'non commité')} et des` : 'Des'
        return [`${files} modifications mises de côté pour cette branche attendent : nettoyage local non fait`]
      }
      return [`${plural(outcome.files, 'fichier', 'non commité')} : nettoyage local non fait`]
    case 'switched':
      return stepLines(outcome.steps, outcome.branch)
    case 'failed':
      return stepLines(outcome.steps)
  }
}

/** The lines of what the merged-PR watch did to a worktree whose PR GitHub merged outside the tab. */
export function autoClosedLines(e: AutoClosedEvent): string[] {
  const r = e.result
  switch (r.kind) {
    case 'removed': return [...stepLines(r.steps), 'Worktree supprimé', ...stepLines([r.local])]
    case 'removeFailed': return [...stepLines(r.steps), `Worktree conservé : ${r.message}`]
    case 'ignored': {
      const shown = r.files.slice(0, 3).join(', ')
      const more = r.files.length > 3 ? ` et ${r.files.length - 3} autres` : ''
      return [...stepLines(r.steps), `Worktree conservé : fichiers ignorés par git qui seraient perdus (${shown}${more})`]
    }
    case 'ahead': return ['Worktree conservé : des commits ont été faits après le merge']
    default: return outcomeLines(r)
  }
}

/** Whether this window lists the worktree at `cwd`: only such a window moves the ticket, the others just refresh. */
export function shouldHandle(cwd: string, listed: string[]): boolean {
  return listed.includes(cwd)
}

/**
 * What follows a merge started from the tab: the linked ticket goes to Done, then, box checked, the cleanup of §10 runs
 * in main. With no branch to go back to, the worktree's removal dialog opens (never for the main checkout) and the
 * local branch goes only once the worktree is removed. Returns the lines of the « PR mergée » detail.
 */
export async function runAfterMerge(o: AfterMergeInput, deps: AfterMergeDeps): Promise<string[]> {
  const lines: string[] = []
  if (o.ticket) lines.push(await ticketDone(o.ticket, o.repo, deps.api))
  if (!o.cleanup) return [...lines, 'Branche et worktree conservés']

  let outcome
  try {
    outcome = await deps.api.prCleanup(o.cwd, { number: o.pr.number, branch: o.pr.head, headOid: o.pr.headOid })
  } catch (e) {
    return [...lines, `Nettoyage impossible : ${errorText(e)}`]
  }
  switch (outcome.kind) {
    case 'dirty':
    case 'switched':
    case 'failed':
      return [...lines, ...outcomeLines(outcome)]
    case 'proposeRemoval': {
      lines.push(...stepLines(outcome.steps))
      // Main never proposes it for the main checkout; this guards it all the same.
      if (o.isMain) return [...lines, 'Le checkout principal est conservé']
      let removed: boolean
      try {
        removed = await deps.confirmRemoval(o.repo, o.cwd)
      } catch (e) {
        return [...lines, `Worktree conservé : ${errorText(e)}`]
      }
      if (!removed) return [...lines, 'Worktree et branche locale conservés']
      lines.push('Worktree supprimé')
      const step = await deps.api.prDeleteLocalBranch(o.repo, o.pr.head)
        .catch((e: unknown): CleanupStep => ({ step: 'local', ok: false, message: errorText(e) }))
      return [...lines, ...stepLines([step])]
    }
  }
}

/**
 * Sends the merge, then finishes it only once the refreshed PR says it is merged: gh exits 0 for a PR a merge queue
 * took, still open. `merge`: false when gh refused it; `state`: the PR's state as refreshed after it, undefined when
 * the refresh failed. Not seen merged: `watch` hands it to the auto-merge watch, which finishes it once GitHub merges.
 */
export async function mergeThenFinish(o: {
  merge: () => Promise<boolean>; state: () => PrState | undefined; finish: () => Promise<void>; watch: () => Promise<void>
}): Promise<'merged' | 'queued' | 'failed'> {
  if (!(await o.merge())) return 'failed'
  if (o.state() !== 'merged') {
    await o.watch()
    return 'queued'
  }
  await o.finish()
  return 'merged'
}
