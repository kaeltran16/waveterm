# Hotkey rethink, chunk 2 of 6: the Rendered posture

**Spec:** `docs/superpowers/specs/2026-12-10-hotkey-rethink-design.md` (builds only "Order of delivery" item 2: the "Arrival" and "The message box" decisions, plus three Escape issues chunk 1 left open)
**Verify:** `node scripts/verify.mjs ./pkg/wshrpc`
**Final:** `node scripts/cdp/final-verify.mjs agent-arrival agent-queued agent-keys agent-subagents cockpit-keys-on-arrival`

Out of scope (chunks 3-5): the transcript cursor, the pane keymap and keyboard side (`h` `l`, side marker), dropping `[` `]` surface cycling, the Ctrl+Shift+B single-job change, the Cockpit zoom's arrival and Enter. `j`/`k` keep stepping agents. The full shortcut-doc rewrite stays chunk 6.

## Decisions beyond the spec (lead, autonomous)

1. **Arrival is one rule over every change of what the Agent surface's center shows for the focused agent.** Triggers: the surface becoming Agent, the focused agent changing by any route (`j`/`k`, arrows, Ctrl+Tab, a tree click, a link, the router `openref.ts`, the Cockpit's open-on-Agent), the view flipping (`v`, Ctrl+Shift+B, the header toggle), and a center view (canvas, brainstorm, judge, subagent interior) opening or closing. Target: Terminal with the agent's xterm visible → that xterm; anything else (Rendered, a canvas/brainstorm/judge center, a subagent interior, no live terminal, an ended worker, the Final stage) → the surface wrapper `[data-cockpit-surface-wrap]`, which is "the transcript" until chunk 3 adds the side marker. It acts only while the Agent surface shows, never takes focus from an open modal or from a visible field outside the Agent surface, and does take it from the Agent surface's own box or xterm. Why: the spec's reason is route-independent focus, and a flip is one more route; so flipping into Rendered now lands on the transcript (it used to land in the box), one rule instead of two, with the box one `i` away. Explicit typing actions that already focus the box stay: the permission band's "tell Claude what to do" choice and closing the context-ring popover. These are not arrivals.
2. **`i` enters the focused view's input:** the message box in Rendered, the xterm in Terminal. In the Cockpit zoom it enters the zoom's box. Why: Shift+Esc leaves both the box and the xterm, so `i` is its inverse in both. Otherwise an xterm left with Shift+Esc could only be re-entered with the mouse. With no input to enter (a subagent interior, a canvas/brainstorm/judge center in Terminal, no live terminal, a disabled box), `i` declines and does nothing. That is the same as today, where nothing claims `i`.
3. **Esc in the box stays the box's own key, in the composer.** It comes after the box's panels (slash, mention), bash mode and recall, which already own Esc there and run after the window-capture dispatcher, so a registry binding would pre-empt them. A live turn interrupts as today. When idle, Esc hands the keyboard to the host's surface: the Agent wrapper, or the Cockpit container `[data-cockpit-surface]` in the zoom. Since the box is one component on both hosts, both get it. Shift+Esc stays the registry's `agent:return-nav`, which already leaves the box and the xterm on the Agent surface. It is extended to the zoom's box, where Shift+Esc today reaches the composer as a plain Esc and interrupts a live turn (a kickoff failure). The composer never treats Shift+Esc as Esc.
4. **Escape between `subagent:back` and `shelltask:back`: the shell task peek wins.** It floats beside the tree over the center, subagent interior included, so the topmost thing closes first. `subagent:back` stands down while a peek is shown, with a why comment, because a layer cannot order its own members. `docs/keyboard-shortcuts.md` already states this order.
5. **The leftover DAG modal state is reachable, and is fixed.** Opening a worker from Hub's DAG graph lands on the Agent surface with `dagModalStateAtom` still set, and only Hub mounts the modal, so `g f` then Esc did nothing on Diff (likewise Sessions, Usage, Code, Boards). `deriveKeyContext` already counts the modal as open on Hub, so the `escapeNavigates` check adds nothing there and only kills Escape elsewhere. It is dropped. Returning to Hub reopens the modal as before.
6. **The equivalence table** changes only rows whose key this chunk re-means (the DAG-on-Diff Escape row, and the subagent+peek Escape row if one exists) and adds rows for the new claims. Its header comment says rows change only with a chunk that changes that key's meaning.
7. **Docs and footer:** `docs/keyboard-shortcuts.md` rows for the changed keys are updated now, because the doc mirrors the registry (AGENTS.md). The footer gets an `i` "type" chip on the Agent surface, since the box no longer takes focus on arrival.

### Task 1: Arrival lands in the transcript (Rendered) or the xterm (Terminal)
**Depends on:** none
**Files:** `frontend/app/view/agents/agentsurface.tsx`, `frontend/app/view/agents/arrivalfocus.ts`, `frontend/app/view/agents/arrivalfocus.test.ts`, `scripts/cdp/scenarios-agent-arrival.mjs`, `scripts/cdp/scenarios.mjs`

