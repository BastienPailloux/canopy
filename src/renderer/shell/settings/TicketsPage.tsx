import { useEffect, useState } from 'react'
import { PREFIX_RE } from '../../../shared/tickets'
import { errorText } from './errorText'
import { SettingsPage } from './SettingsPage'

interface Props {
  repo: string
  onDirtyChange: (dirty: boolean) => void
  /** Opens « Modèles de tickets », drawn by the dialog outside the page. */
  onTemplates: () => void
}

/** The repo's ticket prefix and a way to its templates. */
export function TicketsPage({ repo, onDirtyChange, onTemplates }: Props): React.JSX.Element {
  const [saved, setSaved] = useState<string | null>(null)
  const [prefix, setPrefix] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)

  useEffect(() => {
    setSaved(null)
    setPrefix('')
    setNotice(null)
    let current = true
    window.canopy.ticketConfig(repo).then(
      (c) => { if (current) { setSaved(c.prefix); setPrefix(c.prefix) } },
      (e: unknown) => { if (current) setError(errorText(e)) }
    )
    return () => { current = false }
  }, [repo])

  const valid = PREFIX_RE.test(prefix)
  const dirty = saved !== null && prefix !== saved
  useEffect(() => { onDirtyChange(dirty) }, [dirty, onDirtyChange])

  const save = async (): Promise<void> => {
    if (!valid || !dirty) return
    setError(null)
    setNotice(null)
    try {
      await window.canopy.setTicketPrefix(repo, prefix)
      setSaved(prefix)
      setNotice('Préfixe enregistré.')
    } catch (e) {
      setError(errorText(e))
    }
  }

  return (
    <SettingsPage title="Tickets" intro="Les tickets locaux de ce dépôt, dans .tickets/ du checkout principal.">
      <div className="settings-card" data-testid="tickets-settings">
        <div className="settings-row">
          <span className="settings-label">Préfixe des tickets<small>S'applique aux nouveaux tickets, ex. CAN-12</small></span>
          <input className="prefix" value={prefix} spellCheck={false} aria-invalid={!valid} data-testid="ticket-prefix" aria-label="Préfixe des tickets"
            disabled={saved === null}
            onChange={(e) => { setPrefix(e.target.value.toUpperCase()); setNotice(null) }}
            onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); void save() } }} />
        </div>
        {!valid && saved !== null && (
          <p className="error" role="alert">Lettres majuscules et chiffres, 10 au plus, commençant par une lettre</p>
        )}
        <div className="settings-row">
          <span className="settings-label">Modèles<small>Le modèle par défaut s'applique aussi à ⇧⌘T et aux tickets créés par Claude</small></span>
          <span><button type="button" className="secondary" onClick={onTemplates}>Modèles de tickets…</button></span>
        </div>
      </div>
      {error && <p className="error" role="alert">{error}</p>}
      <div className="settings-actions">
        {notice && <span role="status" className="settings-notice">{notice}</span>}
        <button type="button" className="secondary" disabled={!dirty} onClick={() => { setPrefix(saved ?? ''); setNotice(null) }}>Annuler</button>
        <button type="button" className="primary" disabled={!dirty || !valid} onClick={() => void save()}>Enregistrer</button>
      </div>
    </SettingsPage>
  )
}
