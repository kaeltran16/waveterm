# Autonomous initiative pipeline: final-stage fix round 1

**Spec:** `C:\Users\kael02\AppData\Local\arc-wt\1a3796aa\docs\superpowers\specs\2026-12-02-autonomous-initiative-pipeline-design.md`

Decisions:

- The plan footer's Pause/Resume is hidden while an autonomous initiative is not `done`. The band holds the one
  pause control (spec 20/21, board InitE3-Both). A `done` initiative and an ordinary one keep the footer
  Pause/Resume, which sets `Effort.Status` as before.
- The conductor's launch prompt is built only in `conductor.launchPrompt`. It already decides between a fresh
  kickoff and one for what is left from the chunks that are not done. A just-created initiative has none, so a
  `fresh` flag adds nothing. `effortauto.LaunchPrompt` and `launchConductor`'s `fresh` parameter go.
  `conductor.Start` keeps its signature (Task 1's interface); the server passes `""` as its extra prompt.

### Task 1: The plan footer has no Pause while the conductor drives
**Depends on:** none
**Files:** `frontend/app/view/jarvis/inlinetrackerview.tsx`, `scripts/cdp/scenarios-auto-plan.mjs`

**What to build:** In the opened plan, `TrackerFooter` stops rendering its `pause` action (Pause or Resume, which
calls `edits.onTogglePause`) when the effort has an `autonomy` record whose state is not `done`. The rest of the
footer is unchanged. The footer reads the autonomy record the view already holds (`effort?.autonomy` from
`effortDetailAtom`) through a prop, not by reading the atom again. Archived initiatives keep Unarchive as today.

**Acceptance:**
- auto-plan step 1 (the `auto` initiative) also checks that the plan footer has no
  `[data-jarvis-initiative-action="pause"]`. Step 2 (the `paused` autonomy state) checks the same. Screenshot
  `auto-plan-1-auto` shows the footer without Pause.
- An auto-plan step opens an initiative with no autonomy record, or a `done` autonomous one, and checks that its
  footer still has the `pause` action.

### Task 2: One launch prompt for the conductor
**Depends on:** none
**Files:** `pkg/effortauto/effortauto.go`, `pkg/wshrpc/wshserver/wshserver_effortauto.go`, `pkg/wshrpc/wshserver/wshserver_effort.go`, `pkg/wshrpc/wshserver/wshserver_effortauto_test.go`

**What to build:** `launchConductor` passes `""` as `startConductor`'s prompt, so the conductor's first prompt
is `conductor.launchPrompt` alone. Delete `effortauto.LaunchPrompt`, drop the now-unused `fresh` parameter from
`launchConductor`, and update its two callers (autonomous `EffortCreateCommand` and the `start` action).
`conductor.Start` and `conductor.launchPrompt` are unchanged.

**Acceptance:**
- `wshserver_effortauto_test.go`'s `startConductor` fake receives an empty prompt on an autonomous create and on
  `start` (one assertion in the existing fake, no new test file).
- `grep -rn "effortauto.LaunchPrompt\|func LaunchPrompt" pkg/effortauto pkg/wshrpc` finds nothing, and
  `go vet ./pkg/... ./cmd/wsh/cmd ./cmd/server` is clean.
