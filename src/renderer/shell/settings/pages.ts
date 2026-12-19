export type SettingsPageId = 'account' | 'linear' | 'trusted' | 'workflows' | 'tickets' | 'launch'

export interface SettingsGroup {
  label: string
  /** The repo's folder name, shown as typed beside the label. */
  name?: string
  /** The repo's full path, shown on hover: the label only names its folder. */
  title?: string
  pages: { id: SettingsPageId; label: string }[]
}

const REPO_PAGES: SettingsPageId[] = ['tickets', 'launch']

/** The sidebar: the app's pages, then those of the open repo, if any. */
export function settingsGroups(repo: string | null): SettingsGroup[] {
  const app: SettingsGroup = { label: 'Application', pages: [{ id: 'account', label: 'Compte Claude' }, { id: 'linear', label: 'Linear' }, { id: 'trusted', label: 'Dépôts approuvés' }, { id: 'workflows', label: 'Workflows' }] }
  if (repo === null) return [app]
  const name = repo.split('/').filter(Boolean).pop() ?? repo
  return [app, { label: 'Dépôt', name, title: repo, pages: [{ id: 'tickets', label: 'Tickets' }, { id: 'launch', label: 'Tester la PR' }] }]
}

/** The page to show: a repo page has nothing to show once no repo is open. */
export function resolvePage(page: SettingsPageId, repo: string | null): SettingsPageId {
  return repo === null && REPO_PAGES.includes(page) ? 'account' : page
}

/** Where the user asked to go from the page shown. */
export type Leave = { kind: 'page'; page: SettingsPageId } | { kind: 'close' }

/** Whether to go without asking: nothing unsaved, or nowhere new to go. */
export function leaveNow(dirty: boolean, leave: Leave, current: SettingsPageId): boolean {
  return !dirty || (leave.kind === 'page' && leave.page === current)
}
