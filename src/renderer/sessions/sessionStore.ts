import type { ModelInfo, PermissionMode, SlashCommand } from '@anthropic-ai/claude-agent-sdk'
import { create } from 'zustand'
import type { LaunchTrust, RepoTrust, SessionEvents } from '../../shared/api'
import type { CaptureKind, CaptureResult } from '../../shared/capture'
import type { Recording } from '../../shared/recording'
import { isRepoNotTrusted } from '../../shared/errors'
import { type Draft, isDraftEmpty, type StashedTab } from '../../shared/update'
import type { PermissionDecision, PermissionRequest, SessionState, SessionSummary, UserContent, UserDocument } from '../../shared/types'
import { SESSION_MODES } from '../../shared/sessionOptions'
import { useApp } from '../store'
import { preferredMode, rememberMode } from './modePreference'
import { addNotice, addUser, dropLast, emptyTranscript, reduceTranscript, settle, type Transcript, type UserImage } from './transcript'

export type TabState = SessionState | 'draft'

export interface SessionTab {
  id: string
  cwd: string
  /** The running process. Unset before the first start and once it ended. */
  localId?: string
  /** Unset until a session exists for this tab. */
  sessionId?: string
  /** Opened from the past sessions: its next process resumes it, whatever its transcript holds. */
  resumable: boolean
  title: string
  state: TabState
  error?: string
  transcript: Transcript
  /** What the composer holds. */
  draft: Draft
  mode: PermissionMode
  model?: string
  commands: SlashCommand[]
  models: ModelInfo[]
}

/** `launch`: only the terminal's commands are asked about, and approving them leaves sessions to ask for theirs. */
type TrustQuestion = { kind: 'session'; trust: RepoTrust } | { kind: 'launch'; trust: LaunchTrust }
type TrustPrompt = TrustQuestion & { answer: (accepted: boolean) => void }

interface SessionsState {
  tabs: Record<string, SessionTab>
  /** Selected tab per worktree. */
  active: Record<string, string>
  permissions: PermissionRequest[]
  /** Past sessions per worktree. */
  summaries: Record<string, SessionSummary[]>
  trustPrompt: TrustPrompt | null
  /** The composer of `cwd` is to take the focus, then open dictation if `dictate`; `seq` tells requests apart. */
  focusRequest: { cwd: string; dictate: boolean; seq: number } | null
  /** The permission a finished capture needs explained. */
  captureDialog: 'screen' | 'clicks' | null
  /** Why the last capture attached nothing, for the composer of `tabId` only. */
  captureError: { tabId: string; message: string } | null
}

export const NEW_SESSION_TITLE = 'Nouvelle session'

const RESUME_WARNING =
  "Session reprise. Si elle est encore ouverte dans une CLI, ferme-la d'abord : rien ne l'empêche d'écrire dans le même fichier, et la conversation se scinderait."

const TITLE_LENGTH = 40

export const useSessions = create<SessionsState>(() => ({
  tabs: {},
  active: {},
  permissions: [],
  summaries: {},
  trustPrompt: null,
  focusRequest: null,
  captureDialog: null,
  captureError: null
}))

const errorText = (e: unknown): string => (e instanceof Error ? e.message : String(e))
const tabOf = (id: string): SessionTab | undefined => useSessions.getState().tabs[id]
const tabsOf = (cwd: string): SessionTab[] => Object.values(useSessions.getState().tabs).filter((t) => t.cwd === cwd)
const tabOfProcess = (localId: string): SessionTab | undefined =>
  Object.values(useSessions.getState().tabs).find((t) => t.localId === localId)

const shortTitle = (c: UserContent): string =>
  c.text.trim().split('\n')[0].slice(0, TITLE_LENGTH) || (c.images?.length ? 'Image' : c.recordings?.length ? 'Enregistrement' : c.documents?.[0]?.name ?? 'Image')

function patchTab(id: string, patch: Partial<SessionTab> | ((tab: SessionTab) => Partial<SessionTab>)): void {
  useSessions.setState((s) => {
    const tab = s.tabs[id]
    if (!tab) return s
    return { tabs: { ...s.tabs, [id]: { ...tab, ...(typeof patch === 'function' ? patch(tab) : patch) } } }
  })
}

