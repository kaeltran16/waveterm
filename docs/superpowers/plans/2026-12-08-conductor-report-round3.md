# Conductor report, round 3: both Open the diff buttons need a range

Round 2 disabled the footer's Open the diff on a change map with an empty `base` or `head`, but not its sibling:
the change map's header button `[data-report-map-diff]` under What could break? (conductorreport.tsx, about line
356, `disabled={changes.kind !== "ok"}`) still calls `openChangeRange` with two empty refs on a main landing whose
runs recorded no commits. The no-range test is computed once, in the model, and both buttons read it.

### Task 1: one no-range test for both Open the diff buttons
**Files:** `frontend/app/view/agents/conductorreportmodel.ts`, `frontend/app/view/agents/conductorreportmodel.test.ts`, `frontend/app/view/agents/conductorreport.tsx`, `scripts/cdp/scenarios-conductor-report.mjs`

**What to build:** the model exports `hasRange(map: EffortChangeMap): boolean` (true only when both `base` and
`head` are non-empty), and the view drops its own inline test. Both `[data-report-open-diff]` and
`[data-report-map-diff]` are disabled on a loaded map without a range, each titled with the existing
`NO_RANGE_TITLE` ("No commits recorded for this landing"); the loading and failed states keep their current
disabled state and title. `openChangeRange` returns without opening anything when the map has no range, so no
caller can reach `setCompareRefs` with empty refs. The "· 0 commits" texts in What landed? and the landing line
stay as they are.

**Acceptance:**
- `hasRange` joins the model test file (a table case when one fits): true with both refs, false with either empty
- scenario step 12 also opens What could break? and asserts `[data-report-map-diff]` is disabled with that title;
  the steps whose map has a range still find both buttons enabled
