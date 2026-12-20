import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { connectSessions, useSessions } from '../../src/renderer/sessions/sessionStore'
import { useApp } from '../../src/renderer/store'
import { useLayout } from '../../src/renderer/shell/layoutStore'
import { useGroups } from '../../src/renderer/shell/groupStore'
import { connectShortcutContext, nextWorktree, runShortcut, showsSidebar, worktreeCycle, type ShortcutDeps } from '../../src/renderer/shell/shortcuts'
import { SHORTCUTS } from '../../src/shared/shortcuts'
import type { Workspace, WorkspaceEntry, Worktree } from '../../src/shared/types'
import { EMPTY_GROUPS, type WorktreeGroup, type WorktreeGroups } from '../../src/shared/worktreeGroups'

beforeEach(() => { useSessions.setState({ focusRequest: null }); useApp.setState({ view: 'sessions', repo: null, worktree: null, worktrees: [], orphans: [], workspace: null, dialog: null }) })
afterEach(() => { vi.unstubAllGlobals() })

it('tells the main process what is active, only when it changes', () => {
  const reportShortcutContext = vi.fn(async () => {})
  vi.stubGlobal('window', { canopy: { reportShortcutContext } })
  const stop = connectShortcutContext()
  expect(reportShortcutContext).toHaveBeenLastCalledWith({ repo: false, worktree: false })
  useApp.setState({ repo: '/r', worktree: '/r' })
  expect(reportShortcutContext).toHaveBeenLastCalledWith({ repo: true, worktree: true })
  useApp.setState({ view: 'code' })
  expect(reportShortcutContext).toHaveBeenCalledTimes(2)
  stop()
})

const wt = (path: string): Worktree => ({ path, branch: path.slice(1), head: 'abc1234', isMain: path === '/a' }) as Worktree
const deps = (over: Partial<ShortcutDeps> = {}): ShortcutDeps => ({ modalOpen: () => false, newTab: vi.fn(() => 'tab'), launchWorkflowAt: vi.fn(), ...over })
const open = (): void => { useApp.setState({ repo: '/a', worktree: '/a', worktrees: [wt('/a'), wt('/b')] }) }

it('nextWorktree walks the list in a loop', () => {
  expect(nextWorktree(['a', 'b', 'c'], 'b', 1)).toBe('c')
  expect(nextWorktree(['a', 'b', 'c'], 'c', 1)).toBe('a')
  expect(nextWorktree(['a', 'b', 'c'], 'a', -1)).toBe('c')
})

it('nextWorktree goes to the first from a worktree not in the list, and stays put alone', () => {
  expect(nextWorktree(['a', 'b', 'c'], 'gone', 1)).toBe('a')
  expect(nextWorktree([], 'x', 1)).toBeNull()
  expect(nextWorktree(['a'], 'a', 1)).toBe('a')
})

it('view shortcuts switch the screen', () => {
  open()
  const views = { 'view-sessions': 'sessions', 'view-code': 'code', 'view-tickets': 'tickets', 'view-mockups': 'mockups', 'view-deps': 'deps', 'view-review': 'review' } as const
  for (const [id, view] of Object.entries(views)) {
    runShortcut(id as keyof typeof views, deps())
    expect(useApp.getState().view).toBe(view)
  }
})

it('worktree-next walks the active repo list only', () => {
  open()
  runShortcut('worktree-next', deps())
  expect(useApp.getState().worktree).toBe('/b')
  expect(useApp.getState().repo).toBe('/a')
  runShortcut('worktree-previous', deps())
  expect(useApp.getState().worktree).toBe('/a')
})

it('worktree-next skips the worktrees the sidebar hides in a collapsed group', () => {
  useApp.setState({ repo: '/a', worktree: '/a', worktrees: [wt('/a'), wt('/b'), wt('/c')] })
  useGroups.setState({ groups: { groups: [{ id: 'g', name: 'Pause', icon: 'pause', color: 'gray', collapsed: true, paths: ['/b'] }] } })
  try {
    runShortcut('worktree-next', deps())
    expect(useApp.getState().worktree).toBe('/c')
  } finally {
    useGroups.setState({ groups: EMPTY_GROUPS })
  }
})

it('new-session opens a tab on the active worktree and shows Sessions', () => {
  open()
  useApp.setState({ view: 'code' })
  const d = deps()
  runShortcut('new-session', d)
  expect(d.newTab).toHaveBeenCalledWith('/a')
  expect(useApp.getState().view).toBe('sessions')
})

