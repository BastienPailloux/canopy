import { app, BrowserWindow, dialog, ipcMain, Menu, shell } from 'electron'
import { parseGroups } from '../shared/worktreeGroups'
import { MAX_WORKFLOWS } from '../shared/workflows'
import { startDictation } from './dictation'
import { applyShortcutContext, parseShortcutContext } from './shortcutMenu'
import { access } from 'node:fs/promises'
import { isAbsolute } from 'node:path'
import type { NewWorktree } from '../shared/api'
import type { ClaudeAccount, Worktree, WorktreeStats } from '../shared/types'
import { readClaudeAccount, type AccountRunner } from './account'
import type { AppStore } from './appStore'
import { registerCodeIpc } from './code/codeIpc'
import { compareBaseAt } from './tickets/branchBase'
import { localBranches, registerTicketIpc } from './tickets/ticketIpc'
import type { TicketStore } from './tickets/store'
import { registerMockupIpc } from './mockups/mockupIpc'
import type { MockupStore } from './mockups/store'
import { MockupViewManager, mockupViewOverride, registerMockupViewIpc } from './mockups/view'
import type { LspPool } from './code/lsp'
import { openExternalUrl } from './externalLinks'
import { isAncestor, resolveCompareRef } from './git/refs'
import { cachedBaseRef, cachedWorktrees, clearSharedReads, Coalescer, setBaseOverride, TtlCache } from './git/sharedReads'
import { worktreeStats } from './git/diff'
import { forgetWorktree, OrphanTracker, removeAndStop, type LiveProcesses } from './worktreeLife'
import { createWorktree, ignoredWork, listWorktrees, mainWorktreeRoot, removalRisks, removeWorktree } from './git/worktrees'
import { currentBranch, dirtyCount, hasSetAsideChanges, switchableBranches, switchBranch } from './git/switchBranch'
import { parseUnsaved, type UnsavedCounts } from './quit'
import { parseStash, takeStash } from './update/stash'
import type { Updater } from './update/updater'
import type { PrGateway } from './github/gateway'
import { registerPrIpc } from './github/prIpc'
import { localRepos, type LocalRepo } from './github/remotes'
import { createReviewQueue, type ReviewQueueService } from './github/reviewQueue'
import { deletePullRef, deleteReviewBranch, finishedReviews, removeReviewWorktree, risksBase } from './github/reviewCleanup'
import { listDepsRepos } from './deps/depsIpc'
import { createAutoMergeWatch } from './github/autoMergeWatch'
import { cleanupAfterMerge, deleteLocalAfterMerge } from './github/cleanup'
import { createCwdLock, createMergedWatch, runExclusive } from './github/mergedWatch'
import { folderNeedsAttention, PrCache, type AttentionDeps } from './status'
import { approveConfig, approveLaunch, isConfigTrusted, launchTrust, repoTrust, requireTrustedRoot } from './repoTrust'
import { findRepos, parseRepoBase, resolveOpenedFolder, scanWorkspace } from './workspace'
import type { SessionManager } from './sessions/SessionManager'
import { notesToShow } from './update/whatsNew'
import releases from '../shared/releases.json'
import type { ReleaseNotes } from '../shared/update'
import { registerTerminalIpc } from './terminal/terminalIpc'
import type { TerminalManager } from './terminal/TerminalManager'
import { assertContent, assertId, assertMode, parseDecision, parseStartOptions } from './sessions/validate'

/** The repo picker asks about each recent folder on every session change: a walk of the disk cannot follow that pace. */
const FOLDER_REPOS_TTL_MS = 5 * 60_000
const OPEN_REPOS_TTL_MS = 30 * 60_000

const ACCOUNT_TTL_MS = 5 * 60_000

/** Push an event to every renderer (received through `CanopyApi.on`). */
export function broadcast(event: string, payload?: unknown): void {
  for (const w of BrowserWindow.getAllWindows()) w.webContents.send('canopy:event', event, payload)
}

function assertPath(p: unknown): asserts p is string {
  if (typeof p !== 'string' || !isAbsolute(p)) throw new Error('Chemin invalide')
}

