# One scratch root for Arc's disposable folders

**Spec:** `docs/superpowers/specs/2026-12-16-scratch-root-design.md`
**Verify:** `node scripts/verify.mjs ./pkg/... ./cmd/...`
**Check:** `go build ./... && go vet ./pkg/wavebase ./pkg/orchestrate ./pkg/storagereport ./pkg/jarvis ./pkg/gitinfo ./cmd/wsh/cmd && task check:ts`
**Final:** `node scripts/cdp/final-verify.mjs settings-storage final-stage rendered-bs-run`

### Task 1: The scratch root, defined once in Go and once in scripts
**Depends on:** none
**Files:** `pkg/wavebase/scratch.go`, `pkg/wavebase/scratch_test.go`, `scripts/scratchroot.mjs`, `scripts/scratchroot.test.mjs`

**What to build:** the single definition of `<user cache dir>\arc-work` and its layout (spec decisions 1-3), in
Go and its scripts mirror. No caller changes here. The scripts' `userCacheDir()` reproduces `os.UserCacheDir`
(LOCALAPPDATA on Windows, `~/Library/Caches` on macOS, `XDG_CACHE_HOME || ~/.cache` elsewhere).

**Interfaces:**
- Go (`pkg/wavebase`): `ScratchRootName = "arc-work"`; `ScratchRunTrees = "wt"`, `ScratchFinal = "final"`,
  `ScratchSnap = "snap"`, `ScratchWorktrees = "worktrees"`, `ScratchTmp = "tmp"`; `LegacyRunTreeRoot = "arc-wt"`,
  `LegacyFinalRoot = "arc-final"`, `LegacySnapRoot = "arc-snap"`; `ScratchRoot() string`,
  `ScratchDir(name string) string`, `LegacyScratchDir(name string) string`, `ScratchTempDir() string`,
  `UseScratchRootForTest(dir string) (restore func())`.
- Scripts (`scripts/scratchroot.mjs`): `userCacheDir()`, `scratchDir(name)`, `legacyScratchDir(name)`,
  `scratchTempDir()`, `SCRATCH` = `{runTrees: "wt", final: "final", snap: "snap", nodeModules: "node-modules",
  worktrees: "worktrees", tmp: "tmp"}`, `LEGACY` = `{runTrees: "arc-wt", final: "arc-final", snap: "arc-snap",
  nodeModules: "arc-node-modules"}`.

**Acceptance:**
- `ScratchRoot()` is `<os.UserCacheDir()>/arc-work`; `ScratchDir`/`ScratchRoot` are "" when there is no cache dir,
  and `ScratchDir` follows `UseScratchRootForTest`.
- `ScratchTempDir()` creates `<root>/tmp` and returns it; when it cannot, it logs why and returns `os.TempDir()`.
- `scratchDir(SCRATCH.runTrees)` on Windows equals Go's `ScratchDir(ScratchRunTrees)` for the same LOCALAPPDATA;
  `scratchTempDir()` creates its dir.

### Task 2: Run trees and the engine's temp files under the new root
**Depends on:** Task 1 (wavebase scratch resolvers)
**Files:** `pkg/orchestrate/worktreeroot.go`, `pkg/orchestrate/worktreeroot_test.go`, `pkg/orchestrate/storageseam.go`, `pkg/orchestrate/worktree.go`, `pkg/orchestrate/worktree_test.go`, `pkg/orchestrate/engine.go`, `pkg/orchestrate/engine_test.go`, `pkg/orchestrate/verify.go`, `pkg/orchestrate/planreview.go`, `pkg/orchestrate/planreviewround2_test.go`, `scripts/cdp/scenarios-final.mjs`

