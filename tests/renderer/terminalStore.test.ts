import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { CanopyApi, TerminalInfo } from '../../src/shared/api'

vi.mock('../../src/renderer/terminal/terminalViews', () => ({ disposeView: vi.fn(), noteExit: vi.fn(), writeToView: vi.fn() }))
vi.mock('../../src/renderer/sessions/sessionStore', () => ({ askClaude: vi.fn(), confirmTrust: vi.fn(async () => true), confirmLaunchTrust: vi.fn(async () => true) }))

import { confirmLaunchTrust, confirmTrust } from '../../src/renderer/sessions/sessionStore'
import { closeTerminal, connectTerminals, runPrTest, testPR, useTerminals } from '../../src/renderer/terminal/terminalStore'
import { RepoNotTrustedError } from '../../src/shared/errors'

const CWD = '/wt'
const setup: TerminalInfo = { id: 'term-1', cwd: CWD, label: 'setup', kind: 'setup', running: true }
const web: TerminalInfo = { id: 'term-2', cwd: CWD, label: 'web', kind: 'service', running: true, port: 4100 }

let handlers: Record<string, (p: unknown) => void>
let api: Record<'runSetup' | 'runServices' | 'resumeServices' | 'waitService' | 'listTerminals', ReturnType<typeof vi.fn>>
const tick = (): Promise<void> => new Promise((r) => setTimeout(r, 10))

beforeEach(() => {
  useTerminals.setState({ open: false, terms: {}, active: {}, notices: {} })
  handlers = {}
  api = {
    runSetup: vi.fn(async () => setup), runServices: vi.fn(async () => [web]), resumeServices: vi.fn(async () => [web]),
    waitService: vi.fn(async () => 'listening'), listTerminals: vi.fn(async () => Object.values(useTerminals.getState().terms))
  }
  const canopy = {
    ...api,
    removeTerminal: vi.fn(async () => undefined),
    on: (event: string, cb: (p: unknown) => void) => { handlers[event] = cb; return () => undefined }
  }
  vi.stubGlobal('window', { canopy: canopy as unknown as CanopyApi })
  connectTerminals()
})

it('does not start the services when the setup was stopped (signal exit, non-zero code)', async () => {
  const run = testPR(CWD)
  await tick()
  handlers['terminal:exit']({ id: 'term-1', exitCode: 129 })
  await run
  expect(api.runServices).not.toHaveBeenCalled()
  expect(useTerminals.getState().notices[CWD]).toContain('129')
})

it('starts the services after a setup that succeeded', async () => {
  const run = testPR(CWD)
  await tick()
  handlers['terminal:exit']({ id: 'term-1', exitCode: 0 })
  await run
  expect(api.runServices).toHaveBeenCalledWith(CWD)
})

it('stops waiting when the setup terminal is closed, and starts nothing', async () => {
  const run = testPR(CWD)
  await tick()
  closeTerminal('term-1')
  await run
  expect(api.runServices).not.toHaveBeenCalled()
  expect(useTerminals.getState().notices[CWD]).toContain('fermé')
})

it('with nothing to launch, points to both the settings and the file', async () => {
  api.runSetup.mockResolvedValueOnce(null)
  api.runServices.mockResolvedValueOnce([])
  await testPR(CWD)
  expect(useTerminals.getState().notices[CWD]).toBe('Rien à lancer : déclare un setup ou un service dans Réglages → Tester la PR, ou dans .canopy/config.json.')
})

