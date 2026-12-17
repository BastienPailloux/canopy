import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { LaunchSettingsView } from '../../src/renderer/shell/LaunchSettings'
import { toForm, type LaunchSource } from '../../src/renderer/shell/launchForm'

const noop = (): void => undefined
const CONFIG = { setup: ['npm ci'], services: [{ name: 'web', command: 'npm run dev', portEnv: 'PORT' }] }
const html = (source: LaunchSource, form = toForm(null), fileError: string | null = null): string =>
  renderToStaticMarkup(<LaunchSettingsView form={form} source={source} fileError={fileError} dirty={false}
    onChange={noop} onSave={noop} onCancel={noop} onReset={noop} />)

describe('LaunchSettings', () => {
  it('without a setting nor a file, says the file would apply and offers no reset', () => {
    const out = html('none')
    expect(out).toContain('« Tester la PR » utilise .canopy/config.json')
    expect(out).not.toContain('Revenir au fichier')
  })

  it('from the file, shows its commands and says saving replaces it', () => {
    const out = html('file', toForm(CONFIG))
    expect(out).toContain('Repris de .canopy/config.json')
    expect(out).toContain('npm run dev')
    expect(out).not.toContain('Revenir au fichier')
  })

  it('with a setting, says it replaces the file and offers to go back to it', () => {
    const out = html('saved', toForm(CONFIG))
    expect(out).toContain('remplace .canopy/config.json')
    expect(out).toContain('Revenir au fichier')
    expect(out).toContain('npm run dev')
    expect(out).toContain('npm ci')
  })

  it('an unreadable file gives its reason', () => {
    expect(html('none', toForm(null), '.canopy/config.json invalide : JSON illisible')).toMatch(/role="alert"[^>]*>\.canopy\/config\.json invalide : JSON illisible/)
  })

  it('saves and cancels with plain buttons', () => {
    const out = html('saved', toForm(CONFIG))
    expect(out).toMatch(/>Enregistrer<\/button>/)
    expect(out).toMatch(/>Annuler<\/button>/)
  })
})
