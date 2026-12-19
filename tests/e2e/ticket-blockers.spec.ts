import { _electron as electron, expect, test, type ElectronApplication, type Locator, type Page } from '@playwright/test'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { closeApp } from '../helpers/closeApp'
import { createRepo, type TestRepo } from '../helpers/repo'

// The fake GitHub gateway (`CANOPY_FAKE_GH`) holds one open PR, on `feat/gtin-lookup`: never the real `gh`.
const PR_BRANCH = 'feat/gtin-lookup'

let repo: TestRepo
let userData: string
let app: ElectronApplication
let page: Page

async function launch(): Promise<void> {
  await writeFile(join(userData, 'state.json'), JSON.stringify({ recentRepos: [repo.path], ports: {}, prefs: {} }))
  const env = {
    ...process.env,
    CANOPY_FAKE_QUERY: '1',
    CANOPY_FAKE_GH: resolve('tests/fixtures/gh/pr.json'),
    CANOPY_FAKE_GH_LOG: join(userData, 'fake-gh-actions.jsonl'),
    CANOPY_FAKE_GH_FAIL: join(userData, 'fake-gh-down')
  } as Record<string, string>
  delete env.ELECTRON_RUN_AS_NODE
  app = await electron.launch({ args: ['.', `--user-data-dir=${userData}`], env })
  page = await app.firstWindow()
  await expect(page.getByTestId('worktree').first()).toBeVisible({ timeout: 20_000 })
  await page.evaluate(async (r) => window.canopy.trustRepo(r, (await window.canopy.repoTrust(r)).configHash), repo.path)
}

test.beforeEach(async () => {
  repo = await createRepo()
  userData = await mkdtemp(join(tmpdir(), 'canopy-e2e-'))
})

test.afterEach(async () => {
  await closeApp(app)
  await repo.cleanup()
  await rm(userData, { recursive: true, force: true })
})

const nav = (name: string): Locator => page.getByRole('navigation', { name: 'Vues' }).getByRole('button', { name })

async function newTicket(title: string, blockedBy?: string[]): Promise<void> {
  await page.evaluate(([r, t, b]) => window.canopy.createTicket(r as string, {
    title: t as string, description: '', status: 'todo', priority: 'none', labels: [], subtasks: [], ...(b ? { blockedBy: b as string[] } : {})
  }), [repo.path, title, blockedBy] as const)
}

async function openLaunchPanel(id: string): Promise<void> {
  await nav('Tickets').click()
  await page.getByTestId(`ticket-${id}`).getByRole('button', { name: /Lancer/ }).click()
}

test('a blocked ticket waits for its blocker’s PR, unless forced', async () => {
  await launch()
  await newTicket('Socle commun')
  await newTicket('Écran qui en dépend')
  await newTicket('Autre dépendant', ['REP-1'])

  // « Bloqué par » from the editor, by searching the list.
  await nav('Tickets').click()
  await page.getByTestId('ticket-REP-2').click()
  await page.getByLabel('Ajouter un ticket bloquant').fill('REP-1')
  await page.getByLabel('Ajouter un ticket bloquant').press('Enter')
  await expect(page.getByTestId('blocker-REP-1')).toContainText('Socle commun')
  await expect.poll(async () => readFile(join(repo.path, '.tickets', 'REP-2.md'), 'utf8')).toContain('blockedBy: [REP-1]')
  // « Bloque » on the blocker, read from the others.
  await page.getByTestId('blocker-REP-1').getByRole('button', { name: /^REP-1 Socle commun/ }).click()
  const relations = page.getByRole('region', { name: 'Relations' })
  await expect(relations.getByRole('heading', { name: 'Bloque' })).toBeVisible()
  await expect(relations.getByRole('button', { name: /REP-2/ })).toBeVisible()
  await expect(relations.getByRole('button', { name: /REP-3/ })).toBeVisible()
  await page.getByRole('button', { name: 'Mes tickets', exact: true }).click()

  await expect(page.getByTestId('ticket-REP-2')).toContainText('bloqué')
  await expect(page.getByTestId('ticket-REP-1')).not.toContainText('bloqué')

  // No PR for REP-1 yet: « Lancer » is off and says why.
  await openLaunchPanel('REP-2')
  await expect(page.getByTestId('launch-blockers')).toContainText('Bloqué par REP-1 : pas encore de PR')
  await expect(page.getByRole('button', { name: /^Lancer REP-2/ })).toBeDisabled()

  // « Lancer quand même » after a confirmation that recalls the blockers.
  await openLaunchPanel('REP-3')
  await expect(page.getByRole('button', { name: /^Lancer REP-3/ })).toBeDisabled()
  let asked = ''
  page.once('dialog', (d) => { asked = d.message(); void d.accept() })
  await page.getByRole('button', { name: 'Lancer quand même' }).click()
  await expect(nav('Sessions')).toHaveAttribute('aria-current', 'page')
  expect(asked).toContain('Bloqué par REP-1 : pas encore de PR')
  await expect(page.getByTestId('worktree').filter({ hasText: 'feat/autre-dependant' })).toBeVisible()

  // REP-1 gets its branch, which has an open PR: REP-2 launches normally, stacked on it.
  await openLaunchPanel('REP-1')
  await page.getByLabel('Nom de la branche').fill(PR_BRANCH)
  await page.getByRole('button', { name: /^Lancer REP-1/ }).click()
  await expect(nav('Sessions')).toHaveAttribute('aria-current', 'page')

  await nav('Tickets').click()
  await expect(page.getByTestId('ticket-REP-2')).not.toContainText('bloqué')
  await openLaunchPanel('REP-2')
  await expect(page.getByTestId('launch-blockers')).toContainText(`le lancement part de ${PR_BRANCH}`)
  await expect(page.getByLabel('Base du nouveau worktree')).toHaveValue(PR_BRANCH)
  await page.getByRole('button', { name: /^Lancer REP-2/ }).click()
  await expect(nav('Sessions')).toHaveAttribute('aria-current', 'page')
  await expect.poll(async () => readFile(join(repo.path, '.tickets', 'REP-2.md'), 'utf8')).toContain(`base: ${PR_BRANCH}`)
})

test('a PR state that cannot be read keeps the blocker active', async () => {
  await launch()
  await newTicket('Socle commun')
  await page.evaluate((r) => window.canopy.patchTicket(r, 'REP-1', { branch: 'feat/socle' }), repo.path)
  await newTicket('Dépendant', ['REP-1'])
  await writeFile(join(userData, 'fake-gh-down'), '')

  await openLaunchPanel('REP-2')
  await expect(page.getByTestId('launch-blockers')).toContainText('Impossible de vérifier la PR de REP-1')
  await expect(page.getByRole('button', { name: /^Lancer REP-2/ })).toBeDisabled()
  await expect(page.getByRole('button', { name: 'Lancer quand même' })).toBeEnabled()
})
