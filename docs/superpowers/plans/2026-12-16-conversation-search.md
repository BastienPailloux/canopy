# Recherche dans la conversation — plan d'implémentation

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** ⌘F dans Sessions ouvre une barre qui cherche dans les messages de la conversation, compte, navigue et surligne.

**Architecture:** Logique pure dans `src/renderer/sessions/conversationSearch.ts` (pliage casse/accents avec table d'origine, occurrences par ligne, positionnement dans les nœuds texte). `Conversation.tsx` tient l'état, défile via le virtualiseur et alimente `CSS.highlights` à partir des lignes montées. Barre dans `ConversationSearch.tsx`.

**Tech Stack:** React 19, `@tanstack/react-virtual`, CSS Custom Highlight API (Electron 45), Vitest, Playwright.

**Spec:** `docs/superpowers/specs/2026-12-16-conversation-search-design.md`

## Global Constraints

- Texte UI en français : « Rechercher dans la conversation », « Aucun résultat », « n / N », « Précédent », « Suivant », « Fermer la recherche ».
- Seuls les items `user` et `assistant` sont cherchés.
- ⌘F : écouteur `keydown` sur `window` monté avec `Conversation`, ignoré si `[aria-modal="true"]` existe ; pas d'entrée de menu.
- Highlights nommés `conversation-match` et `conversation-match-current`.

## Review Focus

- Texte décomposé (NFD déjà présent) ou combinant : les offsets surlignés doivent rester sur les bons caractères → test `foldWithMap` sur `'été'`.
- Occurrence à cheval sur deux nœuds texte (`**gras**` puis texte normal) → test `locate` aux frontières.
- Transcript qui grandit pendant la recherche (session qui stream) : l'occurrence courante reste bornée (`Math.min`) et la barre ne relance pas le suivi du bas.
- Requête vide ou d'espaces : aucune occurrence, compteur masqué → test `findMatches(items, '  ')`.
- Fermeture : highlights vidés, `following` reste tel quel (pas de saut au bas forcé) → vérifié en E2E.

---

### Task 1: Logique pure

**Files:**
- Create: `src/renderer/sessions/conversationSearch.ts`
- Test: `tests/renderer/conversationSearch.test.ts`

**Interfaces — Produces:**
- `foldWithMap(text: string): { folded: string; origin: number[] }` — `origin[i]` index d'origine du caractère plié `i`, `origin[folded.length] === text.length`.
- `matchRanges(text: string, query: string): [number, number][]` — plages d'origine, sans chevauchement, `[]` si requête vide après `trim`.
- `interface ConversationMatch { index: number; nth: number }`
- `findMatches(items: TranscriptItem[], query: string): ConversationMatch[]`
- `locate(lengths: number[], offset: number): [number, number]` — nœud et offset local ; une fin exactement à une frontière reste dans le nœud précédent.

- [ ] Tests : `matchRanges('Réponse REPONSE', 'reponse')` → `[[0,7],[8,15]]` ; `matchRanges('été', 'ete')` → `[[0,4]]` ; `matchRanges('aaaa','aa')` → `[[0,2],[2,4]]` ; `findMatches` ignore `tool` et `notice`, numérote `nth` par ligne, `'  '` → `[]` ; `locate([3,4], 3)` → `[0,3]`, `locate([3,4], 4)` → `[1,1]`.
- [ ] Voir échouer, implémenter (pliage caractère par caractère : `normalize('NFD')`, retrait `[̀-ͯ]`, `toLowerCase`), voir passer.

### Task 2: Barre, ⌘F, surlignage, aide, E2E

**Files:**
- Create: `src/renderer/sessions/ConversationSearch.tsx`
- Modify: `src/renderer/sessions/Conversation.tsx`, `src/renderer/sessions/sessions.css`, `src/renderer/shell/ShortcutHelp.tsx`
- Test: `tests/e2e/sessions.spec.ts`

- [ ] E2E `⌘F searches the whole conversation, wraps, and Escape closes` : `send('long')`, attendre « Réponse 400 », `Meta+f`, taper `reponse 5` → compteur `11 / 11`, `CSS.highlights.get('conversation-match-current').size === 1` ; ↵ → `1 / 11` et « Réponse 5 » dans le viewport ; ⇧↵ → `11 / 11` ; Échap → barre absente, `CSS.highlights.has('conversation-match')` faux, focus sur le compositeur.
- [ ] Voir échouer, implémenter :
  - `ConversationSearch` props `{ query; onQuery; position: string | null; onStep(delta: 1 | -1); onClose }`, champ `aria-label="Rechercher dans la conversation"`, compteur `data-testid="conversation-search-count"`.
  - `Conversation` : état `search: { query: string; current: number } | null` ; matches `useMemo(findMatches)` ; changement de requête → `current = matches.length - 1` ; navigation → `following.current = false`, `scrollToIndex(index, { align: 'center' })` ; effet après rendu (sans dépendances) qui reconstruit les deux highlights depuis `[data-index]` montés ; nettoyage à la fermeture/démontage ; Échap → `document.getElementById('composer')?.focus()`.
  - CSS : barre absolue en haut à droite (`position: sticky` dans `.conversation`), `::highlight(conversation-match)` et `::highlight(conversation-match-current)` avec les tokens du thème.
  - Aide : `{ keys: '⌘F', label: 'Rechercher dans la conversation (Sessions)' }` dans « Saisie et recherche ».
- [ ] `npm run typecheck && npm test && npm run test:e2e`, commit `feat(sessions): search the conversation with cmd+f`.
