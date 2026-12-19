import type { SlashCommand } from '@anthropic-ai/claude-agent-sdk'
import type { PrSummary } from '../../../shared/pr'
import { MAX_WORKFLOW_NAME, missingCommands, promptCommands, WORKFLOW_VARIABLES, type Workflow, type WorkflowContext } from '../../../shared/workflows'
import { filterCommands } from '../../sessions/completion'

/** What « Nouveau workflow » starts from: nothing typed yet. */
export const blankWorkflow = (id: string): Workflow => ({ id, name: '', prompt: '', target: 'current', mode: 'session', scope: { kind: 'all' } })

const scopeKey = (w: Workflow): string => (w.scope.kind === 'all' ? '*' : JSON.stringify(w.scope.roots))

/** Whether the editor holds anything not saved. */
export function sameWorkflow(a: Workflow, b: Workflow): boolean {
  return a.id === b.id && a.name === b.name && a.prompt === b.prompt && a.target === b.target && a.mode === b.mode && scopeKey(a) === scopeKey(b)
}

/** A copy under `id`, named « X (copie) », « X (copie 2) »… as no other workflow is. */
export function duplicateOf(w: Workflow, id: string, names: readonly string[]): Workflow {
  for (let n = 1; ; n++) {
    const suffix = n === 1 ? ' (copie)' : ` (copie ${n})`
    const name = w.name.slice(0, MAX_WORKFLOW_NAME - suffix.length) + suffix
    if (!names.includes(name)) return { ...w, id, name }
  }
}

/** The order with `id` one place up (-1) or down (1); null when it is already at that end. */
export function moveWorkflow(ids: readonly string[], id: string, delta: -1 | 1): string[] | null {
  const at = ids.indexOf(id)
  const to = at + delta
  if (at === -1 || to < 0 || to >= ids.length) return null
  const next = [...ids]
  next[at] = ids[to]
  next[to] = id
  return next
}

export interface PromptTrigger {
  kind: 'command' | 'variable'
  query: string
  /** Position of the `/` or `{`. */
  start: number
}

/** The `/command` or `{variable}` being typed at the caret. Unlike the composer, a command may come anywhere in a prompt. */
export function findPromptTrigger(text: string, caret: number): PromptTrigger | null {
  const before = text.slice(0, caret)
  // The delimiters of `promptCommands`: a command completed here is one the warnings check.
  const command = /(?:^|[\s(«"'`])\/([\w:-]*)$/.exec(before)
  if (command) return { kind: 'command', query: command[1], start: caret - command[1].length - 1 }
  const variable = /\{(\w*)$/.exec(before)
  if (variable) return { kind: 'variable', query: variable[1], start: caret - variable[1].length - 1 }
  return null
}

export interface PromptSuggestion { value: string; detail: string }

const VARIABLE_DETAILS: Record<typeof WORKFLOW_VARIABLES[number], string> = {
  branch: 'Branche du worktree',
  base: 'Branche de base',
  ticket: 'Ticket lié à la branche',
  pr: 'PR ouverte de la branche'
}

export function promptSuggestions(t: PromptTrigger | null, commands: SlashCommand[]): PromptSuggestion[] {
  if (t?.kind === 'command') return filterCommands(commands, t.query).map((c) => ({ value: `/${c.name}`, detail: c.description }))
  if (t?.kind === 'variable') {
    const q = t.query.toLowerCase()
    return WORKFLOW_VARIABLES.filter((v) => v.startsWith(q)).map((v) => ({ value: `{${v}}`, detail: VARIABLE_DETAILS[v] }))
  }
  return []
}

/** `text` with the token replaced by `value`, and where the caret goes. A variable takes the `}` already typed after it. */
export function applyPromptCompletion(text: string, caret: number, t: PromptTrigger, value: string): { text: string; caret: number } {
  let rest = text.slice(caret)
  if (t.kind === 'variable') {
    if (rest.startsWith('}')) rest = rest.slice(1)
    return { text: text.slice(0, t.start) + value + rest, caret: t.start + value.length }
  }
  const inserted = /^\s/.test(rest) ? value : `${value} `
  // Right after the command when a space was already there, else after the one added.
  return { text: text.slice(0, t.start) + inserted + rest, caret: t.start + inserted.length }
}

/**
 * The commands of the sessions running in `cwd`, each once. Only a running process lists them: null when none has,
 * the prompt's commands cannot be checked then.
 */
export function knownCommands(tabs: readonly { cwd: string; localId?: string; commands: SlashCommand[] }[], cwd: string): SlashCommand[] | null {
  const seen = new Map<string, SlashCommand>()
  for (const t of tabs) {
    if (t.cwd !== cwd || !t.localId) continue
    for (const c of t.commands) if (!seen.has(c.name)) seen.set(c.name, c)
  }
  return seen.size === 0 ? null : [...seen.values()]
}

/** Non-blocking warnings on the commands `prompt` cites, against those of the worktree (`null`: unknown). */
export function commandWarnings(prompt: string, known: readonly string[] | null): string[] {
  if (known === null) return promptCommands(prompt).length > 0 ? ['Les /commandes ne sont vérifiées qu’avec une session ouverte dans ce worktree.'] : []
  return missingCommands(prompt, known).map((c) => `/${c} introuvable dans ce worktree`)
}

/** The launch context of a worktree. A merged or closed PR is none: `{pr}` names the PR being worked on. */
export function contextFor(o: { branch: string | null; base: string | null; ticket: WorkflowContext['ticket']; pr: PrSummary | null }): WorkflowContext {
  const open = o.pr && (o.pr.state === 'open' || o.pr.state === 'draft') ? { number: o.pr.number, url: o.pr.url } : null
  return { branch: o.branch, base: o.base, ticket: o.ticket, pr: open }
}
