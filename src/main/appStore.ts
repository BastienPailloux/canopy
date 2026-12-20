import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname, isAbsolute } from 'node:path'
import type { CanopyConfig } from '../shared/api'
import type { LinearLink } from '../shared/linear'
import type { AutoMergeEntry } from '../shared/pr'
import type { ReviewMark } from '../shared/reviewQueue'
import { EMPTY_GROUPS, readGroups, type WorktreeGroups } from '../shared/worktreeGroups'
import { DEFAULT_WORKFLOWS, MAX_WORKFLOWS, parseWorkflow, readWorkflows, type Workflow } from '../shared/workflows'
import { validateConfig } from './terminal/config'

const MAX_RECENT = 10
const MAX_BRANCH_HISTORY = 50

/** The part of Electron's `safeStorage` the store needs (the macOS keychain). */
export interface SecretCipher {
  isEncryptionAvailable(): boolean
  encryptString(plain: string): Buffer
  decryptString(encrypted: Buffer): string
}

/** Thrown when the key cannot be encrypted: it is never stored in clear. */
export class EncryptionUnavailableError extends Error {
  constructor(message = "Le trousseau macOS n'est pas disponible : la clé API n'a pas été enregistrée.") {
    super(message)
    this.name = 'EncryptionUnavailableError'
  }
}

/** The OAuth state of the Linear connection (SDK client registration, tokens, PKCE verifier); `expired`: Linear refused the tokens. */
export interface LinearAuthState { client?: unknown; tokens?: unknown; verifier?: string; expired?: boolean }

interface State {
  recentRepos: string[]
  /** Hashes of the project configs sessions may load, by main worktree root. */
  approvedConfigs: Record<string, string[]>
  /**
   * Hashes of `.canopy/config.json` alone the terminal may run, by main worktree root. Kept apart from `approvedConfigs`:
   * approving a PR's commands to test it must not let sessions load the hooks and MCP servers it brings.
   */
  approvedLaunchConfigs: Record<string, string[]>
  ports: Record<string, Record<string, number>>
  /** Base branch picked for a repo, by main worktree root. */
  repoBases: Record<string, string>
  /** Base of a stacked branch, by main worktree root then branch. */
  branchBases: Record<string, Record<string, string>>
  /** Launched Linear issues, by main worktree root then issue id. */
  linearLinks: Record<string, Record<string, LinearLink>>
  /** Branches checked out in each worktree, most recent last. */
  branchHistory: Record<string, string[]>
  /** Auto-merges enabled from the PR tab and still pending, by worktree. */
  autoMerges: Record<string, AutoMergeEntry>
  /** The PR last merged (or put on auto-merge) from the tab, by worktree: the merged-PR watch leaves it to the tab. */
  tabMerges: Record<string, number>
  /** Worktrees « Tester » created for a PR under review, by path: offered for cleanup once the review is over. */
  reviewWorktrees: Record<string, ReviewMark>
  /** « Tester la PR » config set in the settings, by main worktree root. Replaces `.canopy/config.json`. */
  launchConfigs: Record<string, CanopyConfig>
  /** Worktree last selected in each recent folder. */
  lastEntries: Record<string, string>
  /** User-made sidebar groups of worktrees, by folder. Folders without groups have no key. */
  worktreeGroups: Record<string, WorktreeGroups>
  /** Workflows of the settings, in the user's order. Typed by the user: launching one needs no approval. */
  workflows: Workflow[]
  prefs: Record<string, unknown>
  /** PATH of the last login shell env that resolved, to start with while the next one resolves. */
  loginPath?: string
  /** The Anthropic API key, encrypted with `safeStorage` and base64 encoded. */
  apiKey?: string
  /** `LinearAuthState` as JSON, encrypted with `safeStorage` and base64 encoded. */
  linearAuth?: string
}

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v)

const copyWorkflow = (w: Workflow): Workflow =>
  ({ ...w, scope: w.scope.kind === 'all' ? { kind: 'all' } : { kind: 'repos', roots: [...w.scope.roots] } })

