# Cheaper data reads, fix round 1: the unknown-wake step uses a wake Arc now knows

The final stage failed on one step, `transcript-arc` "an unknown wake reads Arc woke the lead with its text"; every other
step passed. The run's own tasks did not cause it: the step fails on the base too. `UNKNOWN_WAKE` in the scenario is the
"human reran the final stage" wake, which had no matcher when the step was written. Commit `a1e5959fe` gave it one
(`final-rerun` in `frontend/app/view/agents/arcmessagemodel.ts`, with its case in `arcmessagemodel.test.ts`), so the row
now correctly reads "The human reran the Final". The app is right and the scenario is stale.

### Task 1: Give the unknown-wake step a wake no matcher knows
**Depends on:** none
**Files:** `scripts/cdp/scenarios-transcript-arc.mjs`

**What to build:** the step must again show how Arc draws a wake it cannot classify. Change `UNKNOWN_WAKE` to a `wake: ` line
that is plainly invented, not one the engine sends, so a later matcher does not make it known again (the unit test's
"something the engine says now" is the model). Change the text the step expects to match it, and the fixture's agent reply
beside it (`unknownWake` entries), which answers the old wake. Keep the step's name and its other conditions: kind `wake`,
parts exactly `["unknown"]`, the "Arc woke the lead" headline, not in a user bubble. Change no app code, and do not loosen
the step to accept `final-rerun`.

**Acceptance:**
- `ARC_FINAL_OUT=<fresh mktemp dir> node scripts/cdp/final-verify.mjs transcript-arc` exits 0, with the step "an unknown
  wake reads Arc woke the lead with its text" passing on parts `["unknown"]` and the new text
- the diff touches only `scripts/cdp/scenarios-transcript-arc.mjs`
