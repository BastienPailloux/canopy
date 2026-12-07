# Tri et recherche dans l'écran Tickets

## Intention

Dans l'écran Tickets, retrouver vite un ticket et voir d'abord ceux qui comptent : trier les tickets à l'intérieur de chaque section de statut, et chercher avec ⌘F.

## Objectifs

- Trier les lignes **à l'intérieur** de chaque section (En cours, En revue, À faire, Backlog, Terminé), sections et filtre de statut inchangés.
- Deux façons de choisir le tri, qui pilotent le même état :
  - un menu « Trier par » + bouton de sens (↓/↑) dans l'en-tête ;
  - une ligne d'en-têtes de colonnes cliquables au-dessus de la liste (clic = trier par cette colonne, second clic = inverser le sens, flèche sur la colonne active).
- Critères : **Priorité**, **Mise à jour**, **Identifiant**, **Titre**.
- ⌘F sur l'écran Tickets met le focus dans le champ de recherche (et sélectionne son texte) ; Échap dans le champ le vide.
- Champ de recherche toujours affiché, Linear connecté ou non.
- La recherche porte sur titre, identifiant et labels (insensible à la casse et aux accents, comme aujourd'hui).

## Non-objectifs

- Tri par cycle : Linear ne renvoie que `cycleId`, il faudrait `list_cycles` par équipe, forme de réponse jamais capturée. Plus tard.
- Recherche dans la description (pas dans les lignes de la liste aujourd'hui).
- Regroupement autre que par statut.

## Anti-objectifs

- Casser ⌘F ailleurs (recherche Monaco dans Code, terminal) : le raccourci n'existe que pendant que l'écran Tickets est monté.
- Une liste qui « saute » à chaque refresh Linear : le tri est stable (départage par identifiant).

## Approches

- **A. Menu « Trier par »** : simple, aucun changement de mise en page.
- **B. En-têtes de colonnes cliquables** : plus direct, exige des lignes alignées en colonnes (grille CSS).
- Choix de l'utilisateur : **A et B ensemble**, sur un même état de tri.

## Conception

### Modèle (`src/renderer/tickets/listModel.ts`, testé dans `tests/renderer/listModel.test.ts`)

- `Row` gagne `updated: string` (ISO) : `ticket.updated` pour un local, `issue.updatedAt` pour Linear.
- `type SortKey = 'priority' | 'updated' | 'id' | 'title'`, `interface Sort { key: SortKey; dir: 'asc' | 'desc' }`.
- `sortRows(rows, sort): Row[]` pure :
  - priorité : rang Urgente > Haute > Moyenne > Basse > Aucune ; « desc » = plus urgente d'abord ; « Aucune » reste en dernier dans les deux sens (comme Linear) ;
  - mise à jour : date ; « desc » = plus récente d'abord ;
  - identifiant : préfixe alphabétique puis numéro numériquement (`CAN-2` avant `CAN-10`) ;
  - titre : `localeCompare` français, insensible à la casse/accents ;
  - égalité : départage par identifiant (stable, indépendant de la source).
- `groupRows` inchangé : appliqué après `sortRows`, il garde l'ordre dans chaque section.
- `filterRows` : la requête matche aussi les labels.
- Sens par défaut quand on choisit une colonne : priorité et mise à jour → desc ; identifiant et titre → asc.
- **Tri par défaut : Priorité, desc** (choix de conception : le plus utile au quotidien).

### Préférence (`src/renderer/tickets/sortPreference.ts`)

Comme `sessions/modePreference.ts` : `localStorage` `canopy.ticketSort`, lecture validée, try/catch, défaut si absent ou invalide.

### Écran (`TicketsScreen.tsx`, `tickets.css`)

- En-tête : menu `<select aria-label="Trier par">` + bouton sens (`aria-label` « Ordre croissant » / « Ordre décroissant »), toujours visibles ; champ « Rechercher… » sorti du bloc réservé à Linear.
- Lignes en grille CSS : `ID | Titre (+ parent, labels, statut Linear, « non envoyé », badge source) | Priorité | Mise à jour | Action`. Une ligne d'en-têtes (`role="columnheader"`, boutons, `aria-sort`) en haut de la liste avec les mêmes colonnes.
- Colonne « Mise à jour » : date courte en français (`7 déc.`, avec l'année si différente de l'année en cours), date complète en `title`.
- ⌘F : écouteur `keydown` sur `window` monté par `TicketsScreen` (même motif que ⌘⇧F dans `CodeScreen`), ignoré si une modale est ouverte (`[aria-modal="true"]`) ou si l'éditeur de ticket est ouvert.

### Tests

- Vitest : `sortRows` (chaque clé, sens, « Aucune » en dernier, départage, ids numériques), `filterRows` sur labels, préférence (valeur invalide → défaut).
- Playwright (`tests/e2e/tickets.spec.ts`) : changer le tri par le menu et par un en-tête change l'ordre ; ⌘F donne le focus au champ et filtre ; recherche visible sans Linear. Adapter les specs existants qui supposaient l'ordre de fichier.

## Laissé au constructeur

- Largeurs exactes des colonnes et rendu étroit.
- Libellés précis des options du menu.
