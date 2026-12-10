# Hotkey rethink, chunk 4 of 6: the transcript cursor

**Effort:** effort:c905ecc2-0602-421d-b820-6b5e320b2737
**Spec:** `docs/superpowers/specs/2026-12-10-hotkey-rethink-design.md` (only "The transcript" and the Cockpit zoom's Enter/Shift+Enter from "Hosts"; Order of delivery item 4)
**Verify:** `node scripts/verify.mjs ./pkg/wshrpc`
**Check:** `task check:ts`
**Final:** `node scripts/cdp/final-verify.mjs transcript-cursor cockpit-thumbs agent-keys agent-arrival`

The base is main at cca960f, which already holds chunk 1 (layers, TO_PAGE, availableBindings, the equivalence
table) and chunk 2 (Rendered arrival on the surface wrapper, `i`, Esc/Shift+Esc in the box). Chunks 3 and 5
build beside this run on the same registry files; the lead merges main and resolves by the spec.

Decisions beyond the spec, with why:

1. **A stop is a drawn row, and Enter clicks it.** The transcript's rows mark themselves
   `data-transcript-stop="<key>"` (key: the row's position since the stream opened, as the timeline already keys
   rows), and the control a click on that entry uses is marked `data-stop-action`. Walking reads the drawn stops
   in document order; Enter clicks the cursor stop's own action. Why: "Enter does what a click does" stays true
   by construction, and folds, the render cap and late rows need no second model of what is on screen.
2. **What is a stop:** an agent message, a user bubble or a host's own entry row, an Arc message, each tool call
   row (a step, the image-read group, a shell run, a wsh card), each subagent row (an Agent step, a finish
   notice), each turn's fold line, and the docked ask card as the last stop. Thoughts, permission/judge marks and
   dividers with no control are not. Actions: a tool call's head (expand/collapse), a subagent row's Open, a fold
   line (open/close), a shell run's show-all/less toggle (shellrunrow.tsx), a message's first file link (opens
   the File tab with its code peek). A message with no link and a wsh card have no action (Enter does nothing
   there): a wsh card has no expand head, and its click opens a modal or a family card's own control, which is
   not one of the spec's three Enter jobs.
3. **Following is one state.** The per-agent cursor key is `null` while following: the cursor draws on the
   newest stop and moves to each new one. Following is the view's stick-to-bottom: a step that lands off the
   newest releases it; Shift+G sets `null` and jumps to the end; the view re-sticking by itself (scrolled back to
   the end, the Jump-to-latest pill, a send) sets `null`. Why: two follow flags would drift, and the pill already
   shows the state.
4. **Scrolled up by hand while following:** no cursor is drawn (it would sit off-screen), and the first j/k lands
   on the last stop in view. Why: a key must never act on a row the user cannot see.
5. **Per agent, every host.** The key lives in a per-agent jotai atom, shared by the Agent surface and the
   Cockpit zoom. A view mounting with a key scrolls that stop into view released; a key no longer drawn reverts
   to following.
6. **The keys reach the view through a published controller,** as listnav.ts does for lists: the on-screen
   RenderedView (not `held`) publishes `transcriptNavAtom` while its transcript draws at least one stop, and the
   bindings run it. A view with no stops (the skeleton, NoTranscript, a booting agent) publishes nothing, so j/k
   there still step the tree rather than doing nothing. A view withdraws the nav only while the atom still holds
   its own (compare-and-clear), so a hand-off between hosts (zoom to Agent on Shift+Enter) never clears the new
   host's. Why: the registry stays the single home of keys, while scroll and DOM stay in the view.
7. **Layer: view, one predicate.** The transcript bindings sit in the view layer, over the tree's surface-layer
   j/k/↑/↓, and share one `transcriptKeys(ctx)` predicate: chunk 3 gates them to the transcript side in that one
   place. Terminal view, the subagent interior and an ended worker's read-back publish nothing, so j/k there
   still step the tree (the spec scopes the cursor to the Rendered transcript).
8. **The docked question keeps Enter on its own stop.** Enter on the ask card, or with no cursor drawn, passes
   down to `agent:ask-submit`, which moves from the view to the surface layer so that order is stated by layer.
   Enter on a message with no action does nothing. Why: a visible cursor on a message must not answer a question.
9. **Drawn only while the transcript holds the keyboard** (no field or box focused), with existing accent
   tokens, never new ones. A click inside a stop moves the cursor there. Why: the cursor shows where j/k and
   Enter act; it is not drawn where they type.
10. **Cockpit zoom:** the same bindings (j/k, ↓/↑, Enter, Shift+G) act on the zoom's transcript, and
    `cockpit:zoom-open` moves to Shift+Enter, everything else in the zoom unchanged (← → stay off there; the
    zoom's pane and side keys are chunk 3's).
11. **The footer stops lying:** in Rendered ↑↓ belong to the transcript and ← → to the tree, so the Agent
    footer's chips say so there; Terminal keeps "↑↓ move". The shortcut doc gets only the lines this chunk makes
    false (chunk 6 rewrites it).

### Task 1: The cursor model and its per-agent store
**Depends on:** none
**Files:** `frontend/app/view/agents/transcriptcursormodel.ts`, `frontend/app/view/agents/transcriptcursormodel.test.ts`, `frontend/app/view/agents/transcriptcursorstore.ts`

The pure rules of decisions 3-5 and the atoms the other tasks share.

- `transcriptcursormodel.ts` exports `cursorStop(stops: string[], key: string | null, released: boolean): string | null`
  (the stop the cursor draws on: `key` when drawn, the newest when `key` is null and not released, else null)
  and `stepCursor(stops: string[], key: string | null, anchor: string | null, delta: 1 | -1): string | null`
  (the next key: ±1 clamped at both ends from `key`; from following, k lands on the stop before the newest and j
  stays following (null); with `anchor` (the last stop in view, given only while released) it lands on the
  anchor; a key not among `stops` counts as following).
- `transcriptcursorstore.ts` exports `transcriptCursorAtom(agentId: string): PrimitiveAtom<string | null>` (one
  atom per agent, the repo's per-entity atom pattern) and `transcriptNavAtom: PrimitiveAtom<TranscriptNav | null>`
  with `interface TranscriptNav { agentId: string; step(delta: 1 | -1): void; newest(): void; open(): "acted" | "pass" | "none" }`
  (`pass`: Enter belongs below, the ask card or no cursor drawn; `none`: the cursor entry has no action).
- Unit tests cover every rule above, ends and empty `stops` included.

### Task 2: The cursor in the Rendered transcript
**Depends on:** Task 1 (uses the model, `transcriptCursorAtom` and `TranscriptNav`)
**Files:** `frontend/app/view/agents/usetranscriptcursor.ts`, `frontend/app/view/agents/renderedview.tsx`, `frontend/app/view/agents/narrationtimeline.tsx`, `frontend/app/view/agents/steprows.tsx`, `frontend/app/view/agents/markdownmessage.tsx`, `frontend/app/view/agents/sticktobottom.tsx`, `frontend/app/view/agents/shellrunrow.tsx`

The view side of decisions 1-6 and 9, on every host that mounts RenderedView (Agent surface, Cockpit zoom).

- Rows and actions carry `data-transcript-stop` / `data-stop-action` per decision 2; the drawn cursor stop
  carries `data-transcript-cursor`, styled with existing tokens only and not drawn while a field or the box has
  focus.
- The on-screen RenderedView (not `held`) publishes a `TranscriptNav` for its agent while at least one stop is
  drawn, and withdraws it (only if the atom still holds its own) on unmount, when held, or when no stop is drawn; `step` moves the cursor, scrolls it into view (`block: "nearest"`) and releases following when it
  lands off the newest; `newest` resumes following and jumps to the end; `open` clicks the stop's own action.
- Following tracks the stick-to-bottom state both ways (decision 3); a mount with a stored key restores it
  released and in view; a click inside a stop moves the cursor there.
- Any non-DOM logic it adds is extracted and unit-tested; existing transcript scenarios keep passing.
- Shown by Task 4's transcript-cursor steps: "j/k and ↓/↑ walk entries", "k off the newest stops auto-follow",
  "Shift+G resumes following", "Enter on a tool call", "Enter on a subagent row", "Enter on a file link",
  "cursor kept across agent switch", "not drawn in the box".

### Task 3: The transcript keys, and Shift+Enter in the zoom
**Depends on:** Task 1 (reads `transcriptNavAtom`)
**Files:** `frontend/app/store/keybindings/bindings.ts`, `frontend/app/store/keybindings/bindings.test.ts`, `frontend/app/store/keybindings/equivalence.test.ts`, `frontend/app/store/keybindings/whenstate.ts`, `frontend/app/store/keybindings/store.test.ts`, `frontend/app/cockpit/footerhints.ts`, `frontend/app/cockpit/footer-visible.test.ts`, `frontend/app/view/agents/cockpitzoom.tsx`, `scripts/cdp/scenarios-cockpit-thumbs.mjs`, `docs/keyboard-shortcuts.md`

Decisions 7, 8, 10 and 11 in the registry.

- View-layer bindings `transcript:next` (j), `transcript:prev` (k), `transcript:next-down` (ArrowDown),
  `transcript:prev-up` (ArrowUp), `transcript:open` (Enter), `transcript:newest` (Shift:g), group "Transcript",
  all gated by one `transcriptKeys(ctx)`: a published nav whose agent is the Agent surface's renderable focused
  agent (no subagent interior or shell-task peek over it) or the Cockpit's zoomed session, no field focused, no
  modal. `transcript:open` maps `acted` to consumed, `pass` to `false`, `none` to `TO_PAGE`, and a focused button
  keeps its own Enter.
- `agent:ask-submit` moves to the surface layer; `cockpit:zoom-open` moves to `Shift:Enter`; the zoom's
  no-Rendered message names Shift+Enter. `transcriptNavAtom` joins PREDICATE_ATOMS.
- Equivalence rows, edited or added only for keys this chunk re-means: with a nav published on a Rendered agent,
  j/k/↓/↑/Enter/Shift+G hit the transcript bindings and ←/→/Ctrl+Tab still step the tree; Enter on `pass` with an
  ask docked reaches `agent:ask-submit`, on `none` reaches the page; Terminal j/k unchanged; zoom Enter is
  `transcript:open` with a nav and the page without, zoom Shift+Enter is `cockpit:zoom-open`. The per-layer
  conflict test and the predicate completeness test pass.
- The Agent footer's move chip is split, since `agent:prev`/`agent:next` (←/→) stay available in Rendered: in
  Rendered with a nav published it names the transcript walk (↑↓) and ←→ for agents, and Terminal keeps
  "↑↓ move" (footer-visible.test.ts pins both). Shown by agent-arrival's "footer i chip follows the committed
  center" step (shot 7, footer-rendered), which Task 4 extends to assert the Rendered chips.
- cockpit-thumbs "zoom-keys" presses Shift+Enter (composer unfocused) and lands on the Agent surface; the
  shortcut doc's zoom and Agent j/k lines state the new keys.

### Task 4: The transcript-cursor scenario
**Depends on:** Task 2 (uses the drawn cursor, its stops and the published nav), Task 3 (uses the transcript keys and the zoom's Shift+Enter)
**Chunk:** Transcript cursor: j/k entries, Enter acts, Shift+G latest; Cockpit zoom open moves to Shift+Enter
**Files:** `scripts/cdp/scenarios-transcript-cursor.mjs`, `scripts/cdp/scenarios.mjs`, `scripts/cdp/scenarios-agent-keys.mjs`, `scripts/cdp/scenarios-agent-arrival.mjs`

A `transcript-cursor` scenario on a fixture with messages (one holding a file link), tool calls, a subagent row,
enough rows to scroll and a second agent, with the keyboard on the transcript (the wrapper focused, as chunk 2's
arrival leaves it). Each step asserts on the DOM and takes a screenshot:

- "j/k and ↓/↑ walk entries": the cursor moves one stop per press over a message, a tool call and a subagent row,
  and the cursor stop is inside the scroll region's viewport after each press.
- "k off the newest stops auto-follow": after k, an appended entry leaves the cursor and scroll where they were,
  and the Jump-to-latest pill shows.
- "Shift+G resumes following": the cursor is on the newest stop, the pill is gone, and a further appended entry
  takes the cursor.
- "Enter on a tool call": its body opens, and a second Enter closes it.
- "Enter on a subagent row": the subagent interior opens; Esc returns with the cursor on the same row.
- "Enter on a file link": the message's File tab opens beside the transcript with its code peek.
- "cursor kept across agent switch": → to the second agent and ← back shows the cursor on the same stop, and
  ←/→/Ctrl+Tab moved the tree, not the cursor.
- "not drawn in the box": after `i` no stop carries a drawn cursor; Esc (idle) brings it back.
- "zoom": in the Cockpit zoom j/k walk its transcript, Enter expands the cursor's tool call without leaving the
  Cockpit, and Shift+Enter lands on the Agent surface with that session focused.

agent-keys and agent-arrival walk the tree with ←/→ (or Ctrl+Tab) wherever their starting agent shows Rendered,
and still pass; agent-arrival's footer-rendered step (shot 7) also asserts the Rendered footer names the
transcript walk and ←→ for agents, with no "↑↓ move" chip; a "no stops" step shows j on a Rendered agent with an
empty transcript still steps the tree; the Final line's four scenarios pass in the dev app.
