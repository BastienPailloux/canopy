import { describe, expect, it } from 'vitest'
import { parseFields, parseLaunch, parseNewTicket } from '../../../src/main/tickets/ticketIpc'

describe('ticket IPC parent', () => {
  it('refuses a malformed parent', () => {
    expect(() => parseFields({ parent: 'x y' })).toThrow('Parent invalide')
    expect(() => parseFields({ parent: 12 })).toThrow('Parent invalide')
  })

  it('accepts a ticket id', () => {
    expect(parseFields({ parent: 'CAN-3' })).toEqual({ parent: 'CAN-3' })
  })

  it('maps null to a present key with value undefined (remove the parent)', () => {
    const f = parseFields({ parent: null })
    expect('parent' in f).toBe(true)
    expect(f.parent).toBeUndefined()
  })

  it('creates a ticket with a null parent without a parent', () => {
    const f = parseNewTicket({ title: 't', parent: null })
    expect(f.parent).toBeUndefined()
  })
})

describe('ticket IPC blockedBy', () => {
  it('accepts a list of ids', () => {
    expect(parseFields({ blockedBy: ['CAN-1', 'CAN-2'] })).toEqual({ blockedBy: ['CAN-1', 'CAN-2'] })
    expect(parseFields({ blockedBy: [] })).toEqual({ blockedBy: [] })
  })

  it('refuses anything else', () => {
    expect(() => parseFields({ blockedBy: 'CAN-1' })).toThrow('Bloquants invalide')
    expect(() => parseFields({ blockedBy: ['x y'] })).toThrow('Bloquants invalide')
    expect(() => parseFields({ blockedBy: [12] })).toThrow('Bloquants invalide')
    expect(() => parseFields({ blockedBy: Array.from({ length: 51 }, (_, i) => `CAN-${i}`) })).toThrow('Bloquants invalide')
  })
})

describe('ticket IPC launch', () => {
  const req = { id: 'CAN-1', branch: 'feat/x', target: { kind: 'new', base: 'main' }, setInProgress: true }

  it('force is optional and must be a boolean', () => {
    expect(parseLaunch(req)).toEqual(req)
    expect(parseLaunch({ ...req, force: true })).toEqual({ ...req, force: true })
    expect(() => parseLaunch({ ...req, force: 'yes' })).toThrow('Forçage invalide')
  })
})
