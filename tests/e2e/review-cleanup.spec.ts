import { _electron as electron, expect, test, type ElectronApplication, type Locator, type Page } from '@playwright/test'
import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { connect } from 'node:net'
import { appendFile, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import type { CanopyConfig } from '../../src/shared/api'
import { closeApp } from '../helpers/closeApp'
import { createRepo, type TestRepo } from '../helpers/repo'

// Cleaning up a review worktree from « À relire », end to end: the fake gateway says what the PRs are, a local bare repo stands for
// GitHub (through `insteadOf` in a global git config), and a tiny HTTP server is the service.
let repo: TestRepo
let userData: string
let app: ElectronApplication | undefined
let page: Page

const FIXTURE = resolve('tests/fixtures/gh/pr.json')
const GITHUB = 'https://github.com/acme/passports.git'
const GIT_ENV = {
  ...process.env, GIT_AUTHOR_NAME: 'Canopy Test', GIT_AUTHOR_EMAIL: 'test@canopy.local', GIT_COMMITTER_NAME: 'Canopy Test',
  GIT_COMMITTER_EMAIL: 'test@canopy.local', GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_SYSTEM: '/dev/null'
}
/** The fake GitHub: origin's URL leads there only through the app's global git config. */
const bare = (): string => join(dirname(repo.path), 'remote.git')
const git = (args: string[]): string => execFileSync('git', args, { cwd: repo.path, env: GIT_ENV }).toString().trim()

/** The service: answers on its PORT once listening, so that « Prêt » waits for it. */
const service = (): CanopyConfig['services'][number] =>
  ({ name: 'web', command: `'${process.execPath}' '${join(userData, 'server.js')}'`, portEnv: 'PORT' })

/** Pushes a branch with `files` (on top of main) as PR `number`'s head on the fake GitHub, its branch too unless a fork's. */
async function pushPr(number: number, branch: string, files: Record<string, string> = {}, fork = false): Promise<void> {
  git(['switch', '-c', `tmp-${number}`, 'main'])
  for (const [file, content] of Object.entries({ [`pr-${number}.txt`]: `${number}\n`, ...files })) await repo.commit(file, content)
  git(['push', bare(), `HEAD:refs/pull/${number}/head`, ...(fork ? [] : [`HEAD:refs/heads/${branch}`])])
  git(['switch', 'main'])
  git(['branch', '-D', `tmp-${number}`])
}

/** `pr.json` with more PRs of acme/passports in its review queue. */
async function fixtureWith(extra: Array<Record<string, unknown>>): Promise<string> {
  const f = JSON.parse(await readFile(FIXTURE, 'utf8')) as { reviewQueue: Array<Record<string, unknown>> }
  const mine = f.reviewQueue.find((q) => q.number === 87)!
  f.reviewQueue.push(...extra.map((e) => ({ ...mine, ...e })))
  const file = join(userData, 'pr.json')
  await writeFile(file, JSON.stringify(f))
  return file
}

async function launch(o: { launchConfig?: CanopyConfig; fixture?: string } = {}): Promise<void> {
  const state = { recentRepos: [repo.path], ports: {}, prefs: {}, ...(o.launchConfig ? { launchConfigs: { [repo.path]: o.launchConfig } } : {}) }
  await writeFile(join(userData, 'state.json'), JSON.stringify(state))
  const env = {
    ...process.env, CANOPY_FAKE_QUERY: '1', CANOPY_FAKE_GH: o.fixture ?? FIXTURE, SHELL: '/bin/bash',
    GIT_CONFIG_GLOBAL: join(userData, 'gitconfig')
  } as Record<string, string>
  delete env.ELECTRON_RUN_AS_NODE
  app = await electron.launch({ args: ['.', `--user-data-dir=${userData}`], env })
  page = await app.firstWindow()
  await expect(page.getByTestId('worktree').first()).toBeVisible({ timeout: 20_000 })
  // The browser is not opened: the URLs asked for are kept.
  await app.evaluate(({ shell }) => {
    const opened: string[] = []
    Object.assign(globalThis, { opened })
    shell.openExternal = async (url) => { opened.push(url) }
  })
}

const opened = (): Promise<string[]> => app!.evaluate(() => (globalThis as unknown as { opened: string[] }).opened)
const row = (n: number): Locator => page.getByTestId('review-row').filter({ hasText: `#${n}` })
const prTab = (): Locator => page.getByRole('navigation', { name: 'Vues' }).getByRole('button', { name: /^PR/ })
const toReview = (): Promise<void> => page.getByTestId('review-entry').click()

test.beforeEach(async () => {
  repo = await createRepo({ remote: true })
  userData = await mkdtemp(join(tmpdir(), 'canopy-e2e-'))
  git(['remote', 'set-url', 'origin', GITHUB])
  await writeFile(join(userData, 'gitconfig'), `[url "${bare()}"]\n\tinsteadOf = ${GITHUB}\n`)
  await writeFile(join(userData, 'server.js'),
    "require('http').createServer((q, s) => s.end('ok')).listen(Number(process.env.PORT), '127.0.0.1')\n")
})

test.afterEach(async () => {
  if (app) await closeApp(app).catch(() => undefined)
  app = undefined
  await repo.cleanup()
  await rm(userData, { recursive: true, force: true })
})

const MERGE = { type: 'merge', method: 'squash', subject: 's', body: '', headOid: 'a3f9c2e81d4b7a6c5e0f1b2d3c4a5e6f7a8b9c0d' } as const
const done = (n: number): Locator => page.getByTestId('review-done').filter({ hasText: `#${n}` })
const CLEAN = 'Supprimer le worktree et arrêter ses services'

/** Whether something answers on the port: a service left running would. */
const listening = (port: number): Promise<boolean> => new Promise((ok) => {
  const s = connect(port, '127.0.0.1')
  s.once('connect', () => { s.destroy(); ok(true) })
  s.once('error', () => ok(false))
})

/** « Tester » on a PR until its service answers. */
async function tested(n: number, count: number): Promise<void> {
  await toReview()
  await row(n).getByRole('button', { name: 'Tester' }).click()
  await expect.poll(async () => (await opened()).length, { timeout: 30_000 }).toBe(count)
}

const refresh = async (): Promise<void> => {
  await toReview()
  await page.getByRole('button', { name: 'Actualiser' }).click()
}

test('a merged PR offers its cleanup on the next refresh; then nothing of it runs and its port is free', async () => {
  await pushPr(87, 'feat/gtin-lookup')
  await launch({ launchConfig: { setup: [], services: [service()] } })
  await tested(87, 1)
  const wt = join(repo.path, '.worktrees', 'feat-gtin-lookup')
  expect(await listening(4100)).toBe(true)
  // Merged on GitHub from the tab: the merged-PR watch leaves this worktree to the user.
  await page.evaluate(([p, a]) => window.canopy.prAct(p, 87, a), [wt, MERGE] as const)
  await refresh()
  await expect(done(87).getByTestId('review-done-reason')).toHaveText('Mergée')
  await expect(row(87)).toHaveCount(0)

  await done(87).getByRole('button', { name: CLEAN }).click()
  const dialog = page.getByRole('alertdialog', { name: CLEAN })
  await expect(dialog.getByTestId('removal-risk')).toContainText('1 terminal actif sera arrêté.')
  await dialog.getByRole('button', { name: 'Supprimer quand même' }).click()
  await expect(done(87)).toHaveCount(0)

  expect(existsSync(wt)).toBe(false)
  expect((await page.evaluate((p) => window.canopy.listTerminals(p), wt)).filter((t) => t.running)).toEqual([])
  await expect.poll(() => listening(4100), { timeout: 10_000 }).toBe(false)
  await expect(page.getByTestId('worktree').filter({ hasText: 'feat/gtin-lookup' })).toHaveCount(0)
})

test('a worktree with local changes shows what would be lost, and is only removed on « Supprimer quand même »', async () => {
  await pushPr(87, 'feat/gtin-lookup')
  await launch()
  await toReview()
  await row(87).getByRole('button', { name: 'Tester' }).click()
  await expect(row(87).getByTestId('review-test')).toContainText('Rien à lancer')
  const wt = join(repo.path, '.worktrees', 'feat-gtin-lookup')
  await writeFile(join(wt, 'notes.txt'), 'mes notes de relecture\n')
  // Ignored by git: no status shows it, the removal deletes it all the same.
  await appendFile(join(repo.path, '.git', 'info', 'exclude'), '\n.env.local\n')
  await writeFile(join(wt, '.env.local'), 'TOKEN=abc\n')
  await page.evaluate(([p, a]) => window.canopy.prAct(p, 87, a), [wt, MERGE] as const)
  await refresh()

  await done(87).getByRole('button', { name: CLEAN }).click()
  const dialog = page.getByRole('alertdialog', { name: CLEAN })
  await expect(dialog.getByTestId('removal-risk')).toContainText('1 fichier non commité sera perdu.')
  await expect(dialog.getByTestId('removal-risk')).toContainText('1 fichier ignoré par git sera perdu : .env.local.')
  await dialog.getByRole('button', { name: 'Annuler' }).click()
  // Cancelled: nothing touched.
  expect(existsSync(join(wt, 'notes.txt'))).toBe(true)
  await expect(done(87)).toHaveCount(1)

  await done(87).getByRole('button', { name: CLEAN }).click()
  await page.getByRole('alertdialog', { name: CLEAN }).getByRole('button', { name: 'Supprimer quand même' }).click()
  await expect(done(87)).toHaveCount(0)
  expect(existsSync(wt)).toBe(false)
})

test('a closed fork PR: the worktree and its pr/<n> branch go', async () => {
  await pushPr(91, 'main', {}, true)
  const fixture = await fixtureWith([{ number: 91, title: 'feat: dark mode', head: 'main', headRepo: { owner: 'stranger', name: 'passports' }, fork: true }])
  await launch({ fixture })
  await toReview()
  await row(91).getByRole('button', { name: 'Tester' }).click()
  await row(91).getByRole('button', { name: 'Tester quand même' }).click()
  await expect(row(91).getByTestId('review-test')).toContainText('Rien à lancer')
  expect(git(['branch', '--list', 'pr/91-*'])).not.toBe('')
  const wt = join(repo.path, '.worktrees', 'pr-91-feat-dark-mode')
  await page.evaluate((p) => window.canopy.prAct(p, 91, { type: 'close' }), wt)
  await refresh()
  await expect(done(91).getByTestId('review-done-reason')).toHaveText('Fermée')

  await done(91).getByRole('button', { name: CLEAN }).click()
  const dialog = page.getByRole('alertdialog', { name: CLEAN })
  await expect(dialog.getByText('Aucun travail non sauvegardé détecté.')).toBeVisible()
  await dialog.getByRole('button', { name: 'Supprimer', exact: true }).click()
  await expect(done(91)).toHaveCount(0)
  expect(existsSync(wt)).toBe(false)
  // The row goes as soon as the worktree does; the branch follows.
  await expect.poll(() => git(['branch', '--list', 'pr/91-*'])).toBe('')
  await expect.poll(() => git(['for-each-ref', 'refs/canopy/pull/91'])).toBe('')
})

test('a review worktree removed some other way leaves no cleanup to offer', async () => {
  await pushPr(87, 'feat/gtin-lookup')
  await launch()
  await toReview()
  await row(87).getByRole('button', { name: 'Tester' }).click()
  await expect(row(87).getByTestId('review-test')).toContainText('Rien à lancer')
  const wt = join(repo.path, '.worktrees', 'feat-gtin-lookup')
  await page.evaluate(([p, a]) => window.canopy.prAct(p, 87, a), [wt, MERGE] as const)
  await refresh()
  await expect(done(87)).toHaveCount(1)
  // As the sidebar or the merged-PR watch would: the row goes without « Actualiser ».
  await page.evaluate(([r, p]) => window.canopy.removeWorktree(r, p, false), [repo.path, wt] as const)
  await expect(done(87)).toHaveCount(0)
})