**What to build:** new engine trees and `.run` markers go to `ScratchDir(ScratchRunTrees)`; a key whose tree
exists under the legacy `LegacyScratchDir(LegacyRunTreeRoot)` resolves there in both `worktreeDir` and
`claimWorktreeDir` (after the in-project legacy check, before the new root), using that root's own marker for the
short name. `SweepWorktreeRoot` sweeps each root's folders and markers. `claimLaneTreeDir`'s numbered fresh path
stays beside its base wherever the base resolved (the legacy root included); `leftovers` lists the key's candidate
dir and its `.N` siblings under every root, so a legacy `.N` whose base is gone is still found. `WorkerReportPath` becomes
`<ScratchTempDir>/reports/<dag>/<task>.md` (forward slashes kept); Verify's changed-path list
`<ScratchTempDir>/verify/<name>.txt`; the flaky file `verify-flaky-*.txt` and the plan diff dir `plandiff-*` are
made in `ScratchTempDir()`. `scenarios-final.mjs` drops its `arcWorktreeRoot` copy for `scratchroot.mjs`, and step
0b checks the landing tree is under `scratchDir(SCRATCH.runTrees)`.

**Interfaces:** `orchestrate.WorktreeRoots() []string`: the new root first, then the legacy one, each only when
resolvable. `WorktreeRoot()` stays the new root. `UseWorktreeRootForTest(dir)` keeps its signature and turns the
legacy root off; `UseLegacyWorktreeRootForTest(dir string) (restore func())` sets it for tests. Both act on one
(root, legacy) state: the later call wins, and each restore puts back exactly the pair it found, so nested
overrides unwind in reverse order.

**Acceptance:**
- A key with no tree anywhere resolves and is claimed under `<cache>/arc-work/wt`, named `<8><suffix>`.
- A key whose tree exists under the legacy root resolves and is claimed there, including a full-key name the
  legacy marker forces; a new lane of that same run goes to the new root.
- The sweep removes a finished run's `.git`-less folder and orphaned marker under either root, and leaves a live
  run's under either.
- A held legacy `<8>-t-1` gets its fresh path `<8>-t-1.1` under the legacy root; a legacy `<8>-t-1.1` left with
  no base is listed and removed as a leftover.
- `WorkerReportPath("dag-1","t-2")` is under `ScratchTempDir()`; `docDiff`'s output names neither
  `ScratchTempDir()` nor `plandiff-` (the round-2 test asserts on those, not the old names); under
  `UseWorktreeRootForTest` no test reads the real `%LOCALAPPDATA%\arc-wt`.
- Scenario `final-stage` step 0b passes: the run's landing tree is under `arc-work\wt`.

### Task 3: Storage scan reads both roots; labels from the path
**Depends on:** Task 2 (`orchestrate.WorktreeRoots`, `UseLegacyWorktreeRootForTest`)
**Files:** `pkg/storagereport/scan.go`, `pkg/storagereport/scan_test.go`, `pkg/storagereport/transcripts.go`, `pkg/storagereport/transcripts_test.go`, `pkg/storagereport/maintest_test.go`, `pkg/storagereport/clear_test.go`, `pkg/wshrpc/wshrpctypes_storage.go`, `frontend/app/view/agents/storagemodel.ts`, `frontend/app/view/agents/storagemodel.test.ts`, `frontend/app/view/agents/storagefixtures.ts`, `frontend/app/view/agents/storagefixtures.test.ts`, `scripts/cdp/scenarios-settings.mjs`

