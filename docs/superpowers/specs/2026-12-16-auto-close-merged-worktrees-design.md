# Clôture automatique des worktrees dont la PR est mergée

Date : 2026-12-16. Complète la spec de l'onglet PR (`2026-11-09-pr-tab-design.md`), dont elle lève un non-objectif.

Légende : **[Bastien]** décidé par Bastien, **[Choix conception]** décidé pendant la conception, à relire.

## 1. Intention

Quand une PR est mergée sur GitHub hors de Canopy (bouton GitHub, collègue, auto-merge activé ailleurs), son worktree reste ouvert et encombre la liste de Canopy. Bastien veut que la clôture soit automatique, sans geste de sa part **[Bastien]**.

Aujourd'hui (spec PR §10), seul un merge lancé depuis l'onglet PR, case cochée, nettoie, et la suppression du worktree passe par le dialogue `RemoveWorktreeDialog`. Une PR mergée ailleurs ne touche à rien en local. Cette règle change.

## 2. Objectifs, non-objectifs, anti-objectifs

Objectifs :
- Détecter, sans action de l'utilisateur, qu'une PR dont la branche est ouverte dans un worktree a été mergée sur GitHub.
- Clore ce worktree automatiquement, sans dialogue, en arrêtant sessions Claude et terminaux qui y tournent **[Bastien]** (il y a presque toujours un terminal ouvert).
- Dire ce qui a été clos (notification) et rafraîchir la liste.
- Passer le ticket lié en Done, comme après un merge depuis l'onglet **[Choix conception]**.

Non-objectifs :
- Le checkout principal : jamais supprimé, et jamais basculé automatiquement par ce service. Changer la branche du checkout principal sous les pieds de l'utilisateur dépasse « clore un worktree » **[Choix conception]**.
- PR fermée sans merge : rien ne se passe.
- Branches de fork (`isCrossRepository`) : ignorées, comme partout.
- Réglage pour désactiver la fonction : pas pour l'instant **[Choix conception]**.

Anti-objectifs (échecs même si « ça marche ») :
- Perdre du travail local : fichiers non commités, modifications mises de côté par Canopy pour la branche, commits locaux absents de la PR.
- Clore un worktree sur la foi d'une ancienne PR mergée d'une branche réutilisée depuis.
- Notifier ou retenter en boucle un worktree qu'on a décidé de garder.
- Défaire le choix explicite « Supprimer la branche distante et le worktree après le merge » **décoché** lors d'un merge depuis l'onglet.

## 3. Approches envisagées

1. **Service d'arrière-plan dans le main (retenue [Bastien])** : un poll toutes les 60 s, un appel `gh` par dépôt (`branchPrStates`), puis le nettoyage existant `cleanupAfterMerge` et une suppression sans dialogue. Fonctionne quel que soit l'écran affiché, une seule source de décision pour toutes les fenêtres, réutilise les garde-fous de §10.
2. **Pilotée par le renderer** : à chaque rafraîchissement de la liste des worktrees, le renderer lit les états de PR et lance le nettoyage. Ne tourne que si la fenêtre affiche le dépôt ; deux fenêtres peuvent nettoyer en même temps. Écartée.
3. **Git seul** (`fetch` puis branches `[gone]`) : sans `gh`, mais une branche distante supprimée ne prouve pas un merge, et rien ne se passe si GitHub ne supprime pas les branches. Écartée.

## 4. Comportement

### 4.1 Quels worktrees sont surveillés

Les worktrees non principaux des dépôts trouvés par les scans des dossiers ouverts (toutes fenêtres), avec une branche (pas de HEAD détaché). Un dépôt sans `gh` utilisable (absent, déconnecté, sans remote GitHub) est simplement ignoré à ce tour.

### 4.2 Fréquence

Toutes les 60 s **[Choix conception]**, comme `autoMergeWatch`. Un premier passage peu après le lancement. Un seul passage à la fois. Un appel `gh pr list --state all` par dépôt et par passage (`branchPrStates`), puis des appels ciblés uniquement pour les branches vues mergées.

### 4.3 Quand un worktree est clos

Toutes ces conditions :
- la **dernière** PR de sa branche (celle que `gateway.find` renvoie) est `merged` ;
- GitHub confirme le merge et donne le `headOid` mergé (`gateway.view`), comme `mergedHead` dans `cleanup.ts` ;
- aucun nettoyage de ce worktree n'est déjà en cours (merge depuis l'onglet, auto-merge suivi par `autoMergeWatch`, passage précédent) ;
- la PR n'a pas été mergée depuis l'onglet (§4.6) ;
- le worktree n'a pas de commits postérieurs au merge : son HEAD est le `headOid` mergé ou un de ses ancêtres. Sinon la branche a été reprise après le merge et le worktree est gardé (« conservé : commits après le merge ») **[Choix conception]**.

### 4.3 bis Premier passage

Aucune migration : le premier passage après la mise à jour ferme aussi les worktrees dont la PR a été mergée avant la fonctionnalité, avec les mêmes garde-fous **[Bastien]**.

### 4.4 Déroulé