function parseNewWorktree(raw: unknown): NewWorktree {
  const o = (typeof raw === 'object' && raw !== null ? raw : {}) as Record<string, unknown>
  const { name, branch, base, parentDir, existing } = o
  if (typeof name !== 'string' || typeof branch !== 'string' || name === '' || branch === '') throw new Error('Nom ou branche invalide')
  if (base !== undefined && (typeof base !== 'string' || base === '' || base.startsWith('-'))) throw new Error('Base invalide')
  if (parentDir !== undefined) assertPath(parentDir)
  return { name, branch, ...(base !== undefined ? { base } : {}), ...(parentDir !== undefined ? { parentDir } : {}), existing: existing === true }
}

function registerSessionIpc(store: AppStore, sessions: SessionManager): void {
  sessions.on('message', (e) => broadcast('session:message', e))
  sessions.on('permission', (e) => broadcast('session:permission', e))
  sessions.on('permissionCancelled', (e) => broadcast('session:permissionCancelled', e))
  sessions.on('commandsChanged', (e) => broadcast('session:commandsChanged', e))
  sessions.on('state', (e) => broadcast('session:state', e))

  ipcMain.handle('session:start', async (_e, cwd: unknown, o: unknown) => {
    assertPath(cwd)
    const options = parseStartOptions(o)
    return sessions.start(cwd, { ...options, repoRoot: await requireTrustedRoot(store, cwd) })
  })

  ipcMain.handle('session:send', (_e, localId: unknown, content: unknown) => {
    assertId(localId)
    assertContent(content)
    sessions.send(localId, content)
  })

  ipcMain.handle('session:interrupt', (_e, localId: unknown) => {
    assertId(localId)
    return sessions.interrupt(localId)
  })

  ipcMain.handle('session:setMode', (_e, localId: unknown, mode: unknown) => {
    assertId(localId)
    assertMode(mode)
    return sessions.setMode(localId, mode)
  })

  ipcMain.handle('session:setModel', (_e, localId: unknown, model: unknown) => {
    assertId(localId)
    assertId(model)
    return sessions.setModel(localId, model)
  })

  ipcMain.handle('session:stop', (_e, localId: unknown) => {
    assertId(localId)
    sessions.stop(localId)
  })

  ipcMain.handle('session:resolvePermission', (_e, requestId: unknown, decision: unknown) => {
    assertId(requestId)
    sessions.resolvePermission(requestId, parseDecision(decision))
  })

  ipcMain.handle('session:pendingPermissions', () => sessions.pendingPermissions())

  ipcMain.handle('session:list', (_e, cwd: unknown) => {
    assertPath(cwd)
    return sessions.list(cwd)
  })

  ipcMain.handle('session:history', (_e, cwd: unknown, sessionId: unknown) => {
    assertPath(cwd)
    assertId(sessionId)
    return sessions.history(cwd, sessionId)
  })

  ipcMain.handle('session:activity', (_e, cwd: unknown) => {
    assertPath(cwd)
    return sessions.activity(cwd)
  })

  ipcMain.handle('session:commands', (_e, localId: unknown) => {
    assertId(localId)
    return sessions.commands(localId)
  })

  ipcMain.handle('session:models', (_e, localId: unknown) => {
    assertId(localId)
    return sessions.models(localId)
  })
}

/**
 * Registered in every mode: a dev or test build still hands back a stash left by a packaged one.
 * Without an updater (dev, tests), there is never an update and a restart does nothing.
 */
export function registerUpdateIpc(updater: Updater | null, stashFile: string): void {
  ipcMain.handle('update:state', () => updater?.state() ?? { phase: 'none' })
  ipcMain.handle('update:restart', () => updater?.restart(true))
  ipcMain.handle('update:submitStash', (_e, raw: unknown) => { updater?.receiveStash(parseStash(raw)) })
  ipcMain.handle('update:takeStash', () => takeStash(stashFile))
}

