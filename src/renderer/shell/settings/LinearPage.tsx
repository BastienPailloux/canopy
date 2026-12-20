import { useEffect, useState } from 'react'
import type { LinearConnection } from '../../../shared/linear'
import { useLinear } from '../../tickets/linearStore'
import { errorText } from './errorText'
import { SettingsPage } from './SettingsPage'

const PENDING_MESSAGE = /Des modifications Linear n.ont pas été envoyées/

/** The Linear connection: connect, who is connected, reconnect when expired, disconnect (asking when edits are unsent). */
function LinearSettings(): React.JSX.Element {
  return <LinearSettingsView connection={useLinear((s) => s.connection)} />
}

export function LinearSettingsView({ connection }: { connection: LinearConnection }): React.JSX.Element {
  const [connecting, setConnecting] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [confirming, setConfirming] = useState(false)

  useEffect(() => {
    window.canopy.linearConnection().then((c) => useLinear.setState({ connection: c }), () => undefined)
  }, [])

  const connect = async (): Promise<void> => {
    setConnecting(true)
    setError(null)
    try {
      useLinear.setState({ connection: await window.canopy.linearConnect() })
    } catch (e) {
      setError(errorText(e))
    } finally {
      setConnecting(false)
    }
  }
  const disconnect = async (force?: boolean): Promise<void> => {
    setError(null)
    try {
      await window.canopy.linearDisconnect(force)
      setConfirming(false)
      useLinear.setState({ connection: await window.canopy.linearConnection() })
    } catch (e) {
      const text = errorText(e)
      if (!force && PENDING_MESSAGE.test(text)) setConfirming(true)
      else { setConfirming(false); setError(text) }
    }
  }

  const { state, workspace, email, missingTools } = connection
  const connectLabel = connecting ? 'Connexion…' : state === 'expired' ? 'Reconnecter' : 'Connecter Linear'
  return (
    <div className="settings-card linear-settings" data-testid="linear-settings">
      {state === 'connected' && <span data-testid="linear-account">{[workspace, email].filter(Boolean).join(' · ')}</span>}
      {state === 'expired' && <span className="linear-hint">Connexion Linear expirée.</span>}
      {/* Tokens are stored: Canopy tries them again on every refresh, nothing to connect. */}
      {state === 'offline' && <span className="linear-hint" role="status">{connection.error ?? 'Linear injoignable.'} Nouvel essai au prochain rafraîchissement.</span>}
      {state !== 'disconnected' && !confirming && (
        <button type="button" className="secondary" onClick={() => void disconnect()}>Déconnecter</button>
      )}
      {(state === 'disconnected' || state === 'expired') && (
        <>
          <button type="button" className="secondary" disabled={connecting} onClick={() => void connect()}>{connectLabel}</button>
          {state === 'disconnected' && <span className="linear-hint">Canopy demande la lecture et l'écriture sur ton espace Linear.</span>}
        </>
      )}
      {confirming && (
        <div role="alert" className="risk">
          <p>Des modifications Linear n’ont pas été envoyées. Déconnecter quand même ?</p>
          <button type="button" className="secondary" onClick={() => setConfirming(false)}>Annuler</button>
          <button type="button" className="secondary" onClick={() => void disconnect(true)}>Déconnecter quand même</button>
        </div>
      )}
      {missingTools.length > 0 && (
        <span role="status" className="linear-warn">
          Linear a changé : outils manquants ({missingTools.join(', ')}). Certaines fonctions peuvent échouer.
        </span>
      )}
      {error && <p className="error" role="alert">{error}</p>}
    </div>
  )
}

/** The Linear page. */
export function LinearPage(): React.JSX.Element {
  return (
    <SettingsPage title="Linear" intro="Tes issues Linear assignées apparaissent dans Tickets, et Claude peut les lire et les modifier.">
      <LinearSettings />
    </SettingsPage>
  )
}
