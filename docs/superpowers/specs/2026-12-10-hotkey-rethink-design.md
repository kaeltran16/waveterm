# Cockpit hotkeys after Rendered and the workspace pane — Design

## Intent and why

The cockpit's keyboard system was designed when the Agent surface was a terminal. Since then the Rendered
transcript became the default view, and the workspace pane (its tabs: Changes, Run, Task, Final, Initiative,
Conductor, Brainstorm, Mockups, Judge, Board, Docs, File, Session, History, Record, Launcher) appears on the Agent
surface, in the Cockpit's zoomed session and on Hub. Both were added on top of the keymap rather than designed into
it. The result: the same agent answers different keys depending on how you reached it, the pane has three different
key sets on its three hosts, the transcript has no keys at all, and every overlapping key is kept apart by each
binding repeating its neighbours' exclusions, so every new overlay or tab means editing the bindings around it.

The goal is one predictable keyboard model: the same thing works the same wherever it shows, the transcript is
navigable from the keyboard, you can always see which side your keys act on, and adding an overlay or a tab no
longer means touching the bindings beside it.

## Goals

- One arrival posture per view, whatever route reaches the agent.
- A shared workspace-pane keymap, identical on the Agent surface, the Cockpit zoom and Hub, where each tab's own keys
  work on every host.
- Keyboard reading of the Rendered transcript.
- Each overloaded key reduced to one meaning per layer, with precedence stated once.
- Shortcut docs and cheat sheet that match the registry.

## Non-goals

- User-remappable keybindings.
- New surfaces, tabs or features: this re-maps keys onto what exists.
- Changing the leader (`g`) targets, `Ctrl+1…8`, `Ctrl+P`, `Ctrl+N` or the double `Ctrl+C` close.
- The terminal's own TUI keys: what reaches the xterm stays the agent's.

## Anti-goals

- A key that silently does something different depending on state the user cannot see.
- Esc ever interrupting a turn when the user meant to navigate.
- A delivery step that leaves the app with a key doing nothing or doing two things.

## Decisions

### Arrival

- **Rendered lands in the transcript.** However you reach an agent shown Rendered (surface switch, j/k or
  Left/Right, Ctrl+Tab, a link, the router), the keyboard starts on the surface, not in the message box, so the
  transcript and pane keys work on arrival. Why: route-dependent focus gave the same agent different keys.
- **Terminal lands in the xterm.** Every arrival at an agent shown Terminal focuses its terminal, so the TUI takes
  typing at once. Stepping on from a terminal agent goes through Ctrl+Tab, which works inside the terminal. Why:
  Terminal view is for using the TUI directly.

### The message box

- **`i` enters the box.** From the surface, `i` moves the caret into the message box; a click in it does too. Why:
  the vim insert key sits beside the existing j/k vocabulary and leaves Enter to the transcript and the docked
  question.
- **Esc in the box:** interrupts a live turn, as today; when the agent is idle, returns the keyboard to the
  transcript. Why: Esc keeps its interrupt meaning, and an idle Esc gets a useful one.
- **Shift+Esc leaves the box in either state.** Why: leaving mid-turn must never need the key that interrupts.

### The transcript

- **j/k and Up/Down walk the transcript in Rendered; Left/Right and Ctrl+Tab step the agent tree.** Why: the
  transcript is the main content in Rendered, and agents keep two ways to step.
- **A cursor on entries.** j/k move a visible cursor one transcript entry at a time (a message, a tool call, a
  subagent row) and scroll it into view. Moving the cursor off the newest entry stops auto-follow.
- **Enter does what a click on the entry does:** expand or collapse a tool call, open a subagent, open a code peek.
- **Shift+G jumps to the newest entry and resumes following.**
- The cursor is per agent and survives switching away and back.

### The workspace pane

- **One keymap on every host.** `[` and `]` step the pane's tabs (opening a collapsed pane), and only its tabs; `x`
  closes the shown tab (a tab that never closes ignores it); `d` collapses or restores the pane. Why: Hub, the Cockpit
  zoom and the Agent surface each had their own set.
- **Tab keys travel with the tab.** A tab kind brings its own keys (the Changes tab's Shift+N/P/W, the Run graph's
  Esc back to Lanes, the kickoff's answer digits, the Mockups list's `m`, the Brainstorm tab's question and review
  keys) and they work on every host that shows the tab. Why: today they work only on the Agent surface.
- **A list inside a tab is walked with j/k** on the pane side, like any list (the Mockups list included), never with
  `[` `]`. Why: `[` `]` stepping a tab's list would leave no key to step past that tab.

### Which side has the keys

- **The keyboard is on one side, and the side is marked.** With the pane open beside the transcript, the keyboard is
  on the transcript or on the pane, and the side holding it is visibly marked. Shared keys (j/k, Enter, digits) act on
  that side. A tab's own keys (Changes Shift+N/P/W, Brainstorm `o` `y` `u`, Mockups `m`, the Run graph's Esc) act
  only while the keyboard is on the pane side. The pane's own keys (`[` `]` `x` `d`) work from either side. Why:
  whether a key acted on the transcript or a tab used to depend on invisible state, and on Hub a tab key would
  collide with the index's own keys (Shift+N is New initiative there).
