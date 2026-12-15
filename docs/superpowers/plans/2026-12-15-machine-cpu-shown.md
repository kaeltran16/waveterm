# The machine's CPU beside Arc's

The Resource Manager read about 20% CPU while Arc refused a worker with "cpu is busy: 0.0 cores free, the worker needs 0.9",
and the user took the refusal for a bug. Both were right: the panel counts Arc and its agents only (`pkg/resmon`), the gate
counts the whole machine (`freeCoresLocked` in `pkg/memgate/gate.go`), which averaged 90%, with Windows Defender and Search
among the largest. Nothing in Arc says so.

Read first: `C:/Users/kael02/IdeaProjects/obsidian_vault/efforts/cbaba883-40da-4057-b1bc-27bb7509b3d2-kickoff.md` (done line,
non-goals, failure criteria; the user has since asked for this one UI change) and `DESIGN.md`. The gate's rule stays as it is.

**Effort:** effort:cbaba883-40da-4057-b1bc-27bb7509b3d2
**Verify:** `node scripts/verify.mjs ./pkg/resmon ./pkg/memgate ./pkg/agentworker ./pkg/orchestrate ./pkg/wshrpc/...`
**Check:** `task check:ts`
**Final:** `node scripts/cdp/final-verify.mjs resmon-footer resmon-main resmon-states`

### Task 1: Show the machine's CPU, and name outside load in a refusal
**Depends on:** none
**Chunk:** The resource panel shows Arc's share of CPU, so a refused start looks wrong when the rest of the machine is busy
**Files:** `pkg/wshrpc/wshrpctypes_resmon.go`, `frontend/types/gotypes.d.ts`, `pkg/resmon/resmon.go`, `pkg/resmon/resmon_test.go`, `pkg/memgate/gate.go`, `pkg/memgate/gate_test.go`, `pkg/agentworker/worker.go`, `pkg/agentworker/worker_test.go`, `frontend/app/cockpit/resmon.ts`, `frontend/app/cockpit/resmon.test.ts`, `frontend/app/cockpit/resmonreadout.tsx`, `frontend/app/cockpit/resmonpopover.tsx`, `frontend/app/cockpit/resmonstore.test.ts`, `frontend/app/store/keybindings/bindings.test.ts`, `scripts/cdp/scenarios-agent.mjs`

**What to build:**
- The Resource Manager shows the whole machine's CPU beside Arc's, in the footer readout and in the popover's header, worded so
  nobody can read one as the other. The figure is a new field of `ResMonSnapshotData` (run `task generate`): a share of all
  cores, as Arc's is, over the same tick. The busy warning still judges Arc's own use. Use existing `@theme` tokens and
  components only. The field has no `omitempty`, as its siblings have none, so a real 0 is not dropped; that makes it required
  in TypeScript, and the typed snapshot literals in `resmonstore.test.ts` and `bindings.test.ts` each need it.
- The refusal of a start for lack of CPU says how much of the machine is used outside Arc's agents and runs, for example "cpu
  is busy: 0.0 of 12 cores free (7.4 used outside Arc's agents and runs), the worker needs 0.9". `memgate.Shortfall` carries
  that figure, from the same reading the gate decided on (`outsideLocked`: the machine's busy cores less Arc's registered
  jobs). It includes Arc's own app, which is in no registered job, while the panel counts the app as Arc's; so neither the
  message nor the field's comment may call it load "outside Arc". A run's held line (`pkg/orchestrate/digest.go`) is out of scope.

**Acceptance:**
- the machine figure is never below Arc's, and reads unavailable (the panel's dash), never 0%, when it cannot be read or before
  the second sample
- the readout's text and its aria label each name both figures, tested in the existing readout table
- the refusal's wording is tested in `worker_test.go`'s existing table, with and without load outside Arc's agents and runs; a memory refusal is unchanged
- scenario `resmon-footer`, a step that shows the footer with both figures, and scenario `resmon-main`, a step that shows the
  popover's header with both; neither wraps nor truncates at the scenario viewport
- scenario `resmon-states`: the existing loading step still passes, and a new step pins a ready fixture whose machine figure is
  unavailable and checks that the footer and the popover's header each show the dash for the machine beside Arc's real figure
