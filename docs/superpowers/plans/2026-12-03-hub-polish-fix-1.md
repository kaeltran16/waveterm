# Hub polish, fix round 1: the Runs kind chips stay on one line

### Task 1: The Runs kind chips stay on one line beside the head
**Depends on:** none
**Files:** `frontend/app/view/jarvis/briefprimitives.tsx`, `scripts/cdp/scenarios-hub-runs.mjs`, `frontend/app/view/jarvis/briefingmodel.ts`, `frontend/app/view/jarvis/briefingmodel.test.ts`, `frontend/app/view/jarvis/briefingfixtures.ts`

**What to build:** On the Hub, the Runs kind chips (`all`, `orchestrator 3`, `quick 0`) sit on one line at the right of
the Runs head row, as boards RunsPolished, RunsPolishedStaleOpen and Hub draw them. Today they wrap onto two lines at
1600px with over 1000px of empty rule to their left: `Region` in `briefprimitives.tsx` puts `tools` in the same flex
row as the `w-full` head button, which squeezes the wrapping chip group. `Region` renders `tools` in a wrapper that
does not shrink, and the head's rule gives up the width instead. `FilterLine` itself keeps wrapping, since the
Initiatives project filter uses it under its head.

Also remove `SHIPPED_CAP` from `briefingmodel.ts`: the Hub's Shipped rows it capped are gone, and only a fixture and a
test still read it. The `review` fixture keeps the same number of shipped runs, and the comment there that names the
cap goes or says what the rows are for now. The test's `SHIPPED_CAP` assertion goes; its other assertions stay.

**Acceptance:**
- `hub-runs` step "RunsPolished" also requires every chip button in `[data-jarvis-run-kind]` to share one top, beside
  today's `chipsOnHead` overlap check. It fails on the code before the fix and passes after it.
- `ARC_FINAL_OUT=<tmp> node scripts/cdp/final-verify.mjs hub-runs hub-layout hub-initiatives` passes, and the Runs head
  in their screenshots shows the chips on one line.
- No reference to `SHIPPED_CAP` is left in `frontend` or `scripts`; `briefingmodel.test.ts` passes.
