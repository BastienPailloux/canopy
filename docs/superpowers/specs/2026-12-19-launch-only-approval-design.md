# Approbation « lancement » séparée de celle des sessions (CAN-35)

## Pourquoi

Approuver la config pour « Tester » une PR enregistre son `configHash` (`src/main/repoTrust.ts`) pour tout le dépôt. Ce hash couvre `.canopy/config.json`, `.claude/settings.json`, `.mcp.json` (et les `.mcp.json` des dossiers parents). `session:start` (`requireTrustedRoot`) accepte ensuite ce hash : une session dans le worktree d'une PR de fork exécute ses hooks et serveurs MCP sans autre demande.

Critère : approuver la config d'une PR pour la tester ne permet pas à une session d'exécuter des hooks ou MCP modifiés par cette PR sans demande séparée.

## Objectifs, non-objectifs

- Les commandes du terminal (setup, services) demandent une approbation qui ne couvre que `.canopy/config.json`.
- Les sessions exigent toujours l'approbation complète, inchangée.
- Non-objectif : approbation limitée à un worktree (ne remplit pas le critère : la session tourne dans ce worktree).
- Anti-objectif : qu'une approbation existante cesse de valoir pour le terminal (pas de régression pour les dépôts déjà approuvés).

## Approches

1. **Approbation lancement partout où le terminal la demande** (retenue par l'utilisateur). Règle simple, vérifiable par le main sans connaître l'origine de l'appel. Coût : sur un dépôt neuf, un premier « Tester » puis une première session font deux demandes.
2. Approbation lancement seulement pour « Tester » de la file « À relire » : l'origine doit traverser l'IPC, plus complexe et contournable.
3. Avertissement seul (fork, dialogue) : ne remplit pas le critère.

## Conception

- **`AppStore`** : nouvelle table `approvedLaunchConfigs: Record<root, hash[]>` (même nettoyage que `approvedConfigs`), `isLaunchApproved(root, hash)`, `approveLaunch(root, hash)`. `revokeRepo` efface les deux tables ; `trustedRepos` liste les dépôts ayant l'une ou l'autre. `isRepoTrusted` (garde de `SessionManager`) ne regarde que les approbations complètes.
- **`repoTrust.ts`** : `launchHash(dir)` = sha256 de l'état de `.canopy/config.json` seul (absent / illisible / octets), préfixé pour ne jamais égaler un `configHash`. `isLaunchTrusted(store, cwd)` / `requireLaunchTrustedRoot(store, cwd)` : approuvé si le hash complet est approuvé (compatibilité) ou si le hash lancement l'est, et `cwd` est un worktree du dépôt. `launchTrust(store, cwd)` renvoie `{ repo, trusted, configHash: launchHash, setup, services, unknownFiles }` ; `approveLaunch(store, cwd, hash)`.
- **`launchConfig.ts`** : `launchConfig` et `readLaunchSettings.fileTrusted` passent à la vérification lancement.
- **IPC** : `repo:launchTrust` et `repo:trustLaunch` (`CanopyApi.launchTrust`, `trustLaunch`), mêmes validations que `repo:trust` / `repo:trustRepo`.
- **Renderer** : `confirmLaunchTrust(cwd)` (sessionStore, à côté de `confirmTrust`), utilisé par `withTrust` du `terminalStore`. Le `trustPrompt` porte un `kind: 'session' | 'launch'`. En mode lancement, `TrustDialog` ne liste que setup, services et fichiers illisibles, et dit que les sessions Claude de ce dépôt demanderont leur propre approbation (hooks, serveurs MCP, réglages).
- Sessions : aucun changement ; une approbation lancement ne les débloque jamais.

## Laissé au constructeur

- Libellés exacts du dialogue, en français avec « ».
- Tests : `tests/main/repoTrust.test.ts`, `tests/main/appStore*`, `launchConfig` ; E2E `review-test.spec.ts` (approuver pour tester puis démarrer une session redemande).
- Mise à jour de `CLAUDE.md` (section Worktrees / PR).
