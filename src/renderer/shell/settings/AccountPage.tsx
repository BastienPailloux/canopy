import { useEffect, useState } from 'react'
import { ACCOUNT_CHANGED } from '../AccountFooter'
import { errorText } from './errorText'
import { SettingsPage } from './SettingsPage'

interface KeyStatus { set: boolean; encryptionAvailable: boolean; readable: boolean }

/** The API key, which goes to the keychain and is never shown again. */
export function AccountPage({ onDirtyChange }: { onDirtyChange: (dirty: boolean) => void }): React.JSX.Element {
  const [status, setStatus] = useState<KeyStatus | null>(null)
  const [key, setKey] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)

  useEffect(() => {
    window.canopy.apiKeyStatus().then(setStatus, (e: unknown) => setError(errorText(e)))
  }, [])

  const trimmed = key.trim()
  useEffect(() => { onDirtyChange(trimmed !== '') }, [trimmed, onDirtyChange])
  const canStore = status?.encryptionAvailable !== false

  const save = async (value: string | null): Promise<void> => {
    setBusy(true)
    setError(null)
    setNotice(null)
    try {
      await window.canopy.saveApiKey(value)
      setKey('')
      window.dispatchEvent(new Event(ACCOUNT_CHANGED))
      setStatus(await window.canopy.apiKeyStatus())
      setNotice(value === null ? 'Clé supprimée.' : 'Clé enregistrée dans le trousseau.')
    } catch (e) {
      setError(errorText(e))
    } finally {
      setBusy(false)
    }
  }

  const usable = status?.set && status.readable
  return (
    <SettingsPage title="Compte Claude" intro="Les sessions utilisent ton login Claude personnel, ou une clé API Anthropic si tu en enregistres une.">
      <div className="settings-card">
        <div className="settings-card-head">
          <span>Connexion des sessions</span>
          <span className={`settings-pill${usable ? ' on' : ''}`} data-testid="key-status">{usable ? 'Clé API' : 'Login Claude'}</span>
        </div>
        <div className="settings-row">
          <span className="settings-label">Clé API Anthropic<small>Remplace ton login pour les nouvelles sessions. Stockée dans le trousseau, jamais réaffichée.</small></span>
          <input autoFocus type="password" autoComplete="off" value={key} onChange={(e) => { setKey(e.target.value); setNotice(null) }}
            aria-label="Clé API Anthropic" placeholder={status?.set ? '•••••••• (enregistrée)' : 'sk-ant-…'} spellCheck={false} disabled={!canStore}
            onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); if (trimmed !== '' && !busy) void save(trimmed) } }} />
        </div>
      </div>
      {!canStore && (
        <p className="risk" role="alert">
          Le trousseau macOS n’est pas disponible : Canopy ne stocke jamais une clé en clair, elle ne peut pas être enregistrée.
        </p>
      )}
      {status?.set && !status.readable && (
        <p className="risk" role="alert">
          La clé API enregistrée n&apos;est plus lisible (l&apos;application a changé de signature). Saisis-la à nouveau.
        </p>
      )}
      {error && <p className="error" role="alert">{error}</p>}
      <div className="settings-actions">
        {notice && <span role="status" className="settings-notice">{notice}</span>}
        {status?.set && <button type="button" className="secondary reset" disabled={busy} onClick={() => void save(null)}>Supprimer la clé</button>}
        <button type="button" className="secondary" disabled={trimmed === '' || busy} onClick={() => setKey('')}>Annuler</button>
        <button type="button" className="primary" disabled={trimmed === '' || busy || !canStore} onClick={() => void save(trimmed)}>Enregistrer</button>
      </div>
    </SettingsPage>
  )
}