function addTab(cwd: string, fields: Partial<SessionTab>): string {
  const tab: SessionTab = {
    id: crypto.randomUUID(),
    cwd,
    title: NEW_SESSION_TITLE,
    state: 'draft',
    resumable: false,
    transcript: emptyTranscript(),
    draft: { text: '', images: [] },
    mode: preferredMode(),
    commands: [],
    models: [],
    ...fields
  }
  useSessions.setState((s) => ({
    tabs: { ...s.tabs, [tab.id]: tab },
    active: { ...s.active, [cwd]: tab.id }
  }))
  return tab.id
}

export const selectTab = (cwd: string, id: string): void => {
  useSessions.setState((s) => ({ active: { ...s.active, [cwd]: id } }))
}

/** `fields`: what a workflow sets on its new session (its mode). */
export const newTab = (cwd: string, fields: Pick<Partial<SessionTab>, 'mode'> = {}): string => addTab(cwd, fields)

/** A worktree always has a tab to type in. */
export function ensureTab(cwd: string): void {
  const { active, tabs } = useSessions.getState()
  if (tabs[active[cwd]]) return
  const [first] = tabsOf(cwd)
  if (first) selectTab(cwd, first.id)
  else newTab(cwd)
}

/** Asks the composer of the selected tab of `cwd`, made if need be, for the focus, and for dictation if `dictate`. */
export function requestComposerFocus(cwd: string, dictate: boolean): void {
  ensureTab(cwd)
  useSessions.setState((s) => ({ focusRequest: { cwd, dictate, seq: (s.focusRequest?.seq ?? 0) + 1 } }))
}

/** The only way a session stops from the UI: switching view, worktree or repo never does. */
export function closeTab(id: string): void {
  const tab = tabOf(id)
  if (!tab) return
  if (tab.localId) void window.canopy.stopSession(tab.localId).catch(() => undefined)
  useSessions.setState((s) => {
    const { [id]: _closed, ...tabs } = s.tabs
    return { tabs, active: s.active[tab.cwd] === id ? omit(s.active, tab.cwd) : s.active }
  })
  ensureTab(tab.cwd)
}

export const hasDraft = (t: SessionTab): boolean => !isDraftEmpty(t.draft, true)

/** ⌘W: closes the selected tab unless that would stop a turn or lose a draft. Then nothing happens. */
export function closeActiveTabIfSafe(cwd: string): void {
  const tab = tabOf(useSessions.getState().active[cwd])
  if (!tab || tab.state === 'running' || tab.state === 'waiting' || hasDraft(tab)) return
  closeTab(tab.id)
}

/** Tabs of the worktree holding a message not sent yet. */
export const worktreeDraftCount = (cwd: string): number => Object.values(useSessions.getState().tabs).filter((t) => t.cwd === cwd && hasDraft(t)).length

/** Tabs holding a message not sent yet. */
export const composerDraftCount = (): number => Object.values(useSessions.getState().tabs).filter(hasDraft).length

/** The worktree is gone: its tabs have nothing left to show, and their drafts nowhere to go. */
export function forgetWorktree(cwd: string): void {
  useSessions.setState((s) => ({
    tabs: Object.fromEntries(Object.entries(s.tabs).filter(([, t]) => t.cwd !== cwd)),
    active: omit(s.active, cwd)
  }))
}

function omit<T>(record: Record<string, T>, key: string): Record<string, T> {
  const { [key]: _key, ...rest } = record
  return rest
}

export function setDraftText(id: string, text: string): void {
  patchTab(id, (t) => ({ draft: { ...t.draft, text } }))
}

export function setDraftDocuments(id: string, change: (documents: UserDocument[]) => UserDocument[]): void {
  patchTab(id, (t) => ({ draft: { ...t.draft, documents: change(t.draft.documents ?? []) } }))
}

export function setDraftImages(id: string, change: (images: UserImage[]) => UserImage[]): void {
  patchTab(id, (t) => ({ draft: { ...t.draft, images: change(t.draft.images) } }))
}

