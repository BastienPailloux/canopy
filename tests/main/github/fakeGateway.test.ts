import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { fakeGateway, selectPrGateway } from '../../../src/main/github/fakeGateway'
import { isGhUnavailable } from '../../../src/main/github/gateway'

const file = join(__dirname, '../../fixtures/gh/pr.json')
let dir = ''
afterEach(() => { if (dir) rmSync(dir, { recursive: true, force: true }); dir = '' })
const tmp = (): string => (dir = mkdtempSync(join(tmpdir(), 'fakegh-')))

describe('fakeGateway', () => {
  it('finds the PR only for its head branch', async () => {
    const g = fakeGateway({ file })
    expect((await g.find('/r', 'feat/gtin-lookup'))?.number).toBe(87)
    expect(await g.find('/r', 'other')).toBeNull()
    expect((await g.branchStates('/r'))?.get('feat/gtin-lookup')).toBe('open')
  })

  it('the remote tip of the head branch is the PR head', async () => {
    const g = fakeGateway({ file })
    const pr = await g.view('/r', 87)
    expect(await g.remoteTip('/r', pr.head)).toBe(pr.headOid)
    await expect(g.remoteTip('/r', 'other')).rejects.toThrow()
  })

  it('gives the head of its PR only', async () => {
    const g = fakeGateway({ file })
    expect(await g.prHead('/r', 87)).toEqual({ number: 87, title: 'feat(products): look up passports by GTIN', head: 'feat/gtin-lookup', base: 'main', fork: false, repo: { owner: 'acme', name: 'passports' } })
    await expect(g.prHead('/r', 88)).rejects.toThrow()
  })

  it('gives the head of the queued PRs of its repo too, forks included', async () => {
    const f = JSON.parse(readFileSync(file, 'utf8'))
    f.reviewQueue.push({ ...f.reviewQueue[0], number: 91, title: 'fork', head: 'main', headRepo: { owner: 'stranger', name: 'passports' }, fork: true })
    const custom = join(tmp(), 'pr.json')
    writeFileSync(custom, JSON.stringify(f))
    const g = fakeGateway({ file: custom })
    expect(await g.prHead('/r', 91)).toEqual({ number: 91, title: 'fork', head: 'main', base: 'main', fork: true, repo: { owner: 'acme', name: 'passports' } })
    // Another repo's #12: not one of this repo's PRs.
    await expect(g.prHead('/r', 12)).rejects.toThrow()
  })

  it('applies a comment and logs it', async () => {
    const logFile = join(tmp(), 'log')
    const g = fakeGateway({ file, logFile })
    await g.act('/r', 87, { type: 'comment', body: 'hello' })
    await g.act('/r', 87, { type: 'labels', add: ['new'], remove: ['api'] })
    const d = await g.view('/r', 87)
    expect(d.timeline.some((t) => t.kind === 'comment' && t.comment.body === 'hello')).toBe(true)
    expect(d.labels).toContain('new')
    expect(d.labels).not.toContain('api')
    const lines = readFileSync(logFile, 'utf8').trim().split('\n').map((l) => JSON.parse(l))
    expect(lines[0]).toEqual({ number: 87, action: { type: 'comment', body: 'hello' } })
  })

  it('merge marks the PR merged, revert gives a url', async () => {
    const g = fakeGateway({ file })
    await g.act('/r', 87, { type: 'merge', method: 'squash', subject: 's', body: '', headOid: 'a'.repeat(40) })
    expect((await g.view('/r', 87)).state).toBe('merged')
    expect((await g.find('/r', 'feat/gtin-lookup'))?.state).toBe('merged')
    expect(await g.act('/r', 87, { type: 'revert' })).toEqual({ ok: true, url: 'https://github.com/acme/passports/pull/999' })
  })

  it('a fixture with mergeQueue leaves a merged PR open, as a merge queue does', async () => {
    const queued = join(tmp(), 'pr.json')
    writeFileSync(queued, JSON.stringify({ ...JSON.parse(readFileSync(file, 'utf8')), mergeQueue: true }))
    const g = fakeGateway({ file: queued })
    await g.act('/r', 87, { type: 'merge', method: 'squash', subject: 's', body: '', headOid: 'a'.repeat(40) })
    expect((await g.view('/r', 87)).state).toBe('open')
  })

  it('gives each comment its own id', async () => {
    const g = fakeGateway({ file })
    await g.act('/r', 87, { type: 'comment', body: 'a' })
    await g.act('/r', 87, { type: 'comment', body: 'b' })
    const ids = (await g.view('/r', 87)).timeline.flatMap((t) => (t.kind === 'comment' ? [t.comment.id] : []))
    expect(new Set(ids).size).toBe(ids.length)
  })

  it('fails while the fail file exists', async () => {
    const failFile = join(tmp(), 'fail')
    const g = fakeGateway({ file, failFile })
    writeFileSync(failFile, '')
    await expect(g.view('/r', 87)).rejects.toThrow()
    await expect(g.find('/r', 'feat/gtin-lookup')).rejects.toThrow()
    rmSync(failFile)
    await expect(g.view('/r', 87)).resolves.toBeTruthy()
  })

  it('returns a failed log excerpt', async () => {
    expect(await fakeGateway({ file }).failedLog('/r', 1, 2)).toContain('Expected status 404, received 422')
  })
})

