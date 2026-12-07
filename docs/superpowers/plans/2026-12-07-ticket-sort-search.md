# Tri et recherche des tickets — plan d'implémentation

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Trier les tickets à l'intérieur de chaque section de statut (menu + en-têtes de colonnes cliquables) et chercher avec ⌘F, champ de recherche toujours visible.

**Architecture:** Logique pure dans `src/renderer/tickets/listModel.ts` (`sortRows`, `shortDate`, labels dans `filterRows`) ; préférence de tri en `localStorage` (`sortPreference.ts`, motif de `sessions/modePreference.ts`) ; `TicketsScreen.tsx` passe les lignes en grille CSS avec une ligne d'en-têtes et branche ⌘F par un écouteur `window` monté avec l'écran. Aucun changement main/IPC.

**Tech Stack:** React 19, TypeScript strict, Vitest, Playwright (Electron).

**Spec:** `docs/superpowers/specs/2026-12-07-ticket-sort-search-design.md`

## Global Constraints

- Code, identifiants, commentaires en anglais ; tout texte visible en français, guillemets « ».
- Style : 2 espaces, quotes simples, pas de point-virgule.
- TDD : test qui échoue d'abord.
- Critères de tri : `priority`, `updated`, `id`, `title`. Pas de cycle.
- Tri par défaut : `{ key: 'priority', dir: 'desc' }`.
- Sens par défaut au choix d'une colonne : `priority`/`updated` → `desc` ; `id`/`title` → `asc`.
- « Aucune » priorité toujours en dernier, dans les deux sens.
- Égalité : départage par identifiant croissant, quel que soit le sens.
- Clé `localStorage` : `canopy.ticketSort`.
- Fin : `npm run typecheck && npm test && npm run test:e2e` verts.

## Review Focus

