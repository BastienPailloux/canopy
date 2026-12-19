import { useEffect, useState } from 'react'
import type { LaunchSettingsState } from '../../shared/api'
import { EMPTY_ROW, isLaunchDirty, launchBaseline, toSave, type LaunchForm, type LaunchSource, type ServiceRow } from './launchForm'
import { errorText } from './settings/errorText'

const BANNER: Record<LaunchSource, string> = {
  saved: 'Ce réglage remplace .canopy/config.json pour tous les worktrees du dépôt.',
  file: 'Repris de .canopy/config.json. Enregistrer crée un réglage qui le remplace pour tous les worktrees du dépôt.',
  none: 'Aucun réglage : « Tester la PR » utilise .canopy/config.json du dépôt, s’il existe.'
}

interface ViewProps {
  form: LaunchForm
  source: LaunchSource
  /** Why `.canopy/config.json` could not be shown, if it could not. */
  fileError: string | null
  /** Whether `.canopy/config.json` was approved: its commands come with the branch. */
  fileTrusted: boolean
  dirty: boolean
  onChange: (form: LaunchForm) => void
  onSave: () => void
  onCancel: () => void
  onReset: () => void
}

export function LaunchSettingsView({ form, source, fileError, fileTrusted, dirty, onChange, onSave, onCancel, onReset }: ViewProps): React.JSX.Element {
  const setRow = (i: number, patch: Partial<ServiceRow>): void =>
    onChange({ ...form, services: form.services.map((s, j) => (j === i ? { ...s, ...patch } : s)) })
  // Enter in a one-line field saves the page; in the setup textarea it adds a line.
  const enterSaves = (e: React.KeyboardEvent): void => { if (e.key === 'Enter') { e.preventDefault(); if (dirty) onSave() } }
  return (
    <div className="launch-settings" data-testid="launch-settings">
      {/* An unreadable file does not apply: the alert below says why instead. */}
      {!(source === 'none' && fileError) && <p className={`settings-banner${source === 'file' ? ' from-file' : ''}`}>{BANNER[source]}</p>}
      {source === 'file' && !fileTrusted && (
        <p className="risk" role="alert">Ces commandes viennent du dépôt et n’ont pas été approuvées : relis-les avant d’enregistrer, elles seront ensuite lancées sans demande.</p>
      )}
      {fileError && <p className="error" role="alert">{fileError}</p>}
      <div className="settings-card">
        <div className="settings-row">
          <span className="settings-label">Installation<small>Une commande par ligne, lancées avant les services</small></span>
          <textarea rows={3} value={form.setup} spellCheck={false} data-testid="launch-setup" placeholder="npm ci" aria-label="Installation"
            onChange={(e) => onChange({ ...form, setup: e.target.value })} />
        </div>
        <div className="settings-row">
          <span className="settings-label">Services<small>Chaque service reçoit son port dans PORT, ou dans la variable indiquée (ex. VITE_PORT)</small></span>
          <div className="launch-services">
            {form.services.map((s, i) => (
              <div key={i} className="launch-service" data-testid="launch-service">
                <input aria-label="Nom du service" placeholder="web" value={s.name} spellCheck={false} onKeyDown={enterSaves}
                  onChange={(e) => setRow(i, { name: e.target.value })} />
                <input aria-label="Commande du service" className="mono" placeholder="npm run dev" value={s.command} spellCheck={false} onKeyDown={enterSaves}
                  onChange={(e) => setRow(i, { command: e.target.value })} />
                <input aria-label="Variable du port" placeholder="PORT" value={s.portEnv} spellCheck={false} onKeyDown={enterSaves}
                  onChange={(e) => setRow(i, { portEnv: e.target.value.toUpperCase() })} />
                <button type="button" className="icon" aria-label={`Retirer le service ${s.name}`}
                  onClick={() => onChange({ ...form, services: form.services.filter((_, j) => j !== i) })}>✕</button>
              </div>
            ))}
            <button type="button" className="link" onClick={() => onChange({ ...form, services: [...form.services, { ...EMPTY_ROW }] })}>+ Ajouter un service</button>
          </div>
        </div>
      </div>
      <div className="settings-actions">
        {source === 'saved' && <button type="button" className="secondary reset" onClick={onReset}>Revenir au fichier</button>}
        <button type="button" className="secondary" disabled={!dirty} onClick={onCancel}>Annuler</button>
        <button type="button" className="primary" disabled={!dirty} onClick={onSave}>Enregistrer</button>
      </div>
    </div>
  )
}

const EMPTY_STATE: LaunchSettingsState = { saved: null, file: null, fileError: null, fileTrusted: false }

/** The « Tester la PR » commands of `repo`, set here instead of in `.canopy/config.json`, which they start from. */
export function LaunchSettings({ repo, onDirtyChange }: { repo: string; onDirtyChange: (dirty: boolean) => void }): React.JSX.Element {
  const [state, setState] = useState<LaunchSettingsState>(EMPTY_STATE)
  const [form, setForm] = useState<LaunchForm>(launchBaseline(EMPTY_STATE).form)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  // The form shows once the setting is read: what was typed before would be overwritten.
  const [loaded, setLoaded] = useState(false)

  const load = async (): Promise<void> => {
    const next = await window.canopy.launchConfig(repo)
    setState(next)
    setForm(launchBaseline(next).form)
  }

  useEffect(() => {
    let current = true
    setLoaded(false)
    setError(null)
    setNotice(null)
    window.canopy.launchConfig(repo).then(
      (next) => {
        if (!current) return
        setState(next)
        setForm(launchBaseline(next).form)
        setLoaded(true)
      },
      (e: unknown) => { if (current) setError(errorText(e)) }
    )
    return () => { current = false }
  }, [repo])

  const { source, form: baseline } = launchBaseline(state)
  const dirty = loaded && isLaunchDirty(form, baseline)
  useEffect(() => { onDirtyChange(dirty) }, [dirty, onDirtyChange])

  const write = async (config: Parameters<typeof window.canopy.setLaunchConfig>[1], message: string): Promise<void> => {
    setError(null)
    setNotice(null)
    try {
      await window.canopy.setLaunchConfig(repo, config)
      await load()
      setNotice(message)
    } catch (e) {
      setError(errorText(e))
    }
  }

  const save = (): void => {
    const config = toSave(form)
    if (config !== null) { void write(config, 'Lancement enregistré.'); return }
    // An empty setting is not kept: it would disable the file with nothing to run instead.
    if (source === 'saved') void write(null, 'Réglage vide retiré : .canopy/config.json s’applique de nouveau.')
    else { setForm(baseline); setNotice('Sans commande, rien n’est enregistré : .canopy/config.json s’applique toujours.') }
  }

  return (
    <>
      {loaded && <LaunchSettingsView form={form} source={source} fileError={state.fileError} fileTrusted={state.fileTrusted} dirty={dirty}
        onChange={(f) => { setForm(f); setNotice(null) }}
        onSave={save}
        onCancel={() => { setForm(baseline); setError(null); setNotice(null) }}
        onReset={() => void write(null, 'Réglage retiré : .canopy/config.json s’applique de nouveau.')} />}
      {error && <p className="error" role="alert" data-testid="launch-error">{error}</p>}
      {notice && <span role="status" className="settings-notice">{notice}</span>}
    </>
  )
}
