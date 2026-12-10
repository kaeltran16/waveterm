# Keyboard Shortcuts

The cockpit is designed to be operated entirely from the keyboard. This is the human-readable mirror
of the keybinding registry (`frontend/app/store/keybindings/`) — **the registry is the source of
truth**; when they disagree, the registry is right and this file is stale.

Verified against `bindings.ts` on 2026-09-22.

Design spec: [`docs/superpowers/specs/2026-07-03-keyboard-operability-design.md`](superpowers/specs/2026-07-03-keyboard-operability-design.md).

## Concepts

- **Postures.** There is no global "mode" to track. Focus determines behavior:
  - **Navigate** — focus is on a surface region (not a text field). Single keys move a cursor and act on it.
  - **Type** — focus is in a text field, composer, or the terminal. Keys type normally. Press `Esc` to return to Navigate.
- **Leader (`g`, "go").** Press `g` (while not typing), then a letter, to teleport. A hint bar
  appears at the bottom of the screen showing the available next keys.
- **Which-key bar.** The transient bottom bar shown after pressing a leader — it only lists keys
  that will work in your current context.
- **Cheat sheet.** Press `?` (while not typing) to open a searchable modal of every shortcut.
  When you are typing (e.g. in the terminal), open it via Search (`Ctrl`+`P`) → Commands → "Keyboard shortcuts".

## Global (work anywhere, including inside the terminal)

| Keys | Action |
|---|---|
| `Ctrl`+`1`…`8` | Jump to surface by position — in order: Cockpit, Hub, Agent, Code, Diff, Sessions, Boards, Usage |
| `Ctrl`+`P` | Search — opens on the Files scope on Code (see below) |
| `Ctrl`+`N` | New agent |
| `Ctrl`+`Tab` / `Ctrl`+`Shift`+`Tab` | Next / previous agent in the tree's order (terminals included) |
| `Ctrl`+`C` `Ctrl`+`C` (double, within 500ms) | Close the focused agent (on a plain terminal both presses go to the shell) |

Setup and Settings have no `Ctrl`+number slot — the nine positions are bound to `SURFACE_ORDER`
(`frontend/app/view/agents/agents.tsx`), which excludes them. Reach Setup with `g` `.` and Settings with `g` `,`.

## Go-to surface — leader `g` (Navigate posture)

