# Conductor tab: fix round 1

Final failed one step, conductor-tab `hub`: `{"foot":true,"drawn":true,"more":true,"feed":18,"label":"10 more in Hub"}`.
The model caps the feed at 12 rows (`FEED_MAX` in `conductortabmodel.ts`) and the "10 more in Hub" label is right,
but the pane held 18 `[data-conductor-feed]` rows 700 ms after the swap. The step swaps the initiative from the
`main` fixture (8 feed rows) to `many` (22 fresh entries) while the Agent surface is off-screen on Hub, then
returns to the pane. 12 + 6 = 18: six `main` rows whose keys (`kind:ts:n`) are not among the 12 new ones stayed in
`Feed`'s `AnimatePresence` as exiting rows.

### Task 1: The feed shows at most 12 rows after a swap
**Depends on:** none
**Files:** `frontend/app/view/agents/conductortab.tsx`, `scripts/cdp/scenarios-conductor-tab.mjs`

**What to build:** "Since you looked" shows at most 12 rows once its rows settle, including when the feed's entries
change while the Agent surface is off-screen. First establish which of the two it is, in the running final-tree app
(`ARC_FINAL_OUT=<tmp dir> node scripts/cdp/final-verify.mjs conductor-tab`), by counting the rows over a few seconds
after the swap:

- **Exiting rows linger** (still more than 12 after the exit transition's duration): a product defect, since a user
  who leaves the Agent surface while the feed changes would come back to more than 12 rows. Fix it in
  `conductortab.tsx` so exits complete or are not kept for a row set the user never saw leave. One way: key the
  feed's `AnimatePresence` so that a change made while the pane was off-screen replaces the list instead of
  animating each row out, or let rows leave with no exit animation. The work and wait-card lists above it use
  the same pattern: apply the fix to any of them that lingers the same way.
- **Exiting rows are only mid-animation** (down to 12 once the exit runs): the scenario read too early. Make the
  `hub` step wait until the feed's row count equals the model's 12 before it reads, not a fixed nap.

Report which it was and the evidence (the counts over time).

**Acceptance:**
- The conductor-tab `hub` step passes: 12 feed rows and "N more in Hub", and both Open in Hub and the more link open
  the initiative in Hub.
- In the lingering case, a feed swapped while the pane is off-screen settles to the model's rows. The `hub` step
  shows it.
- Every other conductor-tab step, and conductor-tree, conductor-pane and hub-timeline, still pass.