/** Validates each field on its own: a bad field resets to its default, the rest is kept. */
function sanitize(raw: unknown): State {
  const state: State = { recentRepos: [], approvedConfigs: {}, approvedLaunchConfigs: {}, ports: {}, repoBases: {}, branchBases: {}, linearLinks: {}, branchHistory: {}, autoMerges: {}, tabMerges: {}, reviewWorktrees: {}, launchConfigs: {}, lastEntries: {}, worktreeGroups: {}, workflows: [], prefs: {} }
  // A file without the key (first launch) gets the defaults; an empty list is the user's choice and stays empty.
  // Not written now: the next save does. Until then each launch seeds the same, its id being fixed.
  state.workflows = isRecord(raw) && Array.isArray(raw.workflows) ? readWorkflows(raw.workflows) : DEFAULT_WORKFLOWS.map(copyWorkflow)
  if (!isRecord(raw)) return state
  if (Array.isArray(raw.recentRepos)) {
    state.recentRepos = [...new Set(raw.recentRepos.filter((r): r is string => typeof r === 'string'))].slice(0, MAX_RECENT)
  }
  for (const key of ['approvedConfigs', 'approvedLaunchConfigs'] as const) {
    const approved = raw[key]
    if (!isRecord(approved)) continue
    for (const [root, hashes] of Object.entries(approved)) {
      if (Array.isArray(hashes)) state[key][root] = [...new Set(hashes.filter((h): h is string => typeof h === 'string'))]
    }
  }
  if (isRecord(raw.ports)) {
    for (const [wt, services] of Object.entries(raw.ports)) {
      if (!isRecord(services)) continue
      const clean: Record<string, number> = {}
      for (const [name, port] of Object.entries(services)) if (typeof port === 'number') clean[name] = port
      state.ports[wt] = clean
    }
  }
  if (isRecord(raw.repoBases)) {
    for (const [repo, base] of Object.entries(raw.repoBases)) if (typeof base === 'string' && base !== '') state.repoBases[repo] = base
  }
  if (isRecord(raw.branchBases)) {
    for (const [root, branches] of Object.entries(raw.branchBases)) {
      if (!isRecord(branches)) continue
      const clean = Object.entries(branches).filter((e): e is [string, string] => typeof e[1] === 'string' && e[1] !== '')
      if (clean.length > 0) state.branchBases[root] = Object.fromEntries(clean)
    }
  }
  if (isRecord(raw.linearLinks)) {
    for (const [root, links] of Object.entries(raw.linearLinks)) {
      if (!isRecord(links)) continue
      const clean: Record<string, LinearLink> = {}
      for (const [id, l] of Object.entries(links)) {
        if (isRecord(l) && typeof l.branch === 'string' && typeof l.worktree === 'string' && typeof l.base === 'string') {
          clean[id] = { branch: l.branch, worktree: l.worktree, base: l.base }
        }
      }
      if (Object.keys(clean).length > 0) state.linearLinks[root] = clean
    }
  }
  if (isRecord(raw.branchHistory)) {
    for (const [wt, branches] of Object.entries(raw.branchHistory)) {
      if (!isAbsolute(wt) || !Array.isArray(branches)) continue
      const clean = [...new Set(branches.filter((b): b is string => typeof b === 'string' && b !== ''))].slice(-MAX_BRANCH_HISTORY)
      if (clean.length > 0) state.branchHistory[wt] = clean
    }
  }
  if (isRecord(raw.autoMerges)) {
    for (const [wt, e] of Object.entries(raw.autoMerges)) {
      if (isAbsolute(wt) && isRecord(e) && typeof e.number === 'number' && Number.isSafeInteger(e.number) && e.number > 0 &&
        typeof e.branch === 'string' && e.branch !== '' && typeof e.headOid === 'string' && e.headOid !== '' && typeof e.cleanup === 'boolean') {
        state.autoMerges[wt] = { number: e.number, branch: e.branch, headOid: e.headOid, cleanup: e.cleanup }
      }
    }
  }
  if (isRecord(raw.tabMerges)) {
    for (const [wt, n] of Object.entries(raw.tabMerges)) {
      if (isAbsolute(wt) && typeof n === 'number' && Number.isSafeInteger(n) && n > 0) state.tabMerges[wt] = n
    }
  }
  if (isRecord(raw.reviewWorktrees)) {
    for (const [wt, m] of Object.entries(raw.reviewWorktrees)) {
      if (isAbsolute(wt) && isRecord(m) && typeof m.root === 'string' && isAbsolute(m.root) && typeof m.owner === 'string' && m.owner !== '' &&
        typeof m.name === 'string' && m.name !== '' && typeof m.number === 'number' && Number.isSafeInteger(m.number) && m.number > 0 &&
        typeof m.title === 'string' && typeof m.branch === 'string' && m.branch !== '' && typeof m.fork === 'boolean') {
        state.reviewWorktrees[wt] = { root: m.root, owner: m.owner, name: m.name, number: m.number, title: m.title, branch: m.branch, fork: m.fork }
      }
    }
  }
  if (isRecord(raw.launchConfigs)) {
    for (const [root, config] of Object.entries(raw.launchConfigs)) {
      try {
        state.launchConfigs[root] = validateConfig(config, 'Réglage')
      } catch {
        // Dropped: the repo falls back to its file.
      }
    }
  }
  if (isRecord(raw.lastEntries)) {
    for (const [folder, path] of Object.entries(raw.lastEntries)) if (typeof path === 'string' && path !== '') state.lastEntries[folder] = path
  }
  if (isRecord(raw.worktreeGroups)) {
    for (const [folder, value] of Object.entries(raw.worktreeGroups)) {
      // Keys go into a plain object: `__proto__` would replace its prototype.
      if (!isAbsolute(folder)) continue
      const groups = readGroups(value)
      if (groups.groups.length > 0) state.worktreeGroups[folder] = groups
    }
  }
  if (isRecord(raw.prefs)) state.prefs = raw.prefs
  if (typeof raw.loginPath === 'string' && raw.loginPath !== '') state.loginPath = raw.loginPath
  if (typeof raw.apiKey === 'string' && raw.apiKey !== '') state.apiKey = raw.apiKey
  if (typeof raw.linearAuth === 'string' && raw.linearAuth !== '') state.linearAuth = raw.linearAuth
  return state
}