export function setDraftRecordings(id: string, change: (recordings: Recording[]) => Recording[]): void {
  patchTab(id, (t) => ({ draft: { ...t.draft, recordings: change(t.draft.recordings ?? []) } }))
}

/** Captures the screen for the selected tab of `cwd`, made if need be: the capture comes back to that tab, wherever the user goes meanwhile. */
export function startCaptureIn(cwd: string, kind: CaptureKind): void {
  ensureTab(cwd)
  startCaptureFor(useSessions.getState().active[cwd], kind)
}

export function startCaptureFor(tabId: string, kind: CaptureKind): void {
  useSessions.setState({ captureError: null })
  window.canopy.startCapture(kind, tabId).catch((e: unknown) => useSessions.setState({ captureError: { tabId, message: errorText(e) } }))
}

/** The stop shortcut is the recording shortcut: released once Canopy is back, the same key would start another capture. */
const CAPTURE_SHORTCUT_PAUSE_MS = 1000
let captureDoneAt = -Infinity

/** True just after a capture came back: the capture shortcuts wait. */
export const captureJustDone = (): boolean => Date.now() - captureDoneAt < CAPTURE_SHORTCUT_PAUSE_MS

/** The capture error the composer of `tabId` shows, if it is the one concerned. */
export const captureErrorOf = (s: Pick<SessionsState, 'captureError'>, tabId: string): string | null =>
  s.captureError?.tabId === tabId ? s.captureError.message : null

/** Where a capture's error shows: its own tab, or the one on screen when that tab is gone. */
function captureErrorTab(tabId: string): string | undefined {
  if (tabOf(tabId)) return tabId
  const { worktree } = useApp.getState()
  return worktree === null ? undefined : useSessions.getState().active[worktree]
}

const CLOSED_TAB = 'La session qui a lancé la capture a été fermée.'

/** Puts a finished capture in the draft of the tab that asked for it, and says what the UI must show. */
export function attachCapture(r: CaptureResult): { dialog: 'screen' | 'clicks' | null; error: string | null } {
  // Only an image or a recording needs its tab: the rest is about the app, whichever tab asked.
  if ((r.kind === 'screenshot' || r.kind === 'recording') && !tabOf(r.tabId)) return { dialog: null, error: CLOSED_TAB }
  switch (r.kind) {
    case 'screenshot':
      setDraftImages(r.tabId, (images) => [...images, r.image])
      return { dialog: null, error: null }
    case 'recording':
      setDraftRecordings(r.tabId, (recordings) => [...recordings, r.recording])
      return { dialog: r.explainClicks ? 'clicks' : null, error: null }
    case 'needs-permission':
      return { dialog: 'screen', error: null }
    case 'error':
      return { dialog: null, error: r.message }
    case 'cancelled':
      return { dialog: null, error: null }
  }
}

function refreshCommands(tab: Pick<SessionTab, 'id' | 'localId'>): void {
  if (!tab.localId) return
  window.canopy.sessionCommands(tab.localId).then((commands) => patchTab(tab.id, { commands }), () => undefined)
}

function refreshModels(tab: Pick<SessionTab, 'id' | 'localId'>): void {
  if (!tab.localId) return
  window.canopy.sessionModels(tab.localId).then((models) => patchTab(tab.id, { models }), () => undefined)
}

/** Resolves true when `cwd`'s repo is trusted, asking first if needed. A refusal starts nothing. */
export async function confirmTrust(cwd: string): Promise<boolean> {
  const trust = await window.canopy.repoTrust(cwd)
  if (trust.trusted) return true
  const accepted = await askTrust({ kind: 'session', trust })
  if (accepted) await window.canopy.trustRepo(cwd, trust.configHash)
  return accepted
}

/**
 * Shows `prompt` in the one dialog there is. One already shown is refused first: replaced, its answer would never come,
 * and whatever waits on it (a « Tester » step, a send) would hang.
 */
