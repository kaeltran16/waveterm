# Boards and mockups: one flow, fix round 1

**Spec:** `C:\Users\kael02\AppData\Local\arc-wt\e7482db4\docs\superpowers\specs\2026-12-01-boards-flow-design.md`
**Verify:** `node scripts/verify.mjs ./pkg/boardstore`
**Check:** `node --stack-size=4000 node_modules/typescript/lib/tsc.js --noEmit`
**Final:** `node scripts/cdp/final-verify.mjs boards-workspace boards-ask workspace-pane workspace-pane-canvas workspace-brainstorm-canvas workspace-auto-open rendered-bs-mockup notification-toasts`
**Prototype:** C:\Users\kael02\IdeaProjects\waveterm\.superpowers\design\boards-flow\project\Link-tab.dc.html

Final round 1 failed five steps, all in `workspace-auto-open`; every other named scenario passed (105/110).
Four fail on the base too: since 88e0f91f6 a quick run opens no Run tab (`autoopenmodel.ts` `startedRun` reads
the mode from `wsh runs start`'s "started run <id> (<mode>, <status>)" line), and the scenario's `runStart`
fixture prints `(quick, pending)`, so the Run tab never joins (tabs stay `["canvas"]`). The fifth, "an edit
alone opens Changes ...", recorded widths `[1274, 674]` instead of three; it starts from the pane state the
fourth step leaves, so it is most likely the same cause cascading.

Decision: fix the fixture, not the product. The quick-run rule is intended behavior (88e0f91f6); the scenario
means an orchestrator run, which still gets a Run tab.

### Task 1: workspace-auto-open starts an orchestrator run
**Depends on:** none
**Files:** `scripts/cdp/scenarios-workspace-auto-open.mjs`

**What to build:** the scenario's `runStart` fixture reports the run as the server prints an orchestrator run
(`started run <id> (orchestrator, pending) in fx`, the mode string `jarvis.RunMode_Orchestrator`), so the
auto-open steps exercise a run that gets a Run tab. Then run the scenario: if "an edit alone opens Changes on
an empty pane ..." still fails once the run steps pass, find why the transcript's widths read two values
instead of three and fix the cause, in the scenario if its setup is wrong, otherwise report it as a product
defect with the evidence. Do not loosen what any step asserts.

**Acceptance:**
- `ARC_FINAL_OUT=<tmp dir> node scripts/cdp/final-verify.mjs workspace-auto-open` passes every step,
  including "a turn that reveals a canvas and starts a run opens Canvas, the run behind it with a new dot ...",
  "showing the marked tab clears its dot", "while the agent works nothing opens; its turn's end adds the run
  behind the shown tab, marked", "a collapsed pane stays collapsed, and its strip shows the new dot", and "an
  edit alone opens Changes on an empty pane; the transcript narrows and widens in one frame each, its column
  gliding".
