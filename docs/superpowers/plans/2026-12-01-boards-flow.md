# Boards and mockups: one flow

**Spec:** `C:\Users\kael02\AppData\Local\arc-wt\e7482db4\docs\superpowers\specs\2026-12-01-boards-flow-design.md`
**Verify:** `node scripts/verify.mjs ./pkg/boardstore`
**Check:** `node --stack-size=4000 node_modules/typescript/lib/tsc.js --noEmit`
**Final:** `node scripts/cdp/final-verify.mjs boards-workspace boards-ask workspace-pane workspace-pane-canvas workspace-brainstorm-canvas workspace-auto-open rendered-bs-mockup notification-toasts`
**Prototype:** C:\Users\kael02\IdeaProjects\waveterm\.superpowers\design\boards-flow\project\Link-tab.dc.html

The change is frontend only: `BoardInfo` already carries `drawings`, `drawnts`, `state` and `agenttabid`, and a
talk turn carries its `title`, so a Board tab row needs no new wire field. Verify names one small Go package
because `scripts/verify.mjs` needs a pattern; it runs the vitest files the changed paths reach.

Prototype boards and their steps: Link-tab (and the AgentScreen it imports) is Task 2's Board tab step;
Window-scoped (and WindowScreen) is Task 3's window step; Terminal-toast (and TerminalScreen) is Task 2's
Terminal toast step. The prototype's tab strip reads "Boards" with the unseen dot; its other variants (cards,
chip, grouped, all) were not chosen.

## Decisions beyond the spec

1. **The Board tab is one tab per agent that owns its rows.** The workspace tab becomes
   `{ kind: "board"; boards: BoardRef[] }` with key `board`, labelled "Boards". The rows live in the tab's own
   state, in memory, so "closing the tab closes them all until the next drawing" needs no second store.
   Why: a single source of truth for rows, and today's close/unseen transitions apply unchanged.
