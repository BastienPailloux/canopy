import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { closeApp } from '../helpers/closeApp'
import type { Workflow } from '../../src/shared/workflows'

let userData: string
let app: ElectronApplication | undefined
let page: Page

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
