# Worktree Groups Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** User-made, collapsible, orderable worktree groups with an icon and a colour in the sidebar, filled and ordered by drag and drop.

**Architecture:** A shared schema (`src/shared/worktreeGroups.ts`) validates the groups both when `AppStore` reads its file and when IPC receives them. The renderer keeps pure operations and layout in `shell/worktreeGroups.ts`, a small Zustand store (`shell/groupStore.ts`) loads and saves per folder, and `WorktreeList` renders the groups and wires `@dnd-kit` for moving and ordering.

**Tech Stack:** Electron, React 19, Zustand, TypeScript strict, `@dnd-kit/core` 6.3.1, `@dnd-kit/sortable` 10.0.0, `@dnd-kit/utilities` 3.2.2, Vitest, Playwright.

**Spec:** `docs/superpowers/specs/2026-12-16-worktree-groups-design.md`

## Global Constraints

- UI text in French with « » ; code, identifiers, comments in English. 2 spaces, single quotes, no semicolons.
- Groups stored in `AppStore`, keyed by the opened folder (`workspace.root`, same key as `lastEntries`).
- Limits: 50 groups, 2 000 paths in total per folder, names 1–60 chars after trim, unique case-insensitively.
- `GROUP_COLORS = ['gray', 'red', 'orange', 'yellow', 'green', 'teal', 'blue', 'purple']`, default `'gray'`.
- `GROUP_ICONS = ['folder', 'pause', 'lock', 'flask', 'lightbulb', 'bug', 'star', 'flag', 'clock', 'rocket', 'eye', 'bookmark', 'inbox', 'archive', 'tag', 'heart']`, default `'folder'`.
- Main worktrees (`isMain` in a single repo; `group: 'main' | 'space'` in a multi-repo folder) and orphans are never grouped nor draggable.
- In a multi-repo folder a grouped entry leaves its automatic section.
- A failed or partial scan never removes a path from a group: `prune` only on write.
- Status urgency: `waiting` > `working` > `pr_open` > `idle`.
- Exact strings: « Nouveau groupe », « Nouveau groupe 2 »…, « Sans groupe », « Glisse un worktree ici », « Déplacer vers… », « Aucun groupe », « Nouveau groupe… », « Renommer », « Icône et couleur… », « Supprimer le groupe », header count « <nom> · <n> ».
- `npm run typecheck && npm test && npm run test:e2e` pass before done; `npm audit --omit=dev --audit-level=high` stays clean.

## Review Focus

1. **Switching folder while a save or a load is in flight**: groups of folder A must never be written under folder B or shown in B. Pinned in Task 4 (`ignores a late load of the previous folder`, `saves under the folder it was loaded for`).
2. **Hand-edited or older `state.json`** (unknown icon, a path in two groups, a 200-char name, a non-array `paths`): the app opens, keeps the rest, never crashes. Pinned in Task 1 (`readGroups` cases).
3. **A click on a row after DnD is wired** must still select the worktree, and the branch/ticket/trash buttons still work. Pinned in Task 6 E2E (`a click still selects a grouped worktree`).
4. **Renaming to an empty or duplicate name**: the old name stays, no crash, editing ends. Pinned in Task 5 E2E (`an invalid rename keeps the old name`).
5. **A worktree deleted from the sidebar while grouped**: it leaves its group at once, and a recreated worktree at the same path does not reappear in the group. Pinned in Task 4 (`forgetPath removes the path and saves`).

---

### Task 1: Shared schema

**Files:**
- Create: `src/shared/worktreeGroups.ts`
- Test: `tests/main/worktreeGroupsSchema.test.ts`

**Interfaces:**
- Produces:
  - `GROUP_COLORS`, `GROUP_ICONS` (readonly tuples above), `type GroupColor`, `type GroupIcon`
  - `interface WorktreeGroup { id: string; name: string; icon: GroupIcon; color: GroupColor; collapsed: boolean; paths: string[] }`
  - `interface WorktreeGroups { groups: WorktreeGroup[] }`
  - `MAX_GROUPS = 50`, `MAX_GROUP_PATHS = 2000`, `MAX_GROUP_NAME = 60`
  - `EMPTY_GROUPS: WorktreeGroups` (`{ groups: [] }`)
  - `readGroups(raw: unknown): WorktreeGroups` — lenient, for the store file
  - `parseGroups(raw: unknown): WorktreeGroups` — strict, for IPC; throws `new Error('Groupes invalides')`

- [ ] **Step 1: Write the failing tests**

