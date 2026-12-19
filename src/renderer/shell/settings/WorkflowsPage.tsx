import { useEffect, useMemo, useState } from 'react'
import { useShallow } from 'zustand/react/shallow'
import type { Workflow, WorkflowContext } from '../../../shared/workflows'
import { answerFor, ensureBranchBase, useBranchBases } from '../../code/branchBaseStore'
import { useSessions } from '../../sessions/sessionStore'
import { useApp, worktreeLabel } from '../../store'
import { errorText } from './errorText'
import { SettingsPage } from './SettingsPage'
import { WorkflowEditor } from './WorkflowEditor'
import { loadWorkflowContext } from './workflowContext'
import { blankWorkflow, commandWarnings, duplicateOf, knownCommands, moveWorkflow, sameWorkflow } from './workflowModel'

/** What the editor holds: a saved workflow being edited, or a new one (`saved` null). */
interface Editing { saved: Workflow | null; draft: Workflow }

const newId = (): string => crypto.randomUUID()

/** The selected worktree's launch context, read again when it changes. */
function usePreview(): { worktree: string; context: WorkflowContext } | null {
  const repo = useApp((s) => s.repo)
  const path = useApp((s) => s.worktree)
  const worktrees = useApp((s) => s.worktrees)
  const worktree = worktrees.find((w) => w.path === path) ?? null
  const [context, setContext] = useState<{ path: string; value: WorkflowContext } | null>(null)
  const branch = worktree?.branch ?? null
  // Through the shared cache: main reports a lost base only once, and the side panel shows it.
  useEffect(() => { if (path && branch) ensureBranchBase(path, branch) }, [path, branch])
  const stacked = useBranchBases((s) => (path && branch ? answerFor(s.answers, path, branch).base : null))
  useEffect(() => {
    if (!repo || !path) return
    let live = true
    void loadWorkflowContext(repo, { path, branch }, stacked).then((value) => { if (live) setContext({ path, value }) })
    return () => { live = false }
  }, [repo, path, branch, stacked])
  if (!worktree || context?.path !== worktree.path) return null
  return { worktree: worktreeLabel(worktree), context: context.value }
}

