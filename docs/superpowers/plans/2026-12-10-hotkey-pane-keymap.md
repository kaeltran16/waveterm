# Hotkey rethink, chunk 3 of 6: the shared workspace-pane keymap and the keyboard side

**Effort:** effort:c905ecc2-0602-421d-b820-6b5e320b2737
**Spec:** `docs/superpowers/specs/2026-12-10-hotkey-rethink-design.md` (builds only "Order of delivery" item 3: "The workspace pane", "Which side has the keys" and "Surface switching", on the Agent surface, the Cockpit zoom and Hub)
**Verify:** `node scripts/verify.mjs ./pkg/wshrpc`
**Final:** `node scripts/cdp/final-verify.mjs pane-side agent-keys hub-pane cockpit-thumbs workspace-pane workspace-auto-open workspace-brainstorm-canvas workspace-brainstorm-check workspace-brainstorm-history workspace-changes workspace-run-graph kickoff-tab`

The base holds chunks 1 and 2 (main at cca960f): layers, `TO_PAGE`, `availableBindings`, the equivalence table, arrival on the transcript wrapper, `i`, Esc and Shift+Esc in the box. Out of scope: the transcript cursor and the zoom's Shift+Enter (chunk 4), Ctrl+Shift+B and `b` `c` Shift+J (chunk 5), the docs rewrite (chunk 6).

## Decisions beyond the spec (lead, autonomous)

