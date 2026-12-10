# Hotkey rethink, chunk 1: the layered dispatcher

**Spec:** `docs/superpowers/specs/2026-12-10-hotkey-rethink-design.md` (delivery item 1 and "How a key is resolved" only)
**Verify:** `node scripts/verify.mjs ./pkg/wshrpc`
**Check:** `node --stack-size=4000 node_modules/typescript/lib/tsc.js --noEmit`
**Final:** `node scripts/cdp/final-verify.mjs agent-keys hub-pane cockpit-keys-on-arrival code-peek ui-api`

Hard constraint: no key changes meaning anywhere, proven by a dispatcher table (key + state -> outcome) that passes
on today's code and, unchanged, after. Chunks 2-5 are not started. The frontend has no Go change; Verify's Go
pattern is only there because verify.mjs takes one.

## Decisions beyond the spec

- **Layers are an ordered list, top first:** `LAYERS = ["overlay", "pane", "view", "surface", "global"]` in
  `types.ts`, and `Binding.layer` is required, so a binding cannot land in a layer by default. The order lives
  only in that array, so the spec's later stacking (a `tab` layer over `pane`; the transcript cursor in `view`
  over the agent tree in `surface`) is one inserted entry, not a rewrite.
- **The walk.** For a key the matcher returns every active match ordered by layer (registration order only
  breaks ties, which the conflict test forbids). The dispatcher runs them in order. `run()` keeps its meaning:
  `void`/`true` consumes, `false` declines to the next match, and the page gets the key after the last. Under a
  leader, layers order candidates only within a pass: every matching sequence (in layer order) comes before every
  matching single (in layer order). That is today's rule, which keeps `g f` as Diff on Agent rather than the
  view-layer `agent:fullscreen` (likewise `g b`, `g c`). A declined single still never opens a leader by bare
  prefix (today's rule).
- **A third outcome, `TO_PAGE`.** A binding that today declines so the page's own handler or a focused control
  acts (a click-focused button's Enter, the Cockpit grid's `usecockpitkeyboard.ts`, a dropdown's own Escape)
  returns the exported constant `TO_PAGE`: the walk stops and the key is not consumed. Without it, removing a
  guard would hand those keys to a lower layer, which is a meaning change. Every existing `return false` is
  audited into `false` (nothing lower can be active there) or `TO_PAGE` (something lower now is). Palette rows
  and `wsh ui do` treat `TO_PAGE` as "did nothing" (`false`).
- **The overlay layer is keyed to the open-overlay state `deriveKeyContext` already computes.** `ctx.modalOpen`
  stays the one list of open overlays. The bindings of the overlays in that list that never take focus (Final
  shots viewer, canvas window, Resource Manager popover) are the overlay layer, gated on the same atoms that
  set `modalOpen`. Every lower layer yields to an open overlay through the shared posture predicates
  (`navigate`, `navigateStrict`, the per-surface `on`), which stay: they are one shared rule, not a copy of a
  neighbour's condition. Adding an overlay therefore stays one line in `deriveKeyContext`. The code peek card
  while focus is in it (`codepeek:*`) and Hub's plan menu (`jarvis:close-tracker-menu`) also go in the overlay
  layer: both draw over the surface and own their keys while open.
- **Dropdowns that close on their own Escape (`useEscapeClose`)** get one overlay-layer binding,
  `overlay:escape-menu` (Escape, while `escapeMenusOpenAtom > 0`, returns `TO_PAGE`). It replaces the
  `noEscapeMenuOpen()` copy on each Escape binding. The other self-handled owners in `escapeNavigates` (ModalShell,
  graph peek, autonomy panel, DAG modal) join it only where every lower Escape binding already yields to them;
  otherwise they stay on `escapeNavigates` as that binding's own domain.
- **Copied guard vs own domain.** Remove a guard when it negates another binding's activation condition on the
  same key, and set the layers so the other binding wins. Keep a guard that states where the binding itself
  applies, even if it looks like a neighbour's. Example: `agent:toggle-rail`'s `!rendered()` stays, because there
  is no rail in Rendered. Keep each such guard with a one-line why comment. A copied guard that covers states
  outside the upper binding's domain (an atom left set after leaving its surface) is kept, scoped to those
  states, so today's behaviour stays. Each one is listed in the task's report as an open issue.
- **Layer placement:**
  - overlay: `final-shots:*`, `canvas-window:*`, `resmon:*`, `codepeek:*`, `jarvis:close-tracker-menu`,
    `overlay:escape-menu`.
  - pane: the workspace pane and what fills it: `jarvis:pane-*`, `cockpit:zoom-tab-*`, `cockpit:zoom-pane`,
    `agent:toggle-workspace`, `agent:changes-*`, `agent:graph-lanes`, `agent:kickoff-option-*`, and the
    brainstorm and canvas in-pane keys (`agent:brainstorm-back`, `-review-*`, `-option-*`, `-window`,
    `agent:canvas-prev/next`, `agent:canvas-list-*`, `agent:mark-*`).
  - view: what replaces or acts on the agent's center: `subagent:back`, `shelltask:back`, `agent:ask-submit`,
    `agent:permission-choice-*`, `agent:toggle-view`, `agent:fullscreen`, `agent:fullscreen-chord`,
    `agent:view-chord`, `agent:return-nav`, `agent:canvas-open/close`, `agent:brainstorm-open/close`,
    `cockpit:zoom-back`, `cockpit:zoom-open`.
  - surface: keys of one surface: `agent:back`, `agent:prev/next(-k/-j/-up/-down)`, `agent:toggle-rail`,
    `agent:review`, `cycle-agent-*`, `close-agent`, `list:*`, the other `jarvis:*`, `files:*`, `code:*`,
    `sessions:*`, `memory:*`, the Cockpit grid's documentation bindings, `usage:back`, `boards:clear`.
  - global: `surface:<key>` chords, `go:*`, `palette`, `leader:enter`, `new-agent`, `launch:pi`, `help`,
    `surface:next/prev`, `surface:back-home`.
  - Where today's precedence cannot be expressed in this order (for example a subagent interior over the
    brainstorm pane's back step), the upper binding's guard stays as its own domain ("the pane is not on
    screen") and is recorded. The table, not the placement, is the authority.
- **Footer, palette and `wsh ui do` read "available", not just "active".** `availableBindings(bindings, ctx)`
  (exported beside `matchBinding`) is the active bindings minus any shadowed by an active binding on the same
  key in a higher layer. `visibleHints` and `buildCommandItems` use it, so a guard removed from a lower binding
  does not make the footer show two meanings for one key, and does not surface a palette row or remote action
  that is unavailable today. The cheat sheet keeps listing every registered binding.
- **Binding ids do not change.** Footer hint tables, scenarios and `wsh ui do` address them.
- **Conflict test:** `assertNoConflicts` fails only on two active claims to one key in the same layer.
- **No Effort/Chunk lines.** The initiative's conductor owns chunk status.

### Task 1: Equivalence table over today's dispatcher
**Depends on:** none
**Files:** `frontend/app/store/keybindings/equivalence.test.ts`

A table-driven test that registers the real builders' bindings, sets up a state, sends a key through
`handleWaveEvent`, and records the outcome: the id of the binding whose run consumed the key, `leader`, `reset` or
`page`. The test observes run calls through a wrapper that keeps each binding's fields and result, so it needs no
`MatchResult` shape and no `when()`.

- Passes on the current code unchanged. It is the "before" half of the proof.
- Rows include leader sequences against same-letter singles: `g f`, `g b` and `g c` on the Agent surface, with
  fullscreen, a brainstorm and a canvas available.
- Rows cover every key two or more bindings share (`[` `]` Escape Enter `d` `f` `j` `k` arrows, digits 1-9, `b`
  `c` `m` `r` `v` `x` `o` `y` `u` `n` `p` Space `/` Tab Shift+G/N/P/W/S), in the states where a guard or a decline
  decides the result. At least: the leader posture and the editable posture; each overlay open (Final shots,
  canvas window, Resource Manager, avatar popup, context menu, an escape menu); the Cockpit zoom with and without
  pane tabs, and with a button focused; Hub with and without pane tabs, and with the graph peek or the plan menu
  open; the agent canvas in Terminal (board ready, marking, not ready) and its Rendered list; the brainstorm
  question and review; kickoff options; the code peek focused; a subagent or shell task peek open; the Run graph
  in Focus; Diff compare and filters; Usage drilled; Boards owning Escape; a surface atom left set on another
  surface.
- Includes rows where a binding declines today (`page`), each paired with the lower binding that would take the
  key if its guard were gone.

### Task 2: Layers and fallthrough in the dispatcher
**Depends on:** none
**Files:** `frontend/app/store/keybindings/types.ts`, `frontend/app/store/keybindings/matcher.ts`, `frontend/app/store/keybindings/matcher.test.ts`, `frontend/app/store/keybindings/dispatcher.ts`, `frontend/app/store/keybindings/dispatcher.test.ts`, `frontend/app/store/keybindings/bindings.ts`, `frontend/app/store/keybindings/bindings.test.ts`, `frontend/app/store/keybindings/store.test.ts`, `frontend/app/cockpit/footer-visible.ts`, `frontend/app/cockpit/footer-visible.test.ts`, `frontend/app/cockpit/palette-commands.ts`, `frontend/app/cockpit/palette-commands.test.ts`, `frontend/app/cockpit/palette-items.test.ts`, `frontend/app/cockpit/uiclient.ts`

Builds the mechanism with no guard removed, so behaviour is unchanged.

Interfaces other tasks rely on: `type Layer`, `LAYERS` (ordered, top first), `Binding.layer: Layer` (required),
`TO_PAGE` and `run: (ctx) => void | boolean | typeof TO_PAGE`, `availableBindings(bindings, ctx): Binding[]`,
and `MatchResult`'s run case carrying the ordered candidates.

- Every binding the builders return has the layer the header assigns. `overlay:escape-menu` is not added yet
  (Task 3).
- The dispatcher tries active matches from the top layer down: a `false` passes to the next, `TO_PAGE` stops and
  leaves the key unconsumed, and any other result consumes. The same holds under a leader, where all matching
  sequences come before all matching singles. A matcher test pins this with a sequence in `global` and a
  same-letter single in `view`: the sequence wins.
- The conflict test fails on two active claims to one key in one layer, and passes on claims in different layers.
- Footer hints and palette rows (and so `wsh ui do`) come from `availableBindings`. A `TO_PAGE` result reads as
  "did nothing" to palette and remote callers.
- Existing keybinding, footer and palette tests pass, adjusted only for the new field and match shape.

### Task 3: Escape and Enter precedence by layer
**Depends on:** Task 1, Task 2
**Files:** `frontend/app/store/keybindings/bindings.ts`, `frontend/app/store/keybindings/bindings.test.ts`, `frontend/app/store/keybindings/store.test.ts`, `frontend/app/store/keybindings/whenstate.ts`, `frontend/app/store/keybindings/whenstate.test.ts`, `frontend/app/store/keybindings/equivalence.test.ts`, `frontend/app/store/keybindings/dispatcher.test.ts`, `frontend/app/cockpit/footer-visible.test.ts`

Removes the copied guards on Escape and Enter and lets the layer order decide. This covers `escapeNavigates`'s
copies (compare, filters, board, plan menu, Usage step), `surface:back-home`'s `usageBack == null`, the
`noEscapeMenuOpen()` copies (now `overlay:escape-menu`), and the Agent chain's `!codePeekFocused()`, subagent,
shell-task, `shown()` and `graphFocusKey()` copies. It also covers the Enter claims (`codepeek:open`,
`agent:ask-submit`, `agent:brainstorm-review-open`, `cockpit:zoom-open`, `list:activate`).

- The Task 1 table passes with every expected outcome unchanged. Rows may be added, never edited.
- Each Escape/Enter `return false` is audited into `false` or `TO_PAGE`.
- Each kept guard on these keys carries a why comment, and the task report lists them, including any left only
  for a stale atom.
- `PREDICATE_ATOMS` matches what the predicates now read (the completeness test passes), and `whenstate.test.ts` drops the case of any atom removed from it.
- Tests that asserted a removed guard's `when()` are deleted or rewritten as table rows.
- The Final scenarios `agent-keys`, `code-peek`, `cockpit-keys-on-arrival` and `hub-pane` pass.

### Task 4: Letter, bracket, digit and arrow precedence by layer
**Files:** `frontend/app/store/keybindings/bindings.ts`, `frontend/app/store/keybindings/bindings.test.ts`, `frontend/app/store/keybindings/store.test.ts`, `frontend/app/store/keybindings/whenstate.ts`, `frontend/app/store/keybindings/whenstate.test.ts`, `frontend/app/store/keybindings/equivalence.test.ts`, `frontend/app/store/keybindings/dispatcher.test.ts`, `frontend/app/cockpit/footer-visible.test.ts`

Removes the remaining copied guards:
- `[` `]`: `surface:next/prev`'s canvas, zoom and Hub exclusions, against the canvas, zoom and Hub pane keys.
- `j` `k`: the agent tree's `!inReview`, against the review cursor.
- Digits: `agent:permission-choice-*`'s brainstorm and kickoff exclusions.
- `m`, `b`, `c`, `d`, `x`, Shift+N/P/W: any other same-key copies the audit finds.

- The Task 1 table passes with every expected outcome unchanged, including the leader and editable postures on
  `[` `]` and the declines that now return `TO_PAGE` (zoom and Hub pane with no tab to step, a missing answer
  row, a review cursor at its end).
- No binding's `when` negates a same-key neighbour's condition unless it carries a why comment and is listed in
  the report.
- `PREDICATE_ATOMS` completeness passes (with `whenstate.test.ts` cases matching the list), and the narrowed conflict test passes over every builder.
- The Final scenarios `agent-keys`, `hub-pane`, `cockpit-keys-on-arrival` and `ui-api` pass.