/** App-wide state persisted as JSON. Atomic writes; a corrupt file yields defaults. */
export class AppStore {
  private state: State

  constructor(private readonly file: string, private readonly cipher?: SecretCipher) {
    let raw: unknown
    try {
      raw = JSON.parse(readFileSync(file, 'utf8'))
    } catch {
      raw = undefined
    }
    this.state = sanitize(raw)
  }

  get recentRepos(): string[] { return this.state.recentRepos }
  get ports(): State['ports'] { return this.state.ports }
  get repoBases(): Record<string, string> { return this.state.repoBases }
  get lastEntries(): Record<string, string> { return this.state.lastEntries }
  get loginPath(): string | undefined { return this.state.loginPath }
  get prefs(): Record<string, unknown> { return this.state.prefs }

  addRecentRepo(path: string): void {
    this.state.recentRepos = [path, ...this.state.recentRepos.filter((r) => r !== path)].slice(0, MAX_RECENT)
    this.save()
  }

  /** Whether any config of this repo was approved. Says nothing of the config a session would load. */
  isRepoTrusted(root: string): boolean {
    return (this.state.approvedConfigs[root] ?? []).length > 0
  }

  isConfigApproved(root: string, hash: string): boolean {
    return this.state.approvedConfigs[root]?.includes(hash) ?? false
  }

  approveConfig(root: string, hash: string): void {
    if (this.isConfigApproved(root, hash)) return
    this.state.approvedConfigs[root] = [...(this.state.approvedConfigs[root] ?? []), hash]
    this.save()
  }

  /** Only this list: a full approval also covers the terminal, but the caller checks it with its own hash. */
  isLaunchApproved(root: string, hash: string): boolean {
    return this.state.approvedLaunchConfigs[root]?.includes(hash) ?? false
  }

  approveLaunch(root: string, hash: string): void {
    if (this.isLaunchApproved(root, hash)) return
    this.state.approvedLaunchConfigs[root] = [...(this.state.approvedLaunchConfigs[root] ?? []), hash]
    this.save()
  }

