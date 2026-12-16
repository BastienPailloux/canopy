# Groupes de worktrees dans la barre latérale

## Intention

La liste des worktrees devient trop longue : certains sont bloqués, d'autres sont de l'exploration reprise « quand j'ai le temps ». L'utilisateur veut les ranger à l'écart dans des groupes qu'il crée lui-même, repliables, reconnaissables (icône, couleur) et ordonnés comme il veut, pour ne garder sous les yeux que ce sur quoi il travaille. On range et on ordonne par glisser-déposer.

## Objectifs

- Groupes libres, nommés par l'utilisateur (« Bloqué », « Exploration »…) : créer, renommer, supprimer.
- Chaque groupe a une **icône** et une **couleur**, choisies dans un jeu fixe.
- Groupes repliables ; l'état replié est mémorisé.
- Glisser-déposer :
  - une ligne de worktree sur un groupe (l'y ranger) ou sur la liste normale (l'en sortir) ;
  - une ligne **à l'intérieur d'un groupe** pour choisir son ordre ;
  - un **en-tête de groupe** pour choisir l'ordre des groupes.
- Équivalent sans souris : clic droit sur une ligne → « Déplacer vers… » ; le glisser-déposer au clavier de `@dnd-kit` (espace, flèches) pour l'ordre.
- Un groupe replié signale ce qui se passe dedans : son en-tête porte la pastille de statut la plus urgente de ses worktrees.
- Groupes mémorisés par dossier ouvert, entre deux lancements.
- Fonctionne en dépôt simple **et** en dossier multi-dépôts.

## Non-objectifs

