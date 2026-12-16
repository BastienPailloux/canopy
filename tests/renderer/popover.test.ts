import { afterEach, describe, expect, it, vi } from 'vitest'
import { returnFocus } from '../../src/renderer/shell/Popover'

// No DOM in these tests: just what returnFocus reads of the elements.
const el = (connected = true) => ({ isConnected: connected, focus: vi.fn() })
const body = { tag: 'body' }
const at = (active: unknown): void => { vi.stubGlobal('document', { activeElement: active, body }) }

describe('returnFocus', () => {
  afterEach(() => { vi.unstubAllGlobals() })

  it('gives the focus back to the opener once the popover is gone', () => {
    at(body)
    const opener = el()
    returnFocus(opener as unknown as HTMLElement, null)
    expect(opener.focus).toHaveBeenCalled()
  })

  it('leaves the focus where the user or the chosen action put it', () => {
    const input = { tag: 'input' }
    at(input)
    const opener = el()
    returnFocus(opener as unknown as HTMLElement, { contains: () => false } as unknown as Node)
    expect(opener.focus).not.toHaveBeenCalled()
  })

  it('takes the focus out of the popover when it is still inside', () => {
    const item = { tag: 'button' }
    at(item)
    const opener = el()
    returnFocus(opener as unknown as HTMLElement, { contains: (n: unknown) => n === item } as unknown as Node)
    expect(opener.focus).toHaveBeenCalled()
  })

  it('finds the opener again when the action rendered it anew', () => {
    at(body)
    const again = el()
    returnFocus(el(false) as unknown as HTMLElement, null, () => again as unknown as HTMLElement)
    expect(again.focus).toHaveBeenCalled()
  })
})
