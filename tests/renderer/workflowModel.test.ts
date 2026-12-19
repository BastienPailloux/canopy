import { describe, expect, it } from 'vitest'
import type { Workflow } from '../../src/shared/workflows'
import {
  applyPromptCompletion, blankWorkflow, commandWarnings, contextFor, duplicateOf, findPromptTrigger, knownCommands, moveWorkflow,
  promptSuggestions, sameWorkflow
} from '../../src/renderer/shell/settings/workflowModel'

const wf = (over: Partial<Workflow> = {}): Workflow => ({
  id: 'w1', name: 'Relire', prompt: 'Relis {branch}', target: 'current', mode: 'session', scope: { kind: 'all' }, ...over
})

describe('blankWorkflow and sameWorkflow', () => {
  it('a blank workflow is the same as another blank one, not once typed in', () => {
    expect(sameWorkflow(blankWorkflow('a'), blankWorkflow('a'))).toBe(true)
    expect(sameWorkflow(blankWorkflow('a'), { ...blankWorkflow('a'), name: 'x' })).toBe(false)
  })

  it('compares every field, the scope roots included', () => {
    const repos = wf({ scope: { kind: 'repos', roots: ['/a'] } })
    expect(sameWorkflow(repos, wf({ scope: { kind: 'repos', roots: ['/a'] } }))).toBe(true)
    expect(sameWorkflow(repos, wf({ scope: { kind: 'repos', roots: ['/b'] } }))).toBe(false)
    expect(sameWorkflow(wf(), wf({ mode: 'plan' }))).toBe(false)
    expect(sameWorkflow(wf(), wf({ target: 'new' }))).toBe(false)
  })
})

describe('duplicateOf', () => {
  it('copies under a new id and a name not taken', () => {
    const copy = duplicateOf(wf(), 'w2', ['Relire', 'Relire (copie)'])
    expect(copy).toEqual({ ...wf(), id: 'w2', name: 'Relire (copie 2)' })
  })

  it('keeps the name within the limit', () => {
    expect(duplicateOf(wf({ name: 'x'.repeat(60) }), 'w2', []).name).toHaveLength(60)
  })
})

describe('moveWorkflow', () => {
  it('moves one place up or down, null past an end', () => {
    expect(moveWorkflow(['a', 'b', 'c'], 'b', -1)).toEqual(['b', 'a', 'c'])
    expect(moveWorkflow(['a', 'b', 'c'], 'b', 1)).toEqual(['a', 'c', 'b'])
    expect(moveWorkflow(['a', 'b'], 'a', -1)).toBeNull()
    expect(moveWorkflow(['a', 'b'], 'b', 1)).toBeNull()
  })
})

