import { _electron as electron, expect, test, type ElectronApplication, type Locator, type Page } from '@playwright/test'
import { execFileSync } from 'node:child_process'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { closeApp } from '../helpers/closeApp'
import { createRepo, type TestRepo } from '../helpers/repo'
import type { Workflow } from '../../src/shared/workflows'

let userData: string
let app: ElectronApplication | undefined
let page: Page
let repo: TestRepo | undefined

async function launch(): Promise<void> {
  const env = { ...process.env, CANOPY_FAKE_QUERY: '1' } as Record<string, string>
  delete env.ELECTRON_RUN_AS_NODE
  app = await electron.launch({ args: ['.', `--user-data-dir=${userData}`], env })
  page = await app.firstWindow()
}

test.beforeEach(async () => {
  userData = await mkdtemp(join(tmpdir(), 'canopy-e2e-workflows-'))
})

test.afterEach(async () => {
  if (app) await closeApp(app).catch(() => undefined)
  app = undefined
  await repo?.cleanup()
  repo = undefined
  await rm(userData, { recursive: true, force: true })
})

const names = (): Promise<string[]> => page.evaluate(async () => (await window.canopy.workflows()).map((w) => w.name))

test('workflows load around a corrupt one, then save, reorder and delete through the API', async () => {
  const valid: Workflow = { id: 'a', name: 'Relire', prompt: 'Relis {branch}', target: 'current', mode: 'session', scope: { kind: 'all' } }
  await writeFile(join(userData, 'state.json'), JSON.stringify({ recentRepos: [], workflows: [valid, { id: 'b', prompt: '{nope}' }] }))
  await launch()
  expect(await names()).toEqual(['Relire'])

  const error = await page.evaluate(async (w) => window.canopy.saveWorkflow({ ...w, id: 'c', prompt: '{branche}' }).then(() => '', (e: Error) => e.message), valid)
  expect(error).toContain('Variable inconnue : {branche}')

  await page.evaluate(async (w) => { await window.canopy.saveWorkflow({ ...w, id: 'c', name: 'Tester' }) }, valid)
  await page.evaluate(async () => { await window.canopy.reorderWorkflows(['c', 'a']) })
  expect(await names()).toEqual(['Tester', 'Relire'])
  await page.evaluate(async () => { await window.canopy.deleteWorkflow('a') })

  const saved = JSON.parse(await readFile(join(userData, 'state.json'), 'utf8')) as { workflows: { id: string }[] }
  expect(saved.workflows.map((w) => w.id)).toEqual(['c'])
})

test('the first launch offers « Finaliser le ticket »', async () => {
  await writeFile(join(userData, 'state.json'), JSON.stringify({ recentRepos: [] }))
  await launch()
  expect(await names()).toEqual(['Finaliser le ticket'])
})

const GIT_ENV = { ...process.env, GIT_AUTHOR_NAME: 'Canopy Test', GIT_AUTHOR_EMAIL: 'test@canopy.local', GIT_COMMITTER_NAME: 'Canopy Test', GIT_COMMITTER_EMAIL: 'test@canopy.local' }
const stored = (): Promise<Workflow[]> => page.evaluate(() => window.canopy.workflows())