- Ordre manuel de la liste non groupée : elle garde l'ordre automatique d'aujourd'hui (et ses sections en multi-dépôts).
- Groupes imbriqués ; icônes importées ou emoji ; couleur libre (sélecteur RVB).
- Grouper les worktrees principaux (« Principal », « Espace », main d'un dépôt simple).
- Grouper les worktrees orphelins (dossier disparu) : ils restent dans leur bloc actuel.

## Anti-objectifs

- Rater une session qui attend une réponse parce qu'elle est dans un groupe replié.
- Perdre ses groupes (ou leur ordre) parce qu'un scan a échoué ou qu'un dépôt est momentanément illisible.
- Casser le clic sur une ligne (sélection) ou les boutons de ligne (branche, ticket, suppression) à cause du glisser.
- Une couleur illisible sur le fond de la barre latérale (l'app n'a qu'un thème sombre).

## Contraintes

- Le renderer n'accède à rien directement : l'état persistant passe par `window.canopy` et `AppStore` (cf. `CLAUDE.md`).
- Entrées IPC validées côté main (chemins, tailles, forme, valeurs d'icône et de couleur dans leur liste).
- Textes visibles en français, guillemets « ».
- TDD ; E2E Playwright pour le parcours visible.
- Nouvelle dépendance livrée : doit passer `npm audit --omit=dev --audit-level=high` (CI). `.npmrc` garde `legacy-peer-deps=true`.

## Approches

- **1. Glisser-déposer HTML5 natif** (`draggable`, `dragover`, `drop`) : aucune dépendance, simulable par Playwright (`dragTo`). Pas d'animation de réorganisation ni de clavier. Suffisant pour ranger dans un groupe, faible pour ordonner une liste.
- **2. `@dnd-kit`** (`@dnd-kit/core` 6.3.1, `@dnd-kit/sortable` 10.0.0, `@dnd-kit/utilities` 3.2.2 ; peer `react >=16.8`, compatible React 19) : listes triables animées (les lignes s'écartent), glisser entre listes, clavier et annonces lecteur d'écran fournis. Une dépendance de plus, ~20 Ko dans le renderer, pur JS (pas de binaire, rien à ajouter à `asarUnpack`).
- **3. Glisser maison sur événements pointeur** : réécrit ce que 1 et 2 fournissent. Écarté.

D'abord retenue : approche 1 (pas de tri manuel prévu). **Choix final de l'utilisateur : approche 2**, dès lors qu'il veut ordonner les groupes et les worktrees dans un groupe : viser une position dans une liste demande l'animation et l'indicateur d'insertion que `@dnd-kit/sortable` fournit.

Stockage : `AppStore` côté main, clé = dossier ouvert (`workspace.root`, même clé que `lastEntries`). `localStorage` écarté : moins durable, invisible du main.

## Décisions de l'utilisateur

- Groupes libres et repliables, glisser-déposer + « Déplacer vers… ».
- **Dossier multi-dépôts : les groupes passent au-dessus des sections automatiques.** Un worktree rangé dans un groupe quitte sa section « Principal » / feature / « Autres ».
- **Les worktrees principaux ne se groupent pas** : le worktree principal en dépôt simple, et en multi-dépôts les entrées `group: 'main'` et `'space'`, restent fixes et toujours visibles. Ni glissables, ni « Déplacer vers… » ; `moveTo` les ignore, et un tel chemin lu sur disque est ignoré à l'affichage.
- **Ordre manuel des groupes et des worktrees dans un groupe.**
- **Icône et couleur par groupe.**
- Approche 2 (`@dnd-kit`).

## Conception

### Modèle partagé (`src/shared/types.ts` ou `src/shared/worktreeGroups.ts`)

```ts
export const GROUP_COLORS = ['gray', 'red', 'orange', 'yellow', 'green', 'teal', 'blue', 'purple'] as const
export const GROUP_ICONS = ['folder', 'pause', 'lock', 'flask', 'lightbulb', 'bug', 'star', 'flag',
  'clock', 'rocket', 'eye', 'bookmark', 'inbox', 'archive', 'tag', 'heart'] as const
export type GroupColor = typeof GROUP_COLORS[number]
export type GroupIcon = typeof GROUP_ICONS[number]

export interface WorktreeGroup {
  id: string          // généré côté renderer (crypto.randomUUID())
  name: string        // 1 à 60 caractères après trim, unique (insensible à la casse)
  icon: GroupIcon     // défaut 'folder'
  color: GroupColor   // défaut 'gray'
  collapsed: boolean
  paths: string[]     // worktrees du groupe, dans l'ordre choisi
}
export interface WorktreeGroups {
  groups: WorktreeGroup[]   // ordre d'affichage choisi par l'utilisateur
}
```

Un chemin appartient à au plus un groupe (doublon lu sur disque : la première occurrence gagne). Limites : 50 groupes, 2 000 chemins au total par dossier (au-delà : refus côté main).

*(Choix de conception)* Les icônes et couleurs sont des **clés**, pas des valeurs : les SVG vivent dans le renderer et les couleurs sont des jetons CSS (`--group-red`…) réglés pour le thème sombre de l'app, ce qui garantit la lisibilité et permet de changer le dessin sans migrer les données. Une clé inconnue lue sur disque retombe sur le défaut.

### Logique pure (`src/renderer/shell/worktreeGroups.ts`, testée dans `tests/renderer/worktreeGroups.test.ts`)

- `createGroup(g, name)` (ajoutée en fin de liste), `renameGroup`, `setLook(g, id, { icon?, color? })`, `deleteGroup` (ses worktrees redeviennent non groupés), `toggleGroup`.
- `moveTo(g, path, groupId | null, index?)` : retire le chemin de son groupe actuel, l'insère dans le groupe cible à `index` (fin par défaut) ; `null` = le sortir. Sans effet pour un worktree principal.
- `moveGroup(g, id, index)` : réordonne les groupes.
- Noms : trim ; vide → refusé (« Le nom ne peut pas être vide ») ; doublon (insensible à la casse) → refusé (« Un groupe porte déjà ce nom »). Un nom refusé à Entrée laisse le champ ouvert avec ce message ; quitter le champ avec un nom refusé, ou Échap, garde l'ancien nom. Défaut : « Nouveau groupe », puis « Nouveau groupe 2 »…
- `layoutGroups(sections: EntrySection[], g, isMain)` : retire des sections automatiques (`groupEntries`) les entrées rangées dans un groupe (les sections vidées disparaissent), puis ajoute une section par groupe, dans l'ordre des groupes, ses entrées dans l'ordre de `paths`. Un chemin absent du workspace est ignoré à l'affichage (mais gardé, cf. `prune`).
- `groupStatus(statuses)` : statut le plus urgent, ordre `waiting` > `working` > `pr_open` > `idle`.
- `prune(g, known: string[])` : retire les chemins absents de `known`. Appelée **seulement** à l'enregistrement d'une modification, avec `known` = chemins de `workspace.entries`, et jamais quand le scan est incomplet (`failed` non vide ou `truncated`) : un premier scan n'est pas fusionné par `mergeScan`, un dépôt illisible ou au-delà de la limite n'y a donc aucune entrée. Jamais sur simple lecture : un scan raté ne vide pas un groupe ni ne perd son ordre. À la suppression d'un worktree (`RemoveWorktreeDialog` → `forget`), son chemin est retiré explicitement par `moveTo(g, path, null)` : `workspace.entries` le contient encore jusqu'au `sync()`.

### Main

- `AppStore` (`src/main/appStore.ts`) : champ `worktreeGroups: Record<string, WorktreeGroups>`, validé dans `sanitize` (groupe invalide ignoré, icône/couleur inconnue → défaut, chemin non chaîne ou doublon ignoré). Méthodes `worktreeGroups(folder)` (défaut `{ groups: [] }`) et `setWorktreeGroups(folder, g)` (aucun groupe → la clé est supprimée ; dossier absent des récents → ignoré, rien n'est écrit). Même nettoyage que `lastEntries` : dossiers sortis des récents oubliés. À la lecture, une clé qui n'est pas un chemin absolu (dont `__proto__`) est ignorée.
- IPC (`src/main/ipc.ts`) : `workspace:groups` (folder) et `workspace:setGroups` (folder, groups). `assertPath(folder)` et sur chaque chemin, validation de forme, des limites et des clés d'icône/couleur (validation extraite en fonction pure partagée avec `sanitize`, testée). Remplacement complet de l'objet : l'état est petit et un seul renderer l'écrit.
- `CanopyApi` : `worktreeGroups(folder)`, `setWorktreeGroups(folder, groups)` ; preload correspondant.

### Renderer

- État : dans le store `useApp` ou un petit store dédié (au choix du builder), chargé à l'ouverture d'un dossier, écrit par IPC après chaque modification (mise à jour optimiste ; échec d'écriture → message dans la liste, comme `listError`). Une lecture ratée est retentée au prochain changement du workspace du même dossier, le message restant affiché jusqu'à une lecture réussie.
- `WorktreeList` :
  - En-tête : à côté du « + » worktree, un bouton « Nouveau groupe » qui crée le groupe (icône `folder`, couleur `gray`) et ouvre directement son nom en édition. À 50 groupes, ce bouton et « Nouveau groupe… » du menu « Déplacer vers… » sont grisés (« 50 groupes au plus »).
  - Liste non groupée en haut (liste plate en dépôt simple, sections automatiques en multi-dépôts), puis les groupes dans leur ordre.
  - *(Choix de conception)* Dès qu'au moins un groupe existe, la liste non groupée porte un en-tête « Sans groupe » en dépôt simple (en multi-dépôts, les titres de sections jouent ce rôle et « Sans groupe » n'apparaît que si toutes les sections sont vides). Il reste affiché même vide, avec la zone « Glisse un worktree ici » : il y a toujours une cible pour sortir un worktree d'un groupe. `layoutGroups` renvoie donc une section non groupée explicite (`id: 'ungrouped'`), éventuellement vide.
  - En-tête de groupe : poignée de glisser (visible au survol), chevron ▸/▾, icône dans la couleur du groupe, nom, nombre (« Bloqué · 4 »), pastille du statut agrégé (visible replié ou non). Fin trait de couleur à gauche des lignes du groupe. Bouton « … » au survol (et clic droit sur l'en-tête) : « Renommer » (aussi double-clic sur le nom), « Icône et couleur… », « Supprimer le groupe » (sans confirmation : rien n'est détruit, les worktrees retournent dans la liste non groupée).
  - « Icône et couleur… » : petit panneau flottant, grille des 16 icônes et rangée des 8 pastilles de couleur, appliqué au clic, Échap ou clic ailleurs pour fermer.
  - Groupe vide déplié : zone « Glisse un worktree ici ».
  - Libellés de lignes inchangés (`entryLabel` : en multi-dépôts, « dépôt · branche » même dans un groupe).
- Glisser-déposer (`@dnd-kit`) :
  - Un `DndContext` pour la liste. Les groupes forment un `SortableContext` (ordre des groupes, glissés par leur en-tête) ; chaque groupe et la liste non groupée sont des conteneurs droppables, les lignes de chaque groupe un `SortableContext` vertical (schéma « plusieurs conteneurs triables » de `@dnd-kit/sortable`).
  - Lignes glissables : celles des groupes et de la liste non groupée, sauf worktrees principaux, orphelins, et mode rail.
  - Déposer dans un groupe à une position → `moveTo(..., index)`. Venue d'une autre liste, la ligne se place après la ligne survolée si son centre est sous le milieu de celle-ci, avant sinon ; dans sa propre liste, elle prend la place de la ligne survolée. Déposer dans la liste non groupée → `moveTo(..., null)` (la position y est ignorée : ordre automatique). Déposer sur l'en-tête d'un groupe replié → ajouté en fin de groupe, sans le déplier.
  - Capteurs : pointeur avec **seuil d'activation** (quelques pixels) pour qu'un clic simple sélectionne toujours la ligne et que les boutons de ligne (branche, ticket, suppression) ne lancent pas de glisser ; clavier (`sortableKeyboardCoordinates`) pour l'ordre au clavier. Annonces lecteur d'écran traduites en français.
  - `DragOverlay` montrant la ligne ou l'en-tête glissé.
- « Déplacer vers… » : menu flottant **dans le renderer** (aucun menu natif n'existe dans l'app ; il faudrait un aller-retour IPC), ouvert par clic droit sur une ligne groupable. Entrées : chaque groupe avec son icône (celui en cours coché), « Aucun groupe », « Nouveau groupe… ». Ajout en fin du groupe cible.
- Worktree actif dans un groupe replié : le groupe ne se déplie pas tout seul ; son en-tête est marqué actif (même style que `aria-current`).
- Nouveau worktree : arrive non groupé, même au chemin d'un ancien worktree groupé supprimé hors de Canopy (`createWorktree` de `groupStore` et lancements vers un nouveau worktree appellent `forgetPath`).
- ⌃⇥ suit l'ordre affiché (sans groupe, puis chaque groupe) et saute les worktrees des groupes repliés, sauf le worktree actif.
- Mode rail (barre repliée) : groupes dépliés affichés à la suite, séparés par un trait de leur couleur ; un groupe replié devient un seul bouton (son icône dans sa couleur + pastille agrégée) qui le déplie au clic (et enregistre l'état déplié). Pas de glisser-déposer en rail.

### Tests

- Vitest :
  - `tests/renderer/worktreeGroups.test.ts` : opérations (dont `moveTo` avec index, entre groupes, vers `null`, worktree principal ignoré ; `moveGroup`), noms, `setLook`, `layoutGroups` (dépôt simple, multi-dépôts avec section vidée, ordre de `paths`, chemin inconnu), `groupStatus`, `prune`.
  - `tests/main/appStore.test.ts` : `sanitize` des groupes (valeurs invalides, clés d'icône/couleur inconnues, doublons de chemins), set/get, suppression à vide.
  - Validation IPC (fonction pure partagée) : limites, formes, clés.
- Playwright (`tests/e2e/worktreeGroups.spec.ts`) :
  - créer un groupe et le nommer ; choisir icône et couleur ;
  - glisser un worktree dedans, puis un second, puis réordonner les deux ; réordonner deux groupes. `@dnd-kit` écoute les événements pointeur, pas le drag HTML5 : utiliser `page.mouse.down/move/up` avec plusieurs `steps` (au-delà du seuil d'activation), pas `locator.dragTo` ;
  - replier → lignes cachées, compteur, icône et pastille visibles ;
  - « Déplacer vers… » → « Aucun groupe » ;
  - relancer l'app → groupes, ordre, icône, couleur et état replié conservés ;
  - supprimer le groupe → worktrees revenus ;
  - dossier multi-dépôts → l'entrée quitte sa section automatique ; une entrée « Principal » n'est pas glissable.

## Laissé au builder

- Store dédié ou extension de `useApp`.
- Dessin des 16 icônes (SVG inline, même trait que les icônes existantes de `WorktreeList.tsx`) et valeurs des 8 jetons de couleur.
- Style des en-têtes, de l'indicateur d'insertion, du panneau icône/couleur et des menus flottants, dans l'esprit de `.wt-section`.
- Découpage de `WorktreeList.tsx` en sous-composants (`GroupHeader`, `GroupLookPicker`, `MoveMenu`…).
