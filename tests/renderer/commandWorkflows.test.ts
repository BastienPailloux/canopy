import { expect, it } from 'vitest'
import { matchWorkflows } from '../../src/renderer/shell/commandWorkflows'
import type { Workflow } from '../../src/shared/workflows'

const wf = (id: string, name: string, scope: Workflow['scope'] = { kind: 'all' }): Workflow => ({ id, name, prompt: 'p', target: 'current', mode: 'session', scope })
const list = [wf('f', 'Finaliser le ticket'), wf('r', 'Relire la PR'), wf('o', 'Ailleurs', { kind: 'repos', roots: ['/other'] })]

it('finds workflows by name or by the word « workflow », without case or accents', () => {
  expect(matchWorkflows(list, '/r', 'finaliser').map((w) => w.id)).toEqual(['f'])
  expect(matchWorkflows(list, '/r', 'workflow').map((w) => w.id)).toEqual(['f', 'r'])
  expect(matchWorkflows(list, '/r', 'Workflow : relire').map((w) => w.id)).toEqual(['r'])
  expect(matchWorkflows(list, '/r', 'TICKÉT').map((w) => w.id)).toEqual(['f'])
})

it('offers nothing for an empty query, so that ⌘K then ↵ never sends a prompt', () => {
  expect(matchWorkflows(list, '/r', '  ')).toEqual([])
})

it('leaves out the workflows of other repos', () => {
  expect(matchWorkflows(list, '/r', 'ailleurs')).toEqual([])
  expect(matchWorkflows(list, '/other', 'ailleurs').map((w) => w.id)).toEqual(['o'])
})
