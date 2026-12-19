# Nettoyage des worktrees de relecture — plan d'implémentation

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** proposer « Supprimer le worktree et arrêter ses services » pour un worktree ouvert en relecture dont la PR est mergée, fermée ou sortie de la file.

**Architecture:** une marque persistée par worktree créé par `pr:openWorktree` ; `reviewQueue` calcule `done` à chaque lecture ; l'écran « À relire » liste `done` et réutilise `RemoveWorktreeDialog` ; un IPC dédié supprime, tue, oublie les ports et la branche de fork.

**Tech Stack:** TypeScript, Electron, React 19 + Zustand, Vitest, Playwright, `gh`.

**Spec:** `docs/superpowers/specs/2026-12-19-review-worktree-cleanup-design.md`

## Global Constraints

- Textes visibles en français avec « » ; code et commentaires en anglais ; pas de point-virgule, quotes simples.
- `execFile` + tableau d'arguments ; chemins et nombres reçus par IPC validés (`assertCwd`, `assertNumber`).
- Jamais de suppression sans clic de confirmation dans le dialogue.
- TDD : test qui échoue d'abord.

## Review Focus

- Worktree marqué supprimé hors Canopy : la marque est oubliée, aucune ligne fantôme (test Task 3).
- `gh` hors ligne pour une PR : pas de ligne, pas d'erreur de la file (test Task 3).
- Branche `pr/<n>-…` sans marqueur `pushRemote` ou ouverte ailleurs : jamais supprimée (test Task 4).
- Worktree déjà existant réutilisé par « Tester » : jamais marqué (test Task 2).
- `pr:removeReviewWorktree` sur un chemin non marqué : refusé (test Task 4).

---

### Task 1: AppStore — marques de relecture et oubli des ports

**Files:** Modify `src/main/appStore.ts`, `src/shared/reviewQueue.ts` · Test `tests/main/appStore.test.ts`

**Interfaces — Produces:**
- `src/shared/reviewQueue.ts`: `interface ReviewMark { root: string; owner: string; name: string; number: number; title: string; branch: string; fork: boolean }`
- `AppStore.reviewWorktrees(): Record<string, ReviewMark>` (copie), `setReviewWorktree(path: string, mark: ReviewMark | null): void`, `forgetPorts(worktree: string): void`.

- [ ] Tests : marque posée relue après rechargement du fichier ; entrée invalide (chemin relatif, number ≤ 0, champ manquant) écartée à la lecture ; `setReviewWorktree(p, null)` oublie ; `forgetPorts` retire `ports[p]` et persiste.
- [ ] Voir échouer, implémenter (sanitize tolérant comme `tabMerges`), voir passer, commit `feat(pr): remember review worktrees`.

### Task 2: marquer le worktree créé par « Tester »

**Files:** Modify `src/shared/pr.ts` (`PrWorktree.newWorktree: boolean`), `src/main/git/prWorktree.ts`, `src/main/github/prCheckout.ts` · Test `tests/main/git/prWorktree.test.ts`, `tests/main/github/prCheckout.test.ts`

**Interfaces — Consumes:** Task 1. **Produces:** `CheckoutPrDeps.store` gagne `setReviewWorktree` et `reviewWorktrees`.

- [ ] Tests : `openPrWorktree` renvoie `newWorktree: true` à la création, `false` pour un worktree déjà sur la branche. `checkoutPr` pose `{ root, owner, name, number, title, branch, fork }` quand `newWorktree`, ne pose rien sinon (une marque existante reste).
- [ ] Implémenter, passer, commit `feat(pr): mark worktrees opened for review`.

### Task 3: relectures terminées dans la file

**Files:** Create `src/main/github/reviewCleanup.ts` · Modify `src/shared/reviewQueue.ts`, `src/main/github/reviewQueue.ts`, `src/main/github/gateway.ts`, `src/main/github/fakeGateway.ts` · Test `tests/main/github/reviewCleanup.test.ts`, `reviewQueue.test.ts`, `fakeGateway.test.ts`, `gatewayRead.test.ts`