function askTrust(prompt: TrustQuestion): Promise<boolean> {
  useSessions.getState().trustPrompt?.answer(false)
  return new Promise<boolean>((resolve) => {
    const shown: TrustPrompt = {
      ...prompt,
      answer: (accepted) => {
        if (useSessions.getState().trustPrompt === shown) useSessions.setState({ trustPrompt: null })
        resolve(accepted)
      }
    }
    useSessions.setState({ trustPrompt: shown })
  })
}

/** Like `confirmTrust`, for the terminal: asks about `.canopy/config.json` alone, and approves only that. */
export async function confirmLaunchTrust(cwd: string): Promise<boolean> {
  const trust = await window.canopy.launchTrust(cwd)
  if (trust.trusted) return true
  const accepted = await askTrust({ kind: 'launch', trust })
  if (accepted) await window.canopy.trustLaunch(cwd, trust.configHash)
  return accepted
}

/** Warm-ups in progress, so that a message sent meanwhile does not start a second process. */
const warming = new Map<string, Promise<void>>()
/** Tabs whose draft is being sent. */
const submitting = new Set<string>()
/**
 * What is being sent per tab, one after the other: two sends racing in a tab with no process would each start one,
 * and the first would never be stopped.
 */
const sending = new Map<string, Promise<void>>()

function inTurn(id: string, job: () => Promise<void>): Promise<void> {
  const run = (sending.get(id) ?? Promise.resolve()).then(job)
  const settled = run.catch(() => undefined)
  sending.set(id, settled)
  void settled.then(() => { if (sending.get(id) === settled) sending.delete(id) })
  return run
}

/** A new session that never got a reply has nothing on disk to resume. */
function isResumable(tab: SessionTab): boolean {
  return tab.sessionId !== undefined && (tab.resumable || tab.transcript.items.some((i) => i.kind === 'assistant' || i.kind === 'tool'))
}

type EarlyEvent = { kind: 'message'; e: SessionEvents['message'] } | { kind: 'state'; e: SessionEvents['state'] }

/**
 * Events of processes no tab knows yet, kept while a start is in flight: the main process emits as
 * soon as the session runs, which can reach the renderer before the `startSession` result does.
 */
const early = new Map<string, EarlyEvent[]>()
let starting = 0

/** Keeps the event while a start may still claim its process. */
function keepEarly(localId: string, event: EarlyEvent): void {
  if (starting > 0) early.set(localId, [...(early.get(localId) ?? []), event])
}

async function launch(tab: SessionTab, content: UserContent): Promise<void> {
  starting++
  try {
    const localId = await window.canopy.startSession(tab.cwd, {
      content,
      mode: tab.mode,
      ...(tab.model ? { model: tab.model } : {}),
      ...(isResumable(tab) ? { resumeId: tab.sessionId } : {})
    })
    const missed = early.get(localId) ?? []
    early.delete(localId)
    if (!tabOf(tab.id)) {
      // Closed during the start: nothing else would ever stop this process.
      await window.canopy.stopSession(localId).catch(() => undefined)
      return
    }
    patchTab(tab.id, { localId })
    for (const m of missed) {
      if (m.kind === 'message') onMessage(m.e)
      else onState(m.e)
    }
    refreshCommands({ id: tab.id, localId })
    refreshModels({ id: tab.id, localId })
  } finally {
    // No start left to claim them: what remains belongs to no tab, as before.
    if (--starting === 0) early.clear()
  }
}

/** The config may have changed since the last check, and `start` is the last word. False if the user then refused. */
async function startProcess(tab: SessionTab, content: UserContent): Promise<boolean> {
  try {
    await launch(tab, content)
  } catch (e) {
    if (!isRepoNotTrusted(e)) throw e
    if (!(await confirmTrust(tab.cwd))) return false
    await launch(tab, content)
  }
  return true
}

/**
 * Commands are only known from a running process: starts one without any message.
 * Asks for trust like a first message would, and a refusal just leaves the list empty.
 * A past session stays closed until a message is really sent.
 */
