# Audit fixes B: Code tree: New file, rename, search and peek fixes

**Effort:** effort:0b44392b-967f-497e-8ec1-5111536fba84
**Verify:** `node scripts/verify.mjs ./pkg/wshrpc/wshremote`

Fixes for findings from the 12-09 Arc audit. Every task follows the rules in its text; the kickoff file is `C:\Users\kael02\IdeaProjects\obsidian_vault\efforts\0b44392b-967f-497e-8ec1-5111536fba84-kickoff.md`.

### Task 1: New file and rename never clobber or strand files
**Chunk:** high b2b-R1: New file over a name the index does not list truncates the existing file to zero bytes
**Chunk:** low b2b-R2: A case-only rename in the Code tree always fails with "already exists"
**Chunk:** low b2b-R3: Renaming a file or folder leaves its review comments on the old path
**Files:** `frontend/app/view/code/codestore.ts`, `frontend/app/view/code/codestore.test.ts`, `frontend/app/view/code/codereviewstore.ts`, `frontend/app/view/code/codereviewstore.test.ts`, `pkg/wshrpc/wshremote/wshremote_file.go`, `pkg/wshrpc/wshremote/wshremote_file_test.go`

Read the kickoff file first and weigh every call against it: `C:\Users\kael02\IdeaProjects\obsidian_vault\efforts\0b44392b-967f-497e-8ec1-5111536fba84-kickoff.md` (done line, non-goals, failure criteria).

For each finding below: line numbers are from main 509e73aba and may have moved, so first confirm it still holds in the current code. If it no longer holds, change nothing for it and say so in your completion report, naming the finding id and the reason. Otherwise fix the root cause along its fix direction with the least code that closes it: you decide the design and record the call in your report. A fix for a narrow race must stay in proportion to the bug (the kickoff counts out-of-proportion machinery as a failure). Prove each fix with a focused unit test (vitest beside the model, or a table-driven Go test), joining the existing table for that function when one exists; per the kickoff, no scenario steps or dev-app checks. Duplicate findings in one task are one bug: fix it once.