it('new-worktree, new-ticket and help open their dialog', () => {
  open()
  const dialogs = { 'new-worktree': 'new-worktree', 'new-ticket': 'new-ticket', help: 'shortcuts' } as const
  for (const [id, dialog] of Object.entries(dialogs)) {
    useApp.setState({ dialog: null })
    runShortcut(id as keyof typeof dialogs, deps())
    expect(useApp.getState().dialog).toBe(dialog)
  }
})

it('nothing happens behind a modal', () => {
  open()
  const d = deps({ modalOpen: () => true })
  for (const s of SHORTCUTS) runShortcut(s.id, d)
  expect(useApp.getState()).toMatchObject({ view: 'sessions', worktree: '/a', dialog: null })
  expect(d.newTab).not.toHaveBeenCalled()
  expect(useSessions.getState().focusRequest ?? null).toBeNull()
})

it('without a repo nothing throws and no tab opens', () => {
  const d = deps()
  for (const s of SHORTCUTS) expect(() => runShortcut(s.id, d)).not.toThrow()
  expect(d.newTab).not.toHaveBeenCalled()
  expect(useApp.getState().dialog === null || useApp.getState().dialog === 'shortcuts').toBe(true)
})

it('dictation shows Sessions and asks the composer for the focus and the dictation', () => {
  open()
  useApp.setState({ view: 'code' })
  runShortcut('dictation', deps())
  expect(useApp.getState().view).toBe('sessions')
  expect(useSessions.getState().focusRequest).toMatchObject({ cwd: '/a', dictate: true })
})

it('capture shortcuts show Sessions and capture for the selected tab of the worktree', () => {
  open()
  useSessions.setState({ tabs: {}, active: {} })
  const startCapture = vi.fn(async () => true)
  vi.stubGlobal('window', { canopy: { startCapture } })
  useApp.setState({ view: 'code' })
  runShortcut('capture-recording', deps())
  // No tab yet: one is made to receive the capture.
  const tab = useSessions.getState().active['/a']
  expect(tab).toBeDefined()
  expect(startCapture).toHaveBeenLastCalledWith('recording', tab)
  expect(useApp.getState().view).toBe('sessions')
  runShortcut('capture-screenshot', deps())
  expect(startCapture).toHaveBeenLastCalledWith('screenshot', tab)
  expect(Object.keys(useSessions.getState().tabs)).toEqual([tab])
})

it('capture shortcuts are ignored for 1 s after a capture ends: the key that stopped it must not start another', () => {
  open()
  useSessions.setState({ tabs: {}, active: {} })
  vi.useFakeTimers({ toFake: ['Date'] })
  try {
    vi.setSystemTime(10_000)
    const startCapture = vi.fn(async () => true)
    const handlers = new Map<string, (payload: unknown) => void>()
    const on = vi.fn((name: string, cb: (payload: unknown) => void) => { handlers.set(name, cb); return () => undefined })
    vi.stubGlobal('window', { canopy: { startCapture, on, pendingPermissions: async () => [] } })
    const stop = connectSessions()
    handlers.get('capture:done')?.({ tabId: 'gone', kind: 'cancelled' })
    vi.setSystemTime(10_999)
    runShortcut('capture-recording', deps())
    runShortcut('capture-screenshot', deps())
    expect(startCapture).not.toHaveBeenCalled()
    vi.setSystemTime(11_000)
    runShortcut('capture-recording', deps())
    expect(startCapture).toHaveBeenCalledTimes(1)
    stop()
  } finally {
    vi.useRealTimers()
  }
})

it('worktreeCycle follows the sidebar order of the active repo, without the space, then what only git lists', () => {
  const e = (repo: string, path: string, group: WorkspaceEntry['group'], feature?: string): WorkspaceEntry =>
    ({ repo, repoName: repo.slice(1), worktree: wt(path), group, feature })
  const workspace: Workspace = {
    root: '/ws', truncated: false, failed: [],
    entries: [e('/ws', '/ws', 'space'), e('/a', '/a', 'main'), e('/a', '/a/zed', 'feature', 'zed'), e('/a', '/a/alpha', 'feature', 'alpha'), e('/b', '/b', 'main')]
  }
  // git lists them in another order, and knows one the scan has not seen yet.
  const live = [wt('/a'), wt('/a/zed'), wt('/a/alpha'), wt('/a/new')]
  expect(worktreeCycle(workspace, '/a', live, EMPTY_GROUPS, '/a')).toEqual(['/a', '/a/alpha', '/a/zed', '/a/new'])
  expect(worktreeCycle(null, '/a', live, EMPTY_GROUPS, '/a')).toEqual(['/a', '/a/zed', '/a/alpha', '/a/new'])
})