describe('selectPrGateway', () => {
  it('ignores CANOPY_FAKE_GH when packaged', async () => {
    const env = { CANOPY_FAKE_GH: file }
    const fake = selectPrGateway({ isPackaged: false, env })
    expect((await fake.find('/r', 'feat/gtin-lookup'))?.number).toBe(87)
    const real = selectPrGateway({ isPackaged: true, env })
    // not called: the real gateway would shell out to gh
    expect(real).not.toBe(fake)
    expect(real.find).not.toBe(fake.find)
  })
})

describe('fakeGateway review queue', () => {
  it('lists the fixture queue, fork included', async () => {
    const q = await fakeGateway({ file }).reviewQueue()
    expect(q.map((p) => [`${p.owner}/${p.name}#${p.number}`, p.reasons, p.fork])).toEqual([
      ['acme/passports#87', ['review', 'assigned'], false],
      ['acme/docs#12', ['review'], true],
    ])
  })

  it('a review sent ends the request: the PR stays only for its assignment', async () => {
    const g = fakeGateway({ file })
    await g.act('/r', 87, { type: 'review', event: 'APPROVE', body: '' })
    expect((await g.reviewQueue()).find((p) => p.number === 87)?.reasons).toEqual(['assigned'])
  })

  it('reviewQueueUnavailable: rejects as gh logged out', async () => {
    const f = join(tmp(), 'pr.json')
    writeFileSync(f, JSON.stringify({ ...JSON.parse(readFileSync(file, 'utf8')), reviewQueueUnavailable: true }))
    const e = await fakeGateway({ file: f }).reviewQueue().catch((x: unknown) => x)
    expect(isGhUnavailable(e)).toBe(true)
  })

  it('rejects while the fail file exists', async () => {
    const failFile = join(tmp(), 'down')
    writeFileSync(failFile, '')
    await expect(fakeGateway({ file, failFile }).reviewQueue()).rejects.toThrow('hors ligne')
  })

  it('a merged or closed PR leaves the queue, and prState says where it is', async () => {
    const g = fakeGateway({ file })
    const passports = { owner: 'acme', name: 'passports' }
    expect(await g.prState('/r', passports, 87)).toBe('open')
    await g.act('/r', 87, { type: 'merge', method: 'squash', subject: 's', body: '', headOid: 'x' })
    expect(await g.prState('/r', passports, 87)).toBe('merged')
    expect((await g.reviewQueue()).map((p) => p.number)).toEqual([12])
  })

  it('closes a queued PR other than the fixture one, by its number', async () => {
    const f = JSON.parse(readFileSync(file, 'utf8'))
    f.reviewQueue.push({ ...f.reviewQueue[0], number: 91, title: 'fork', head: 'main', fork: true })
    const custom = join(tmp(), 'pr.json')
    writeFileSync(custom, JSON.stringify(f))
    const g = fakeGateway({ file: custom })
    await g.act('/r', 91, { type: 'close' })
    expect(await g.prState('/r', { owner: 'acme', name: 'passports' }, 91)).toBe('closed')
    expect(await g.prState('/r', { owner: 'acme', name: 'passports' }, 87)).toBe('open')
    expect((await g.reviewQueue()).map((p) => p.number)).toEqual([87, 12])
  })
})

describe('fakeGateway Copilot review', () => {
  const withReview = (): string => {
    const f = JSON.parse(readFileSync(file, 'utf8'))
    f.copilotReview = {
      afterMs: 60_000, state: 'COMMENTED', body: 'Overview',
      threads: [{ id: 'PRRT_cop1', path: 'src/a.ts', line: 3, startLine: null, diffHunk: '@@ -1 +1 @@', resolved: false, outdated: false,
        comments: [{ id: 'RC_cop1', databaseId: 501, author: { login: 'Copilot', bot: true }, body: 'Null check', createdAt: '2026-12-20T10:00:00Z' }] }]
    }
    const custom = join(tmp(), 'pr.json')
    writeFileSync(custom, JSON.stringify(f))
    return custom
  }
  afterEach(() => { vi.useRealTimers() })

  it('a Copilot request is pending, then its review and threads land once afterMs has passed', async () => {
    vi.useFakeTimers()
    const g = fakeGateway({ file: withReview() })
    await g.act('/r', 87, { type: 'reviewers', add: ['copilot'], remove: [] })
    let pr = await g.view('/r', 87)
    expect(pr.reviewers.find((r) => r.login === 'copilot')?.status).toBe('pending')
    expect(pr.timeline.some((i) => i.kind === 'review' && i.author.login === 'Copilot')).toBe(false)
    vi.advanceTimersByTime(60_000)
    pr = await g.view('/r', 87)
    expect(pr.reviewers.find((r) => r.login === 'copilot')?.status).toBe('commented')
    expect(pr.timeline.filter((i) => i.kind === 'review' && i.author.login === 'Copilot')).toHaveLength(1)
    expect(pr.timeline.some((i) => i.kind === 'thread' && i.thread.id === 'PRRT_cop1')).toBe(true)
    // Delivered once.
    expect((await g.view('/r', 87)).timeline.filter((i) => i.kind === 'review' && i.author.login === 'Copilot')).toHaveLength(1)
  })

  it('no review without a request', async () => {
    vi.useFakeTimers()
    const g = fakeGateway({ file: withReview() })
    vi.advanceTimersByTime(120_000)
    expect((await g.view('/r', 87)).timeline.some((i) => i.kind === 'review' && i.author.login === 'Copilot')).toBe(false)
  })
})
