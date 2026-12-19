import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { execFileSync } from 'node:child_process'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import type { ReviewQueue } from '../../src/shared/reviewQueue'
import { closeApp } from '../helpers/closeApp'
import { createRepo, type TestRepo } from '../helpers/repo'

// The queue has no screen yet (CAN-25): these drive `window.canopy.reviewQueue` against the fake gateway.
let repo: TestRepo
let userData: string
let app: ElectronApplication | undefined
let page: Page

const FIXTURE = resolve('tests/fixtures/gh/pr.json')

async function launch(fixture = FIXTURE): Promise<void> {
  await writeFile(join(userData, 'state.json'), JSON.stringify({ recentRepos: [repo.path], ports: {}, prefs: {} }))
  const env = { ...process.env, CANOPY_FAKE_QUERY: '1', CANOPY_FAKE_GH: fixture } as Record<string, string>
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
})