  /** Repos with at least one approved config, for sessions or the terminal. */
  get trustedRepos(): string[] {
    const { approvedConfigs, approvedLaunchConfigs } = this.state
    const roots = new Set([...Object.keys(approvedConfigs), ...Object.keys(approvedLaunchConfigs)])
    return [...roots].filter((root) => (approvedConfigs[root] ?? []).length > 0 || (approvedLaunchConfigs[root] ?? []).length > 0)
  }

  revokeRepo(root: string): void {
    delete this.state.approvedConfigs[root]
    delete this.state.approvedLaunchConfigs[root]
    this.save()
  }

  setPorts(worktree: string, ports: Record<string, number>): void {
    this.state.ports[worktree] = ports
    this.save()
  }

  /** Frees the ports kept for a worktree: once it is gone, another may take them. */
  forgetPorts(worktree: string): void {
    if (!Object.hasOwn(this.state.ports, worktree)) return
    delete this.state.ports[worktree]
    this.save()
  }

  /** Remembers the base branch of a repo (its main worktree root), or forgets it with null. */
  setRepoBase(repo: string, branch: string | null): void {
    if (branch === null) delete this.state.repoBases[repo]
    else this.state.repoBases[repo] = branch
    this.save()
  }

  branchBase(root: string, branch: string): string | undefined {
    const bases = this.state.branchBases[root]
    return bases !== undefined && Object.hasOwn(bases, branch) ? bases[branch] : undefined
  }

  /** Remembers what `branch` was stacked on, or forgets it with null. */
  setBranchBase(root: string, branch: string, base: string | null): void {
    const bases = new Map(Object.entries(this.state.branchBases[root] ?? {}))
    if (base === null) bases.delete(branch)
    else bases.set(branch, base)
    if (bases.size === 0) delete this.state.branchBases[root]
    else this.state.branchBases[root] = Object.fromEntries(bases)
    this.save()
  }

  /** Main worktree roots holding launched Linear issues. */
  linearLinkRoots(): string[] {
    return Object.keys(this.state.linearLinks)
  }

  linearLinks(root: string): Record<string, LinearLink> {
    return { ...(this.state.linearLinks[root] ?? {}) }
  }

  /** Links a Linear issue to its launched branch, or forgets the link with null. */
  setLinearLink(root: string, id: string, link: LinearLink | null): void {
    const links = new Map(Object.entries(this.state.linearLinks[root] ?? {}))
    if (link === null) links.delete(id)
    else links.set(id, { ...link })
    if (links.size === 0) delete this.state.linearLinks[root]
    else this.state.linearLinks[root] = Object.fromEntries(links)
    this.save()
  }

  /** Notes `branch` as the latest checked out in `worktree`. */
  recordBranch(worktree: string, branch: string): void {
    const known = this.branchHistory(worktree)
    // worktree:list records on every poll: do not rewrite the file when nothing changed.
    if (known[known.length - 1] === branch) return
    const history = known.filter((b) => b !== branch)
    history.push(branch)
    this.state.branchHistory[worktree] = history.slice(-MAX_BRANCH_HISTORY)
    this.save()
  }

  branchHistory(worktree: string): string[] {
    return Object.hasOwn(this.state.branchHistory, worktree) ? [...this.state.branchHistory[worktree]] : []
  }

  forgetBranchHistory(worktree: string): void {
    if (!Object.hasOwn(this.state.branchHistory, worktree)) return
    delete this.state.branchHistory[worktree]
    this.save()
  }

  get autoMerges(): Record<string, AutoMergeEntry> { return { ...this.state.autoMerges } }

  /** Remembers the auto-merge enabled in `worktree`, or forgets it with null. */
  setAutoMerge(worktree: string, entry: AutoMergeEntry | null): void {
    if (entry === null) {
      if (!Object.hasOwn(this.state.autoMerges, worktree)) return
      delete this.state.autoMerges[worktree]
    } else {
      this.state.autoMerges[worktree] = { ...entry }
    }
    this.save()
  }

  /** The PR merged from the tab in `worktree`, if any. */
  tabMerge(worktree: string): number | undefined {
    return Object.hasOwn(this.state.tabMerges, worktree) ? this.state.tabMerges[worktree] : undefined
  }

