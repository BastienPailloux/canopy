import type { CanopyConfig, LaunchSettingsState } from '../../shared/api'

/** A service row as typed. An empty `portEnv` stands for `PORT`. */
export interface ServiceRow { name: string; command: string; portEnv: string }
/** The « Tester la PR » settings as edited: setup commands one per line. */
export interface LaunchForm { setup: string; services: ServiceRow[] }

const DEFAULT_PORT_ENV = 'PORT'
export const EMPTY_ROW: ServiceRow = { name: '', command: '', portEnv: '' }

export function toForm(config: CanopyConfig | null): LaunchForm {
  if (config === null) return { setup: '', services: [{ ...EMPTY_ROW }] }
  return {
    setup: config.setup.join('\n'),
    services: config.services.map((s) => ({ name: s.name, command: s.command, portEnv: s.portEnv === DEFAULT_PORT_ENV ? '' : s.portEnv }))
  }
}

/** The config to save. Left unchecked here: the main process applies the rules of `.canopy/config.json` and says what is wrong. */
export function fromForm(form: LaunchForm): CanopyConfig {
  return {
    setup: form.setup.split('\n').map((l) => l.trim()).filter((l) => l !== ''),
    services: form.services
      .map((s) => ({ name: s.name.trim(), command: s.command.trim(), portEnv: s.portEnv.trim() || DEFAULT_PORT_ENV }))
      .filter((s) => s.name !== '' || s.command !== '')
  }
}

/** What to send: null for a form left empty, which goes back to `.canopy/config.json` like the main process does. */
export function toSave(form: LaunchForm): CanopyConfig | null {
  const config = fromForm(form)
  return config.setup.length === 0 && config.services.length === 0 ? null : config
}

/** Where the form starts from: the repo's setting, else its `.canopy/config.json`, else nothing. */
export type LaunchSource = 'saved' | 'file' | 'none'

/** The form to show and compare edits with. A file shown as is has nothing to save: it applies already. */
export function launchBaseline(state: LaunchSettingsState): { source: LaunchSource; form: LaunchForm } {
  if (state.saved !== null) return { source: 'saved', form: toForm(state.saved) }
  if (state.file !== null) return { source: 'file', form: toForm(state.file) }
  return { source: 'none', form: toForm(null) }
}

/** Whether `form` would save something other than `baseline`: compared once read back, so spaces and empty rows do not count. */
export function isLaunchDirty(form: LaunchForm, baseline: LaunchForm): boolean {
  return JSON.stringify(fromForm(form)) !== JSON.stringify(fromForm(baseline))
}
