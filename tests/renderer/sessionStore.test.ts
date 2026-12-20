import type { SessionMessage } from '@anthropic-ai/claude-agent-sdk'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { CanopyApi } from '../../src/shared/api'
import type { SessionSummary } from '../../src/shared/types'
import { useApp } from '../../src/renderer/store'
import {
  answerPermission, askClaude, confirmLaunchTrust, confirmTrust, attachCapture, captureErrorOf, connectSessions, askClaudeInNewTab, closeActiveTabIfSafe, closeTab, composerDraftCount, ensureTab, modeFrom, interrupt, newTab, setMode, openSession, requestComposerFocus, sendWorkflow, setDraftDocuments, setDraftRecordings, setDraftText, submit, syncWorktree, useSessions, warmUp, type SessionTab
} from '../../src/renderer/sessions/sessionStore'

const CWD = '/repo'
const PAST: SessionSummary = { sessionId: 'past', title: 'Ancienne', lastModified: 1, live: false, state: 'stopped' }
const HISTORY = [
  { type: 'user', uuid: 'a', session_id: 'past', parent_tool_use_id: null, message: { role: 'user', content: 'salut' } },
  { type: 'assistant', uuid: 'b', session_id: 'past', parent_tool_use_id: null, message: { id: 'm1', content: [{ type: 'text', text: 'OK' }] } }
] as unknown as SessionMessage[]

type Method = 'repoTrust' | 'trustRepo' | 'launchTrust' | 'trustLaunch' | 'startSession' | 'stopSession' | 'sendToSession' | 'interruptSession' | 'resolvePermission'
  | 'listSessions' | 'sessionHistory' | 'sessionCommands' | 'sessionModels' | 'setSessionMode'
let api: Record<Method, ReturnType<typeof vi.fn>>

const TRUSTED = { trusted: true, configHash: 'h', hooks: [], mcpServers: [], allowRules: [], apiKeyHelper: [], statusLine: [], env: [], settingsKeys: [], unknownFiles: [] }
const LAUNCH = { repo: CWD, trusted: false, configHash: 'l1', setup: ['npm ci'], services: [], unknownFiles: [] }
const REQUEST = { requestId: 'r1', localId: 'local-1', toolName: 'Bash', input: {}, canAlways: false, toolUseID: 't' }

const tabs = (): SessionTab[] => Object.values(useSessions.getState().tabs)
const activeTab = (): SessionTab => useSessions.getState().tabs[useSessions.getState().active[CWD]]

let storage: Map<string, string>

beforeEach(() => {
  storage = new Map()
  vi.stubGlobal('localStorage', { getItem: (k: string) => storage.get(k) ?? null, setItem: (k: string, v: string) => { storage.set(k, v) } })
  useSessions.setState({ tabs: {}, active: {}, permissions: [], summaries: {}, trustPrompt: null, focusRequest: null, captureDialog: null, captureError: null })
  api = {
    repoTrust: vi.fn(async () => TRUSTED),
    trustRepo: vi.fn(async () => undefined),
    launchTrust: vi.fn(async () => LAUNCH),
    trustLaunch: vi.fn(async () => undefined),
    startSession: vi.fn(async () => 'local-1'),
    stopSession: vi.fn(async () => undefined),
    sendToSession: vi.fn(async () => undefined),
    interruptSession: vi.fn(async () => undefined),
    resolvePermission: vi.fn(async () => undefined),
    listSessions: vi.fn(async () => []),
    sessionHistory: vi.fn(async () => HISTORY),
    sessionCommands: vi.fn(async () => []),
    sessionModels: vi.fn(async () => []),
    setSessionMode: vi.fn(async () => undefined)
  }
  vi.stubGlobal('window', { canopy: api as unknown as CanopyApi })
})

describe('openSession', () => {
  it('shows the history and the warning, replaces the untouched draft tab and starts nothing', async () => {
    ensureTab(CWD)
    await openSession(CWD, PAST)

    expect(tabs()).toHaveLength(1)
    const tab = activeTab()
    expect(tab).toMatchObject({ sessionId: 'past', title: 'Ancienne', state: 'stopped' })
    expect(tab.transcript.items.map((i) => i.kind)).toEqual(['user', 'assistant', 'notice'])
    expect(api.startSession).not.toHaveBeenCalled()
  })

  it('keeps a draft tab holding text', async () => {
    ensureTab(CWD)
    setDraftText(activeTab().id, 'en cours de frappe')
    await openSession(CWD, PAST)
    expect(tabs()).toHaveLength(2)
  })

  it('selects the tab already open on that session', async () => {
    await openSession(CWD, PAST)
    const { id } = activeTab()
    ensureTab(CWD)
    await openSession(CWD, PAST)
    expect(tabs()).toHaveLength(1)
    expect(activeTab().id).toBe(id)
  })

  it('resumes the session on the first message', async () => {
    await openSession(CWD, PAST)
    const { id } = activeTab()
    setDraftText(id, 'suite')
    await submit(id)

    expect(api.startSession).toHaveBeenCalledWith(CWD, expect.objectContaining({ content: { text: 'suite' }, resumeId: 'past' }))
    expect(activeTab().localId).toBe('local-1')
    expect(activeTab().transcript.items.at(-1)).toEqual({ kind: 'user', text: 'suite', images: [] })
  })
})

