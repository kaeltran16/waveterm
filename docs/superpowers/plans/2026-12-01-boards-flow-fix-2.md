# Boards and mockups: one flow, fix round 2

**Spec:** `C:\Users\kael02\AppData\Local\arc-wt\e7482db4\docs\superpowers\specs\2026-12-01-boards-flow-design.md`
**Verify:** `node scripts/verify.mjs ./pkg/boardstore`
**Check:** `node --stack-size=4000 node_modules/typescript/lib/tsc.js --noEmit`
**Final:** `node scripts/cdp/final-verify.mjs boards-workspace boards-ask workspace-pane workspace-pane-canvas workspace-brainstorm-canvas workspace-auto-open rendered-bs-mockup notification-toasts`
**Prototype:** C:\Users\kael02\IdeaProjects\waveterm\.superpowers\design\boards-flow\project\Link-tab.dc.html

The run passed Final. One defect it left (t-5, Found not fixed) is round work: the spec's "a board with no
drawings shows no drawings chip" still fails on the canvas load path in one window.

`boardcanvas.tsx` (the load inside its mount effect, "the list row counts the talk's drawn answers") passes the
list row's `drawings` to `wrapEarlier`. wavesrv marks a turn answered, which the row counts, before the
frontend lands and acks its answer; an answer that could not land stays in the board's inbox, also counted.
Opening a frameless, hand-drawn board in that gap wraps your own shapes as "Earlier drawings", and the drawer's
answer then lands beside them. The answer path already avoids this (`boardapplier.ts` `drawnBefore`).

### Task 1: a board's load wraps only for answers that landed
**Depends on:** none
**Files:** `frontend/app/view/boards/boardcanvas.tsx`, `frontend/app/view/boards/boardapplier.ts`, `frontend/app/view/boards/boardapplier.test.ts`

**What to build:** the count the canvas load gives `wrapEarlier` leaves out drawn answers that have not landed
on the board yet (answered but not acked, or still in the board's inbox), so a frameless hand-drawn board
whose first drawer answer is in flight opens loose, and the answer then lands as drawing 1. Take the count
from one function beside `drawnBefore` (DRY: the same "drew" rule as `boardstore.go` `applyTalkFacts`), not a
second copy of the rule in the canvas. A board the drawer drew on before drawings were frames still opens as
one Earlier drawings chip (boards-ask step 20): if its old answered turns carry no record of landing, the
rule must still count them, so pick the landed signal with that case in mind (the board's unacked inbox
answers are one candidate; a turn's `shapeids` is another, but check whether old turns carry it) and say which
you took and why. Handle a failed talk or inbox read the way the load handles a failed board read.

**Acceptance:**
- the count for a board whose only drawn turn is answered but whose answer has not landed is 0, and with one
  landed drawn answer before it, 1, in a case of the function's existing test table or a new table beside it
- `ARC_FINAL_OUT=<tmp dir> node scripts/cdp/final-verify.mjs boards-ask` passes steps 20 ("an old board
  opens as Earlier drawings") and 20a ("a board with no drawings shows no drawings chip") and every other step