Replace the Agent surface's separate focus effects (no-terminal fallback, pane mode, Rendered toggle, surface switch, subagent shown) with decision 1's single rule. The decision (is this an arrival, and which target) lives in the pure `arrivalfocus.ts`, and `agentsurface.tsx` only applies it.

Acceptance:
- Unit table in `arrivalfocus.test.ts`: Terminal with visible xterm → xterm; Rendered, canvas/brainstorm/judge center, subagent interior, no live terminal, ended worker → surface. Off the Agent surface → no move. An open modal or a visible field outside the Agent surface → no move. The Agent surface's own box or xterm holding focus → move.
- Arriving at a Terminal agent whose xterm mounts after the arrival still ends with focus in that xterm. A later arrival cancels a pending one, so focus never lands on the previous agent's xterm.
- Ctrl+Tab from inside one Terminal agent's xterm to another Terminal agent leaves focus in the new agent's xterm, never the now-hidden previous one.
- Scenario `agent-arrival` (new, in `scenarios-agent-arrival.mjs`, registered in `scenarios.mjs`). The fixture is one Rendered claude agent R (a real tab with no controller and a written transcript, as `agent-queued` builds it) and one Terminal agent T (a real tab). Each step has a screenshot:
  - "surface switch: Rendered lands on the transcript": the box was focused before leaving; after `g a` the wrapper is focused, not the box.
  - "j/k: into Terminal lands in the xterm, into Rendered on the transcript".
  - "Ctrl+Tab from the xterm: Rendered on the transcript, Terminal in the xterm".
  - "router: openTarget from Hub lands Rendered on the transcript and Terminal in the xterm".
  - "flip: v into Terminal lands in the xterm, Ctrl+Shift+B from the xterm into Rendered lands on the transcript".

### Task 2: The message box keys (`i`, Esc, Shift+Esc) and chunk 1's Escape issues
**Depends on:** none
**Files:** `frontend/app/store/keybindings/bindings.ts`, `frontend/app/store/keybindings/bindings.test.ts`, `frontend/app/store/keybindings/store.test.ts`, `frontend/app/store/keybindings/equivalence.test.ts`, `frontend/app/store/keybindings/whenstate.ts`, `frontend/app/store/keybindings/whenstate.test.ts`, `frontend/app/view/agents/renderedmode.ts`, `frontend/app/view/agents/renderedmode.test.ts`, `frontend/app/view/agents/renderedcomposer.tsx`, `frontend/app/view/agents/agentcomposer.tsx`, `frontend/app/view/agents/agentcomposer.test.ts`, `frontend/app/cockpit/footerhints.ts`, `docs/keyboard-shortcuts.md`, `scripts/cdp/scenarios-agent-queued.mjs`

Build decisions 2-7:
- `agent:insert` (`i`, view layer, Agent surface, outside a field).
- `cockpit:zoom-insert` (`i`, view layer, `zoomKeys`).
- Esc idle in the box returns the keyboard to the host surface (`boxEscape` gains the leave action).
- `agent:return-nav` covers the zoom's box and is relabelled for the box and the terminal. The composer ignores Shift+Esc.
- `subagent:back` stands down under a shown shell task peek.
- `escapeNavigates` drops the DAG modal check. If no predicate reads `dagModalStateAtom` any more, `PREDICATE_ATOMS` drops it.
- The stale `jarvis:blur-composer` sentence on `navigateStrict` goes.
- The footer gets the `i` chip and the doc rows are updated.

Acceptance:
- Equivalence rows:
  - Rendered on the surface: `i` → `agent:insert`.
  - Terminal on the surface with its xterm shown: `i` → `agent:insert`.
  - Subagent interior: `i` → page.
  - Typing (editable): `i` → page.
  - Cockpit zoom: `i` → `cockpit:zoom-insert`.
  - Zoom box: Shift+Escape → the leave binding.
  - Subagent interior plus shell task peek: Escape → `shelltask:back`.
  - "the DAG modal left set on Diff": Escape → `surface:back-home` (edited row).
  - DAG modal over Hub: Escape and Enter stay page.
- `boxEscape` table: live → interrupt only; idle → leave only. A composer test covers Shift+Escape, which calls neither interrupt nor `onEscape`.
- Scenario `agent-queued` gains these steps, each with a screenshot:
  - "i enters the box from the transcript".
  - "a click in the box enters it".
  - "Esc in the idle box returns to the transcript": wrapper focused, nothing sent to the agent.
  - "Esc in the box while working interrupts": Q working; the interrupt is sent and focus stays in the box.
  - "Shift+Esc leaves the box while working without interrupting": wrapper focused, no interrupt sent.
  - "Cockpit zoom: i enters the zoom's box, Esc idle returns to the Cockpit container, Shift+Esc leaves while working without interrupting".
