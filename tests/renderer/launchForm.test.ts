import { describe, expect, it } from 'vitest'
import { fromForm, isLaunchDirty, launchBaseline, toForm, toSave } from '../../src/renderer/shell/launchForm'

describe('launch settings form', () => {
  it('no setting yet: an empty form with one service row to fill', () => {
    expect(toForm(null)).toEqual({ setup: '', services: [{ name: '', command: '', portEnv: '' }] })
  })

  it('shows one setup command per line, and the default port variable as empty', () => {
    expect(toForm({ setup: ['npm ci', 'npm run build'], services: [{ name: 'web', command: 'npm run dev', portEnv: 'PORT' }, { name: 'vite', command: 'vite', portEnv: 'VITE_PORT' }] })).toEqual({
      setup: 'npm ci\nnpm run build',
      services: [{ name: 'web', command: 'npm run dev', portEnv: '' }, { name: 'vite', command: 'vite', portEnv: 'VITE_PORT' }]
    })
  })

  it('reads back a config, trimming and skipping blank lines and empty rows', () => {
    expect(fromForm({
      setup: '  npm ci \n\n npm run build\n',
      services: [{ name: ' web ', command: ' npm run dev ', portEnv: ' ' }, { name: '', command: '  ', portEnv: '' }, { name: 'vite', command: 'vite', portEnv: 'VITE_PORT' }]
    })).toEqual({
      setup: ['npm ci', 'npm run build'],
      services: [{ name: 'web', command: 'npm run dev', portEnv: 'PORT' }, { name: 'vite', command: 'vite', portEnv: 'VITE_PORT' }]
    })
  })
})

describe('launch settings to save', () => {
  it('a form left empty means going back to the file', () => {
    expect(toSave({ setup: ' \n', services: [{ name: '', command: '', portEnv: '' }] })).toBeNull()
  })

  it('a filled form is saved as its config', () => {
    expect(toSave({ setup: 'npm ci', services: [] })).toEqual({ setup: ['npm ci'], services: [] })
  })
})

const S = { setup: ['make deps'], services: [{ name: 'api', command: 'make run', portEnv: 'PORT' }] }
const F = { setup: ['npm install'], services: [{ name: 'app', command: 'npm run dev', portEnv: 'PORT' }] }

describe('what the launch form starts from', () => {
  it('the saved setting wins over the file', () => {
    expect(launchBaseline({ saved: S, file: F, fileError: null, fileTrusted: true })).toEqual({ source: 'saved', form: toForm(S) })
  })

  it('without a setting, the file', () => {
    expect(launchBaseline({ saved: null, file: F, fileError: null, fileTrusted: true })).toEqual({ source: 'file', form: toForm(F) })
  })

  it('neither: an empty form, even when the file could not be read', () => {
    expect(launchBaseline({ saved: null, file: null, fileError: 'x', fileTrusted: false })).toEqual({ source: 'none', form: toForm(null) })
  })
})

describe('whether the launch form changed', () => {
  it('the same config is no change, spaces at the end included', () => {
    expect(isLaunchDirty(toForm(F), toForm(F))).toBe(false)
    const spaced = toForm(F)
    spaced.services[0].command += ' '
    expect(isLaunchDirty(spaced, toForm(F))).toBe(false)
  })

  it('a changed command is a change', () => {
    const changed = toForm(F)
    changed.services[0].command = 'npm start'
    expect(isLaunchDirty(changed, toForm(F))).toBe(true)
  })
})