export function registerIpc(
  store: AppStore, sessions: SessionManager, lsp: LspPool, terminals: TerminalManager, onUnsaved: (counts: UnsavedCounts) => void,
  takeOpenFolder: () => string | null, runAccount: AccountRunner, tickets: TicketStore, mockups: MockupStore,
  prGateway: PrGateway,
  onRecentRepo: () => void = () => undefined
): { reviewQueue: ReviewQueueService } {
  registerSessionIpc(store, sessions)
  registerTerminalIpc(store, terminals, broadcast)
  ipcMain.handle('app:takeOpenFolder', () => {
    const folder = takeOpenFolder()
    if (folder !== null) assertPath(folder)
    return folder
  })
  ipcMain.handle('update:whatsNew', () => {
    const last = store.prefs.lastSeenVersion
    const lastSeen = typeof last === 'string' ? last : undefined
    // A fresh install has nothing to catch up on: it starts from the version it came with.
    if (lastSeen === undefined) store.setPrefs({ ...store.prefs, lastSeenVersion: app.getVersion() })
    return notesToShow(releases as ReleaseNotes[], app.getVersion(), lastSeen)
  })
  ipcMain.handle('update:whatsNewSeen', () => { store.setPrefs({ ...store.prefs, lastSeenVersion: app.getVersion() }) })
  ipcMain.handle('app:unsaved', (_e, counts: unknown) => { onUnsaved(parseUnsaved(counts)) })
  ipcMain.handle('shortcuts:context', (_e, ctx: unknown) => {
    const parsed = parseShortcutContext(ctx)
    if (parsed) applyShortcutContext(Menu.getApplicationMenu(), parsed)
  })
  ipcMain.handle('dictation:start', () => { if (process.platform === 'darwin') startDictation((a) => Menu.sendActionToFirstResponder(a)) })

  const prs = new PrCache()
  // Auto-merges enabled from the tab are followed even while the tab is closed, and across restarts.
  const autoMerges = createAutoMergeWatch({
    store, gateway: prGateway, broadcast, repoOf: mainWorktreeRoot, setInterval: (fn, ms) => setInterval(fn, ms)
  })
  autoMerges.start()
  const cleanupLock = createCwdLock()
  // Opened folders are walked again only when the list changes, or past the TTL: not on every 5-minute refresh.
  const openRepos = new TtlCache<LocalRepo[]>(OPEN_REPOS_TTL_MS)
  // The PRs waiting for me, any repo; matched to the open ones by their GitHub remotes.
  const reviewQueue = createReviewQueue({
    fetch: () => prGateway.reviewQueue(),
    localRepos: () => openRepos.get(JSON.stringify(store.recentRepos), async () =>
      localRepos((await listDepsRepos(store.recentRepos)).flatMap((e) => e.repos ?? []))),
    broadcast, focused: () => BrowserWindow.getFocusedWindow() !== null, now: () => new Date(),
    setInterval: (fn, ms) => setInterval(fn, ms),
    done: (prs) => finishedReviews({
      marks: store.reviewWorktrees(), queue: prs,
      prState: (m) => prGateway.prState(m.root, m, m.number),
      // Not the cached list: a worktree just removed must not come back.
      listed: async (root) => (await listWorktrees(root)).map((w) => w.path),
      forget: (p) => store.setReviewWorktree(p, null)
    })
  })
  reviewQueue.start()
  registerPrIpc({
    handle: (name, fn) => { ipcMain.handle(name, (_e, ...args: unknown[]) => fn(...args)) },
    gateway: prGateway, currentBranch, onPrStateChanged: async (cwd) => { prs.expire(await mainWorktreeRoot(cwd).catch(() => cwd)) },
    store, trusted: (cwd) => isConfigTrusted(store, cwd), autoMerges, onTabMerge: (cwd, n) => store.setTabMerge(cwd, n), tabMergeOf: (cwd) => store.tabMerge(cwd), lock: cleanupLock,
    reviewQueue
  })
  const orphans = new OrphanTracker()
  const live: LiveProcesses = {
    sessions: (cwd) => sessions.liveCount(cwd),
    terminals: (cwd) => terminals.runningIn(cwd),
    stopSessions: (cwd) => sessions.stopIn(cwd),
    killTerminals: (cwd) => terminals.killIn(cwd)
  }
  /** Removes a worktree, ends what ran there and forgets what the store kept for it. */
  const removeAndForget = async (repo: string, path: string, force: boolean): Promise<void> => {
    await removeAndStop(repo, path, force, live, removeWorktree)
    const reviewed = forgetWorktree(store, path)
    clearSharedReads()
    // Removed by the merged-PR watch or the sidebar: its « Relectures terminées » row must go too.
    if (reviewed) void reviewQueue.refresh()
  }
  // PRs merged on GitHub outside the tab close their worktree, without a dialog.
  const mergedWatch = createMergedWatch({
    store, gateway: prGateway, worktrees: cachedWorktrees, isAncestor, ignoredWork, lock: cleanupLock, broadcast,
    cleanup: async (cwd, req) => {
      try {
        return await cleanupAfterMerge(cwd, req, { gateway: prGateway, store, trusted: await isConfigTrusted(store, cwd) })
      } finally {
        clearSharedReads()
      }
    },
    remove: (repo, cwd) => removeAndForget(repo, cwd, false),
    deleteLocal: (repo, branch) => deleteLocalAfterMerge(prGateway, repo, branch).finally(clearSharedReads),
    setInterval: (fn, ms) => setInterval(fn, ms)
  })
  mergedWatch.start()

  ipcMain.handle('repo:openPrs', (_e, repo: unknown, soon: unknown) => {
    assertPath(repo)
    return prs.get(repo, soon === true)
  })

  const attention: AttentionDeps = {
    // Orphans too: a session left in a folder that is gone can still ask a question.
    worktrees: async (repo) => [
      ...(await cachedWorktrees(repo).catch((): Worktree[] => [])),
      ...orphans.orphans(repo, live)
    ].map((w) => w.path),
    activity: (cwd) => sessions.activity(cwd)
  }
  const folderRepos = new TtlCache<string[]>(FOLDER_REPOS_TTL_MS)
  /** What a walk finds, and what scans knew there: a deleted repo can still hold a session. */
  const reposUnder = async (folder: string): Promise<string[]> => [
    ...new Set([...await folderRepos.get(folder, async () => (await findRepos(folder)).repos), ...orphans.repos(folder)])
  ]

  ipcMain.handle('repo:needsAttention', (_e, path: unknown, except: unknown) => {
    assertPath(path)
    if (except !== undefined) assertPath(except)
    return folderNeedsAttention(path, reposUnder, attention, except)
  })

  ipcMain.handle('settings:trustedRepos', () => store.trustedRepos)

  ipcMain.handle('settings:revokeRepo', (_e, root: unknown) => {
    assertPath(root)
    store.revokeRepo(root)
  })

  const account = new TtlCache<ClaudeAccount>(ACCOUNT_TTL_MS)

  // The key goes in, never out: the renderer only learns whether one is set.
  ipcMain.handle('settings:apiKeyStatus', () => ({ set: store.hasApiKey(), encryptionAvailable: store.encryptionAvailable, readable: store.apiKeyReadable() }))

  ipcMain.handle('settings:saveApiKey', (_e, key: unknown) => {
    if (key !== null && (typeof key !== 'string' || key.length > 512 || /\s/.test(key))) throw new Error('Clé API invalide')
    store.saveApiKey(key)
    account.clear()
  })

  // Asked at launch and on each focus: `claude auth status` runs at most once per 5 minutes.
  ipcMain.handle('account:claude', () => account.get('claude', async () => {
    const read = await readClaudeAccount({ run: runAccount, hasApiKey: store.hasApiKey() })
    // A failed read (no PATH yet, a hiccup) must not stick for five minutes.
    if (read.method === 'unknown') account.clear()
    return read
  }))

  setBaseOverride(async (cwd) => store.repoBases[await mainWorktreeRoot(cwd)])

  ipcMain.handle('repo:open', async (e) => {
    const win = BrowserWindow.fromWebContents(e.sender)
    const opts: Electron.OpenDialogOptions = { properties: ['openDirectory'], title: 'Ouvrir un dépôt git ou un dossier de dépôts' }
    const res = win ? await dialog.showOpenDialog(win, opts) : await dialog.showOpenDialog(opts)
    if (res.canceled || res.filePaths.length === 0) return null
    const folder = await resolveOpenedFolder(res.filePaths[0])
    store.addRecentRepo(folder)
    onRecentRepo()
    return folder
  })

  ipcMain.handle('repo:select', async (_e, path: unknown) => {
    assertPath(path)
    let folder: string
    try {
      folder = await resolveOpenedFolder(path)
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') return null
      throw err
    }
    store.addRecentRepo(folder)
    onRecentRepo()
    return folder
  })

  ipcMain.handle('workspace:scan', async (_e, root: unknown) => {
    assertPath(root)
    const scan = await scanWorkspace(root)
    orphans.observeScan(scan)
    // Every repo of a multi-repo folder, not just the one shown: its merged worktrees close too.
    for (const repo of new Set(scan.entries.map((e) => e.repo))) mergedWatch.addRepo(repo)
    return scan
  })

  ipcMain.handle('workspace:lastEntry', (_e, folder: unknown) => {
    assertPath(folder)
    return store.lastEntries[folder] ?? null
  })

  ipcMain.handle('workspace:setLastEntry', (_e, folder: unknown, path: unknown) => {
    assertPath(folder)
    assertPath(path)
    store.setLastEntry(folder, path)
  })

  ipcMain.handle('workspace:groups', (_e, folder: unknown) => {
    assertPath(folder)
    return store.worktreeGroups(folder)
  })

  ipcMain.handle('workspace:setGroups', (_e, folder: unknown, groups: unknown) => {
    assertPath(folder)
    store.setWorktreeGroups(folder, parseGroups(groups))
  })

  ipcMain.handle('workflows:list', () => store.workflows())

  ipcMain.handle('workflows:save', (_e, workflow: unknown) => {
    store.saveWorkflow(workflow)
    return store.workflows()
  })

  ipcMain.handle('workflows:delete', (_e, id: unknown) => {
    if (typeof id !== 'string') throw new Error('Identifiant de workflow invalide')
    store.deleteWorkflow(id)
    return store.workflows()
  })

  ipcMain.handle('workflows:reorder', (_e, ids: unknown) => {
    if (!Array.isArray(ids) || ids.length > MAX_WORKFLOWS || !ids.every((id): id is string => typeof id === 'string')) {
      throw new Error('Ordre des workflows invalide')
    }
    store.reorderWorkflows(ids)
    return store.workflows()
  })

  ipcMain.handle('repo:setBase', async (_e, repo: unknown, branch: unknown) => {
    assertPath(repo)
    const picked = parseRepoBase(branch)
    const base = picked === null ? null : (await resolveCompareRef(repo, picked)).name
    store.setRepoBase(await mainWorktreeRoot(repo), base)
    clearSharedReads()
  })

  ipcMain.handle('repo:base', async (_e, repo: unknown) => {
    assertPath(repo)
    return store.repoBases[await mainWorktreeRoot(repo)] ?? null
  })

  ipcMain.handle('repo:recent', () => store.recentRepos)

  ipcMain.handle('repo:trust', (_e, cwd: unknown) => {
    assertPath(cwd)
    return repoTrust(store, cwd)
  })

  ipcMain.handle('repo:trustRepo', (_e, cwd: unknown, configHash: unknown) => {
    assertPath(cwd)
    assertId(configHash)
    return approveConfig(store, cwd, configHash)
  })

  ipcMain.handle('repo:launchTrust', (_e, cwd: unknown) => {
    assertPath(cwd)
    return launchTrust(store, cwd)
  })

  ipcMain.handle('repo:trustLaunch', (_e, cwd: unknown, configHash: unknown) => {
    assertPath(cwd)
    assertId(configHash)
    return approveLaunch(store, cwd, configHash)
  })

  ipcMain.handle('shell:openExternal', (_e, url: unknown) => openExternalUrl(url, (u) => shell.openExternal(u)))

  registerCodeIpc(broadcast, lsp, (cwd) => compareBaseAt(store, cwd, cachedBaseRef))
  registerTicketIpc(tickets, store, {
    activity: (cwd) => sessions.activity(cwd),
    sessions: (cwd) => live.sessions(cwd),
    trusted: (cwd) => isConfigTrusted(store, cwd),
    prs: prGateway
  })
  registerMockupIpc(mockups)
  registerMockupViewIpc(new MockupViewManager({
    openExternal: (u) => shell.openExternal(u),
    override: mockupViewOverride({ isPackaged: app.isPackaged, env: process.env })
  }))

  ipcMain.handle('worktree:list', async (_e, repo: unknown) => {
    assertPath(repo)
    // Git cannot say it: a deleted repo lists nothing, and what runs in it becomes orphans.
    const list = await access(repo).then(() => cachedWorktrees(repo), (e: NodeJS.ErrnoException) => {
      if (e.code === 'ENOENT') return []
      throw e
    })
    orphans.observe(repo, list)
    for (const w of list) if (w.branch !== null) store.recordBranch(w.path, w.branch)
    // Branches deleted since forget the base they were stacked on.
    const main = list.find((w) => w.isMain)
    if (main) mergedWatch.addRepo(main.path)
    if (main) await localBranches(main.path).then((b) => store.pruneBranchBases(main.path, b), () => undefined)
    return list
  })

  ipcMain.handle('worktree:orphans', (_e, root: unknown) => {
    assertPath(root)
    return orphans.orphansUnder(root, live)
  })

  const stats = new Coalescer<WorktreeStats>()
  ipcMain.handle('worktree:stats', (_e, cwd: unknown) => {
    assertPath(cwd)
    return stats.run(cwd, async () => {
      const [read, setAside] = await Promise.all([worktreeStats(cwd, (await cachedBaseRef(cwd)).ref), hasSetAsideChanges(cwd)])
      return { ...read, setAside }
    })
  })

  ipcMain.handle('worktree:defaultBase', (_e, cwd: unknown) => {
    assertPath(cwd)
    return cachedBaseRef(cwd).catch(() => null)
  })

  ipcMain.handle('worktree:create', async (_e, repo: unknown, raw: unknown) => {
    assertPath(repo)
    const o = parseNewWorktree(raw)
    const base = o.existing ? undefined : o.base ?? (await cachedBaseRef(repo)).ref
    const defaultBase = o.base !== undefined && !o.existing ? await cachedBaseRef(repo).catch(() => null) : null
    const created = await createWorktree(repo, { ...o, base, trusted: await isConfigTrusted(store, repo) })
    // Only a base other than the repo's own says the branch is stacked.
    if (o.base !== undefined && !o.existing && o.base !== defaultBase?.name && o.base !== defaultBase?.ref) {
      store.setBranchBase(await mainWorktreeRoot(repo), o.branch, o.base)
    }
    store.recordBranch(created.path, o.branch)
    clearSharedReads()
    return created
  })

  ipcMain.handle('worktree:risks', async (_e, repo: unknown, path: unknown) => {
    assertPath(repo)
    assertPath(path)
    const mark = Object.hasOwn(store.reviewWorktrees(), path) ? store.reviewWorktrees()[path] : undefined
    const risks = await removalRisks(path, await risksBase(repo, mark, (await cachedBaseRef(repo)).ref))
    // Deleted even without --force, and no status shows them.
    const ignored = await ignoredWork(path)
    return { ...risks, ignored, sessions: live.sessions(path), terminals: live.terminals(path) }
  })

  ipcMain.handle('worktree:remove', async (_e, repo: unknown, path: unknown, force: unknown) => {
    assertPath(repo)
    assertPath(path)
    // Not while the merged-PR watch, the tab or a review cleanup is at it: one of the two would fail halfway.
    await runExclusive(cleanupLock, path, () => removeAndForget(repo, path, force === true))
  })

  ipcMain.handle('pr:removeReviewWorktree', async (_e, path: unknown, force: unknown) => {
    assertPath(path)
    await removeReviewWorktree({
      marks: () => store.reviewWorktrees(), remove: removeAndForget, lock: cleanupLock,
      deleteBranch: (root, branch) => deleteReviewBranch(root, branch).finally(clearSharedReads),
      deletePullRef
    }, path, force === true)
  })

  ipcMain.handle('worktree:switchInfo', async (_e, path: unknown) => {
    assertPath(path)
    const [branches, dirty] = await Promise.all([switchableBranches(path), dirtyCount(path)])
    return { branches, dirty, sessions: live.sessions(path) }
  })

  ipcMain.handle('worktree:switch', async (_e, path: unknown, branch: unknown) => {
    assertPath(path)
    if (typeof branch !== 'string' || branch === '') throw new Error('Branche manquante')
    try {
      const result = await switchBranch(path, branch, { trusted: await isConfigTrusted(store, path) })
      const now = await currentBranch(path).catch(() => null)
      if (now !== null) store.recordBranch(path, now)
      return result
    } finally {
      clearSharedReads()
    }
  })
  return { reviewQueue }
}