**Interfaces — Produces:**
- `type ReviewDoneReason = 'merged' | 'closed' | 'reviewed'`; `interface ReviewDone extends ReviewMark { path: string; reason: ReviewDoneReason }`; `ReviewQueue.done: ReviewDone[]`.
- `PrGateway.prState(cwd: string, repo: { owner: string; name: string }, number: number): Promise<PrState>` — `gh pr view <n> --repo owner/name --json state,isDraft`.
- `finishedReviews(d: { marks: Record<string, ReviewMark>; queue: ReviewQueuePr[]; prState: (m: ReviewMark) => Promise<PrState>; listed: (root: string) => Promise<string[] | null>; forget: (path: string) => void }): Promise<ReviewDone[]>`.
- `ReviewQueueDeps.done?: (prs: ReviewQueuePr[]) => Promise<ReviewDone[]>`.

- [ ] Tests `finishedReviews` : PR encore dans la file (owner/name insensibles à la casse) → absente ; `merged`/`closed` → raison ; `open`/`draft` hors file → `reviewed` ; `prState` rejette → absente ; chemin non listé (liste lue, non null) → `forget` appelé, absente ; liste illisible (null) → ni forget ni ligne.
- [ ] Tests `reviewQueue` : `done` dans la file publiée et dans `contentOf` ; lecture en échec garde le `done` précédent ; gh indisponible → `done: []`.
- [ ] Faux gateway : `prState` (PR du détail → son état, autres → `states` mis par `close`/`merge` sur leur numéro, sinon `open`) ; `reviewQueue` retire les PR mergées/fermées. Gateway réel : test de parsing `MERGED`, `CLOSED`, `OPEN`+`isDraft`.
- [ ] Brancher dans `ipc.ts` (`listed` via `listWorktrees(root)`, `forget` → `store.setReviewWorktree(p, null)`). Commit `feat(pr): list finished reviews in the review queue`.

### Task 4: supprimer un worktree de relecture

**Files:** Modify `src/main/github/reviewCleanup.ts`, `src/main/ipc.ts`, `src/main/github/prIpc.ts`, `src/shared/api.ts`, `src/preload/index.ts` · Test `tests/main/github/reviewCleanup.test.ts`, `tests/main/github/prIpc.test.ts`

**Interfaces — Produces:**
- `deleteReviewBranch(root: string, branch: string): Promise<boolean>` : `git branch -D` seulement si `branch.<b>.pushRemote === REVIEW_PUSH_REMOTE` et aucun worktree ne l'a.
- `CanopyApi.prRemoveReviewWorktree(repo: string, path: string, force: boolean): Promise<void>` → IPC `pr:removeReviewWorktree`.
- `removeAndForget` oublie aussi `ports` et la marque ; `worktree:risks` utilise `refs/canopy/pull/<n>` pour un worktree marqué fork.

- [ ] Tests (vrais repos) `deleteReviewBranch` : branche marquée supprimée ; non marquée gardée ; ouverte dans un worktree gardée.
- [ ] Tests IPC : chemin non marqué → rejet sans rien supprimer ; marqué fork → remove(force) puis branche supprimée puis `reviewQueue.refresh` ; même dépôt → branche gardée.
- [ ] Commit `feat(pr): clean up a review worktree`.

### Task 5: UI « Relectures terminées »

**Files:** Modify `src/renderer/pr/ReviewScreen.tsx`, `src/renderer/pr/reviewModel.ts`, `src/renderer/shell/RemoveWorktreeDialog.tsx`, `src/renderer/pr/review.css` · Test `tests/renderer/reviewModel.test.ts`, `tests/e2e/review-cleanup.spec.ts`

**Interfaces — Consumes:** Tasks 3, 4. **Produces:** `doneText(r: ReviewDoneReason): string` (« Mergée », « Fermée », « Plus à relire ») ; `screenState` passe à `list` quand `done` non vide ; `RemoveWorktreeDialog` accepte `remove?: (force: boolean) => Promise<void>` et `title?`.

- [ ] Test unitaire `doneText`, `screenState` avec `done`.
- [ ] E2E : (1) « Tester » 87, merge via `prAct`, « Actualiser » → ligne « Mergée » → bouton → dialogue → « Supprimer » : dossier absent, `listTerminals` vide, port 4100 refusé. (2) fichier modifié → dialogue avec risque et « Supprimer quand même ». (3) fork 91 fermé → branche `pr/91-*` supprimée.
- [ ] Commit `feat(pr): propose cleaning up finished reviews`.

### Task 6: docs

- [ ] Mettre à jour la puce **PR** de `CLAUDE.md` ; commit `docs: describe review worktree cleanup`.
