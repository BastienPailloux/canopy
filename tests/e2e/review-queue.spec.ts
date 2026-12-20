import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { execFileSync } from 'node:child_process'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import type { ReviewQueue } from '../../src/shared/reviewQueue'
import { closeApp } from '../helpers/closeApp'
import { createRepo, type TestRepo } from '../helpers/repo'

// The PRs waiting for me, against the fake gateway: main's queue through `window.canopy.reviewQueue`, then the « À relire » screen.
let repo: TestRepo
let userData: string
let app: ElectronApplication | undefined
let page: Page

const FIXTURE = resolve('tests/fixtures/gh/pr.json')

const GIT_ENV = { ...process.env, GIT_AUTHOR_NAME: 'Canopy Test', GIT_AUTHOR_EMAIL: 'test@canopy.local', GIT_COMMITTER_NAME: 'Canopy Test', GIT_COMMITTER_EMAIL: 'test@canopy.local' }

/** `pr.json` with its review queue changed by `edit`, written in the test's user data. */
async function fixtureWith(edit: (f: { reviewQueue: Array<Record<string, unknown>> }) => void): Promise<string> {
  const f = JSON.parse(await readFile(FIXTURE, 'utf8')) as { reviewQueue: Array<Record<string, unknown>> }
  edit(f)
  const file = join(userData, 'pr.json')
  await writeFile(file, JSON.stringify(f))
  return file
}

// Playwright's keys reach the page, not the macOS menu: a shortcut is fired as the menu would, by clicking its entry.
const press = async (id: string): Promise<void> => {
  await app!.evaluate(({ Menu }, itemId) => { Menu.getApplicationMenu()?.getMenuItemById(`shortcut:${itemId}`)?.click() }, id)
}

async function launch(fixture = FIXTURE, extra: Record<string, string> = {}): Promise<void> {
  await writeFile(join(userData, 'state.json'), JSON.stringify({ recentRepos: [repo.path], ports: {}, prefs: {} }))
  const env = { ...process.env, CANOPY_FAKE_QUERY: '1', CANOPY_FAKE_GH: fixture, ...extra } as Record<string, string>
  delete env.ELECTRON_RUN_AS_NODE
  app = await electron.launch({ args: ['.', `--user-data-dir=${userData}`], env })
  page = await app.firstWindow()
  await expect(page.getByTestId('worktree').first()).toBeVisible({ timeout: 20_000 })
}

test.beforeEach(async () => {
  repo = await createRepo()
  execFileSync('git', ['remote', 'add', 'origin', 'git@github.com:acme/passports.git'], { cwd: repo.path })
  userData = await mkdtemp(join(tmpdir(), 'canopy-e2e-'))
})

test.afterEach(async () => {
  if (app) await closeApp(app).catch(() => undefined)
  app = undefined
  await repo.cleanup()
  await rm(userData, { recursive: true, force: true })
})

test('lists the PRs waiting for me, attached to the open repo by its remote', async () => {
  await launch()
  const q = await page.evaluate(() => window.canopy.reviewQueue())
  expect(q.unavailable).toBe(false)
  expect(q.items.map((i) => [i.number, i.reasons, i.fork, i.repo])).toEqual([
    [87, ['review', 'assigned'], false, repo.path],
    [12, ['review'], true, null],
  ])
})

test('a review sent from the tab drops the request, and the change is broadcast', async () => {
  await launch()
  await page.evaluate(() => window.canopy.reviewQueue())
  const changed = page.evaluate(() => new Promise<ReviewQueue>((done) => {
    const stop = window.canopy.on('pr:reviewQueueChanged', (q) => { stop(); done(q as ReviewQueue) })
  }))
  await page.evaluate((cwd) => window.canopy.prAct(cwd, 87, { type: 'review', event: 'APPROVE', body: '' }), repo.path)
  const q = await changed
  expect(q.items.find((i) => i.number === 87)?.reasons).toEqual(['assigned'])
})

test('gh logged out: the login hint instead of the list', async () => {
  const fixture = join(userData, 'pr.json')
  await writeFile(fixture, JSON.stringify({ ...JSON.parse(await readFile(FIXTURE, 'utf8')), reviewQueueUnavailable: true }))
  await launch(fixture)
  const q = await page.evaluate(() => window.canopy.reviewQueue())
  expect(q).toMatchObject({ items: [], unavailable: true, error: 'Connecte gh avec gh auth login' })
  await page.getByTestId('review-entry').click()
  await expect(page.getByTestId('review-screen').getByRole('alert')).toHaveText('Connecte gh avec gh auth login')
  await expect(page.getByTestId('review-count')).toHaveCount(0)
})

test('the sidebar counts the PRs waiting, and the screen lists them', async () => {
  await launch()
  await expect(page.getByTestId('review-count')).toHaveText('2')
  await page.getByTestId('review-entry').click()
  const rows = page.getByTestId('review-row')
  await expect(rows).toHaveCount(2)
  const mine = rows.filter({ hasText: '#87' })
  await expect(mine).toContainText('acme/passports')
  await expect(mine).toContainText('feat(products): look up passports by GTIN')
  await expect(mine).toContainText('basti')
  await expect(mine).toContainText('Relecture demandée · assignée')
  await expect(mine).toContainText('Checks en échec')
  // No worktree on its branch yet: nothing to open, but « Tester » fetches the PR into one.
  await expect(mine.getByRole('button', { name: 'Tester' })).toBeEnabled()
  await expect(mine.getByRole('button', { name: 'Ouvrir' })).toBeDisabled()
})