**What to build:** the Storage scan lists run-tree rows under every `WorktreeRoots()` entry, groups run
transcripts by both roots' slugs, and lists Final slots and stores under both `ScratchDir(ScratchFinal)` and the
legacy `arc-final` base (a stores row per base). The `finalOut` patterns under LOCALAPPDATA and `%TEMP%` stay. The
probe that reads trees for a transcript row reads both roots. The scan's test seams move both roots and both Final
bases off the real dirs. `wshrpctypes_storage.go`'s comments name the new layout (run `task generate` and commit
its output only if it changes). Final slot and stores rows of both bases stay Kept, as today (spec decision 4). The
frontend's `runtree` and `finalslot` labels take the parent folder's name in place of the `arc-wt\` /
`arc-final\` literals; a `finalstores` row, whose path is the base itself, takes its own path's name (spec decision
8). The storage fixtures gain a run tree under `arc-work\wt`, a slot under `arc-work\final` and a stores row for
`arc-work\final`, beside the legacy ones; the fixture and model tests' counts follow.

**Acceptance:**
- A scan with trees under both roots lists both, each with its run's owner; clearing one removes only it.
- Final slots and stores under both bases are listed as Kept; a slot's label reads `final\target` under the new
  base and `arc-final\target` under the legacy one; a stores row reads `final\stores-* (N)` / `arc-final\stores-* (N)`.
- A run's transcript folders keyed by either root's slug fold into its run-transcripts row.
- Scenario `settings-storage` gains a step that reads the new rows' labels (`wt\<key>`, `final\target`,
  `final\stores-* (N)`) beside the legacy ones, and passes.

### Task 4: Claude-config prune roots, wsh Jira temp, and the sessiontab leak
**Depends on:** Task 1 (wavebase scratch resolvers)
**Files:** `pkg/jarvis/claudeprune.go`, `pkg/jarvis/claudeprune_test.go`, `cmd/wsh/cmd/wshcmd-jira.go`, `cmd/wsh/cmd/wshcmd-jira_test.go`, `pi/extensions/waveterm-sessiontab.test.ts`

**What to build:** `claudeScratchRoots` is the temp dir, `ScratchRoot()` (it covers `wt`, `snap\scratch`,
`worktrees` and `tmp`), and the legacy `arc-wt` and `arc-snap\scratch`. `jiraAttachmentDir` with no `out` makes
`jira-<key>-*` under `ScratchTempDir()`. The sessiontab test's `afterEach` removes the `PI_CODING_AGENT_DIR` it
made (spec decision 7).

**Acceptance:**
- A gone folder's entry under the new root, under the legacy `arc-wt`, or under legacy `arc-snap\scratch` is
  dropped; a sibling like `arc-work-other\x` is kept.
- Two Jira downloads with no `--out` get distinct dirs under `ScratchTempDir()`.
- A vitest run of `waveterm-sessiontab.test.ts` leaves no `arc-sessiontab-*` dir in the temp dir.

### Task 5: Worker worktrees under the new root
**Depends on:** Task 1 (wavebase scratch resolvers, `UseScratchRootForTest`)
**Files:** `pkg/gitinfo/gitinfo.go`, `pkg/gitinfo/gitinfo_test.go`, `pkg/agentworker/start_test.go`

**What to build:** `WorktreePath(repo, branch)` returns
`<ScratchDir(ScratchWorktrees)>/<repo basename>-<8 hex of a hash of the cleaned absolute repo path, lower-cased
on Windows>/<flattened branch>`, except that the legacy sibling `<parent>/<basename>-worktrees/<branch>` wins
when that folder exists; with no scratch root, or in a snapshot app (`wavebase.IsSnapshot()`, spec decision 2), it
is the legacy path. CreateWorktree and RemoveWorktree keep going through it. Tests point the root at a temp dir.

**Acceptance:**
- In a snapshot app a scratch repo's worktree path is its sibling, inside `SnapshotScratchDir()`.
- Two repos with the same basename in different parents get different worktree paths for the same branch.
- A branch whose legacy sibling worktree exists resolves to it, so CreateWorktree reuses it and RemoveWorktree
  removes it.
- `wsh agents start --worktree` (agentworker) creates its tree under the new root.

### Task 6: Scripts' roots: Final, snapshot, node-modules cache, script temp
**Depends on:** Task 1 (`scripts/scratchroot.mjs`)
**Files:** `scripts/cdp/final-verify.mjs`, `scripts/cdp/final-verify.test.mjs`, `scripts/cdp/snapshot-dev.mjs`, `scripts/worktree-junctions.mjs`, `scripts/worktree-junctions.test.mjs`, `scripts/verify.mjs`, `scripts/claude-mod-load-check.mjs`, `scripts/cdp/setup-fixtures.mjs`

**What to build:** `FINAL_BASE` is `scratchDir(SCRATCH.final)` (slot names unchanged inside it). The build-slot
lock (`buildLockPath`) stays keyed on the legacy base path `legacyScratchDir(LEGACY.final)`, so a pre-change copy of
this script on `arc-final` and this one exclude each other per slot (spec decision 4). The snapshot
base is `scratchDir(SCRATCH.snap)`; after its port check it also removes `legacyScratchDir(LEGACY.snap)` when
present, and a removal that fails logs the path and carries on. `worktree-junctions.mjs` installs into `scratchDir(SCRATCH.nodeModules)` and runs its 14-day unused-entry
sweep over that and `legacyScratchDir(LEGACY.nodeModules)`. `verify.mjs`, `claude-mod-load-check.mjs` and
`setup-fixtures.mjs`'s default make their temp dirs (`verify-*`, `mod-check-*`, `setup-fixture-*`) under
`scratchTempDir()`. No `LOCALAPPDATA || ~/.cache` resolution is left in these files.

**Acceptance:**
- final-verify's slot target dirs and store dirs resolve under `arc-work\final`, and slot N's lock path is the
  one the pre-change script computes for slot N.
- worktree-junctions sweeps an entry unused for 14 days from the legacy cache and never installs into it.
- `node scripts/verify.mjs` leaves its temp dir under `arc-work\tmp` and still removes it.
- Scenario `final-stage` runs green through the new `FINAL_BASE`.

### Task 7: Path matchers know the new run-tree layout
**Depends on:** none
**Files:** `claude/arc-mod/hooks/guard-core.ts`, `claude/arc-mod/hooks/guard-core.test.ts`, `cmd/wsh/cmd/claude-mod/hooks/guard-core.ts`, `frontend/app/view/agents/brainstormmodel.ts`, `frontend/app/view/agents/brainstormmodel.test.ts`, `scripts/cdp/scenarios-rendered-bs-run.mjs`

**What to build:** the arc mod's `ENGINE_TREE` matches `arc-work\wt\<key>` as well as `arc-wt\<key>` and
`.waveterm\worktrees\<key>`; `task sync:claudemod` refreshes the tracked copy. `brainstormGoneText` recognises a
path under either `arc-work\wt\<key>` or `arc-wt\<key>` and names the worktree by that relative form. Each carries
a comment naming `pkg/wavebase/scratch.go` as the layout's definition.

**Acceptance:**
- The guard refuses `git push` from a cwd under `...\arc-work\wt\1a2b3c4d-t-1` and still from `arc-wt`; a lookalike
  such as `...\arc-workx\wt\x` is not matched.
- The gone text for a path under `arc-work\wt\be10d02a` names `arc-work\wt\be10d02a`; the legacy case is unchanged.
- `task check:claudemod` passes; scenario `rendered-bs-run` seeds its brainstorm under `arc-work\wt\<worktree>`
  and its gone-text step reads `It lived in a run's worktree (arc-work\wt\<worktree>), which has been removed.`