export function warmUp(id: string): void {
  const tab = tabOf(id)
  if (!tab || tab.localId || tab.resumable || warming.has(id) || submitting.has(id) || sending.has(id)) return
  const run = (async (): Promise<void> => {
    try {
      if ((await confirmTrust(tab.cwd)) && tabOf(id)) await startProcess(tab, { text: '' })
    } catch (e) {
      patchTab(id, { error: startError(e) })
    }
  })().finally(() => warming.delete(id))
  warming.set(id, run)
}

function startError(e: unknown): string {
  return isRepoNotTrusted(e) ? "Ce dépôt n'est pas approuvé : la session n'a pas démarré." : errorText(e)
}

/** Leaves the field out when empty, like drafts stashed before recordings. */
const keepRecordings = (recordings: Recording[]): { recordings?: Recording[] } => (recordings.length ? { recordings } : {})

/** What is left once `sent` went: the trust check and file reads are async, so the draft may have grown meanwhile. */
function withoutSent(draft: Draft, sent: Draft): Draft {
  return {
    text: draft.text === sent.text ? '' : draft.text,
    images: draft.images.filter((i) => !sent.images.includes(i)),
    documents: (draft.documents ?? []).filter((d) => !sent.documents?.includes(d)),
    ...keepRecordings((draft.recordings ?? []).filter((r) => !sent.recordings?.includes(r)))
  }
}

/** `sent` back in the composer, with what was added since. Text typed meanwhile wins over the sent one. */
function withSentBack(draft: Draft, sent: Draft): Draft {
  return {
    text: draft.text === '' ? sent.text : draft.text,
    images: [...sent.images, ...draft.images],
    documents: [...(sent.documents ?? []), ...(draft.documents ?? [])],
    ...keepRecordings([...(sent.recordings ?? []), ...(draft.recordings ?? [])])
  }
}

/** Sends the tab's draft, starting or resuming its session if needed. */
export async function submit(id: string): Promise<void> {
  if (submitting.has(id)) return
  submitting.add(id)
  try {
    await inTurn(id, async () => {
      await warming.get(id)
      await send(id)
    })
  } finally {
    submitting.delete(id)
  }
}

async function send(id: string): Promise<void> {
  const tab = tabOf(id)
  if (!tab) return
  const { text, images, recordings = [], documents = [] } = tab.draft
  if (isDraftEmpty(tab.draft, true)) return
  const content: UserContent = { text: text.trim(), ...(images.length ? { images } : {}), ...(recordings.length ? { recordings } : {}), ...(documents.length ? { documents } : {}) }
  await post(id, content, { draft: tab.draft })
}

/**
 * Shows `content` in the conversation and delivers it. `draft`: what the composer sent, taken out of it and given back if
 * nothing could be sent. `workflow`: the name the bubble shows instead of the prompt.
 */
async function post(id: string, content: UserContent, o: { draft?: Draft; workflow?: string; mode?: PermissionMode }): Promise<void> {
  const { draft, mode } = o
  try {
    const current = tabOf(id)
    if (!current || (!current.localId && !(await confirmTrust(current.cwd)))) return
  } catch (e) {
    patchTab(id, { error: startError(e) })
    return
  }
  // Only once trusted: a refusal leaves the tab as it was. A new process starts in the tab's mode.
  if (mode && tabOf(id)?.mode !== mode) {
    const localId = tabOf(id)?.localId
    try {
      if (localId) await window.canopy.setSessionMode(localId, mode)
    } catch (e) {
      // The session kept its mode: the prompt was written for the other one.
      patchTab(id, { error: `Workflow « ${o.workflow ?? ''} » non lancé : ${errorText(e)}` })
      return
    }
    patchTab(id, { mode })
  }
  const tab = tabOf(id)
  if (!tab) return

  const transcript = addUser(tabOf(id)?.transcript ?? tab.transcript, content, o.workflow)
  const sent = transcript.items.at(-1)
  if (useSessions.getState().captureError?.tabId === id) useSessions.setState({ captureError: null })
  patchTab(id, (t) => ({
    transcript,
    ...(draft ? { draft: withoutSent(t.draft, draft) } : {}),
    state: 'running',
    error: undefined,
    title: t.title === NEW_SESSION_TITLE ? (o.workflow ?? shortTitle(content)) : t.title
  }))
  // Nothing was sent: the message goes back to the composer, unless a new one was typed meanwhile.
  const takeBack = (fields: Partial<SessionTab>): void => patchTab(id, (t) => ({
    ...fields,
    transcript: dropLast(t.transcript, sent),
    ...(draft ? { draft: withSentBack(t.draft, draft) } : {})
  }))
  try {
    if (!(await deliver(tab, content))) takeBack({ state: tab.state, title: tab.title })
  } catch (e) {
    takeBack({ state: 'error', error: startError(e) })
  }
}

