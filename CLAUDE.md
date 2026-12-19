# CLAUDE.md

Guide pour Claude Code (et tout contributeur) dans ce dépôt.

## Le projet

Canopy est une application Mac (Electron, Apple Silicon) qui remplace l'IDE pour un « product builder » : on passe de l'idée à la PR en pilotant Claude Code plutôt qu'en écrivant le code à la main. Une seule fenêtre réunit worktrees git, sessions Claude (via `@anthropic-ai/claude-agent-sdk`), code avec diff vs la branche de base, terminal et tickets.

Conception de référence : `docs/superpowers/specs/2026-11-07-canopy-design.md`. Plans d'implémentation : `docs/superpowers/plans/`. Publication : `docs/release.md`.

## Commandes

```sh
npm install          # postinstall : electron-rebuild de node-pty
npm run dev          # app en dev (electron-vite, hot reload du renderer)
npm run typecheck    # tsc --noEmit sur src, tests, scripts
npm test             # tests unitaires Vitest (tests/main, tests/shared, tests/renderer, tests/scripts)
npm run test:e2e     # build puis Playwright sur l'app Electron (tests/e2e)
npm run build        # build electron-vite vers out/
```

Un seul test : `npx vitest run tests/main/quit.test.ts` ou `npx playwright test tests/e2e/sessions.spec.ts`.

Les E2E tournent avec `CANOPY_HIDE_WINDOW=1` par défaut (fenêtre hors écran, sans focus). `CANOPY_HIDE_WINDOW=0` pour la voir. `CANOPY_FAKE_QUERY` remplace le SDK par `src/main/sessions/fakeQuery.ts` : aucun test ne lance de vraie session Claude ; le message `canopy <outil> <json>` fait appeler par la fausse session un outil du serveur `canopy`. `CANOPY_FAKE_ACCOUNT` fait de même pour le compte. `CANOPY_FAKE_LINEAR=tests/fixtures/linear` remplace le serveur MCP Linear par la relecture des réponses capturées (`src/main/linear/replay.ts`, ignoré en build packagé) ; `CANOPY_FAKE_LINEAR_FAIL`, `_LOG` et `_COLLEAGUE` pilotent les pannes, le journal des appels et les modifications d'un collègue dans les E2E. `CANOPY_FAKE_DEPS=tests/fixtures/deps` rejoue de même les réponses OSV/registres (`src/main/deps/replay.ts`, ignoré en build packagé, aucune requête réseau). `CANOPY_FAKE_GH=tests/fixtures/gh/pr.json` remplace `gh` par une PR en mémoire (`src/main/github/fakeGateway.ts`, ignoré en build packagé) ; `CANOPY_FAKE_GH_LOG` journalise les actions, `CANOPY_FAKE_GH_FAIL` (fichier présent) fait échouer chaque appel. `CANOPY_FAKE_CAPTURE` (`1` | `cancel` | `denied` | `noclicks`, ignoré en build packagé) remplace l'écran, les fenêtres de capture, les permissions et l'écouteur de clics par `src/main/capture/fakeBackend.ts` (aucune capture réelle, aucune permission demandée).

`.npmrc` impose `legacy-peer-deps=true` : ne pas le retirer.

## Architecture

```
src/
  main/       process principal Electron (Node) : git, sessions Claude, terminaux (node-pty),
              LSP TypeScript, recherche (ripgrep), tickets, dépendances, mises à jour, menu, CLI
  preload/    pont contextBridge : expose `window.canopy` (type CanopyApi)
  renderer/   UI React 19 + Zustand, organisée par écran (sessions, code, pr, terminal, tickets, mockups, deps, shell, update)
  shared/     types et contrats partagés main/renderer (aucune dépendance Electron ni DOM)
tests/        miroir de src : main/, renderer/, scripts/, e2e/, helpers/
scripts/release/  calcul de version et notes de release (exécuté en CI)
scripts/ci/       vérifications de CI (titre de PR conventionnel)
.github/          workflows ci, pr-title, codeql, release ; dependabot
build/        icônes, entitlements, CLI `canopy` (shell script copié dans le bundle)
```

