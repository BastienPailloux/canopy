import { _electron as electron, expect, test, type ElectronApplication, type Locator, type Page } from '@playwright/test'
import { execFileSync } from 'node:child_process'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { closeApp } from '../helpers/closeApp'
import { createRepo, type TestRepo } from '../helpers/repo'

let repo: TestRepo
let userData: string
let app: ElectronApplication
let page: Page

const GIT_ENV = {
  ...process.env,
  GIT_AUTHOR_NAME: 'Canopy Test',
  GIT_AUTHOR_EMAIL: 'test@canopy.local',
  GIT_COMMITTER_NAME: 'Canopy Test',
  GIT_COMMITTER_EMAIL: 'test@canopy.local'
}
const git = (cwd: string, ...args: string[]): string => execFileSync('git', args, { cwd, env: GIT_ENV, encoding: 'utf8' })

async function launch(): Promise<void> {
  await writeFile(join(userData, 'state.json'), JSON.stringify({ recentRepos: [repo.path], ports: {}, prefs: {} }))
  const env = { ...process.env, CANOPY_FAKE_QUERY: '1' } as Record<string, string>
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
const ticketFile = (id = 'REP-1'): string => join(repo.path, '.tickets', `${id}.md`)

async function newTicket(title: string, description = ''): Promise<void> {
  await page.evaluate(([r, t, d]) => window.canopy.createTicket(r, {
    title: t, description: d, status: 'backlog', priority: 'none', labels: [], subtasks: []
  }), [repo.path, title, description])
}

async function openLaunchPanel(id: string): Promise<void> {
  await nav('Tickets').click()
  await page.getByTestId(`ticket-${id}`).getByRole('button', { name: /Lancer/ }).click()
}

test('create and edit a ticket', async () => {
  await launch()
  await nav('Tickets').click()
  await page.getByRole('button', { name: '+ Nouveau ticket' }).click()
  await page.getByLabel('Titre', { exact: true }).fill('Ajouter la recherche')
  await page.getByPlaceholder('Décris le ticket en Markdown…').fill('Chercher dans les fichiers')
  await page.getByRole('region', { name: 'Sous-tâches' }).getByRole('button', { name: '+ Ajouter' }).click()
  await page.getByLabel('Nom de la sous-tâche').fill('Écrire le test')
  await page.getByLabel('Nom de la sous-tâche').press('Enter')
  await expect(page.getByRole('checkbox', { name: 'Écrire le test' })).toBeVisible()
  await expect(page.getByRole('navigation', { name: "Fil d'Ariane" })).toContainText('REP-1')

  await page.getByRole('button', { name: 'Mes tickets', exact: true }).click()
  const group = page.getByRole('rowgroup', { name: 'Backlog' })
  await expect(group.getByTestId('ticket-REP-1')).toContainText('Ajouter la recherche')
  // The status heading sits in a full-width row, so table navigation does not skip it.
  const head = group.getByRole('row').first().getByRole('cell')
  await expect(head).toHaveAttribute('aria-colspan', '5')
  await expect(head.getByRole('heading', { name: /Backlog/ })).toBeVisible()

  await expect.poll(async () => readFile(ticketFile(), 'utf8').catch(() => '')).toContain('Écrire le test')
  const text = await readFile(ticketFile(), 'utf8')
  expect(text).toContain('Ajouter la recherche')
  expect(text).toContain('Chercher dans les fichiers')
  expect(git(repo.path, 'status', '--porcelain')).toBe('')

  // Clicking a row opens the ticket for editing.
  await group.getByTestId('ticket-REP-1').click()
  await expect(page.getByRole('navigation', { name: "Fil d'Ariane" })).toContainText('REP-1')
  await expect(page.getByLabel('Titre', { exact: true })).toHaveValue('Ajouter la recherche')

  // The back button returns to the list.
  await page.getByRole('button', { name: 'Retour' }).click()
  await expect(page.getByRole('heading', { name: 'Mes tickets' })).toBeVisible()

  // From the keyboard: the row takes the focus and Enter opens it; Enter on its Lancer button does not.
  await page.getByTestId('ticket-REP-1').getByRole('button', { name: /Lancer/ }).focus()
  await page.keyboard.press('Enter')
  await expect(page.getByRole('heading', { name: 'Mes tickets' })).toBeVisible()
  await page.getByTestId('ticket-REP-1').focus()
  await page.keyboard.press('Enter')
  await expect(page.getByLabel('Titre', { exact: true })).toHaveValue('Ajouter la recherche')
})

test('launch into a new worktree', async () => {
  await launch()
  await newTicket('Corriger le bug', 'Il casse tout')
  await openLaunchPanel('REP-1')
  await page.getByRole('button', { name: /^Lancer REP-1/ }).click()

  await expect(nav('Sessions')).toHaveAttribute('aria-current', 'page')
  await expect(page.getByTestId('worktree').filter({ hasText: 'feat/corriger-le-bug' })).toBeVisible()
  await expect(page.getByTestId('user-message').first()).toContainText('REP-1')
  await expect(page.getByTestId('assistant-message').first()).toContainText('REP-1')

  await nav('Tickets').click()
  await expect(page.getByRole('rowgroup', { name: 'En cours' }).getByTestId('ticket-REP-1')).toBeVisible()
  await expect(page.getByTestId('ticket-REP-1').getByRole('button', { name: 'feat/corriger-le-bug' })).toBeVisible()
  // A long branch is cut to fit its column: its full name stays in the tooltip.
  await expect(page.getByTestId('ticket-REP-1').getByRole('button', { name: 'feat/corriger-le-bug' })).toHaveAttribute('title', /feat\/corriger-le-bug/)
})

test('launch into an existing worktree with uncommitted changes', async () => {
  const wt = join(repo.path, '.worktrees', 'feat-a')
  git(repo.path, 'worktree', 'add', '-b', 'feat/a', wt, 'main')
  await writeFile(join(wt, 'README.md'), '# dirty\n')
  await launch()
  await newTicket('Seconde tâche')
  await openLaunchPanel('REP-1')

  await page.getByRole('radio', { name: 'Worktree existant, nouvelle branche' }).check()
  await expect(page.locator('.launch-counts')).toHaveText('1 fichier mis de côté')
  await page.getByRole('button', { name: /^Lancer REP-1/ }).click()

  await expect(nav('Sessions')).toHaveAttribute('aria-current', 'page')
  await expect.poll(() => git(wt, 'branch', '--show-current').trim()).toBe('feat/seconde-tache')
  expect(git(repo.path, 'stash', 'list')).toContain('canopy:feat/a')
})

test('stacked base shows in Code and PR', async () => {
  const wt = join(repo.path, '.worktrees', 'feat-a')
  git(repo.path, 'worktree', 'add', '-b', 'feat/a', wt, 'main')
  await writeFile(join(wt, 'a.txt'), 'a\n')
  git(wt, 'add', 'a.txt')
  git(wt, 'commit', '-m', 'work on a')
  await launch()
  await newTicket('Suite de a')
  await openLaunchPanel('REP-1')

  await page.getByRole('radio', { name: 'Worktree existant, nouvelle branche' }).check()
  await expect(page.getByLabel('Base auto')).toHaveValue('feat/a')
  await page.getByRole('button', { name: /^Lancer REP-1/ }).click()
  await expect(nav('Sessions')).toHaveAttribute('aria-current', 'page')
  await expect.poll(() => git(wt, 'branch', '--show-current').trim()).toBe('feat/suite-de-a')

  await expect(page.getByTestId('pr-target')).toHaveText('Cible : feat/a')
  await expect(page.getByTestId('changes-link')).toHaveText('Changements vs feat/a')
  await nav('Code').click()
  const select = page.getByLabel('Branche de comparaison')
  await expect(select.locator('optgroup[label="Base de la branche"] option')).toHaveText(['feat/a'])
  await expect(select).toHaveValue('feat/a')
})

test('hand-edited ticket refreshes the list', async () => {
  await launch()
  await newTicket('Titre initial')
  await nav('Tickets').click()
  await expect(page.getByTestId('ticket-REP-1')).toContainText('Titre initial')

  const text = await readFile(ticketFile(), 'utf8')
  await writeFile(ticketFile(), text.replace('Titre initial', 'Titre modifié à la main'))
  await expect(page.getByTestId('ticket-REP-1')).toContainText('Titre modifié à la main', { timeout: 2_000 })
})

test('sub-tickets', async () => {
  await launch()
  await newTicket('Export')
  await newTicket('Export CSV')
  await nav('Tickets').click()

  await page.getByTestId('ticket-REP-2').click()
  await page.getByRole('combobox', { name: 'Parent' }).selectOption({ label: 'REP-1 · Export' })
  await expect(page.getByText('Sous-ticket de REP-1 · Export')).toBeVisible()
  await expect.poll(async () => readFile(ticketFile('REP-2'), 'utf8')).toContain('parent: REP-1')

  await page.getByRole('button', { name: 'Mes tickets', exact: true }).click()
  await expect(page.getByTestId('ticket-REP-2')).toContainText('REP-1')

  await page.getByTestId('ticket-REP-1').click()
  const subs = page.getByRole('region', { name: 'Sous-tickets' })
  await expect(subs).toContainText('Export CSV')
  // A descendant cannot become the parent.
  await expect(page.getByRole('combobox', { name: 'Parent' }).locator('option', { hasText: 'Export CSV' })).toHaveCount(0)
  await subs.getByRole('button', { name: /Export CSV/ }).click()
  await expect(page.getByLabel('Titre', { exact: true })).toHaveValue('Export CSV')

  await page.getByRole('combobox', { name: 'Parent' }).selectOption({ label: 'Aucun' })
  await expect(page.getByText('Sous-ticket de')).toHaveCount(0)
  await expect.poll(async () => readFile(ticketFile('REP-2'), 'utf8')).not.toContain('parent:')
})

test('missing parent', async () => {
  await launch()
  await newTicket('Orphelin')
  const text = await readFile(ticketFile(), 'utf8')
  await writeFile(ticketFile(), text.replace('status:', 'parent: TKT-999\nstatus:'))
  await nav('Tickets').click()
  await page.getByTestId('ticket-REP-1').click()
  await expect(page.locator('p.parent-line')).toHaveText('TKT-999 (introuvable)')
})

test('sort tickets by menu and by column header', async () => {
  await launch()
  for (const [title, priority] of [['Bravo', 'low'], ['Alpha', 'urgent'], ['Charlie', 'none']] as const) {
    await page.evaluate(([r, t, p]) => window.canopy.createTicket(r, {
      title: t, description: '', status: 'backlog', priority: p, labels: [], subtasks: []
    }), [repo.path, title, priority] as const)
  }
  await nav('Tickets').click()
  const order = (): Promise<(string | null)[]> => page.locator('.ticket-row').evaluateAll((els) => els.map((e) => e.getAttribute('data-testid')))
  await expect(page.getByTestId('ticket-REP-3')).toBeVisible()
  await expect.poll(order).toEqual(['ticket-REP-2', 'ticket-REP-1', 'ticket-REP-3'])

  await page.getByLabel('Trier par').selectOption('title')
  await expect.poll(order).toEqual(['ticket-REP-2', 'ticket-REP-1', 'ticket-REP-3'])
  await page.getByRole('button', { name: 'Passer en ordre décroissant' }).click()
  await expect(page.getByRole('button', { name: 'Passer en ordre croissant' })).toBeVisible()
  await expect.poll(order).toEqual(['ticket-REP-3', 'ticket-REP-1', 'ticket-REP-2'])

  // Headers and rows form one table, so that a screen reader ties each cell to its column.
  const table = page.getByRole('table', { name: 'Tickets' })
  await expect(table.getByTestId('ticket-REP-1')).toBeVisible()
  await expect(page.getByTestId('ticket-REP-1').getByRole('cell').first()).toHaveAttribute('title', 'REP-1')
  const idHeader = table.getByRole('columnheader', { name: /Identifiant/ })
  await idHeader.getByRole('button').click()
  await expect.poll(order).toEqual(['ticket-REP-1', 'ticket-REP-2', 'ticket-REP-3'])
  await expect(idHeader).toHaveAttribute('aria-sort', 'ascending')
  await idHeader.getByRole('button').click()
  await expect.poll(order).toEqual(['ticket-REP-3', 'ticket-REP-2', 'ticket-REP-1'])
  await expect(idHeader).toHaveAttribute('aria-sort', 'descending')
  await expect(page.getByLabel('Trier par')).toHaveValue('id')

  await closeApp(app)
  await launch()
  await nav('Tickets').click()
  await expect(page.getByTestId('ticket-REP-3')).toBeVisible()
  await expect.poll(order).toEqual(['ticket-REP-3', 'ticket-REP-2', 'ticket-REP-1'])
})

test('search tickets with cmd+F, without Linear', async () => {
  await launch()
  await page.evaluate((r) => window.canopy.createTicket(r, {
    title: 'Corriger le login', description: '', status: 'backlog', priority: 'none', labels: ['auth'], subtasks: []
  }), repo.path)
  await newTicket('Page d’accueil')
  await nav('Tickets').click()
  await expect(page.getByTestId('ticket-REP-2')).toBeVisible()

  const search = page.getByLabel('Rechercher un ticket')
  await page.keyboard.press('Meta+f')
  await expect(search).toBeFocused()
  await page.keyboard.type('accueil')
  await expect(page.getByTestId('ticket-REP-2')).toBeVisible()
  await expect(page.getByTestId('ticket-REP-1')).toHaveCount(0)

  await search.fill('AUTH')
  await expect(page.getByTestId('ticket-REP-1')).toBeVisible()
  await expect(page.getByTestId('ticket-REP-2')).toHaveCount(0)

  // A hit in « Terminé » shows without opening that collapsed group by hand.
  await page.evaluate((r) => window.canopy.createTicket(r, {
    title: 'Ancien bug auth', description: '', status: 'done', priority: 'none', labels: [], subtasks: []
  }), repo.path)
  await expect(page.getByTestId('ticket-REP-3')).toBeVisible()
  await expect(page.getByRole('rowgroup', { name: 'Terminé' }).getByRole('row').first().getByRole('cell').getByRole('button', { name: /Terminé/ })).toBeVisible()
  await search.fill('')
  await expect(page.getByTestId('ticket-REP-3')).toHaveCount(0)
  await search.fill('AUTH')

  // The query survives opening a ticket and coming back.
  await page.getByTestId('ticket-REP-1').click()
  await page.getByRole('button', { name: /Retour/ }).first().click()
  await expect(search).toHaveValue('AUTH')
  await expect(page.getByTestId('ticket-REP-2')).toHaveCount(0)

  await search.focus()
  await page.keyboard.press('Escape')
  await expect(search).toHaveValue('')
  await expect(page.getByTestId('ticket-REP-2')).toBeVisible()
  await expect(page.getByTestId('ticket-REP-1')).toBeVisible()

  await search.blur()
  await app.evaluate(({ Menu }) => { Menu.getApplicationMenu()?.getMenuItemById('shortcut:new-ticket')?.click() })
  await expect(page.locator('[aria-modal="true"]')).toBeVisible()
  await page.keyboard.press('Meta+f')
  await expect(search).not.toBeFocused()
})
