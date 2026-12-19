# Refonte des Réglages : plan d'implémentation

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Remplacer le dialogue « Réglages » en bloc par un dialogue à barre latérale (Application / Dépôt), un enregistrement par page, et préremplir « Tester la PR » avec `.canopy/config.json`.

**Architecture:** Le main renvoie réglage enregistré + fichier dans `terminal:launchConfig`. Côté renderer, `Settings.tsx` devient un cadre (barre latérale + page courante + garde des modifications) et chaque section devient une page dans `src/renderer/shell/settings/`. La logique (pages, référence du formulaire, décision de sortie) est en fonctions pures testées par Vitest ; les interactions par Playwright.

**Tech Stack:** Electron, React 19, Zustand, TypeScript strict, Vitest (rendu statique `react-dom/server`, pas de jsdom), Playwright.

**Spec:** `docs/superpowers/specs/2026-12-18-settings-redesign-design.md`

## Global Constraints

- Textes visibles en français avec « » ; code, identifiants, commentaires en anglais ; 2 espaces, quotes simples, pas de point-virgule.
- Aucune nouvelle dépendance. Styles dans `src/renderer/theme.css` avec les variables existantes (`--panel`, `--sidebar`, `--control`, `--selected`, `--border`, `--accent`…).
- Le dialogue garde `useModal` (Échap, focus piégé, inert) et l'overlay ; `aria-label="Réglages"` conservé.
- Dialogue ~860 px de large, ~560 px de haut, borné par `calc(100vw - 32px)` / `calc(100vh - 32px)` ; la page défile, pas la barre latérale.
- Barre latérale : groupe « Application » (« Compte Claude », « Linear », « Dépôts approuvés »), groupe « Dépôt » suivi du nom du dossier du dépôt (chemin complet en `title`) avec « Tickets », « Tester la PR » ; groupe absent sans dépôt. Ouverture sur « Compte Claude ».
- Confirmation : « Abandonner les modifications ? » avec « Abandonner » et « Rester ».
- Bandeau fichier : « Repris de .canopy/config.json. Enregistrer crée un réglage qui le remplace pour tous les worktrees du dépôt. »
- Formulaire vidé depuis le fichier : « Sans commande, rien n'est enregistré : .canopy/config.json s'applique toujours. »
- Lire le fichier pour l'afficher n'exige pas l'approbation du dépôt et n'exécute rien.
- TDD : test qui échoue d'abord. Fin : `npm run typecheck && npm test && npm run test:e2e`.

## Review Focus

- Réglage enregistré + fichier présent : le formulaire montre le réglage, pas le fichier (test Task 1 + Task 2).
- `.canopy/config.json` invalide ou illisible : formulaire vide, message d'erreur, saisie possible (test Task 1 + Task 2).
- Échap pendant que « Modèles de tickets… » est ouvert : ferme les modèles seulement, pas les Réglages ni la confirmation (E2E Task 4).
- ↵ dans un champ simple enregistre la page courante seulement ; ↵ dans le textarea d'installation insère une ligne (E2E Task 3).
- Dépôt changé pendant que les Réglages sont ouverts (repo devient null) : la page courante « Tickets »/« Tester la PR » retombe sur « Compte Claude » (test Task 3 sur `resolvePage`).

---

### Task 1: Le main renvoie réglage et fichier

**Files:**
- Modify: `src/main/terminal/launchConfig.ts`, `src/main/terminal/terminalIpc.ts:143-146`, `src/shared/api.ts:104,391-392`
- Test: `tests/main/terminal/launchConfig.test.ts`

**Interfaces:**
- Produces (`src/shared/api.ts`): `export interface LaunchSettingsState { saved: CanopyConfig | null; file: CanopyConfig | null; fileError: string | null; fileTrusted: boolean }` ; `CanopyApi.launchConfig(cwd: string): Promise<LaunchSettingsState>` (JSDoc mise à jour).
- Produces (`launchConfig.ts`): `export async function readLaunchSettings(store: AppStore, cwd: string): Promise<LaunchSettingsState>`.

