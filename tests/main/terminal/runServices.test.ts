import { mkdtemp, rm } from 'node:fs/promises'
import { createServer, type Server } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, test } from 'vitest'
import { AppStore } from '../../../src/main/appStore'
import { resumeServices, runServices, waitForService } from '../../../src/main/terminal/terminalIpc'
import { TerminalManager, type PtyProcess } from '../../../src/main/terminal/TerminalManager'

class Pty implements PtyProcess {
  private exitCb: (e: { exitCode: number; signal?: number }) => void = () => undefined
  onData(): void { /* unused */ }
  onExit(cb: (e: { exitCode: number; signal?: number }) => void): void { this.exitCb = cb }
  write(): void { /* unused */ }
  resize(): void { /* unused */ }
  kill(): void { setTimeout(() => this.exitCb({ exitCode: 0, signal: 1 }), 20) }
}

let dir: string
let store: AppStore
let manager: TerminalManager
let server: Server | undefined
const config = async () => ({ setup: [], services: [{ name: 'web', command: 'x', portEnv: 'PORT' }] })

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'canopy-run-'))
  store = new AppStore(join(dir, 'state.json'))
  manager = new TerminalManager({ spawn: () => new Pty(), env: () => ({}) })
})
afterEach(async () => {
  manager.disposeAll()
  await new Promise((r) => (server ? server.close(r) : r(undefined)))
  server = undefined
  await rm(dir, { recursive: true, force: true })
})

test('two simultaneous restarts of a service leave one terminal for it', async () => {
  await runServices(store, manager, dir, undefined, config)
  await Promise.all([runServices(store, manager, dir, 'web', config), runServices(store, manager, dir, 'web', config)])
  const web = manager.list(dir).filter((t) => t.label === 'web')
  expect(web).toHaveLength(1)
  expect(web[0].running).toBe(true)
})

test('a reserved port that a foreign process holds is reported in the terminal', async () => {
  server = createServer()
  await new Promise<void>((r) => server!.listen(0, '127.0.0.1', r))
  const port = (server.address() as { port: number }).port
  store.setPorts(dir, { web: port })
  const [info] = await runServices(store, manager, dir, undefined, config)
  expect(manager.buffer(info.id)).toContain(`Le port ${port} est déjà utilisé`)
})

test('a free reserved port gives no hint', async () => {
  const [info] = await runServices(store, manager, dir, undefined, config)
  expect(manager.buffer(info.id)).toBe('')
})

test('each service gets its port in its own portEnv, PORT by default', async () => {
  const envs: Record<string, string>[] = []
  const spying = new TerminalManager({ spawn: (_f, _a, o) => { envs.push(o.env); return new Pty() }, env: () => ({}) })
  const services = async () => ({
    setup: [],
    services: [{ name: 'api', command: 'a', portEnv: 'API_PORT' }, { name: 'web', command: 'w', portEnv: 'PORT' }]
  })
  const [api, web] = await runServices(store, spying, dir, undefined, services)
  expect(envs[0].API_PORT).toBe(String(api.port))
  expect(envs[0]).not.toHaveProperty('PORT')
  expect(envs[1].PORT).toBe(String(web.port))
  expect(envs[1]).not.toHaveProperty('API_PORT')
  // Each still finds the others.
  expect(envs[1].PORT_API).toBe(String(api.port))
  spying.disposeAll()
})

describe('resumeServices', () => {
  const two = async () => ({ setup: [], services: [{ name: 'api', command: 'a', portEnv: 'PORT' }, { name: 'web', command: 'w', portEnv: 'PORT' }] })

  test('starts only the services not running, and returns them all in the config order', async () => {
    const [api, web] = await runServices(store, manager, dir, undefined, two)
    manager.kill(web.id)
    await new Promise((r) => setTimeout(r, 40))
    const resumed = await resumeServices(store, manager, dir, two)
    expect(resumed.map((t) => t.label)).toEqual(['api', 'web'])
    expect(resumed[0].id).toBe(api.id)
    expect(resumed[1].id).not.toBe(web.id)
    expect(resumed.every((t) => t.running)).toBe(true)
    expect(manager.list(dir).filter((t) => t.kind === 'service')).toHaveLength(2)
  })

  test('with nothing running, starts every service on the ports kept for the worktree', async () => {
    const first = await runServices(store, manager, dir, undefined, two)
    for (const t of first) manager.kill(t.id)
    await new Promise((r) => setTimeout(r, 40))
    const resumed = await resumeServices(store, manager, dir, two)
    expect(resumed.map((t) => t.port)).toEqual(first.map((t) => t.port))
    expect(resumed.every((t) => t.running)).toBe(true)
  })
})

describe('waitForService', () => {
  test('answers once the port listens', async () => {
    const [info] = await runServices(store, manager, dir, undefined, config)
    let calls = 0
    const r = await waitForService(manager, info.id, { listening: async () => ++calls >= 3, intervalMs: 1 })
    expect(r).toBe('listening')
    expect(calls).toBe(3)
  })

  test('a service that exits before it listens has failed', async () => {
    const [info] = await runServices(store, manager, dir, undefined, config)
    manager.kill(info.id)
    expect(await waitForService(manager, info.id, { listening: async () => false, intervalMs: 5 })).toBe('exited')
  })

  test('gives up after the delay', async () => {
    const [info] = await runServices(store, manager, dir, undefined, config)
    expect(await waitForService(manager, info.id, { listening: async () => false, intervalMs: 1, timeoutMs: 20 })).toBe('timeout')
  })

  test('a port another process held at start is not the service listening', async () => {
    server = createServer()
    await new Promise<void>((r) => server!.listen(0, '127.0.0.1', r))
    store.setPorts(dir, { web: (server.address() as { port: number }).port })
    const [info] = await runServices(store, manager, dir, undefined, config)
    expect(await waitForService(manager, info.id, { listening: async () => true })).toBe('taken')
  })

  test('an unknown terminal has nothing to wait for', async () => {
    expect(await waitForService(manager, 'nope', { listening: async () => true })).toBe('exited')
  })
})