Pinned directions (lead's call, over the per-finding fix directions where they differ):
- R1: refuse an existing path with a stat before the write in `createEntry` (`RpcApi.FileInfoCommand`, which resolves `{ notfound: true }` for a missing path rather than throwing), reporting "already exists" through `codeMutateErrorAtom` as other create failures do. On NTFS the stat also finds a case variant, so leave `validateName` and `codemutate.ts` unchanged, and add no create-exclusive RPC option (it would need wshrpc type changes and `task generate`). The stat-then-write gap is a narrow race the kickoff keeps out of scope.
- R2: the fix is in `RemoteFileMoveCommand` (`pkg/wshrpc/wshremote/wshremote_file.go`); that package has no test file, so add `wshremote_file_test.go` with a test that a case-only rename (`a.txt` -> `A.txt` in a temp dir) succeeds and leaves the new name on disk, and that a move onto a different existing file is still refused.
- R3: `codeReviewsAtom` lives in `codereviewstore.ts`, which already imports `codestore.ts`; do not add the reverse import (a module cycle). Put the path rewrite where it fits without one (for example a helper in `codereviewstore.ts` called from the rename's caller, or moving the atom) and test it in `codereviewstore.test.ts` or `codestore.test.ts`.

#### Finding b2b-R1

high b2b-R1: New file over a name the index does not list truncates the existing file to zero bytes

frontend/app/view/code/codestore.ts:788. `createEntry` creates a file with `FileCreateCommand`, which goes through `wshfs.PutFile` (pkg/remote/fileshare/wshfs/wshfs.go:149 forces `Opts.Truncate = true`) and so opens the path with `O_CREATE|O_TRUNC` instead of refusing an existing file, while the only "exists" guard is `validateName` against the index snapshot, which lists neither gitignored files nor anything created since the last refresh and compares names case-sensitively.
Trigger: In a repository with a gitignored `.env` (or `appsettings.Local.json`, a scratch file, anything `ls-files --cached --others --exclude-standard` omits, pkg/gitinfo/gitinfo.go:1327), the tree does not show it; the user picks New file at that folder and types `.env`. `validateName` finds no match, `FileCreateCommand` truncates the real file to 0 bytes, and since it is ignored git has no copy. Same with a case variant of a listed file on NTFS (`readme.md` when `README.md` exists: `validateName` compares exactly, the OS opens README.md and truncates it, losing its uncommitted edits), and with a file an agent wrote after the index loaded (there is no watcher, by design). The comment at codemutate.ts:6 says "the write still surfaces the backend's error instead of trusting this", but the backend raises none.
Fix direction: Make create refuse an existing path at the backend (a create-exclusive flag on FileCreateCommand mapping to `O_EXCL`, or a stat before the write in `createEntry` that reports "already exists"), and compare names case-insensitively in `validateName` on Windows.
Audit confidence: traced (createEntry -> FileCreateCommand -> wshfs.PutFile Truncate=true -> RemoteWriteFileCommand O_TRUNC, wshremote_file.go:476). Since 11-12: no. Known: none. Report: credit-runs/audit/b2b-report.md (main 45c383af6).
Re-check (holds, at main 509e73aba): createEntry sends FileCreateCommand (frontend/app/view/code/codestore.ts:788) -> wshfs.PutFile forces Opts.Truncate=true (pkg/remote/fileshare/wshfs/wshfs.go:148) -> RemoteWriteFileCommand opens with O_CREATE|O_WRONLY|O_TRUNC and never refuses an existing file (pkg/wshrpc/wshremote/wshremote_file.go:473-485). The only guard is validateName's exact-string match against the index (codemutate.ts:44-46), and the index is `ls-files --cached --others --exclude-standard` (pkg/gitinfo/gitinfo.go:1327), so a gitignored file, a case variant on NTFS, or a file written since the last refresh is truncated to 0 bytes with no error.

#### Finding b2b-R2

low b2b-R2: A case-only rename in the Code tree always fails with "already exists"

frontend/app/view/code/codestore.ts:827. `renamePath` sends `FileMoveCommand`, whose `RemoteFileMoveCommand` (pkg/wshrpc/wshremote/wshremote_file.go:393) refuses any destination `os.Stat` finds, and on NTFS the source itself is found under the new casing, so a rename that only changes case can never succeed although `NameInput` accepts it.
Trigger: F2 on `readme.md`, type `README.md`, Enter: `validateName` passes (it excludes the row's own path and compares exactly), the move returns `destination "...README.md" already exists`, and the tree shows "Could not rename readme.md: ...". The file keeps its old case.
Fix direction: In `RemoteFileMoveCommand`, allow the move when the destination stat is the same file as the source (`os.SameFile`), letting `os.Rename` do the case change.
Audit confidence: traced. Since 11-12: no. Known: none. Report: credit-runs/audit/b2b-report.md (main 45c383af6).
Re-check (holds, at main 509e73aba): renamePath proceeds when next !== rel, so a case-only change is sent (codestore.ts:822-833), and NameInput's validateName compares paths exactly (codemutate.ts:45; codetreepane.tsx:353). RemoteFileMoveCommand refuses whenever os.Stat(dest) succeeds (pkg/wshrpc/wshremote/wshremote_file.go:393-398), which on case-insensitive NTFS (the only packaged target) finds the source itself, so the rename always fails with "already exists".

#### Finding b2b-R3

low b2b-R3: Renaming a file or folder leaves its review comments on the old path

frontend/app/view/code/codestore.ts:843. `carryRename` moves the drafts, open buffer, cursor, history and session dirs to the new path but not `codeReviewsAtom`, whose comments name files by relative path, so a rename strands them under a path that no longer exists.
Trigger: Add a comment on `src/util.ts` (Alt+M), then F2-rename it (or its folder) to `src/helpers.ts`. The review bar still lists `src/util.ts`; `sendReview`'s `reanchored` only re-anchors comments whose path equals the open file, so the stale comment is sent with its old line numbers and the handoff file tells the agent to look at a file that is gone.
Fix direction: In `carryRename`, rewrite the project's comment paths with `renamedPath(c.path, rel, next)`, as the history entries are.
Audit confidence: traced. Since 11-12: no. Known: none. Report: credit-runs/audit/b2b-report.md (main 45c383af6).
Re-check (holds, at main 509e73aba): carryRename (codestore.ts:843-865) rewrites drafts, open file, cursor, history and session dirs but never codeReviewsAtom (written only in codereviewstore.ts:145/181/189). sendReview's reanchored touches only comments whose path equals the open file (codereviewstore.ts:149-152), so a renamed file's comments go out under the old, missing path. Correction: the line numbers stay right (a rename does not move lines); the defect is the stale path.

### Task 2: A slow go-to-definition does not land after the user moved on
**Chunk:** low b2b-R9: A slow go-to-definition lands after the user moved on, replacing their search or jumping away from the file they opened
**Files:** `frontend/app/view/code/codestore.ts`, `frontend/app/view/code/codestore.test.ts`, `frontend/app/view/code/codesearchstore.ts`

Note: `runSearch` lives in `codesearchstore.ts` (the search pane calls it directly, and `codesearchstore.ts` imports nothing from `codestore.ts`), so the token's bump on a new search belongs there, for example a counter `codesearchstore.ts` exports and `runSearch` increments, which `goToDefinition` reads before and after its grep. Keep `codesearchstore.ts` free of any import from `codestore.ts`.

Read the kickoff file first and weigh every call against it: `C:\Users\kael02\IdeaProjects\obsidian_vault\efforts\0b44392b-967f-497e-8ec1-5111536fba84-kickoff.md` (done line, non-goals, failure criteria).

For each finding below: line numbers are from main 509e73aba and may have moved, so first confirm it still holds in the current code. If it no longer holds, change nothing for it and say so in your completion report, naming the finding id and the reason. Otherwise fix the root cause along its fix direction with the least code that closes it: you decide the design and record the call in your report. A fix for a narrow race must stay in proportion to the bug (the kickoff counts out-of-proportion machinery as a failure). Prove each fix with a focused unit test (vitest beside the model, or a table-driven Go test), joining the existing table for that function when one exists; per the kickoff, no scenario steps or dev-app checks. Duplicate findings in one task are one bug: fix it once.

#### Finding b2b-R9

low b2b-R9: A slow go-to-definition lands after the user moved on, replacing their search or jumping away from the file they opened

frontend/app/view/code/codestore.ts:1375. `goToDefinition` guards its late grep result only against a project change; it carries no token against a newer search, file open or definition lookup, and its error path (line 1395) checks nothing at all.
Trigger: In a large repo press F12 on a name (the grep can take seconds; GREP_RPC_TIMEOUT_MS is 20 s). Meanwhile (a) type a query in Search and press Enter: when the definition grep lands, `showSearch` sets `current.token = ""` (dropping the user's in-flight search) and overwrites the query input, options and results with the definition pattern; or (b) click another file in the tree: if the definition grep has exactly one hit, `openInCode` opens that file over the one the user just chose and pushes it on history; or (c) press F12 on a second name: whichever grep returns last wins, so the list or jump can be for the first name. Case (a) also happens on the catch path after a project switch, showing the error in the new project's pane.
Fix direction: Give definition lookups a token (bumped by `runSearch`, `openPath` and a new lookup) and drop a result whose token is stale, in both the success and catch paths.
Audit confidence: traced. Since 11-12: no. Known: none. Report: credit-runs/audit/b2b-report.md (main 45c383af6).
Re-check (holds, at main 509e73aba): goToDefinition's only staleness check after the grep is the project path (frontend/app/view/code/codestore.ts:1375-1377), and the catch path (line 1395) checks nothing. showSearch clears current.token and overwrites query, opts and results (codesearchstore.ts:97-104), dropping a newer hand-typed search, and a single hit calls openInCode over whatever file was opened meanwhile (line 1384). Nothing orders two concurrent lookups, so the last grep to return wins.

### Task 3: Search and peek read only current, complete results
**Depends on:** Task 2 (both edit `codesearchstore.ts`)
**Chunk:** low b2b-R4: A search cleared while a grep is in flight shows that grep's results under an empty query
**Chunk:** low b2b-R5: The peek's partial-path match calls a match unique from a file list cut at 20,000 paths
**Files:** `frontend/app/view/code/codesearchstore.ts`, `frontend/app/view/code/codepeekstore.ts`, `frontend/app/view/code/codepeekstore.test.ts`

Read the kickoff file first and weigh every call against it: `C:\Users\kael02\IdeaProjects\obsidian_vault\efforts\0b44392b-967f-497e-8ec1-5111536fba84-kickoff.md` (done line, non-goals, failure criteria).

For each finding below: line numbers are from main 509e73aba and may have moved, so first confirm it still holds in the current code. If it no longer holds, change nothing for it and say so in your completion report, naming the finding id and the reason. Otherwise fix the root cause along its fix direction with the least code that closes it: you decide the design and record the call in your report. A fix for a narrow race must stay in proportion to the bug (the kickoff counts out-of-proportion machinery as a failure). Prove each fix with a focused unit test (vitest beside the model, or a table-driven Go test), joining the existing table for that function when one exists; per the kickoff, no scenario steps or dev-app checks. Duplicate findings in one task are one bug: fix it once.

#### Finding b2b-R4

low b2b-R4: A search cleared while a grep is in flight shows that grep's results under an empty query

frontend/app/view/code/codesearchstore.ts:58. `runSearch` returns on an empty query (setting idle) without invalidating `current.token`, so the grep already in flight still matches the token and writes its "done" state after the clear.
Trigger: In Code's Search column type `foo`, press Enter (a large repo, so the grep takes a second or more), select the input text, delete it and press Enter. The pane goes idle, then the `foo` grep returns, `current.token` is still `...|foo|...`, and `codeSearchAtom` becomes `{kind:"done", query:"foo", matches...}`: the results of a search the user cleared appear under an empty input. Toggling a flag on an empty query does the same (`toggle` calls `search` whenever state is not idle).
Fix direction: Set `current.token = ""` in the empty-query branch of `runSearch` (as `resetSearch` and `showSearch` do).
Audit confidence: traced. Since 11-12: no. Known: a2b report "noted but not filed" (codesearchstore.ts:56); filed here per the owner's rule. Report: credit-runs/audit/b2b-report.md (main 45c383af6).
Re-check (holds, at main 509e73aba): runSearch's empty-query branch sets idle and returns without clearing current.token (frontend/app/view/code/codesearchstore.ts:58-61), unlike showSearch/resetSearch (lines 98, 108). The in-flight grep's token check at line 68 still matches, so its results land as done under the cleared input. The pane's Enter and flag toggle both call runSearch with the empty query (codesearchpane.tsx:64-84).

#### Finding b2b-R5

low b2b-R5: The peek's partial-path match calls a match unique from a file list cut at 20,000 paths

frontend/app/view/code/codepeekstore.ts:174. `findPartialPath` passes `GitListFilesCommand`'s `files` to `uniqueSuffixMatch` and ignores `truncated`, so in a repository over the 20,000-path cap (pkg/gitinfo/gitinfo.go:1306) one hit in the listed part is taken as the unique match although another file ending the same way may sit past the cut.
Trigger: In a large monorepo, an agent prints `src/index.ts` (a partial path that is missing at the cwd); the first 20,000 sorted paths contain `apps/a/src/index.ts` and the cut-off tail holds `packages/z/src/index.ts`. The peek opens `apps/a/src/index.ts` as if it were the only file that path can mean, instead of the honest missing state; the agent meant the other one.
Fix direction: When the list is `truncated`, refuse the partial match (return null) or say the match may be ambiguous.
Audit confidence: traced. Since 11-12: yes (8fb812859). Known: a2b report "noted but not filed" (codepeekstore.ts:174). Report: credit-runs/audit/b2b-report.md (main 45c383af6).
Re-check (holds, at main 509e73aba): findPartialPath passes list.files to uniqueSuffixMatch and never reads list.truncated (frontend/app/view/code/codepeekstore.ts:174-175), and the RPC does return Truncated once ListFiles cuts the sorted list at 20,000 (pkg/gitinfo/gitinfo.go:1340-1344, wshserver_git.go:65), so one hit in the listed part reads as unique (codepeekmodel.ts:106-107). It needs a repo over 20k files with a same-suffix path past the cut, which is as narrow as the report says.

### Task 4: Diff vs HEAD, timeline clicks and the retired startup surface
**Depends on:** none
**Chunk:** low b2b-R10: The open Diff vs HEAD keeps the pre-commit HEAD after HEAD moves, so committed changes still show as uncommitted
**Chunk:** low b2b-R8: Timeline rows headed by task-merge-failed, task-escalated, task-skipped or task-goalpost select nothing on click
**Chunk:** low a2b-R4 (holds-weaker): A startup surface saved as the retired "radar" opens Arc on a blank surface
**Files:** `frontend/app/view/code/codediffview.tsx`, `frontend/app/view/orchestrate/timelinefilter.ts`, `frontend/app/view/orchestrate/timelinefilter.test.ts`, `frontend/app/view/agents/cockpitprefsstore.ts`, `frontend/app/view/agents/cockpitprefsstore.test.ts`

Tests for this task, over the general line below: R10 is a `useEffect` dependency in `codediffview.tsx` with no model to unit-test, so it gets no test (the repo rule for a rendering fix). For R8, Go's `RunEventKind` constants are not generated to TypeScript, so a vitest case over the four added kinds (joining the existing `eventClickTarget` table) is enough; no test over every Go kind.

Read the kickoff file first and weigh every call against it: `C:\Users\kael02\IdeaProjects\obsidian_vault\efforts\0b44392b-967f-497e-8ec1-5111536fba84-kickoff.md` (done line, non-goals, failure criteria).

For each finding below: line numbers are from main 509e73aba and may have moved, so first confirm it still holds in the current code. If it no longer holds, change nothing for it and say so in your completion report, naming the finding id and the reason. Otherwise fix the root cause along its fix direction with the least code that closes it: you decide the design and record the call in your report. A fix for a narrow race must stay in proportion to the bug (the kickoff counts out-of-proportion machinery as a failure). Prove each fix with a focused unit test (vitest beside the model, or a table-driven Go test), joining the existing table for that function when one exists; per the kickoff, no scenario steps or dev-app checks. Duplicate findings in one task are one bug: fix it once.

#### Finding b2b-R10

low b2b-R10: The open Diff vs HEAD keeps the pre-commit HEAD after HEAD moves, so committed changes still show as uncommitted

frontend/app/view/code/codediffview.tsx:103. `CodeDiffView` loads the committed copy only when `[path, ref]` changes, and `ref` is the literal "HEAD", so a refresh that sees HEAD move (`loadStatus` sets `codeHeadShaAtom`, codestore.ts:506) never reloads `codeHeadAtom`; blame was fixed for the same cause (fable-surf-code R11) by keying on `codeHeadShaAtom`, the diff was not.
Trigger: On Code with a modified file open in Diff (vs HEAD), commit that file from a terminal or let an agent commit it, then press Refresh index (or any agent edit fires `useRecheckOnAgentEdit` -> `revalidateIndex`). The Changed column and tree marks drop the file (status now clean), while the Diff pane still diffs the working text against the old HEAD text and shows the committed hunks as pending changes. It corrects only on a file change, a view-mode switch or leaving and returning to Code.
Fix direction: Add `codeHeadShaAtom` to the effect's dependencies (for `ref === "HEAD"`), or have `loadStatus` reload the committed copy of the open file when the sha changes.
Audit confidence: traced. Since 11-12: no. Known: none (same cause as fable-surf-code R11, fixed for blame only). Report: credit-runs/audit/b2b-report.md (main 45c383af6).
Re-check (holds, at main 509e73aba): CodeDiffView reloads the committed copy only on [path, ref] (frontend/app/view/code/codediffview.tsx:103-109), and ref is the literal "HEAD" for the head target (line 101). loadStatus updates codeHeadShaAtom (codestore.ts:506) but never reloads codeHeadAtom, and loadCommitted has no other caller (codestore.ts:561), so after a commit plus refresh the diff still compares against the old HEAD text. Blame, by contrast, keys on codeHeadShaAtom (codeblamecolumn.tsx:41).

#### Finding b2b-R8

low b2b-R8: Timeline rows headed by task-merge-failed, task-escalated, task-skipped or task-goalpost select nothing on click

frontend/app/view/orchestrate/timelinefilter.ts:85. `TASK_TARGET_KINDS` has no entry for four task-scoped kinds the engine emits with a `taskid` (`task-merge-failed`, pkg/orchestrate/mutation.go:576; `task-escalated`; `task-skipped`; `task-goalpost`), so `eventClickTarget` returns `{kind:"none"}` and the rail's row click does not select the task, although `task-merge-failed` is itself in `ATTENTION_KINDS`.
Trigger: A task's squash merge fails (merge refused); the DAG modal's rail shows a "Merge refused" row, also under the Needs-you filter. Clicking it expands the group but leaves the graph selection, peek and task filter where they were, while the sibling `task-merge-blocked` row selects the task. The comment above `eventClickTarget` reserves "none" for rows whose detail lacks the id, which these have. Separately `ATTENTION_KINDS` still lists `dag-plan-gated`, which no Go constant emits, and omits `land-held` (a held land waits on the human).
Fix direction: Add the four kinds to `TASK_TARGET_KINDS` (`task-merge-failed` -> "merge", the others -> "dag-task"), and a test that every `waveobj.RunEventKind*` carrying a taskid has a target.
Audit confidence: traced. Since 11-12: no. Known: none. Report: credit-runs/audit/b2b-report.md (main 45c383af6).
Re-check (holds, at main 509e73aba): TASK_TARGET_KINDS (frontend/app/view/orchestrate/timelinefilter.ts:85-115) has no task-merge-failed, task-escalated, task-skipped or task-goalpost, so eventClickTarget returns none (lines 128-132) and applyTarget's default does nothing (timelinerail.tsx:775-797), although the engine emits all four with a taskid (pkg/orchestrate/mutation.go:436, 474, 576; goalpost.go:47-48) and task-merge-failed sits in ATTENTION_KINDS (line 36). The side note also holds: no Go code emits dag-plan-gated.

#### Finding a2b-R4

low a2b-R4 (holds-weaker): A startup surface saved as the retired "radar" opens Arc on a blank surface

frontend/app/view/agents/cockpitprefsstore.ts:17. `coerceStartupSurface` maps only the retired "activity" key to a live surface; "radar", which `startupSurfaceOptions()` offered while it was in SURFACE_ORDER (until 98e137562, 2026-10-21), passes through, and CockpitShell's surface switch (cockpitshell.tsx:176-197) renders nothing for an unknown key.
Trigger: A user who had picked Radar as the startup surface in Settings (localStorage `cockpit.startup.surface` = "radar") launches a build after the Radar removal: cockpit-root.tsx:86 sets `surfaceAtom` to "radar", the Agent surface is hidden, and the surface slot renders `null`, so the window shows only the nav rail with no surface selected until the user clicks one. The Settings picker also shows no valid current value.
Fix direction: Make `coerceStartupSurface` validate against the known surfaces (`SURFACE_ORDER` plus settings/setup) and fall back to `DEFAULT_STARTUP_SURFACE` for any key it does not know, rather than listing retired keys one by one.
Audit confidence: traced. Since 11-12: no. Known: none. Report: credit-runs/audit/a2b-report.md (main 45c383af6).
Re-check (holds-weaker, at main 509e73aba): coerceStartupSurface maps only "activity" (frontend/app/view/agents/cockpitprefsstore.ts:17-19), cockpit-root.tsx:86 seeds the plain surfaceAtom (agents.tsx:87) with the stored value, and the shell's switch renders null for an unknown key (cockpitshell.tsx:176-196); "radar" was in SURFACE_ORDER and so in startupSurfaceOptions until 98e137562. Narrower than written: it hits only an install whose localStorage still holds "radar" from before 2026-10-21, and clicking any surface recovers, so it is a one-off blank start.