describe('runPrTest', () => {
  const steps: string[] = []
  const onStep = (s: string): void => { steps.push(s) }
  beforeEach(() => { steps.length = 0 })

  it('installs, then starts the services not running, and waits for the first to listen', async () => {
    const run = runPrTest(CWD, { onStep })
    await tick()
    expect(steps).toEqual(['installing'])
    handlers['terminal:exit']({ id: 'term-1', exitCode: 0 })
    expect(await run).toEqual({ kind: 'ready', services: [web] })
    expect(steps).toEqual(['installing', 'starting'])
    expect(api.resumeServices).toHaveBeenCalledWith(CWD)
    expect(api.runServices).not.toHaveBeenCalled()
    expect(api.waitService).toHaveBeenCalledWith('term-2')
    expect(useTerminals.getState().terms['term-2']).toBeDefined()
  })

  it('a failed setup stops there, on its terminal', async () => {
    const run = runPrTest(CWD, { onStep })
    await tick()
    handlers['terminal:exit']({ id: 'term-1', exitCode: 1 })
    expect(await run).toEqual({ kind: 'failed', step: 'installing', terminal: 'term-1', message: 'Le setup a échoué (code 1).' })
    expect(api.resumeServices).not.toHaveBeenCalled()
  })

  it('already launched (a service running): no setup again, only the stopped services', async () => {
    api.listTerminals.mockResolvedValueOnce([web])
    expect(await runPrTest(CWD, { onStep })).toEqual({ kind: 'ready', services: [web] })
    expect(api.runSetup).not.toHaveBeenCalled()
    expect(steps).toEqual(['starting'])
  })

  it('a service that ends before it listens has failed to start, on its terminal', async () => {
    api.runSetup.mockResolvedValueOnce(null)
    api.waitService.mockResolvedValueOnce('exited')
    expect(await runPrTest(CWD, { onStep })).toEqual({
      kind: 'failed', step: 'starting', terminal: 'term-2', message: 'Le service « web » s’est arrêté avant de répondre sur le port 4100.'
    })
  })

  it('new code fetched: the setup runs again even with a service running', async () => {
    api.listTerminals.mockResolvedValueOnce([web])
    const run = runPrTest(CWD, { onStep, fresh: true })
    await tick()
    expect(api.runSetup).toHaveBeenCalledTimes(1)
    handlers['terminal:exit']({ id: 'term-1', exitCode: 0 })
    expect(await run).toEqual({ kind: 'ready', services: [web] })
  })

  it('a port another process holds fails the start, without opening that app', async () => {
    api.runSetup.mockResolvedValueOnce(null)
    api.waitService.mockResolvedValueOnce('taken')
    expect(await runPrTest(CWD, { onStep })).toMatchObject({
      kind: 'failed', step: 'starting', terminal: 'term-2', message: 'Le port 4100 est déjà utilisé par un autre processus : « web » n’a pas pu le prendre.'
    })
  })

  it('a service that never answers has failed to start too', async () => {
    api.runSetup.mockResolvedValueOnce(null)
    api.waitService.mockResolvedValueOnce('timeout')
    expect(await runPrTest(CWD, { onStep })).toMatchObject({ kind: 'failed', step: 'starting', terminal: 'term-2', message: 'Le service « web » ne répond pas sur le port 4100.' })
  })

  it('nothing declared: says so, nothing runs', async () => {
    api.runSetup.mockResolvedValueOnce(null)
    api.resumeServices.mockResolvedValueOnce([])
    expect(await runPrTest(CWD, { onStep })).toEqual({ kind: 'nothing' })
    expect(api.waitService).not.toHaveBeenCalled()
  })

  it('a config not approved and refused: nothing runs', async () => {
    api.runSetup.mockRejectedValue(new RepoNotTrustedError())
    vi.mocked(confirmLaunchTrust).mockResolvedValueOnce(false)
    expect(await runPrTest(CWD, { onStep })).toEqual({ kind: 'refused' })
    // The terminal asks only for its own commands: approving them must not cover what sessions load.
    expect(confirmLaunchTrust).toHaveBeenCalledWith(CWD)
    expect(confirmTrust).not.toHaveBeenCalled()
    expect(api.runSetup).toHaveBeenCalledTimes(1)
    expect(api.resumeServices).not.toHaveBeenCalled()
  })

  it('a main error at a step fails that step, with no terminal', async () => {
    api.runSetup.mockResolvedValueOnce(null)
    api.resumeServices.mockRejectedValueOnce(new Error('.canopy/config.json invalide : x'))
    expect(await runPrTest(CWD, { onStep })).toEqual({ kind: 'failed', step: 'starting', terminal: null, message: '.canopy/config.json invalide : x' })
  })
})
