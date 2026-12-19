import { afterEach, describe, expect, it, vi } from 'vitest'
import { loadWorkflowContext } from '../../src/renderer/shell/settings/workflowContext'
import { EMPTY_LIST, useLinear } from '../../src/renderer/tickets/linearStore'

const ticket = (id: string, branch: string, title: string): unknown => ({ kind: 'ticket', ticket: { id, branch, title } })
const stub = (over: Record<string, unknown> = {}): void => {
  vi.stubGlobal('window', {
    canopy: {
      defaultBase: vi.fn(async () => ({ name: 'develop', ref: 'origin/develop' })),
      linearLinks: vi.fn(async () => ({})),
      listTickets: vi.fn(async () => [ticket('CAN-31', 'feat/x', 'Écran')]),
      linearIssue: vi.fn(async () => { throw new Error('non connecté') }),
      prFind: vi.fn(async () => ({ number: 7, state: 'open', title: 'T', url: 'https://github.com/o/r/pull/7' })),
      ...over
    }
  })
}

afterEach(() => { vi.unstubAllGlobals(); useLinear.setState({ list: EMPTY_LIST }) })

describe('loadWorkflowContext', () => {
  it('gathers branch, base, linked local ticket and open PR', async () => {
    stub()
    expect(await loadWorkflowContext('/r', { path: '/r/w', branch: 'feat/x' }, null)).toEqual({
      branch: 'feat/x', base: 'develop', ticket: { key: 'CAN-31', title: 'Écran' }, pr: { number: 7, url: 'https://github.com/o/r/pull/7' }
    })
  })

  it('the branch\'s own base (a stacked branch) wins over the default one, as for « Créer la PR »', async () => {
    stub()
    expect((await loadWorkflowContext('/r', { path: '/r/w', branch: 'feat/x' }, 'feat/parent')).base).toBe('feat/parent')
  })

  it('a Linear link comes first, its title from the issues already listed, else its id, with no call to Linear', async () => {
    const linearIssue = vi.fn(async () => ({ title: 'Détail' }))
    stub({ linearLinks: vi.fn(async () => ({ 'ENG-4': { branch: 'feat/x', worktree: '/r/w', base: 'develop' } })), linearIssue })
    expect((await loadWorkflowContext('/r', { path: '/r/w', branch: 'feat/x' }, null)).ticket).toEqual({ key: 'ENG-4', title: 'ENG-4' })
    useLinear.setState({ list: { ...EMPTY_LIST, issues: [{ id: 'ENG-4', title: 'Depuis la liste' } as never] } })
    expect((await loadWorkflowContext('/r', { path: '/r/w', branch: 'feat/x' }, null)).ticket).toEqual({ key: 'ENG-4', title: 'Depuis la liste' })
    expect(linearIssue).not.toHaveBeenCalled()
  })

  it('a detached HEAD has no ticket nor PR, and failing reads leave values unknown', async () => {
    stub()
    expect(await loadWorkflowContext('/r', { path: '/r/w', branch: null }, null)).toEqual({ branch: null, base: 'develop', ticket: null, pr: null })
    stub({ defaultBase: vi.fn(async () => { throw new Error('x') }), listTickets: vi.fn(async () => { throw new Error('x') }), prFind: vi.fn(async () => { throw new Error('gh') }) })
    expect(await loadWorkflowContext('/r', { path: '/r/w', branch: 'feat/x' }, null)).toEqual({ branch: 'feat/x', base: null, ticket: null, pr: null })
  })
})