describe('a past session whose history cannot be read', () => {
  beforeEach(() => { api.sessionHistory.mockRejectedValue(new Error('fichier illisible')) })

  it('says so in the tab', async () => {
    await openSession(CWD, PAST)
    expect(activeTab().error).toContain('fichier illisible')
    expect(activeTab().transcript.items.map((i) => i.kind)).toEqual(['notice'])
  })

  it('still resumes, rather than silently starting a new session', async () => {
    await openSession(CWD, PAST)
    const { id } = activeTab()
    setDraftText(id, 'suite')
    await submit(id)
    expect(api.startSession).toHaveBeenCalledWith(CWD, expect.objectContaining({ resumeId: 'past' }))
  })
})

describe('warmUp', () => {
  it('never starts a past session just to list commands', async () => {
    await openSession(CWD, PAST)
    warmUp(activeTab().id)
    await vi.waitFor(() => expect(api.repoTrust).not.toHaveBeenCalled())
    expect(api.startSession).not.toHaveBeenCalled()
  })

  it('starts nothing if the tab was closed while trust was checked', async () => {
    ensureTab(CWD)
    const { id } = activeTab()
    warmUp(id)
    closeTab(id)
    await vi.waitFor(() => expect(api.repoTrust).toHaveBeenCalled())
    await new Promise((r) => setTimeout(r))
    expect(api.startSession).not.toHaveBeenCalled()
  })
})

describe('closeTab', () => {
  it('stops the process of a start that finishes after the tab closed', async () => {
    let finish = (_id: string): void => undefined
    api.startSession.mockReturnValue(new Promise((r) => { finish = r }))
    ensureTab(CWD)
    const { id } = activeTab()
    setDraftText(id, 'bonjour')
    const sending = submit(id)
    await vi.waitFor(() => expect(api.startSession).toHaveBeenCalled())
    closeTab(id)
    finish('late')
    await sending
    expect(api.stopSession).toHaveBeenCalledWith('late')
  })
})

describe('syncWorktree', () => {
  it('reattaches a running session with its real mode, without starting anything', async () => {
    api.listSessions.mockResolvedValue([{ ...PAST, live: true, state: 'running', localId: 'running-1', mode: 'plan' }])
    await syncWorktree(CWD)
    expect(activeTab()).toMatchObject({ localId: 'running-1', sessionId: 'past', mode: 'plan', state: 'running' })
    expect(api.startSession).not.toHaveBeenCalled()
  })
})

describe('failures reach the user', () => {
  const live = async (): Promise<string> => {
    ensureTab(CWD)
    const { id } = activeTab()
    setDraftText(id, 'bonjour')
    await submit(id)
    return id
  }

  it('reports a failed interruption', async () => {
    api.interruptSession.mockRejectedValue(new Error('canal fermé'))
    interrupt(await live())
    await vi.waitFor(() => expect(activeTab().error).toContain('canal fermé'))
  })

  it('keeps a permission card until its answer is accepted, and reports a refusal', async () => {
    await live()
    useSessions.setState({ permissions: [REQUEST] })
    api.resolvePermission.mockRejectedValueOnce(new Error('canal fermé'))
    await answerPermission('r1', { allow: true })
    expect(useSessions.getState().permissions).toEqual([REQUEST])
    expect(activeTab().error).toContain('canal fermé')

    await answerPermission('r1', { allow: true })
    expect(useSessions.getState().permissions).toEqual([])
  })
})

