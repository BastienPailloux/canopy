import { _electron as electron, expect, test, type ElectronApplication, type Locator, type Page } from '@playwright/test'
import { execFileSync } from 'node:child_process'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { closeApp } from '../helpers/closeApp'
import { createRepo, type TestRepo } from '../helpers/repo'

const GIT_ENV = {
  ...process.env,
  GIT_AUTHOR_NAME: 'Canopy Test',
  GIT_AUTHOR_EMAIL: 'test@canopy.local',
  GIT_COMMITTER_NAME: 'Canopy Test',
  GIT_COMMITTER_EMAIL: 'test@canopy.local',
  GIT_CONFIG_GLOBAL: '/dev/null',
  GIT_CONFIG_SYSTEM: '/dev/null'
}

const git = (cwd: string, ...args: string[]): void => { execFileSync('git', args, { cwd, env: GIT_ENV, stdio: 'ignore' }) }

let repo: TestRepo
let userData: string
let app: ElectronApplication | undefined
let page: Page

async function launch(recents: string[]): Promise<void> {
  await writeFile(join(userData, 'state.json'), JSON.stringify({ recentRepos: recents, ports: {}, prefs: {} }))
  await relaunch()
}

/** Starts the app again on the same user data, keeping what it saved. */
async function relaunch(): Promise<void> {
  const env = { ...process.env, CANOPY_FAKE_QUERY: '1' } as Record<string, string>
  delete env.ELECTRON_RUN_AS_NODE
  app = await electron.launch({ args: ['.', `--user-data-dir=${userData}`], env })
  page = await app.firstWindow()
}

test.afterEach(async () => {
  if (app) await closeApp(app).catch(() => undefined)
  app = undefined
  await repo.cleanup()
  await rm(userData, { recursive: true, force: true })
})

const rows = (): Locator => page.getByTestId('worktree')
const row = (branch: string): Locator => rows().filter({ has: page.getByTitle(branch, { exact: true }) })
const group = (name: string): Locator => page.getByTestId('group').filter({ has: page.getByTestId('group-name').getByText(name, { exact: true }) })
const moveMenu = (): Locator => page.getByRole('menu', { name: 'Déplacer vers…' })

async function newGroup(name: string): Promise<void> {
  await page.getByTestId('group-new').click()
  const input = page.getByTestId('group-name-input')
  await expect(input).toBeFocused()
  await input.fill(name)
  await input.press('Enter')
  await expect(page.getByTestId('group-name').getByText(name, { exact: true })).toBeVisible()
}

async function moveTo(branch: string, target: string): Promise<void> {
  await row(branch).click({ button: 'right' })
  await moveMenu().getByRole('menuitemradio', { name: target }).click()
  await expect(moveMenu()).toHaveCount(0)
}

/** `@dnd-kit` follows pointer events, not HTML5 drag: press, move past the threshold in steps, release. */
async function drag(from: Locator, to: Locator): Promise<void> {
  const a = (await from.boundingBox())!
  const b = (await to.boundingBox())!
  await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2)
  await page.mouse.down()
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2, { steps: 12 })
  await page.mouse.up()
}

/** Lets React commit what the last event did: a menu it opened would be in the DOM by then. */
const settled = (): Promise<void> => page.evaluate(() => new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))))

/** The stored paths of each group, in order. */
async function storedPaths(): Promise<string[][] | undefined> {
  const state = JSON.parse(await readFile(join(userData, 'state.json'), 'utf8')) as { worktreeGroups?: Record<string, { groups: { paths: string[] }[] }> }
  return Object.values(state.worktreeGroups ?? {})[0]?.groups.map((g) => g.paths)
}

async function storedNames(): Promise<string[] | undefined> {
  const state = JSON.parse(await readFile(join(userData, 'state.json'), 'utf8')) as { worktreeGroups?: Record<string, { groups: { name: string }[] }> }
  return Object.values(state.worktreeGroups ?? {})[0]?.groups.map((g) => g.name)
}

