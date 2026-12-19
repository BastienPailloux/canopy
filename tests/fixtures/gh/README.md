# Fixtures gh

Réponses brutes de `gh` capturées sur `BastienPailloux/canopy` le 2026-11-09 (recapturées le même jour quand `PR_QUERY` est passée à `timelineItems(last: 100)`, `reviewThreads(last: 100)` et à l'alias `lastCommit` : à refaire à chaque changement de la requête), avec gh 2.61.0 (2024-11-06). Lues par `tests/main/github/query.test.ts` et `gatewayRead.test.ts`. Seuls des appels en lecture ont servi : rien n'a été créé ni modifié sur GitHub.

Partout, l'adresse `noreply@anthropic.com` des lignes `Co-Authored-By` des messages de commit est remplacée par `user@example.com`. Aucun jeton ni autre adresse n'apparaît dans les réponses.

## `view-merged.json`

PR #9 (mergée), réponse non modifiée hormis les adresses (et réindentée) :

```sh
# query.graphql = PR_QUERY de src/main/github/query.ts, écrit tel quel dans un fichier
gh api graphql -F owner=BastienPailloux -F name=canopy -F number=9 -F query=@query.graphql > view-merged.json
```

Ce qu'elle contient : 2 fils de revue non résolus (Copilot puis une réponse de Bastien), dont un sans ligne (`line: null`) ; une revue `COMMENTED` de Copilot ; 49 commits du même auteur ; 119 fichiers dont 100 envoyés (`truncated.files === 19`) ; aucun check (le repo n'a pas de CI : `statusCheckRollup` vaut `null` sur chaque commit).

## `view-open.json`

Copie **modifiée à la main** de la réponse pour la PR #8 (mergée, plus petite : 2 commits, 5 fichiers, 1 fil résolu et périmé), capturée par la même commande avec `number=8`. Aucune PR de brouillon n'a été ouverte pour l'occasion. Modifications :

- `pullRequest.state` : `MERGED` → `OPEN` ; `reviewDecision` : `null` → `REVIEW_REQUIRED` ; `mergeStateStatus` : `UNKNOWN` → `BLOCKED` ;
- `repository.autoMergeAllowed` : `true`, `rebaseMergeAllowed` : `false` ;
- `labels` : `enhancement` ; `assignees` : `BastienPailloux` ;
- `reviewRequests` : un utilisateur `octocat` et une équipe `acme/core` (inventés) ;
- ajout d'un `IssueComment` (id `IC_kwDOVmYqg87fake01`, databaseId `3500000001`) qui finit par la signature `— Claude via Canopy`, `filteredCount` passé à 4 ;
- `commits` : `statusCheckRollup` du premier commit `{ state: SUCCESS }`, du dernier `{ state: FAILURE }` (la liste ne demande que l'état) ;
- `lastCommit` (alias `commits(last: 1)`, seul à demander les contextes) : `statusCheckRollup` `FAILURE` avec 4 contextes inventés (ids, URLs et durées fictifs) : `unit` (Actions, succès), `e2e` (Actions, échec), `Greptile Review` (autre app, sans `workflowRun`, `NEUTRAL`) et un `StatusContext` `deploy/preview` en attente.

L'état brouillon se teste en passant `isDraft` à `true` sur la réponse lue.

## `find.json`

```sh
gh pr list --head feat/linear-tickets --state all --limit 1 --json number,state,title,url,isCrossRepository,isDraft
```

## `review-queue.json`

Réponse **construite à la main** pour `REVIEW_QUEUE_QUERY` (`src/main/github/query.ts`) : la forme a été vérifiée en direct le 2026-12-19 (gh 2.61.0), mais les PR réelles venaient de dépôts privés et n'ont pas été gardées. Dépôts, logins et titres inventés. Elle contient : la PR `acme/passports#87` dans les deux recherches (relecture et assignation), une PR de fork en brouillon sans checks dont le titre contient du HTML, une PR de Dependabot dont le fork a été supprimé (`headRepository: null`) et une PR seulement assignée dont l'auteur est supprimé (`author: null`). Chaque PR porte un `authorAssociation` (`MEMBER` pour #87, des valeurs extérieures pour les autres), ajouté à la main quand la requête l'a demandé.

```sh
gh api graphql -f review='is:pr is:open review-requested:@me archived:false' -f assigned='is:pr is:open assignee:@me archived:false' -F query=@review-queue.graphql
```

Dans `pr.json`, `reviewQueue` est la liste que rend le faux gateway (déjà fusionnée, au format `ReviewQueuePr`) ; une revue envoyée sur la PR #87 lui retire le motif `review`. `reviewQueueUnavailable: true` fait répondre comme un gh non connecté.

## Comportement constaté de l'API

- `timelineItems(itemTypes: …)` : `totalCount` compte **tous** les éléments de la chronologie, filtre ignoré (57 pour la PR #9) ; seul `filteredCount` (50) compte les types demandés. La troncature se calcule donc sur `filteredCount`.
- Une revue faite seulement de commentaires de ligne (ou une réponse dans un fil) est une `PullRequestReview` `COMMENTED` au corps vide ; certaines n'apparaissent même pas dans `timelineItems` (PR #9 : 3 revues, 1 seule dans la chronologie). Le parseur les laisse à leurs fils.
- Le `diffHunk` est porté par chaque commentaire, pas par le fil.
- Les bots ont un `login` sans suffixe `[bot]` en GraphQL (`copilot-pull-request-reviewer`), `__typename: "Bot"`.
- `gh api graphql -f query=@fichier` n'ouvre pas le fichier : seul `-F` lit `@fichier`.
- `search(type: ISSUE)` peut rendre des tickets : le fragment `on PullRequest` leur donne `{}`, d'où le `__typename` demandé à côté.

## Actions d'écriture (non vérifiées en direct)

Aucune action d'écriture n'a été lancée contre GitHub : `tests/main/github/gatewayAct.test.ts` ne vérifie que les arguments et l'entrée standard transmis à un `gh` simulé.

- **Revue de Copilot** : `gh pr edit --add-reviewer` (gh 2.61.0) ne connaît que des logins d'utilisateurs et des équipes. Le choix retenu est la requête REST documentée par GitHub, `POST repos/O/R/pulls/N/requested_reviewers` avec `{"reviewers":["copilot-pull-request-reviewer[bot]"]}` sur l'entrée standard (`DELETE` pour la retirer). **Non vérifié en direct** : à confirmer au premier usage réel (le dépôt doit avoir Copilot code review activé).
- L'identifiant GraphQL de la PR (fichier vu, annulation) est lu par une petite requête dans `act`, pas par `PrDetail`.
