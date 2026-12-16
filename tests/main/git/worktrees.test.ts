import { afterEach, expect, test } from 'vitest'
import { execFileSync } from 'node:child_process'
import { mkdir, rm, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { createRepo, type TestRepo } from '../../helpers/repo'
import { ignoredWork, listWorktrees } from '../../../src/main/git/worktrees'

let repo: TestRepo | undefined
afterEach(async () => { await repo?.cleanup(); repo = undefined })

const g = (cwd: string, ...args: string[]): string => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: 'pipe' })

test('lists main and a linked worktree with spaces and accents', async () => {
  repo = await createRepo()
  const wt = join(dirname(repo.path), 'été avec espace')
  g(repo.path, 'worktree', 'add', '-b', 'feat/a', wt)
  const list = await listWorktrees(repo.path)
  expect(list).toHaveLength(2)
  expect(list[0]).toMatchObject({ path: repo.path, branch: 'main', isMain: true })
  expect(list[1]).toMatchObject({ path: wt, branch: 'feat/a', isMain: false })
  expect(list[1].head).toMatch(/^[0-9a-f]{40}$/)
})

test('detached HEAD gives branch null', async () => {
  repo = await createRepo()
  const wt = join(dirname(repo.path), 'detached')
  g(repo.path, 'worktree', 'add', '--detach', wt)
  const list = await listWorktrees(repo.path)
  expect(list[1].branch).toBeNull()
})

test('hides worktrees deleted outside Canopy', async () => {
  repo = await createRepo()
  const wt = join(dirname(repo.path), 'gone')
  g(repo.path, 'worktree', 'add', '-b', 'feat/gone', wt)
  await rm(wt, { recursive: true })
  const list = await listWorktrees(repo.path)
  expect(list.map((w) => w.path)).toEqual([repo.path])
})

test('ignoredWork: files git ignores that a removal would delete, but not what a build or an install brings back', async () => {
  repo = await createRepo()
  await repo.commit('.gitignore', '.env\nnode_modules/\ndist/\n.DS_Store\nlocal.db\n')
  expect(await ignoredWork(repo.path)).toEqual([])
  await mkdir(join(repo.path, 'node_modules', 'x'), { recursive: true })
  await writeFile(join(repo.path, 'node_modules', 'x', 'i.js'), '')
  await mkdir(join(repo.path, 'packages', 'a', 'node_modules'), { recursive: true })
  await writeFile(join(repo.path, 'packages', 'a', 'node_modules', 'm.js'), '')
  await mkdir(join(repo.path, 'dist'))
  await writeFile(join(repo.path, 'dist', 'o.js'), '')
  await writeFile(join(repo.path, '.DS_Store'), '')
  expect(await ignoredWork(repo.path)).toEqual([])
  await writeFile(join(repo.path, '.env'), 'SECRET=1\n')
  await writeFile(join(repo.path, 'local.db'), '')
  expect((await ignoredWork(repo.path)).sort()).toEqual(['.env', 'local.db'])
})

test('ignoredWork: a wholly ignored folder is tool output and does not count, a file ignored on its own does', async () => {
  repo = await createRepo()
  await repo.commit('.gitignore', '.superpowers\n.canopy/dev-user-data\n.env\n')
  await mkdir(join(repo.path, '.superpowers', 'sdd'), { recursive: true })
  await writeFile(join(repo.path, '.superpowers', 'sdd', 'progress.md'), '')
  await mkdir(join(repo.path, '.canopy', 'dev-user-data'), { recursive: true })
  await writeFile(join(repo.path, '.canopy', 'dev-user-data', 'state.json'), '{}')
  expect(await ignoredWork(repo.path)).toEqual([])
  await writeFile(join(repo.path, '.env'), 'SECRET=1\n')
  expect(await ignoredWork(repo.path)).toEqual(['.env'])
})
