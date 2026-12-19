import { workflowsFor, type Workflow } from '../../shared/workflows'
import { workflowLabel } from '../sessions/pinnedPrompt'

const fold = (s: string): string => s.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase().replace(/\s+/g, ' ').trim()

/**
 * The workflows of `repo` whose entry holds the query, ignoring case and accents. None for an empty query: the bar then
 * holds nothing to run, and ↵ cannot send a prompt by mistake.
 */
export function matchWorkflows(list: readonly Workflow[], repo: string | null, query: string): Workflow[] {
  const q = fold(query)
  if (q === '') return []
  return workflowsFor(list, repo).filter((w) => fold(workflowLabel(w.name)).includes(q))
}