- **IPC** : le contrat est dans `src/shared/api.ts` (`CanopyApi`). Ajouter une méthode = la déclarer dans `api.ts`, l'exposer dans `src/preload/index.ts` (`ipcRenderer.invoke('domaine:action', …)`), la gérer dans `src/main/ipc.ts` (ou dans le module `*Ipc.ts` du domaine, comme `tickets/ticketIpc.ts` et `linear/linearIpc.ts`). Les événements main → renderer passent par le canal unique `canopy:event` (`broadcast`).
- **Raccourcis clavier** : une seule table dans `src/shared/shortcuts.ts` alimente le menu de l'app (accélérateurs, entrées grisées) et l'aide ⇧⌘H. Un raccourci est une entrée de menu (prioritaire sur Monaco et xterm), diffusée en `menu:shortcut` et exécutée par `runShortcut` (`renderer/shell/shortcuts.ts`). En E2E, les touches Playwright n'atteignent pas le menu macOS : cliquer l'entrée via `app.evaluate` (cf. `tests/e2e/shortcuts.spec.ts`).
- **Renderer** : jamais d'accès Node direct, tout passe par `window.canopy`. L'état vit dans des stores Zustand par domaine (`sessionStore`, `terminalStore`, `ticketStore`…).
- **Binaires natifs** (SDK Claude, node-pty, ripgrep, serveur LSP) sont en `asarUnpack` dans `electron-builder.yml`. Toute nouvelle dépendance qui spawn un binaire doit y être ajoutée, sinon elle casse uniquement en build packagé. Le helper Swift `canopy-clicks` (souris seule) n'est pas dans l'asar : il part en `extraResources` et sa signature passe par `mac.binaries`, sinon la notarisation échoue.
- **Worktrees** : créés par défaut sous `<repo>/.worktrees/` (ignoré par git). `.canopy/config.json` décrit le setup et les services lancés par « Tester la PR » ; le port est fourni via `PORT`. Un réglage par dépôt (Réglages → « Tester la PR », `launchConfigs` de `AppStore`, `src/main/terminal/launchConfig.ts`) remplace ce fichier quand il existe et, saisi par l'utilisateur, ne demande pas d'approbation.
- **Réglages** : dialogue à barre latérale (`src/renderer/shell/Settings.tsx`), pages « Application » (Compte Claude, Linear, Dépôts approuvés, Workflows) puis du dépôt ouvert (Tickets, Tester la PR), une par fichier dans `shell/settings/` (liste et garde de sortie dans `pages.ts`). Chaque page a son « Enregistrer » et signale ses modifications (`onDirtyChange`) ; changer de page ou fermer avec des modifications en attente demande confirmation. « Tester la PR » part du réglage enregistré, sinon du `.canopy/config.json` du checkout principal (`readLaunchSettings`, lu sans approbation et jamais exécuté, avertissement s'il n'est pas approuvé). Spec : `docs/superpowers/specs/2026-12-18-settings-redesign-design.md`.
- **Groupes de worktrees** : l'utilisateur regroupe les worktrees dans la barre latérale (nom, icône, couleur, repliables, ordre manuel). Les groupes sont enregistrés par dossier ouvert dans `AppStore` (`worktreeGroups`, IPC `workspace:groups` / `workspace:setGroups`). Schéma et validation dans `src/shared/worktreeGroups.ts` (`readGroups` tolérant pour le fichier, `parseGroups` strict pour l'IPC) ; opérations pures et mise en page dans `src/renderer/shell/worktreeGroups.ts` ; chargement et enregistrement dans `src/renderer/shell/groupStore.ts`, qui n'écrit jamais tant que le chargement n'a pas réussi et n'élague pas les chemins disparus tant que le scan est incomplet. Glisser-déposer avec `@dnd-kit` (`shell/groupDnd.ts`, ids `row:` / `group:` / `group-body:` / `ungrouped`). Les worktrees principaux ne se groupent jamais. Spec : `docs/superpowers/specs/2026-12-16-worktree-groups-design.md`.
- **Workflows** : prompts nommés des réglages, lancés en un clic. Type, validation et rendu des variables dans `src/shared/workflows.ts` (`parseWorkflow` strict, `readWorkflows` tolérant qui écarte un workflow invalide et garde les autres, `renderWorkflow`). Variables : `{branch}`, `{base}`, `{ticket}`, `{pr}` ; une variable inconnue est refusée à l'enregistrement, une valeur absente (`{pr}` sans PR) fait échouer le lancement sans rien envoyer. Le titre du ticket et l'URL de la PR partent dans des blocs annoncés comme données (comme `pr/prPrompts.ts`). Stockés dans `AppStore` (`workflows`, IPC `workflows:list|save|delete|reorder`), saisis par l'utilisateur donc sans approbation ; « Finaliser le ticket » est créé quand le fichier n'a pas encore la clé (une liste vidée reste vide). Page Réglages → « Workflows » (`shell/settings/WorkflowsPage.tsx`, logique pure dans `workflowModel.ts`) : liste réordonnable, éditeur avec complétion des `/commandes` et `{variables}`, aperçu rendu sur le worktree sélectionné (`workflowContext.ts`, réutilisable au lancement) ; une `/commande` citée absente des sessions du worktree (`promptCommands`/`missingCommands`) donne un avertissement qui ne bloque pas l'enregistrement.
- **Dépendances** : `src/main/deps/` lit les lockfiles (npm, pnpm, yarn, Python, Gemfile) sur la branche de base après un `fetch` durci (config git locale en liste blanche, clones partiels ignorés, `GIT_SSH_COMMAND='ssh -o BatchMode=yes'` : une config ssh qui demande une saisie donne « non rafraîchie »), interroge OSV (`api.osv.dev`) et les registres (`registry.npmjs.org`, `rubygems.org`, `pypi.org`), et tourne en service d'arrière-plan (30 s après le lancement, puis toutes les 6 h ; au réveil, seulement les dépôts en retard). HTTP (`http.ts`) : hôtes en liste blanche, redirections refusées, réponses plafonnées (32 Mo OSV, 64 Mo registres). Caches : lockfiles analysés par blob git (en mémoire, une table par dépôt, libérée quand il quitte la liste), détails des avis OSV (en mémoire, tant que leur `modified` ne change pas), infos de registre dans `userData/deps-registry-cache.json` (6 h, revalidées par ETag), rapports dans `userData/deps-reports.json`. Confidentialité : les dépendances privées ne sont jamais envoyées (sources non-registre, scopes et registres déclarés dans `.npmrc` / `.yarnrc.yml` de la base, du checkout principal même non suivis, de `~`, du rc global pnpm et de `$PREFIX/etc/npmrc`, variables `npm_config_*registry` ; hors base, ces sources ne peuvent que rendre privé ; fichier illisible, lien symbolique ou de plus de 1 Mo = privé). Écran `src/renderer/deps/` (onglet « Dépendances », bandeau, pastille du sélecteur de dépôt). Spec : `docs/superpowers/specs/2026-11-09-dependency-check-design.md`.
- **Capture d'écran** : captures et enregistrements (⌥⇧⌘4 et ⌥⇧⌘5, `src/shared/shortcuts.ts`) joints au compositeur d'une session. Main dans `src/main/capture/` : `captureFlow.ts` (orchestration), `captureIpc.ts`, `clicks.ts` (écouteur de clics), `electronBackend.ts` (écran, fenêtres, permissions), `selectionGuard.ts` (fin unique de la sélection, délai de 60 s), `panelGuard.ts` (panneau d'arrêt prêt sous 10 s, sinon ou s'il tombe, l'enregistrement s'arrête) et `fakeBackend.ts` ; messages des pages validés dans `pageMessages.ts`. Les pages de capture (sélecteur, panneau d'enregistrement, worker d'images clés, `src/renderer/capture/`) ont leur propre preload `src/preload/capture.ts` qui n'expose que `window.captureBridge` sur des canaux `capture-page:*` validés côté main : exception voulue à la voie `api.ts`. Le helper Swift `build/capture/clicks.swift` (souris seule, aucun clavier) est compilé au `postinstall` par `scripts/capture/cli.ts` vers `build/capture/canopy-clicks` (ignoré par git) ; un échec n'arrête pas l'installation, mais la release exige le helper et vérifie sa signature dans l'app packagée. Spec : `docs/superpowers/specs/2026-11-19-screen-capture-design.md`.
- **Tickets** : fichiers Markdown dans `.tickets/` du checkout principal, hors git. Un ticket local peut avoir un `parent` (sous-ticket) et des bloquants `blockedBy` (ids locaux) ; « Bloque » n'est jamais stocké, il se calcule par inversion (`blocksOf`, `src/shared/tickets.ts`). Auto-référence et boucles refusées par `TicketStore` (changements de `blockedBy` sérialisés par dépôt). Un bloquant est levé quand sa branche a une PR ouverte ou mergée (`gh`, `src/main/tickets/blockers.ts`) ou qu'il est `done` ; état de PR illisible = actif. `launchTicket` refuse un ticket bloqué sans `force` (« Lancer quand même ») et le panneau propose d'empiler sur la branche du bloquant dont la PR est ouverte. Les relations Linear `blocks` / `blockedBy` sont lues par `get_issue` (champ `relations`, forme non capturée : parseur tolérant) et affichées en lecture seule. Les modèles de tickets sont dans `.tickets/templates/` (un fichier par modèle, défaut dans `.tickets/config.json`) et se modifient dans l'écran « Modèles de tickets » (Réglages ou lien « Gérer les modèles… » du brouillon) ; le modèle par défaut s'applique aussi à ⇧⌘T et à l'outil MCP `create_ticket` (tickets locaux).
- **PR** : onglet « PR » de la branche du worktree sélectionné (`src/renderer/pr/`), via `gh` uniquement (`src/main/github/`, `execFile`, textes utilisateur par stdin). Le jeton GitHub ne quitte jamais le main. Une PR mergée hors de l'onglet ferme son worktree (`github/mergedWatch.ts`, toutes les 60 s et dès qu'un dépôt est listé, sans dialogue, sessions et terminaux arrêtés ; gardé s'il a du travail local, fichiers ignorés par git compris hors `node_modules`, `dist`… ; les PR mergées depuis l'onglet lui sont laissées). La file « à relire » (`github/reviewQueue.ts`, IPC `pr:reviewQueue`, événement `pr:reviewQueueChanged`) liste les PR ouvertes où l'utilisateur est relecteur demandé ou assigné, tous dépôts confondus (une requête GraphQL `search`), rattachées aux dépôts ouverts par leurs remotes GitHub (`github/remotes.ts`) ; en mémoire, rafraîchie à la demande, toutes les 5 min si la fenêtre a le focus et au réveil. Écran « À relire » (`pr/ReviewScreen.tsx`, ⌘6) ouvert depuis l'entrée au-dessus des worktrees, qui porte la pastille du nombre de PR ; store `pr/reviewStore.ts` (lu au lancement puis suivi par l'événement, worktree local cherché par nom de branche, jamais pour un fork), filtres et libellés purs dans `pr/reviewModel.ts`. Ouvrir une PR dans un worktree (`git/prWorktree.ts`, orchestré par `github/prCheckout.ts`, IPC `pr:openWorktree`) : `fetch` de `refs/pull/<n>/head` durci comme celui des dépendances (`git/fetchGuard.ts` : aucune saisie, config locale en liste blanche et clone partiel refusé sauf dépôt approuvé), depuis le remote qui pointe vers le dépôt de base de la PR (`remoteNameFor`, pas forcément `origin`) ; même dépôt sur sa branche de tête qui suit ce remote, fork sur `pr/<n>-<slug du titre>` sans upstream, marquée par un `pushRemote` absolu sous `/dev/null` qui fait échouer tout push (relatif, il désignerait un dossier que le fork peut livrer, hooks compris) ; une branche `pr/<n>-*` sans ce marqueur n'est jamais reprise ; un worktree déjà sur la branche est réutilisé et seulement avancé en fast-forward (modifications locales ou divergence : rien n'est touché, `outcome` le dit) ; la base de la PR devient la base de la branche quand ce n'est pas celle du dépôt. « Ouvrir » sélectionne le worktree sur l'onglet PR (en ouvrant d'abord son dossier récent si besoin) ; une PR d'un dépôt non ouvert n'a que « Voir sur GitHub ». « Tester » (`testReviewItem`, `pr/reviewStore.ts`) enchaîne en un clic `prOpenWorktree`, sélection du worktree, setup puis services (`runPrTest`, `terminal/terminalStore.ts` : IPC `terminal:resumeServices` qui ne relance que les services arrêtés, setup sauté si un service tourne déjà, sauf si la récupération a apporté de nouveaux commits ; `terminal:waitService` attend que le premier réponde sur son port, échec si un autre processus le tenait au démarrage), ouverture de `http://localhost:<port>` puis onglet PR ; progression et issue dans la ligne (`TestState`, `reviewModel.ts`, gardées en mémoire par PR), un échec montre son terminal (vue Sessions) sans rien supprimer. Le réglage du dépôt passe sans approbation, `.canopy/config.json` de la branche demande l'approbation habituelle ; rien de déclaré ne demande rien et la ligne propose « Configurer Tester la PR » (`openSettings('launch')` de `useApp`). Une PR de fork ou d'un auteur hors de l'équipe (`outsider`, lu de `authorAssociation` : ni OWNER, ni MEMBER, ni COLLABORATOR) affiche un avertissement avant toute commande, une fois par PR et par lancement de l'app. Nettoyage des relectures (`github/reviewCleanup.ts`) : un worktree créé par `pr:openWorktree` (`PrWorktree.newWorktree`, jamais un worktree déjà là) est marqué dans `AppStore` (`reviewWorktrees`) ; à chaque lecture de la file, ceux dont la PR est mergée, fermée ou sortie de la file (`gateway.prState`, `--repo owner/name`) forment `ReviewQueue.done`, affichés dans « Relectures terminées » avec « Supprimer le worktree et arrêter ses services » (dialogue des risques, jamais automatique ; `mergedWatch` ferme toujours seul une PR mergée du même dépôt sur un worktree propre). IPC `pr:removeReviewWorktree` : chemin marqué seulement, retiré du dépôt de la marque, sessions et terminaux arrêtés, ports oubliés (`forgetWorktree`, pour toute suppression), verrou partagé avec `mergedWatch` (`cleanupLock`), branche `pr/<n>-…` d'un fork supprimée si elle porte le marqueur `pushRemote`, puis `refs/canopy/pull/<n>` ; les commits d'un fork comptent depuis ce ref (la base s'il a disparu). Le dialogue de suppression (`worktree:risks`) liste aussi les fichiers ignorés par git qu'elle effacerait (`ignoredWork`). Une suppression d'un worktree marqué, par n'importe quel chemin, rafraîchit la file. Spec : `docs/superpowers/specs/2026-12-19-review-worktree-cleanup-design.md`.
- **MCP `canopy`** (`src/main/mcp/`) : serveur MCP en process (SDK) donné à chaque session : tickets locaux et Linear, sous-tickets, maquettes. Tous ses outils sont autorisés sans demande, la confiance reposant sur l'origine du serveur (`mcpServer.source === 'sdk'`), jamais sur le préfixe du nom d'outil ; les outils d'écriture sont refusés en mode plan (vérifié dans l'outil, le mode étant relu à chaque appel). `update_ticket` ne modifie que les tickets Linear assignés à l'utilisateur et ceux créés dans la même session.
- **Linear** : connecteur dans `src/main/linear/`, uniquement via le serveur MCP officiel (`https://mcp.linear.app/mcp`, OAuth avec enregistrement dynamique, jeton chiffré par `safeStorage`). Les modifications passent par une file sur disque (`linear-pending.json`) et la description part en `patch` : ne jamais envoyer une description complète. Comportement réel du serveur : `tests/fixtures/linear/README.md`.

## Conventions de code

- TypeScript strict, modules ESM, imports relatifs. Pas de linter configuré : suivre le style existant (2 espaces, quotes simples, pas de point-virgule, lignes longues tolérées).
- **Langue** : code, identifiants et commentaires en anglais ; tout texte visible par l'utilisateur (UI, dialogues, CLI, notes de release) en français, avec les guillemets « » comme le texte existant.
- Commentaires courts qui expliquent le **pourquoi** (contrainte, piège, décision), pas le quoi. JSDoc `/** */` sur les fonctions et champs exportés non évidents.
- Préférer des fonctions pures et testables (ex. `createQuitFlow`, `createOpenFolders`) injectées dans `index.ts`, plutôt que de la logique directement liée à Electron.
- Pas d'abstraction spéculative : le minimum qui résout le besoin.
- Sécurité : ne jamais exposer de secret au renderer ; valider chemins, ids et noms de branches reçus par IPC (cf. `tickets`, `repoTrust`) ; spawn avec `execFile` et tableau d'arguments, jamais de chaîne shell.

## Tests

- **TDD obligatoire** : pour toute fonctionnalité ou correction, écrire d'abord le test, le voir échouer pour la bonne raison, puis écrire le code minimal qui le fait passer, puis refactorer. Pas de code de production sans test qui l'a exigé. Pour un bug : un test qui reproduit le bug avant le correctif.
- Toute logique dans `main/`, `shared/` ou `scripts/` a son test Vitest dans le dossier miroir de `tests/` (`tests/shared/` pour `src/shared/`). Les tests git créent de vrais repos temporaires (`tests/helpers/repo.ts`).
- Un parcours utilisateur visible ajoute ou adapte un spec Playwright dans `tests/e2e/` (un worker, timeout 60 s).
- Avant de déclarer un travail terminé : `npm run typecheck && npm test` doivent passer, et `npm run test:e2e` si l'UI ou le main ont changé.
- La CI (`.github/workflows/ci.yml`, `pr-title.yml`, `codeql.yml`) rejoue tout cela sur chaque PR vers `develop`, plus `npm audit --omit=dev --audit-level=high`, la validation du titre de PR et CodeQL. Une dépendance livrée vulnérable bloque le merge : la corriger (mise à jour ou `overrides` dans `package.json`), pas contourner le check. Un `overrides` n'atteint pas une copie vendue dans un paquet : Monaco embarque son DOMPurify, redirigé vers le paquet npm par l'alias de `scripts/build/monacoDompurify.ts` (config renderer d'`electron.vite.config.ts`). Détails : `docs/release.md`, section 4 ter.

## Git et branches

- `develop` : branche d'intégration, cible de toutes les PR. Protégée : pas de push direct ni de force-push, merge par PR en squash uniquement.
- `master` : branche de release. Chaque push sur `master` peut publier une version, après approbation dans l'environment `release`. Force-push et suppression interdits, comme pour les tags `v*` (rulesets, cf. `docs/release.md`).
- Ne jamais lancer ni valider un `git push` vers `master` depuis une session Claude : la livraison reste un geste du mainteneur.
- Branches de travail : `<type>/<sujet-court>` (`feat/add-tickets`, `fix/answer`, `docs/claude-md`, `chore/…`), créées depuis `develop`, idéalement dans un worktree sous `.worktrees/`.
- Ne jamais committer : `out/`, `dist/`, `dist-notes/`, `test-results/`, `.worktrees/`, `.superpowers/`, `.canopy/dev-user-data`, ni `src/shared/releases.json` régénéré par la CI.

## Conventional Commits

Obligatoire : le numéro de version et les notes de release « Quoi de neuf » en sont calculés automatiquement (`scripts/release/versioning.ts`).

Format : `<type>(<scope optionnel>)<! optionnel>: <description>`

| Type | Usage | Effet sur la version |
|---|---|---|
| `feat` | nouvelle fonctionnalité visible | **minor** (section « Nouveautés ») |
| `fix` | correction de bug | **patch** (section « Corrections ») |
| `perf` | amélioration de performance | **patch** (section « Corrections ») |
| `refactor`, `test`, `docs`, `chore`, `build`, `ci`, `style` | le reste | aucune release |
| `!` après le type, ou `BREAKING CHANGE:` dans le corps | rupture de compatibilité | **major** |

Règles :

- Scope = domaine touché, en minuscules : `tickets`, `git`, `sessions`, `code`, `terminal`, `update`, `release`…
- Description à l'impératif, en minuscule, sans point final, en anglais (comme l'historique). Elle apparaît telle quelle (capitalisée) dans les notes de release : la rédiger pour un utilisateur, sans faute de frappe.
- Un commit = un changement cohérent. Corps facultatif pour expliquer le pourquoi.
- Exemples : `feat(tickets): launch a ticket into a new worktree`, `fix(git): start branch without upstream`, `refactor(sessions)!: drop legacy transcript format`.

**Titre de PR** : les PR vers `develop` sont mergées en squash, le titre de la PR devient donc le sujet du commit. Il doit lui aussi être un Conventional Commit, sinon la PR ne compte pas dans le calcul de version (le parseur lit seulement le sujet, le corps ne sert qu'à détecter `BREAKING CHANGE:`). Choisir le type le plus fort de la PR (`feat` si elle contient au moins une fonctionnalité).

## Système de release

Détails et configuration Apple/GitHub : `docs/release.md`. Résumé :

1. Les PR sont mergées dans `develop` (squash, titre conventionnel).
2. Pour livrer, `develop` est mergé dans `master` par **vrai merge ou fast-forward, jamais en squash** (les types des commits seraient perdus).
3. Le push sur `master` déclenche `.github/workflows/release.yml` (macOS, environment `release` avec approbation manuelle du mainteneur, pas de release parallèle) :
   - `scripts/release/cli.ts` lit les commits depuis le dernier tag `v*`, calcule la version suivante (première release : `1.0.0`), génère `dist-notes/notes.md` et `src/shared/releases.json` (historique affiché dans « Quoi de neuf »). Aucun `feat`/`fix`/`perf`/breaking : le workflow finit en vert sans rien publier.
   - typecheck, tests unitaires, injection de la version (`npm version`), build ;
   - packaging electron-builder, signature Developer ID et notarisation Apple (secrets exposés uniquement à cette étape) ;
   - vérification Gatekeeper/staple et smoke test du binaire Claude embarqué ;
   - création du tag `vX.Y.Z` et de la release GitHub (dmg, zip, blockmaps, `latest-mac.yml`).
4. Les apps installées se mettent à jour via `electron-updater` (bandeau « Redémarrer », brouillons et fichiers non enregistrés préservés).

Ne jamais créer de tag ni modifier `version` dans `package.json` à la main : c'est la CI qui s'en charge.

## Workflow attendu de Claude

- Lire le code existant et la spec concernée avant de modifier ; réutiliser les helpers en place.
- Travailler sur une branche dédiée depuis `develop`, jamais directement sur `develop` ou `master`.
- Commits et push uniquement quand c'est demandé.
- Vérifier (typecheck, tests) avant d'annoncer qu'une tâche est terminée, et dire honnêtement ce qui n'a pas été vérifié.
- Appliquer le TDD (cf. « Tests ») : test qui échoue d'abord, code ensuite.
- **Après chaque commit**, vérifier que ce `CLAUDE.md` est toujours à jour (commandes, architecture, conventions, release, workflow). S'il ne l'est plus, le corriger dans un commit `docs` dédié.
