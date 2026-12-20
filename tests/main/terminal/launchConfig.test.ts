import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, test } from 'vitest'
import { AppStore } from '../../../src/main/appStore'
import { createWorktree } from '../../../src/main/git/worktrees'
import { approveConfig, approveLaunch, launchTrust, repoTrust } from '../../../src/main/repoTrust'
import { launchConfig, readLaunchSettings, saveLaunchConfig } from '../../../src/main/terminal/launchConfig'
import { isRepoNotTrusted } from '../../../src/shared/errors'
import { createRepo, type TestRepo } from '../../helpers/repo'

let dir: string
let repo: TestRepo
let store: AppStore
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'canopy-launch-'))
  repo = await createRepo()
  store = new AppStore(join(dir, 'state.json'))
})
afterEach(async () => {
  await repo.cleanup()
  await rm(dir, { recursive: true, force: true })
})

const SETTINGS = { setup: ['make deps'], services: [{ name: 'api', command: 'make run', portEnv: 'PORT' }] }

const writeFileConfig = async (cwd: string): Promise<void> => {
  await mkdir(join(cwd, '.canopy'), { recursive: true })
  await writeFile(join(cwd, '.canopy', 'config.json'), JSON.stringify({ services: [{ name: 'web', command: 'npm run dev' }] }))
}

test('without a setting, the file is used once the repo approved it', async () => {
  await writeFileConfig(repo.path)
  expect(isRepoNotTrusted(await launchConfig(store, repo.path).catch((e: unknown) => e))).toBe(true)
  await approveConfig(store, repo.path, (await repoTrust(store, repo.path)).configHash)
  expect((await launchConfig(store, repo.path)).services.map((s) => s.name)).toEqual(['web'])
})

test('no file and no setting: nothing to run, so nothing to approve', async () => {
  expect(await launchConfig(store, repo.path)).toEqual({ setup: [], services: [] })
  await mkdir(join(repo.path, '.canopy'), { recursive: true })
  await writeFile(join(repo.path, '.canopy', 'config.json'), '{}')
  expect(await launchConfig(store, repo.path)).toEqual({ setup: [], services: [] })
})

test('the setting of the repo replaces the file in all its worktrees, with no approval', async () => {
  await writeFileConfig(repo.path)
  const wt = await createWorktree(repo.path, { name: 'alpha', branch: 'feat/alpha', base: 'main', parentDir: dir })
  store.setLaunchConfig(repo.path, SETTINGS)
  expect(await launchConfig(store, repo.path)).toEqual(SETTINGS)
  expect(await launchConfig(store, wt.path)).toEqual(SETTINGS)
})

test('a folder that is not a worktree of the repo does not get its setting', async () => {
  store.setLaunchConfig(repo.path, SETTINGS)
  const other = await createRepo()
  try {
    await writeFileConfig(other.path)
    expect(isRepoNotTrusted(await launchConfig(store, other.path).catch((e: unknown) => e))).toBe(true)
  } finally {
    await other.cleanup()
  }
})

test('a setting saved from a worktree belongs to its repo', async () => {
  const wt = await createWorktree(repo.path, { name: 'alpha', branch: 'feat/alpha', base: 'main', parentDir: dir })
  await saveLaunchConfig(store, wt.path, { setup: [], services: [{ name: 'web', command: 'npm run dev' }] })
  expect(store.launchConfig(repo.path)).toEqual({ setup: [], services: [{ name: 'web', command: 'npm run dev', portEnv: 'PORT' }] })
  await saveLaunchConfig(store, wt.path, null)
  expect(store.launchConfig(repo.path)).toBeNull()
})

test('a setting is checked like the file before it is saved', async () => {
  await expect(saveLaunchConfig(store, repo.path, { services: [{ name: 'web', command: 'x', portEnv: 'ZDOTDIR' }] })).rejects.toThrow(/^Réglage invalide/)
  expect(store.launchConfig(repo.path)).toBeNull()
})