  /** Remembers the PR merged from the tab in `worktree`, or forgets it with null. */
  setTabMerge(worktree: string, number: number | null): void {
    if (number === null) {
      if (!Object.hasOwn(this.state.tabMerges, worktree)) return
      delete this.state.tabMerges[worktree]
    } else {
      this.state.tabMerges[worktree] = number
    }
    this.save()
  }

  reviewWorktrees(): Record<string, ReviewMark> {
    return Object.fromEntries(Object.entries(this.state.reviewWorktrees).map(([p, m]) => [p, { ...m }]))
  }

  /** Marks `worktree` as opened for the review of a PR, or forgets the mark with null. */
  setReviewWorktree(worktree: string, mark: ReviewMark | null): void {
    if (mark === null) {
      if (!Object.hasOwn(this.state.reviewWorktrees, worktree)) return
      delete this.state.reviewWorktrees[worktree]
    } else {
      this.state.reviewWorktrees[worktree] = { ...mark }
    }
    this.save()
  }

  /** Forgets the bases and Linear links of branches that no longer exist. */
  pruneBranchBases(root: string, existing: string[]): void {
    let changed = false
    const bases = this.state.branchBases[root]
    if (bases !== undefined) {
      const keep = Object.entries(bases).filter(([b]) => existing.includes(b))
      if (keep.length !== Object.keys(bases).length) {
        changed = true
        if (keep.length === 0) delete this.state.branchBases[root]
        else this.state.branchBases[root] = Object.fromEntries(keep)
      }
    }
    const links = this.state.linearLinks[root]
    if (links !== undefined) {
      const keep = Object.entries(links).filter(([, l]) => existing.includes(l.branch))
      if (keep.length !== Object.keys(links).length) {
        changed = true
        if (keep.length === 0) delete this.state.linearLinks[root]
        else this.state.linearLinks[root] = Object.fromEntries(keep)
      }
    }
    if (changed) this.save()
  }

  /** The « Tester la PR » config set in the settings for this repo, or null. */
  launchConfig(root: string): CanopyConfig | null {
    return Object.hasOwn(this.state.launchConfigs, root) ? this.state.launchConfigs[root] : null
  }

  /** Sets the repo's config, or forgets it with null so that `.canopy/config.json` applies again. */
  setLaunchConfig(root: string, config: CanopyConfig | null): void {
    if (config === null) delete this.state.launchConfigs[root]
    else this.state.launchConfigs[root] = config
    this.save()
  }

  /** Remembers the worktree selected in `folder`. Folders that left the recents are dropped: nothing reopens them. */
  setLastEntry(folder: string, path: string): void {
    const kept = Object.entries(this.state.lastEntries).filter(([f]) => this.state.recentRepos.includes(f))
    this.state.lastEntries = { ...Object.fromEntries(kept), [folder]: path }
    this.save()
  }

  worktreeGroups(folder: string): WorktreeGroups {
    return this.state.worktreeGroups[folder] ?? EMPTY_GROUPS
  }

  /**
   * Stores the groups of `folder` (none = forget the key). A folder outside the recents is ignored: the renderer only
   * saves for the open one. Folders that left the recents are dropped, like last entries.
   */
  setWorktreeGroups(folder: string, groups: WorktreeGroups): void {
    if (!this.state.recentRepos.includes(folder)) return
    const kept = Object.entries(this.state.worktreeGroups).filter(([f]) => f !== folder && this.state.recentRepos.includes(f))
    this.state.worktreeGroups = Object.fromEntries(kept)
    if (groups.groups.length > 0) this.state.worktreeGroups[folder] = groups
    this.save()
  }

  workflows(): Workflow[] {
    return this.state.workflows.map(copyWorkflow)
  }

  /** Validates `raw` (throws a readable message), then replaces the workflow with its id or adds it last. */
  saveWorkflow(raw: unknown): void {
    const w = parseWorkflow(raw)
    const i = this.state.workflows.findIndex((x) => x.id === w.id)
    if (i >= 0) this.state.workflows[i] = w
    else if (this.state.workflows.length >= MAX_WORKFLOWS) throw new Error(`Pas plus de ${MAX_WORKFLOWS} workflows.`)
    else this.state.workflows.push(w)
    this.save()
  }