- Identifiants de préfixes différents ou sans numéro (`CAN-2`, `REP-10`, `X`) : ordre total et déterministe, jamais d'exception → test dans Task 1.
- `updated` vide ou invalide : la ligne se trie comme la plus ancienne, `shortDate` rend `''` → tests dans Task 1.
- `localStorage` qui lève ou contient du JSON invalide / une clé inconnue : défaut, pas de crash → test dans Task 2.
- ⌘F pendant qu'une modale est ouverte (`[aria-modal="true"]`, ex. ⇧⌘T) : ne vole pas le focus → garde dans Task 4, vérifiée à la revue.
- Sans Linear : la recherche filtre vraiment (aujourd'hui la requête est remise à `''` hors Linear) → e2e Task 4.

---

### Task 1: Modèle — `updated`, `sortRows`, `shortDate`, recherche sur labels

**Files:**
- Modify: `src/renderer/tickets/listModel.ts`
- Test: `tests/renderer/listModel.test.ts`

**Interfaces:**
- Produces:
  - `Row.updated: string` (ISO ; `ticket.updated` en local, `issue.updatedAt` pour Linear)
  - `export type SortKey = 'priority' | 'updated' | 'id' | 'title'`
  - `export interface Sort { key: SortKey; dir: 'asc' | 'desc' }`
  - `export const DEFAULT_SORT: Sort = { key: 'priority', dir: 'desc' }`
  - `export const SORT_LABEL: Record<SortKey, string> = { priority: 'Priorité', updated: 'Mise à jour', id: 'Identifiant', title: 'Titre' }`
  - `export const SORT_KEYS: SortKey[] = ['priority', 'updated', 'id', 'title']`
  - `export function defaultDir(key: SortKey): Sort['dir']`
  - `export function sortRows(rows: Row[], sort: Sort): Row[]` (nouvelle liste, entrée non modifiée)
  - `export function shortDate(iso: string, now: Date): string`

- [ ] **Step 1: Tests qui échouent** — adapter les helpers `local`/`issue` du test pour accepter `updated`/`labels` ; ajouter :

```ts
describe('sortRows', () => {
  const rows = mergeRows([
    local('REP-10', 'beta', 'low'), local('REP-2', 'Alpha', 'urgent'), local('REP-3', 'émile', 'none'), local('REP-1', 'delta', 'high')
  ], [], new Set())
  const ids = (s: Sort) => sortRows(rows, s).map((r) => r.id)
  it('priority desc: most urgent first, none last', () => expect(ids({ key: 'priority', dir: 'desc' })).toEqual(['REP-2', 'REP-1', 'REP-10', 'REP-3']))
  it('priority asc: least urgent first, none still last', () => expect(ids({ key: 'priority', dir: 'asc' })).toEqual(['REP-10', 'REP-1', 'REP-2', 'REP-3']))
  it('id compares the number numerically', () => expect(ids({ key: 'id', dir: 'asc' })).toEqual(['REP-1', 'REP-2', 'REP-3', 'REP-10']))
  it('id desc', () => expect(ids({ key: 'id', dir: 'desc' })).toEqual(['REP-10', 'REP-3', 'REP-2', 'REP-1']))
  it('title ignores case and accents', () => expect(ids({ key: 'title', dir: 'asc' })).toEqual(['REP-2', 'REP-10', 'REP-1', 'REP-3']))
  it('ties break by id ascending whatever the direction', () => {
    const same = mergeRows([local('A-3'), local('A-1'), local('A-2')], [], new Set())
    expect(sortRows(same, { key: 'priority', dir: 'desc' }).map((r) => r.id)).toEqual(['A-1', 'A-2', 'A-3'])
    expect(sortRows(same, { key: 'priority', dir: 'asc' }).map((r) => r.id)).toEqual(['A-1', 'A-2', 'A-3'])
  })
  it('updated desc: most recent first, empty or invalid dates last', () => { /* rows updated '2026-12-01T…', '', '2026-12-05T…', 'nope' → expect order: 05, 01, then '' and 'nope' by id */ })
  it('mixed prefixes and ids without a number give a total order', () => { /* 'B-1', 'A-10', 'X', 'A-9' asc → ['A-9', 'A-10', 'B-1', 'X'] */ })
  it('does not mutate its input', () => { const before = rows.map((r) => r.id); sortRows(rows, DEFAULT_SORT); expect(rows.map((r) => r.id)).toEqual(before) })
  it('keeps the order inside each group', () => { /* groupRows(sortRows(...)) : in each group, ids follow the sorted order */ })
})
describe('mergeRows updated', () => {
  it('takes ticket.updated and issue.updatedAt', () => { /* expect rows[0].updated / rows[1].updated */ })
})
describe('filterRows labels', () => {
  it('matches a label, ignoring case and accents', () => { /* local with labels ['Sécurité'], query 'securite' → kept; query 'zzz' → none */ })
})
describe('shortDate', () => {
  const now = new Date('2026-12-07T10:00:00Z')
  it('same year: day and short month', () => expect(shortDate('2026-12-07T09:00:00Z', now)).toBe('7 déc.'))
  it('other year: with the year', () => expect(shortDate('2025-03-02T09:00:00Z', now)).toBe('2 mars 2025'))
  it('empty or invalid: empty string', () => { expect(shortDate('', now)).toBe(''); expect(shortDate('nope', now)).toBe('') })
})
describe('defaultDir', () => {
  it('desc for priority and updated, asc for id and title', () => { /* 4 expects */ })
})
```

Les tests dont le corps est en commentaire s'écrivent avec les valeurs indiquées.

- [ ] **Step 2: Lancer** `npx vitest run tests/renderer/listModel.test.ts` — attendu : FAIL (`sortRows` / `shortDate` non exportés).

- [ ] **Step 3: Implémenter** dans `listModel.ts` :
  - `updated` dans les deux branches de `mergeRows`.
  - `sortRows` : `[...rows].sort(cmp)` où `cmp` = comparaison de la clé (inversée si `desc`), puis `compareIds(a.id, b.id)` non inversée.
    - priority : rang `urgent 0 … low 3` ; `none` traité à part : toujours après les autres, avant d'appliquer le sens.
    - updated : `Date.parse` ; `NaN` toujours en dernier (comme `none`).
    - id : `compareIds` — `/^(.*?)-(\d+)$/` ; si les deux matchent, préfixe (`localeCompare`) puis nombre ; sinon `a.localeCompare(b, 'fr', { numeric: true })`.
    - title : `a.localeCompare(b, 'fr', { sensitivity: 'base' })`.
  - `filterRows` : ajoute `r.labels.some((l) => fold(l).includes(q))`.
  - `shortDate` : `Intl.DateTimeFormat('fr-FR', { day: 'numeric', month: 'short', year?: 'numeric' })` selon l'année (locale, comparée à `now.getFullYear()`), `''` si `Date.parse` donne `NaN`. Si la sortie Intl diffère des tests (ex. espace insécable), ajuster le test à la sortie réelle de Node et le noter.

- [ ] **Step 4: Lancer** `npx vitest run tests/renderer/listModel.test.ts` — PASS.

- [ ] **Step 5: Commit**

```bash
git add src/renderer/tickets/listModel.ts tests/renderer/listModel.test.ts
git commit -m "feat(tickets): sort ticket rows and search their labels"
```

---

### Task 2: Préférence de tri

**Files:**
- Create: `src/renderer/tickets/sortPreference.ts`
- Test: `tests/renderer/sortPreference.test.ts`

**Interfaces:**
- Consumes: `Sort`, `SortKey`, `SORT_KEYS`, `DEFAULT_SORT` (Task 1)
- Produces: `export function preferredSort(): Sort`, `export function rememberSort(s: Sort): void`

- [ ] **Step 1: Tests qui échouent** (stub `localStorage` comme `tests/renderer/modePreference.test.ts`) :
  - `preferredSort()` sans rien → `DEFAULT_SORT`
  - `rememberSort({ key: 'title', dir: 'asc' })` puis `preferredSort()` → `{ key: 'title', dir: 'asc' }`
  - valeur stockée `'{'`, `'{"key":"cycle","dir":"asc"}'`, `'{"key":"id","dir":"up"}'` → `DEFAULT_SORT`
  - `getItem`/`setItem` qui lèvent → `preferredSort()` rend `DEFAULT_SORT`, `rememberSort` ne lève pas

- [ ] **Step 2: Lancer** `npx vitest run tests/renderer/sortPreference.test.ts` — FAIL (module absent).

- [ ] **Step 3: Implémenter** : JSON dans `canopy.ticketSort`, validation `SORT_KEYS.includes(key) && (dir === 'asc' || dir === 'desc')`, try/catch partout.

- [ ] **Step 4: Lancer** le test — PASS.

- [ ] **Step 5: Commit** `feat(tickets): remember the ticket sort` (avec les deux fichiers).

---

### Task 3: Écran — menu de tri, colonnes cliquables, grille

**Files:**
- Modify: `src/renderer/tickets/TicketsScreen.tsx`, `src/renderer/tickets/tickets.css`
- Test: `tests/e2e/tickets.spec.ts`

**Interfaces:**
- Consumes: `sortRows`, `shortDate`, `Sort`, `SortKey`, `SORT_KEYS`, `SORT_LABEL`, `defaultDir` (Task 1) ; `preferredSort`, `rememberSort` (Task 2)

- [ ] **Step 1: Test e2e qui échoue** — `test('sort tickets by menu and by column header')` :
  - créer via `window.canopy.createTicket` trois tickets backlog : « Bravo » priorité `low`, « Alpha » `urgent`, « Charlie » `none` (→ REP-1, REP-2, REP-3).
  - helper `order = () => page.locator('.ticket-row').evaluateAll((els) => els.map((e) => e.getAttribute('data-testid')))`.
  - défaut : `['ticket-REP-2', 'ticket-REP-1', 'ticket-REP-3']`.
  - `page.getByLabel('Trier par').selectOption('title')` → `['ticket-REP-2', 'ticket-REP-1', 'ticket-REP-3']` (Alpha, Bravo, Charlie) ; clic `getByRole('button', { name: 'Ordre croissant' })` (le bouton porte le sens actuel) → ordre inverse `REP-3, REP-1, REP-2`.
  - clic en-tête `getByRole('columnheader', { name: /Identifiant/ })` → `REP-1, REP-2, REP-3`, `aria-sort="ascending"` ; second clic → `REP-3, REP-2, REP-1`, `aria-sort="descending"` ; le menu affiche alors `id`.
  - relancer l'app (`closeApp` + `launch`) : le tri `id` desc est conservé.

- [ ] **Step 2: Lancer** `npm run build && npx playwright test tests/e2e/tickets.spec.ts -g "sort tickets"` — FAIL (pas de « Trier par »).

- [ ] **Step 3: Implémenter** :
  - état `const [sort, setSort] = useState<Sort>(preferredSort)` ; `const choose = (s: Sort) => { setSort(s); rememberSort(s) }`.
  - `groups = groupRows(sortRows(rows, sort))`.
  - En-tête (toujours visible, à côté des filtres) : `<select aria-label="Trier par">` sur `SORT_KEYS`/`SORT_LABEL` (changement → `{ key, dir: defaultDir(key) }`) + bouton sens, `aria-label` = « Ordre croissant » si `asc` sinon « Ordre décroissant », clic inverse `dir`, glyphe ↑/↓.
  - Ligne d'en-têtes en tête de `.tickets-list` (`role="row"`, classe `ticket-columns`) : cellules `role="columnheader"` contenant un bouton pour Identifiant, Titre, Priorité, Mise à jour ; `aria-sort` sur la colonne active (`ascending`/`descending`), `none` ailleurs ; clic : même clé → inverser, autre clé → `{ key, dir: defaultDir(key) }` ; cellule vide pour la colonne action.
  - `Row` : `display: grid` partagé avec `.ticket-columns` via une variable CSS `--ticket-cols: 72px minmax(0, 1fr) 84px 88px auto` sur `.tickets-list`. Titre + parent + chips (statusName, labels, non envoyé, badge source) dans la cellule titre ; priorité dans sa cellule (vide si `none`) ; `<span className="ticket-updated" title={date complète fr}>{shortDate(row.updated, now)}</span>`.
  - Retirer le flex de `.ticket-row` au profit de la grille ; garder hauteurs, couleurs, focus existants.

- [ ] **Step 4: Lancer** le test — PASS ; puis `npx playwright test tests/e2e/tickets.spec.ts tests/e2e/linear.spec.ts` — PASS (adapter tout test qui supposait l'ordre de fichier en le disant dans le commit).

- [ ] **Step 5: Commit** `feat(tickets): sort tickets from a menu or a column header`.

---

### Task 4: Recherche toujours visible et ⌘F

**Files:**
- Modify: `src/renderer/tickets/TicketsScreen.tsx`, `src/renderer/tickets/tickets.css`
- Test: `tests/e2e/tickets.spec.ts`

**Interfaces:**
- Consumes: `filterRows` (Task 1, labels inclus)

- [ ] **Step 1: Test e2e qui échoue** — `test('search tickets with cmd+F, without Linear')` :
  - deux tickets : « Corriger le login » labels `['auth']`, « Page d’accueil ».
  - onglet Tickets, `page.keyboard.press('Meta+f')` → `expect(getByLabel('Rechercher un ticket')).toBeFocused()`.
  - `keyboard.type('accueil')` → REP-2 visible, REP-1 `toHaveCount(0)`.
  - `fill('AUTH')` → REP-1 visible seul (label).
  - `keyboard.press('Escape')` → champ vide, les deux visibles.
  - ouvrir ⇧⌘T via le clic menu (`app.evaluate`, cf. `tests/e2e/shortcuts.spec.ts`), `Meta+f` → le champ n'a pas le focus.

  Si `Meta+f` n'atteint pas l'écouteur en E2E (raccourci absent du menu, donc la touche va au renderer), garder `keyboard.press` ; sinon le noter.

- [ ] **Step 2: Lancer** `npm run build && npx playwright test tests/e2e/tickets.spec.ts -g "cmd\\+F"` — FAIL.

- [ ] **Step 3: Implémenter** :
  - champ `<input type="search" aria-label="Rechercher un ticket" placeholder="Rechercher…  ⌘F">` sorti du bloc `linear && …` (le `data-testid="linear-filters"` garde source + priorité) ; `ref` dessus.
  - `filterRows(all, linear ? filters : { ...filters, source: 'all', priority: 'all' })` — la requête n'est plus remise à `''`.
  - `useEffect` : `keydown` sur `window` ; si `e.metaKey && !e.shiftKey && !e.altKey && !e.ctrlKey && e.key.toLowerCase() === 'f'` et pas de `document.querySelector('[aria-modal="true"]')` → `preventDefault`, `focus()` + `select()`. Nettoyage au démontage.
  - `onKeyDown` du champ : `Escape` → `set({ query: '' })`.

- [ ] **Step 4: Lancer** le test, puis `tests/e2e/linear.spec.ts` (« source filter and search ») — PASS.

- [ ] **Step 5: Commit** `feat(tickets): search tickets with cmd+F`.

---

### Task 5: Vérification finale et doc

- [ ] `npm run typecheck && npm test && npm run test:e2e` — tout vert.
- [ ] Ajouter ⌘F (Tickets) à l'aide ⇧⌘H si elle liste des raccourcis propres aux écrans (vérifier `src/shared/shortcuts.ts` / l'écran d'aide ; ne pas l'ajouter au menu, sinon il volerait ⌘F à Monaco).
- [ ] Relire `CLAUDE.md` ; si rien n'est à changer, ne rien committer. Committer la spec et le plan : `docs(tickets): ticket sort and search design and plan`.
