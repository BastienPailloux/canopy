import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { WorkflowEditor, type EditorProps } from '../../src/renderer/shell/settings/WorkflowEditor'
import type { Workflow } from '../../src/shared/workflows'

const noop = (): void => undefined
const WF: Workflow = { id: 'w1', name: 'Finaliser', prompt: 'Lance /prdesc sur {branch}', target: 'current', mode: 'session', scope: { kind: 'all' } }
const html = (over: Partial<EditorProps> = {}): string => renderToStaticMarkup(
  <WorkflowEditor draft={WF} dirty={false} error={null} notice={null} repos={['/r/canopy']} commands={[]}
    preview={{ worktree: 'feat/x', context: { branch: 'feat/x', base: 'develop', ticket: null, pr: null } }} warnings={[]}
    onChange={noop} onSave={noop} onCancel={noop} {...over} />)

describe('WorkflowEditor', () => {
  it('shows the prompt rendered on the selected worktree', () => {
    const out = html()
    expect(out).toContain('Aperçu sur feat/x')
    expect(out).toContain('Lance /prdesc sur feat/x')
  })

  it('a value the worktree lacks shows why, instead of a preview', () => {
    const out = html({ draft: { ...WF, prompt: 'PR {pr}' } })
    expect(out).toContain('Aucune PR ouverte pour cette branche')
  })

  it('without a selected worktree, says so', () => {
    expect(html({ preview: null })).toContain('Sélectionne un worktree pour voir l’aperçu.')
  })

  it('warns of an unknown command without disabling the save', () => {
    const out = html({ dirty: true, warnings: ['/prdesc introuvable dans ce worktree'] })
    expect(out).toContain('/prdesc introuvable dans ce worktree')
    expect(out).toMatch(/<button type="button" class="primary">Enregistrer<\/button>/)
  })

  it('an invalid workflow cannot be saved, and says why once edited', () => {
    const out = html({ dirty: true, draft: { ...WF, prompt: 'Sur {branche}' } })
    expect(out).toContain('Variable inconnue : {branche}')
    expect(out).toMatch(/<button type="button" class="primary" disabled="">Enregistrer<\/button>/)
  })

  it('offers target, mode and scope in French', () => {
    const out = html({ draft: { ...WF, scope: { kind: 'repos', roots: ['/r/canopy'] } } })
    expect(out).toContain('Session active du worktree')
    expect(out).toContain('Nouvelle session dans le worktree')
    expect(out).toContain('Celui de la session')
    expect(out).toContain('Tous les dépôts')
    expect(out).toContain('canopy')
  })
})