test('Réglages → Workflows: create with completion and preview, edit, reorder, duplicate and delete', async () => {
  repo = await createRepo()
  await repo.commit('a.txt', 'a\n')
  const featPath = join(repo.path, '.worktrees', 'feat-a')
  execFileSync('git', ['worktree', 'add', '-b', 'feat/a', featPath, 'main'], { cwd: repo.path, env: GIT_ENV })
  await writeFile(join(userData, 'state.json'), JSON.stringify({ recentRepos: [repo.path] }))
  await launch()
  await expect(page.getByTestId('worktree')).toHaveCount(2, { timeout: 20_000 })
  await page.getByTestId('worktree').filter({ hasText: 'feat/a' }).click()
  // A session lists the worktree's commands: the fake one has /compact, /context and /doctor.
  const composer = page.getByLabel(/^Message à Claude/)
  await composer.fill('bonjour')
  await composer.press('Meta+Enter')
  await page.getByRole('alertdialog', { name: /Faire confiance/ }).getByRole('button', { name: 'Faire confiance' }).click()
  await expect(page.getByTestId('assistant-message').first()).toBeVisible({ timeout: 20_000 })

  await page.getByRole('button', { name: 'Réglages' }).click()
  const dialog = page.getByRole('dialog', { name: 'Réglages' })
  await dialog.getByRole('navigation').getByRole('button', { name: 'Workflows', exact: true }).click()
  const list = dialog.getByTestId('workflow-list')
  const editor = dialog.getByTestId('workflow-editor')
  const prompt = editor.getByLabel('Prompt du workflow')

  // The default one, from the epic; the commands it cites are not in this worktree, which does not block anything.
  await expect(list.getByRole('button', { name: 'Finaliser le ticket', exact: true })).toBeVisible()
  await expect(prompt).toHaveValue(/\/adv-code-review[\s\S]*\/prdesc/)
  await expect(editor.getByText('/adv-code-review introuvable dans ce worktree')).toBeVisible()
  await expect(editor.getByText('/prdesc introuvable dans ce worktree')).toBeVisible()
  await expect(editor).toContainText('Aperçu sur feat/a')
  await expect(editor.getByTestId('workflow-preview-error')).toContainText('Aucun ticket lié à cette branche')

  await list.getByRole('button', { name: 'Nouveau workflow' }).click()
  await editor.getByLabel('Nom du workflow').fill('Relire')
  await prompt.click()
  await prompt.pressSequentially('Relis {br')
  const options = (name: string): Locator => editor.getByRole('listbox', { name }).getByRole('option')
  await expect(options('Variables')).toHaveText([/\{branch\}/])
  await prompt.press('Enter')
  await prompt.pressSequentially(' contre {base}. Lance /comp')
  await expect(options('Commandes')).toHaveText([/\/compact/])
  await prompt.press('Enter')
  await prompt.pressSequentially('puis /prdesc')
  await expect(prompt).toHaveValue('Relis {branch} contre {base}. Lance /compact puis /prdesc')
  await expect(editor.getByTestId('workflow-preview')).toHaveText('Relis feat/a contre main. Lance /compact puis /prdesc')
  await expect(editor.getByText('/prdesc introuvable dans ce worktree')).toBeVisible()
  await expect(editor.getByText('/compact introuvable dans ce worktree')).toHaveCount(0)

  // Leaving with the edit unsaved asks first.
  await dialog.getByRole('navigation').getByRole('button', { name: 'Linear', exact: true }).click()
  await page.getByRole('alertdialog', { name: 'Abandonner les modifications ?' }).getByRole('button', { name: 'Rester' }).click()

  await editor.getByRole('button', { name: 'Enregistrer', exact: true }).click()
  await expect(editor.getByText('Workflow enregistré.')).toBeVisible()
  expect((await stored()).map((w) => w.name)).toEqual(['Finaliser le ticket', 'Relire'])

  await editor.getByLabel('Nom du workflow').fill('Relire la branche')
  await editor.getByLabel('Mode du workflow').selectOption({ label: 'Plan' })
  await editor.getByLabel('Cible du workflow').selectOption({ label: 'Nouvelle session dans le worktree' })
  await editor.getByRole('button', { name: 'Enregistrer', exact: true }).click()
  await expect(editor.getByText('Workflow enregistré.')).toBeVisible()
  expect((await stored()).find((w) => w.name === 'Relire la branche')).toMatchObject({ mode: 'plan', target: 'new' })

  await list.getByRole('button', { name: 'Monter Relire la branche' }).click()
  await expect.poll(async () => (await stored()).map((w) => w.name)).toEqual(['Relire la branche', 'Finaliser le ticket'])
  await expect(list.locator('.workflow-name')).toHaveText(['Relire la branche', 'Finaliser le ticket'])

  await list.getByRole('button', { name: 'Dupliquer Relire la branche' }).click()
  await expect(list.locator('.workflow-name')).toHaveText(['Relire la branche', 'Finaliser le ticket', 'Relire la branche (copie)'])
  await expect(editor.getByLabel('Nom du workflow')).toHaveValue('Relire la branche (copie)')

  await list.getByRole('button', { name: 'Supprimer Relire la branche (copie)' }).click()
  const confirm = page.getByRole('alertdialog', { name: 'Supprimer « Relire la branche (copie) » ?' })
  await confirm.getByRole('button', { name: 'Annuler' }).click()
  await expect(list.locator('.workflow-name')).toHaveCount(3)
  await list.getByRole('button', { name: 'Supprimer Relire la branche (copie)' }).click()
  await confirm.getByRole('button', { name: 'Supprimer' }).click()
  await expect(list.locator('.workflow-name')).toHaveText(['Relire la branche', 'Finaliser le ticket'])
  expect((await stored()).map((w) => w.name)).toEqual(['Relire la branche', 'Finaliser le ticket'])
})

const clickMenu = (id: string): Promise<void> =>
  app!.evaluate(({ Menu }, itemId) => { Menu.getApplicationMenu()?.getMenuItemById(`shortcut:${itemId}`)?.click() }, id)

