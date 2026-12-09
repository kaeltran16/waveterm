# Audit fixes M1, round 2: a hung vitest run in Verify names what it waits on

**Effort:** effort:0b44392b-967f-497e-8ec1-5111536fba84
**Verify:** `node scripts/verify.mjs ./pkg/remotemode ./pkg/wshrpc/wshserver`

Round 1's final stage failed: Verify `node scripts/verify.mjs ./pkg/remotemode ./pkg/wshrpc/wshserver` hit the engine's 20-minute limit on the merged result (ebdc374). Its log tail ends at `ok github.com/wavetermdev/waveterm/pkg/wshrpc/wshserver 128.282s` and holds no vitest output at all.

What the lead checked on ebdc374, in the run tree:
- `go test ./pkg/remotemode -count=1` passes in 8 s, and Go prints package results in order, so remotemode had finished before wshserver's line.
- `node node_modules/vitest/vitest.mjs run` passes: 526 files, 12052 tests, 52 s.
- So the hang was the full vitest run that `main` in `scripts/verify.mjs` starts beside the Go tests (the unscoped path, `capture("node", VITEST, {})`). `capture` buffers vitest's output and prints it only after vitest exits, so a vitest run that never exits leaves nothing in the log: no file name, no test name. It did not reproduce; the final verifier and end-review sessions were loading the machine at the same time.

### Task 1: Verify bounds the full vitest run and names the files it was stuck on
**Files:** `scripts/verify.mjs`, `scripts/verify.test.mjs`

In `scripts/verify.mjs`, on the unscoped path in `main` (no `ARC_VERIFY_CHANGED`, the final stage), give the full vitest run a time limit. On reaching it:
- kill vitest and every process under it (on Windows a plain `child.kill()` leaves the forks-pool children; `taskkill /T /F /PID <pid>` takes the tree),
- print the vitest output captured so far,
- print, as the last lines, which test files had started or been collected but never reported a result. Derive this from what vitest printed (the `verbose` reporter in `vitest.config.ts` names each finished test with its file path). If every file reported, say that vitest hung after its tests finished, which points at an open handle in teardown,
- exit non-zero.

The last lines matter because the engine keeps only an 8 KB tail of Verify's output.

Limit: 10 minutes, matching go test's `-test.timeout=10m` that this script already uses. The whole suite takes ~52 s alone and the full Verify 250-310 s per the comments in this file, so 10 minutes only trips on a real hang, and it trips inside the engine's 20-minute Verify limit. Name it as a constant with a one-line why, like `SHARDS`.

Keep it in proportion: no retry of the vitest run (a rerun would hide a real hang), no change to the scoped path, no change to the Go side, and no new dependency. Put the parsing of the output into the list of unreported files in an exported pure function, and prove it with a focused case in `scripts/verify.test.mjs` (one table if more than one case). The timer and kill wiring need no test.

Acceptance:
- `npx vitest run scripts/verify.test.mjs` passes.
- `node scripts/verify.mjs ./pkg/remotemode ./pkg/wshrpc/wshserver` (unscoped) passes on this tree. Run it once and give its wall time in your report. This is also the check that round 1's merged result passes Verify.
- Report what you checked of the kill on Windows. For example: lower the limit by hand to a few seconds and confirm the tail names unreported files and no `node` process from the run is left. Do not commit that lowered limit.