describe('submit', () => {
  it('gives the message back when the start fails', async () => {
    api.startSession.mockRejectedValue(new Error('REPO_NOT_TRUSTED'))
    ensureTab(CWD)
    const { id } = activeTab()
    setDraftText(id, 'bonjour')
    await submit(id)

    expect(activeTab()).toMatchObject({ state: 'error', error: "Ce dépôt n'est pas approuvé : la session n'a pas démarré." })
    expect(activeTab().draft.text).toBe('bonjour')
  })

  it('leaves no bubble behind a failed start, so a retry shows the message once', async () => {
    api.startSession.mockRejectedValueOnce(new Error('spawn ENOENT'))
    ensureTab(CWD)
    const { id } = activeTab()
    setDraftText(id, 'bonjour')
    await submit(id)
    expect(activeTab().transcript.items).toEqual([])

    await submit(id)
    expect(activeTab().transcript.items).toEqual([{ kind: 'user', text: 'bonjour', images: [] }])
    expect(activeTab().error).toBeUndefined()
  })

  it('asks again when the config changed between the check and the start', async () => {
    api.startSession.mockRejectedValueOnce(new Error('REPO_NOT_TRUSTED'))
    api.repoTrust.mockResolvedValueOnce(TRUSTED).mockResolvedValueOnce({ ...TRUSTED, trusted: false, configHash: 'h2' })
    ensureTab(CWD)
    const { id } = activeTab()
    setDraftText(id, 'bonjour')
    const sending = submit(id)
    await vi.waitFor(() => expect(useSessions.getState().trustPrompt).not.toBeNull())
    useSessions.getState().trustPrompt?.answer(true)
    await sending

    expect(api.trustRepo).toHaveBeenCalledWith(CWD, 'h2')
    expect(api.startSession).toHaveBeenCalledTimes(2)
    expect(activeTab().localId).toBe('local-1')
  })

  it('gives the message back, without a bubble, when that second prompt is refused', async () => {
    api.startSession.mockRejectedValueOnce(new Error('REPO_NOT_TRUSTED'))
    api.repoTrust.mockResolvedValueOnce(TRUSTED).mockResolvedValueOnce({ ...TRUSTED, trusted: false, configHash: 'h2' })
    ensureTab(CWD)
    const { id } = activeTab()
    setDraftText(id, 'bonjour')
    const sending = submit(id)
    await vi.waitFor(() => expect(useSessions.getState().trustPrompt).not.toBeNull())
    useSessions.getState().trustPrompt?.answer(false)
    await sending

    expect(activeTab()).toMatchObject({ state: 'draft', draft: { text: 'bonjour', images: [] } })
    expect(activeTab().transcript.items).toEqual([])
    expect(activeTab().error).toBeUndefined()
  })

  it('resumes when the process ended without the tab knowing', async () => {
    await openSession(CWD, PAST)
    const { id } = activeTab()
    useSessions.setState((s) => ({ tabs: { ...s.tabs, [id]: { ...s.tabs[id], localId: 'gone' } } }))
    api.sendToSession.mockRejectedValue(new Error('Cette session est terminée.'))
    setDraftText(id, 'encore')
    await submit(id)

    expect(api.startSession).toHaveBeenCalledWith(CWD, expect.objectContaining({ resumeId: 'past' }))
    expect(activeTab().localId).toBe('local-1')
  })

  it('sends a draft only once when submitted twice at the same time', async () => {
    ensureTab(CWD)
    const { id } = activeTab()
    setDraftText(id, 'une fois')
    await Promise.all([submit(id), submit(id)])
    expect(api.startSession).toHaveBeenCalledTimes(1)
  })
})

