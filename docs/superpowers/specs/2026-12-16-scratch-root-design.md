# One scratch root for everything Arc makes and throws away

## Problem

Arc writes disposable, machine-made folders in a dozen places: `%LOCALAPPDATA%\arc-wt` (run trees),
`arc-final` (Final's cargo slots, stores, vite caches), `arc-snap` (the snapshot app), `arc-node-modules` (shared
installs for trees whose lock differs), `<repo>-worktrees` beside each repo (`wsh agents start --worktree`), and
`%TEMP%\arc-*` (worker reports, Verify's changed-path lists and flaky files, plan diffs, Jira attachments, script
scratch). Defender real-time scanning of these cost 2-4 cores on 2026-12-16, and each folder needed its own admin
exclusion. One root lets one Defender exclusion, one Windows Search exclusion and one Storage look cover them.

## Decisions

### 1. The root is `<user cache dir>\arc-work`

On Windows `%LOCALAPPDATA%\arc-work`; `os.UserCacheDir()` elsewhere, as the run-tree root already resolves.

- Not `arc`: it collides case-insensitively with `%LOCALAPPDATA%\Arc`, the installer dir the uninstaller wipes.
- Not `arc-cache` or `arc-tmp`: the root holds live run trees and worker worktrees with unlanded work. A name that
  reads as "safe to delete" invites a blind wipe of those.
- Not `arc-scratch`: the user already keeps a hand-made `~\arc-scratch`; two folders with one name in different
  places would be confused.
- Short (8 chars): run trees must keep Windows tools under 260-char paths, and the snapshot and Final stores bind
  `data\wave.sock` under a 108-byte unix-socket cap.

### 2. Layout

| Subfolder | Was | Made by |
|---|---|---|
| `wt` | `arc-wt` | engine run trees, `.run` markers (`pkg/orchestrate/worktreeroot.go`) |
| `final` | `arc-final` | `scripts/cdp/final-verify.mjs` (`target[-N]`, `stores[-N]`, `vite[-N]`) |
| `snap` | `arc-snap` | `scripts/cdp/snapshot-dev.mjs` |
| `node-modules` | `arc-node-modules` | `scripts/worktree-junctions.mjs` |
| `worktrees` | `<parent>\<repo>-worktrees` | `gitinfo.CreateWorktree` (`wsh agents start --worktree`, project worktree create) |
| `tmp` | `%TEMP%\arc-*` | Arc's own temp files and dirs (below) |

`wt` stays two letters for the path budget. A worker worktree is `worktrees\<repo basename>-<8 hex of a hash of the
repo's cleaned absolute path, lower-cased on Windows>\<flattened branch>`: the hash keeps two repos with one
basename apart, which a bare basename would not, and CreateWorktree reuses an existing dir, so a collision would
silently hand one repo another's tree. Its length against the sibling layout depends on where the repo sits: for a
repo at `C:\Users\<u>\IdeaProjects\<repo>` the new prefix is about 25 chars longer, for one deeper it is shorter.
Worker worktrees never hit the 260 limit the nested `.waveterm\worktrees\<36-char id>-t-N` layout did, so the
hash's clarity wins over those chars.

A snapshot app (`ARC_SNAPSHOT=1`) keeps the sibling layout: it starts processes only under its own `snap\scratch`,
and a scratch repo's sibling worktree lies inside it while `arc-work\worktrees` does not.

Under `tmp` the `arc-` prefix goes (the root already says whose they are): `reports\<dag>\<task>.md` (worker
reports), `verify\<name>.txt` (changed-path lists), `verify-flaky-*.txt`, `plandiff-*`, `jira-<key>-*`, and the
scripts' `verify-*`, `mod-check-*`, `setup-fixture-*`.

### 3. One definition per language

- Go: `pkg/wavebase/scratch.go` holds the root name, the subfolder names, the legacy root names and the resolvers.
  Every Go caller goes through it. `wavebase` is a leaf package (it imports only `utilfn`), so `gitinfo`,
  `orchestrate`, `storagereport`, `jarvis` and `cmd/wsh` can all import it.
- Scripts: `scripts/scratchroot.mjs` mirrors it, including the `os.UserCacheDir` resolution that
  `scenarios-final.mjs`'s `arcWorktreeRoot` holds today (that copy goes). The scripts currently resolve
  `LOCALAPPDATA || ~/.cache`, which differs from Go off Windows; the mirror ends that.
- Two places match the layout rather than define it, since neither can import Go or Node: the arc mod's
  `ENGINE_TREE` guard regex (it runs inside Claude Code) and the frontend's `brainstormGoneText`. Each matches both
  the legacy and the new run-tree shape, with a comment naming `pkg/wavebase/scratch.go`.

Interface (Go):

```go
const ScratchRootName = "arc-work"
const ( ScratchRunTrees = "wt"; ScratchFinal = "final"; ScratchSnap = "snap"; ScratchWorktrees = "worktrees"; ScratchTmp = "tmp" )
const ( LegacyRunTreeRoot = "arc-wt"; LegacyFinalRoot = "arc-final"; LegacySnapRoot = "arc-snap" )
func ScratchRoot() string                         // <UserCacheDir>/arc-work; "" when there is no cache dir
func ScratchDir(name string) string               // <root>/<name>; "" when there is no root
func LegacyScratchDir(name string) string         // <UserCacheDir>/<name>; "" when there is no cache dir
func ScratchTempDir() string                      // <root>/tmp, created; os.TempDir() (logged) when it can't be
func UseScratchRootForTest(dir string) (restore func())
```

Interface (scripts): `scripts/scratchroot.mjs` exports `userCacheDir()`, `scratchDir(name)`,
`legacyScratchDir(name)`, `scratchTempDir()` (created) and the name constants (`SCRATCH`, `LEGACY`, the latter
including `nodeModules: "arc-node-modules"`, which only scripts use).

