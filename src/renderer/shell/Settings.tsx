import { useRef, useState } from 'react'
import { useApp } from '../store'
import { LaunchSettings } from './LaunchSettings'
import { useModal } from './useModal'
import { TemplatesDialog } from '../tickets/TemplatesDialog'
import { AccountPage } from './settings/AccountPage'
import { LinearPage } from './settings/LinearPage'
import { resolvePage, settingsGroups, type SettingsPageId } from './settings/pages'
import { SettingsPage } from './settings/SettingsPage'
import { TicketsPage } from './settings/TicketsPage'
import { TrustedReposPage } from './settings/TrustedReposPage'

/** Settings: a sidebar of the app's pages and the open repo's, one page shown at a time, each saved on its own. */
export function Settings({ onClose }: { onClose: () => void }): React.JSX.Element {
  const repo = useApp((st) => st.repo)
  const [chosen, setChosen] = useState<SettingsPageId>('account')
  const page = resolvePage(chosen, repo)
  // Whether the page shown has edits not saved yet.
  const [, setDirty] = useState(false)
  const [templates, setTemplates] = useState(false)

  const dialog = useRef<HTMLDivElement>(null)
  useModal(dialog, () => { onClose() })

  const open = (next: SettingsPageId): void => {
    if (next === page) return
    setDirty(false)
    setChosen(next)
  }

  return (
    <div className="overlay" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose() }}>
      <div ref={dialog} className="dialog settings" role="dialog" aria-modal="true" aria-label="Réglages">
        <header className="settings-head">
          <h2>Réglages</h2>
          <button type="button" className="icon" aria-label="Fermer" onClick={onClose}>✕</button>
        </header>
        <div className="settings-body">
          <nav className="settings-nav" aria-label="Sections des réglages">
            {settingsGroups(repo).map((group) => (
              <div key={group.label} className="settings-group">
                <span className="settings-group-label" title={group.title}>{group.label}{group.name && <span className="settings-repo">{group.name}</span>}</span>
                {group.pages.map((p) => (
                  <button key={p.id} type="button" aria-current={p.id === page ? 'page' : undefined} onClick={() => open(p.id)}>{p.label}</button>
                ))}
              </div>
            ))}
          </nav>
          <div className="settings-main">
            {page === 'account' && <AccountPage onDirtyChange={setDirty} />}
            {page === 'linear' && <LinearPage />}
            {page === 'trusted' && <TrustedReposPage />}
            {page === 'tickets' && repo && <TicketsPage key={repo} repo={repo} onDirtyChange={setDirty} onTemplates={() => setTemplates(true)} />}
            {page === 'launch' && repo && (
              <SettingsPage title="Tester la PR" intro="Ce que lance le bouton « Tester la PR » dans chaque worktree du dépôt : l’installation, puis les services, chacun sur son port.">
                <LaunchSettings key={repo} repo={repo} onDirtyChange={setDirty} />
              </SettingsPage>
            )}
          </div>
        </div>
      </div>
      {/* Outside the dialog; opened last, it is the modal Escape closes. */}
      {templates && repo && <TemplatesDialog repo={repo} onClose={() => setTemplates(false)} />}
    </div>
  )
}
