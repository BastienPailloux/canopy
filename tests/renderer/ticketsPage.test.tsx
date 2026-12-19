import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { TicketsPage } from '../../src/renderer/shell/settings/TicketsPage'

const noop = (): void => undefined

describe('TicketsPage', () => {
  it('the prefix cannot be typed before it is read: the answer would overwrite it unasked', () => {
    // Effects do not run here: this is the page before `ticketConfig` answers.
    const out = renderToStaticMarkup(<TicketsPage repo="/r" onDirtyChange={noop} onTemplates={noop} />)
    expect(out).toMatch(/<input[^>]*data-testid="ticket-prefix"[^>]*disabled=""/)
  })
})
