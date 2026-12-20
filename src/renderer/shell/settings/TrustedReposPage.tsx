import { useEffect, useState } from 'react'
import { errorText } from './errorText'
import { SettingsPage } from './SettingsPage'

/** The repos whose `.canopy/config.json` was approved, each one revocable at once. */
export function TrustedReposPage(): React.JSX.Element {
  const [trusted, setTrusted] = useState<string[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)

  useEffect(() => {
    window.canopy.trustedRepos().then(setTrusted, (e: unknown) => setError(errorText(e)))
  }, [])

  const revoke = async (root: string): Promise<void> => {
    setError(null)
    setNotice(null)
    try {
      await window.canopy.revokeRepo(root)
      setTrusted(await window.canopy.trustedRepos())
      setNotice('Confiance retirée : la prochaine session ou commande du terminal redemandera.')
    } catch (e) {
      setError(errorText(e))
    }
  }

  return (
    <SettingsPage title="Dépôts approuvés" intro="Dépôts dont tu as approuvé la configuration pour les sessions Claude, ou seulement les commandes de .canopy/config.json pour le terminal. Révoquer retire les deux et fait redemander.">
      <div className="settings-card">
        {trusted !== null && trusted.length === 0 && <p className="settings-empty">Aucun dépôt approuvé.</p>}
        {trusted?.map((root) => (
          <div key={root} className="trusted-repo">
            <span className="mono path" title={root}>{root}</span>
            <button type="button" className="secondary" aria-label={`Révoquer ${root}`} onClick={() => void revoke(root)}>Révoquer</button>
          </div>
        ))}
      </div>
      {error && <p className="error" role="alert">{error}</p>}
      {notice && <span role="status" className="settings-notice">{notice}</span>}
    </SettingsPage>
  )
}