| Keys | Surface |
|---|---|
| `g` `h` | Cockpit (home) |
| `g` `a` | Agent |
| `g` `c` | Hub — initiatives, runs, records |
| `g` `s` | Sessions |
| `g` `f` | Files |
| `g` `u` | Usage |
| `g` `b` | Code — browse source |
| `g` `.` | Setup (instructions, skills, memory) |
| `g` `,` | Settings |
| `g` `w` | Boards |
| `g` `p` | Search |
| `g` `m` | Resource Manager (the popover over the footer's `Arc … CPU` readout) |

## Search (`Ctrl`+`P`)

One overlay with scopes: All, Needs you, Go to, Agents, Runs, Sessions, Records, Notes, Projects, Files, Commands.

| Keys | Action |
|---|---|
| `Tab` / `Shift`+`Tab` | Next / previous scope |
| `n:` `g:` `a:` `r:` `s:` `re:` `no:` `p:` `f:` `c:` typed first in All | Narrow to Needs you, Go to, Agents, Runs, Sessions, Records, Notes, Projects, Files, Commands. A `\` or `/` right after the colon keeps it as text, so a pasted `c:\path` stays a query |
| `@` `/` `#` `>` typed first in All | Jump to Agents, Sessions, Projects, Commands (the older sigils) |
| `→` with the caret at the end of the query | Open the selected row's actions (a run, agent, session, record, initiative or project). Mid-query, `→` moves the caret |
| `←` or `Backspace` on an empty action filter | Leave an action's input, then the action list, back to the results with the query and selection as they were |
| `1`…`9` in Needs you | Answer the selected ask with that option, in place |
| `Enter` in Notes | Copy the selected note as markdown and close |
| `Del` twice in Notes, caret at the end of the query | Delete the selected note. Any other key after the first `Del` cancels |
| `Ctrl`+`Enter` on a note in Notes | Edit it: the palette becomes the editor |
| `Enter` on "New note", the last row in Notes | Write a note; the query becomes its title |
| In the note editor: `Ctrl`+`Enter` / `Tab` / `Esc` | Save / move between title and body (`Enter` in the title moves to the body) / back to the Notes list, pressed twice when there are unsaved changes. `Ctrl`+`P` and a click outside go back the same way |
| `Ctrl`+`Enter` | The selected row's alternate action, named in the footer. On the goal block, open an orchestrator run instead of a Quick one |
| `Backspace` on an empty query | Leave a picker, then drop back to All |
| `path:123` in Files | Open the file at that line; a bare `:123` on Code moves the open file |
| `@` typed first in Files on Code | List the open file's symbols instead of files; `Enter` moves the file to the one selected |

In All, text that names nothing is a goal: Quick and Orchestrate open the New run window with it
filled in and the active (else last used) project preselected, so the project is confirmed there
before anything starts; the Ask rows send it as a one-shot ask in that project. When the
text names something, Enter opens that, and one "Start as a goal" row below expands into the same
choices. A verb names something too: "cancel" lists "Cancel run · <run>" for each run that can be
cancelled now, in All and in Commands, so it never starts a run named "cancel".

## Navigation within a surface (Navigate posture)

| Keys | Action |
|---|---|
| `[` / `]` | Previous / next tab in the workspace pane, where one is drawn (see Workspace pane below). They never switch surfaces: `Ctrl`+`1`…`8` and `g` plus a letter do |
| `j` / `k` (or `↓` / `↑`) | Move the cursor within the active region |
| `Enter` | Open / activate the item under the cursor |
| `Space` | Peek the item under the cursor in the avatar popup, without leaving the surface (see Peek below) |
| `Esc` | On a deep surface (Hub, Sessions, Files, Usage, Code), go back to the surface you jumped from (opening a run, file, diff or agent from elsewhere), else return to the Cockpit. On Usage's By work, first go Back from an item to its scope, then from a project or initiative to All usage. In a composer or text field, leave Type posture first. |

## Workspace pane (the Agent surface in Rendered, the Cockpit's zoomed session, Hub)

The same keys on each surface that draws the pane, while it has tabs. With the pane open beside the transcript (or
Hub's index), the keyboard is on one side: opening a tab (a link, `b`, `c`) puts it on the pane, Hub's
`Enter` on a row leaves it on the index, and closing the last tab or collapsing the pane returns it left.

| Keys | Action |
|---|---|
| `[` / `]` | Previous / next tab (wraps; opens a collapsed pane; on Hub in a narrow window, expands it over the index) |
| `x` | Close the shown tab. History, and a conductor's own Initiative and Conductor tabs, never close |
| `d` | Collapse the pane to its strip, or restore it; on Hub in a narrow window, expand it over the index or return it to the strip |
| `l` | Keyboard to the pane (the pane open beside the left side) |
| `h` | Keyboard back to the left side: the transcript, or Hub's index; an expanded pane returns to its place |
| `Esc` | With the keyboard on the pane: the shown tab's own back step first (the Run graph's Focus to Lanes, the Brainstorm tab's history or design to the question), else back to the left side as `h` does |

A tab's own keys (the Changes tab's `Shift`+`N` / `P` / `W`, the Run graph's `Esc`, the Brainstorm tab's and the
kickoff's digits, `o`, the review's keys, the Mockups list's `j` / `k` and `m`) travel with the tab to every surface
that shows it, and work only with the keyboard on the pane; there `j` / `k` and `↓` / `↑` walk the shown tab's list,
or do nothing. The left side's own keys (the Agent tree's `j` / `k` and `↓` / `↑`, the docked permission prompt's and
question's digits and `Enter`, Hub's index cursor) work only with the keyboard on the left side. The rest (`←` / `→`,
`Ctrl`+`Tab`, `i`, `f`, `v`, `r`, `b`, `c`, the `g` leader, Hub's `r`, `Shift`+`N`, `/`) work on either side.

## Resource Manager (the popover opened from the footer's readout or `g` `m`)

| Keys | Action |
|---|---|
| `↑` / `↓` | Move the cursor through the groups and their processes |
| `Enter` | Confirm an open kill, else expand or collapse the cursor's group |
| `x` | Kill the process under the cursor and its children (asks first; never the agent itself) |
| `Shift`+`X` | Kill every process the cursor's group started, keeping the agent and its console (asks first) |
| `Esc` | Cancel an open kill, else close the popover |

While the popover is open its keys take precedence: the surface underneath does not move. A click outside it
closes it.

## Peek (the avatar popup's item view)

A peek shows a run, agent, record, initiative or memory note in the avatar popup. It writes no
selection on the surface underneath. `Space` on a row cursor peeks it;
holding `Ctrl` underlines every link that can be peeked, and `Ctrl`+click on one peeks it instead of opening it.
`Space` never peeks while focus is in a text field.

| Keys | Action |
|---|---|
| `Enter` | Open the item on its own surface (absent for a memory note, which opens nowhere else) |
| `Backspace` | Back to the avatar popup's hub |
| `Esc` | Close the popup, or return to the hub if the item was opened from it |

A link inside an item view does a full open, even with `Ctrl` held.

## Per-surface actions (Navigate posture)

### Cockpit

| Keys | Action |
|---|---|
| `←` / `→` | The session to the left / right on the board (the one sharing most of that edge); along the Idle line, the previous / next name |
| `↑` / `↓` | The session above / below on the board; down from the board's bottom edge to the Idle line's names (`↑` retraces) |
| `Alt`+`→` / `↓` | Widen / heighten the selected session's tile by one cell; the others refit around it. The tile shakes when it cannot |
| `Alt`+`←` / `↑` | Narrow / shorten it by one cell, down to one |
| `Space` | Zoom the selected session; on an Idle name, zoom it and bring it back to the board |
| `d` | Dismiss the selected session to the Idle line |
| `Enter` | Open the selected session on the Agent surface |

With a session zoomed:

| Keys | Action |
|---|---|
| `Esc` | Back to all sessions, on the same session. In the message box, `Esc` interrupts a working agent, and with the agent idle returns the keyboard to the Cockpit, as on the Agent surface |
| `i` | Enter the session's message box |
| `Shift`+`Esc` | Leave the message box without interrupting, whether or not the agent is working |
| `Space` | Back to all sessions, as `Esc` does (not from the composer or another text field) |
| `[` / `]`, `x`, `d`, `h` / `l` | The session's workspace pane (see Workspace pane above) |
| `j` / `k` (or `↓` / `↑`), `Enter`, `Shift`+`G` | With the keyboard on the transcript side: the session's transcript, as on the Agent surface in Rendered: walk its entries, act on the cursor entry, jump to the newest and follow |
| `Shift`+`Enter` | Open the session on the Agent surface (not from the composer or a focused button) |

### Agent

| Keys | Action |
|---|---|
| `→` / `←` | Next / previous row in the tree: agents, workers and terminals |
| `j` / `k` (or `↓` / `↑`) | With the keyboard on the transcript side. In Rendered, with the transcript showing entries: move the cursor to the next / previous entry (a message, a tool call, a subagent row) and scroll it into view; moving off the newest entry stops following. Elsewhere (Terminal, a subagent, an empty transcript): next / previous row in the tree, as `→` / `←`. With the keyboard on the workspace pane they are the shown tab's list's (see Workspace pane above) |
| `Shift`+`G` | In Rendered, with the keyboard on the transcript side: jump to the newest entry and follow again |
| `d` | Toggle the agent rail (Terminal). Where the workspace pane is drawn (Rendered, with tabs open, and on a finished worker, an ended verifier or the Final stage row in either view), `d` and the other pane keys are the pane's (see Workspace pane above) |
| `Shift`+`N` / `Shift`+`P` | With the keyboard on the workspace pane and its Changes tab shown (in Rendered, or the Cockpit's zoomed session): next / previous change, walking every hunk of every changed file (wraps at both ends). A step opens a collapsed file, and the next step into another file closes it again, unless you opened it yourself |
| `Shift`+`W` | The same scope: hide whitespace in the Changes tab (the Diff surface's setting) |
| `f` | Toggle terminal fullscreen (in Rendered it hides the tree and keeps the workspace pane) |
| `v` | Toggle the focused Claude Code or pi agent between Terminal and Rendered, also while a brainstorm, canvas or Judge view fills the Terminal center |
| `Ctrl`+`Shift`+`B` | The same toggle, also while typing in the terminal or the composer. It only flips the view: a brainstorm, canvas or Judge view shown in Terminal, and the workspace pane's tabs in Rendered, stay as they were in each view |
| `Shift`+`J` | With a judge on the focused agent's session: show it, or close it while it shows. In Terminal the Judge view takes the center, over a shown brainstorm or canvas; in Rendered it is the workspace pane's Judge tab, and opening it moves the keyboard to the pane. Not from the composer or another text field |
| `1`…`9` | In Rendered, with the keyboard on the transcript side, a permission prompt docked and focus outside the composer: answer it with that choice; with a question docked instead, pick that option. With the keyboard on the pane, the shown Brainstorm tab's answers take their digits while it asks a question, and so do the shown Initiative tab's while it holds the agent's kickoff and asks one (the digit focuses that answer, `Enter` sends it) |
| `Enter` | In Rendered, with the keyboard on the transcript side and focus outside the composer: do what a click on the cursor entry does (expand or collapse a tool call, open a subagent, open a message's file link); on a message with no link, nothing. With the cursor on a docked question, or none drawn: send the answer once every question is answered, else move to the next unanswered question |
| `r` | Review: open the focused agent's Plan review or Plan approval dialog |
| `Esc` | Close an open shell task output peek, or an open subagent (back to the parent's Rendered view where it was scrolled, or its terminal when the subagent was opened from the Terminal view), else back to where you jumped from, else to Cockpit; exits fullscreen first |
| `i` | Enter the focused view's input: the message box in Rendered, the terminal in Terminal. Does nothing in a subagent, under a canvas or brainstorm in Terminal, or with no live terminal |
| `Esc` | In the message box: interrupt a working agent, focus staying in the box; with the agent idle, return the keyboard to the transcript. An open slash or @ panel and bash mode take `Esc` first |
| `Shift`+`Esc` | Leave the message box or the terminal without interrupting, whether or not the agent is working |
| `Enter` | With focus inside an open code peek card: open the peeked file in Code, at the clicked line |
| `Esc` | With focus inside an open code peek card: close it. With focus in the terminal, `Esc` still reaches the agent and leaves the card open |
| `Esc` | With the keyboard on the workspace pane and its Run tab on Graph in Focus (here, in the Cockpit's zoom or on Hub): back to Lanes, and no further; with the keyboard on the pane the next `Esc` returns it to the transcript, and the one after goes back as above. A focused field keeps its own `Esc` |

### Agent: canvas mode

`c` works when the focused agent has a canvas. In Terminal the canvas takes over the center (canvas mode), and there `[` / `]`, `d`, `f`, `F11` and `Esc` do not do their usual jobs; the agent keys (`j` / `k`, the arrows, `Ctrl`+`Tab`) still move between agents, since the tree stays beside the canvas. In Rendered the canvas is the workspace pane's Canvas tab (titled "Mockups") beside the transcript, a text list with one row per mockup (name, title, size, when it was updated) and no previews: `c` opens and closes the tab, and while it is the shown tab and the keyboard is on the pane `j` / `k` (or `↓` / `↑`) move the selection among the mockups (no All) and `m` opens the canvas window on the selected mockup with marking on. A row opens the canvas window on its mockup.

| Keys | Action |
|---|---|
| `c` | Show or close the agent's canvas (in Rendered, its tab) |
| `[` / `]` | Previous / next board |
| `m` | Mark part of the board; in mark mode, stop marking |
| `Enter` / `Esc` | In the note under a drawn box: send the mark to the agent / drop it |

The canvas window opens over the Rendered view on one mockup, however it is opened (a brainstorm's chips, a Mockups tab row, the transcript's Mockup card, or `o`), and its tabs are decided once, when it opens: with a brainstorm question open, its answers and Every answer, with the other mockups under one Other mockups tab; with none, every mockup, named by its answer, its part or its title. There is no All tab. While it is open the agent and surface keys stand down under it, and these are its keys:

| Keys | Action |
|---|---|
| `[` / `]` | Previous / next tab, Other mockups included |
| `1`…`9` | With a question open: show that answer's mockup; with none: show the Nth tab |
| `m` | Mark part of the board; in mark mode, stop marking |
| `Esc` | Drop the drawn mark; with none drawn, close the window. In the mark's note, `Esc` drops the mark only |

### Agent: brainstorm mode

`b` works when the focused agent has a brainstorm. In Terminal such an agent never shows canvas mode, so `c` does nothing for it. In Rendered the brainstorm is the workspace pane's Brainstorm tab beside the transcript: `b` opens and closes the tab, the keys below work while it is the shown tab and the keyboard is on the pane (in the Cockpit's zoom too), and the transcript's keys stay on the transcript side. An agent with a brainstorm and a canvas has both tabs there: `b` and `c` switch between them and close their own tab while it shows. In brainstorm mode (Terminal), `d`, `f` and `F11` do not do their usual jobs, and `Esc` steps back inside the brainstorm instead of leaving the surface; the agent keys (`j` / `k`, the arrows, `Ctrl`+`Tab`) still move between agents, since the tree stays beside the brainstorm, except that `j` / `k` move between decisions while the builder check's review fills the main area, and `↓` / `↑` stand down there (`←` / `→` and `Ctrl`+`Tab` still move between agents).

| Keys | Action |
|---|---|
| `b` | Show or close the agent's brainstorm (in Rendered, its tab) |
| `1`…`9` | While the brainstorm asks a question with answers to pick from: focus the answer with that number; `Enter` sends it |
| `o` | Open the canvas window on the question's mockups (during the judge's wait, the approaches'), on the focused answer's mockup or else the first; in the builder check's review, on the cursor part's mockup |
| `Esc` | Back one level, as the pane's back control does: from the "Decided so far" history opened over the question back to it; from the design opened over the question (or over the agent writing) back to it. A focused field keeps its own `Esc` |
| `j` / `k` | In the builder check's review: next / previous decision |
| `Enter` | In the review: open or close the cursor decision (a focused button keeps its own `Enter`) |
| `y` | In the review: keep the cursor decision's change; on a guess, confirm it |
| `u` | In the review: put mine back |

### Hub

The row cursor and its keys stay on the index; opening a row opens its tab in Hub's workspace pane, whose rest tab is History. The cursor's `j` / `k`, `↓` / `↑`, `Enter` and `Space` work with the keyboard on the index; with it on the pane they do nothing there.

| Keys | Action |
|---|---|
| `/` | Filter the Brief's rows (`Esc` clears) |
| `Enter` | Open the row under the cursor: its tab in the pane |
| `w` | Work on the initiative under the cursor in a new agent, or go to the agent already open on it |
| `Alt`+`↑` / `Alt`+`↓` | Move the chunk open on Plan up / down within its stage |
| `Shift`+`C` | Check Jira for your open tickets without an initiative |
| `r` | New run |
| `Shift`+`N` | New initiative |
| `Shift`+`G` | Graph peek (`Esc` closes) |
| `Esc` | In a record's Add decision form: cancel the form, leaving the record open |
| `[` / `]`, `x`, `d`, `h` / `l` | Hub's workspace pane (see Workspace pane above); not under the graph peek, a plan menu or an open dropdown |

### Diff

| Keys | Action |
|---|---|
| `j` / `k` (or `↓` / `↑`) | Next / previous commit |
| `Enter` | Open the open file in Code |
| `n` / `p` | Next / previous file in the list |
| `/` | Filter history (`Esc` clears) |
| `Shift`+`G` | Toggle the history graph |
| `g` `g` | Top of history |
| `Shift`+`H` | Collapse / expand history |
| `Shift`+`N` / `Shift`+`P` | Next / previous change in the open diff |
| `Shift`+`D` | Split / unified (when the pane is wide enough to split) |
| `Shift`+`W` | Ignore whitespace |
| `v` | Mark the open file reviewed (or unmark it) and open the next unreviewed file |
| `m` | Comment on the selected lines of the open diff, or the cursor's line (also from the editor) |
| `Ctrl`+`Enter` / `Esc` | Add / cancel the comment being written |
| `Shift`+`Enter` | Send the pending comments to the agent |
| `r` | Refresh changes and history (in compare: the comparison) |
| `c` | In history: compare refs. In compare: change the compared refs |
| `Shift`+`S` | Swap compare refs (in compare) |
| `Tab` | Switch compare side (in compare) |
| `Esc` | Clear filters, else leave compare, else back to the Cockpit |

### Code

The ones marked "from the editor" also work while the caret is in the editor; the rest need focus
outside it. The tree keys work while the file tree holds focus.

| Keys | Action |
|---|---|
| `Alt`+`←` / `Alt`+`→` | Back / forward through opened files and jumps (from the editor) |
| `r` | Refresh the file index |
| `d` | Cycle the diff: HEAD, branch base, off; needs a git repo, so it does nothing in a plain folder |
| `b` | Turn the blame column on in Source, switching to Source from Preview or Diff; again turns it off. A click on an entry opens the run that landed it, or copies the sha |
| `Alt`+`M` | Comment on the selection, or the caret's line: `Enter` saves the note, `Esc` cancels. From Preview or Diff it switches to Source first; the editor's context menu has "Add review comment" (from the editor) |
| `Alt`+`Shift`+`M` | Send the review: every comment in the project, to an agent or the clipboard (from the editor) |
| `Ctrl`+`S` | Save the open file (from the editor) |
| `Ctrl`+`Shift`+`F` | Search file contents (from the editor) |
| `Ctrl`+`Shift`+`O` | Go to a symbol in the open file: opens Search seeded with `@` (from the editor) |
| `F12` | Go to the definition of the word at the caret: one match jumps there, several list in Search (from the editor) |
| `Shift`+`F12` | Find references to the word at the caret, in Search (from the editor) |
| `Alt`+`T` / `Alt`+`E` | Focus the file tree / the editor (from the editor) |
| `j` / `k` (or `↓` / `↑`) in the tree | Next / previous file or folder |
| `←` / `→` in the tree | Collapse / expand the folder |
| `Enter` in the tree | Open the file, or toggle the folder |
| `n` / `Shift`+`N` in the tree | New file / new folder in the cursor's directory |
| `F2` / `Del` in the tree | Rename / delete the cursor row |
| `↑` / `↓` in the Changed list | Walk the rows; `Enter` opens |

### Sessions

A session opened from a search hit shows a find bar over its transcript, with the caret in it.

| Keys | Action |
|---|---|
| `/` | Focus the list's search field |
| `j` / `k` (or `↓` / `↑`) | Next / previous row of the list, "All activity" first |
| `Enter` | The selected session's primary action: Jump to its live agent, else Resume it |
| `Enter` / `Shift`+`Enter` in the find bar | Next / previous match, wrapping |
| `Esc` in the find bar | Close the find bar |
| `Esc` in the list's search field | Clear the query |

### Usage

| Keys | Action |
|---|---|
| `j` / `k` (or `↓` / `↑`) | By provider: next / previous provider card. By work: next / previous scope card (All usage, the projects, the initiatives), then on into the rows the list shows. Moving onto a card selects it; moving onto a row only marks it |
| `Enter` | By work: on a row, open it; on a card, move the cursor to its first row |
| `Esc` | By work: from an item, Back to its scope; from a project or initiative, to All usage; on All usage, leave the surface |

### Boards

The canvas keeps Excalidraw's own tool keys while it has focus.

| Keys | Action |
|---|---|
| `Enter` | In the ask box: ask the drawer (`Shift`+`Enter` is a new line) |
| `Ctrl`+`Enter` | In an ask form (Ask something new, New board from this): ask |
| `Esc` | In an ask form: cancel it. Otherwise clear the board's selection or drop its tool, else, on a board opened from an agent (Open on a Board tab row or a drawer toast), Back to that agent; on any other, back to the Cockpit |

### Setup: Instructions tab

| Keys | Action |
|---|---|
| `Ctrl`+`S` | Save the shared doc to every harness (from the editor) |

### Setup: Memory tab

| Keys | Action |
|---|---|
| `j` / `k` (or `↓` / `↑`) | Select the next / previous row in the list: the waiting rows, then the "Arc did this week" lines; the detail shows the selected one |
| `a` | Press the selected row's main button (Apply and switch over, Clear N, Move to …, Try again or Check now), when it is enabled |
| `x` | Press the selected row's keep button (Keep sharing, Keep them or Keep), when it is enabled |
| `u` | Undo the selected "Arc did this week" line; a split a cleanup has emptied says to undo that cleanup first |

### Route DAG (the orchestrator run's graph)

| Keys | Action |
|---|---|
| `j` / `k` | Next / previous task, in plan order |
| `←` / `→` | Follow an edge to the nearest dependency / dependent |
| `↑` / `↓` | Previous / next task in the same column |
| `Enter` (or double-click a task) | Open the task's worker in the Agent surface, or its child run once the session is gone |
| `f` | Fit the whole graph |
| `+` / `-` | Zoom in / out |
| `Esc` | Clear the selection; with nothing selected, close the graph |

Clicking a task opens its peek beside it: the title, its worker session, route, review, model, tokens,
description, Verify output and the actions it needs; a second click, a background click or `Esc` closes it.
Hovering only highlights the task. Drag a task to move it (its place is
kept for that run until Reset layout); drag empty canvas to pan. A dashed band marks a lane: tasks that merge as one.

### Final check viewer (a run's Final check screenshots)

| Keys | Action |
|---|---|
| `↑` / `↓` | Previous / next scenario |
| `←` / `→` | Previous / next screenshot of the scenario |
| `z` | Fit / actual size |
| `s` | Show or hide the steps |
| `Esc` | Close the viewer; what opened it stays open |

While the viewer is open these are the only cockpit keys: the surface underneath does not move.

### Image zoom (a markdown Preview image on Code, opened by clicking it)

| Keys | Action |
|---|---|
| Wheel | Zoom in or out around the pointer |
| `+` / `-` | Zoom in / out around the centre |
| Drag | Pan the zoomed image |
| `0` | Fit the image to the view again |
| `Esc` | Close the zoom view; Code stays open and focus returns to the Preview |

These are the zoom view's own keys, not cockpit bindings, so the cheat sheet does not list them; the surface
underneath takes no keys while it is open.

### Project Overview (opened from the project switcher's "Overview of <project>" entry)

| Keys | Action |
|---|---|
| `/` | Focus History's search field (anywhere in the modal but a field) |
| `←` `→` `↑` `↓` on the Activity calendar | Move between days, never past today; the focused day shows its tooltip |

Like the zoom view's keys, these belong to the modal, so the cheat sheet does not list them.

## Help

| Keys | Action |
|---|---|
| `?` (`Shift`+`/`) | Open the shortcut cheat sheet (Navigate posture) |
| Search → Commands → "Keyboard shortcuts" | Open the cheat sheet while typing |

---

*Not yet configurable.* Bindings are fixed in v1. User-remappable shortcuts
(`keybindings.json`) are a deferred enhancement — see the design spec.
