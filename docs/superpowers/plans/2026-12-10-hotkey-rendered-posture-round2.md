# Hotkey rethink, chunk 2 of 6, round 2: the `i` chip follows the committed center

**Spec:** `docs/superpowers/specs/2026-12-10-hotkey-rethink-design.md`
**Verify:** `node scripts/verify.mjs ./pkg/wshrpc`
**Final:** `node scripts/cdp/final-verify.mjs agent-arrival agent-queued agent-keys agent-subagents cockpit-keys-on-arrival`

Round 1 made `agent:insert`'s `when` end in `shownInput(insertTarget())`, which reads the DOM. `HintsFooter` (`frontend/app/cockpit/hints-footer.tsx`) recomputes only when `whenVersionAtom` bumps and on `focusin`/`focusout`. A focus-id change re-renders the footer in the same render pass as `AgentSurface`, before the new center commits, so the query sees the previous agent's DOM. After the commit, the arrival effect focuses the wrapper, which is often already focused, so no `focusin` fires and the footer is never recomputed. The two failures the end review found:
1. From a Rendered agent with the wrapper focused, `j` onto an ended worker or the Final stage shows `i type` over a transcript that has no box (the dead chip).
2. From a Terminal agent with the wrapper focused, `j` onto a Rendered agent hides the chip where `i` works.

## Decision (lead, autonomous)

The footer recomputes after the Agent surface commits a new center, and again when the focused agent's input mounts or unmounts later. Two triggers do this:
- a bump of `whenVersionAtom` from a layout effect in `agentsurface.tsx`, keyed on `[surface, arrival]`, the same key as the arrival effect;
- a bump when the input `insertTarget()` names mounts late (the composer's textarea or the xterm arriving after the arrival commit).

No observer that fires on every transcript mutation: a streaming transcript would re-render the footer on every token. `when` keeps its DOM read, so the chip still reflects what is drawn.

### Task 1: the footer recomputes `agent:insert` after the center commits
**Depends on:** none
**Files:** `frontend/app/store/keybindings/whenstate.ts`, `frontend/app/view/agents/agentsurface.tsx`, `frontend/app/view/agents/renderedcomposer.tsx`, `scripts/cdp/scenarios-agent-arrival.mjs`

**What to build:** export one bump of `whenVersionAtom` from `whenstate.ts` (the existing `bumpWhenVersion`). Call it after the Agent surface commits a new arrival key. Also call it when the focused agent's box or xterm mounts or unmounts without a focus move or arrival, for example from the composer's mount and unmount, or from the arrival effect's late-mount wait. Take the least wiring that covers both. Nothing in the transcript's streaming path may call it.

**Acceptance:**
- A new step in scenario `agent-arrival`, with the wrapper focused and no field focused:
  - `j` from a Rendered agent with its box drawn onto an ended worker or the Final stage (no box): the footer has no `i` chip;
  - `k` back to the Rendered agent: the chip shows;
  - from a Terminal agent with the wrapper focused (after Shift+Esc), `j` onto a Rendered agent: the chip shows.
  - Each assertion reads the footer after the move, with a screenshot of the footer.
- The existing `agent-arrival` and `agent-keys` steps still pass. No unit test: this is a render-timing fix, which a scenario covers.