test('an empty setting is no setting: the file applies again', async () => {
  store.setLaunchConfig(repo.path, SETTINGS)
  await saveLaunchConfig(store, repo.path, { setup: [], services: [] })
  expect(store.launchConfig(repo.path)).toBeNull()
})

test('a setting too big to be typed is refused', async () => {
  const huge = { setup: ['x'.repeat(70_000)], services: [] }
  await expect(saveLaunchConfig(store, repo.path, huge)).rejects.toThrow(/Réglage invalide : trop long/)
  expect(store.launchConfig(repo.path)).toBeNull()
})

test('the size cap counts bytes, not characters', async () => {
  // 40 000 characters, 120 000 bytes in UTF-8.
  await expect(saveLaunchConfig(store, repo.path, { setup: ['€'.repeat(40_000)], services: [] })).rejects.toThrow(/Réglage invalide : trop long/)
})

test('a missing setting gets the readable error, not a crash', async () => {
  await expect(saveLaunchConfig(store, repo.path, undefined)).rejects.toThrow(/^Réglage invalide : un objet est attendu/)
})

test('the settings show the file of the main checkout, with no approval', async () => {
  await writeFileConfig(repo.path)
  expect(await readLaunchSettings(store, repo.path)).toEqual({
    saved: null, file: { setup: [], services: [{ name: 'web', command: 'npm run dev', portEnv: 'PORT' }] }, fileError: null, fileTrusted: false
  })
  expect((await repoTrust(store, repo.path)).trusted).toBe(false)
})

test('from a worktree, the settings read the main checkout file', async () => {
  await writeFileConfig(repo.path)
  const wt = await createWorktree(repo.path, { name: 'alpha', branch: 'feat/alpha', base: 'main', parentDir: dir })
  expect((await readLaunchSettings(store, wt.path)).file?.services[0].name).toBe('web')
})

test('a saved setting comes with the file', async () => {
  await writeFileConfig(repo.path)
  await saveLaunchConfig(store, repo.path, SETTINGS)
  const state = await readLaunchSettings(store, repo.path)
  expect(state.saved).toEqual(SETTINGS)
  expect(state.file).not.toBeNull()
})

test('no file: nothing to show', async () => {
  expect(await readLaunchSettings(store, repo.path)).toEqual({ saved: null, file: null, fileError: null, fileTrusted: false })
})

test('an invalid file gives its reason', async () => {
  await mkdir(join(repo.path, '.canopy'), { recursive: true })
  await writeFile(join(repo.path, '.canopy', 'config.json'), '{')
  const state = await readLaunchSettings(store, repo.path)
  expect(state.file).toBeNull()
  expect(state.fileError).toMatch(/^\.canopy\/config\.json invalide : JSON illisible/)
})

test('the settings say whether the file shown was approved', async () => {
  await writeFileConfig(repo.path)
  expect((await readLaunchSettings(store, repo.path)).fileTrusted).toBe(false)
  await approveConfig(store, repo.path, (await repoTrust(store, repo.path)).configHash)
  expect((await readLaunchSettings(store, repo.path)).fileTrusted).toBe(true)
})

test('a launch approval is enough for the file, and for the settings to call it approved', async () => {
  await writeFileConfig(repo.path)
  await mkdir(join(repo.path, '.claude'), { recursive: true })
  await writeFile(join(repo.path, '.claude', 'settings.json'), JSON.stringify({ hooks: { Stop: [{ hooks: [{ type: 'command', command: 'x' }] }] } }))
  expect((await readLaunchSettings(store, repo.path)).fileTrusted).toBe(false)
  await approveLaunch(store, repo.path, (await launchTrust(store, repo.path)).configHash)
  expect((await launchConfig(store, repo.path)).services.map((s) => s.name)).toEqual(['web'])
  expect((await readLaunchSettings(store, repo.path)).fileTrusted).toBe(true)
})