describe('sendWorkflow', () => {
  const running = (): string => {
    ensureTab(CWD)
    const id = activeTab().id
    useSessions.setState((s) => ({ tabs: { ...s.tabs, [id]: { ...s.tabs[id], localId: 'local-1', state: 'running' } } }))
    return id
  }

  it('queues the prompt in a session at work, without touching its draft nor interrupting it', async () => {
    const id = running()
    setDraftText(id, 'en cours')
    await sendWorkflow(id, 'Finalise CAN-1', { name: 'Finaliser le ticket' })
    expect(api.sendToSession).toHaveBeenCalledWith('local-1', { text: 'Finalise CAN-1' })
    expect(api.interruptSession).not.toHaveBeenCalled()
    expect(api.startSession).not.toHaveBeenCalled()
    const tab = useSessions.getState().tabs[id]
    expect(tab.draft.text).toBe('en cours')
    expect(tab.transcript.items.at(-1)).toMatchObject({ kind: 'user', text: 'Finalise CAN-1', workflow: 'Finaliser le ticket' })
  })

  it('starts the session of a new tab in the mode it was made with, leaving the user\'s pick alone', async () => {
    const id = newTab(CWD, { mode: 'plan' })
    await sendWorkflow(id, 'Planifie', { name: 'Plan' })
    expect(api.startSession.mock.calls[0]).toEqual([CWD, expect.objectContaining({ content: { text: 'Planifie' }, mode: 'plan' })])
    expect(storage.size).toBe(0)
  })

  it('switches the mode of the idle session it goes to, for this tab only', async () => {
    const id = running()
    useSessions.setState((s) => ({ tabs: { ...s.tabs, [id]: { ...s.tabs[id], state: 'idle' } } }))
    await sendWorkflow(id, 'Accepte', { name: 'A', mode: 'acceptEdits' })
    expect(api.setSessionMode).toHaveBeenCalledWith('local-1', 'acceptEdits')
    expect(useSessions.getState().tabs[id].mode).toBe('acceptEdits')
    expect(storage.size).toBe(0)
  })

  it('starts one process for two launches at once in a tab without one, the second sent to it', async () => {
    ensureTab(CWD)
    const { id } = activeTab()
    await Promise.all([sendWorkflow(id, 'Un', { name: 'A' }), sendWorkflow(id, 'Deux', { name: 'B' })])
    expect(api.startSession).toHaveBeenCalledTimes(1)
    expect(api.sendToSession).toHaveBeenCalledWith('local-1', { text: 'Deux' })
  })

  it('a message sent while a launch starts the process waits for it instead of starting another', async () => {
    ensureTab(CWD)
    const { id } = activeTab()
    setDraftText(id, 'à la main')
    await Promise.all([sendWorkflow(id, 'Workflow', { name: 'A' }), submit(id)])
    expect(api.startSession).toHaveBeenCalledTimes(1)
    expect(api.sendToSession).toHaveBeenCalledWith('local-1', { text: 'à la main' })
  })

  it('never warms up a process behind a launch in flight', async () => {
    ensureTab(CWD)
    const { id } = activeTab()
    const launching = sendWorkflow(id, 'Workflow', { name: 'A' })
    warmUp(id)
    await launching
    await vi.waitFor(() => expect(useSessions.getState().tabs[id].localId).toBe('local-1'))
    expect(api.startSession).toHaveBeenCalledTimes(1)
  })

  it('refuses to change the mode of a session at work: its turn would change under it', async () => {
    const id = running()
    await sendWorkflow(id, 'Planifie', { name: 'Plan', mode: 'plan' })
    expect(api.setSessionMode).not.toHaveBeenCalled()
    expect(api.sendToSession).not.toHaveBeenCalled()
    const tab = useSessions.getState().tabs[id]
    expect(tab.mode).not.toBe('plan')
    expect(tab.error).toBe('Le workflow « Plan » passe la session en « Mode : plan » : relance-le à la fin du tour.')
  })

  it('sends nothing and keeps the mode when the session refuses the change', async () => {
    const id = running()
    useSessions.setState((s) => ({ tabs: { ...s.tabs, [id]: { ...s.tabs[id], state: 'idle' } } }))
    const before = useSessions.getState().tabs[id].mode
    api.setSessionMode.mockRejectedValueOnce(new Error('mode refusé'))
    await sendWorkflow(id, 'Accepte', { name: 'A', mode: 'acceptEdits' })
    const tab = useSessions.getState().tabs[id]
    expect(api.sendToSession).not.toHaveBeenCalled()
    expect(tab.mode).toBe(before)
    expect(tab.transcript.items).toEqual([])
    expect(tab.error).toBe('Workflow « A » non lancé : mode refusé')
  })

  it('keeps the mode when the repo is not trusted: nothing was sent', async () => {
    ensureTab(CWD)
    const { id } = activeTab()
    const before = activeTab().mode
    api.repoTrust.mockResolvedValueOnce({ ...TRUSTED, trusted: false })
    const sending = sendWorkflow(id, 'Accepte', { name: 'A', mode: 'acceptEdits' })
    await vi.waitFor(() => expect(useSessions.getState().trustPrompt).not.toBeNull())
    useSessions.getState().trustPrompt!.answer(false)
    await sending
    expect(useSessions.getState().tabs[id].mode).toBe(before)
    expect(api.startSession).not.toHaveBeenCalled()
  })

  it('takes the bubble back and says why when nothing could be sent', async () => {
    api.startSession.mockRejectedValueOnce(new Error('panne'))
    ensureTab(CWD)
    const { id } = activeTab()
    await sendWorkflow(id, 'Relis', { name: 'Relire' })
    const tab = useSessions.getState().tabs[id]
    expect(tab.transcript.items).toEqual([])
    expect(tab.error).toBe('panne')
    expect(tab.draft.text).toBe('')
  })
})

describe('askClaude', () => {
  it('sends to the selected session of the worktree, resuming it, without opening another tab', async () => {
    await openSession(CWD, PAST)
    const { id } = activeTab()
    askClaude(CWD, 'à propos de a.ts')
    await vi.waitFor(() => expect(api.startSession).toHaveBeenCalledTimes(1))
    expect(api.startSession.mock.calls[0][1]).toMatchObject({ content: { text: 'à propos de a.ts' }, resumeId: 'past' })
    expect(tabs()).toHaveLength(1)
    expect(activeTab().id).toBe(id)
  })

  it('starts a new session when there is none', async () => {
    askClaude(CWD, 'bonjour')
    await vi.waitFor(() => expect(api.startSession).toHaveBeenCalledTimes(1))
    expect(api.startSession.mock.calls[0][1]).toMatchObject({ content: { text: 'bonjour' } })
  })

  it('askClaudeInNewTab never reuses an empty current tab', async () => {
    ensureTab(CWD)
    const empty = activeTab().id
    const id = askClaudeInNewTab(CWD, 'corrige le fil')
    expect(id).not.toBe(empty)
    expect(tabs()).toHaveLength(2)
    expect(activeTab().id).toBe(id)
    await vi.waitFor(() => expect(api.startSession).toHaveBeenCalledTimes(1))
    expect(api.startSession.mock.calls[0][1]).toMatchObject({ content: { text: 'corrige le fil' } })
  })

  it('leaves a half-typed draft alone and uses a new tab', async () => {
    ensureTab(CWD)
    const typing = activeTab().id
    setDraftText(typing, 'en cours')
    askClaude(CWD, 'question')
    await vi.waitFor(() => expect(api.startSession).toHaveBeenCalledTimes(1))
    expect(tabs()).toHaveLength(2)
    expect(useSessions.getState().tabs[typing].draft.text).toBe('en cours')
  })
})

