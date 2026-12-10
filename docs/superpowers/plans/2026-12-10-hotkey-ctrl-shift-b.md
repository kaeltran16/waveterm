# Hotkey rethink, chunk 5 of 6: Ctrl+Shift+B as a single-job flip

**Effort:** effort:c905ecc2-0602-421d-b820-6b5e320b2737
**Spec:** `C:/Users/kael02/AppData/Local/arc-wt/506b809a/docs/superpowers/specs/2026-12-10-hotkey-rethink-design.md` (builds only the "Ctrl+Shift+B" section, "Order of delivery" item 5)
**Verify:** `node scripts/verify.mjs ./pkg/wshrpc`
**Final:** `node scripts/cdp/final-verify.mjs workspace-brainstorm-canvas brainstorm-mode judge-terminal agent-arrival`

Base: main with chunk 2 landed (cca960fd7), so a flip into Terminal lands in the xterm and Shift+Esc leaves it; `agent:insert` reads `centerFree()` and keeps it. Its `agent-arrival` flip step (v into Terminal, the chord from the xterm into Rendered) stays green and is in Final as the chord's regression. Out of scope: arrival focus, `i`, Esc/Shift+Esc in the box (chunk 2's, built); the pane keymap, the keyboard side, and "opening a tab moves the keyboard to the pane" (chunk 3: `b`, `c`, Shift+J here only open and close); the transcript cursor (chunk 4); the shortcut-doc rewrite (chunk 6: only the rows of the keys this chunk re-means are corrected now, since the doc mirrors the registry).

## Decisions beyond the spec (lead, autonomous)

1. **`agent:view-chord` keeps its id, key `Ctrl:Shift:b` and the view layer, and only flips.** Active on the Agent surface with no modal open whenever the focused agent can show Rendered (`renderableId() != null`), in a field or not (the xterm and the message box included); its run is `toggleViewMode`. With no renderable agent (another runtime, a plain terminal, an ended worker, a subagent interior) it is inactive and the key reaches the page, as for any unbound chord. Why: the spec's one job; the id stays so `wsh ui do` and the palette keep their handle.
2. **The flip leaves the panes as they are.** It never opens, closes or switches a brainstorm, canvas or judge: a Terminal center mode and the Rendered pane's tabs each persist across the flip. Why: one job, and the state a flip shows is the state the user left in that view.
3. **`v` is live wherever the chord is, outside a field.** `agent:toggle-view` drops its `centerFree()` gate, so `v` also flips under a Terminal brainstorm, canvas or judge center. Why: the spec says `v` does the same as the chord outside a field; with the gate, `v` would do nothing where the chord flips.
4. **`b` and `c` keep their bindings and their code.** They already open or close their tab in Rendered and their center in Terminal. The existing rule stays that in Terminal an agent with a brainstorm never shows its canvas (the brainstorm's `o` opens its boards in the canvas window), so `c` stands down there. Why: changing that would be a new feature (a non-goal), and the canvas stays reachable by key through `b` then `o`. The spec's "Ctrl+Shift+B" section now records this exception (spec change, this run).
5. **The judge's letter is two bindings, as `b` and `c` are:** `agent:judge-open` and `agent:judge-close`, view layer, key `Shift:j`, off in a field (a bare Shift+letter typed in a field is text). Open is active while the focused agent has a judge (`judged()`) and it is not the shown pane; close while it is shown. Both run `showPane(model, id, "judge", on, now)`, so Rendered opens or closes the Judge tab and Terminal shows or closes the Judge view. Why: the pair keeps every footer chip and palette row a static label, the same as `b` and `c`; nothing else on the Agent surface claims Shift+J.
6. **Header and footer follow the keys.** The view toggle's title always names `v` or Ctrl+Shift+B; the Brainstorm and Canvas switch titles name only their letter; the Terminal | Judge switch names Shift+J. The footer keeps the chord's "view" chip and gains Shift+J chips beside `b` and `c` (open: "judge"; close: "terminal").
7. **Equivalence rows:** only rows for the re-meant keys change. New rows: Ctrl+Shift+B in the xterm and in the box with a brainstorm, a canvas or a judge resolves to `agent:view-chord`; Shift+J opens and closes the judge. The existing `b`/`c` rows stay.
8. **Scenario homes.** The flip, `b` and `c` steps go in `workspace-brainstorm-canvas` (an RBS_KIT claude agent, which can render, with a brainstorm and then a canvas); the judge steps in `judge-terminal`; `brainstorm-mode`'s 6/6e, which press the chord to show the brainstorm, are rewritten to the flip.

### Task 1: Ctrl+Shift+B and `v` only flip Terminal / Rendered
**Depends on:** none
**Files:** `frontend/app/store/keybindings/bindings.ts`, `frontend/app/store/keybindings/bindings.test.ts`, `frontend/app/store/keybindings/equivalence.test.ts`, `frontend/app/store/keybindings/store.test.ts`, `frontend/app/store/keybindings/whenstate.ts`, `frontend/app/cockpit/footerhints.ts`, `frontend/app/cockpit/footer-visible.test.ts`, `frontend/app/view/agents/agentheader.tsx`, `docs/keyboard-shortcuts.md`, `scripts/cdp/scenarios-workspace-brainstorm-canvas.mjs`, `scripts/cdp/scenarios-brainstorm.mjs`

Build decisions 1-4 and the chord/`v`/`b`/`c` part of 6 and 7. Replace the tests of the chord's old pane meanings (bindings.test.ts "Ctrl+Shift+B toggles the canvas…", "…opens the canvas, not Rendered…", the "Ctrl+Shift+B with a judge" describe, the workspace-tab chord cases, "v stands down while the canvas pane is open", and store.test.ts's chord legs in "the option digits pick while the question shows them, and b still leaves", whose `b` and digit legs stay) with the new behavior; correct the whenstate.ts comment and the `Ctrl`+`Shift`+`B` row of `docs/keyboard-shortcuts.md`.