/**
 * Sends a workflow's rendered prompt in tab `id`, without touching its draft. A session at work gets it after its turn,
 * as any message sent meanwhile. `mode`: the workflow's, set on this tab only: it is not the user's pick.
 */
export function sendWorkflow(id: string, text: string, o: { name: string; mode?: PermissionMode }): Promise<void> {
  return inTurn(id, async () => {
    await warming.get(id)
    const tab = tabOf(id)
    if (!tab) return
    const { mode } = o
    // The mode would apply to the turn at work too, not only to the prompt queued behind it.
    if (mode && tab.mode !== mode && (tab.state === 'running' || tab.state === 'waiting')) {
      const label = SESSION_MODES.find((m) => m.value === mode)?.label ?? mode
      patchTab(id, { error: `Le workflow « ${o.name} » passe la session en « ${label} » : relance-le à la fin du tour.` })
      return
    }
    await post(id, { text }, { workflow: o.name, mode })
  })
}

/** Shows `message` above the composer of `cwd`'s selected tab, made if need be. */
export function showComposerError(cwd: string, message: string): void {
  ensureTab(cwd)
  patchTab(useSessions.getState().active[cwd], { error: message })
}

/** False if the user refused the repo's config. */
async function deliver(tab: SessionTab, content: UserContent): Promise<boolean> {
  if (tab.localId) {
    try {
      await window.canopy.sendToSession(tab.localId, content)
      return true
    } catch {
      // The process ended without this tab knowing yet: resume below.
      patchTab(tab.id, { localId: undefined })
    }
  }
  const current = tabOf(tab.id)
  return current ? startProcess(current, content) : true
}

/**
 * Sends `text` to the worktree's selected session, or to a new one when that tab holds an unsent draft.
 * Trust is asked as for any message. Resolves the tab used.
 */
export function askClaude(cwd: string, text: string): string {
  const current = tabOf(useSessions.getState().active[cwd])
  const id = current && isDraftEmpty(current.draft) ? current.id : newTab(cwd)
  return sendIn(id, text)
}

/** Like `askClaude`, but always in a new session: the PR tab follows that session's state. Resolves the new tab. */
export const askClaudeInNewTab = (cwd: string, text: string): string => sendIn(newTab(cwd), text)

function sendIn(id: string, text: string): string {
  setDraftText(id, text)
  void submit(id)
  return id
}

export function interrupt(id: string): void {
  const localId = tabOf(id)?.localId
  if (!localId) return
  window.canopy.interruptSession(localId).catch((e: unknown) => {
    patchTab(id, { error: `Interruption impossible : ${errorText(e)}` })
  })
}

/** The user's pick: it applies to this tab and to every session started afterwards. */
export function setMode(id: string, mode: PermissionMode): void {
  rememberMode(mode)
  patchTab(id, { mode })
  // A tab with no process starts one with its next message, a resumed one too: it follows the latest pick.
  for (const t of Object.values(useSessions.getState().tabs)) {
    if (t.id !== id && !t.localId && t.mode !== mode) patchTab(t.id, { mode })
  }
  const localId = tabOf(id)?.localId
  if (localId) void window.canopy.setSessionMode(localId, mode).catch((e: unknown) => patchTab(id, { error: errorText(e) }))
}

export function setModel(id: string, model: string): void {
  patchTab(id, { model })
  const localId = tabOf(id)?.localId
  if (localId) void window.canopy.setSessionModel(localId, model).catch((e: unknown) => patchTab(id, { error: errorText(e) }))
}

