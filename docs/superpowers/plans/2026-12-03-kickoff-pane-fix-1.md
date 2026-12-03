# Kickoff on the Initiative tab: final fix round 1

Final failed on 9c53a32: the `kickoff-tab` scenario never drew the kickoff, so R1's right side and S1-S6 went
unverified; the `kickoff-card` scenario's step 4 takes no screenshot; and `workspaceinitiativemodel.ts` copies a
constant `kickoffmodel.ts` exports. The boards are in
`C:\Users\kael02\IdeaProjects\waveterm\.superpowers\design\kickoff-pane\project` (R1-InitiativeTab, S1-Writing,
S2-Landing, S3-Ready, S4-HandedOff, S5-Narrow360, S6-WhatsLeft).

Decisions:
- The scenario fakes `effortlist` as well as `effortget`, rather than seeding a real effort. A real initiative cannot be
  put in the `kickoff` state without starting a conductor (t-3's finding). The effort sync drops a cached effort the
  list doesn't name, and InitiativeTab correctly reads that as a deletion. The fix belongs in the fixture, not in
  `effortsync.ts` or the tab.
- The `AUTONOMY_KICKOFF` dedup goes in Task 1, because that task may also edit `workspaceinitiativemodel.ts` while it
  fixes what the scenario shows. Task 2 then shares no file with it.

### Task 1: kickoff-tab draws and verifies the kickoff (R1, S1-S6)
**Depends on:** none
**Files:** `scripts/cdp/scenarios-kickoff-tab.mjs`, `frontend/app/view/agents/workspaceinitiativemodel.ts`, `frontend/app/view/agents/workspaceinitiativemodel.test.ts`, `frontend/app/view/agents/workspacekickoff.tsx`, `frontend/app/view/agents/workspaceinitiativetab.tsx`, `frontend/app/view/agents/kickoffmodel.ts`, `frontend/app/view/agents/kickoffmodel.test.ts`

**What to build:** in `HOOK_INSTALL`, also answer `effortlist`: call the real command, then append the fixture's
summary to its result. The summary has oref `effort:<EFFORT>`, `updatedts` from `window.__kickoffTab.effort` and status
`active`, with any other summary fields the list rows carry filled from the fixture effort. `flushEffortSync` then
keeps the fixture and refreshes it through the faked `effortget`. A step that changes the fixture must bump its
`updatedts` when a refresh has to pick the change up. With that in place, run
`ARC_FINAL_OUT=<tmp dir> node scripts/cdp/final-verify.mjs workspace-initiative kickoff-tab`. That runs in the Final's
order, with workspace-initiative deleting its initiative right before kickoff-tab. Compare each step's screenshot with
its board, and fix in the view or model whatever differs from R1/S1-S6 or fails a step. Also replace the local
`const AUTONOMY_KICKOFF = "kickoff"` in `workspaceinitiativemodel.ts` with the import from `./kickoffmodel`.

**Acceptance:**
- `final-verify.mjs workspace-initiative kickoff-tab` passes every kickoff-tab step with no skip. The tab never reads
  "This initiative is gone" during the run.
- Each kickoff-tab step's screenshot matches its board: asking (R1), answer click and digit pick, writing (S1), landing
  (S2), ready with a refused Hand off (S3), handed off (S4), narrow (S5) and what's left (S6).
- `workspaceinitiativemodel.ts` declares no `AUTONOMY_KICKOFF` of its own. `npx vitest run frontend/app/view/agents`
  and the plan's Check pass.

### Task 2: kickoff-card step 4 takes its screenshot
**Depends on:** none
**Files:** `scripts/cdp/scenarios-auto-kickoff.mjs`

**What to build:** in the kickoff-card scenario, step "4. an answer click sends that answer to the conductor" takes
`await h.shot(cardShot(4, "answer-sent"))` after `waitSent`, as every other step does. This meets t-4's criterion
that each step takes a screenshot.

**Acceptance:**
- `ARC_FINAL_OUT=<tmp dir> node scripts/cdp/final-verify.mjs kickoff-card` passes, and its output holds a step-4
  `answer-sent` screenshot showing the card after the click.
