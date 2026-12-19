import type { SlashCommand } from '@anthropic-ai/claude-agent-sdk'
import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import { SESSION_MODES } from '../../../shared/sessionOptions'
import { parseWorkflow, renderWorkflow, type Workflow, type WorkflowContext, type WorkflowMode } from '../../../shared/workflows'
import { applyPromptCompletion, findPromptTrigger, promptSuggestions } from './workflowModel'

export interface EditorProps {
  draft: Workflow
  dirty: boolean
  /** Why the last save failed. */
  error: string | null
  notice: string | null
  /** Main worktree roots the scope can name: the open folder's, and those already chosen. */
  repos: string[]
  /** The selected worktree's commands, for the completion. */
  commands: SlashCommand[]
  /** The selected worktree, null if none is. */
  preview: { worktree: string; context: WorkflowContext } | null
  warnings: string[]
  onChange: (w: Workflow) => void
  onSave: () => void
  onCancel: () => void
}

const MODES: { value: WorkflowMode; label: string }[] = [
  { value: 'session', label: 'Celui de la session' },
  ...SESSION_MODES.map((m) => {
    const label = m.label.replace(/^Mode : /, '')
    return { value: m.value, label: label.charAt(0).toUpperCase() + label.slice(1) }
  })
]

const folderName = (root: string): string => root.split('/').filter(Boolean).pop() ?? root

/** Why `w` cannot be saved, or null. */
function invalidity(w: Workflow): string | null {
  try {
    parseWorkflow(w)
    return null
  } catch (e) {
    return e instanceof Error ? e.message : String(e)
  }
}

