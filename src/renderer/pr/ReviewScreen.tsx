import { useEffect, useState } from 'react'
import type { ReviewDone, ReviewQueueItem } from '../../shared/reviewQueue'
import { RemoveWorktreeDialog } from '../shell/RemoveWorktreeDialog'
import { useApp, worktreeLabel } from '../store'
import { ago } from './mergeModel'
import { checksText, doneText, filterQueue, isTesting, outsiderWarning, reasonText, rowActions, screenState, testKey, testStatus, type TestState } from './reviewModel'
import { cancelTest, cleanReview, openReviewItem, refreshReview, reviewCount, testReviewItem, useReview, worktreeFor } from './reviewStore'
import './review.css'

const NO_WORKTREE = 'Pas encore de worktree sur cette branche'
const OPEN_FAILED = 'Impossible d’ouvrir ce worktree : actualise la liste.'

/** Only the PR URLs GitHub gave and the local app of a test go out, through the checked external opener. */
const openLink = (url: string): void => { void window.canopy.openExternal(url).catch(() => undefined) }

/** Re-renders every minute: « il y a 3 minutes » must move. */
function useNow(): number {
  const [now, setNow] = useState(Date.now())
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 60_000)
    return () => clearInterval(t)
  }, [])
  return now
}

/** The « À relire » entry above the worktree list, with the number of PRs waiting; none shown at zero. */
export function ReviewEntry({ rail }: { rail: boolean }): React.JSX.Element {
  const count = useReview(reviewCount)
  const active = useApp((s) => s.view === 'review')
  const setView = useApp((s) => s.setView)
  const label = count > 0 ? `À relire, ${count} PR` : 'À relire'
  return (
    <button className="review-entry" data-testid="review-entry" aria-current={active ? 'page' : undefined}
      aria-label={label} title={rail ? label : undefined} onClick={() => setView('review')}>
      <svg aria-hidden="true" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <circle cx="6" cy="6" r="2.5" /><circle cx="6" cy="18" r="2.5" /><circle cx="18" cy="18" r="2.5" />
        <path d="M6 8.5v7M18 15.5V10a3 3 0 0 0-3-3h-4M13 4.5 10.5 7l2.5 2.5" />
      </svg>
      {!rail && <span className="review-entry-label">À relire</span>}
      {count > 0 && <span className="review-count" data-testid="review-count">{count}</span>}
    </button>
  )
}

/** Where « Tester » is for the PR, with what each end offers. */
function TestLine({ item, test }: { item: ReviewQueueItem; test: TestState }): React.JSX.Element {
  const openSettings = useApp((s) => s.openSettings)
  if (test.stage === 'warn') {
    return (
      <div className="review-warning" role="alert" data-testid="review-warning">
        <span>{outsiderWarning(item)}</span>
        <span className="review-warning-actions">
          <button className="pr-btn pr-primary" onClick={() => void testReviewItem(item, { confirmed: true })}>Tester quand même</button>
          <button className="pr-btn" onClick={() => cancelTest(item)}>Annuler</button>
        </span>
      </div>
    )
  }
  const failed = test.stage === 'failed' || test.stage === 'refused'
  return (
    <div className="review-test" data-testid="review-test" data-stage={test.stage} role={failed ? 'alert' : 'status'}>
      <span className="review-test-status">{testStatus(test)}</span>
      {test.stage === 'failed' && <span className="review-test-detail">{test.message}</span>}
      {test.stage === 'ready' && test.note && <span className="review-test-detail">{test.note}</span>}
      {test.stage === 'ready' && test.url && <button className="pr-small" onClick={() => openLink(test.url!)}>Ouvrir l’app</button>}
      {test.stage === 'unconfigured' && <button className="pr-small" onClick={() => openSettings('launch')}>Configurer Tester la PR</button>}
    </div>
  )
}

function Row({ item, now }: { item: ReviewQueueItem; now: number }): React.JSX.Element {
  // Read for each render: the list of the shown repo lives in `useApp`, the others' in the review store.
  useApp((s) => s.worktrees)
  useReview((s) => s.worktrees)
  const wt = worktreeFor(item)
  const actions = rowActions(item, wt)
  const test = useReview((s) => s.tests[testKey(item)])
  const testing = isTesting(test)
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  const run = (fn: (i: ReviewQueueItem) => Promise<boolean>): void => {
    setBusy(true)
    setFailed(false)
    // Opened, the screen is gone: only a failure has someone to tell.
    void fn(item).then((ok) => { if (!ok) setFailed(true) }, () => setFailed(true)).finally(() => setBusy(false))
  }
  return (
    <li className="review-row" data-testid="review-row" data-number={item.number}>
      <div className="review-main">
        <div className="review-title-line">
          <span className="review-repo mono">{item.owner}/{item.name}</span>
          <span className="review-number mono">#{item.number}</span>
          {item.draft && <span className="review-tag" data-testid="review-draft">Brouillon</span>}
        </div>
        <div className="review-title" title={item.title}>{item.title}</div>
        <div className="review-meta">
          <span>{item.author.login}</span>
          <span className="review-reason">{reasonText(item.reasons)}</span>
          <span className="review-checks" data-outcome={item.checks ?? 'none'}>{checksText(item.checks)}</span>
          <span title={item.updatedAt}>{ago(item.updatedAt, now)}</span>
          {wt && <span className="review-worktree mono" data-testid="review-worktree" title={wt.path}>{worktreeLabel(wt)}</span>}
        </div>
        {!actions.local && <div className="review-hint">{actions.hint}</div>}
        {failed && <div className="review-failed" role="alert">{OPEN_FAILED}</div>}
        {test && <TestLine item={item} test={test} />}
      </div>
      <div className="review-actions">
        {actions.local && (
          <>
            <button className="pr-btn pr-primary" disabled={testing || test?.stage === 'warn'} onClick={() => void testReviewItem(item)}>Tester</button>
            <button className="pr-btn" disabled={!actions.worktree || busy} title={actions.worktree ? undefined : NO_WORKTREE}
              onClick={() => run(openReviewItem)}>Ouvrir</button>
          </>
        )}
        <button className="pr-btn" onClick={() => openLink(item.url)}>Voir sur GitHub</button>
      </div>
    </li>
  )
}