`readGroups`:
- `keeps a valid value as is`
- `drops a group without a string id or with an empty name, keeps the others`
- `trims names and cuts them to 60 chars`
- `unknown icon or colour falls back to folder / gray`
- `a path in two groups stays in the first only; non-string and relative paths are dropped`
- `non-array paths becomes []`, `non-boolean collapsed becomes false`
- `keeps the first 50 groups and stops adding paths at 2000 in total`
- `anything not { groups: [...] } gives EMPTY_GROUPS`

`parseGroups`:
- `accepts a valid value`
- throws `'Groupes invalides'` on each of: 51 groups, 2 001 paths, an empty or 61-char name, two names equal case-insensitively, unknown icon, unknown colour, relative path, duplicate path, duplicate id, missing field.

- [ ] **Step 2: Run** `npx vitest run tests/main/worktreeGroupsSchema.test.ts` — Expected: FAIL, module not found.

- [ ] **Step 3: Implement `src/shared/worktreeGroups.ts`.** No Node, Electron or DOM import (`shared` is bundled for the renderer too): a path is absolute when it starts with `/` (macOS only).

- [ ] **Step 4: Run** the same command — Expected: PASS.

- [ ] **Step 5: Commit** `feat(workspace): add worktree groups schema`

---

### Task 2: Persistence and IPC

**Files:**
- Modify: `src/main/appStore.ts` (State, `sanitize`, accessors next to `setLastEntry`)
- Modify: `src/main/ipc.ts` (next to `workspace:setLastEntry`)
- Modify: `src/shared/api.ts` (next to `setLastEntry`), `src/preload/index.ts`
- Test: `tests/main/appStore.test.ts`

**Interfaces:**
- Consumes: `readGroups`, `parseGroups`, `WorktreeGroups`, `EMPTY_GROUPS` (Task 1)
- Produces:
  - `AppStore.worktreeGroups(folder: string): WorktreeGroups`
  - `AppStore.setWorktreeGroups(folder: string, groups: WorktreeGroups): void`
  - IPC `workspace:groups` (folder) → `WorktreeGroups`; `workspace:setGroups` (folder, groups) → `void`
  - `CanopyApi.worktreeGroups(folder: string): Promise<WorktreeGroups>`, `CanopyApi.setWorktreeGroups(folder: string, groups: WorktreeGroups): Promise<void>`

- [ ] **Step 1: Write the failing tests** in `tests/main/appStore.test.ts`, new `describe('AppStore worktree groups')`:
  - `gives EMPTY_GROUPS for an unknown folder`
  - `reads back groups written for a folder, after reopening the file`
  - `setting no groups removes the folder key from the file`
  - `sanitizes groups read from disk with readGroups` (write a raw `state.json` with an unknown colour, expect `'gray'`)
  - `forgets groups of folders that left the recents on the next write` (same rule as `setLastEntry`)

- [ ] **Step 2: Run** `npx vitest run tests/main/appStore.test.ts` — Expected: FAIL, `worktreeGroups is not a function`.

- [ ] **Step 3: Implement** the `worktreeGroups: Record<string, WorktreeGroups>` field (default `{}`, read through `readGroups` per folder in `sanitize`), the two methods, the two IPC handlers (`assertPath(folder)`, then `parseGroups(groups)`), the API and preload entries (`ipcRenderer.invoke('workspace:groups', folder)` / `'workspace:setGroups'`).

- [ ] **Step 4: Run** `npx vitest run tests/main/appStore.test.ts && npm run typecheck` — Expected: PASS.

- [ ] **Step 5: Commit** `feat(workspace): store worktree groups per folder`

---

### Task 3: Pure operations and layout

**Files:**
- Create: `src/renderer/shell/worktreeGroups.ts`
- Test: `tests/renderer/worktreeGroups.test.ts`

**Interfaces:**
- Consumes: Task 1 types; `EntrySection`, `groupEntries` from `shell/workspaceList.ts`; `WorkspaceEntry`, `WorktreeStatus` from `shared/types`
- Produces (all pure, return a new `WorktreeGroups`, or the same object when nothing changes):
  - `isGroupable(e: WorkspaceEntry): boolean` — false for `e.worktree.isMain` and `group: 'main' | 'space'`
  - `defaultGroupName(g: WorktreeGroups): string`
  - `createGroup(g, id: string, name?: string): WorktreeGroups` — appended, `icon: 'folder'`, `color: 'gray'`, `collapsed: false`, `paths: []`
  - `renameGroup(g, id: string, name: string): WorktreeGroups | null` — `null` when the name is empty or taken
  - `setLook(g, id: string, look: { icon?: GroupIcon; color?: GroupColor }): WorktreeGroups`
  - `deleteGroup(g, id: string)`, `toggleGroup(g, id: string)`, `setCollapsed(g, id: string, collapsed: boolean)`
  - `moveTo(g, path: string, groupId: string | null, index?: number): WorktreeGroups`
  - `moveGroup(g, id: string, index: number): WorktreeGroups`
  - `groupOf(g, path: string): string | null`
  - `prune(g, known: string[]): WorktreeGroups`
  - `groupStatus(statuses: WorktreeStatus[]): WorktreeStatus`
  - `interface GroupSection { group: WorktreeGroup; entries: WorkspaceEntry[] }`
  - `interface GroupLayout { ungrouped: EntrySection[]; groups: GroupSection[] }`
  - `layoutGroups(sections: EntrySection[], g: WorktreeGroups): GroupLayout`