- **`h` moves the keyboard to the left side (the transcript, or Hub's index), `l` to the pane;** a click in either
  side moves it too. Hub keeps `w` for Work on. Why: direction keys beside j/k, free on every host.
- **Esc on the pane side** first takes the shown tab's own back step, then returns the keyboard to the transcript.
- **Opening a tab moves the keyboard to the pane** (`b`, `c`, Shift+J, a link that opens a tab), on the Agent surface
  and in the Cockpit zoom; closing the last tab or collapsing
  the pane returns it to the transcript.
- **The transcript's docked permission prompt and question answer by digit and Enter only from the transcript side.**
  The marker makes that visible.

### Hosts

- **The Cockpit's zoomed session** follows the Agent surface's Rendered model: transcript keys, the pane keymap, the
  keyboard side and `h` `l`. Enter on its transcript acts on the cursor entry; Shift+Enter opens the session on the
  Agent surface. Why: one transcript model on every host.
- **Hub** follows the same model with its index as the left side: on the left side j/k and Enter work the index, on
  the pane side the shown tab. Enter on an index row opens its tab but leaves the keyboard on the index, so rows can
  be opened one after another. Why: browsing the index is Hub's main flow.

### Surface switching

- **`[` and `]` never cycle surfaces.** They step the pane's tabs, or a tab's own list, and do nothing where neither
  shows. Surfaces are reached by Ctrl+1…8 and `g` plus a letter. Why: `[` `]` already stepped tabs on Hub, the
  Cockpit zoom and the canvas, and `]` on the Agent surface left it with the pane open.

### Ctrl+Shift+B

- **One job: flip the focused agent between Terminal and Rendered.** It works inside the terminal and the message
  box; `v` does the same outside a field. Why: it did five things depending on what the agent had.
- **Brainstorm, canvas and judge each have a letter, in both views:** `b`, `c` and Shift+J. In Rendered each opens or
  closes its pane tab; in Terminal each shows or closes its center view. Why: without the chord the judge had no key.
  Exception: in Terminal an agent with a brainstorm never shows its canvas, so `c` stands down there; its boards open
  in the canvas window through the brainstorm's `o`. Why: a canvas center beside a brainstorm would be a new feature.

### How a key is resolved

- **Named layers with fallthrough.** Every binding names its layer: overlay, pane, view, surface or global. For a
  key, the dispatcher tries the active matches from the top layer down; a binding that declines the key passes it to
  the next match, and the page gets it only after the last. Precedence lives in the layer order, not in each binding
  repeating its neighbours' exclusions. Why: the new design stacks same-key meanings on one surface (transcript over
  tree, tab over pane over view), which is a layer order.
- **The registry stays the single home of bindings,** so the hints footer, the cheat sheet, the command palette and
  remote `wsh ui do` keep reading it.
- **Two claims on one key in the same layer remain a conflict,** caught by the existing conflict test narrowed to
  per-layer.

### Docs

- The shortcut doc is rewritten against the registry once the new keymap lands: posture concepts (arrival, `i`, Esc
  in the box, Shift+Esc), the pane keymap as one section for its three hosts, the keyboard side and `h` `l`, the
  transcript keys, and every key whose meaning changed. Stale claims go (Esc returns to Navigate, `g f` named Files,
  the missing Ctrl+Shift+N). Cheat-sheet groups follow the layers.

### Order of delivery

Delivered as an initiative in chunks, each leaving the app working with no key doing nothing or two things:

1. The layered dispatcher, with every existing binding placed in a layer and the copied exclusion guards removed. No
   key changes meaning.
2. The Rendered posture: arrival, `i`, Esc and Shift+Esc in the box; Terminal arrival in the xterm.
3. The shared pane keymap with the keyboard side and `h` `l`, on all three hosts, together with dropping `[` `]` surface
   cycling.
4. The transcript cursor, which also moves the Cockpit zoom's open-on-Agent from Enter to Shift+Enter.
5. Ctrl+Shift+B as a single-job flip.
6. Docs and cheat sheet, against the final registry.

## Constraints

- The keymap is fixed, not user-configurable.
- Visuals (the transcript cursor, the keyboard-side marker) use the existing design tokens; no new tokens.
- Overlays that never take focus (the avatar popup, the Resource Manager popover, the canvas window) must still own
  their keys.

## Left to the builder

- Which layer each existing binding lands in, and auditing every binding that today declines a key to the page,
  since declining now hands it to the next layer.
- How the overlay layer is keyed to the open-overlay state the dispatcher already reads.
- Narrowing the conflict test to fail only on two claims in one layer.
- The look of the transcript cursor and the keyboard-side marker.
- A UI scenario step for each visible change.