describe('prompt completion', () => {
  it('a /command anywhere after a space or a line start', () => {
    expect(findPromptTrigger('Lance /pr', 9)).toEqual({ kind: 'command', query: 'pr', start: 6 })
    expect(findPromptTrigger('a\n/re', 5)).toEqual({ kind: 'command', query: 're', start: 2 })
    expect(findPromptTrigger('src/re', 6)).toBeNull()
    expect(findPromptTrigger('Lance `/pr', 10)).toEqual({ kind: 'command', query: 'pr', start: 7 })
    // The same delimiters as the scan of the cited commands: what is completed is also checked.
    for (const open of ['(', '«', '"', "'"]) expect(findPromptTrigger(`a ${open}/pr`, 6)).toEqual({ kind: 'command', query: 'pr', start: 3 })
  })

  it('a {variable} being typed', () => {
    expect(findPromptTrigger('Sur {br', 7)).toEqual({ kind: 'variable', query: 'br', start: 4 })
    expect(findPromptTrigger('Sur {branch} ', 13)).toBeNull()
  })

  it('suggests commands of the worktree and the four variables', () => {
    const commands = [{ name: 'prdesc', description: 'Décrit la PR', argumentHint: '' }, { name: 'review', description: '', argumentHint: '' }]
    expect(promptSuggestions({ kind: 'command', query: 'pr', start: 0 }, commands).map((s) => s.value)).toEqual(['/prdesc'])
    expect(promptSuggestions({ kind: 'variable', query: '', start: 0 }, []).map((s) => s.value)).toEqual(['{branch}', '{base}', '{ticket}', '{pr}'])
    expect(promptSuggestions({ kind: 'variable', query: 'b', start: 0 }, []).map((s) => s.value)).toEqual(['{branch}', '{base}'])
  })

  it('a command gets a space after it, a variable eats the brace already typed', () => {
    expect(applyPromptCompletion('Lance /pr', 9, { kind: 'command', query: 'pr', start: 6 }, '/prdesc')).toEqual({ text: 'Lance /prdesc ', caret: 14 })
    expect(applyPromptCompletion('Lance /pr contre', 9, { kind: 'command', query: 'pr', start: 6 }, '/prdesc')).toEqual({ text: 'Lance /prdesc contre', caret: 13 })
    expect(applyPromptCompletion('Sur {br}.', 7, { kind: 'variable', query: 'br', start: 4 }, '{branch}')).toEqual({ text: 'Sur {branch}.', caret: 12 })
    expect(applyPromptCompletion('Sur {br', 7, { kind: 'variable', query: 'br', start: 4 }, '{branch}')).toEqual({ text: 'Sur {branch}', caret: 12 })
  })
})

describe('knownCommands', () => {
  const tab = (cwd: string, localId: string | undefined, names: string[]): { cwd: string; localId?: string; commands: { name: string; description: string; argumentHint: string }[] } =>
    ({ cwd, localId, commands: names.map((name) => ({ name, description: '', argumentHint: '' })) })

  it('the commands of the sessions running in the worktree, each once', () => {
    const tabs = [tab('/w', 'l1', ['review', 'compact']), tab('/w', 'l2', ['review', 'prdesc']), tab('/other', 'l3', ['x'])]
    expect(knownCommands(tabs, '/w')?.map((c) => c.name)).toEqual(['review', 'compact', 'prdesc'])
  })

  it('keeps the sessions\' own command objects: a shallow compare tells a new list from a re-render', () => {
    const tabs = [tab('/w', 'l1', ['review'])]
    expect(knownCommands(tabs, '/w')?.[0]).toBe(tabs[0].commands[0])
  })

  it('null while no session there has listed any: nothing to check against', () => {
    expect(knownCommands([tab('/w', undefined, []), tab('/w', 'l1', [])], '/w')).toBeNull()
    expect(knownCommands([], '/w')).toBeNull()
  })
})

describe('commandWarnings', () => {
  it('names each missing command', () => {
    expect(commandWarnings('Lance /prdesc et /review', ['review'])).toEqual(['/prdesc introuvable dans ce worktree'])
  })

  it('says commands cannot be checked without a session', () => {
    expect(commandWarnings('Lance /prdesc', null)).toEqual(['Les /commandes ne sont vérifiées qu’avec une session ouverte dans ce worktree.'])
    expect(commandWarnings('Sans commande', null)).toEqual([])
  })
})

describe('contextFor', () => {
  const pr = { number: 12, state: 'open' as const, title: 'T', url: 'https://github.com/o/r/pull/12' }

  it('takes the branch, base, linked ticket and open PR', () => {
    expect(contextFor({ branch: 'feat/x', base: 'develop', ticket: { key: 'CAN-31', title: 'Écran' }, pr })).toEqual({
      branch: 'feat/x', base: 'develop', ticket: { key: 'CAN-31', title: 'Écran' }, pr: { number: 12, url: pr.url }
    })
  })

  it('a merged or closed PR is no PR for {pr}', () => {
    expect(contextFor({ branch: 'feat/x', base: null, ticket: null, pr: { ...pr, state: 'merged' } }).pr).toBeNull()
    expect(contextFor({ branch: 'feat/x', base: null, ticket: null, pr: { ...pr, state: 'draft' } }).pr).toEqual({ number: 12, url: pr.url })
  })
})
