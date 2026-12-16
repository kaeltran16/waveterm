# UX scan triage fixes: the run settings stepper's gap

**Effort:** effort:1e342cdc-1aa2-4bf7-a6c7-58e05b4e82ac
**Spec:** `docs/superpowers/specs/2026-12-16-ux-triage-fixes-abdf-design.md`
**Verify:** `node scripts/verify.mjs ./pkg/orchestrate ./pkg/gitinfo ./pkg/wshrpc/...`
**Check:** `task check:ts && go vet ./pkg/orchestrate/ ./pkg/gitinfo/ ./pkg/wshrpc/...`
**Final:** `node scripts/cdp/final-verify.mjs agent-direct-start cockpit-launch-stays dag-run-settings brainstorm-run-landed workspace-run-activity workspace-finished-final agent-workers kickoff-tab agent-tree-rail`

The final stage passed on ff0c240. One part of triage row W1-16 is still open: its change column reads "the
launcher's words: 'Workers at once', 'Same as lead'; gap in the stepper", and task 1's report found the stepper in the
DAG's Run settings modal still draws "−4+" with no space around its number.

Rules: never edit a file this plan does not list; no new design tokens; the user's installed Arc keeps running (no
test touches its store, processes or `~/.claude.json`); one app run at a time with 6 GB free; a step waits on a
condition with a deadline. Check UI with `ARC_FINAL_OUT=$(mktemp -d) node scripts/cdp/final-verify.mjs dag-run-settings`.

### Task 1: the Run settings stepper has the launcher's gap
**Depends on:** none
**Chunk:** Triage fixes: New run and agent windows, run view and DAG, where things open, Go odds and ends
**Files:** `frontend/app/view/jarvis/runsettingsmodal.tsx`, `scripts/cdp/scenarios-dag-run-settings.mjs`

`WorkerStepper` (`runlauncher.tsx`) returns a fragment (− button, number, + button) and leaves the spacing to its
caller: the New run window and the launcher put it in a `flex items-center gap-1.5` row. In `runsettingsmodal.tsx` the
"Workers at once" row wraps it in `<div className={flashed(flash?.parallelism)}>` only, so the three touch. Give that
div the same `flex items-center gap-1.5` (keep the flash class), and leave `runlauncher.tsx` alone (its other callers
are already spaced). Step in `dag-run-settings`, beside step 1b: in the open modal, the gap between the − button's
right edge and the number's left edge, and between the number and the + button, is at least 4 px each; it fails on
ff0c240.

Proof: `dag-run-settings` passes, run alone; the new step fails before the change.