1. **One pane host resolver.** The pane the keymap acts on: on the Agent surface the focused agent's pane while its Rendered view shows it (`rendersNow`), on the Cockpit the zoomed session's pane, on Hub `HUB_PANE`; none while that pane has no tabs, and none for Terminal's canvas, brainstorm or judge center, which is not the pane and keeps its keys as today. Every pane key and tab key reads it, so a tab's keys work wherever the tab shows. Hub draws only the tabs that need no agent (History, Record, Launcher, Run, Task, Initiative), so on Hub the Run graph's Esc is the tab key that travels. Why: the three hosts each had their own resolver inside their bindings.
2. **The keyboard side is one atom, not DOM focus.** `keyboardSideAtom` holds the pane key whose pane has the keyboard (null: the left side). The side is "pane" when it holds the shown host's key and that pane is open beside the left side; an expanded pane (covering the left side) is always "pane"; a collapsed pane, Hub's strip or no pane is always "left". Closing the last tab and collapsing therefore return the keyboard left with no extra write, and a side held by a pane that leaves the screen (another agent, a surface switch, the zoom closed or moved) is dropped, so coming back to an agent lands on the transcript as chunk 2's arrival does. Why: keys dispatch from the host's container whichever side holds them, so the bindings and the marker need one source; deriving it avoids a write on every close and collapse path.
3. **What moves it.** `openWorkspaceTab` (every user open: a transcript link, a tab's link, `b`/`c`/Shift+J through `showPane`) moves it to that pane. Auto-open arrivals, the zoom's tab joins and Hub's `openHubTab` (index Enter and click) do not, so Enter on a Hub row leaves the keyboard on the index. `l` moves it to the pane, `h` to the left; a pointerdown or focusin inside a side moves it to that side, so `i` and a click in the box go left and a digit focusing an answer row stays on the pane. `[` `]` and a restore do not move it; `d` collapsing clears it, so the restore lands left.
4. **One binding per pane key for all three hosts:** `pane:prev` `[`, `pane:next` `]`, `pane:close` `x`, `pane:toggle` `d`, `pane:to-left` `h`, `pane:to-pane` `l`, `pane:return` Escape, all layer `pane`, group "Pane". They replace `cockpit:zoom-tab-prev`/`-next`, `cockpit:zoom-pane`, `jarvis:pane-prev`/`-next`/`-close`/`-toggle` and `agent:toggle-workspace`. One guard: focus not in a field and no modal (`navigateStrict`), plus Hub's own stand-downs (graph peek, plan menu, dropdown). Each declines with `false` when it has nothing to act on. Why: one keymap is one set of bindings; three copies is how they drifted.
5. **`[` `]` step the pane's tabs only**, now on the Agent surface's Rendered pane too, opening a collapsed pane (Hub keeps its narrow reveal). `x` ignores a fixed tab (`tabFixed`: History, a conductor's own Initiative and Conductor). `surface:next`/`surface:prev`, `cycleSurface` and `paneHoldsBrackets` are deleted. Terminal's canvas center keeps `[` `]` for its boards (`agent:canvas-prev`/`-next`) and the canvas window keeps its own: neither is the pane's tab strip. The Rendered Canvas tab's Mockups list walks with `j`/`k` (and ↑ ↓) on the pane side; its `[` `]` claims go.
6. **Esc on the pane side** takes the shown tab's back step first (Run graph Focus to Lanes, brainstorm history or design to the question), then `pane:return` moves the keyboard left; from an expanded pane it un-expands first. A layer cannot order its own members, so the order is one helper, `tabBackStep(model, ctx)`, naming the shown tab's back step or null: `agent:graph-lanes` and `agent:brainstorm-back` are live only when it names theirs, and `pane:return` only when it is null. Their whens are mutually exclusive, not ordered by registration. `h`, `l` and `pane:return` move DOM focus off the side being left when focus sat inside it, so a focused button there does not keep Enter: on the Agent surface to `[data-cockpit-surface-wrap]`, in the Cockpit zoom to `[data-cockpit-surface]` (the two hosts `renderedcomposer.tsx`'s `HOST_SURFACE` already names), on Hub by blurring it (Hub's keys need no focused element).
7. **Side-bound keys.** Pane side only: the tab keys (Changes Shift+N/P/W, Run graph Esc, kickoff digits, the brainstorm's digits, `o`, `y`, `u`, review `j`/`k`/Enter and back step, Mockups `m` and `j`/`k`), and `j`/`k`/↑ ↓ walk the shown tab's list; with no list they reach the page and do nothing, never the transcript or the tree. Left side only: the Agent surface's `j`/`k`/↑ ↓ tree walk (chunk 4 turns these into its cursor in Rendered and gates them on `onLeftSide`), the permission prompt's and ask dock's digits and Enter, and Hub's index `j`/`k`/↑ ↓/Enter/Space. Either side: the pane keys, ← → and Ctrl+Tab, `i`, `f`, `v`, `r`, `b`, `c`, the `g` leader, the surface chords, and Hub's `r`, Shift+N, Shift+C, `w`, `/`, Alt+↑ ↓, Shift+G, except where the shown tab claims the same key on the pane side, which wins by layer. Tab-key binding ids are kept; only their guards change.
8. **Lists:** only the lists that have keys today (the Mockups list, the brainstorm review) walk with `j`/`k`. Other tabs get no new list cursor. Why: the kickoff's non-goal, no new features.
9. **The marker:** a 2px bar in the existing accent token (`bg-accent`) along the top edge of the side holding the keyboard, drawn only while the pane is open beside the left side, swapping sides with a micro opacity fade (`microFade`). DOM: `data-keyboard-side="left|pane"` on each host's row and `data-side-marker` on the bar. Why: visible, token-only, scenario-readable.
10. **Footer:** chips for `[ ]` tab, `x` close, `d` pane and `h l` side on the Agent surface, the Cockpit and Hub, each shown only while its binding is live; they replace the Agent surface's `d pane` chip.
11. **Equivalence table:** rows change only for the keys this chunk re-means (`[` `]` `x` `d` `h` `l`, Esc on the pane side, the side-bound keys), renamed ids included; new rows are added for each new claim.
12. **`docs/keyboard-shortcuts.md`** gets the rows for the keys each task changes, since it mirrors the registry; the full rewrite stays chunk 6.

### Task 1: The pane host and keyboard-side model
**Depends on:** none
**Files:** `frontend/app/view/agents/panehost.ts`, `frontend/app/view/agents/panehost.test.ts`, `frontend/app/view/agents/workspacestore.ts`, `frontend/app/view/agents/workspacestore.test.ts`, `frontend/app/view/jarvis/jarvisstore.ts`, `frontend/app/cockpit/hints-footer.tsx`

Build decisions 1-3 as a model the bindings and hosts read: the resolver, the side, the pane actions and the watcher that drops a side held by a pane no longer shown.

Interfaces (`panehost.ts` unless noted):
```ts
// workspacestore.ts
export const keyboardSideAtom: PrimitiveAtom<string | null>; // the pane key holding the keyboard; null: left
export function setKeyboardSide(paneKey: string | null): void;
// panehost.ts
export type PaneHost = { kind: "agent" | "zoom" | "hub"; paneKey: string; agentId: string | null };
export function shownPaneHost(model: AgentsViewModel, surface: SurfaceKey): PaneHost | null;
export type KeyboardSide = "left" | "pane";
export function sideOf(held: string | null, paneKey: string, ws: WorkspaceState, strip: boolean): KeyboardSide;
export function keyboardSide(model: AgentsViewModel, surface: SurfaceKey): KeyboardSide; // "left" with no host
export function onLeftSide(model: AgentsViewModel, ctx: KeyContext): boolean;
export function onPaneSide(model: AgentsViewModel, ctx: KeyContext): boolean;
export function useKeyboardSide(model: AgentsViewModel, paneKey: string, strip?: boolean): KeyboardSide;
export function moveKeyboard(model: AgentsViewModel, surface: SurfaceKey, side: KeyboardSide): boolean; // false: no change
export function stepPaneTab(host: PaneHost, delta: 1 | -1): boolean;
export function closeShownTab(host: PaneHost): boolean;
export function togglePaneCollapsed(host: PaneHost): boolean;
export function watchPaneHost(model: AgentsViewModel): () => void;
```

Acceptance:
- `shownPaneHost` table: Agent, Rendered, focused agent with tabs → agent host with that id; Terminal → null; a subagent interior open → null; no tabs → null; Cockpit zoomed with tabs → zoom host; the Cockpit grid → null; a zoom kept while Diff shows → null; Hub with tabs → `{ kind: "hub", paneKey: HUB_PANE, agentId: null }`; every other surface → null.
- `sideOf` table: held is the key and the pane open → pane; held another key or null → left; collapsed → left; expanded → pane whatever is held; Hub's strip (narrow, not expanded) → left; no tabs → left.
- `openWorkspaceTab` moves the side to its pane; `pushWorkspaceTab`, `addArrivals` and `openHubTab` leave it.
- After the focused agent changes, the surface switches or the zoom closes or moves, a side held by a pane no longer shown is null. A router open that opens a tab on agent B and lands on B keeps the side on B's pane in either order of the tab open and the switch.
- `stepPaneTab` wraps and opens a collapsed pane (Hub: `stepHubTab`'s narrow reveal); `closeShownTab` returns false for a fixed tab (History, a conductor's own Initiative or Conductor) and with no tabs; `togglePaneCollapsed` returns false with no tabs and clears a held side when it collapses; `moveKeyboard` returns false for `h` on the left and `l` with no open pane. All three return false with no tabs.
- Nothing in `whenstate.ts` changes here: no `when()` reads the side until Task 2, and the completeness test fails on a watched atom no predicate reads.

### Task 2: One pane keymap, h/l and Esc back to the left; no [ ] surface cycling
**Depends on:** Task 1 (uses `shownPaneHost`, `keyboardSideAtom`, `moveKeyboard` and the pane actions)
**Files:** `frontend/app/store/keybindings/bindings.ts`, `frontend/app/store/keybindings/bindings.test.ts`, `frontend/app/store/keybindings/equivalence.test.ts`, `frontend/app/store/keybindings/store.test.ts`, `frontend/app/store/keybindings/whenstate.ts`, `frontend/app/store/keybindings/whenstate.test.ts`, `frontend/app/cockpit/footerhints.ts`, `frontend/app/cockpit/footer-visible.test.ts`, `frontend/app/view/agents/workspacecanvastab.tsx`, `frontend/app/view/agents/workspacecanvastabmodel.ts`, `frontend/app/view/agents/usecockpitkeyboard.ts`, `docs/keyboard-shortcuts.md`, `scripts/cdp/scenarios-agent-keys.mjs`, `scripts/cdp/scenarios-cockpit-thumbs.mjs`, `scripts/cdp/scenarios-hub-pane.mjs`, `scripts/cdp/scenarios-workspace-pane.mjs`, `scripts/cdp/scenarios-workspace-auto-open.mjs`, `scripts/cdp/scenarios-workspace-brainstorm-canvas.mjs`

Build decisions 4-6 and 10 on the three hosts: the `pane:*` bindings over Task 1's actions, `h`/`l` and `pane:return`, the Mockups list's `[ ]` moved to `j`/`k`, and `surface:next`/`prev` with `paneHoldsBrackets` deleted.

Acceptance:
- Equivalence rows (key + state → outcome):
  - Agent Rendered with two tabs: `]` → `pane:next`, `[` → `pane:prev`, `x` → `pane:close`, `d` → `pane:toggle`; collapsed: `]` → `pane:next`. With no tabs: `[` `]` `x` `d` → page.
  - Zoom with tabs: `]` → `pane:next`, `x` → `pane:close`, `d` → `pane:toggle`; zoom without tabs: each → page; the zoom's box focused: `]` → page.
  - Hub with tabs: `[` `]` `x` `d` → `pane:*`; History shown: `x` → page; without tabs, under the graph peek, a plan menu, a dropdown or in a field: page.
  - `]` and `[` on the Cockpit grid, Diff, Sessions, Usage, Code, Boards, Setup, Settings, Agent Terminal and with a zoom kept on Diff: never `surface:*` (the existing `surface:next` rows become page, and `g ]`/Ctrl+G `]` on Diff run no binding).
  - Terminal canvas board: `[` → `agent:canvas-prev` (unchanged). Rendered Mockups list: `j` → `agent:canvas-list-next`, `k` → `agent:canvas-list-prev`, `[` → `pane:prev`.
  - Pane open, left side: `l` → `pane:to-pane`, `h` → page; pane side: `h` → `pane:to-left`; pane collapsed: `l` → page. Esc on the pane side with no back step → `pane:return`; on the left side: Agent → `agent:back`, zoom → `cockpit:zoom-back`, Hub → `surface:back-home`.
  - Overlays keep their keys: Resource Manager open: `x` → `resmon:kill`; the canvas window: `[` → `canvas-window:prev`.
  - Agent Run graph in Focus, pane side: Escape → `agent:graph-lanes`; brainstorm design open, pane side: Escape → `agent:brainstorm-back` (never `pane:return` while a back step exists).
- The conflict test passes with no two claims on one key in the pane layer.
- `keyboardSideAtom` is in `PREDICATE_ATOMS` (read by the `pane:*` whens), and the zoomed session's and `HUB_PANE`'s workspace atoms are watched like the focused agent's (`watchFocusedCanvas`), so the footer chips follow them; `store.test.ts`'s completeness test passes with them in its registered set.
- The comments that name `[` `]` on the Mockups list (`workspacecanvastab.tsx`, `workspacecanvastabmodel.ts`) and the `cockpit:zoom-*` ids (`usecockpitkeyboard.ts`) name the new keys and ids.
- Scenario `workspace-pane`, new step "Agent pane keys: ] [ step the tabs, ] opens the collapsed pane, x closes the shown tab, d collapses and restores", with a screenshot.
- Scenario `agent-keys`, new step "[ ] never switch surfaces: on the Cockpit grid, Diff and an Agent in Terminal the surface stays".
- Scenario `cockpit-thumbs`, its zoom step extended: "x closes the zoom pane's shown tab", with a screenshot.
- Scenario `hub-pane`, new step "h/l: l puts the keyboard on Hub's pane and h back on the index" (read through `keyboardSideAtom`); its keys step still passes.
- The Mockups list steps in `workspace-auto-open`, `workspace-pane` and `workspace-brainstorm-canvas` press `j` where they pressed `]`, and pass.

### Task 3: The marked keyboard side on the three hosts
**Depends on:** Task 1 (uses `useKeyboardSide`, `setKeyboardSide` and `shownPaneHost`)
**Files:** `frontend/app/view/agents/agentsurface.tsx`, `frontend/app/view/agents/cockpitzoom.tsx`, `frontend/app/view/jarvis/briefsurface.tsx`, `frontend/app/view/agents/workspacepane.tsx`, `scripts/cdp/scenarios-pane-side.mjs`, `scripts/cdp/scenarios.mjs`

Build decision 9 and the pointer and focus moves of decision 3 on the Agent surface's Rendered row, the Cockpit zoom's body and Hub's index-and-pane row. State change added: the side marker swaps sides (micro opacity fade) and appears or leaves with the pane.

Acceptance:
- Scenario `pane-side` (new, `scenarios-pane-side.mjs`, registered in `scenarios.mjs`), each step with a screenshot:
  - "Agent: the marker sits on the transcript on arrival; a click in the pane moves it to the pane, a click in the transcript moves it back".
  - "Agent: a transcript link that opens a tab moves the marker to the pane; collapsing the pane, then closing its last tab, return it to the transcript".
  - "Agent: no marker with the pane collapsed or absent; an expanded pane is marked".
  - "Cockpit zoom: a click in the pane moves the marker there and a click in the transcript moves it back".
  - "Hub: a click in the pane marks the pane; Enter on an index row opens its tab and the marker stays on the index".
  - "Agent: i from the pane side puts the caret in the box and the marker on the transcript".

### Task 4: Tab keys travel with the tab; shared keys act on the marked side
**Depends on:** Task 2, Task 3
**Chunk:** Shared pane keymap on Agent, Cockpit zoom and Hub, with the visible keyboard side (h/l); drop [ ] surface cycling
**Files:** `frontend/app/store/keybindings/bindings.ts`, `frontend/app/store/keybindings/bindings.test.ts`, `frontend/app/store/keybindings/equivalence.test.ts`, `frontend/app/store/keybindings/store.test.ts`, `frontend/app/store/keybindings/whenstate.ts`, `frontend/app/cockpit/footerhints.ts`, `frontend/app/cockpit/footer-visible.test.ts`, `docs/keyboard-shortcuts.md`, `scripts/cdp/scenarios-pane-side.mjs`, `scripts/cdp/scenarios-workspace-pane.mjs`, `scripts/cdp/scenarios-workspace-auto-open.mjs`, `scripts/cdp/scenarios-workspace-brainstorm-canvas.mjs`, `scripts/cdp/scenarios-workspace-brainstorm-check.mjs`, `scripts/cdp/scenarios-workspace-brainstorm-history.mjs`, `scripts/cdp/scenarios-workspace-changes.mjs`, `scripts/cdp/scenarios-workspace-run-graph.mjs`, `scripts/cdp/scenarios-kickoff-tab.mjs`, `scripts/cdp/scenarios-agent-keys.mjs`

Build decisions 7 and 8: every tab key reads Task 1's host instead of the focused agent, so it works on each host that shows its tab, and acts only on the pane side; the shared keys act on the side that holds the keyboard.

Acceptance:
- Equivalence rows (key + state → outcome):
  - Zoom, Changes tab, pane side: Shift+N → `agent:changes-next`; left side: Shift+N → page. Agent Rendered, Changes tab, left side: Shift+N → page.
  - Hub, Run tab in graph Focus, pane side: Escape → `agent:graph-lanes`; left side: Escape → `surface:back-home`. Hub pane side: Shift+N → `jarvis:new-initiative`.
  - Brainstorm tab with an asked question, pane side: `1` → `agent:brainstorm-option-1`; left side with the permission prompt docked: `1` → `agent:permission-choice-1`. Brainstorm review, pane side: Enter → `agent:brainstorm-review-open`, `j` → `agent:brainstorm-review-next`; left side with the ask dock: Enter → `agent:ask-submit`.
  - Brainstorm tab with the design open, pane side: Escape → `agent:brainstorm-back`; at the question → `pane:return`; left side → `agent:back`.
  - Zoom, Brainstorm tab, pane side: `1` → `agent:brainstorm-option-1`, `o` → `agent:brainstorm-window`; zoom, Mockups list, pane side: `j` → `agent:canvas-list-next`, `m` → `agent:canvas-list-mark`.
  - Initiative tab with an asked kickoff, pane side: `1` → `agent:kickoff-option-1`, in the zoom too; left side: `1` → not the kickoff.
  - Agent Terminal with the brainstorm center (not the pane, no side): `1` → `agent:brainstorm-option-1` and the canvas center's `m` → `agent:mark-start`, unchanged.
  - Agent Rendered, pane side with a tab that has no list: `j`, `k`, ↑, ↓ → page; left side: `j` → `agent:next-j`.
  - Hub left side: `j` → `list:next-j`, Enter → `list:activate`; pane side: `j` and Enter → page.
- Scenario `pane-side`, new steps, each with a screenshot:
  - "h/l move the marker on the Agent surface, in the Cockpit zoom and on Hub".
  - "Esc on the pane side: the Run graph goes from Focus to Lanes, the next Esc returns the keyboard to the transcript (Agent) and to the index (Hub)".
  - "Cockpit zoom: Shift+N steps the Changes tab's hunk with the keyboard on the pane, and does nothing on the transcript side".
  - "Hub: the Run tab's graph takes Esc back to Lanes on the pane side".
  - "the docked permission prompt answers a digit only from the transcript side; on the pane side the digit picks the Brainstorm tab's answer".
- The tab-key steps in `workspace-pane`, `workspace-auto-open`, `workspace-brainstorm-canvas`, `workspace-brainstorm-check`, `workspace-brainstorm-history` and `workspace-changes` put the keyboard on the pane side where they press a tab key, and pass.
- `workspace-run-graph`'s Esc step moves the keyboard to the pane first and reads: "Esc in Focus returns to Lanes; the next Esc returns the keyboard to the transcript; the one after leaves to the app's back".
- `kickoff-tab`'s answer step moves the keyboard to the pane before pressing `2`, and passes.
