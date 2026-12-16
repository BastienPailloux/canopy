# Clôture automatique des worktrees mergés — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Quand la PR d'un worktree est mergée sur GitHub hors de l'onglet PR, Canopy ferme ce worktree tout seul (ou le bascule sur une autre branche en cours), sans dialogue, en arrêtant sessions et terminaux.

**Architecture:** Un service du main, `createMergedWatch` (`src/main/github/mergedWatch.ts`), sur le modèle de `createAutoMergeWatch` : toutes les 60 s, et dès qu'un dépôt est listé pour la première fois, il lit `gateway.branchStates(repo)` pour chaque dépôt connu, puis pour chaque worktree non principal dont la branche est mergée il appelle `cleanupAfterMerge` existant ; sur `proposeRemoval` il supprime le worktree sans dialogue. Toutes les dépendances (git, suppression, gateway) sont injectées pour des tests purs. Le main diffuse `worktree:autoClosed` ; le renderer passe le ticket en Done, rafraîchit la liste et affiche la notice existante `pr-merge-notice`.

**Tech Stack:** TypeScript strict, Electron main, React 19 + Zustand, Vitest, Playwright.

**Spec:** `docs/superpowers/specs/2026-12-16-auto-close-merged-worktrees-design.md` (et `2026-11-09-pr-tab-design.md` §10-11 pour le nettoyage réutilisé).

## Global Constraints

