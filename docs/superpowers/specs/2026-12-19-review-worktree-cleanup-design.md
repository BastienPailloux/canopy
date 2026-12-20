# Nettoyer le worktree d'une PR relue (CAN-28)

## Pourquoi

Relire une dizaine de PR par semaine avec « Tester » remplit `.worktrees/` et laisse tourner des services qui gardent leur port. Quand la relecture est finie (PR mergée, fermée, ou ma revue envoyée), Canopy propose de tout nettoyer en un clic, sans jamais perdre de travail local en silence.

## Objectifs

- Une PR ouverte en relecture qui est mergée, fermée, ou qui sort de la file « À relire » (revue envoyée) propose « Supprimer le worktree et arrêter ses services » au prochain rafraîchissement de la file.
- Jamais de suppression sans confirmation : le dialogue montre ce qui serait perdu (modifications, commits non poussés, sessions, terminaux) ; avec des risques, le bouton devient « Supprimer quand même ».
- Après nettoyage : sessions, terminaux et services arrêtés, port libéré (réservation oubliée), branche locale `pr/<n>-…` d'un fork supprimée.

## Non-objectifs

- Supprimer la branche locale d'une PR du même dépôt (elle suit le remote, rien ne s'accumule de dangereux).
- Toucher aux branches distantes.
- Changer `mergedWatch` : une PR mergée du même dépôt sur un worktree propre reste fermée automatiquement (choix de l'utilisateur) ; la proposition couvre le reste (fermée, revue envoyée, fork, worktree gardé par `mergedWatch`).

## Approches

1. **Exclure les worktrees de relecture de `mergedWatch`, tout passe par la proposition.** Ne touche jamais la branche distante d'un collègue. Écartée par l'utilisateur.
2. **Garder l'auto-close de `mergedWatch`, ajouter la proposition pour le reste.** Retenue.

## Design

- **Marque « relecture »** : `AppStore.reviewWorktrees`, chemin du worktree → `{ root, owner, name, number, title, branch, fork }`. Posée par `pr:openWorktree` (`checkoutPr`) seulement quand `openPrWorktree` a créé le worktree (`PrWorktree.newWorktree`) : un worktree à moi réutilisé n'est jamais marqué. Oubliée par `removeAndForget`, quel que soit le chemin de suppression.
- **Relectures terminées** : à chaque lecture réussie de la file, `reviewQueue` calcule `ReviewQueue.done` (`github/reviewCleanup.ts`, `finishedReviews`) : marques dont la PR n'est plus dans la file et dont le worktree est encore listé ; l'état vient de `gateway.prState` (`gh pr view <n> --repo owner/name --json state,isDraft`). `merged` / `closed` / sinon `reviewed`. État illisible : la ligne n'apparaît pas (réessayée au prochain rafraîchissement). Worktree disparu : marque oubliée. Lecture en échec : `done` gardé.
- **Écran « À relire »** : section « Relectures terminées » (une ligne : dépôt, numéro, titre, raison, worktree, bouton « Supprimer le worktree et arrêter ses services »), visible même quand la file est vide. Le bouton ouvre `RemoveWorktreeDialog` (réutilisé, avec suppression injectable).
- **Risques d'un fork** : `worktree:risks` compte les commits non poussés depuis `refs/canopy/pull/<n>` pour un worktree marqué fork (sa branche n'a pas d'upstream, sinon chaque commit de la PR compterait comme perdu).
- **Suppression** : IPC `pr:removeReviewWorktree(repo, path, force)` : refuse un chemin non marqué ; `removeAndForget` (sessions, terminaux tués avec leur groupe de processus, ports oubliés) ; pour un fork, supprime la branche si elle porte le marqueur `pushRemote` de relecture et n'est ouverte dans aucun worktree ; puis rafraîchit la file.
- **Ports** : `removeAndForget` oublie `store.ports[path]` pour toute suppression (fuite de réservation corrigée au passage).

## Laissé au développeur

Libellés exacts, ordre de la section dans l'écran, forme du faux gateway pour les E2E.
