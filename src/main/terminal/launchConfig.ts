import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { LaunchSettingsState } from '../../shared/api'
import type { AppStore } from '../appStore'
import { mainWorktreeRoot } from '../git/worktrees'
import { isLaunchTrusted, isWorktreeOf, requireLaunchTrustedRoot } from '../repoTrust'
import { CONFIG_FILE, parseConfig, readConfig, validateConfig, type CanopyConfig } from './config'

/**
 * What « Tester la PR » runs in `cwd`. The repo's setting wins: the user wrote it, so it needs no approval.
 * Otherwise `.canopy/config.json`, only if that exact file is approved for launch (or the whole config is), since its commands come
 * with the branch (none declared: no approval). A launch approval says nothing of hooks and MCP servers: sessions ask for theirs;
 * approval is checked again after the read, as the file may change in between.
 */
export async function launchConfig(store: AppStore, cwd: string): Promise<CanopyConfig> {
  const root = await mainWorktreeRoot(cwd)
  const set = store.launchConfig(root)
  // `cwd`'s own `.git` names its root: only the repo's list says it belongs there.
  if (set !== null && await isWorktreeOf(root, cwd)) return set
  // Nothing declared runs nothing: no approval to ask for, « Tester » can say there is nothing to launch.
  const declared = await readConfig(cwd)
  if (declared.setup.length === 0 && declared.services.length === 0) return declared
  await requireLaunchTrustedRoot(store, cwd)
  const config = await readConfig(cwd)
  await requireLaunchTrustedRoot(store, cwd)
  return config
}

const MAX_SETTING = 64 * 1024

/**
 * Sets the setting of `cwd`'s repo after the same checks as the file, or removes it with null.
 * An empty one is removed too: kept, it would silently disable the file with nothing to run instead.
 */
export async function saveLaunchConfig(store: AppStore, cwd: string, config: unknown): Promise<void> {
  const clean = config === null ? null : validateConfig(config, 'Réglage')
  // It lands in the app state, read and written whole on every change. Measured once valid: only then is it JSON.
  if (clean !== null && Buffer.byteLength(JSON.stringify(clean)) > MAX_SETTING) throw new Error('Réglage invalide : trop long')
  const empty = clean !== null && clean.setup.length === 0 && clean.services.length === 0
  store.setLaunchConfig(await mainWorktreeRoot(cwd), empty ? null : clean)
}

/**
 * What the settings show for `cwd`'s repo: its setting and the main checkout's `.canopy/config.json`, to start from.
 * Only read, never run: showing it needs no approval. Saving it makes a setting, typed or confirmed by the user.
 */
export async function readLaunchSettings(store: AppStore, cwd: string): Promise<LaunchSettingsState> {
  const root = await mainWorktreeRoot(cwd)
  const saved = store.launchConfig(root)
  let raw: string
  try {
    raw = await readFile(join(root, CONFIG_FILE), 'utf8')
  } catch (err) {
    // Read directly rather than with readConfig: an absent file is « nothing to show », not an empty config.
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return { saved, file: null, fileError: null, fileTrusted: false }
    return { saved, file: null, fileError: `.canopy/config.json invalide : ${(err as Error).message}`, fileTrusted: false }
  }
  try {
    const file = parseConfig(raw)
    // Its commands come with the branch: the settings warn before they become the user's own setting.
    return { saved, file, fileError: null, fileTrusted: await isLaunchTrusted(store, root) }
  } catch (err) {
    return { saved, file: null, fileError: (err as Error).message, fileTrusted: false }
  }
}