test('a PR of a repo not open in Canopy only goes to GitHub, and says why', async () => {
  await launch()
  await page.getByTestId('review-entry').click()
  const other = page.getByTestId('review-row').filter({ hasText: '#12' })
  await expect(other).toContainText('Ouvre ce dépôt dans Canopy pour la tester')
  await expect(other.getByTestId('review-draft')).toHaveText('Brouillon')
  // Its title is text, never markup.
  await expect(other).toContainText('<b>docs</b>: fix typo')
  await expect(other.getByRole('button')).toHaveCount(1)
  await expect(other.getByRole('button')).toHaveText('Voir sur GitHub')
})

test('filters keep the current repo, or hide drafts', async () => {
  await launch()
  await page.getByTestId('review-entry').click()
  const rows = page.getByTestId('review-row')
  await page.getByRole('button', { name: 'Dépôt courant' }).click()
  await expect(rows).toHaveCount(1)
  await expect(rows).toContainText('#87')
  await page.getByRole('button', { name: 'Tous les dépôts' }).click()
  await expect(rows).toHaveCount(2)
  await page.getByLabel('Masquer les brouillons').check()
  await expect(rows).toHaveCount(1)
  await expect(rows).toContainText('#87')
  // The badge counts every PR waiting, whatever the filters.
  await expect(page.getByTestId('review-count')).toHaveText('2')
})

test('« Ouvrir » shows the PR worktree on the PR tab', async () => {
  execFileSync('git', ['worktree', 'add', '-b', 'feat/gtin-lookup', join(repo.path, '.worktrees', 'gtin'), 'main'], { cwd: repo.path, env: GIT_ENV })
  await launch()
  await press('view-review')
  const mine = page.getByTestId('review-row').filter({ hasText: '#87' })
  await expect(mine.getByTestId('review-worktree')).toHaveText('feat/gtin-lookup')
  await mine.getByRole('button', { name: 'Ouvrir' }).click()
  await expect(page.getByTestId('active-worktree')).toHaveText('feat/gtin-lookup')
  await expect(page.getByRole('navigation', { name: 'Vues' }).getByRole('button', { name: /^PR/ })).toHaveAttribute('aria-current', 'page')
  await expect(page.getByTestId('review-entry')).not.toHaveAttribute('aria-current', 'page')
})

test('the list follows pr:reviewQueueChanged, and the badge goes at zero', async () => {
  await launch(await fixtureWith((f) => { f.reviewQueue = f.reviewQueue.filter((q) => q.number === 87).map((q) => ({ ...q, reasons: ['review'] })) }))
  await page.getByTestId('review-entry').click()
  await expect(page.getByTestId('review-count')).toHaveText('1')
  await expect(page.getByTestId('review-row')).toHaveCount(1)
  // The review sent ends the request: main broadcasts the new queue, the screen takes it without being reloaded.
  await page.evaluate((cwd) => window.canopy.prAct(cwd, 87, { type: 'review', event: 'APPROVE', body: '' }), repo.path)
  await expect(page.getByTestId('review-empty')).toHaveText('Aucune PR ne t\'attend.')
  await expect(page.getByTestId('review-row')).toHaveCount(0)
  await expect(page.getByTestId('review-count')).toHaveCount(0)
})

test('the shortcut is in the menu and in the help', async () => {
  await launch()
  const item = await app!.evaluate(({ Menu }) => {
    const i = Menu.getApplicationMenu()?.getMenuItemById('shortcut:view-review')
    return i ? { label: i.label, accelerator: i.accelerator } : null
  })
  expect(item).toEqual({ label: 'À relire', accelerator: 'CmdOrCtrl+6' })
  await press('view-review')
  await expect(page.getByTestId('review-screen')).toBeVisible()
  await press('help')
  const help = page.getByRole('dialog', { name: 'Raccourcis clavier' })
  await expect(help.getByRole('row').filter({ hasText: '⌘6' }).filter({ hasText: 'À relire' })).toHaveCount(1)
})

test('GitHub unreachable from the start: no « Aucune PR », the reason instead', async () => {
  const fail = join(userData, 'gh-fail')
  await writeFile(fail, '')
  await launch(FIXTURE, { CANOPY_FAKE_GH_FAIL: fail })
  await page.getByTestId('review-entry').click()
  await expect(page.getByTestId('review-screen').getByRole('alert')).toHaveText('Liste indisponible : GitHub (gh) : hors ligne')
  await expect(page.getByTestId('review-empty')).toHaveCount(0)
  // Back online, « Actualiser » brings the list.
  await rm(fail)
  await page.getByRole('button', { name: 'Actualiser' }).click()
  await expect(page.getByTestId('review-row')).toHaveCount(2)
  await expect(page.getByTestId('review-screen').getByRole('alert')).toHaveCount(0)
})
