# UX scan triage C/G/H: final stage fix round 1

**Effort:** effort:1e342cdc-1aa2-4bf7-a6c7-58e05b4e82ac
**Spec:** `docs/superpowers/specs/2026-12-16-ux-triage-c-g-h-design.md`
**Verify:** `node scripts/verify.mjs ./pkg/jarvisstate ./pkg/jarvis ./pkg/agentsessions ./pkg/conductor ./pkg/wshrpc/wshserver`
**Check:** `task check:ts`
**Final:** `node scripts/cdp/final-verify.mjs hub-timeline conductor-tab auto-hub needs-you brainstorm-mode cockpit-thumbs settings-headless transcript-base rendered-bs-rows agent-rendered hub-layout plan-review-light diff-comments hub-waiting auto-tile workspace-run motion-dag-peek dag-peek`

Round 1 of the final stage passed 387 of 388 steps on 54e2958. The one failure is `agent-rendered`'s "rendered:
permission mode change — choosing plan mode on P relabels at once and types Shift+Tab twice": the probe logged one
Shift+Tab (`keys: ["1b5b5a"]`). Task 5 saw the same failure on the base, so it is outside this run's rows, but it
holds the land.

The cause is a stale test terminal, not the app. Since main's 03a71b5d2 (row W3-28) the permission-mode pick reads
Claude's footer off the live terminal (`screenPermissionMode` in `frontend/app/view/agents/headercontrolsmodel.ts`) and
presses Shift+Tab one at a time until the footer names the pick (`stepToMode`), stopping on a screen that does not
move. P's block runs `scripts/cdp/fixtures/keyprobe.mjs`, whose screen shows `keyprobe: listening` and never a footer,
so the control reads `default`, presses once, sees no move within 1.5 s and stops, as designed.

Bounds as in the run's plan: touch no file outside the Files line; no app code changes; one isolated app at a time
(`ARC_FINAL_OUT=<mktemp dir> node scripts/cdp/final-verify.mjs <scenario>`), only with 6 GB free; waits on a condition
with a deadline; no stress loop.

### Task 1: The key probe draws Claude's permission footer, so the mode step sees the screen move
**Depends on:** none
**Chunk:** Triage fixes: initiative and conductor words, transcript rows, scenario timing
**Files:** `scripts/cdp/fixtures/keyprobe.mjs`, `scripts/cdp/scenarios-agent-rendered.mjs`
- `keyprobe.mjs` keeps logging every stdin chunk as before, and also walks Claude Code's base cycle on each Shift+Tab
  it reads (`\x1b[Z`, one per occurrence in a chunk): default -> acceptEdits -> plan -> default. It redraws one footer
  row in place (carriage return plus erase-line, no newline), so only one mode is ever on screen: `⏵⏵ accept edits on
  (shift+tab to cycle)`, `⏸ plan mode on (shift+tab to cycle)`, and an empty row for default. The texts must match
  `SCREEN_MODES` in `headercontrolsmodel.ts`; a stacked footer would read the wrong mode, since the screen's last three
  non-blank rows are searched in table order. Other keys draw nothing, so `rendered-pi` and `workspace-ring`, which
  run the same probe and type no Shift+Tab, see no change.
- The `agent-rendered` permission-mode step keeps its two-Shift+Tab check and also requires that no "Permission mode
  not changed" toast shows. If a later step in that scenario depends on P's mode, keep it correct (the probe now sits
  in plan after the step).
- Proof: `agent-rendered` passes twice in a row with the change, one run beside `task check:ts`; `rendered-pi` and
  `workspace-ring` pass once each. Report whether the step's "file peek" sibling (one flaky failure seen by Task 5)
  failed in any of them.
