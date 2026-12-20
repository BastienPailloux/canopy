import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import type { LinearConnection } from '../../src/shared/linear'
import { LinearSettingsView } from '../../src/renderer/shell/settings/LinearPage'

const html = (connection: LinearConnection): string => renderToStaticMarkup(<LinearSettingsView connection={connection} />)

describe('LinearSettings', () => {
  it('offline with stored tokens: says why, offers Déconnecter, never « Connecter Linear »', () => {
    const out = html({ state: 'offline', error: 'Linear injoignable : fetch failed', missingTools: [] })
    expect(out).toContain('Linear injoignable : fetch failed')
    expect(out).toContain('Déconnecter')
    expect(out).not.toContain('Connecter Linear')
  })

  it('expired offers Reconnecter and Déconnecter', () => {
    const out = html({ state: 'expired', missingTools: [] })
    expect(out).toContain('Reconnecter')
    expect(out).toContain('>Déconnecter<')
  })

  it('missing tools and parameters: the new text', () => {
    const out = html({ state: 'connected', workspace: 'w', email: 'e', missingTools: ['save_comment', 'save_issue.patch'] })
    expect(out).toContain('Linear a changé : outils manquants (save_comment, save_issue.patch). Certaines fonctions peuvent échouer.')
  })

  it('disconnected offers « Connecter Linear »', () => {
    expect(html({ state: 'disconnected', missingTools: [] })).toContain('Connecter Linear')
  })
})