test('launch workflows from the composer, ⌘K and ⌥⌘n: queued behind a turn, in a new session, never out of scope', async () => {
  repo = await createRepo()
  await repo.commit('a.txt', 'a\n')
  const featPath = join(repo.path, '.worktrees', 'feat-a')
  execFileSync('git', ['worktree', 'add', '-b', 'feat/a', featPath, 'main'], { cwd: repo.path, env: GIT_ENV })
  const workflows: Workflow[] = [
    { id: 'r', name: 'Relire', prompt: 'Relis {branch} puis merge la PR', target: 'current', mode: 'session', scope: { kind: 'all' } },
    { id: 'p', name: 'Planifier', prompt: 'Planifie {branch}', target: 'new', mode: 'plan', scope: { kind: 'repos', roots: [repo.path] } },
    { id: 'o', name: 'Ailleurs', prompt: 'Ailleurs', target: 'current', mode: 'session', scope: { kind: 'repos', roots: ['/ailleurs'] } }
  ]
  await writeFile(join(userData, 'state.json'), JSON.stringify({ recentRepos: [repo.path], workflows }))
  await launch()
  await expect(page.getByTestId('worktree')).toHaveCount(2, { timeout: 20_000 })
  await page.getByTestId('worktree').filter({ hasText: 'feat/a' }).click()

  // A long turn: the workflow waits for it instead of interrupting it.
  const composer = page.getByLabel(/^Message à Claude/)
  await composer.fill('lent')
  await composer.press('Meta+Enter')
  await page.getByRole('alertdialog', { name: /Faire confiance/ }).getByRole('button', { name: 'Faire confiance' }).click()
  await expect(page.getByTestId('assistant-message').first()).toContainText('mot1', { timeout: 20_000 })

  await page.getByRole('button', { name: 'Workflows ▾' }).click()
  const menu = page.getByRole('menu', { name: 'Workflows' })
  await expect(menu.getByRole('menuitem')).toHaveText([/Relire.*⌥⌘1/, /Planifier.*⌥⌘2/])
  await expect(menu.getByRole('menuitem').first()).toBeFocused()
  await page.keyboard.press('ArrowDown')
  await expect(menu.getByRole('menuitem').nth(1)).toBeFocused()
  await menu.getByRole('menuitem', { name: /Relire/ }).click()
  const bubble = page.getByTestId('workflow-message')
  await expect(bubble.locator('summary')).toHaveText('Workflow : Relire')
  await bubble.locator('summary').click()
  await expect(bubble).toContainText('Relis feat/a puis merge la PR')
  await expect(bubble).toContainText('uniquement vers main. Ne merge jamais vers master')

  const replies = page.getByTestId('assistant-message')
  await expect(replies.first()).toContainText('mot40', { timeout: 20_000 })
  await expect(replies.nth(1)).toContainText('Réponse à : Relis feat/a puis merge la PR', { timeout: 20_000 })
  await expect(replies.nth(1)).toContainText('Garde-fou de Canopy')
  await expect(page.getByRole('tab')).toHaveCount(1)

  // From the Code screen, where Monaco holds the keys: the menu entry carries the shortcut.
  await clickMenu('view-code')
  await clickMenu('workflow-2')
  await expect(page.getByRole('tab')).toHaveCount(2, { timeout: 20_000 })
  await expect(page.getByLabel('Mode', { exact: true })).toHaveValue('plan')
  await expect(page.getByTestId('assistant-message').last()).toContainText('Réponse à : Planifie feat/a', { timeout: 20_000 })

  // « Ailleurs » is third in the settings but not of this repo: ⌥⌘3 has nothing to launch.
  await clickMenu('workflow-3')
  await expect(page.locator('.session-error')).toHaveText(/Aucun workflow n° 3 pour ce dépôt/)

  // ⌘K: the workflows of this repo only.
  await page.keyboard.press('Meta+k')
  const bar = page.getByRole('dialog', { name: 'Barre de commandes' })
  await bar.getByLabel('Chercher').fill('workflow')
  await expect(bar.getByTestId('cmdbar-workflows').getByTestId('cmdbar-item')).toHaveText(['Workflow : Relire', 'Workflow : Planifier'])
  await bar.getByLabel('Chercher').fill('workflow : rel')
  await page.keyboard.press('Enter')
  await expect(bar).toHaveCount(0)
  await expect(page.getByTestId('workflow-message').last().locator('summary')).toHaveText('Workflow : Relire')
  await expect(page.getByTestId('assistant-message').last()).toContainText('Réponse à : Relis feat/a', { timeout: 20_000 })

  // Until the list is read again, the menu offers nothing: a workflow deleted meanwhile in the settings cannot be launched.
  await app!.evaluate(({ ipcMain }) => {
    ipcMain.removeHandler('workflows:list')
    ipcMain.handle('workflows:list', () => new Promise(() => undefined))
  })
  await page.getByRole('button', { name: 'Workflows ▾' }).click()
  await expect(menu.getByText('Chargement…')).toBeVisible()
  await expect(menu.getByRole('menuitem')).toHaveCount(0)
})
