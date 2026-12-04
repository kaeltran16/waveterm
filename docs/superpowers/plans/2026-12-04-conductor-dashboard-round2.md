# Hub's workspace pane: round for the DAG timeline's child-run jump

**Spec:** `docs/superpowers/specs/2026-12-04-conductor-dashboard-design.md`

Decisions beyond the spec, with why:

- **A child-run row in the DAG modal's timeline rail lost its jump.** Clicking one (`TimelineTarget` kind
  `child-run`, `timelinerail.tsx` `applyTarget`) used to close the modal and switch the run sheet behind it to that
  run. The sheet is gone (spec decision 2), so the click now only closes the modal. The row's target is a run, and a
  run opens as a tab in Hub's pane through the router, so the click routes there. Spec decision 2: one place to open
  anything in Hub.

### Task 1: A child-run row opens its run's tab
**Depends on:** none
**Files:** `frontend/app/view/orchestrate/timelinerail.tsx`, `scripts/cdp/scenarios-dag.mjs`

**What to build:** clicking a timeline rail row whose target is `child-run` closes the DAG modal, as today, and
then opens that run through the router (`openTarget(model, { kind: "run", runId })` in `openref.ts`), so the run's
tab is active in Hub's pane (or on the surface the router lands a run on). Thread the `AgentsViewModel` the router
needs to `applyTarget` from the rail's existing props or the shell's model accessor, whichever the file already
uses. The other target kinds keep their behaviour. The tab's arrival is the existing tab-open moment of the pane;
no new motion.

**Acceptance:**
- `dag` gains a step `child-run-jump` that clicks a child-run row in the modal's rail and reads `workspaceAtom("hub")`: the modal is gone and the active tab is the run tab the router lands that run on (an engine child run lands on its owner's run tab, as `openref.ts` already routes it; assert whatever the router's own table test says for that case)
- the existing `dag` steps keep passing