2. **When a board joins its agent's tab.** On the `board:update` `join` event (today's trigger, sent when an
   agent briefs a board) and on each briefing outcome the applier already toasts (`answered`, `asks`,
   `failed`), to the board's agent (`agenttabid`). The tab joins behind the active one with its unseen mark,
   or opens the pane when it has no tabs (today's `addTab`). The join happens whether the agent shows Rendered
   or Terminal: it is state only, and the pane draws in Rendered alone. A board keeps one home: joining one
   agent's tab takes its row out of every other agent's tab (today's decision 12), and a tab left with no rows
   closes. Why: the outcome join covers Retry and a tab closed between briefing and landing.
3. **Back is the last rung of the Boards surface's own Escape chain** (boardstore: open ask form, then the
   canvas's selection or tool, then Back), not a new keybinding. Why: Boards already routes Escape through
   that chain, and it keeps `bindings.ts` with Task 3.
4. **Back is started by the open, not by the trail.** The board `OpenTarget` gains an optional `from` (the
   agent's tab id). `returnsurface`'s trail restores only a surface, and a toast opened from the Cockpit must
   still return to the agent, so Back is its own state.
5. **The board pane width and the expanded board layout go.** `boardPaneWidth`, `workspaceBoardWidthAtom`, the
   Board tab's canvas, strip, ask bar, turn line and `BoardTalk`'s expanded placement are dead once no canvas
   sits beside the agent. The pane's generic Expand stays for the other tabs.
6. **The canvas window computes its tabs itself, once, when it opens,** from the agent's brainstorm file and
   canvas. Openers lose their `scope` argument; `part` scopes and the window's All tab go. With no question
   open, a mockup that no answer or part names takes its canvas.json title, else its file label. Why: one
   function decides the tabs, so they cannot differ by entry point. The Terminal view's center canvas keeps
   its tabs and All (spec non-goal).
7. **Mark on the Mockup card opens the window marking, and no longer opens the Canvas tab too.** Why: one way
   in.
8. **Copy.** The Canvas tab reads `Mockups · <topic>`; the window's last tab reads `Other mockups · N` (the
   prototype's count); counts read "N mockups"; empty states read "No mockups yet". The toast copy stays
   ("The drawer drew on X", "The drawer asks you on X", "The drawer couldn't draw on X"), which the prototype
   matches. Back reads "Back to <agent title>" as a text button at the start of the Boards header.

### Task 1: Every drawn board opens on Boards, with Back to its agent
**Depends on:** none
**Files:** `frontend/app/view/jarvis/address.ts`, `frontend/app/view/jarvis/openref.ts`, `frontend/app/view/jarvis/openref.test.ts`, `frontend/app/view/boards/boardplacement.ts`, `frontend/app/view/boards/boardplacement.test.ts`, `frontend/app/view/boards/boardstore.ts`, `frontend/app/view/boards/boardstore.test.ts`, `frontend/app/view/boards/boardcanvas.tsx`, `frontend/app/view/boards/boardssurface.tsx`, `frontend/app/view/boards/boardapplier.ts`, `frontend/app/view/boards/boardapplier.test.ts`, `scripts/cdp/scenarios-boards-workspace.mjs`

Every open of a drawn board (toast Open, palette, address, the Boards switcher, and later the Board tab row)
lands on the Boards surface with that board selected and its view following the newest drawing, whether or
not its agent is on screen or renders. `boardHome` and the workspace branch of `selectBoardTarget` go. The
drawer's toast Open carries `from` the board's agent (`agenttabid`), so Back has a UI path in this task;
when the toast fires is Task 2's.

**Interfaces:**
- `OpenTarget`'s board variant: `{ kind: "board"; channelId: string; boardId: string; from?: string }`, where
  `from` is the agent tab id Back returns to.
- `landOnBoardsFrom(model: AgentsViewModel, agentId: string): void` in `openref.ts`: lands on Boards and starts
  Back to that agent, for a caller that sets the Boards form itself (Task 2's New board from this).

**Acceptance:**
- Opening a board target lands on Boards with the board selected and its viewport following, even when its
  agent is focused in Rendered view; no workspace tab opens.
- With `from`, the Boards header shows "Back to <agent title>"; pressing it, or Escape with no ask form open
  and nothing selected on the canvas, focuses that agent on the Agent surface. Switching boards keeps Back;
  leaving Boards any other way or the agent closing ends it. Without `from`, Escape does what it does today.
- An open ask form and a canvas selection still take Escape before Back.
- The toast's Open for a board tied to an agent opens it with `from` that agent.
- Scenario `boards-workspace` step "open from an agent: Back" opens a tied board from the drawer's toast and
  shows the header button and Escape returning to the agent, and its "open from Boards" step shows the switcher landing on Boards.

### Task 2: The slim Board tab beside the agent, and when the drawer's toast fires
**Depends on:** Task 1 (uses `from` and `landOnBoardsFrom`)
**Files:** `frontend/app/view/agents/workspacemodel.ts`, `frontend/app/view/agents/workspacemodel.test.ts`, `frontend/app/view/agents/workspacestore.ts`, `frontend/app/view/agents/workspacestore.test.ts`, `frontend/app/view/agents/workspaceboardtab.tsx`, `frontend/app/view/agents/workspacepane.tsx`, `frontend/app/view/boards/boardapplier.ts`, `frontend/app/view/boards/boardapplier.test.ts`, `frontend/app/view/boards/boardplacement.ts`, `frontend/app/view/boards/boardplacement.test.ts`, `frontend/app/view/boards/boardtalk.tsx`, `frontend/app/view/boards/boardtalkmodel.ts`, `frontend/app/view/boards/boardtalkmodel.test.ts`, `frontend/app/view/boards/boardview.tsx`, `frontend/app/view/boards/boardssurface.tsx`, `scripts/cdp/scenarios-boards-workspace.mjs`, `scripts/cdp/scenarios-workspace-pane.mjs`

The workspace's Board tab ("Boards") becomes a list with one row per board that drew for this agent since Arc
started (decisions 1, 2): the board's name, its drawing count and when it was last drawn, the newest
drawing's title, and Open on Boards. A row whose drawer waits on you shows New board from this and Keep it
here; a failed turn shows Retry. No canvas is drawn beside the agent, and the expanded board layout and board
pane width go (decision 5). The drawer's toast fires whenever its board is not on screen: not the board
shown on Boards, and not a row in the visible Board tab beside its agent.

**Interfaces:** `BoardRef = { channelId: string; boardId: string }`; the tab
`{ kind: "board"; boards: BoardRef[] }`, key `board`.

**Acceptance:**
- A join or a briefing outcome adds the board's row to its agent's Board tab, which joins behind the active
  tab with its unseen mark (or opens the pane when it has none) and never becomes active by itself; a second
  drawing updates the row in place; the row leaves any other agent's tab, and a tab left empty closes.
- Opening a row clears the tab's unseen mark.
- Closing the tab drops every row; the next drawing brings the tab back with only that board.
- Open on Boards lands on Boards on that board with Back to this agent; New board from this opens the Boards
  form on that turn with Back; Keep it here and Retry act in place.
- The toast is silent while the board is shown on Boards or is a row in the open pane's active Board tab of
  its focused, Rendered agent; it fires otherwise, Terminal view included, and its Open carries `from` the
  board's agent.
- Scenario `boards-workspace` steps: "Board tab rows" (the Link-tab board: two rows, one needing you with its
  two choices), "drawing lands behind the active tab", "close drops every row", "Terminal toast" (the
  Terminal-toast board: an agent shown as Terminal gets the toast and its Open lands on Boards with Back), and
  "toast silent while shown on Boards". `workspace-pane`'s board-width steps are removed.

### Task 3: The canvas window: one way in, the same tabs
**Depends on:** none
**Files:** `frontend/app/view/agents/brainstormwindowmodel.ts`, `frontend/app/view/agents/brainstormwindowmodel.test.ts`, `frontend/app/view/agents/canvaswindowmodel.ts`, `frontend/app/view/agents/canvaswindowmodel.test.ts`, `frontend/app/view/agents/canvasstore.ts`, `frontend/app/view/agents/canvasstore.test.ts`, `frontend/app/view/agents/canvaswindow.tsx`, `frontend/app/view/agents/canvaspane.tsx`, `frontend/app/view/agents/brainstormstore.ts`, `frontend/app/view/agents/brainstormstore.test.ts`, `frontend/app/view/agents/brainstormui.tsx`, `frontend/app/view/agents/brainstormpane.tsx`, `frontend/app/view/agents/brainstormmodel.ts`, `frontend/app/view/agents/renderedbsboards.tsx`, `frontend/app/view/agents/renderedbsboardsmodel.ts`, `frontend/app/view/agents/renderedbsboardsmodel.test.ts`, `frontend/app/view/agents/workspacecanvastab.tsx`, `frontend/app/view/agents/workspacecanvastabmodel.ts`, `frontend/app/view/agents/workspacecanvastabmodel.test.ts`, `frontend/app/store/keybindings/bindings.ts`, `frontend/app/store/keybindings/bindings.test.ts`, `scripts/cdp/scenarios-workspace-brainstorm-canvas.mjs`, `scripts/cdp/scenarios-rendered-bs-mockup.mjs`, `scripts/cdp/scenarios-brainstorm.mjs`, `scripts/cdp/scenarios-motion-lens.mjs`, `scripts/cdp/scenarios-brainstorm-working.mjs`

Every chip, Canvas tab row and transcript Mockup card opens the canvas window on that mockup, and the window's
tabs are decided once, at open, by one function (decision 6): with a question open, its answers by number and
label, Every answer when it has one, and one Other mockups tab holding the rest; with none, every mockup on
the canvas named by the part or answer it belongs to, opening on the one clicked. The tabs do not change while
the window is open. The band, Pick, digits and `[`/`]` work as in today's answer mode. The Mockup card's Open
canvas (and an earlier reveal's) opens the window and loses its arrow icon; Mark opens the window marking
(decision 7). Mockup wording in this task's files follows decision 8. The Canvas tab changes here only as far
as its openers and the removed scope need; Task 4 rebuilds it. `workspace-pane-canvas`'s window steps
(`scripts/cdp/scenarios-workspace-pane.mjs`) stay stale until Task 4, which owns that file; this task updates
the other scenarios that assert the old window (`brainstorm`'s Other boards tab, `motion-lens` step 8a,
`brainstorm-working` step 4's unscoped All window).

**Interfaces:** `openCanvasWindow(agentId: string, at?: { board?: string; mark?: boolean }): void` (no
`scope`); `openBrainstormAt` and `openBrainstormBoard` keep their names and lose any scope argument.

**Acceptance:**
- The same canvas and brainstorm state opened from a question chip, a part chip, a Canvas tab row, the Mockup
  card and the `o` key gives the same tab list; only the shown tab differs.
- With question 2 open on answers that name boards, the tabs read like the prototype's
  ("1 · Left rail", …, "Every answer", "Other mockups · 4"); with no question open, every mockup is a tab
  named by its answer (`1 · Dense`), its part title, else its title or file label, with no All tab.
- A brainstorm moving on while the window is open leaves its tabs as they were.
- Scenario `workspace-brainstorm-canvas` step "window tabs are the open question's" (the Window-scoped board)
  opens the window from a part chip and from an answer chip and shows the same tabs and band;
  `rendered-bs-mockup` step "Open canvas opens the window" shows the card's link opening the window with no
  arrow and no Canvas tab opened.

### Task 4: The Canvas tab is a text list called Mockups
**Depends on:** Task 2, Task 3
**Files:** `frontend/app/view/agents/workspacecanvastab.tsx`, `frontend/app/view/agents/workspacecanvastabmodel.ts`, `frontend/app/view/agents/workspacecanvastabmodel.test.ts`, `frontend/app/view/agents/workspacemodel.ts`, `frontend/app/view/agents/workspacemodel.test.ts`, `frontend/app/view/agents/canvaspane.tsx`, `docs/keyboard-shortcuts.md`, `scripts/cdp/scenarios-workspace-pane.mjs`, `scripts/cdp/scenarios-workspace-brainstorm-canvas.mjs`, `scripts/cdp/scenarios-workspace-auto-open.mjs`

The Canvas tab, titled `Mockups · <topic>`, lists the canvas's mockups by name, title, size and when each was
updated, as text rows without previews; a row opens the canvas window on it. Mark and Build this… stay in its
header; `[`/`]` still walk the selection and keep it in view. Row tags, the preview fit and any canvas-pane
export only the previews used go. This task also brings `workspace-pane-canvas`'s window steps in line with
Task 3's window, and updates `docs/keyboard-shortcuts.md` for this run's key changes: the canvas window's
`[`/`]`, digits and `o` (Task 3), the Canvas tab line, and Escape on Boards returning to the agent (Task 1).

**Acceptance:**
- Each row shows the mockup's name, title, `w×h` and its updated time, with no iframe in the tab.
- The tab's label reads `Mockups · <topic>`; its empty state reads "No mockups yet".
- Scenario `workspace-pane-canvas` step "the Mockups tab lists one text row per mockup" shows the rows and a
  row click opening the window; its window steps assert Task 3's tabs.

### Task 5: Two defects: overlapping drawer toasts, and a drawings chip on a board with none
**Depends on:** Task 1 (shares `boardcanvas.tsx`)
**Files:** `frontend/app/cockpit/notificationtoasts.tsx`, `frontend/app/cockpit/notificationstore.ts`, `frontend/app/cockpit/notificationstore.test.ts`, `frontend/app/view/boards/boardmodel.ts`, `frontend/app/view/boards/boardmodel.test.ts`, `frontend/app/view/boards/boarddrawings.ts`, `frontend/app/view/boards/boarddrawings.test.ts`, `frontend/app/view/boards/boardstrip.tsx`, `frontend/app/view/boards/boardcanvas.tsx`, `scripts/cdp/scenarios-cockpit.mjs`, `scripts/cdp/scenarios-boards-ask.mjs`

Two drawer toasts arriving together no longer draw their text over each other while one replaces the other.
A board with no drawings shows no drawings chip (today it shows "1 Earlier drawings"). Fix each at its root
cause, found first.

**Acceptance:**
- Two toasts pushed in the same frame, one replacing the other, never overlap on screen at any frame of the
  swap.
- A board with no drawings shows no drawings row; a board drawn before drawings were frames still opens as
  one Earlier drawings drawing.
- Scenario `notification-toasts` step "two drawer toasts together do not overlap" and `boards-ask` step "a
  board with no drawings shows no drawings chip".