Acceptance:
- Ctrl+Shift+B, from the xterm or the message box, flips a renderable focused agent between Terminal and Rendered, also when it has a brainstorm, a canvas or a judge, and leaves each pane's mode and the workspace tabs unchanged.
- The chord is inactive with no renderable focused agent and with a modal open.
- `v` outside a field flips wherever the chord does, a shown Terminal brainstorm/canvas/judge center included; it stays inactive in a field.
- `b` and `c` resolve as before in both views (existing equivalence rows unchanged); new equivalence rows pin Ctrl+Shift+B to `agent:view-chord` in the xterm and the box with a brainstorm, canvas or judge present.
- Scenario `workspace-brainstorm-canvas` gains steps: Ctrl+Shift+B from the message box flips Rendered to Terminal for the agent with a brainstorm, no Brainstorm center shown; Ctrl+Shift+B from the xterm flips back to Rendered with the pane's tabs as they were; in Terminal `b` shows and closes the brainstorm center; in Rendered `c` opens and closes the Mockups (canvas) tab, and in Terminal `c` shows and closes the canvas center for the canvas-only agent. The existing "b closes the Brainstorm tab… and b opens it again" step stays as the Rendered `b` step.
- Scenario `brainstorm-mode` step 6e: Ctrl+Shift+B from inside the xterm flips Terminal to Rendered (the fixture agent can render: `bsPublishStatus` publishes a claude agent row with a blockId) without showing the brainstorm, and Ctrl+Shift+B again flips back to Terminal with the xterm typing again. Step 6's "view" chip check stays as it is.
- The `workspace-brainstorm-canvas` `press()` helper sends no modifiers; the chord steps send Ctrl+Shift (6e's `pressChord` is the precedent).

### Task 2: Shift+J opens and closes the judge
**Depends on:** Task 1
**Chunk:** Ctrl+Shift+B flips Terminal/Rendered only; b, c, Shift+J open brainstorm, canvas, judge
**Files:** `frontend/app/store/keybindings/bindings.ts`, `frontend/app/store/keybindings/bindings.test.ts`, `frontend/app/store/keybindings/equivalence.test.ts`, `frontend/app/cockpit/footerhints.ts`, `frontend/app/cockpit/footer-visible.test.ts`, `frontend/app/view/agents/agentheader.tsx`, `docs/keyboard-shortcuts.md`, `scripts/cdp/scenarios-judge.mjs`

Build decision 5 and the judge part of 6 and 7: `agent:judge-open` / `agent:judge-close` placed in the view layer (add them to bindings.test.ts's layer-placement list), Shift+J footer chips, the Judge switch title, and a Shift+J row in `docs/keyboard-shortcuts.md`.

Acceptance:
- With a judge, Shift+J outside a field opens the judge in the focused agent's view (Rendered: the Judge tab becomes active; Terminal: the Judge view takes the center, over a shown brainstorm or canvas) and closes it when shown; with no judge, or in a field, neither binding is active.
- Shift+J has no second claim in any layer on the Agent surface (the per-layer conflict test passes); equivalence rows pin Shift+J to open and close.
- Scenario `judge-terminal` gains steps: in Terminal Shift+J closes the Judge view back to the terminal and opens it again; in Rendered Shift+J opens the Judge tab beside the transcript and closes it; Ctrl+Shift+B with the judge flips the view and does not open or close the judge.
