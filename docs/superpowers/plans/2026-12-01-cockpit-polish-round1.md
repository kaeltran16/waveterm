# Cockpit polish, round 1: zero fill budget, flaky hover step

**Verify:** `node scripts/verify.mjs ./pkg/jarvis`
**Check:** `node --stack-size=4000 node_modules/typescript/lib/tsc.js --noEmit`
**Final:** `node scripts/cdp/final-verify.mjs cockpit-polish cockpit-thumbs cockpit-layout`
**Prototype:** C:\Users\kael02\IdeaProjects\waveterm\.superpowers\design\cockpit-polish\project\Main.dc.html

The run's final review found one bug in the fill cut, and Task 4 reported the `cockpit-polish` states hover step
failing in 3 of its 4 runs (it passed in Final, but a flaky step in the run's own scenario can hold the next Final).
Nothing else changes; the design, the budget formula and the scenario's other steps stay as landed.

### Task 1: A zero row budget keeps no entries
**Depends on:** none
**Files:** `frontend/app/view/agents/cockpitsessionmodel.ts`, `frontend/app/view/agents/cockpitsessionmodel.test.ts`

Goal: `fillEntries(entries, 0, active)` returns `[]`. Today `starts.length <= rows` is false for any non-empty
transcript, so it slices from `starts[starts.length - 0]` (undefined) and returns every entry. The budget is 0
whenever `[data-thumb-transcript]` (flex-1, min-h-0) collapses to 0px on a short tile, e.g. a 1-row cell in a short
window under a selected Preview footer or an ask box; the tile then lays out its whole history on each entries
update, hidden by overflow.

Acceptance:
- `fillEntries` with `rows <= 0` returns `[]`, for an empty and a non-empty transcript; every other budget cuts as
  before.
- The case joins the existing `fillEntries` `it.each` table (the table gains an expected-entries column in place of
  the `from` index, or an equivalent that lets a row expect no entries); no separate test.

### Task 2: Make the states hover step reliable
**Depends on:** none
**Files:** `scripts/cdp/scenarios-cockpit-polish.mjs`, `frontend/app/view/agents/cockpitthumbnail.tsx`

Goal: the `states` step "hovering a Working tile turns its edge edge-strong and shows its grip..." passes every run.
In Task 4's runs Kafka never read as hovered (edge stayed edge-mid, grip 0), on the base sources too; it looks like
the first pointer move after the narrow layout is reset back to wide does not register a hover. Find the cause
before changing anything (for instance: the board not yet settled at its wide geometry when `tileCenter` is read,
or the pointer already resting at that point so no enter fires), and fix it in the scenario: wait on the condition
that the cause shows (the tile's settled rect, a pointer move from off the tile first), not on a longer sleep. If the
cause is in the product (a hover the tile genuinely misses), say so in the completion and fix it in
`cockpitthumbnail.tsx` instead (left untouched otherwise).

Acceptance:
- The hover step's assertions are unchanged; only how the scenario reaches the hovered state changes.
- `ARC_FINAL_OUT=<tmp dir> node scripts/cdp/final-verify.mjs cockpit-polish` passes the step in 5 consecutive runs
  (reload the page between runs: cockpit-thumbs' fixture has a known second-run arrange flake); the completion
  gives the cause found and the run tally.