Le service appelle `cleanupAfterMerge(cwd, { number, branch, headOid }, deps)` tel qu'il existe, puis traite son résultat :
- `dirty` (fichiers non commités ou modifications mises de côté) : rien n'est fait, worktree gardé.
- `failed` : worktree gardé, étapes rapportées.
- `switched` : le worktree avait dans son historique une autre branche encore en cours, il y a basculé (règle §10, inchangée) ; il reste ouvert.
- `proposeRemoval` avec des fichiers ignorés un par un par git dans le worktree (hors ce qu'une installation ou un build recrée : `node_modules`, `dist`, `.DS_Store`…) : worktree gardé, fichiers nommés dans la notification. Un dossier ignoré en entier (`.superpowers/`, `.canopy/dev-user-data/`) est une sortie d'outil et ne bloque pas. `git worktree remove` les supprimerait sans `--force` et sans qu'aucun statut ne les montre (un `.env` saisi à la main) **[Choix conception, après revue]**.
- `proposeRemoval` : au lieu du dialogue, le service supprime le worktree via `removeAndStop` (sessions arrêtées, terminaux tués) **[Bastien]**, puis la branche locale via `deleteLocalAfterMerge`.

Branche distante : supprimée comme dans §10, seulement si sa pointe est encore le `headOid` mergé, même pour une PR mergée par un collègue **[Choix conception]** (GitHub la supprime souvent déjà ; une branche qui a reçu des commits reste).

Suppression : `git worktree remove` **sans `--force`**. Les fichiers non commités ont déjà arrêté le nettoyage ; si git refuse malgré tout (fichiers apparus entre-temps), le worktree est gardé et c'est rapporté. Des commits locaux absents de la PR n'empêchent pas la suppression du worktree (les commits restent sur la branche locale), mais la branche locale est alors conservée par `deleteMergedBranch` (« La branche locale a des commits absents de la PR : conservée »).

### 4.5 Une seule tentative par PR

Le service retient en mémoire chaque worktree déjà traité, par chemin, branche et HEAD, quel que soit le résultat. Il ne retente pas, ne renotifie pas et ne réinterroge pas GitHub tant que le HEAD ne bouge pas ; un nouveau HEAD (commit, `reset`) le fait réexaminer. Un redémarrage de l'app oublie cette mémoire : un worktree gardé (fichiers non commités) est retenté une fois au lancement suivant ; c'est voulu, l'utilisateur a pu committer entre-temps **[Choix conception]**.

### 4.6 Merge depuis l'onglet

L'onglet garde la main sur les PR qu'il merge, case cochée ou non : son flux (§10 de la spec PR, dialogue de suppression compris) reste inchangé. Quand l'onglet merge ou active un auto-merge, le main enregistre dans `AppStore` le couple (chemin du worktree, numéro de PR). Le service ignore ce couple. Une autre PR de la même branche, mergée ailleurs plus tard, est traitée normalement. L'entrée disparaît avec le worktree (même nettoyage que l'historique des branches, §11 de la spec PR) **[Choix conception]**.

Cela évite que le service supprime le worktree pendant que le dialogue de l'onglet est ouvert, et respecte la case décochée. En plus, un verrou en mémoire par worktree empêche le service et `pr:cleanup` de tourner en même temps.

### 4.7 Après la clôture

Le main diffuse un événement `worktree:autoClosed` avec `{ repo, cwd, number, branch, headOid, closed: boolean, lines: string[] }` (`closed` : worktree supprimé ; `lines` : étapes, dans le style de `stepLines`). Le renderer :
- passe le ticket lié en Done (mêmes règles que `ticketDone` dans `afterMerge.ts` : Linear par statut seul, jamais la description ; local par le fichier). Seulement si `closed` ou basculé : pas pour un worktree gardé **[Choix conception]** ;
- rafraîchit la liste du dépôt (`rescan`) et oublie l'état local du worktree supprimé (`forget`) ;
- affiche une notification non bloquante : « Worktree <branche> fermé : PR #N mergée » (ou « basculé sur <branche> », ou « conservé : <raison> »), avec le détail des lignes.

Si aucune fenêtre n'est ouverte, la clôture a lieu quand même ; seul le passage du ticket en Done est perdu **[Choix conception]**. Si plusieurs fenêtres reçoivent l'événement, une seule passe le ticket en Done (celle dont le dossier ouvert contient le dépôt ; à défaut la première) : le constructeur choisit le mécanisme, l'idempotence de `ticketDone` (« déjà en Done ») limite le risque.

### 4.8 Worktree sélectionné

Si le worktree clos est celui affiché, la sélection le quitte comme après une suppression manuelle (comportement existant du store au `rescan`).

## 5. Contraintes

- Tout `gh` passe par `PrGateway` (`execFile`, tableau d'arguments). Le jeton ne quitte pas le main.
- Le dépôt doit être approuvé (`isConfigTrusted`) pour les étapes qui exécutent sa config (bascule, mise à jour de base) : `cleanupAfterMerge` le gère déjà via `trusted`. Un dépôt non approuvé peut tout de même voir son worktree supprimé (pas de hook git exécuté par `worktree remove`) ; à vérifier par le constructeur, sinon ignorer les dépôts non approuvés.
- Fonction pure et testable, injectée dans `index.ts`/`ipc.ts` (modèle `createAutoMergeWatch`) : `setInterval`, `gateway`, `store`, `live`, `broadcast` injectés.
- E2E avec `CANOPY_FAKE_GH` : la fixture doit pouvoir dire qu'une branche est mergée (`branchStates`, `find`, `view`).

## 6. Mises à jour de documents

- Spec PR : retirer le non-objectif « Nettoyer la branche ou le worktree après un merge fait hors de Canopy » et la phrase de §10 « Une PR mergée ailleurs ne touche à rien en local », renvoyer vers ce document.
- `CLAUDE.md`, section Architecture, puce PR : une ligne sur la clôture automatique.

## 7. Laissé au constructeur

- Nom et emplacement du service (`src/main/github/mergedWatch.ts` suggéré).
- Mécanisme exact du verrou par worktree partagé avec `pr:cleanup` / `autoMergeWatch`.
- Forme exacte de la notification dans le renderer (réutiliser `pr-merge-notice` si possible).
- Source de la liste des dépôts à surveiller (scans de `OrphanTracker` / `reposUnder` des dossiers ouverts).