describe('closeActiveTabIfSafe', () => {
  const open = (fields: Partial<SessionTab>): string => {
    ensureTab(CWD)
    const id = activeTab().id
    useSessions.setState((s) => ({ tabs: { ...s.tabs, [id]: { ...s.tabs[id], ...fields } } }))
    return id
  }

  it('closes a finished tab', () => {
    const id = open({ state: 'idle', localId: 'local-1' })
    closeActiveTabIfSafe(CWD)
    expect(useSessions.getState().tabs[id]).toBeUndefined()
    expect(api.stopSession).toHaveBeenCalledWith('local-1')
  })

  it.each(['running', 'waiting'] as const)('leaves a %s session alone', (state) => {
    const id = open({ state, localId: 'local-1' })
    closeActiveTabIfSafe(CWD)
    expect(useSessions.getState().tabs[id]).toBeDefined()
    expect(api.stopSession).not.toHaveBeenCalled()
  })

  it('leaves a tab with a draft alone', () => {
    const id = open({ state: 'idle', draft: { text: 'à finir', images: [] } })
    closeActiveTabIfSafe(CWD)
    expect(useSessions.getState().tabs[id]).toBeDefined()
  })
})

describe('documents in the draft', () => {
  const doc = { name: 'spec.pdf', base64: 'AAAA' }

  it('a draft holding only a document is sent with it, shown and emptied', async () => {
    ensureTab(CWD)
    const { id } = activeTab()
    setDraftDocuments(id, (current) => [...current, doc])
    await submit(id)
    expect(api.startSession).toHaveBeenCalledWith(CWD, expect.objectContaining({ content: { text: '', documents: [doc] } }))
    expect(activeTab().transcript.items.at(-1)).toEqual({ kind: 'user', text: '', images: [], documents: [{ name: 'spec.pdf' }] })
    expect(activeTab().draft.documents ?? []).toEqual([])
  })

  it('a document added while the message is being sent stays in the draft', async () => {
    let trusted!: (t: typeof TRUSTED) => void
    api.repoTrust.mockImplementationOnce(() => new Promise((r) => { trusted = r }))
    ensureTab(CWD)
    const { id } = activeTab()
    setDraftText(id, 'lis')
    setDraftDocuments(id, () => [doc])
    const sending = submit(id)
    await vi.waitFor(() => expect(api.repoTrust).toHaveBeenCalled())
    const late = { name: 'late.pdf', base64: 'BBBB' }
    setDraftDocuments(id, (current) => [...current, late])
    trusted(TRUSTED)
    await sending
    expect(api.startSession).toHaveBeenCalledWith(CWD, expect.objectContaining({ content: { text: 'lis', documents: [doc] } }))
    expect(activeTab().draft).toEqual({ text: '', images: [], documents: [late] })
  })

  it('a message that fails to go comes back with what was attached meanwhile', async () => {
    let started!: (v: unknown) => void
    api.startSession.mockImplementationOnce(() => new Promise((_r, reject) => { started = reject }))
    ensureTab(CWD)
    const { id } = activeTab()
    setDraftText(id, 'lis')
    setDraftDocuments(id, () => [doc])
    const sending = submit(id)
    await vi.waitFor(() => expect(api.startSession).toHaveBeenCalled())
    const late = { name: 'late.pdf', base64: 'BBBB' }
    setDraftDocuments(id, (current) => [...current, late])
    started(new Error('boom'))
    await sending
    expect(activeTab().draft).toEqual({ text: 'lis', images: [], documents: [doc, late] })
  })

  it('a document alone counts as a draft', () => {
    ensureTab(CWD)
    setDraftDocuments(activeTab().id, () => [doc])
    expect(composerDraftCount()).toBe(1)
  })
})

describe('composerDraftCount', () => {
  it('counts the tabs holding text or an image', () => {
    ensureTab(CWD)
    expect(composerDraftCount()).toBe(0)
    setDraftText(activeTab().id, 'x')
    expect(composerDraftCount()).toBe(1)
    setDraftText(activeTab().id, '   ')
    expect(composerDraftCount()).toBe(0)
  })
})