- [ ] **Step 1: Tests qui échouent** dans `launchConfig.test.ts` (helpers `writeFileConfig`, `SETTINGS` existants) :
  - `'the settings show the file of the main checkout, with no approval'` : `writeFileConfig(repo.path)` ; `readLaunchSettings(store, repo.path)` → `{ saved: null, file: { setup: [], services: [{ name: 'web', command: 'npm run dev', portEnv: 'PORT' }] }, fileError: null }`, et `(await repoTrust(store, repo.path)).trusted` reste `false`.
  - `'from a worktree, the settings read the main checkout file'` : fichier dans `repo.path` seulement, worktree créé par `createWorktree` ; `readLaunchSettings(store, worktreePath).file?.services[0].name` → `'web'`.
  - `'a saved setting comes with the file'` : `saveLaunchConfig(store, repo.path, SETTINGS)` + fichier ; `saved` = `SETTINGS`, `file` non null.
  - `'no file: nothing to show'` : `{ saved: null, file: null, fileError: null }`.
  - `'an invalid file gives its reason'` : `.canopy/config.json` = `'{'` ; `file` null, `fileError` correspond à `/^\.canopy\/config\.json invalide : JSON illisible/`.
- [ ] **Step 2:** `npx vitest run tests/main/terminal/launchConfig.test.ts` → FAIL (`readLaunchSettings` non exporté).
- [ ] **Step 3:** Implémenter `readLaunchSettings` : `root = await mainWorktreeRoot(cwd)`, `saved = store.launchConfig(root)`, fichier via `readFile(join(root, CONFIG_FILE))` + `parseConfig` (ENOENT → `file: null` ; distinguer l'absence du fichier vide, d'où la lecture directe plutôt que `readConfig` qui rend `{setup:[],services:[]}`), erreur → `fileError: err.message`. Le handler `terminal:launchConfig` appelle `readLaunchSettings(store, cwd)`.
- [ ] **Step 4:** Test vert, `npm run typecheck` signale `LaunchSettings.tsx` (corrigé Task 2 ; adapter l'appel minimalement pour compiler : `c.saved`).
- [ ] **Step 5:** Commit `fix(terminal): show the repo's .canopy/config.json in the launch settings` (avec Task 2 si l'exécutant préfère un seul commit `fix`).

### Task 2: « Tester la PR » prérempli depuis le fichier

**Files:**
- Modify: `src/renderer/shell/launchForm.ts`, `src/renderer/shell/LaunchSettings.tsx`
- Test: `tests/renderer/launchForm.test.ts`, `tests/renderer/launchSettings.test.tsx`, `tests/e2e/terminal.spec.ts`

**Interfaces:**
- Consumes: `LaunchSettingsState` (Task 1).
- Produces (`launchForm.ts`): `export type LaunchSource = 'saved' | 'file' | 'none'` ; `export function launchBaseline(state: LaunchSettingsState): { source: LaunchSource; form: LaunchForm }` ; `export function isLaunchDirty(form: LaunchForm, baseline: LaunchForm): boolean` (compare `fromForm`).
- Produces (`LaunchSettings.tsx`): `LaunchSettingsView` prend `source: LaunchSource` et `fileError: string | null` à la place de `saved: boolean` ; `LaunchSettings({ repo, onDirtyChange }: { repo: string; onDirtyChange: (dirty: boolean) => void })`.

- [ ] **Step 1: Tests qui échouent.**
  - `launchForm.test.ts` : `launchBaseline({ saved: S, file: F, fileError: null })` → `{ source: 'saved', form: toForm(S) }` ; `{ saved: null, file: F }` → `source: 'file'`, `form: toForm(F)` ; `{ saved: null, file: null, fileError: 'x' }` → `{ source: 'none', form: toForm(null) }`. `isLaunchDirty(toForm(F), toForm(F))` → false ; avec un espace en fin de commande → false ; commande changée → true.
  - `launchSettings.test.tsx` : `source: 'file'` contient `Repris de .canopy/config.json` et pas `Revenir au fichier` ; `source: 'saved'` contient `remplace .canopy/config.json` et `Revenir au fichier` ; `fileError: '.canopy/config.json invalide : JSON illisible'` le rend dans un `role="alert"` ; le bouton s'appelle `Enregistrer` et `Annuler` existe.
  - `terminal.spec.ts` (test existant ligne ~169) : avant de remplir, écrire un `.canopy/config.json` dans le dépôt et vérifier que `launch-setup` a sa valeur et que le bandeau `Repris de .canopy/config.json` est visible ; remplacer `'Enregistrer le lancement'` par `'Enregistrer'` (scopé à `settings`). Navigation vers la page ajoutée en Task 3.
- [ ] **Step 2:** `npx vitest run tests/renderer/launchForm.test.ts tests/renderer/launchSettings.test.tsx` → FAIL.
- [ ] **Step 3:** Implémenter. Le composant garde `state` (dernier `LaunchSettingsState`), `form` ; `baseline = launchBaseline(state).form` ; `dirty = isLaunchDirty(form, baseline)`, remonté par `onDirtyChange` dans un `useEffect`. « Annuler » remet `form = baseline`. Après un enregistrement, relire `window.canopy.launchConfig(repo)` pour recalculer la source. Message si `toSave(form) === null` et `source === 'file'` : texte de Global Constraints. « Enregistrer » retire `noSubmit` au profit d'un ↵ qui appelle `onSave` dans les inputs simples (plus de `<form>` racine, Task 3).
- [ ] **Step 4:** Tests unitaires verts.
- [ ] **Step 5:** Commit.

### Task 3: Dialogue à barre latérale, une page par section

**Files:**
- Create: `src/renderer/shell/settings/pages.ts`, `src/renderer/shell/settings/AccountPage.tsx`, `TrustedReposPage.tsx`, `TicketsPage.tsx`, `LinearPage.tsx` (déplace `LinearSettingsView` depuis `Settings.tsx`)
- Modify: `src/renderer/shell/Settings.tsx` (cadre), `src/renderer/theme.css` (remplace `.dialog.settings`, `.launch-*`, `.trusted-*` par les styles du nouveau cadre), `tests/renderer/linearSettings.test.tsx` (import)
- Test: `tests/renderer/settingsPages.test.ts`, E2E `tests/e2e/sessions.spec.ts:674`, `linear.spec.ts:161,227`, `ticket-templates.spec.ts:116`, `terminal.spec.ts:171,194`

**Interfaces:**
- Produces (`pages.ts`): `export type SettingsPageId = 'account' | 'linear' | 'trusted' | 'tickets' | 'launch'` ; `export interface SettingsGroup { label: string; title?: string; pages: { id: SettingsPageId; label: string }[] }` ; `export function settingsGroups(repo: string | null): SettingsGroup[]` ; `export function resolvePage(page: SettingsPageId, repo: string | null): SettingsPageId`.
- Each page: `({ onDirtyChange }: { onDirtyChange: (dirty: boolean) => void })`, plus `repo: string` pour `TicketsPage` et `LaunchSettings`. Pages sans champ (`LinearPage`, `TrustedReposPage`) ne prennent pas `onDirtyChange`.

- [ ] **Step 1: Tests qui échouent** (`settingsPages.test.ts`) :
  - `settingsGroups(null)` → un groupe `{ label: 'Application', pages: [account 'Compte Claude', linear 'Linear', trusted 'Dépôts approuvés'] }`.
  - `settingsGroups('/Users/x/code/canopy')` → deuxième groupe `{ label: 'Dépôt canopy', title: '/Users/x/code/canopy', pages: [tickets 'Tickets', launch 'Tester la PR'] }`.
  - `resolvePage('launch', null)` → `'account'` ; `resolvePage('launch', '/r')` → `'launch'` ; `resolvePage('linear', null)` → `'linear'`.
- [ ] **Step 2:** `npx vitest run tests/renderer/settingsPages.test.ts` → FAIL.
- [ ] **Step 3:** Implémenter `pages.ts` puis le cadre : `<div role="dialog" aria-modal aria-label="Réglages" class="dialog settings">` (plus de `<form>`), en-tête « Réglages » + bouton ✕ `aria-label="Fermer"`, `<nav aria-label="Sections des réglages">` avec un `<button aria-current="page">` par page, puis la page courante (titre `h3`, phrase d'introduction, cartes). Pages :
  - `AccountPage` : champ clé API (mot de passe) + « Enregistrer » (actif si saisi) ; ↵ enregistre ; « Supprimer la clé » immédiat ; pastille « Clé API » / « Login Claude » ; alertes trousseau et clé illisible reprises telles quelles ; `ACCOUNT_CHANGED` toujours émis. `dirty = key.trim() !== ''`.
  - `TicketsPage` : préfixe + « Enregistrer » / « Annuler » (plus d'enregistrement au blur), validation `PREFIX_RE` existante, « Modèles de tickets… » ouvre `TemplatesDialog` rendu hors de la page (dans le cadre, après le dialogue). `dirty = prefix !== saved`.
  - `TrustedReposPage` : liste + « Révoquer » ; vide : « Aucun dépôt approuvé ».
  - `LinearPage` : `LinearSettingsView` inchangé hormis le déplacement.
  - Le cadre garde `dirty` de la page courante (`useState<boolean>`, remis à false au changement de page) ; Task 4 s'en sert. Ici, changer de page et fermer ne demandent rien encore.
- [ ] **Step 4:** Adapter les E2E : après `Réglages`, cliquer `page.getByRole('dialog', { name: 'Réglages' }).getByRole('navigation').getByRole('button', { name: '<page>' })` : `Dépôts approuvés` (sessions), `Linear` (linear ×2), `Tickets` (ticket-templates), `Tester la PR` (terminal ×2). Ajouter dans `terminal.spec.ts` : ↵ dans « Nom du service » enregistre (« Lancement enregistré. ») ; ↵ dans le textarea d'installation ajoute une ligne sans enregistrer.
- [ ] **Step 5:** `npm run typecheck && npm test && npm run test:e2e` → vert. Vérifier à l'œil (`npm run dev`, ou capture Playwright) contre la maquette A.
- [ ] **Step 6:** Commit `feat(settings): reorganize settings into a sidebar with one page per section`.

### Task 4: Garde des modifications non enregistrées

**Files:**
- Modify: `src/renderer/shell/settings/pages.ts`, `src/renderer/shell/Settings.tsx`
- Test: `tests/renderer/settingsPages.test.ts`, `tests/e2e/terminal.spec.ts` (ou nouveau `tests/e2e/settings.spec.ts`)

**Interfaces:**
- Produces (`pages.ts`): `export type Leave = { kind: 'page'; page: SettingsPageId } | { kind: 'close' }` ; `export function leaveNow(dirty: boolean, leave: Leave, current: SettingsPageId): boolean` (vrai si on part sans demander : pas de modification, ou même page).

- [ ] **Step 1: Tests qui échouent** : `leaveNow(false, close)` → true ; `leaveNow(true, close)` → false ; `leaveNow(true, { kind: 'page', page: 'launch' }, 'launch')` → true ; `leaveNow(true, { kind: 'page', page: 'linear' }, 'launch')` → false.
- [ ] **Step 2:** Vitest → FAIL.
- [ ] **Step 3:** Implémenter `leaveNow` et, dans le cadre, `pending: Leave | null` : navigation, ✕, Échap (`useModal` onEscape) et clic sur l'overlay passent par `request(leave)` ; si `leaveNow` est faux, afficher dans le dialogue un bloc `role="alertdialog" aria-label="Abandonner les modifications ?"` avec « Rester » (focus par défaut, Échap = Rester) et « Abandonner » (applique `pending`). Rester garde la saisie.
- [ ] **Step 4: E2E** : page « Tester la PR », modifier la commande ; cliquer « Linear » → confirmation ; « Rester » → valeur intacte ; Échap → confirmation ; « Abandonner » → dialogue fermé ; réouvrir → valeur du fichier. Ouvrir « Modèles de tickets… » depuis « Tickets » avec un préfixe modifié, Échap → seuls les modèles se ferment, pas de confirmation.
- [ ] **Step 5:** `npm run typecheck && npm test && npm run test:e2e` → vert.
- [ ] **Step 6:** Commit `feat(settings): ask before dropping unsaved changes`. Puis vérifier `CLAUDE.md` (mentionne `Réglages → « Tester la PR »` et l'écran « Modèles de tickets » : toujours vrai) ; commit `docs` seulement si un point a changé.
