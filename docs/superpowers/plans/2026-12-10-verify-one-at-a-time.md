# One Verify on the machine at a time, and the load flakes

**Effort:** effort:a6b2efee-15f1-4f7d-9959-e1d7ab8ba51f
**Verify:** `node scripts/verify.mjs ./pkg/orchestrate ./pkg/memgate`
**Check:** `go build ./... && go vet ./pkg/orchestrate ./pkg/memgate`

Kickoff file, the yardstick for every call: read `C:\Users\kael02\IdeaProjects\obsidian_vault\efforts\a6b2efee-15f1-4f7d-9959-e1d7ab8ba51f-kickoff.md` first and weigh each call against its done line, non-goals and failure criteria. Earlier work on this initiative: `wsh runs show bd52465f`. Make the design calls yourself and record them in the commit body.

Evidence: over 86 Verifies since 12-09, solo median 93 s and max 394 s; with two or more Verifies running at once, median 304 s, max 1024 s, 16 past 480 s, and every Go Verify failure (including 10-minute go test timeouts) had two or more Verifies running. `admitPlanCommand` (pkg/orchestrate/memadmit.go) admits every plan command with `memgate.Admit`, which counts it but never holds it, and one Verify (8 shard processes plus go -p 12) already fills the 12 cores.

### Task 1: One Verify on the machine at a time
**Chunk:** Verify under machine load: pkg/orchestrate hit go's 10 min timeout 4 times (100% CPU, Defender ~3 cores); same package 142-150 s when quiet
**Files:** `pkg/orchestrate/memadmit.go`, `pkg/orchestrate/plancmd.go`, `pkg/orchestrate/memadmit_test.go`, `pkg/orchestrate/verify.go`, `pkg/orchestrate/watchdog.go`, `pkg/orchestrate/enginestuck_test.go`, `pkg/orchestrate/land.go`

Make every plan command whose owner Cmd is `PlanCmd_Verify` take a single machine-wide (wavesrv-wide) Verify slot before it runs: a merge Verify, the final stage's unscoped Verify and the land's re-run all count. A second Verify waits its turn; Setup, Check and Final are unchanged.

Constraints from the kickoff:
- The wait must never fail or time out a run: the command's own `VerifyTimeout` starts when it runs, not when it starts waiting. The wait itself is bounded: when the bound passes, the Verify runs anyway rather than fail, so a stuck holder cannot stall a land with no end.
- The bound is the smaller of `VerifyTimeout` and, when ctx has a deadline, the time left before it minus the command's own timeout (no wait at all when that is zero or less). This is decided in plancmd.go, so every caller fits its ctx by construction: the land's re-run (land.go:560-565 runs Check then Verify, each under `VerifyTimeout`, inside `LandTimeout = 2*VerifyTimeout + 5*time.Minute`) never has its ctx end mid-Verify because of the wait. `LandTimeout`, `VerifyTimeout` and the cmd/wsh timeouts derived from `LandTimeout` stay as they are; in land.go only update the `LandTimeout` comment to say the Verify's slot wait fits inside it by this rule.
- The Verify watchdog: `verifyOverdue` (watchdog.go:41) is measured from `l.since`, set when the merge Verify takes its project claim (verify.go:481). A merge Verify that waits for the slot must not be reported as engine-stuck for the wait: reset `l.since` (under the `landings` lock) once the Verify takes the slot and starts, through a ctx hook startVerify sets and plancmd.go calls after the slot is taken, so the report keeps meaning "ran past its timeout". Leave `verifyOverdue`'s value as it is and update its comment. Test in enginestuck_test.go: a merge Verify that waited on a held slot and then ran is not reported by `overdueVerifies` for the time it waited.
- A cancelled ctx ends the wait at once.
- No change to scripts/verify.mjs, go -p or `VerifyTimeout`.
- The wait is logged in the wavesrv log only (`log.Printf` naming the run, task and how long it waited), not as a run event or digest line: the gate's held events (memgate `EventHeld` through `RecordMemoryEvent`) carry memory/CPU free/need fields this wait does not have, and showing it would need changes to digest.go, waveobj/runevent.go and the frontend's runtimeline.ts, which are outside this task. Say so in the commit body.

Tests (focused, in memadmit_test.go beside TestPlanCommandNeverWaits): a second Verify waits while one runs and starts when it ends; a cancelled ctx ends the wait; the bound lets a Verify through when the holder never finishes; a Check or Setup never waits on the slot. Run them with `go test ./pkg/orchestrate -run '<names>'`.

### Task 2: The load flakes
**Chunk:** Load flakes: TestPlanCommandNeverWaits, TestVerifyFailureBlocksTheDagAndWakesTheLead (pass alone); land_test.go:176 waits 5 s on a real git tree removal
**Files:** `pkg/orchestrate/memadmit_test.go`, `pkg/orchestrate/verify_test.go`, `pkg/orchestrate/land_test.go`, `pkg/orchestrate/land.go`

Three tests fail only under machine load and pass alone:
- `TestPlanCommandNeverWaits` (memadmit_test.go): it times the gate admission with `within(..., gateWait)` while a Git Bash child runs at below-normal priority. Make it assert the admission without a wall-clock race a saturated machine can lose. After Task 1 a Verify may wait on the Verify slot; keep this test about the memory/CPU gate (it must still prove a plan command is never held at a gate that refuses everything).
- `TestVerifyFailureBlocksTheDagAndWakesTheLead` (verify_test.go:129): find what in it races under load (the awaitVerify wait, the spawn count, the lead's send) and make it deterministic.
- land_test.go around line 176: it polls up to `backgroundWorkTimeout` for a real git tree removal held open by a file handle, which takes ~5 s even when quiet. Make it not depend on real filesystem removal timing (a seam on the removal: `removeLandedTree` and `retryLandTreeRemoval`, land.go:341-397, both call `RemoveRunWorktree` directly, so a package var for that call is the natural seam; or a fixture that does not hold the tree open longer than needed), keeping what it proves: the held tree survives the land's own removal and is removed later.

Each fix removes the race rather than raising a timeout. Do not run a CPU stress loop on this machine (it freezes the owner's session); reason from the code which wait races, and prove each test with `go test ./pkg/orchestrate -run '<name>' -count=20`.