### 4. Old roots stay readable until empty; nothing is moved

Run trees and worktrees are named by absolute path in the store and in `~/.claude.json`, so no live one moves.

- Run trees: a key whose tree exists under the legacy `arc-wt` resolves there (the same rule the in-project
  `.waveterm\worktrees` legacy layout already gets), for both `worktreeDir` and `claimWorktreeDir`, so a run in
  flight at upgrade keeps its trees. Every new tree goes to `wt`. `SweepWorktreeRoot` sweeps both roots (folders
  and markers); the Storage scan lists both; the run-transcript grouping reads both roots' slugs; the claude-config
  prune treats both as scratch roots. `orchestrate.WorktreeRoots()` (new first, then legacy, each only when
  resolvable) is the one list callers use. Under `UseWorktreeRootForTest` the legacy root is off, so no package's
  tests read the real `%LOCALAPPDATA%\arc-wt`.
- A lane's fresh numbered path (`<dir>.N`, when a removal left `<dir>` behind) sits beside its base wherever the
  base resolved, the legacy root included: that only happens to a run in flight at upgrade, and the sweep empties
  it afterwards. Leftover listing reads every root's candidate for the key, so a legacy `<8>-t-1.1` whose base is
  gone is still found and removed.
- Final: new slots and stores in `final` (each slot pays one cold cargo build). Run trees branched before the change
  still carry the old `final-verify.mjs`, which keeps using `arc-final`; so the build-slot lock stays keyed on the
  legacy base path, and an old copy and a new one keep excluding each other per slot (at most three builds at
  once, as today). The Storage scan lists the legacy `arc-final` slots and stores beside the new ones as Kept rows,
  as today: an old copy may still build there, so Arc does not clear them. Deleting `%LOCALAPPDATA%\arc-final` by
  hand once no pre-change run is in flight is documented.
- Snapshot: `snapshot-dev.mjs` already wipes its base on every start; it now also removes a legacy `arc-snap` it
  finds. Its port check refuses before that while any dev app, an older snapshot included, holds 9222. A removal
  that fails on a held file logs the path and carries on: the new base does not need the old one gone.
- node-modules: installs go to the new cache; the 14-day unused-entry sweep runs over both caches, and a tree still
  linking a swept entry is re-pointed by its next prepare (today's rule).
- Worktrees: `WorktreePath` returns the legacy sibling path when that folder exists, so reuse and
  `RemoveWorktree` keep working for existing worker worktrees.
- `%TEMP%` leftovers are not touched; Windows temp cleanup ages them out.

### 5. `dev.arc.app-dev` stays

It is the dev app's store, not scratch: runs, channels and agents in it name absolute paths, and Tauri derives it
from the bundle identifier. Moving it without a migration starts the dev app on an empty store. It keeps its own
exclusion, which the user already has.

### 6. Not moved: names Arc does not choose

- Temp files agents make themselves (`mktemp` names like `arc-report-*`, `arc-lead-notes`): an agent picks those,
  and Arc sets no `TMPDIR` for agents. Setting one would move every tool's temp in agent shells (Python honours
  `TMPDIR`), a wider change than this goal.
- Arc's own temp files without an `arc-` prefix (`builder-check-*.md` and `brainstorm-judge-*.json` from
  `wshserver_brainstorm.go`, `waveterm-attach-*`, `agentedits-*`, `wave-consult-stderr-*`) stay in `%TEMP%`: each is
  small, so it costs Defender nothing measurable, and moving the attachment sweep would add a second legacy root for
  no gain. The others are removed by their maker or their own sweep; the builder-check and judge reports are not
  removed by anything, a small leak left as an open issue. The goal named the `arc-*` scratch; this keeps to it.
- `%LOCALAPPDATA%\arc-jv`, `arc-snap-target`, `arc-verify` and `arc-wt-backup-*` have no creator in the repo:
  sessions made them by hand for second dev apps and backups. The docs for a second dev app now put its
  `CARGO_TARGET_DIR` and `ARC_DEV_DATA_DIR` under `arc-work`, so the next one lands under the exclusion.

### 7. The `%TEMP%\arc-sessiontab-*` leak

`pi/extensions/waveterm-sessiontab.test.ts` makes a fresh `arc-sessiontab-*` dir in `beforeEach` as the
`PI_CODING_AGENT_DIR` and its `afterEach` only unsets the variable, so every test of every vitest run leaves one.
The `afterEach` removes the dir. It stays in the OS temp dir: it is a test's own temp, now cleaned up.

### 8. Storage labels derive from the path

The Storage surface's run-tree and Final-slot labels hard-code `arc-wt\` and `arc-final\`. They take the parent
folder's name instead, so a legacy row reads `arc-wt\1a2b3c4d` and a new one `wt\1a2b3c4d` with no layout literal in
the frontend. A `finalstores` row's path is the Final base itself, so it takes its own path's name:
`final\stores-* (N)` or `arc-final\stores-* (N)`.

### 9. The exclusion, documented

AGENTS.md (where dev setup lives) and `docs/orchestrator-guide.md` name the one exclusion:
`Add-MpPreference -ExclusionPath "$env:LOCALAPPDATA\arc-work"` in an admin PowerShell, and Settings > Privacy &
security > Searching Windows > Add an excluded folder. The legacy folders' exclusions can go once they are empty;
`%LOCALAPPDATA%\arc-final` is deleted by hand once no run from before the change is in flight.
Every doc that names an old path (`orchestrator-guide.md`, `docs/reference/cdp-run-fixtures.md`,
`cdp-verification.md`, `surface-review.md`) names the new one.