/** The card stays until the main process took the answer. */
export async function answerPermission(requestId: string, decision: PermissionDecision): Promise<void> {
  try {
    await window.canopy.resolvePermission(requestId, decision)
    removePermission(requestId)
  } catch (e) {
    const request = useSessions.getState().permissions.find((p) => p.requestId === requestId)
    const tab = request && tabOfProcess(request.localId)
    if (tab) patchTab(tab.id, { error: `Réponse non transmise : ${errorText(e)}` })
  }
}

function removePermission(requestId: string): void {
  useSessions.setState((s) => ({ permissions: s.permissions.filter((p) => p.requestId !== requestId) }))
}

async function loadHistory(cwd: string, s: SessionSummary): Promise<{ transcript: Transcript; error?: string }> {
  try {
    const transcript = (await window.canopy.sessionHistory(cwd, s.sessionId)).reduce(reduceTranscript, emptyTranscript())
    return { transcript: s.live ? transcript : settle(transcript) }
  } catch (e) {
    return { transcript: emptyTranscript(), error: `Historique illisible : ${errorText(e)}. La session sera quand même reprise.` }
  }
}

/** An empty placeholder tab: nothing typed, nothing running. */
const isUntouched = (t: SessionTab): boolean => t.state === 'draft' && !t.localId && isDraftEmpty(t.draft)

function dropTabs(gone: SessionTab[]): void {
  useSessions.setState((state) => ({
    tabs: Object.fromEntries(Object.entries(state.tabs).filter(([id]) => !gone.some((t) => t.id === id)))
  }))
}

/** Opens a past session. Nothing runs until a message is sent. */
export async function openSession(cwd: string, s: SessionSummary): Promise<void> {
  const open = tabsOf(cwd).find((t) => t.sessionId === s.sessionId)
  if (open) {
    selectTab(cwd, open.id)
    return
  }
  const { transcript, error } = await loadHistory(cwd, s)
  const untouched = tabsOf(cwd).filter(isUntouched)
  addTab(cwd, {
    sessionId: s.sessionId,
    resumable: true,
    title: s.title || NEW_SESSION_TITLE,
    state: 'stopped',
    error,
    transcript: addNotice(transcript, RESUME_WARNING)
  })
  dropTabs(untouched)
}

const INTERRUPTED_NOTICE = 'Session interrompue par la mise à jour. Envoie un message pour la reprendre.'

/** Tabs worth bringing back after a restart: a session to resume, or a message not sent. */
export function stashTabs(): StashedTab[] {
  return Object.values(useSessions.getState().tabs)
    .filter((t) => t.sessionId !== undefined || hasDraft(t))
    .map((t) => ({
      cwd: t.cwd,
      ...(t.sessionId ? { sessionId: t.sessionId } : {}),
      title: t.title,
      draft: t.draft,
      interrupted: t.state === 'running' || t.state === 'waiting'
    }))
}

/** Reopens stashed tabs like past sessions (no process), with their composer draft. Histories load first so tabs keep their order. */
export function restoreTabs(tabs: StashedTab[]): void {
  void Promise.all(tabs.map(async (t) => {
    if (!t.sessionId) return null
    return loadHistory(t.cwd, { sessionId: t.sessionId, title: t.title, lastModified: Date.now(), live: false, state: 'stopped' })
  })).then((histories) => {
    tabs.forEach((t, i) => {
      // Already open (a session reattached meanwhile): keep that tab.
      if (t.sessionId && tabsOf(t.cwd).some((o) => o.sessionId === t.sessionId)) return
      const untouched = tabsOf(t.cwd).filter(isUntouched)
      const history = histories[i]
      if (!t.sessionId || !history) {
        addTab(t.cwd, { title: t.title, draft: t.draft })
        dropTabs(untouched)
        return
      }
      addTab(t.cwd, {
        sessionId: t.sessionId,
        resumable: true,
        title: t.title || NEW_SESSION_TITLE,
        state: 'stopped',
        error: history.error,
        draft: t.draft,
        transcript: addNotice(history.transcript, t.interrupted ? INTERRUPTED_NOTICE : RESUME_WARNING)
      })
      dropTabs(untouched)
    })
  })
}