- [ ] **Step 1: Write the failing tests**
  - `createGroup` with no name uses « Nouveau groupe », then « Nouveau groupe 2 », « Nouveau groupe 3 » (skips taken numbers).
  - `renameGroup` trims; returns `null` for `'  '` and for `'bloqué'` when « Bloqué » exists; renaming to its own name in another case is allowed.
  - `deleteGroup` removes the group; its paths are in no group after.
  - `moveTo(g, p, 'b', 1)` takes `p` out of `a` and inserts it at index 1 of `b`; `moveTo(g, p, 'a', 0)` reorders within `a`; `moveTo(g, p, null)` removes it; an index past the end appends.
  - `moveGroup(g, 'c', 0)` puts `c` first and keeps the others' order.
  - `prune` keeps only known paths and returns the same object when nothing is dropped.
  - `groupStatus([])` is `'idle'`; `['idle', 'pr_open', 'working']` gives `'working'`; any `'waiting'` gives `'waiting'`.
  - `layoutGroups`, single repo (one section `title: null`): grouped entries leave it; group entries follow `paths` order; a path absent from the sections is skipped; a main entry listed in `paths` is skipped and stays ungrouped.
  - `layoutGroups`, multi-repo: an emptied feature section disappears from `ungrouped`, the others keep their order.

- [ ] **Step 2: Run** `npx vitest run tests/renderer/worktreeGroups.test.ts` — Expected: FAIL, module not found.

- [ ] **Step 3: Implement** `src/renderer/shell/worktreeGroups.ts`. `layoutGroups` filters each section's entries by "groupable and in some group", drops sections left empty unless the input had a single `title: null` section (that one is always kept, possibly empty, as the « Sans groupe » drop target), then maps each group's `paths` to entries found in the sections.

- [ ] **Step 4: Run** the same command — Expected: PASS.

- [ ] **Step 5: Commit** `feat(workspace): add worktree group operations and layout`

---

### Task 4: Group store (load, save, forget)

**Files:**
- Create: `src/renderer/shell/groupStore.ts`
- Modify: `src/renderer/App.tsx` (connect next to `connectLastEntry`)
- Modify: `src/renderer/shell/useWorktrees.ts` (`forget` calls `forgetPath`)
- Test: `tests/renderer/groupStore.test.ts`

**Interfaces:**
- Consumes: Task 2 API, Task 3 `prune` and `moveTo`
- Produces:
  - `useGroups` (Zustand): `{ folder: string | null; groups: WorktreeGroups; error: string | null }`
  - `updateGroups(fn: (g: WorktreeGroups) => WorktreeGroups | null): void` — applies `fn`, `null` or same object = no-op; else `prune` against the current `useApp.getState().workspace.entries` paths, sets state at once, saves via `setWorktreeGroups(folder, …)`; on reject sets `error` to `Enregistrement des groupes impossible : <message>`
  - `forgetPath(path: string): void` — `moveTo(g, path, null)` then save, without `prune`
  - `connectGroups(): () => void` — subscribes to `useApp`; when `workspace.root` changes, sets `{ folder, groups: EMPTY_GROUPS, error: null }` then loads `worktreeGroups(root)`

