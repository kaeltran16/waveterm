# Fix round 1: brief-peek steps 3b-5 under the one-item Hub pane

Decisions, with why:

- **The scenario follows the product, not the reverse.** Commit 4b4919ae7 ("Hub's pane holds History and one
  item", 2026-12-04) made an open in Hub's pane replace the item it held, by design, and amended the
  conductor-dashboard spec to say so. brief-peek predates it and still expects the record's tab to stay beside
  the run's, so 3b fails and 4-5 cascade (no record left open, so the status writes skip and step 5 closes the
  run's tab). This failure is on the base, not caused by this run's removals.
- **Reopen the record through `window.__openAddress`**, the DEV hook the same scenario already uses (and that
  resource-linking step 1 asserts is installed), rather than walking the palette again: it is the router a
  user's click goes through, and it needs no fixed sleeps.

### Task 1: brief-peek asserts the one-item pane and reopens the record for its status steps
**Depends on:** none
**Files:** `scripts/cdp/scenarios-brief-peek.mjs`

**What to build:** brief-peek's run step reads the Hub pane as it now behaves. Step 3b changes from "the
record keeps its tab beside the run's" to "the run's tab replaces the record's": it passes when, with the
run's tab shown, the pane holds no `record:<id>` tab and the record's band is gone. The "back to the record's
tab" click that follows becomes a reopen of the record by its address (`window.__openAddress("task:" +
recordId)`), then the existing wait for the status toggle, so steps 4-4d find the seeded record open and run
their writes, and step 5's close control closes the record's tab (`closedKey === "record:<id>"`). Update the
comments that describe tabs side by side ("the run opens as its own tab beside the record's", "the walk and
step 3 left other tabs open") to the one-item pane. Steps 1-3 and 6-13 are unchanged.

**Acceptance:**
- `ARC_FINAL_OUT=<tmp dir> node scripts/cdp/final-verify.mjs brief-peek` passes every step, 3b, 4, 4b, 4c,
  4d and 5 included.
- Step 3b fails if the record's tab is still in the pane after the run opens.
