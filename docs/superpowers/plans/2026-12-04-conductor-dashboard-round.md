# Hub's workspace pane: round for what the run sheet's removal left

**Spec:** `docs/superpowers/specs/2026-12-04-conductor-dashboard-design.md`

Decisions beyond the spec, with why:

- **A finished run's body was lost with the run sheet.** The sheet drew a finished run's filed report
  (`RunReportView`) or, with none, its sealed evidence (the sheet's `Evidence`, chosen by `doneBody` in
  `runsheetmodel.ts`). After Task 5 and Task 10 nothing in the product mounts either: `RunReportView` is mounted only
  by the `motion-brief` scenario, and the run tab never reads `run.report`. Spec constraint 2's rule (removing the
  sheet must not remove what only it holds) applies, so the run tab gains it. It goes at the top of the Tasks view,
  the view a run opens on, on Hub and on the Agent surface alike.
- **Dead code this run left** is removed; code that was already dead on the base (`4f19154b7`) is not touched.

### Task 1: A finished run's report in the run tab
**Depends on:** none
**Files:** `frontend/app/view/agents/workspaceruntasks.tsx`, `frontend/app/view/agents/workspacerundone.tsx`, `frontend/app/view/jarvis/runreportview.tsx`, `frontend/app/view/jarvis/runsheetmodel.ts`, `frontend/app/view/jarvis/runsheetmodel.test.ts`, `scripts/cdp/scenarios-workspace-run.mjs`

**What to build:** in the Run tab's Tasks view, a run whose `doneBody` is `"report"` shows `RunReportView` (its
structured face, raw toggle and copy, as the sheet drew it) above the task rows; one whose `doneBody` is
`"evidence"` shows the evidence summary the sheet's `Evidence` drew (shape, wall and worker time, lines changed
across files, verification counts, the unverified line, and the "Sealing this run's evidence…" skeleton while
`run.evidence` is absent), recovered from `git show 4f19154b7:frontend/app/view/jarvis/runsheet.tsx` and ported
into the new `workspacerundone.tsx`, reading the run tab's own run and dag. A live run shows neither. Keep
`doneBody`/`doneBodyHasDiff` where they are (`cockpit/actions/run.ts` imports the latter). The body's arrival on a
run finishing while the tab is open uses the view fade the sheet used (`viewFade`, motion-system's content-swap
moment); name the moment in the report.

**Acceptance:**
- a done run with a filed report shows `[data-jarvis-run-report-face="structured"]` inside `[data-workspace-run]`'s Tasks view; a done run with no report shows the evidence summary; a running run shows neither
- `workspace-run` gains a step `done-body` that seeds a done run with a report and one with evidence and reads both bodies in the run tab; the `motion-brief` mount of `RunReportView` keeps passing

### Task 2: Remove the dead code the sheet's removal left
**Depends on:** none
**Files:** `frontend/app/view/jarvis/jarvissubjectstore.ts`, `frontend/app/view/orchestrate/timelinerail.tsx`, `frontend/app/view/orchestrate/dagdigest.ts`, `frontend/app/view/orchestrate/dagdigest.test.ts`, `frontend/tailwindsetup.css`, `DESIGN.md`, `scripts/cdp/scenarios-workspace-header.mjs`

**What to build:** delete what Tasks 5, 6 and 10 left with no reader, after grepping every reference (type-only
imports, scenarios and dev hooks included):
- `activeRunIdAtom` and `setActiveRunId` in `jarvissubjectstore.ts` and the write in `timelinerail.tsx` (no reader remains);
- the `dagdigest.ts` exports whose last importer this run deleted (candidates: `actionWords`, `nextStepText`, `reportChips`, `lastUpdatedText`; check each against `git grep -w <name> 4f19154b7 -- frontend` versus HEAD), with their tests; exports already unused on the base stay;
- the `--shadow-sheet-side` token in `tailwindsetup.css` and its two `DESIGN.md` mentions, which name the deleted chunk sidebar as the example;
- the `[data-run-sheet]` read in `scenarios-workspace-header.mjs:355` and the negative check built on it.

Do not touch `workspacerun*`, `runsheetmodel.ts` or `runreportview.tsx` (Task 1's).

**Acceptance:**
- a grep finds no reference to any removed name; tsc and the dagdigest tests pass
- `workspace-header` passes without the removed read
