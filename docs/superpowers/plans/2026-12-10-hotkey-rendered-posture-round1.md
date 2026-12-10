# Hotkey rethink, chunk 2 of 6, round 1: no `i` chip where `i` has nothing to enter

**Spec:** `docs/superpowers/specs/2026-12-10-hotkey-rethink-design.md`
**Verify:** `node scripts/verify.mjs ./pkg/wshrpc`
**Final:** `node scripts/cdp/final-verify.mjs agent-arrival agent-queued agent-keys agent-subagents cockpit-keys-on-arrival`

The end review found that the footer's `i` "type" chip shows on the Agent surface where `i` declines: a focused agent with no live terminal (no block, an ended worker, the Final stage), and a Rendered agent whose box is not drawn. `agent:insert`'s `when` (`bindings.ts`, "id: \"agent:insert\"") checks only `agentNavStrict`, `centerFree()` and the subagent interior; the missing input is found only in `run` through `enterInput`, which returns `false`. The footer reads `when`, so the chip advertises a key that does nothing, which is one of the kickoff's failure criteria.

## Decision (lead, autonomous)

Move the "is there an input to enter" check from `run` into `when`, as the plan review advised for the first pass. The chip then shows exactly where `i` acts. `run` keeps its `enterInput` decline as a guard against a race between `when` and `run`. `cockpit:zoom-insert` is unchanged: the zoom has no footer hints.

### Task 1: `agent:insert` is live only where its input is drawn
**Depends on:** none
**Files:** `frontend/app/store/keybindings/bindings.ts`, `frontend/app/store/keybindings/bindings.test.ts`, `frontend/app/store/keybindings/equivalence.test.ts`, `frontend/app/cockpit/footer-visible.test.ts`, `scripts/cdp/scenarios-agent-arrival.mjs`

**What to build:** `agent:insert`'s `when` is true only when the selector `run` would focus resolves to a visible element: the Rendered box's textarea, or the focused agent's xterm helper textarea in Terminal. Share the one selector/visibility check between `when` and `run`, so the two cannot drift. Without an input, `when` is false, the footer shows no `i` chip, and `i` falls through to the page as before.

**Acceptance:**
- Equivalence rows are added, and the existing `i` rows are not edited. A Terminal agent with no xterm present, pressing `i`, gives page. A Rendered agent with no box present, pressing `i`, gives page.
- The `footer-visible.test.ts` chip list shows `i type` only in states where an input is present. The "terminal mode with a canvas" expectation drops the chip again if that state has no xterm.
- A new step in scenario `agent-arrival`: with a focused agent that has no live terminal (a fixture agent with no block, or an ended worker), the footer has no `i` chip, and pressing `i` leaves focus on `[data-cockpit-surface-wrap]`. The step takes a screenshot of the footer.