/** Drags the worktree list's edge by `dx`: far left turns it into a rail, right brings it back. */
async function dragEdge(dx: number): Promise<void> {
  const box = (await page.getByRole('separator', { name: 'Largeur des worktrees' }).boundingBox())!
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
  await page.mouse.down()
  await page.mouse.move(box.x + dx / 2, box.y + box.height / 2, { steps: 4 })
  await page.mouse.move(box.x + dx, box.y + box.height / 2, { steps: 4 })
  await page.mouse.up()
}

async function groupMenu(name: string, item: string): Promise<void> {
  await group(name).getByTestId('group-header').hover()
  await group(name).getByRole('button', { name: `Actions du groupe ${name}` }).click()
  await page.getByTestId('group-menu').getByRole('menuitem', { name: item }).click()
}

test.describe('single repo', () => {
  test.beforeEach(async () => {
    repo = await createRepo()
    git(repo.path, 'worktree', 'add', '-b', 'feat-a', join(repo.path, '.worktrees', 'feat-a'), 'main')
    git(repo.path, 'worktree', 'add', '-b', 'feat-b', join(repo.path, '.worktrees', 'feat-b'), 'main')
    userData = await mkdtemp(join(tmpdir(), 'canopy-e2e-'))
    await launch([repo.path])
    await expect(rows()).toHaveCount(3, { timeout: 20_000 })
  })

  test('creates and names a group', async () => {
    await expect(page.getByTestId('ungrouped')).toHaveCount(0)
    await newGroup('Bloqué')
    await expect(page.getByTestId('group-name')).toHaveText('Bloqué')
    await expect(page.getByTestId('ungrouped')).toBeVisible()
    await expect(page.getByTestId('ungrouped')).toContainText('Sans groupe')
    // An empty open group is a drop target.
    await expect(group('Bloqué').getByTestId('drop-hint')).toHaveText('Glisse un worktree ici')
  })

  test('an invalid rename keeps the field open and says why', async () => {
    await newGroup('Bloqué')
    await newGroup('Autre')
    const input = page.getByTestId('group-name-input')
    const error = page.getByTestId('group-name-error')

    await group('Bloqué').getByTestId('group-name').dblclick()
    await input.fill('  ')
    await input.press('Enter')
    await expect(error).toHaveText('Le nom ne peut pas être vide')
    await expect(input).toBeFocused()
    await expect(input).toHaveAttribute('aria-invalid', 'true')

    await input.fill('autre')
    await input.press('Enter')
    await expect(error).toHaveText('Un groupe porte déjà ce nom')
    await expect(input).toBeFocused()
    // Escape cancels.
    await input.press('Escape')
    await expect(input).toHaveCount(0)
    await expect(page.getByTestId('group-name')).toHaveText(['Bloqué', 'Autre'])

    await groupMenu('Bloqué', 'Renommer')
    await input.fill('Ailleurs')
    await input.press('Escape')
    await expect(page.getByTestId('group-name')).toHaveText(['Bloqué', 'Autre'])

    // A valid name after an invalid one is kept.
    await group('Bloqué').getByTestId('group-name').dblclick()
    await input.fill('')
    await input.press('Enter')
    await expect(error).toBeVisible()
    await input.fill('Bloqué net')
    await input.press('Enter')
    await expect(input).toHaveCount(0)
    await expect(page.getByTestId('group-name')).toHaveText(['Bloqué net', 'Autre'])
  })

  test('moves a worktree with the menu', async () => {
    await newGroup('Bloqué')
    await row('feat-a').click({ button: 'right' })
    await expect(moveMenu()).toContainText('Déplacer vers…')
    await expect(moveMenu().getByRole('menuitemradio', { name: 'Aucun groupe' })).toHaveAttribute('aria-checked', 'true')
    await moveMenu().getByRole('menuitemradio', { name: 'Bloqué' }).click()
    await expect(group('Bloqué').getByTestId('worktree')).toHaveText(/feat-a/)
    await expect(group('Bloqué').getByTestId('group-count')).toHaveText('1')
    await expect(page.getByTestId('ungrouped').getByTestId('worktree')).toHaveCount(2)

    await row('feat-a').click({ button: 'right' })
    await expect(moveMenu().getByRole('menuitemradio', { name: 'Bloqué' })).toHaveAttribute('aria-checked', 'true')
    await moveMenu().getByRole('menuitemradio', { name: 'Aucun groupe' }).click()
    await expect(page.getByTestId('ungrouped').getByTestId('worktree')).toHaveCount(3)
    await expect(group('Bloqué').getByTestId('group-count')).toHaveText('0')
  })

  test('a closed menu gives the focus back to what opened it', async () => {
    await newGroup('Bloqué')
    await row('feat-a').focus()
    await row('feat-a').click({ button: 'right' })
    await expect(moveMenu().getByRole('menuitemradio').first()).toBeFocused()
    // The row moves into the group, rendered anew there: the focus finds it again.
    await page.keyboard.press('Enter')
    await expect(group('Bloqué').getByTestId('worktree')).toHaveText(/feat-a/)
    await expect(row('feat-a')).toBeFocused()

    const actions = group('Bloqué').getByRole('button', { name: 'Actions du groupe Bloqué' })
    await group('Bloqué').getByTestId('group-header').hover()
    await actions.click()
    await expect(page.getByTestId('group-menu').getByRole('menuitem').first()).toBeFocused()
    await page.keyboard.press('Escape')
    await expect(page.getByTestId('group-menu')).toHaveCount(0)
    await expect(actions).toBeFocused()
  })

  test('a menu opened while another is open takes the focus and gives it back to its own button', async () => {
    await newGroup('Bloqué')
    await newGroup('Autre')
    // The lower group first: its menu opens downwards, clear of the upper group's button.
    await group('Autre').getByTestId('group-header').hover()
    await group('Autre').getByRole('button', { name: 'Actions du groupe Autre' }).click()
    await expect(page.getByRole('menu', { name: 'Groupe Autre' })).toBeVisible()

    const other = group('Bloqué').getByRole('button', { name: 'Actions du groupe Bloqué' })
    await group('Bloqué').getByTestId('group-header').hover()
    await other.click()
    const menu = page.getByRole('menu', { name: 'Groupe Bloqué' })
    await expect(menu.getByRole('menuitem').first()).toBeFocused()
    await page.keyboard.press('Escape')
    await expect(page.getByTestId('group-menu')).toHaveCount(0)
    await expect(other).toBeFocused()
  })

  test('« Nouveau groupe » is disabled at 50 groups', async () => {
    const groups = Array.from({ length: 50 }, (_, i) => ({ id: `g${i}`, name: `G${i}`, icon: 'folder', color: 'gray', collapsed: true, paths: [] }))
    await closeApp(app!)
    await writeFile(join(userData, 'state.json'), JSON.stringify({ recentRepos: [repo.path], ports: {}, prefs: {}, worktreeGroups: { [repo.path]: { groups } } }))
    await relaunch()
    await expect(page.getByTestId('group')).toHaveCount(50, { timeout: 20_000 })
    await expect(page.getByTestId('group-new')).toBeDisabled()
    await expect(page.getByTestId('group-new')).toHaveAttribute('title', '50 groupes au plus')
    await row('feat-a').click({ button: 'right' })
    await expect(moveMenu().getByRole('menuitem', { name: 'Nouveau groupe…' })).toBeDisabled()
  })

  test('« Nouveau groupe… » in the move menu creates a group around the worktree', async () => {
    await row('feat-b').click({ button: 'right' })
    await moveMenu().getByRole('menuitem', { name: 'Nouveau groupe…' }).click()
    await page.getByTestId('group-name-input').fill('Revue')
    await page.getByTestId('group-name-input').press('Enter')
    await expect(group('Revue').getByTestId('worktree')).toHaveText(/feat-b/)
  })

  test('sets icon and colour', async () => {
    await newGroup('Bloqué')
    await expect(page.getByTestId('group-icon')).toHaveAttribute('data-icon', 'folder')
    await expect(page.getByTestId('group-icon')).toHaveAttribute('data-color', 'gray')
    await groupMenu('Bloqué', 'Icône et couleur…')
    await page.getByTestId('group-look').getByTestId('look-icon-lock').click()
    await page.getByTestId('group-look').getByTestId('look-color-red').click()
    await expect(page.getByTestId('group-icon')).toHaveAttribute('data-icon', 'lock')
    await expect(page.getByTestId('group-icon')).toHaveAttribute('data-color', 'red')
    await page.keyboard.press('Escape')
    await expect(page.getByTestId('group-look')).toHaveCount(0)
  })

  test('collapses and shows the status', async () => {
    await newGroup('Bloqué')
    await moveTo('feat-a', 'Bloqué')
    await row('feat-a').click()
    await group('Bloqué').getByRole('button', { name: 'Replier Bloqué' }).click()
    await expect(group('Bloqué')).toHaveAttribute('data-collapsed', 'true')
    await expect(row('feat-a')).toHaveCount(0)
    await expect(group('Bloqué').getByTestId('group-count')).toHaveText('1')
    await expect(group('Bloqué').getByTestId('group-status')).toHaveAttribute('data-status', 'idle')
    // The active worktree hides inside: its group header stands for it.
    await expect(group('Bloqué').getByTestId('group-header')).toHaveAttribute('aria-current', 'true')

    await group('Bloqué').getByRole('button', { name: 'Déplier Bloqué' }).click()
    await expect(row('feat-a')).toBeVisible()
    await expect(group('Bloqué').getByTestId('group-header')).not.toHaveAttribute('aria-current', 'true')
  })

  test('keeps everything after a relaunch', async () => {
    await newGroup('Bloqué')
    await newGroup('Plus tard')
    await moveTo('feat-a', 'Bloqué')
    await groupMenu('Bloqué', 'Icône et couleur…')
    await page.getByTestId('look-icon-pause').click()
    await page.getByTestId('look-color-orange').click()
    await page.keyboard.press('Escape')
    await group('Bloqué').getByRole('button', { name: 'Replier Bloqué' }).click()
    await expect.poll(async () => {
      const state = JSON.parse(await readFile(join(userData, 'state.json'), 'utf8')) as { worktreeGroups?: Record<string, { groups: { collapsed: boolean }[] }> }
      return Object.values(state.worktreeGroups ?? {})[0]?.groups[0]?.collapsed
    }).toBe(true)

    await closeApp(app!)
    await relaunch()
    await expect(page.getByTestId('group-name')).toHaveText(['Bloqué', 'Plus tard'], { timeout: 20_000 })
    await expect(group('Bloqué')).toHaveAttribute('data-collapsed', 'true')
    await expect(group('Bloqué').getByTestId('group-icon')).toHaveAttribute('data-icon', 'pause')
    await expect(group('Bloqué').getByTestId('group-icon')).toHaveAttribute('data-color', 'orange')
    await expect(group('Bloqué').getByTestId('group-count')).toHaveText('1')
    await group('Bloqué').getByRole('button', { name: 'Déplier Bloqué' }).click()
    await expect(group('Bloqué').getByTestId('worktree')).toHaveText(/feat-a/)
  })

  test('deleting a group returns its worktrees', async () => {
    await newGroup('Bloqué')
    await moveTo('feat-a', 'Bloqué')
    await moveTo('feat-b', 'Bloqué')
    await expect(page.getByTestId('ungrouped').getByTestId('worktree')).toHaveCount(1)
    await groupMenu('Bloqué', 'Supprimer le groupe')
    await expect(page.getByTestId('group')).toHaveCount(0)
    await expect(rows()).toHaveCount(3)
    await expect(page.getByTestId('ungrouped')).toHaveCount(0)
  })

  test('the header menu also opens on right-click', async () => {
    await newGroup('Bloqué')
    await group('Bloqué').getByTestId('group-header').click({ button: 'right' })
    await expect(page.getByTestId('group-menu').getByRole('menuitem')).toHaveText(['Renommer', 'Icône et couleur…', 'Supprimer le groupe'])
    await page.mouse.click(5, 5)
    await expect(page.getByTestId('group-menu')).toHaveCount(0)
  })

  test('the main worktree has no « Déplacer vers… »', async () => {
    await newGroup('Bloqué')
    // A groupable row opens its menu on right-click, so the same gesture on main proves something.
    await row('feat-a').click({ button: 'right' })
    await expect(moveMenu()).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(moveMenu()).toHaveCount(0)
    await row('main').click({ button: 'right' })
    await settled()
    await expect(page.getByRole('menu')).toHaveCount(0)
  })

  test('drags a worktree into a group, then out to « Sans groupe »', async () => {
    await newGroup('Bloqué')
    await drag(row('feat-a'), group('Bloqué').getByTestId('drop-hint'))
    await expect(group('Bloqué').getByTestId('worktree')).toHaveText(/feat-a/)
    await expect(page.getByTestId('ungrouped').getByTestId('worktree')).toHaveCount(2)

    await drag(row('feat-a'), page.getByTestId('ungrouped'))
    await expect(page.getByTestId('ungrouped').getByTestId('worktree')).toHaveCount(3)
    await expect(group('Bloqué').getByTestId('group-count')).toHaveText('0')
    await expect.poll(storedPaths).toEqual([[]])
  })

  test('drops a grouped worktree on the « Sans groupe » title or the main row', async () => {
    await newGroup('Bloqué')
    await moveTo('feat-a', 'Bloqué')
    await moveTo('feat-b', 'Bloqué')
    const ungrouped = page.getByTestId('ungrouped')
    await drag(row('feat-a'), ungrouped.getByText('Sans groupe', { exact: true }))
    await expect(ungrouped.getByTestId('worktree')).toHaveCount(2)
    await drag(row('feat-b'), row('main'))
    await expect(ungrouped.getByTestId('worktree')).toHaveCount(3)
    await expect(group('Bloqué').getByTestId('group-count')).toHaveText('0')
  })

  test('orders worktrees with the keyboard', async () => {
    await newGroup('Bloqué')
    await moveTo('feat-a', 'Bloqué')
    await moveTo('feat-b', 'Bloqué')
    await row('feat-a').focus()
    await page.keyboard.press('Space')
    const announced = page.locator('[id^="DndLiveRegion"]')
    await expect(announced).toHaveText('Au-dessus de « feat-a ».')
    // @dnd-kit listens to the arrows from a setTimeout queued at pick-up: let it run first.
    await page.evaluate(() => new Promise<void>((done) => setTimeout(done)))
    await page.keyboard.press('ArrowDown')
    await expect(announced).toHaveText('Au-dessus de « feat-b ».')
    await page.keyboard.press('Space')
    await expect(group('Bloqué').getByTestId('worktree')).toHaveText([/feat-b/, /feat-a/])
    await expect.poll(async () => (await storedPaths())?.[0].map((p) => p.split('/').pop())).toEqual(['feat-b', 'feat-a'])
  })

  test('rail: « Nouveau groupe… » opens no name field later', async () => {
    const sidebar = page.getByRole('complementary', { name: 'Worktrees' })
    await dragEdge(-400)
    await expect(sidebar).toHaveAttribute('data-rail', 'true')
    await page.getByTestId('worktree').nth(1).click({ button: 'right' })
    await moveMenu().getByRole('menuitem', { name: 'Nouveau groupe…' }).click()
    await expect(page.getByTestId('group')).toHaveCount(1)

    await dragEdge(300)
    await expect(sidebar).not.toHaveAttribute('data-rail', 'true')
    await expect(page.getByTestId('group-name')).toHaveText('Nouveau groupe')
    await settled()
    await expect(page.getByTestId('group-name-input')).toHaveCount(0)
  })

  test('orders worktrees inside a group', async () => {
    await newGroup('Bloqué')
    await moveTo('feat-a', 'Bloqué')
    await moveTo('feat-b', 'Bloqué')
    const members = group('Bloqué').getByTestId('worktree')
    await expect(members).toHaveText([/feat-a/, /feat-b/])

    await drag(row('feat-a'), row('feat-b'))
    await expect(members).toHaveText([/feat-b/, /feat-a/])
    await expect.poll(async () => (await storedPaths())?.[0].map((p) => p.split('/').pop())).toEqual(['feat-b', 'feat-a'])

    await closeApp(app!)
    await relaunch()
    await expect(group('Bloqué').getByTestId('worktree')).toHaveText([/feat-b/, /feat-a/], { timeout: 20_000 })
  })

  test('drops a worktree from another list after the lower half of a row', async () => {
    await newGroup('Bloqué')
    await moveTo('feat-a', 'Bloqué')
    const a = (await row('feat-b').boundingBox())!
    const b = (await row('feat-a').boundingBox())!
    await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2)
    await page.mouse.down()
    await page.mouse.move(b.x + b.width / 2, b.y + b.height * 0.8, { steps: 12 })
    await page.mouse.up()
    await expect(group('Bloqué').getByTestId('worktree')).toHaveText([/feat-a/, /feat-b/])
  })

  test('orders groups', async () => {
    await newGroup('Bloqué')
    await newGroup('Plus tard')
    await expect(page.getByTestId('group-name')).toHaveText(['Bloqué', 'Plus tard'])

    await drag(group('Plus tard').getByTestId('group-header'), group('Bloqué').getByTestId('group-header'))
    await expect(page.getByTestId('group-name')).toHaveText(['Plus tard', 'Bloqué'])
    await expect.poll(storedNames).toEqual(['Plus tard', 'Bloqué'])

    await closeApp(app!)
    await relaunch()
    await expect(page.getByTestId('group-name')).toHaveText(['Plus tard', 'Bloqué'], { timeout: 20_000 })
  })

  test('orders groups with the keyboard', async () => {
    await newGroup('Bloqué')
    await newGroup('Plus tard')
    await expect(page.getByTestId('group-name')).toHaveText(['Bloqué', 'Plus tard'])
    await group('Plus tard').getByTestId('group-handle').focus()
    await page.keyboard.press('Space')
    const announced = page.locator('[id^="DndLiveRegion"]')
    await expect(announced).toHaveText('Au-dessus de « Plus tard ».')
    // @dnd-kit listens to the arrows from a setTimeout queued at pick-up: let it run first.
    await page.evaluate(() => new Promise<void>((done) => setTimeout(done)))
    await page.keyboard.press('ArrowUp')
    await expect(announced).toHaveText('Au-dessus de « Bloqué ».')
    await page.keyboard.press('Space')
    await expect(page.getByTestId('group-name')).toHaveText(['Plus tard', 'Bloqué'])
    await expect.poll(storedNames).toEqual(['Plus tard', 'Bloqué'])
  })

  test('drops on a collapsed group without expanding it', async () => {
    await newGroup('Bloqué')
    await group('Bloqué').getByRole('button', { name: 'Replier Bloqué' }).click()
    await expect(group('Bloqué')).toHaveAttribute('data-collapsed', 'true')

    await drag(row('feat-a'), group('Bloqué').getByTestId('group-header'))
    await expect(group('Bloqué').getByTestId('group-count')).toHaveText('1')
    await expect(group('Bloqué')).toHaveAttribute('data-collapsed', 'true')
    await expect(row('feat-a')).toHaveCount(0)
  })

  test('a click still selects a grouped worktree', async () => {
    await newGroup('Bloqué')
    await moveTo('feat-a', 'Bloqué')
    await row('feat-a').click()
    await expect(row('feat-a')).toHaveAttribute('aria-current', 'true')

    await row('feat-a').hover()
    await page.getByRole('button', { name: 'Changer la branche de feat-a' }).click()
    await expect(page.getByRole('dialog', { name: 'Changer de branche' })).toBeVisible()
  })

  test('a main worktree cannot be dragged', async () => {
    await newGroup('Bloqué')
    await drag(row('main'), group('Bloqué').getByTestId('drop-hint'))
    await settled()
    await expect(group('Bloqué').getByTestId('group-count')).toHaveText('0')
    await expect(page.getByTestId('ungrouped').getByTestId('worktree')).toHaveCount(3)
    // The same gesture moves a worktree that can be grouped.
    await drag(row('feat-a'), group('Bloqué').getByTestId('drop-hint'))
    await expect(group('Bloqué').getByTestId('group-count')).toHaveText('1')
  })

  test('rail: a collapsed group is one button that expands it', async () => {
    await newGroup('Bloqué')
    await moveTo('feat-a', 'Bloqué')
    await group('Bloqué').getByRole('button', { name: 'Replier Bloqué' }).click()

    const sidebar = page.getByRole('complementary', { name: 'Worktrees' })
    const edge = page.getByRole('separator', { name: 'Largeur des worktrees' })
    const box = (await edge.boundingBox())!
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
    await page.mouse.down()
    await page.mouse.move(box.x - 200, box.y + box.height / 2, { steps: 4 })
    await page.mouse.move(box.x - 400, box.y + box.height / 2, { steps: 4 })
    await page.mouse.up()
    await expect(sidebar).toHaveAttribute('data-rail', 'true')

    // The rail has no names: the group is the only one.
    const railGroup = page.getByTestId('group')
    await expect(rows()).toHaveCount(2)
    const expand = railGroup.getByRole('button', { name: 'Déplier Bloqué' })
    await expect(railGroup.getByTestId('group-rail')).toHaveAccessibleName('Déplier Bloqué')
    await expect(railGroup.getByTestId('group-header')).toHaveCount(0)
    await expect(expand.getByTestId('group-icon')).toBeVisible()
    await expect(expand.getByTestId('group-status')).toHaveCount(1)
    await expand.click()
    await expect(railGroup).toHaveAttribute('data-collapsed', 'false')
    await expect(rows()).toHaveCount(3)
    await expect(railGroup.getByTestId('worktree')).toHaveAttribute('title', /feat-a/)
  })
})