- [ ] **Step 1: Write the failing tests** (stub `window.canopy` as in `tests/renderer/linearStore.test.ts`):
  - `loads the groups of the opened folder`
  - `ignores a late load of the previous folder` (open A, open B, resolve A's load after B's: state shows B's)
  - `saves under the folder it was loaded for`
  - `updateGroups prunes paths missing from the workspace before saving`
  - `a null update saves nothing`
  - `a failed save sets the error and keeps the new state`
  - `forgetPath removes the path and saves, even while the workspace still lists it`

- [ ] **Step 2: Run** `npx vitest run tests/renderer/groupStore.test.ts` — Expected: FAIL, module not found.

- [ ] **Step 3: Implement** `groupStore.ts`, call `connectGroups()` in `App.tsx` in a `useEffect` like `connectLastEntry`, and call `forgetPath(path)` from `forget` in `useWorktrees.ts`.

- [ ] **Step 4: Run** `npx vitest run tests/renderer && npm run typecheck` — Expected: PASS.

- [ ] **Step 5: Commit** `feat(workspace): load and save worktree groups`

---

### Task 5: Group UI without drag (headers, look, menu, rail)

**Files:**
- Create: `src/renderer/shell/groupIcons.tsx` — `GROUP_ICON_SVG: Record<GroupIcon, React.JSX.Element>` (14×14, `stroke="currentColor"`, `strokeWidth="2"`, same style as the icons of `WorktreeList.tsx`)
- Create: `src/renderer/shell/GroupHeader.tsx`, `src/renderer/shell/GroupLookPicker.tsx`, `src/renderer/shell/MoveMenu.tsx`
- Modify: `src/renderer/shell/WorktreeList.tsx`
- Modify: `src/renderer/theme.css` — `--group-<colour>` tokens in the single `:root` block (the app has only a dark theme), each readable on `--sidebar`, `.wt-group*`, `.wt-drop-hint`, menu and picker styles; rail rules next to `.sidebar[data-rail]`
- Test: `tests/e2e/worktreeGroups.spec.ts`

**Interfaces:**
- Consumes: Tasks 3–4
- Produces (used by Task 6): `data-testid` values `group-new`, `group`, `group-header`, `group-name`, `group-name-input`, `group-count`, `group-status` (`data-status`), `group-icon` (`data-icon`, `data-color`), `group-menu`, `group-look`, `look-icon-<icon>`, `look-color-<colour>`, `move-menu`, `ungrouped`, `drop-hint`; each `group` has `data-group-id` and `data-collapsed`.

Behaviour to build (spec, section Renderer): « Nouveau groupe » button next to the « + »; group creates with `crypto.randomUUID()` and opens name editing (Enter validates, Escape cancels, `renameGroup` returning `null` keeps the old name); double-click on the name edits; « … » and right-click on a header open « Renommer », « Icône et couleur… », « Supprimer le groupe »; right-click on a groupable row opens « Déplacer vers… » (groups with icon, current one checked, « Aucun groupe », « Nouveau groupe… »); chevron toggles; count, icon in `var(--group-<colour>)`, status dot from `groupStatus`; coloured left border on group rows; empty open group and empty « Sans groupe » show « Glisse un worktree ici »; « Sans groupe » header only in a single repo and only once a group exists; active worktree inside a collapsed group marks the header `aria-current`; rail: open groups follow with a coloured separator, a collapsed group is one button (icon + dot) that expands it via `updateGroups(setCollapsed(…, false))`.

- [ ] **Step 1: Write the failing E2E** `tests/e2e/worktreeGroups.spec.ts` (setup like `tests/e2e/shell.spec.ts`: one repo with two worktrees `feat-a`, `feat-b`; `state.json` written in `userData` before launch; relaunch helper reusing `userData`):
  - `creates and names a group`: click `group-new`, type « Bloqué », Enter → `group-name` has text « Bloqué », `ungrouped` visible with « Sans groupe ».
  - `an invalid rename keeps the old name`: rename to « » then to an existing name → still « Bloqué ».
  - `moves a worktree with the menu`: right-click `feat-a` row, « Déplacer vers… » → « Bloqué » → row inside `group`, `group-count` « 1 »; again with « Aucun groupe » → back in `ungrouped`.
  - `sets icon and colour`: « Icône et couleur… », click `look-icon-lock`, `look-color-red` → `group-icon` has `data-icon="lock"`, `data-color="red"`.
  - `collapses and shows the status`: collapse → `feat-a` row hidden, `group-count` visible, `group-status` present.
  - `keeps everything after a relaunch`: name, icon, colour, membership, collapsed.
  - `deleting a group returns its worktrees`.
  - `the main worktree has no « Déplacer vers… »`.
  - `multi-repo: a grouped entry leaves its section` (setup like `tests/e2e/workspace.spec.ts`).
  - `rail: a collapsed group is one button that expands it`.

- [ ] **Step 2: Run** `npx playwright test tests/e2e/worktreeGroups.spec.ts` (after `npm run build` via `npm run test:e2e` once, or `npx electron-vite build`) — Expected: FAIL, `group-new` not found.

- [ ] **Step 3: Implement** the files above; `WorktreeList` renders `layoutGroups(groupEntries(workspace), groups)`.

- [ ] **Step 4: Run** `npm run typecheck && npm test && npx playwright test tests/e2e/worktreeGroups.spec.ts tests/e2e/workspace.spec.ts tests/e2e/shell.spec.ts` — Expected: PASS.

- [ ] **Step 5: Commit** `feat(workspace): group worktrees in the sidebar`

---

### Task 6: Drag and drop with @dnd-kit

**Files:**
- Modify: `package.json`, `package-lock.json` (`npm install @dnd-kit/core@6.3.1 @dnd-kit/sortable@10.0.0 @dnd-kit/utilities@3.2.2`)
- Create: `src/renderer/shell/groupDnd.ts` — pure `dropTarget(...)` mapping
- Modify: `src/renderer/shell/WorktreeList.tsx`, `GroupHeader.tsx`, `src/renderer/theme.css`
- Test: `tests/renderer/groupDnd.test.ts`, `tests/e2e/worktreeGroups.spec.ts`

**Interfaces:**
- Consumes: Task 3 `moveTo`, `moveGroup`; Task 5 test ids
- Produces:
  - Draggable ids: `row:<path>` for rows, `group:<id>` for group headers; droppable ids: `group:<id>`, `group-body:<id>`, `ungrouped`
  - `dropTarget(activeId: string, overId: string, g: WorktreeGroups): { kind: 'row'; path: string; groupId: string | null; index?: number } | { kind: 'group'; id: string; index: number } | null`

- [ ] **Step 1: Write the failing unit tests** `tests/renderer/groupDnd.test.ts`:
  - row over another row of group `b` at position 2 → `{ kind: 'row', groupId: 'b', index: 2 }`
  - row over `group:<b>` (header, also collapsed) → appended to `b` (no index)
  - row over `group-body:<b>` (empty group) → appended to `b`
  - row over `ungrouped` or over an ungrouped row → `groupId: null`, no index
  - header `group:a` over header `group:c` → `{ kind: 'group', id: 'a', index: <index of c> }`
  - header over a row or `ungrouped` → `null`; same id over itself → `null`

- [ ] **Step 2: Run** `npx vitest run tests/renderer/groupDnd.test.ts` — Expected: FAIL.

- [ ] **Step 3: Implement** `groupDnd.ts`, install the packages, wire one `DndContext` in `WorktreeList` (sensors: `PointerSensor` with `activationConstraint: { distance: 5 }`, `KeyboardSensor` with `sortableKeyboardCoordinates`; French `accessibility.announcements` and `screenReaderInstructions`), a vertical `SortableContext` of `group:<id>` headers, one per group of `row:<path>`, `useDroppable` for `group-body:<id>` and `ungrouped`, `DragOverlay` for the dragged row or header. `onDragEnd` → `dropTarget` → `updateGroups(moveTo | moveGroup)`. Only groupable rows use `useSortable`; disabled in rail mode. Row buttons (branch, ticket, trash) keep working because of the 5 px threshold.

- [ ] **Step 4: Add the E2E tests** to `tests/e2e/worktreeGroups.spec.ts` with a `drag(from: Locator, to: Locator)` helper using `page.mouse.move` to the source centre, `down()`, `move` to the target centre with `{ steps: 12 }`, `up()` (not `dragTo`: `@dnd-kit` listens to pointer events):
  - `drags a worktree into a group, then out to « Sans groupe »`
  - `orders worktrees inside a group` (two rows, swap, relaunch, order kept)
  - `orders groups` (two groups, drag the second header above the first, relaunch, order kept)
  - `drops on a collapsed group without expanding it`
  - `a click still selects a grouped worktree` (and the branch button still opens its dialog)
  - `a main worktree cannot be dragged` (drag it onto a group: still ungrouped)

- [ ] **Step 5: Run** `npm run typecheck && npm test && npm run test:e2e && npm audit --omit=dev --audit-level=high` — Expected: all PASS, audit clean.

- [ ] **Step 6: Commit** `feat(workspace): drag worktrees and groups to arrange them`

---

### Task 7: Documentation

**Files:**
- Modify: `CLAUDE.md` (Architecture: one bullet « Groupes de worktrees » pointing to `src/shared/worktreeGroups.ts`, `shell/worktreeGroups.ts`, `shell/groupStore.ts`, `AppStore.worktreeGroups`, `@dnd-kit`, and the spec)

- [ ] **Step 1: Add the bullet**, in French like the others.
- [ ] **Step 2: Commit** `docs: describe worktree groups in CLAUDE.md`
