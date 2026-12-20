import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { createCanopyServer } from '../../../src/main/mcp/canopyServer'
import type { CanopyToolDeps } from '../../../src/main/mcp/canopyTools'
import type { PrGateway } from '../../../src/main/github/gateway'

let client: Client
let deps: CanopyToolDeps
let gateway: Pick<PrGateway, 'find' | 'view' | 'act'>
let sessionAbort: AbortController

beforeEach(async () => {
  deps = {
    repoRoot: '/repo',
    mode: () => 'default',
    tickets: {
      list: vi.fn(async () => []),
      get: vi.fn(),
      children: vi.fn(async () => []),
      create: vi.fn(async (_root: string, f: { title: string }) => ({ id: 'CAN-9', ...f })),
      patch: vi.fn(),
      defaultTemplate: vi.fn(async () => null),
    } as unknown as CanopyToolDeps['tickets'],
    mockups: { list: vi.fn(async () => ({ kind: 'ok', mockups: [] })), add: vi.fn(), patch: vi.fn() } as unknown as CanopyToolDeps['mockups'],
    linear: { connection: () => ({ state: 'disconnected', missingTools: [] }) } as unknown as CanopyToolDeps['linear'],
    edits: { save: vi.fn(), pending: () => [] },
    sync: { state: () => ({ issues: [] }) as never, refresh: vi.fn() },
  }
  sessionAbort = new AbortController()
  gateway = {
    find: vi.fn(async () => ({ number: 87, state: 'open' as const, title: 'T', url: 'https://github.com/acme/p/pull/87' })),
    // Copilot pending: a wait not asked in the session still waits.
    view: vi.fn(async () => ({ number: 87, timeline: [], reviewers: [{ login: 'Copilot', kind: 'bot', status: 'pending' }], repo: { owner: 'acme', name: 'p' } }) as never),
    act: vi.fn(async () => ({ ok: true as const })),
  }
  // Same object: a test that changes `deps.mode` must reach the server.
  const server = createCanopyServer(Object.assign(deps, { pr: { cwd: '/repo/wt', gateway, branch: async () => 'feat/x', signal: () => sessionAbort.signal } }))
  const [a, b] = InMemoryTransport.createLinkedPair()
  client = new Client({ name: 'test', version: '1' })
  await Promise.all([server.instance.connect(a), client.connect(b)])
})
afterEach(() => client.close())

const text = (r: Awaited<ReturnType<Client['callTool']>>): string => (r.content as { type: string; text: string }[])[0].text

test('the canopy server lists its tools, read ones annotated read-only, always loaded', async () => {
  const { tools } = await client.listTools()
  expect(tools.map((t) => t.name).sort()).toEqual([
    'create_ticket', 'get_ticket', 'link_mockup', 'list_mockups', 'list_tickets', 'request_pr_review', 'update_ticket', 'wait_pr_review'
  ])
  const readOnly = tools.filter((t) => t.annotations?.readOnlyHint).map((t) => t.name).sort()
  expect(readOnly).toEqual(['get_ticket', 'list_mockups', 'list_tickets', 'wait_pr_review'])
  const wait = tools.find((t) => t.name === 'wait_pr_review')!
  expect(Object.keys(wait.inputSchema.properties ?? {}).sort()).toEqual(['reviewer', 'timeoutMinutes'])
  expect(wait.description).toContain('15 min')
  expect(tools.every((t) => t._meta?.['anthropic/alwaysLoad'] === true)).toBe(true)
  const create = tools.find((t) => t.name === 'create_ticket')!
  expect(create.description).toContain('required when the user has no assigned Linear issue and no parent is given')
  expect(Object.keys(create.inputSchema.properties ?? {}).sort()).toEqual(['blockedBy', 'description', 'labels', 'parent', 'priority', 'source', 'status', 'team', 'title'])
  expect(tools.find((t) => t.name === 'update_ticket')!.description).toContain('Only Linear issues assigned to the user or created in this session can be changed.')
})

test('a thrown error comes back as an error result with its French message', async () => {
  const r = await client.callTool({ name: 'get_ticket', arguments: { key: 'bad' } })
  expect(r.isError).toBe(true)
  expect(text(r)).toBe('Clé de ticket invalide : bad')
})

test('a successful call returns its value as JSON text', async () => {
  const r = await client.callTool({ name: 'create_ticket', arguments: { source: 'local', title: 'New' } })
  expect(r.isError).toBeFalsy()
  expect(JSON.parse(text(r))).toEqual({ key: 'local:CAN-9' })
  expect(deps.tickets.create).toHaveBeenCalledWith('/repo', expect.objectContaining({ title: 'New' }))
})

test('the plan-mode guard still applies through the server', async () => {
  deps.mode = () => 'plan'
  const r = await client.callTool({ name: 'create_ticket', arguments: { source: 'local', title: 'New' } })
  expect(r.isError).toBe(true)
  expect(text(r)).toMatch(/^Mode plan/)
})

test('request_pr_review asks Copilot on the PR of the session branch', async () => {
  const r = await client.callTool({ name: 'request_pr_review', arguments: { reviewer: 'copilot' } })
  expect(r.isError).toBeFalsy()
  expect(JSON.parse(text(r))).toMatchObject({ pr: 87 })
  expect(gateway.find).toHaveBeenCalledWith('/repo/wt', 'feat/x')
  expect(gateway.act).toHaveBeenCalledWith('/repo/wt', 87, { type: 'reviewers', add: ['copilot'], remove: [] })
})

test('wait_pr_review returns its text as is, and the session signal ends it', async () => {
  const call = client.callTool({ name: 'wait_pr_review', arguments: {} })
  await vi.waitFor(() => expect(gateway.view).toHaveBeenCalled())
  sessionAbort.abort()
  const r = await call
  expect(r.isError).toBe(true)
  expect(text(r)).toBe('Attente interrompue.')
})

test('a cancelled MCP request ends the wait', async () => {
  const ac = new AbortController()
  const call = client.callTool({ name: 'wait_pr_review', arguments: {} }, undefined, { signal: ac.signal })
  await vi.waitFor(() => expect(gateway.view).toHaveBeenCalled())
  ac.abort()
  await expect(call).rejects.toThrow()
  // The server side stops polling: no new view after the cancellation.
  const calls = (gateway.view as ReturnType<typeof vi.fn>).mock.calls.length
  await new Promise((r) => setTimeout(r, 50))
  expect((gateway.view as ReturnType<typeof vi.fn>).mock.calls.length).toBe(calls)
})