/** The workflows, in their launch order, and the editor of the one selected. */
export function WorkflowsPage({ onDirtyChange }: { onDirtyChange: (dirty: boolean) => void }): React.JSX.Element {
  const [list, setList] = useState<Workflow[] | null>(null)
  const [editing, setEditing] = useState<Editing | null>(null)
  const [confirm, setConfirm] = useState<Workflow | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)

  useEffect(() => {
    let live = true
    window.canopy.workflows().then((l) => {
      if (!live) return
      setList(l)
      if (l[0]) setEditing({ saved: l[0], draft: l[0] })
    }, (e: unknown) => { if (live) setError(errorText(e)) })
    return () => { live = false }
  }, [])

  const dirty = editing !== null && !sameWorkflow(editing.draft, editing.saved ?? blankWorkflow(editing.draft.id))
  useEffect(() => { onDirtyChange(dirty) }, [dirty, onDirtyChange])

  const workspace = useApp((s) => s.workspace)
  const cwd = useApp((s) => s.worktree)
  // Shallow: a streaming session replaces `tabs` at every chunk, its commands stay the same objects.
  const commands = useSessions(useShallow((s) => (cwd ? knownCommands(Object.values(s.tabs), cwd) : null)))
  const preview = usePreview()
  const repos = useMemo(() => {
    const open = [...new Set(workspace?.entries.map((e) => e.repo) ?? [])]
    const chosen = editing?.draft.scope.kind === 'repos' ? editing.draft.scope.roots : []
    return [...open, ...chosen.filter((r) => !open.includes(r))]
  }, [workspace, editing])

  // Whatever is done, a message from before no longer applies.
  const run = async (action: () => Promise<void>): Promise<void> => {
    setError(null)
    setNotice(null)
    try { await action() } catch (e) { setError(errorText(e)) }
  }
  const open = (w: Workflow | null): void => {
    setError(null)
    setNotice(null)
    setEditing(w ? { saved: w, draft: w } : { saved: null, draft: blankWorkflow(newId()) })
  }
  const save = (): Promise<void> => run(async () => {
    if (!editing) return
    const next = await window.canopy.saveWorkflow(editing.draft)
    setList(next)
    const saved = next.find((w) => w.id === editing.draft.id) ?? null
    if (saved) setEditing({ saved, draft: saved })
    setNotice('Workflow enregistré.')
  })
  const duplicate = (w: Workflow): Promise<void> => run(async () => {
    const copy = duplicateOf(w, newId(), (list ?? []).map((x) => x.name))
    setList(await window.canopy.saveWorkflow(copy))
    setEditing({ saved: copy, draft: copy })
    setNotice('Workflow dupliqué.')
  })
  const move = (id: string, delta: -1 | 1): Promise<void> => run(async () => {
    const order = moveWorkflow((list ?? []).map((w) => w.id), id, delta)
    if (order) setList(await window.canopy.reorderWorkflows(order))
  })
  const remove = (w: Workflow): Promise<void> => run(async () => {
    setConfirm(null)
    const next = await window.canopy.deleteWorkflow(w.id)
    setList(next)
    if (editing?.draft.id === w.id) setEditing(next[0] ? { saved: next[0], draft: next[0] } : null)
    setNotice(`« ${w.name} » supprimé.`)
  })

  const current = editing?.draft.id
  const locked = dirty ? 'Enregistre ou annule d’abord les modifications en cours.' : undefined

  return (
    <SettingsPage title="Workflows" intro="Des prompts nommés, lancés en un clic depuis une session. Les variables sont remplacées par les valeurs du worktree au lancement.">
      <div className="settings-card workflow-list" data-testid="workflow-list">
        <div className="settings-card-head">
          <span>Workflows</span>
          <button type="button" className="secondary" disabled={dirty} title={locked} onClick={() => open(null)}>Nouveau workflow</button>
        </div>
        {list !== null && list.length === 0 && <p className="settings-empty">Aucun workflow.</p>}
        {list?.map((w, i) => (
          <div key={w.id} className="workflow-item" aria-current={w.id === current ? 'true' : undefined}>
            <button type="button" className="workflow-name" disabled={dirty && w.id !== current} title={w.id === current ? undefined : locked}
              onClick={() => { if (w.id !== current) open(w) }}>{w.name}</button>
            <button type="button" className="icon" aria-label={`Monter ${w.name}`} disabled={i === 0} onClick={() => void move(w.id, -1)}>↑</button>
            <button type="button" className="icon" aria-label={`Descendre ${w.name}`} disabled={i === list.length - 1} onClick={() => void move(w.id, 1)}>↓</button>
            <button type="button" className="secondary" aria-label={`Dupliquer ${w.name}`} disabled={dirty} title={locked} onClick={() => void duplicate(w)}>Dupliquer</button>
            <button type="button" className="secondary" aria-label={`Supprimer ${w.name}`} onClick={() => setConfirm(w)}>Supprimer</button>
          </div>
        ))}
      </div>
      {editing && (
        <WorkflowEditor key={editing.draft.id} draft={editing.draft} dirty={dirty} error={error} notice={notice} repos={repos}
          commands={commands ?? []} preview={preview}
          warnings={preview ? commandWarnings(editing.draft.prompt, commands?.map((c) => c.name) ?? null) : []}
          onChange={(draft) => { setEditing({ ...editing, draft }); setNotice(null) }}
          onSave={() => void save()}
          onCancel={() => { setNotice(null); setError(null); if (editing.saved) setEditing({ saved: editing.saved, draft: editing.saved }); else setEditing(list?.[0] ? { saved: list[0], draft: list[0] } : null) }} />
      )}
      {!editing && error && <p className="error" role="alert">{error}</p>}
      {!editing && notice && <span role="status" className="settings-notice">{notice}</span>}
      {confirm && (
        <div className="settings-confirm">
          <div role="alertdialog" aria-label={`Supprimer « ${confirm.name} » ?`}
            onKeyDown={(e) => { if (e.key === 'Escape') { e.preventDefault(); setConfirm(null) } }}>
            <p>Supprimer « {confirm.name} » ?</p>
            <span>Le workflow disparaît de la liste et ne peut plus être lancé.{dirty && confirm.id === current && ' Les modifications en cours sont perdues.'}</span>
            <div className="settings-actions">
              <button type="button" className="secondary" autoFocus onClick={() => setConfirm(null)}>Annuler</button>
              <button type="button" className="danger" onClick={() => void remove(confirm)}>Supprimer</button>
            </div>
          </div>
        </div>
      )}
    </SettingsPage>
  )
}
