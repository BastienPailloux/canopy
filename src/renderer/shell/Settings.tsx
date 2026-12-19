import { useRef, useState } from 'react'
import { useApp } from '../store'
import { LaunchSettings } from './LaunchSettings'
import { useModal } from './useModal'
import { TemplatesDialog } from '../tickets/TemplatesDialog'
import { AccountPage } from './settings/AccountPage'
import { LinearPage } from './settings/LinearPage'
import { leaveNow, resolvePage, settingsGroups, type Leave, type SettingsPageId } from './settings/pages'
import { SettingsPage } from './settings/SettingsPage'
import { TicketsPage } from './settings/TicketsPage'
import { TrustedReposPage } from './settings/TrustedReposPage'
import { WorkflowsPage } from './settings/WorkflowsPage'

/** Settings: a sidebar of the app's pages and the open repo's, one page shown at a time, each saved on its own. */
export function Settings({ initial = 'account', onClose }: { initial?: SettingsPageId; onClose: () => void }): React.JSX.Element {
  const repo = useApp((st) => st.repo)
  const [chosen, setChosen] = useState<SettingsPageId>(initial)
  const page = resolvePage(chosen, repo)
  // Whether the page shown has edits not saved yet.
  const [dirty, setDirty] = useState(false)
  // Where the user asked to go while edits were unsaved: they confirm first.
  const [pending, setPending] = useState<Leave | null>(null)
  const [templates, setTemplates] = useState(false)

  const go = (leave: Leave): void => {
    setPending(null)
    if (leave.kind === 'close') { onClose(); return }
    if (leave.page === page) return
    setDirty(false)
    setChosen(leave.page)
  }
  // While asking, a new request (a click outside) would silently change what « Abandonner » does: only the question answers.
  const request = (leave: Leave): void => {
    if (pending) return
    if (leaveNow(dirty, leave, page)) go(leave); else setPending(leave)
  }

  const dialog = useRef<HTMLDivElement>(null)
  // Escape while asking means « Rester ».
  useModal(dialog, () => { if (pending) setPending(null); else request({ kind: 'close' }) })

  return (
    <div className="overlay" onMouseDown={(e) => { if (e.target === e.currentTarget) request({ kind: 'close' }) }}>
      <div ref={dialog} className="dialog settings" role="dialog" aria-modal="true" aria-label="Réglages">
        <header className="settings-head" inert={pending !== null}>
          <h2>Réglages</h2>
          <button type="button" className="icon" aria-label="Fermer" onClick={() => request({ kind: 'close' })}>✕</button>
        </header>
        <div className="settings-body" inert={pending !== null}>
          <nav className="settings-nav" aria-label="Sections des réglages">
            {settingsGroups(repo).map((group) => (
              <div key={group.label} className="settings-group">
                <span className="settings-group-label" title={group.title}>{group.label}{group.name && <span className="settings-repo">{group.name}</span>}</span>
                {group.pages.map((p) => (
                  <button key={p.id} type="button" aria-current={p.id === page ? 'page' : undefined} onClick={() => request({ kind: 'page', page: p.id })}>{p.label}</button>
                ))}
              </div>
            ))}
          </nav>
          <div className="settings-main">
            {page === 'account' && <AccountPage onDirtyChange={setDirty} />}
            {page === 'linear' && <LinearPage />}
            {page === 'trusted' && <TrustedReposPage />}
            {page === 'workflows' && <WorkflowsPage onDirtyChange={setDirty} />}
            {page === 'tickets' && repo && <TicketsPage key={repo} repo={repo} onDirtyChange={setDirty} onTemplates={() => setTemplates(true)} />}
            {page === 'launch' && repo && (
              <SettingsPage title="Tester la PR" intro="Ce que lance le bouton « Tester la PR » dans chaque worktree du dépôt : l’installation, puis les services, chacun sur son port.">
                <LaunchSettings key={repo} repo={repo} onDirtyChange={setDirty} />
              </SettingsPage>
            )}
          </div>
        </div>
        {pending && (
          <div className="settings-confirm">
            <div role="alertdialog" aria-label="Abandonner les modifications ?">
              <p>Abandonner les modifications ?</p>
              <span>Ce que tu as saisi sur cette page n’est pas enregistré.</span>
              <div className="settings-actions">
                <button type="button" className="secondary" autoFocus onClick={() => setPending(null)}>Rester</button>
                <button type="button" className="danger" onClick={() => go(pending)}>Abandonner</button>
              </div>
            </div>
          </div>
        )}
      </div>
      {/* Outside the dialog; opened last, it is the modal Escape closes. */}
      {templates && repo && <TemplatesDialog repo={repo} onClose={() => setTemplates(false)} />}
    </div>
  )
}