- Code et commentaires en anglais ; texte visible en français avec « ».
- Style : 2 espaces, quotes simples, pas de point-virgule. Imports relatifs ESM.
- TDD : test qui échoue d'abord, pour chaque tâche.
- `gh` uniquement via `PrGateway` ; git via `git()` de `src/main/git/exec.ts` (tableau d'arguments).
- Poll toutes les **60 000 ms**. Un seul passage à la fois.
- `git worktree remove` **sans** `--force`. Jamais le checkout principal (`isMain`).
- Une seule tentative par (worktree, numéro de PR, `headOid`) par exécution de l'app, quel que soit le résultat.
- Les PR mergées ou mises en auto-merge depuis l'onglet (`pr:act` `merge`, `autoMerge` avec `enable: true`) sont ignorées par le service.
- Commits Conventional ; terminer chaque message de commit par `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- Avant de finir : `npm run typecheck && npm test && npm run test:e2e`.

## Review Focus

1. **HEAD du worktree inconnu localement vs `headOid`** (un collègue a poussé sur la PR, commit non fetché) : `merge-base --is-ancestor` échoue → le worktree est **gardé** (« conservé »), jamais supprimé. Test dans Task 3 (`isAncestor` renvoie false si l'objet manque) et Task 2 (`ahead` → kept).
2. **gh indisponible ou hors ligne pour un dépôt** : `branchStates` null/rejet → rien pour ce dépôt, pas d'événement, pas de mémorisation (retenté au tour suivant). Test Task 2.
3. **Un merge depuis l'onglet pendant que le service tourne** : le service ignore le couple enregistré, et le verrou évite deux nettoyages simultanés du même worktree. Tests Task 1 et Task 2.
4. **`git worktree remove` refuse** (fichier apparu entre-temps) : résultat `removeFailed`, branche locale non touchée, notice « Worktree conservé : … ». Test Task 2.
5. **Plusieurs fenêtres** : seule une fenêtre qui liste le dépôt passe le ticket en Done ; les autres rafraîchissent seulement. Test Task 4 (`shouldHandle`).

---

### Task 1: Mémoriser les PR mergées depuis l'onglet

**Files:**
- Modify: `src/main/appStore.ts` (champ d'état `tabMerges`, chargement, accesseurs)
- Modify: `src/main/github/prIpc.ts` (`PrIpcDeps.onTabMerge`, appel dans `pr:act`)
- Modify: `src/main/ipc.ts` (`worktree:remove` oublie l'entrée ; passer `onTabMerge` à `registerPrIpc`)
- Test: `tests/main/appStore.test.ts`, `tests/main/github/prIpc.test.ts`

**Interfaces:**
- Produces: `AppStore.tabMerge(worktree: string): number | undefined`, `AppStore.setTabMerge(worktree: string, number: number | null): void` (persisté dans `state.json` sous `tabMerges: Record<string, number>`, entrées invalides ignorées au chargement comme pour `autoMerges`).
- Produces: `PrIpcDeps.onTabMerge: (cwd: string, number: number) => void`, appelé **avant** `gateway.act` pour `merge` et pour `autoMerge` avec `enable: true` (le service ne doit jamais voir le merge sans la marque).

- [ ] **Step 1: Tests qui échouent**
  - `appStore.test.ts`, `describe('tabMerges')` : `setTabMerge('/w', 87)` puis `new AppStore(file).tabMerge('/w')` vaut `87` ; `setTabMerge('/w', null)` → `undefined` après rechargement ; un `state.json` avec `tabMerges: { '/w': 'x', '/v': -1 }` donne `undefined` pour les deux.
  - `prIpc.test.ts` : `pr:act` avec une action `merge` valide appelle `onTabMerge('/abs/wt', 87)` avant `gateway.act` (ordre vérifié par un tableau d'appels) ; `autoMerge` `enable: true` l'appelle ; `autoMerge` `enable: false` et `comment` ne l'appellent pas.
- [ ] **Step 2:** `npx vitest run tests/main/appStore.test.ts tests/main/github/prIpc.test.ts` → FAIL (`tabMerge` / `onTabMerge` absents).
- [ ] **Step 3:** Implémenter. Dans `ipc.ts`, `onTabMerge: (cwd, n) => store.setTabMerge(cwd, n)` et `store.setTabMerge(path, null)` dans `worktree:remove` à côté de `setAutoMerge(path, null)`. Ajouter `onTabMerge: () => {}` aux deps des tests existants de `registerPrIpc`.
- [ ] **Step 4:** Mêmes tests → PASS ; `npm run typecheck` → OK.
- [ ] **Step 5: Commit** `feat(pr): remember PRs merged from the tab`

---

### Task 2: Le service `createMergedWatch`

**Files:**
- Create: `src/main/github/mergedWatch.ts`
- Modify: `src/shared/pr.ts` (type `AutoClosedEvent`)
- Test: `tests/main/github/mergedWatch.test.ts`

**Interfaces:**
- Consumes: `AppStore.tabMerge` (Task 1) ; `PrGateway.branchStates`, `find`, `view` ; types `CleanupOutcome`, `CleanupRequest`, `CleanupStep`, `Worktree`.
- Produces (dans `src/shared/pr.ts`) :
  ```ts
  /** `worktree:autoClosed`: what the merged-PR watch did to a worktree whose PR GitHub merged. */
  export interface AutoClosedEvent {
    repo: string; cwd: string; number: number; branch: string
    result:
      | { kind: 'removed'; steps: CleanupStep[]; local: CleanupStep }
      | { kind: 'removeFailed'; steps: CleanupStep[]; message: string }
      | { kind: 'ahead' }
      | Exclude<CleanupOutcome, { kind: 'proposeRemoval' }>
  }
  ```
- Produces (dans `mergedWatch.ts`) :
  ```ts
  export interface CwdLock { tryRun<T>(cwd: string, fn: () => Promise<T>): Promise<T | null> }
  export function createCwdLock(): CwdLock   // null when `cwd` is already held; always releases
  export interface MergedWatchDeps {
    store: Pick<AppStore, 'tabMerge'>
    gateway: Pick<PrGateway, 'branchStates' | 'find' | 'view'>
    worktrees: (repo: string) => Promise<Worktree[]>
    /** Whether HEAD of `cwd` is `headOid` or one of its ancestors; false when git cannot tell. */
    isAncestor: (cwd: string, headOid: string) => Promise<boolean>
    cleanup: (cwd: string, req: CleanupRequest) => Promise<CleanupOutcome>
    /** Removes the worktree (no --force), stops what ran there, forgets its stored state. */
    remove: (repo: string, cwd: string) => Promise<void>
    deleteLocal: (repo: string, branch: string) => Promise<CleanupStep>
    lock: CwdLock
    broadcast: (event: string, payload: unknown) => void
    setInterval: (fn: () => void, ms: number) => unknown
  }
  export interface MergedWatch {
    start(): void                 // setInterval(poll, 60_000)
    /** A repo (its main checkout) to watch; a new one triggers a poll. */
    addRepo(repo: string): void
    poll(): Promise<void>
  }
  export function createMergedWatch(d: MergedWatchDeps): MergedWatch
  ```

Déroulé par dépôt dans `poll` (un passage à la fois, `running ??=` comme `autoMergeWatch`) : `states = branchStates(repo)` (null/rejet → dépôt ignoré) ; pour chaque worktree `!isMain`, `branch !== null`, `states.get(branch) === 'merged'` : `pr = find(cwd, branch)` (rejet/null/pas `merged` → ignoré, non mémorisé) ; `tabMerge(cwd) === pr.number` → ignoré ; `detail = view(cwd, pr.number)` (doit être `merged`, même `number` et `head`) ; clé `${cwd}#${number}#${headOid}` déjà vue → ignoré ; sinon la mémoriser, puis sous `lock.tryRun(cwd, …)` (null → ne pas mémoriser, retenté plus tard) : `isAncestor` false → `ahead` ; sinon `cleanup(cwd, req)` ; `proposeRemoval` → `remove` (rejet → `removeFailed` avec le message) puis `deleteLocal(repo, branch)` → `removed`. Broadcast `worktree:autoClosed` avec l'`AutoClosedEvent` dans tous les cas traités. Une exception d'un worktree n'arrête pas les autres.

- [ ] **Step 1: Tests qui échouent** (`mergedWatch.test.ts`, deps toutes en stubs, pas de git réel) :
  - `start` enregistre une période de `60_000`.
  - `addRepo('/r')` déclenche un passage ; un second `addRepo('/r')` n'en déclenche pas.
  - worktree `/r/wt` sur `feat/x` mergée, `cleanup` → `{ kind: 'proposeRemoval', steps: [remoteOk] }` : `remove('/r', '/r/wt')` puis `deleteLocal('/r', 'feat/x')` appelés dans cet ordre ; événement `['worktree:autoClosed', { repo: '/r', cwd: '/r/wt', number: 87, branch: 'feat/x', result: { kind: 'removed', steps: [remoteOk], local: localOk } }]`.
  - deuxième `poll` : aucun nouvel appel à `cleanup`, aucun événement.
  - checkout principal sur une branche mergée : jamais `cleanup`.
  - `tabMerge('/r/wt') === 87` : jamais `cleanup`, pas d'événement.
  - `isAncestor` false : `cleanup` non appelé, résultat `{ kind: 'ahead' }`.
  - `cleanup` → `dirty` / `switched` / `failed` : relayé tel quel, ni `remove` ni `deleteLocal`.
  - `remove` rejette `new Error('contient des fichiers modifiés')` : `{ kind: 'removeFailed', steps, message: 'contient des fichiers modifiés' }`, `deleteLocal` non appelé.
  - `branchStates` rejette ou vaut null : rien ; au poll suivant, une fois disponible, le worktree est traité (non mémorisé).
  - `find` renvoie une PR plus récente `open` (#88) alors que `branchStates` dit merged : rien.
  - verrou pris sur `/r/wt` (`lock.tryRun` d'un test tient une promesse) : pas de `cleanup` ; après libération, le poll suivant le traite.
  - deux `poll()` concurrents : un seul `cleanup`.
  - `createCwdLock` : `tryRun` sur une clé tenue → `null` ; libérée même si `fn` rejette.
- [ ] **Step 2:** `npx vitest run tests/main/github/mergedWatch.test.ts` → FAIL (module absent).
- [ ] **Step 3:** Implémenter `createCwdLock` et `createMergedWatch` selon les interfaces ; ajouter `AutoClosedEvent` à `src/shared/pr.ts`. JSDoc sur le pourquoi (tab merges ignorés, une tentative par head, ancêtre = rien de local perdu).
- [ ] **Step 4:** Test → PASS ; `npm run typecheck` → OK.
- [ ] **Step 5: Commit** `feat(pr): watch for merged PRs and close their worktrees`

---

### Task 3: Brancher le service dans le main

**Files:**
- Modify: `src/main/git/refs.ts` (`isAncestor`)
- Modify: `src/main/ipc.ts` (suppression factorisée, `addRepo` dans `worktree:list`, démarrage, verrou partagé)
- Modify: `src/main/github/prIpc.ts` (`PrIpcDeps.lock: CwdLock`, `pr:cleanup` sous verrou)
- Test: `tests/main/git/refs.test.ts` (ou le fichier de test existant de `refs.ts`), `tests/main/github/prIpc.test.ts`

**Interfaces:**
- Produces: `isAncestor(cwd: string, commit: string): Promise<boolean>` dans `refs.ts` : `git merge-base --is-ancestor HEAD <commit>` ; code 0 → true, code 1 → false, toute autre erreur (objet absent) → false. Refuser un `commit` qui n'est pas un oid hexadécimal complet (false).
- Consumes: `createMergedWatch`, `createCwdLock` (Task 2), `cleanupAfterMerge`, `deleteLocalAfterMerge`, `removeAndStop`, `removeWorktree`, `cachedWorktrees`, `isConfigTrusted`, `clearSharedReads`.
- Dépôt non approuvé : pas ignoré ; `cleanupAfterMerge` reçoit `trusted` et saute déjà bascule/mise à jour qui exécutent la config, et `git worktree remove` n'exécute aucun hook.
- Terminaux et sessions : arrêtés par `removeAndStop` (déjà testé dans `tests/main/worktreeLife.test.ts`), pas d'E2E dédié.
- `pr:cleanup` : sous `lock.tryRun(cwd, …)` ; si `null`, rejeter `new Error('Un nettoyage de ce worktree est déjà en cours')`.

- [ ] **Step 1: Tests qui échouent**
  - `refs.test.ts` (vrai dépôt via `tests/helpers/repo.ts`) : HEAD lui-même → true ; un commit descendant de HEAD → true ; HEAD avec un commit de plus que `c` → false ; `'f'.repeat(40)` (absent) → false ; `'HEAD'` → false.
  - `prIpc.test.ts` : avec un verrou déjà tenu sur `/abs/wt`, `pr:cleanup` rejette avec « Un nettoyage de ce worktree est déjà en cours ».
- [ ] **Step 2:** Lancer ces tests → FAIL.
- [ ] **Step 3:** Implémenter `isAncestor` et le verrou dans `pr:cleanup`. Dans `ipc.ts` :
  - extraire de `worktree:remove` une fonction locale `removeAndForget(repo, path, force)` (`removeAndStop` + `forgetBranchHistory` + `setAutoMerge(null)` + `setTabMerge(null)` + `clearSharedReads`) utilisée par le handler et par le service (`remove: (repo, cwd) => removeAndForget(repo, cwd, false)`) ;
  - créer `const cleanupLock = createCwdLock()` partagé par `registerPrIpc` et le service ;
  - `cleanup: async (cwd, req) => { try { return await cleanupAfterMerge(cwd, req, { gateway: prGateway, store, trusted: await isConfigTrusted(store, cwd) }) } finally { clearSharedReads() } }` ;
  - `deleteLocal: (repo, b) => deleteLocalAfterMerge(prGateway, repo, b)`, `worktrees: cachedWorktrees`, `isAncestor`, `broadcast`, `setInterval` réel ;
  - `worktree:list` : `mergedWatch.addRepo(main.path)` quand la liste a un checkout principal ;
  - `mergedWatch.start()` à côté de `autoMerges.start()`.
- [ ] **Step 4:** `npm run typecheck && npm test` → OK.
- [ ] **Step 5: Commit** `feat(pr): close worktrees whose PR was merged on GitHub`

---

### Task 4: Le renderer reçoit `worktree:autoClosed`

**Files:**
- Modify: `src/renderer/pr/afterMerge.ts` (factoriser le `switch` de `runAfterMerge` en `outcomeLines`, exporter `ticketDone`, ajouter `autoClosedLines`, `shouldHandle`)
- Modify: `src/renderer/pr/MergePanel.tsx` (`connectAutoClosed`)
- Modify: `src/renderer/App.tsx` (`useEffect(() => connectAutoClosed(), [])`)
- Test: `tests/renderer/afterMerge.test.ts`

**Interfaces:**
- Consumes: `AutoClosedEvent` (Task 2).
- Produces:
  - `outcomeLines(outcome: Exclude<CleanupOutcome, { kind: 'proposeRemoval' }>): string[]` — exactement les lignes actuelles de `runAfterMerge` pour `dirty`, `switched`, `failed` (refactor sans changement de comportement, tests existants inchangés).
  - `autoClosedLines(e: AutoClosedEvent): string[]` :
    - `removed` → `[...stepLines(steps), 'Worktree supprimé', ...stepLines([local])]`
    - `removeFailed` → `[...stepLines(steps), \`Worktree conservé : ${message}\`]`
    - `ahead` → `['Worktree conservé : des commits ont été faits après le merge']`
    - autres → `outcomeLines(result)`
  - `shouldHandle(cwd: string, listed: string[]): boolean` — true si `cwd` est dans les chemins de worktrees listés par cette fenêtre.
  - `connectAutoClosed(): () => void` dans `MergePanel.tsx` : valide la forme du payload (chaînes, `number` entier, `result.kind` connu, sinon ignoré) ; si `useMerge.results[keyOf(cwd, number)]` existe déjà → rien ; si `shouldHandle(cwd, …)` (chemins de `useApp.workspace.entries` et `useApp.worktrees`) et `result.kind` est `removed` ou `switched` → `ticketDone` du ticket lié (`linkedTicket(branch, …)` comme `finishMerge`) en ligne de tête ; enregistre `{ cwd, number, title: '', base: '', how: 'Mergée sur GitHub', lines }` dans `useMerge.results` et `notice` ; `removed` → `forget(cwd)` ; toujours `rescan(repo)`.

- [ ] **Step 1: Tests qui échouent** (`afterMerge.test.ts`) : `autoClosedLines` pour chacun des cinq cas avec les chaînes exactes ci-dessus (étape `remote` ok → « Branche distante supprimée », `local` ok → « Branche locale supprimée ») ; `shouldHandle('/r/wt', ['/r', '/r/wt'])` true, `shouldHandle('/r/wt', ['/r'])` false.
- [ ] **Step 2:** `npx vitest run tests/renderer/afterMerge.test.ts` → FAIL.
- [ ] **Step 3:** Implémenter ; `runAfterMerge` utilise `outcomeLines`.
- [ ] **Step 4:** `npx vitest run tests/renderer` et `npm run typecheck` → PASS.
- [ ] **Step 5: Commit** `feat(pr): show worktrees closed after a merge on GitHub`

---

### Task 5: E2E

**Files:**
- Modify: `tests/e2e/pr.spec.ts`

Fixture : `mergeableFixture()` existant, puis `detail.state = 'merged'` dans la copie écrite (ajouter un paramètre `state` ou réécrire le JSON dans le test).

- [ ] **Step 1: Tests** (vérifier qu'ils échouent en commentant `mergedWatch.start()`/`addRepo` le temps d'un essai, puis rétablir) :
  - `a PR merged on GitHub closes its worktree` : fixture mergée, `launch({ fixture })` ; `await expect(row(BRANCH)).toHaveCount(0, { timeout: 15_000 })` ; `expect.poll(localBranches).not.toContain(BRANCH)` ; `pr-merge-notice` contient « Worktree supprimé » et « Mergée sur GitHub » ; aucun `alertdialog` ; `loggedActions()` types `['deleteRemoteBranch']`.
  - `a PR merged on GitHub switches to the other open branch` : `feat/other` + `history` ; branche courante du worktree devient `feat/other`, notice « Worktree basculé sur feat/other ».
  - `a dirty worktree whose PR merged on GitHub is kept` : fichier `notes.txt` non commité avant `launch` ; après la notice « 1 fichier non commité : nettoyage local non fait », `row(BRANCH)` toujours présent, branche locale présente, `loggedActions()` vide.
- [ ] **Step 2:** `npx playwright test tests/e2e/pr.spec.ts` → tous verts, y compris les tests existants de merge depuis l'onglet (le dialogue de suppression doit toujours apparaître : `merge with nothing left proposes removing the worktree`).
- [ ] **Step 3: Commit** `test(pr): cover closing worktrees merged on GitHub`

---

### Task 6: Documentation

**Files:**
- Modify: `docs/superpowers/specs/2026-11-09-pr-tab-design.md` (retirer le non-objectif « Nettoyer la branche ou le worktree après un merge fait hors de Canopy » et remplacer la phrase de §10 « Une PR mergée ailleurs ne touche à rien en local, et l'onglet l'affiche simplement « Mergée » » par un renvoi vers `2026-12-16-auto-close-merged-worktrees-design.md`)
- Modify: `CLAUDE.md` (puce **PR** : « Une PR mergée hors de l'onglet ferme son worktree (`github/mergedWatch.ts`, toutes les 60 s, sans dialogue, sessions et terminaux arrêtés ; gardé s'il a du travail local). »)

- [ ] **Step 1:** Éditer.
- [ ] **Step 2:** `npm run typecheck && npm test && npm run test:e2e` → tout vert.
- [ ] **Step 3: Commit** `docs(pr): document closing worktrees merged on GitHub`