/** The prompt, with the completion of the worktree's /commands and of the variables. */
function PromptField({ value, commands, onChange }: { value: string; commands: SlashCommand[]; onChange: (text: string) => void }): React.JSX.Element {
  const input = useRef<HTMLTextAreaElement>(null)
  const [caret, setCaret] = useState(0)
  const [highlight, setHighlight] = useState(0)
  const [dismissed, setDismissed] = useState(false)
  const [focused, setFocused] = useState(false)
  const trigger = useMemo(() => (dismissed || !focused ? null : findPromptTrigger(value, caret)), [dismissed, focused, value, caret])
  const suggestions = promptSuggestions(trigger, commands)
  const selected = Math.min(highlight, Math.max(suggestions.length - 1, 0))
  // Where the caret goes once a completion is rendered. Set right after the render, not in a later frame: a key typed
  // in between would otherwise land before the caret moved back.
  const placeCaret = useRef<number | null>(null)
  useLayoutEffect(() => {
    const at = placeCaret.current
    if (at === null || !input.current) return
    placeCaret.current = null
    input.current.setSelectionRange(at, at)
  }, [value])

  const setText = (text: string, at: number): void => {
    onChange(text)
    setCaret(at)
    setHighlight(0)
    setDismissed(false)
  }
  const accept = (value_: string): void => {
    if (!trigger) return
    const next = applyPromptCompletion(value, caret, trigger, value_)
    placeCaret.current = next.caret
    setText(next.text, next.caret)
  }
  const onKeyDown = (e: React.KeyboardEvent): void => {
    if (suggestions.length === 0) return
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault()
      setHighlight((selected + (e.key === 'ArrowDown' ? 1 : suggestions.length - 1)) % suggestions.length)
    } else if (e.key === 'Enter' || e.key === 'Tab') {
      e.preventDefault()
      accept(suggestions[selected].value)
    } else if (e.key === 'Escape') {
      // The list closes, not the settings.
      e.preventDefault()
      setDismissed(true)
    }
  }

  return (
    <div className="workflow-prompt">
      <textarea ref={input} rows={7} value={value} spellCheck={false} aria-label="Prompt du workflow"
        placeholder="Ce qu’envoie le workflow. Tape / pour une commande, { pour une variable."
        onChange={(e) => setText(e.target.value, e.target.selectionStart)}
        onSelect={(e) => setCaret(e.currentTarget.selectionStart)}
        onFocus={() => setFocused(true)} onBlur={() => setFocused(false)}
        onKeyDown={onKeyDown} />
      {suggestions.length > 0 && (
        <div className="suggestions" role="listbox" aria-label={trigger?.kind === 'variable' ? 'Variables' : 'Commandes'}>
          {suggestions.map((s, i) => (
            <button key={s.value} type="button" role="option" aria-selected={i === selected}
              onMouseDown={(e) => e.preventDefault()} onClick={() => accept(s.value)}>
              <span className="mono">{s.value}</span>
              {s.detail && <span className="muted">{s.detail}</span>}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}

/** One workflow's fields, the prompt as the selected worktree would get it, and warnings that do not block saving. */
export function WorkflowEditor(p: EditorProps): React.JSX.Element {
  const { draft, onChange } = p
  const invalid = invalidity(draft)
  const rendered = p.preview ? renderWorkflow(draft.prompt, p.preview.context) : null
  const roots = draft.scope.kind === 'repos' ? draft.scope.roots : []
  const toggleRoot = (root: string, on: boolean): void => {
    const next = on ? [...roots, root] : roots.filter((r) => r !== root)
    onChange({ ...draft, scope: { kind: 'repos', roots: next } })
  }

  return (
    <div className="workflow-editor" data-testid="workflow-editor">
      <div className="settings-card">
        <div className="settings-row">
          <span className="settings-label">Nom</span>
          <input aria-label="Nom du workflow" value={draft.name} spellCheck={false} placeholder="Finaliser le ticket"
            onChange={(e) => onChange({ ...draft, name: e.target.value })} />
        </div>
        <div className="settings-row">
          <span className="settings-label">Prompt<small>Variables : {'{branch}'}, {'{base}'}, {'{ticket}'}, {'{pr}'}, remplacées au lancement</small></span>
          <PromptField value={draft.prompt} commands={p.commands} onChange={(prompt) => onChange({ ...draft, prompt })} />
        </div>
        <div className="settings-row">
          <span className="settings-label">Cible</span>
          <select aria-label="Cible du workflow" value={draft.target} onChange={(e) => onChange({ ...draft, target: e.target.value as Workflow['target'] })}>
            <option value="current">Session active du worktree</option>
            <option value="new">Nouvelle session dans le worktree</option>
          </select>
        </div>
        <div className="settings-row">
          <span className="settings-label">Mode<small>Le mode de permission de la session qui reçoit le prompt</small></span>
          <select aria-label="Mode du workflow" value={draft.mode} onChange={(e) => onChange({ ...draft, mode: e.target.value as WorkflowMode })}>
            {MODES.map((m) => <option key={m.value} value={m.value}>{m.label}</option>)}
          </select>
        </div>
        <div className="settings-row">
          <span className="settings-label">Portée<small>Les dépôts où le workflow est proposé</small></span>
          <div className="workflow-scope" role="radiogroup" aria-label="Portée du workflow">
            <label><input type="radio" name="workflow-scope" checked={draft.scope.kind === 'all'}
              onChange={() => onChange({ ...draft, scope: { kind: 'all' } })} /> Tous les dépôts</label>
            <label><input type="radio" name="workflow-scope" checked={draft.scope.kind === 'repos'}
              onChange={() => onChange({ ...draft, scope: { kind: 'repos', roots: p.repos.slice(0, 1) } })} /> Ces dépôts seulement</label>
            {draft.scope.kind === 'repos' && (p.repos.length === 0
              ? <span className="settings-banner">Aucun dépôt ouvert à choisir.</span>
              : p.repos.map((root) => (
                <label key={root} className="workflow-repo" title={root}>
                  <input type="checkbox" checked={roots.includes(root)} onChange={(e) => toggleRoot(root, e.target.checked)} /> {folderName(root)}
                </label>
              )))}
          </div>
        </div>
      </div>
      {p.warnings.map((w) => <p key={w} className="workflow-warning" role="status">{w}</p>)}
      <div className="settings-card workflow-preview">
        <div className="settings-card-head">{p.preview ? `Aperçu sur ${p.preview.worktree}` : 'Aperçu'}</div>
        {!p.preview && <p className="settings-empty">Sélectionne un worktree pour voir l’aperçu.</p>}
        {rendered && !rendered.ok && <p className="settings-banner" data-testid="workflow-preview-error">{rendered.error}</p>}
        {rendered?.ok && <pre className="mono" data-testid="workflow-preview">{rendered.text}</pre>}
      </div>
      {p.dirty && invalid && <p className="error" role="alert">{invalid}</p>}
      {p.error && <p className="error" role="alert">{p.error}</p>}
      <div className="settings-actions">
        {p.notice && <span role="status" className="settings-notice">{p.notice}</span>}
        <button type="button" className="secondary" disabled={!p.dirty} onClick={p.onCancel}>Annuler</button>
        <button type="button" className="primary" disabled={!p.dirty || invalid !== null} onClick={p.onSave}>Enregistrer</button>
      </div>
    </div>
  )
}