/** Gives a tab to a session running in the main process, after a reload. */
async function attach(cwd: string, s: SessionSummary & { localId: string }): Promise<void> {
  const { transcript, error } = await loadHistory(cwd, s)
  if (tabOfProcess(s.localId)) return
  const id = addTab(cwd, {
    localId: s.localId,
    sessionId: s.sessionId,
    resumable: true,
    title: s.title || NEW_SESSION_TITLE,
    state: s.state,
    error,
    transcript,
    ...(s.mode ? { mode: s.mode } : {})
  })
  refreshCommands({ id, localId: s.localId })
  refreshModels({ id, localId: s.localId })
}

/** Lists the worktree's sessions and reattaches the ones running without a tab. */
export async function syncWorktree(cwd: string): Promise<void> {
  const list = await window.canopy.listSessions(cwd).catch((): SessionSummary[] => [])
  useSessions.setState((s) => ({ summaries: { ...s.summaries, [cwd]: list } }))
  for (const s of list) {
    const { localId } = s
    if (localId && !tabsOf(cwd).some((t) => t.sessionId === s.sessionId)) await attach(cwd, { ...s, localId })
  }
}

/** The mode a message reports, if the selector can show it. Approving a plan changes it through a status, with no init. */
export function modeFrom(msg: SessionEvents['message']['msg']): PermissionMode | undefined {
  if (msg.type !== 'system' || (msg.subtype !== 'init' && msg.subtype !== 'status')) return undefined
  return msg.permissionMode === 'bypassPermissions' ? undefined : msg.permissionMode
}

function onMessage(e: SessionEvents['message']): void {
  const { localId, msg } = e
  const tab = tabOfProcess(localId)
  if (!tab) {
    keepEarly(localId, { kind: 'message', e })
    return
  }
  const mode = modeFrom(msg)
  patchTab(tab.id, (t) => ({
    transcript: reduceTranscript(t.transcript, msg),
    ...(mode ? { mode } : {})
  }))
}

function onState(e: SessionEvents['state']): void {
  const { localId, state, sessionId, error } = e
  const tab = tabOfProcess(localId)
  if (!tab) {
    keepEarly(localId, { kind: 'state', e })
    return
  }
  const ended = state === 'stopped' || state === 'error'
  patchTab(tab.id, (t) => ({
    state,
    sessionId: sessionId ?? t.sessionId,
    error: state === 'error' ? error : undefined,
    transcript: ended ? settle(t.transcript) : t.transcript,
    ...(state === 'stopped' ? { localId: undefined } : {})
  }))
}

function addPermission(request: PermissionRequest): void {
  useSessions.setState((s) => (s.permissions.some((p) => p.requestId === request.requestId)
    ? s
    : { permissions: [...s.permissions, request] }))
}

/** Subscribes to session events for the app's lifetime and shows requests a previous window left unanswered. */
export function connectSessions(): () => void {
  const on = <K extends keyof SessionEvents>(key: K, cb: (e: SessionEvents[K]) => void): (() => void) =>
    window.canopy.on(`session:${key}`, (payload) => cb(payload as SessionEvents[K]))
  const off = [
    on('message', onMessage),
    on('state', onState),
    on('permission', addPermission),
    on('permissionCancelled', ({ requestId }) => removePermission(requestId)),
    on('commandsChanged', ({ localId }) => {
      const tab = tabOfProcess(localId)
      if (tab) refreshCommands(tab)
    }),
    window.canopy.on('capture:done', (payload) => {
      captureDoneAt = Date.now()
      const r = payload as CaptureResult
      const target = captureErrorTab(r.tabId)
      const { dialog, error } = attachCapture(r)
      useSessions.setState({ captureDialog: dialog, captureError: error !== null && target ? { tabId: target, message: error } : null })
    })
  ]
  void window.canopy.pendingPermissions().then((list) => list.forEach(addPermission), () => undefined)
  return () => off.forEach((unsubscribe) => unsubscribe())
}