  deleteWorkflow(id: string): void {
    const kept = this.state.workflows.filter((w) => w.id !== id)
    if (kept.length === this.state.workflows.length) return
    this.state.workflows = kept
    this.save()
  }

  /** `ids` must list every workflow once: an order built on a stale list is refused rather than lose one. */
  reorderWorkflows(ids: string[]): void {
    const byId = new Map(this.state.workflows.map((w) => [w.id, w]))
    if (ids.length !== byId.size || new Set(ids).size !== ids.length || !ids.every((id) => byId.has(id))) {
      throw new Error('Ordre des workflows invalide')
    }
    this.state.workflows = ids.map((id) => byId.get(id) as Workflow)
    this.save()
  }

  setLoginPath(path: string): void {
    if (this.state.loginPath === path) return
    this.state.loginPath = path
    this.save()
  }

  /** Whether a key is stored. The key itself never leaves the main process. */
  hasApiKey(): boolean {
    return this.state.apiKey !== undefined
  }

  /** Stores the key encrypted, or removes it with null. Throws `EncryptionUnavailableError` rather than store it in clear. */
  saveApiKey(key: string | null): void {
    if (key === null || key === '') {
      delete this.state.apiKey
    } else {
      if (!this.cipher?.isEncryptionAvailable()) throw new EncryptionUnavailableError()
      this.state.apiKey = this.cipher.encryptString(key).toString('base64')
    }
    this.save()
  }

  /** The stored key in clear, or null when none is stored or it cannot be decrypted (keychain locked, app re-signed). */
  private decryptApiKey(): string | null {
    if (this.state.apiKey === undefined || !this.cipher?.isEncryptionAvailable()) return null
    try {
      return this.cipher.decryptString(Buffer.from(this.state.apiKey, 'base64'))
    } catch {
      return null
    }
  }

  /** `ANTHROPIC_API_KEY` if a key is stored and readable, else nothing: sessions then use the personal Claude login. */
  apiKeyEnv(): Record<string, string> {
    const key = this.decryptApiKey()
    return key ? { ANTHROPIC_API_KEY: key } : {}
  }

  /** False only when a key is stored but cannot be read back: it must then be entered again. */
  apiKeyReadable(): boolean {
    if (this.state.apiKey === undefined) return true
    return this.decryptApiKey() !== null
  }

  /** The stored Linear OAuth state, or null when none is stored or it cannot be decrypted. */
  linearAuth(): LinearAuthState | null {
    if (this.state.linearAuth === undefined || !this.cipher?.isEncryptionAvailable()) return null
    try {
      const v: unknown = JSON.parse(this.cipher.decryptString(Buffer.from(this.state.linearAuth, 'base64')))
      if (!isRecord(v)) return null
      return {
        ...(v.client !== undefined ? { client: v.client } : {}),
        ...(v.tokens !== undefined ? { tokens: v.tokens } : {}),
        ...(typeof v.verifier === 'string' ? { verifier: v.verifier } : {}),
        ...(v.expired === true ? { expired: true } : {}),
      }
    } catch {
      return null
    }
  }

  /** Stores the Linear OAuth state encrypted, or removes it with null. Throws `EncryptionUnavailableError` rather than store it in clear. */
  saveLinearAuth(s: LinearAuthState | null): void {
    if (s === null) {
      delete this.state.linearAuth
    } else {
      if (!this.cipher?.isEncryptionAvailable()) {
        throw new EncryptionUnavailableError("Le trousseau macOS n'est pas disponible : la connexion Linear n'a pas été enregistrée.")
      }
      this.state.linearAuth = this.cipher.encryptString(JSON.stringify(s)).toString('base64')
    }
    this.save()
  }

  get encryptionAvailable(): boolean {
    return this.cipher?.isEncryptionAvailable() === true
  }

  setPrefs(prefs: Record<string, unknown>): void {
    this.state.prefs = prefs
    this.save()
  }

  private save(): void {
    mkdirSync(dirname(this.file), { recursive: true })
    const tmp = `${this.file}.${process.pid}.tmp`
    writeFileSync(tmp, JSON.stringify(this.state, null, 2))
    renameSync(tmp, this.file)
  }
}
