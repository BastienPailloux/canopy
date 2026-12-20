# Approbation « lancement » Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** approuver `.canopy/config.json` pour le terminal (« Tester ») sans approuver hooks et MCP pour les sessions.

**Architecture:** une seconde table d'approbations dans `AppStore`, indexée par un hash de `.canopy/config.json` seul ; le terminal l'accepte (ou une approbation complète), les sessions non. Un dialogue « lancement » côté renderer.

**Tech Stack:** Electron, TypeScript, React, Zustand, Vitest, Playwright.

**Spec:** `docs/superpowers/specs/2026-12-19-launch-only-approval-design.md`

## Global Constraints

- Texte visible en français avec « » ; code et commentaires en anglais.
- Une approbation complète existante vaut toujours pour le terminal.
- Une approbation lancement ne débloque jamais `session:start` ni `isConfigTrusted` (git `trusted`, tickets, cleanup).
- IPC : `cwd` validé (`assertAbsolute`… comme `repo:trust`), hash validé par `assertId`.

## Review Focus

- `.canopy/config.json` modifié après l'approbation lancement → redemande (test Task 2).
- Dossier qui n'est pas un worktree du dépôt, avec le même fichier → refusé (test Task 2).
- Hash lancement jamais égal à un `configHash` : approuver l'un ne vaut pas pour l'autre (test Task 2).
- Révoquer un dépôt efface aussi ses approbations lancement (test Task 1).
- PR testée puis session dans son worktree → dialogue de session (E2E Task 4).

---

### Task 1: `AppStore` — table `approvedLaunchConfigs`

**Files:** Modify `src/main/appStore.ts`; Test `tests/main/appStore.test.ts`

**Produces:** `isLaunchApproved(root: string, hash: string): boolean`, `approveLaunch(root: string, hash: string): void`; `trustedRepos` inclut les dépôts n'ayant qu'une approbation lancement ; `revokeRepo` efface les deux ; `isRepoTrusted` inchangé.

- [ ] Tests : persistance et dédoublonnage ; `trustedRepos` liste un dépôt lancement seul ; `revokeRepo` efface ; `isRepoTrusted` faux avec lancement seul. Les voir échouer, implémenter, passer.

### Task 2: `repoTrust.ts` + `launchConfig.ts`

**Files:** Modify `src/main/repoTrust.ts`, `src/main/terminal/launchConfig.ts`; Test `tests/main/repoTrust.test.ts`, `tests/main/terminal/launchConfig.test.ts`

**Produces:**
- `launchHash(dir: string): Promise<string>` : sha256 de `'launch\0'` + état de `.canopy/config.json`.
- `launchTrust(store, cwd): Promise<LaunchTrust>` où `LaunchTrust = { repo; trusted; configHash; setup; services; unknownFiles }` (`src/shared/api.ts`).
- `approveLaunch(store, cwd, hash): Promise<void>`.
- `requireLaunchTrustedRoot(store, cwd): Promise<string>` ; `isLaunchTrusted(store, cwd): Promise<boolean>`.
- `launchConfig` et `readLaunchSettings.fileTrusted` utilisent la vérification lancement.

- [ ] Tests : approbation lancement → `launchConfig` passe, `requireTrustedRoot` / `isConfigTrusted` refusent ; hooks modifiés n'affectent pas le hash lancement ; config modifiée → refus ; non-worktree → refus ; approbation complète suffit au terminal ; `fileTrusted` vrai avec lancement seul.

### Task 3: IPC + renderer

**Files:** `src/shared/api.ts`, `src/preload/index.ts`, `src/main/ipc.ts`, `src/renderer/sessions/sessionStore.ts`, `src/renderer/sessions/TrustDialog.tsx`, `src/renderer/terminal/terminalStore.ts`

**Produces:** `CanopyApi.launchTrust(cwd): Promise<LaunchTrust>`, `trustLaunch(cwd, hash): Promise<void>` (canaux `repo:launchTrust`, `repo:trustLaunch`) ; `confirmLaunchTrust(cwd): Promise<boolean>` ; `trustPrompt: { kind: 'session', trust: RepoTrust } | { kind: 'launch', trust: LaunchTrust }`.

- [ ] `withTrust` appelle `confirmLaunchTrust`. Dialogue lancement : setup, services, fichiers illisibles, phrase « Les sessions Claude de ce dépôt demanderont leur propre approbation : hooks, serveurs MCP et réglages ne sont pas approuvés ici. »

### Task 4: E2E et doc

**Files:** `tests/e2e/review-test.spec.ts` (ou spec de trust existant), `CLAUDE.md`

- [ ] E2E : approuver depuis « Tester » montre le dialogue lancement (sans section hooks), puis une session dans le worktree affiche le dialogue de session.
- [ ] `npm run typecheck && npm test && npm run test:e2e`.
- [ ] `CLAUDE.md` : mentionner les deux approbations.
