import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { CanopyApi } from '../../src/shared/api'
import type { Worktree } from '../../src/shared/types'
import type { Workflow } from '../../src/shared/workflows'
import { resetBranchBases } from '../../src/renderer/code/branchBaseStore'
import { ensureTab, setDraftText, useSessions, type SessionTab } from '../../src/renderer/sessions/sessionStore'
import { launchWorkflow, launchWorkflowAt } from '../../src/renderer/sessions/workflowLaunch'
import { useApp } from '../../src/renderer/store'

const REPO = '/r'
const CWD = '/r/.worktrees/x'
const TRUSTED = { trusted: true, configHash: 'h', hooks: [], mcpServers: [], allowRules: [], apiKeyHelper: [], statusLine: [], env: [], settingsKeys: [], unknownFiles: [] }
const wf = (over: Partial<Workflow> = {}): Workflow => ({ id: 'w', name: 'Relire', prompt: 'Relis {branch}', target: 'current', mode: 'session', scope: { kind: 'all' }, ...over })

let api: Record<string, ReturnType<typeof vi.fn>>
const tabs = (): SessionTab[] => Object.values(useSessions.getState().tabs)
const active = (): SessionTab => useSessions.getState().tabs[useSessions.getState().active[CWD]]

beforeEach(() => {
  resetBranchBases()
  vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => undefined })
  useSessions.setState({ tabs: {}, active: {}, permissions: [], summaries: {}, trustPrompt: null, focusRequest: null, captureDialog: null, captureError: null })
  useApp.setState({ view: 'code', repo: REPO, worktree: CWD, worktrees: [{ path: CWD, branch: 'feat/x', head: 'a', isMain: false } as Worktree] })
  api = {
    branchBase: vi.fn(async () => null),
    defaultBase: vi.fn(async () => ({ name: 'develop', ref: 'origin/develop' })),
    linearLinks: vi.fn(async () => ({})),
    listTickets: vi.fn(async () => []),
    prFind: vi.fn(async () => null),
    repoTrust: vi.fn(async () => TRUSTED),
    startSession: vi.fn(async () => 'local-1'),
    sendToSession: vi.fn(async () => undefined),
    setSessionMode: vi.fn(async () => undefined),
    sessionCommands: vi.fn(async () => []),
    sessionModels: vi.fn(async () => []),
    workflows: vi.fn(async () => [])
  }
  vi.stubGlobal('window', { canopy: api as unknown as CanopyApi })
})

describe('launchWorkflow', () => {
  it('`current` sends the rendered prompt in the selected session and shows the Sessions screen', async () => {
    ensureTab(CWD)
    const id = active().id
    setDraftText(id, 'brouillon')
    await launchWorkflow(wf(), CWD)
    expect(api.startSession).toHaveBeenCalledWith(CWD, expect.objectContaining({ content: { text: 'Relis feat/x' } }))
    expect(tabs()).toHaveLength(1)
    expect(active().draft.text).toBe('brouillon')
    expect(active().transcript.items.at(-1)).toMatchObject({ workflow: 'Relire' })
    expect(useApp.getState().view).toBe('sessions')
  })

  it('`current` goes to the tab it was launched from, when given', async () => {
    ensureTab(CWD)
    const from = active().id
    useSessions.setState((s) => ({ tabs: { ...s.tabs, [from]: { ...s.tabs[from], localId: 'local-9', state: 'running' } } }))
    await launchWorkflow(wf(), CWD, { tabId: from })
    expect(api.sendToSession).toHaveBeenCalledWith('local-9', { text: 'Relis feat/x' })
  })

  it('`new` opens a session in the worktree with the workflow\'s mode', async () => {
    ensureTab(CWD)
    const before = active().id
    await launchWorkflow(wf({ target: 'new', mode: 'plan' }), CWD)
    expect(tabs()).toHaveLength(2)
    expect(active().id).not.toBe(before)
    expect(active().mode).toBe('plan')
    expect(api.startSession).toHaveBeenCalledWith(CWD, expect.objectContaining({ mode: 'plan' }))
  })

  it('names the base of a stacked branch and adds the merge guard', async () => {
    api.branchBase.mockResolvedValue({ base: 'feat/parent' })
    await launchWorkflow(wf({ prompt: 'Merge vers {base}' }), CWD)
    const sent = (api.startSession.mock.calls[0][1] as { content: { text: string } }).content.text
    expect(sent.startsWith('Merge vers feat/parent\n\n')).toBe(true)
    expect(sent).toContain('uniquement vers feat/parent')
  })

  it('sends nothing and says why when a value is missing', async () => {
    await launchWorkflow(wf({ prompt: 'Relis {pr}' }), CWD)
    expect(api.startSession).not.toHaveBeenCalled()
    expect(active().error).toContain('Workflow « Relire » non lancé')
    expect(active().error).toContain('{pr}')
  })

  it('never launches a workflow outside the current repo\'s scope', async () => {
    await launchWorkflow(wf({ scope: { kind: 'repos', roots: ['/other'] } }), CWD)
    expect(api.startSession).not.toHaveBeenCalled()
  })
})

describe('launchWorkflowAt', () => {
  it('launches the n-th workflow of the repo\'s scope, skipping the others', async () => {
    api.workflows.mockResolvedValue([wf({ id: 'o', name: 'Ailleurs', scope: { kind: 'repos', roots: ['/other'] } }), wf({ id: 'a', name: 'Un' }), wf({ id: 'b', name: 'Deux', prompt: 'Deux' })])
    await launchWorkflowAt(2, CWD)
    expect(api.startSession).toHaveBeenCalledWith(CWD, expect.objectContaining({ content: { text: 'Deux' } }))
  })

  it('sends nothing past the end of the list, and says so', async () => {
    api.workflows.mockResolvedValue([wf()])
    await launchWorkflowAt(3, CWD)
    expect(api.startSession).not.toHaveBeenCalled()
    expect(active().error).toBe('Aucun workflow n° 3 pour ce dépôt : ⌥⌘3 lance le 3e de la liste des réglages.')
    expect(useApp.getState().view).toBe('sessions')
  })

  it('says why when the list cannot be read', async () => {
    api.workflows.mockRejectedValue(new Error('disque plein'))
    await launchWorkflowAt(1, CWD)
    expect(active().error).toBe('Workflows illisibles : disque plein')
  })
})