describe('worktreeCycle with groups', () => {
  const e = (path: string): WorkspaceEntry => ({ repo: '/a', repoName: 'a', worktree: wt(path), group: path === '/a' ? 'main' : 'other' })
  const workspace: Workspace = { root: '/a', truncated: false, failed: [], entries: ['/a', '/a/b', '/a/c', '/a/d', '/a/e', '/a/f'].map(e) }
  const live = workspace.entries.map((x) => x.worktree)
  const grp = (id: string, paths: string[], collapsed = false): WorktreeGroup => ({ id, name: id, icon: 'folder', color: 'gray', collapsed, paths })

  it('follows the sidebar: ungrouped first, then each group in order with its own order', () => {
    const groups: WorktreeGroups = { groups: [grp('g1', ['/a/e', '/a/b']), grp('g2', ['/a/c'])] }
    expect(worktreeCycle(workspace, '/a', live, groups, '/a')).toEqual(['/a', '/a/d', '/a/f', '/a/e', '/a/b', '/a/c'])
  })

  it('skips the worktrees of a collapsed group, even those only git lists', () => {
    const groups: WorktreeGroups = { groups: [grp('g1', ['/a/e', '/a/b', '/a/new'], true), grp('g2', ['/a/c'])] }
    expect(worktreeCycle(workspace, '/a', [...live, wt('/a/new')], groups, '/a')).toEqual(['/a', '/a/d', '/a/f', '/a/c'])
  })

  it('keeps the active worktree of a collapsed group, where the group stands, as the starting point', () => {
    const groups: WorktreeGroups = { groups: [grp('g1', ['/a/e', '/a/b'], true), grp('g2', ['/a/c'])] }
    const cycle = worktreeCycle(workspace, '/a', live, groups, '/a/b')
    expect(cycle).toEqual(['/a', '/a/d', '/a/f', '/a/b', '/a/c'])
    expect(nextWorktree(cycle, '/a/b', 1)).toBe('/a/c')
  })
})

it('⇧⌘H closes the help it opened, and only that dialog', () => {
  open()
  useApp.setState({ dialog: 'shortcuts' })
  runShortcut('help', deps({ modalOpen: () => true }))
  expect(useApp.getState().dialog).toBeNull()
  useApp.setState({ dialog: 'new-ticket' })
  runShortcut('help', deps({ modalOpen: () => true }))
  expect(useApp.getState().dialog).toBe('new-ticket')
})

it('only Sessions, Code and À relire show the sidebar that holds the new worktree dialog', () => {
  expect((['sessions', 'code', 'tickets', 'mockups', 'deps', 'review'] as const).filter((v) => showsSidebar(v, false))).toEqual(['sessions', 'code', 'review'])
})

it('Code in full screen hides the sidebar, Sessions keeps it', () => {
  expect(showsSidebar('code', true)).toBe(false)
  expect(showsSidebar('sessions', true)).toBe(true)
})

it('code-focus toggles Code in full screen, and shows Code from another screen', () => {
  open()
  useLayout.setState({ focus: false, treeRail: false })
  runShortcut('code-focus', deps())
  expect(useApp.getState().view).toBe('code')
  expect(useLayout.getState().focus).toBe(true)
  useLayout.setState({ treeRail: true })
  runShortcut('code-focus', deps())
  // Leaving full screen shows everything again, the file list included.
  expect(useLayout.getState()).toMatchObject({ focus: false, treeRail: false })
  useApp.setState({ view: 'sessions' })
  useLayout.setState({ focus: true })
  runShortcut('code-focus', deps())
  expect(useApp.getState().view).toBe('code')
  expect(useLayout.getState().focus).toBe(true)
})

it('⌥⌘1 to ⌥⌘9 launch the workflow of that rank in the active worktree, never behind a dialog', () => {
  open()
  const d = deps()
  runShortcut('workflow-3', d)
  expect(d.launchWorkflowAt).toHaveBeenCalledWith(3, '/a')
  const blocked = deps({ modalOpen: () => true })
  runShortcut('workflow-1', blocked)
  expect(blocked.launchWorkflowAt).not.toHaveBeenCalled()
})

it('the workflow shortcuts need a worktree', () => {
  useApp.setState({ repo: '/a', worktree: null })
  const d = deps()
  runShortcut('workflow-1', d)
  expect(d.launchWorkflowAt).not.toHaveBeenCalled()
})
