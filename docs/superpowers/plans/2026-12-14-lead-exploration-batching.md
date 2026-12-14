# Lead exploration batching

**Spec:** `docs/superpowers/specs/2026-12-14-midtask-checkin-design.md`
**Verify:** `node scripts/verify.mjs ./pkg/jarvis ./pkg/orchestrate`

Decisions beyond the spec, with why:

- **The line lives in `writePlan` (`pkg/jarvis/leadprompt.go`) as its own constant, ahead of
  `planCallersStep`.** `writePlan` is reached only through `writePlanAndSubmit`, whose only callers are the
  launch prompt's architectural paths (autonomous, and the asking path's `Plan from the goal`) and
  `writeDesignPrompt`: exactly the planning brief the spec names. `OrchestrationRules` (the rules a compaction
  brings back), `PlanLeadPrompt` and the fix-plan and revision wakes never call it, so they stay without the
  line with no extra branching. Beside the caller grep, because that step is exploration too.
- **The measure script is not run work.** `planphase.mjs` lives in the main checkout's gitignored
  `.superpowers/dag-measure/`, which no run tree, merge or reviewer sees, and the before/after split point (the
  install of a build with the line) only exists after this run lands. The held open-issues entry this run adds
  carries the extension as the first step of its trigger: add a split date argument printing both halves (share
  of turns with 2+ tool calls, exploration turns per task) and the plan-review findings per task about files or
  callers no task lists.
- **One task, no Final.** The change is one prompt constant, its regenerated view-mod fixtures and one doc entry, with no rendered UI, so there is
  no scenario to run and nothing to parallelize.

### Task 1: Batching line in the lead's planning brief, and its held keep/revert entry
**Depends on:** none
**Files:** `pkg/jarvis/leadprompt.go`, `pkg/jarvis/leadprompt_test.go`, `docs/open-issues.md`, `claude/arc-view-mod/testdata/lead-goal.txt`, `claude/arc-view-mod/testdata/lead-goal-autonomous.txt`, `claude/arc-view-mod/testdata/lead-design.txt`, `claude/arc-view-mod/testdata/lead-design-prototype.txt`

Add one line to the lead's planning brief telling it to put independent reads and searches in one turn, because
each turn re-reads the whole context; it must not invite skimming (the spec's anti-goal): batching changes how
the lead reads, not how much. Suggested wording: "Explore in batches: put the reads and searches that don't
depend on each other in one turn, since every turn re-reads the whole context; read everything the plan
touches all the same. " Add a Held entry under "Orchestrator:" in `docs/open-issues.md` (dated 2026-12-14,
sourced to the spec) whose trigger is ~10 lead-written runs on an installed build containing the line, with the
measure step from the plan header and the spec's keep/revert rule.

Acceptance:
- The prompts for runs from a goal and from an approved design (claude and pi, autonomous and asking) contain
  the line through its constant; `OrchestrationRules` and `PlanLeadPrompt` output does not. A test asserts this
  through the constant (joining the existing `TestEveryPlanningPromptListsCallersOfChangedSignatures` table);
  no assertion on the line's wording.
- The open-issues Held entry states the trigger, the split rule (runs started after the install of a build
  with the line), the keep criteria (share of turns with 2+ tool calls at least 14%, baseline 7%, and
  exploration turns per task falling against the baseline; any other result reverts) and the plan-quality
  revert (a clear rise in plan-review findings per task about files or callers no task lists).
- The four arc-view mod lead fixtures (`claude/arc-view-mod/testdata/lead-*.txt`, which `TestViewModFixtures` compares whole against `BuildOrchestratePrompt`) are regenerated with `ARC_UPDATE_VIEWMOD_FIXTURES=1 go test ./pkg/orchestrate -run '^TestViewModFixtures$'`, and `npx vitest run claude/arc-view-mod/hooks/prompt-core.test.ts` passes on them. `sync:claudemod` skips `testdata/`, so no `cmd/wsh/cmd` copy changes.
- `go test ./pkg/jarvis` and `go test ./pkg/orchestrate -run '^TestViewModFixtures$'` pass.
