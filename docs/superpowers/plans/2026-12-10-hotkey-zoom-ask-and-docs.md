# Hotkey rethink, last chunks: the zoom's docked-question Enter, then the shortcut docs

**Effort:** effort:c905ecc2-0602-421d-b820-6b5e320b2737
**Spec:** `docs/superpowers/specs/2026-12-10-hotkey-rethink-design.md` (this plan builds its "Hosts" rule for the zoom's docked question and its "Docs" section, item 6 of "Order of delivery")
**Verify:** `node scripts/verify.mjs ./pkg/wshrpc`
**Final:** `node scripts/cdp/final-verify.mjs transcript-cursor pane-side workspace-pane-canvas cockpit-polish agent-rendered agent-keys`

Read first, and weigh every call against it: the initiative's kickoff file
C:\Users\kael02\IdeaProjects\obsidian_vault\efforts\c905ecc2-0602-421d-b820-6b5e320b2737-kickoff.md.
Chunks 1-5 are on main (runs 3e5d11c6, bf3c056e, ed216746, ebbdf29b, 506b809a: read any with `wsh runs show <id>`).
The registry is frontend/app/store/keybindings/bindings.ts; frontend/app/store/keybindings/equivalence.test.ts is
the key + state -> outcome table. Workers decide the design calls in their task and record them in their report.

### Task 1: Enter answers the zoom's docked question from the transcript side
**Depends on:** none
**Chunk:** Cockpit zoom: Enter on the docked question with no transcript cursor does nothing (unchanged by chunk 4); settle in chunk 3's side model whether zoom Enter should submit the ask.
**Files:** `frontend/app/store/keybindings/bindings.ts`, `frontend/app/store/keybindings/equivalence.test.ts`, `scripts/cdp/scenarios-transcript-cursor.mjs`
In the Cockpit zoom, Enter on the docked question does nothing when no transcript cursor is drawn (or the cursor is
on the ask card): `transcript:open` passes Enter down, and `agent:ask-submit` (layer surface) is gated to the
Agent surface by `nav(ctx)`, so nothing below takes it. The spec's "Hosts" section says the zoom follows the Agent
surface's Rendered model, and "Which side has the keys" says the docked question answers by digit and Enter from
the transcript side. Make Enter in the zoom answer the zoomed session's docked question exactly as
`agent:ask-submit` does on the Agent surface, from the left side only, without breaking Enter on a cursor entry
(`transcript:open`) or Shift+Enter (`cockpit:zoom-open`). Reuse `agent:ask-submit`'s logic rather than copying it.
Trap: that logic (`renderedAsker`, `pickAskDigit`, `agent:ask-submit`) resolves the asker through `renderableId()` (the
Agent surface's focused agent) and unscoped `document.querySelector` of `[data-rendered-ask]` / `[data-permission-band]`.
The Agent surface stays mounted off-screen, so a plain reuse on the Cockpit can answer the Agent surface's focused
agent instead of the zoomed one. The reused logic must take the host's agent (the `cockpitZoomAtom` session in the
zoom, `renderableId()` on Agent) and scope its DOM queries to the host container (`[data-cockpit-zoom-center]` in the
zoom, `[data-cockpit-surface-wrap]` on Agent).
Digits: the spec ("Which side has the keys") answers both the docked permission prompt and the docked question by
digit from the transcript side. In the zoom `agent:permission-choice-N` is gated by `nav(ctx)` (surface agent), so
the band's digits are dead there too: make a digit in the zoom press the zoomed session's permission band choice,
falling back to the ask option, exactly as on the Agent surface, from the left side only.
Acceptance: equivalence rows for zoom + docked question: Enter with no cursor submits; Enter with the cursor on a
tool call expands it; Enter on the pane side does not answer; with the Agent surface's focused agent asking but the
zoomed session not, Enter in the zoom reaches the page (answers nothing). Rows for zoom digits: left side, a digit
presses the band's choice; left side with no band, a digit picks the ask option; pane side, a digit does neither. A
transcript-cursor scenario step: in the zoom, with a docked question and no cursor, Enter sends the answer and the
session stays zoomed.

### Task 2: Shortcut docs and cheat sheet against the final registry
**Chunk:** Shortcut docs and cheat sheet rewritten against the final registry
**Files:** `docs/keyboard-shortcuts.md`, `frontend/app/cockpit/shortcuts-cheatsheet.tsx`, `scripts/cdp/scenarios-cockpit-polish.mjs`
Build the spec's "Docs" section. Rewrite docs/keyboard-shortcuts.md against the registry as it stands after Task 1:
posture concepts (arrival in the transcript or xterm, `i`, Esc in the box, Shift+Esc), the pane keymap as one section
for its three hosts, the keyboard side and h/l, the transcript keys, Ctrl+Shift+B/v and b/c/Shift+J, and every key
whose meaning changed. Stale claims go (Esc returns to Navigate, `g f` named Files, the missing Ctrl+Shift+N, `[`
`]` cycling surfaces, Enter opening the zoom). Read every binding id from bindings.ts; never document a key the
registry lacks. Cheat-sheet groups follow the layers: the cheat sheet still reads the registry (bindingsAtom) and
groups by `b.layer` (overlay, pane, view, surface, global), in shortcuts-cheatsheet.tsx only. `Binding.group` stays as
it is: the palette reads it (`palette-items.ts` GOTO_GROUP filter and the `b.group === "Global"` chord lookup,
`palette-commands.ts`), so do not relabel it. Note in the doc the one
exception run 506b809a recorded (`c` stands down in Terminal for an agent with a brainstorm; reach the canvas by
`b` then `o`). Acceptance: a cockpit-polish step opens the cheat sheet and checks its group headings are the five
layers (overlay, pane, view, surface, global, by `data-cheatsheet-group`) and that it lists a binding from each chunk (`pane:to-pane`, `transcript:newest`, `agent:view-chord`, `agent:insert`).