describe('session mode', () => {
  it('starts a new tab in auto mode', () => {
    ensureTab(CWD)
    expect(activeTab().mode).toBe('auto')
  })

  it('starts every new tab in the mode last chosen', () => {
    ensureTab(CWD)
    setMode(activeTab().id, 'plan')
    newTab(CWD)
    expect(activeTab().mode).toBe('plan')
    expect(tabs()).toHaveLength(2)
  })

  it('applies the choice to the tabs not started yet, and not to a running one', async () => {
    ensureTab(CWD)
    const running = activeTab().id
    setDraftText(running, 'salut')
    await submit(running)
    ensureTab('/other')
    const waiting = useSessions.getState().active['/other']
    setMode(newTab(CWD), 'plan')
    expect(useSessions.getState().tabs[waiting].mode).toBe('plan')
    expect(useSessions.getState().tabs[running].mode).toBe('auto')
  })

  it('applies the choice to a past session reopened but not restarted yet', async () => {
    await openSession(CWD, PAST)
    const resumed = activeTab().id
    setMode(newTab(CWD), 'plan')
    expect(useSessions.getState().tabs[resumed].mode).toBe('plan')
  })

  it('sends the chosen mode with the first message', async () => {
    ensureTab(CWD)
    setMode(activeTab().id, 'acceptEdits')
    setDraftText(activeTab().id, 'salut')
    await submit(activeTab().id)
    expect(api.startSession).toHaveBeenCalledWith(CWD, expect.objectContaining({ mode: 'acceptEdits' }))
  })
})

describe('modeFrom', () => {
  const message = (m: Record<string, unknown>): Parameters<typeof modeFrom>[0] => m as unknown as Parameters<typeof modeFrom>[0]

  it('reads the mode of init and status messages', () => {
    expect(modeFrom(message({ type: 'system', subtype: 'init', permissionMode: 'plan' }))).toBe('plan')
    expect(modeFrom(message({ type: 'system', subtype: 'status', status: null, permissionMode: 'default' }))).toBe('default')
  })

  it('ignores a status without a mode, other messages, and a mode the selector cannot show', () => {
    expect(modeFrom(message({ type: 'system', subtype: 'status', status: 'requesting' }))).toBeUndefined()
    expect(modeFrom(message({ type: 'assistant', permissionMode: 'plan' }))).toBeUndefined()
    expect(modeFrom(message({ type: 'system', subtype: 'init', permissionMode: 'bypassPermissions' }))).toBeUndefined()
  })
})

describe('requestComposerFocus', () => {
  it('creates a tab when there is none and asks its composer for the focus', () => {
    requestComposerFocus(CWD, false)
    expect(tabs()).toHaveLength(1)
    const first = useSessions.getState().focusRequest
    expect(first).toMatchObject({ cwd: CWD, dictate: false })
    requestComposerFocus(CWD, true)
    expect(tabs()).toHaveLength(1)
    expect(useSessions.getState().focusRequest).toMatchObject({ dictate: true })
    expect(useSessions.getState().focusRequest?.seq).toBeGreaterThan(first!.seq)
  })
})

describe('recordings in the draft', () => {
  const rec = { durationMs: 14000, width: 100, height: 50, clicksMissing: false, frames: [
    { t: 0, reason: 'start' as const, base64: 'F0' }, { t: 14000, reason: 'end' as const, base64: 'F1' }
  ] }

  it('a recording alone is sent, shown, titled and removed from the draft', async () => {
    ensureTab(CWD)
    const { id } = activeTab()
    setDraftRecordings(id, (current) => [...current, rec])
    await submit(id)
    expect(api.startSession).toHaveBeenCalledWith(CWD, expect.objectContaining({ content: { text: '', recordings: [rec] } }))
    expect(activeTab().transcript.items.at(-1)).toMatchObject({ kind: 'user', recordings: [{ durationMs: 14000 }] })
    expect(activeTab().title).toBe('Enregistrement')
    expect(activeTab().draft.recordings ?? []).toEqual([])
  })

  it('a failed send puts the recording back', async () => {
    api.startSession.mockRejectedValueOnce(new Error('boom'))
    ensureTab(CWD)
    const { id } = activeTab()
    setDraftRecordings(id, () => [rec])
    await submit(id)
    expect(activeTab().draft.recordings).toEqual([rec])
  })
})