### Task 8: Document the root and its one exclusion
**Depends on:** none
**Files:** `AGENTS.md`, `docs/orchestrator-guide.md`, `docs/reference/cdp-run-fixtures.md`, `docs/reference/cdp-verification.md`, `docs/reference/surface-review.md`

**What to build:** AGENTS.md's build-and-run section and `docs/orchestrator-guide.md` ("Where a run lands") each
gain the scratch root: what lives under `arc-work`, that `dev.arc.app-dev` stays outside (spec decision 5), and
the one exclusion (`Add-MpPreference -ExclusionPath "$env:LOCALAPPDATA\arc-work"` in an admin PowerShell; Settings
> Privacy & security > Searching Windows > Add an excluded folder), with the note that the legacy folders'
exclusions can go once they are empty and that `%LOCALAPPDATA%\arc-final` is deleted by hand once no pre-change
run is in flight (Storage keeps its rows as Kept). Every doc path
naming `arc-wt`, `arc-final`, `arc-snap` or `<temp>/arc-reports` names the new location, with the legacy root
mentioned where a reader may still find trees. cdp-verification's second-dev-app section puts its
`CARGO_TARGET_DIR` and `ARC_DEV_DATA_DIR` under `%LOCALAPPDATA%\arc-work` and names the prune's new roots.

**Acceptance:**
- `grep -rn "arc-wt\|arc-final\|arc-snap\|arc-reports" AGENTS.md docs/orchestrator-guide.md docs/reference` shows
  only lines that name a legacy root as legacy.