const CLEAN = 'Supprimer le worktree et arrêter ses services'

/** A review worktree whose review is over, with its cleanup; the dialog shows what would be lost first. */
function DoneRow({ done }: { done: ReviewDone }): React.JSX.Element {
  const [confirming, setConfirming] = useState(false)
  const worktree = { path: done.path, branch: done.branch, head: '', isMain: false }
  return (
    <li className="review-row" data-testid="review-done" data-number={done.number}>
      <div className="review-main">
        <div className="review-title-line">
          <span className="review-repo mono">{done.owner}/{done.name}</span>
          <span className="review-number mono">#{done.number}</span>
          <span className="review-tag" data-testid="review-done-reason">{doneText(done.reason)}</span>
        </div>
        <div className="review-title" title={done.title}>{done.title}</div>
        <div className="review-meta">
          <span className="review-worktree mono" title={done.path}>{worktreeLabel(worktree)}</span>
        </div>
      </div>
      <div className="review-actions">
        <button className="pr-btn" onClick={() => setConfirming(true)}>{CLEAN}</button>
      </div>
      {confirming && (
        <RemoveWorktreeDialog repo={done.root} worktree={worktree} title={CLEAN} losesBranch={done.fork}
          remove={(force) => cleanReview(done, force)} onRemoved={() => setConfirming(false)} onClose={() => setConfirming(false)} />
      )}
    </li>
  )
}

/** The PRs waiting for my review or assigned to me, in every repo, with their filters. */
export function ReviewScreen(): React.JSX.Element {
  const queue = useReview((s) => s.queue)
  const scope = useReview((s) => s.scope)
  const hideDrafts = useReview((s) => s.hideDrafts)
  const refreshing = useReview((s) => s.refreshing)
  const ipcError = useReview((s) => s.error)
  const repo = useApp((s) => s.repo)
  const now = useNow()
  const items = queue ? filterQueue(queue.items, { scope, hideDrafts }, repo) : []
  const error = queue?.error ?? ipcError
  const state = screenState(queue, ipcError, items.length)
  const done = queue?.done ?? []
  return (
    <div className="review-screen" data-testid="review-screen">
      <div className="review-head">
        <h2>À relire</h2>
        {queue?.fetchedAt && <span className="review-fetched">mise à jour {ago(queue.fetchedAt, now)}</span>}
        <span className="review-filters">
          <span className="review-scope" role="group" aria-label="Dépôts">
            <button aria-pressed={scope === 'all'} onClick={() => useReview.setState({ scope: 'all' })}>Tous les dépôts</button>
            <button aria-pressed={scope === 'repo'} onClick={() => useReview.setState({ scope: 'repo' })}>Dépôt courant</button>
          </span>
          <label className="review-drafts">
            <input type="checkbox" checked={hideDrafts} onChange={(e) => useReview.setState({ hideDrafts: e.target.checked })} />
            Masquer les brouillons
          </label>
          <button className="pr-small" disabled={refreshing} onClick={() => void refreshReview()}>{refreshing ? 'Actualisation…' : 'Actualiser'}</button>
        </span>
      </div>
      {error && (
        <p className={state === 'unavailable' ? 'review-unavailable' : 'review-error'} role="alert">
          {state === 'unavailable' ? error : state === 'unknown' ? `Liste indisponible : ${error}` : `Liste non rafraîchie : ${error}`}
        </p>
      )}
      {state === 'loading' && <p className="review-empty">Chargement…</p>}
      {state === 'empty' && <p className="review-empty" data-testid="review-empty">Aucune PR ne t'attend.</p>}
      {state === 'filtered' && <p className="review-empty">Aucune PR pour ces filtres.</p>}
      {state === 'list' && <ul className="review-list">{items.map((i) => <Row key={`${i.owner}/${i.name}#${i.number}`} item={i} now={now} />)}</ul>}
      {done.length > 0 && (
        <section className="review-done" aria-label="Relectures terminées">
          <h3>Relectures terminées</h3>
          <ul className="review-list">{done.map((d) => <DoneRow key={d.path} done={d} />)}</ul>
        </section>
      )}
    </div>
  )
}