test.describe('multi-repo folder', () => {
  test.beforeEach(async () => {
    repo = await createRepo({ dirName: 'espace-parent' })
    for (const name of ['alpha', 'beta']) {
      const path = join(repo.path, name)
      await mkdir(path, { recursive: true })
      git(path, 'init', '-b', 'main')
      await writeFile(join(path, `${name}.txt`), `${name}\n`)
      git(path, 'add', '.')
      git(path, 'commit', '-m', 'initial')
    }
    await mkdir(join(repo.path, '.worktrees', 'feat-x'), { recursive: true })
    git(join(repo.path, 'alpha'), 'worktree', 'add', '-b', 'feat-x', join(repo.path, '.worktrees', 'feat-x', 'alpha'))
    git(join(repo.path, 'beta'), 'worktree', 'add', '-b', 'hot', join(repo.path, 'ailleurs', 'beta-hot'))
    userData = await mkdtemp(join(tmpdir(), 'canopy-e2e-'))
    await launch([repo.path])
    await expect(rows()).toHaveCount(5, { timeout: 20_000 })
  })

  test('a grouped entry leaves its section', async () => {
    const titles = page.getByTestId('worktree-section-title')
    await expect(titles).toHaveText(['Principal', 'feat-x', 'Autres'])
    await newGroup('Bloqué')
    // Section titles already name the ungrouped entries.
    await expect(page.getByText('Sans groupe', { exact: true })).toHaveCount(0)

    await moveTo('beta · hot', 'Bloqué')
    await expect(group('Bloqué').getByTestId('worktree')).toHaveText(/beta · hot/)
    await expect(titles).toHaveText(['Principal', 'feat-x'])

    await row('alpha').click({ button: 'right' })
    await settled()
    await expect(page.getByRole('menu')).toHaveCount(0)
    // A grouped entry of the same list still opens it.
    await row('beta · hot').click({ button: 'right' })
    await expect(moveMenu()).toBeVisible()
    await page.keyboard.press('Escape')

    // Dropped back on the ungrouped list, even on a fixed entry's section, it returns to its own section.
    await drag(row('beta · hot'), titles.getByText('Principal', { exact: true }))
    await expect(titles).toHaveText(['Principal', 'feat-x', 'Autres'])
    await expect(group('Bloqué').getByTestId('group-count')).toHaveText('0')
  })
})