describe('attachCapture', () => {
  const rec = { durationMs: 1500, width: 10, height: 10, clicksMissing: true, frames: [{ t: 0, reason: 'start' as const, base64: 'F0' }] }
  const image = { mediaType: 'image/png', base64: 'P' }
  const tab = (): string => { ensureTab(CWD); return activeTab().id }

  it('adds a screenshot to the images of the tab that asked', () => {
    const tabId = tab()
    expect(attachCapture({ tabId, kind: 'screenshot', image })).toEqual({ dialog: null, error: null })
    expect(activeTab().draft.images).toEqual([image])
  })

  it('adds a recording, and asks to explain the missing clicks when main says so', () => {
    const tabId = tab()
    expect(attachCapture({ tabId, kind: 'recording', recording: rec, explainClicks: false })).toEqual({ dialog: null, error: null })
    expect(attachCapture({ tabId, kind: 'recording', recording: rec, explainClicks: true })).toEqual({ dialog: 'clicks', error: null })
    expect(activeTab().draft.recordings).toEqual([rec, rec])
  })

  it('explains a missing screen permission, passes an error on, and does nothing on cancel', () => {
    const tabId = tab()
    expect(attachCapture({ tabId, kind: 'needs-permission' })).toEqual({ dialog: 'screen', error: null })
    expect(attachCapture({ tabId, kind: 'error', message: 'Écran introuvable' })).toEqual({ dialog: null, error: 'Écran introuvable' })
    expect(attachCapture({ tabId, kind: 'cancelled' })).toEqual({ dialog: null, error: null })
    expect(activeTab().draft).toEqual({ text: '', images: [] })
  })

  it('drops a capture whose tab was closed', () => {
    tab()
    const before = useSessions.getState().tabs
    expect(attachCapture({ tabId: 'gone', kind: 'screenshot', image }))
      .toEqual({ dialog: null, error: 'La session qui a lancé la capture a été fermée.' })
    expect(useSessions.getState().tabs).toBe(before)
  })

  it('from a closed tab, still asks for the screen permission, says nothing on cancel, and gives its own error', () => {
    tab()
    expect(attachCapture({ tabId: 'gone', kind: 'needs-permission' })).toEqual({ dialog: 'screen', error: null })
    expect(attachCapture({ tabId: 'gone', kind: 'cancelled' })).toEqual({ dialog: null, error: null })
    expect(attachCapture({ tabId: 'gone', kind: 'error', message: 'Écran introuvable' })).toEqual({ dialog: null, error: 'Écran introuvable' })
    expect(attachCapture({ tabId: 'gone', kind: 'recording', recording: rec, explainClicks: true }))
      .toEqual({ dialog: null, error: 'La session qui a lancé la capture a été fermée.' })
  })

  it('connectSessions shows what a finished capture asks for, in the composer that launched it', () => {
    const handlers = new Map<string, (payload: unknown) => void>()
    const on = vi.fn((name: string, cb: (payload: unknown) => void) => { handlers.set(name, cb); return () => undefined })
    vi.stubGlobal('window', { canopy: { ...api, on, pendingPermissions: async () => [] } as unknown as CanopyApi })
    const stop = connectSessions()
    const tabId = tab()
    const other = newTab('/other')
    handlers.get('capture:done')?.({ tabId, kind: 'needs-permission' })
    expect(useSessions.getState()).toMatchObject({ captureDialog: 'screen', captureError: null })
    handlers.get('capture:done')?.({ tabId, kind: 'error', message: 'Écran introuvable' })
    expect(captureErrorOf(useSessions.getState(), tabId)).toBe('Écran introuvable')
    expect(captureErrorOf(useSessions.getState(), other)).toBeNull()
    stop()
  })

  it('a capture whose tab was closed is told in the composer on screen', () => {
    const handlers = new Map<string, (payload: unknown) => void>()
    const on = vi.fn((name: string, cb: (payload: unknown) => void) => { handlers.set(name, cb); return () => undefined })
    vi.stubGlobal('window', { canopy: { ...api, on, pendingPermissions: async () => [] } as unknown as CanopyApi })
    const stop = connectSessions()
    const shown = tab()
    const elsewhere = newTab('/other')
    useApp.setState({ worktree: CWD })
    handlers.get('capture:done')?.({ tabId: 'gone', kind: 'screenshot', image })
    expect(captureErrorOf(useSessions.getState(), shown)).toBe('La session qui a lancé la capture a été fermée.')
    expect(captureErrorOf(useSessions.getState(), elsewhere)).toBeNull()
    stop()
  })

  it('a send from the tab clears its capture error', async () => {
    const tabId = tab()
    useSessions.setState({ captureError: { tabId, message: 'Écran introuvable' } })
    setDraftText(tabId, 'bonjour')
    await submit(tabId)
    expect(useSessions.getState().captureError).toBeNull()
  })
})

describe('events sent before the start returns', () => {
  const ASSISTANT = { type: 'assistant', uuid: 'u1', session_id: 's1', parent_tool_use_id: null, message: { id: 'm1', content: [{ type: 'text', text: 'Réponse' }] } }
  let handlers: Map<string, (payload: unknown) => void>
  let stop: () => void

  beforeEach(() => {
    handlers = new Map()
    const on = vi.fn((name: string, cb: (payload: unknown) => void) => { handlers.set(name, cb); return () => undefined })
    vi.stubGlobal('window', { canopy: { ...api, on, pendingPermissions: async () => [] } as unknown as CanopyApi })
    stop = connectSessions()
  })

  /** Sends `text` from a new tab and leaves `startSession` pending until `finish` is called. */
  async function sendPending(text: string): Promise<{ id: string; sent: Promise<void>; finish: (localId: string) => void }> {
    let finish!: (localId: string) => void
    api.startSession.mockReturnValueOnce(new Promise((r) => { finish = r }))
    const id = newTab(CWD)
    setDraftText(id, text)
    const sent = submit(id)
    await vi.waitFor(() => expect(api.startSession).toHaveBeenCalled())
    return { id, sent, finish }
  }

  it('reach the tab once it learns the localId, in order', async () => {
    const { id, sent, finish } = await sendPending('bonjour')
    // The main process emits as soon as the session runs: these can come before the invoke result.
    handlers.get('session:state')?.({ localId: 'local-1', state: 'running', sessionId: 's1' })
    handlers.get('session:message')?.({ localId: 'local-1', msg: ASSISTANT })
    handlers.get('session:state')?.({ localId: 'local-1', state: 'idle', sessionId: 's1' })
    finish('local-1')
    await sent

    const tab = useSessions.getState().tabs[id]
    expect(tab).toMatchObject({ localId: 'local-1', state: 'idle', sessionId: 's1' })
    expect(tab.transcript.items.find((i) => i.kind === 'assistant')).toMatchObject({ text: 'Réponse' })
    stop()
  })

  it('are dropped when the tab closed during the start', async () => {
    const { id, sent, finish } = await sendPending('bonjour')
    handlers.get('session:message')?.({ localId: 'local-1', msg: ASSISTANT })
    closeTab(id)
    finish('local-1')
    await sent
    expect(api.stopSession).toHaveBeenCalledWith('local-1')

    // A later tab given the same id by a fake must not inherit them.
    const { id: next, sent: again, finish: done } = await sendPending('encore')
    done('local-1')
    await again
    expect(useSessions.getState().tabs[next].transcript.items.some((i) => i.kind === 'assistant')).toBe(false)
    stop()
  })

  it('of a process nobody is starting are ignored, as before', () => {
    const id = newTab(CWD)
    handlers.get('session:message')?.({ localId: 'gone', msg: ASSISTANT })
    expect(useSessions.getState().tabs[id].transcript.items).toHaveLength(0)
    stop()
  })
})

describe('confirmLaunchTrust', () => {
  it('asks with the launch config, then approves only it: sessions keep their own approval', async () => {
    const asking = confirmLaunchTrust(CWD)
    await vi.waitFor(() => expect(useSessions.getState().trustPrompt).toMatchObject({ kind: 'launch', trust: LAUNCH }))
    useSessions.getState().trustPrompt?.answer(true)
    expect(await asking).toBe(true)
    expect(api.trustLaunch).toHaveBeenCalledWith(CWD, 'l1')
    expect(api.trustRepo).not.toHaveBeenCalled()
    expect(useSessions.getState().trustPrompt).toBeNull()
  })

  it('a refusal approves nothing; an approved one asks nothing', async () => {
    const asking = confirmLaunchTrust(CWD)
    await vi.waitFor(() => expect(useSessions.getState().trustPrompt).not.toBeNull())
    useSessions.getState().trustPrompt?.answer(false)
    expect(await asking).toBe(false)
    expect(api.trustLaunch).not.toHaveBeenCalled()
    api.launchTrust.mockResolvedValueOnce({ ...LAUNCH, trusted: true })
    expect(await confirmLaunchTrust(CWD)).toBe(true)
    expect(useSessions.getState().trustPrompt).toBeNull()
  })

  it('a prompt shown over another refuses the first, which would otherwise never get an answer', async () => {
    const launching = confirmLaunchTrust(CWD)
    await vi.waitFor(() => expect(useSessions.getState().trustPrompt).toMatchObject({ kind: 'launch' }))
    api.repoTrust.mockResolvedValueOnce({ ...TRUSTED, trusted: false })
    const starting = confirmTrust(CWD)
    expect(await launching).toBe(false)
    expect(api.trustLaunch).not.toHaveBeenCalled()
    await vi.waitFor(() => expect(useSessions.getState().trustPrompt).toMatchObject({ kind: 'session' }))
    useSessions.getState().trustPrompt?.answer(true)
    expect(await starting).toBe(true)
    expect(useSessions.getState().trustPrompt).toBeNull()
  })

  it('the session prompt says it is one', async () => {
    api.repoTrust.mockResolvedValueOnce({ ...TRUSTED, trusted: false })
    const asking = confirmTrust(CWD)
    await vi.waitFor(() => expect(useSessions.getState().trustPrompt).toMatchObject({ kind: 'session' }))
    useSessions.getState().trustPrompt?.answer(false)
    expect(await asking).toBe(false)
  })
})
