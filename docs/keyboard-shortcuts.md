# Keyboard Shortcuts

The cockpit is designed to be operated entirely from the keyboard. This is the human-readable mirror
of the keybinding registry (`frontend/app/store/keybindings/bindings.ts`): **the registry is the source of
truth**; when they disagree, the registry is right and this file is stale. Every key above
[Keys outside the registry](#keys-outside-the-registry) is a registry binding; that last section lists the keys a
component handles itself, which the cheat sheet does not show.

Verified against `bindings.ts` on 2026-12-16.

Design spec: [`docs/superpowers/specs/2026-12-10-hotkey-rethink-design.md`](superpowers/specs/2026-12-10-hotkey-rethink-design.md).

## Concepts

- **Layers.** Every binding sits in one layer: overlay, pane, view, surface or global, top first. For a key the
  dispatcher tries the active bindings from the top layer down; one that has nothing to act on passes the key to
  the next, and the page gets it after the last. So a key on an open overlay beats the shown pane tab's, which beats
  the view's (the transcript), which beats the surface's (the agent tree), which beats the global one. The cheat
  sheet's sections are these layers.
- **Arrival.** However you reach an agent (a surface switch, `Ctrl`+`Tab`, a link, the router), the
  keyboard lands where its view wants it. Shown **Rendered**, it lands on the surface, not in the message box, so the
  transcript and pane keys work at once. Shown **Terminal**, it lands in the terminal, so the agent's TUI takes typing
  at once.
- **`i` enters the input:** the message box in Rendered, the terminal in Terminal. A click in either does too.
- **`Esc` in the message box** interrupts a working agent, the caret staying in the box; with the agent idle it
  returns the keyboard to the transcript. An open slash or @ panel and bash mode take `Esc` first. The Queued line
  under a waiting message names `Esc` only while the caret is in the box.
- **`Shift`+`Esc` leaves the message box or the terminal** without interrupting, whether or not the agent is working.
- **In the terminal** every key reaches the agent's TUI except the chords marked "works inside the terminal" below:
  `Ctrl`+`1`…`8`, `Ctrl`+`P`, `Ctrl`+`N`, `Ctrl`+`Shift`+`N`, `Ctrl`+`G`, `Ctrl`+`Tab`, `Ctrl`+`Shift`+`B`, `F11`,
  the double `Ctrl`+`C` and `Shift`+`Esc`.
- **The keyboard side.** Where the workspace pane is open beside the transcript (or Hub's index), the keyboard is on
  one side. The transcript side shows its cursor tick; the pane side lights its shown tab in the accent and hides the
  transcript's tick. `h` / `l` (or `←` / `→`) move it; see [The workspace pane](#the-workspace-pane-agent-cockpit-zoom-hub).
- **Leader (`g`, "go").** Press `g` outside a field, then a letter, to go to a surface. `Ctrl`+`G` opens the leader
  from inside a field or the terminal. The which-key bar at the bottom lists only the next keys that work here.
- **Footer.** The bar at the bottom names the keys that act where you are: a chip shows only while its key would fire,
  and the last chips drop off a narrow window. A list with no rows has no `j` / `k` / `↑` / `↓`: they pass to the page.
- **Cheat sheet.** `?` outside a field opens a searchable list of every registered binding, by layer. While typing,
  open it from Search (`Ctrl`+`P`) → Commands → "Keyboard shortcuts".

## Global

| Keys | Action |
|---|---|
| `Ctrl`+`1`…`8` | Go to a surface by position: Cockpit, Hub, Agent, Code, Diff, Sessions, Boards, Usage (works inside the terminal) |
| `Ctrl`+`P` | Search; on Code it opens on the Files scope (works inside the terminal and any field) |
| `Ctrl`+`N` | New agent (not over an open modal) |
| `Ctrl`+`Shift`+`N` | Launch a Pi tab in the focused agent's folder, else the first project's; with neither, the New agent window opens |
| `Ctrl`+`G` | Open the `g` leader from inside a field or the terminal |
| `?` | Keyboard shortcuts (the cheat sheet) |
| `Esc` | On Hub, Sessions, Diff, Usage, Code, Boards, Setup and Settings, with nothing there owning `Esc`: back to the surface you came from, else to the Cockpit. A switch by `Ctrl`+number, `g` or the rail remembers the surface left; jumps opened from there walk back one at a time first. A compare left on in Diff holds `Esc` on Diff only, and stays on until you leave it there |
| `Esc` | With a dropdown menu open: close it |

Setup and Settings have no `Ctrl`+number: the positions follow `SURFACE_ORDER`
(`frontend/app/view/agents/agents.tsx`), which leaves them out. Reach Setup with `g` `.` and Settings with `g` `,`.

## Go to: leader `g`

| Keys | Goes to |
|---|---|
| `g` `h` | Cockpit (home) |
| `g` `c` | Hub: initiatives, runs, records |
| `g` `a` | Agent |
| `g` `b` | Code: browse source |
| `g` `f` | Diff |
| `g` `s` | Sessions |
| `g` `w` | Boards |
| `g` `u` | Usage |
| `g` `.` | Setup: instructions, skills, memory |
| `g` `,` | Settings |
| `g` `p` | Search |
| `g` `m` | Resource Manager (the popover over the footer's `Arc … CPU` readout) |

There is no surface cycling: `[` and `]` step the workspace pane's tabs or a canvas's boards, and do nothing where
neither shows.

## The transcript (Rendered, on the Agent surface and in the Cockpit zoom)

With the keyboard on the transcript side, outside a field, the Rendered transcript has a cursor on its entries (a
message, a tool call, a subagent row). The cursor is per agent and survives switching away and back.

| Keys | Action |
|---|---|
| `j` / `k` (or `↓` / `↑`) | Move the cursor to the next / previous entry and scroll it into view. Moving off the newest entry stops following |
| `Enter` | Do what a click on the cursor entry does: expand or collapse a tool call, open a subagent, open a message's file link; on a message with no link, nothing |
| `Enter` | On a job's row (the agent's `wsh job start` call): open the job's output in a peek. `Enter` or `Esc` closes it; while it is open, `j` / `k` and the arrows move nothing under it and no cursor is drawn. Killing a job stays on the row's X and right-click |
| `Shift`+`G` | Jump to the newest entry and follow again |
| `PgDn` / `PgUp` | Scroll a page down / up (the view less one line). Stops following; the next `j` / `k` steps from what is in view |
| `Home` | Scroll to the top of what is loaded (it loads no earlier part) |
| `End` | As `Shift`+`G` |
| `1`…`9` | With a permission prompt docked under the transcript: press that choice. With a question docked instead: pick that option (toggle it; a single-choice question moves on to the next) |
| `Enter` | With the cursor on the docked question, or no cursor drawn: send the answer once every question is answered, else move to the next unanswered question |
| `Backspace` | With a question of several parts docked: select the previous part, stopping at the first; a digit there marks it again |

The docked prompt and question answer only from the transcript side; on the pane side the digits and `Enter` belong
to the shown tab. When the focused row leaves the Agent tree and Arc focuses another by itself, digits, `Enter` and
`Backspace` answer nothing on that row until a click or another key, so a key meant for the row that left is not spent
on it. With no entries to walk (an empty transcript), `j` / `k` step the agent tree as in Terminal.
`PgDn`, `PgUp`, `Home` and `End` also scroll a finished worker's transcript and a subagent's view on the Agent
surface, which have no cursor. In the message box they stay the box's.

## The workspace pane (Agent, Cockpit zoom, Hub)

One keymap on its three hosts: the Agent surface's Rendered view (and a finished worker, an ended verifier or the
Final stage row, in either view), the Cockpit's zoomed session and Hub, whenever the pane has tabs.

| Keys | Action |
|---|---|
| `[` / `]` | Previous / next tab (wraps; opens a collapsed pane; on Hub in a narrow window, expands it over the index) |
| `x` | Close the shown tab. History, and a conductor's own Initiative and Conductor tabs, never close |
| `d` | Collapse the pane to its strip, or restore it; on Hub in a narrow window, expand it over the index or return it to the strip |
| `l` / `→` | Keyboard to the pane (it must be open beside the left side) |
| `h` / `←` | Keyboard to the left side: the transcript, or Hub's index; an expanded pane returns to its place |
| `Esc` | With the keyboard on the pane: the shown tab's own back step first (see below), else back to the left side as `h` does |
| `PgDn` / `PgUp`, `Home` / `End` | With the keyboard on the pane: scroll the shown tab a page down / up, or to its top / bottom (a File tab scrolls its editor). In a field (a note's editor) they stay the field's |

**Which side has the keys.** The pane keys above work from either side. Shared keys (`j` / `k`, `↓` / `↑`, `Enter`,
digits) act on the side holding the keyboard: the transcript or Hub's index on the left, the shown tab's list on the
pane, where they do nothing if the tab has none. A tab's own keys (below) act only with the keyboard on the pane. A
click in either side moves the keyboard there. Opening a tab moves it to the pane (`b`, `c`, `Shift`+`J`, a link that
opens a tab) on the Agent surface and in the Cockpit zoom; Hub's `Enter` on an index row opens its tab but leaves the
keyboard on the index, so rows can be opened one after another. Closing the last tab or collapsing the pane returns
it to the left side.

**A tab's own keys** travel with the tab to every host that shows it:

| Tab | Keys | Action |
|---|---|---|
| Changes | `Shift`+`N` / `Shift`+`P` | Next / previous change, walking every hunk of every changed file (wraps). A step opens a collapsed file, and the next step into another file closes it again, unless you opened it yourself |
| Changes | `Shift`+`W` | Ignore whitespace (the Diff surface's setting) |
| Run, Graph in Focus | `Esc` | Back to Lanes, and no further: the next `Esc` returns the keyboard to the left side |
| Brainstorm | `1`…`9`, `o`, `Esc`, review keys | See [Brainstorm](#brainstorm) |
| Initiative (holding the agent's kickoff) | `1`…`9` | While the kickoff asks a question: focus the answer with that number; `Enter` sends it |
| Mockups (the Canvas tab) | `j` / `k` (or `↓` / `↑`) | Move the selection among the mockups |
| Mockups (the Canvas tab) | `Enter` | Open the canvas window on the selected mockup |
| Mockups (the Canvas tab) | `m` | Open the canvas window on the selected mockup with marking on |
| Note | `e` | Edit the open note (the reading view's Edit button does the same) |
| Note, editing | `e` | With the keyboard on the pane, outside the fields (after `Shift`+`Esc`, or coming back to the agent): type again, the caret back where it left its field, else in the body |
| Note, editing | `Ctrl`+`Enter` | Save and stay in the editor. After a save refused because the note changed elsewhere, a second `Ctrl`+`Enter` overwrites it |
| Note, editing | `Esc` | Back to reading, pressed twice over unsaved changes. On a new note not saved yet, close the tab (twice once anything is typed) |
| Note, editing | `Tab` | Move between title and body (`Enter` in the title moves to the body) |
| Note | `x`, or the tab's close button | Close the tab; over unsaved edits it takes two presses |
| File | `Esc` | With focus inside the file's card: the keyboard back to the pane, the tab kept (`x` closes it). Showing an agent or zooming a session whose pane shows a File tab lands on the transcript |

## Agent

| Keys | Action |
|---|---|
| `Ctrl`+`Tab` / `Ctrl`+`Shift`+`Tab` | Next / previous row in the tree: agents, workers, then terminals; wraps (works inside the terminal) |
| `j` / `k` (or `↓` / `↑`) | Previous / next row in the tree, where the transcript does not take them (Terminal, a subagent, an empty transcript), with the keyboard on the left side. In Rendered they walk the transcript (see above) |
| `i` | Enter the message box (Rendered) or the terminal (Terminal). Does nothing in a subagent, under a canvas, brainstorm or judge center in Terminal, or with no live terminal |
| `Shift`+`Esc` | Leave the message box or the terminal without interrupting |
| `v` | Flip the focused Claude Code or pi agent between Terminal and Rendered (not in a subagent) |
| `Ctrl`+`Shift`+`B` | The same flip, also inside the terminal and the message box. It only flips: a brainstorm, canvas or judge center in Terminal and the pane's tabs in Rendered stay as each view left them |
| `b` | Show or close the agent's brainstorm: in Rendered its pane tab, in Terminal the center |
| `c` | Show or close the agent's canvas: in Rendered its pane tab (titled "Mockups"), in Terminal the center |
| `Shift`+`J` | Show or close the judge on the agent's session: in Rendered its pane tab, in Terminal the center, over a shown brainstorm or canvas |
| `d` | Toggle the agent rail (Terminal; a plain terminal has none). Where the pane is drawn, `d` is the pane's |
| `f` / `F11` | Toggle terminal fullscreen (in Rendered it hides the tree and keeps the pane). `F11` works inside the terminal |
| `r` | Review: open the focused agent's Plan review or Plan approval dialog |
| `Ctrl`+`C` `Ctrl`+`C` (within 500ms) | Close the focused agent (works inside the terminal). On a plain terminal both presses go to the shell; in Rendered the first press stops a running turn, and with text selected it copies instead |
| `Enter` | Close an open shell task or job output peek (outside a field and a focused button). While one is open, `j` / `k` and the arrows move nothing under it |
| `Esc` | Close an open shell task output peek, else an open subagent (back to the parent where it was scrolled), else exit fullscreen, else back to where you came from, else to the Cockpit. Under a brainstorm, canvas or judge center in Terminal, `Esc` stays on the agent |
| `Enter` / `Esc` | With focus inside an open code peek card: open the peeked file in Code at the clicked line / close the card (a File tab's card keeps its tab: see the pane's tab keys). With focus in the terminal, `Esc` still reaches the agent and leaves the card open |

`b`, `c` and `Shift`+`J` each open their own view while another one shows, so with several tabs in the Rendered pane
they switch between them, and close their own while it shows.

**The one exception:** in Terminal, an agent with a brainstorm never shows its canvas, so `c` stands down for it
there. Reach its boards with `b`, then the brainstorm's `o`, which opens them in the canvas window.

### Canvas center (Terminal)

The canvas takes over the center. The tree stays beside it, so `j` / `k` and `Ctrl`+`Tab` still move
between agents; `d`, `f`, `F11` and `Esc` do not do their usual jobs.

| Keys | Action |
|---|---|
| `[` / `]` | Previous / next board |
| `m` | Mark part of the board; in mark mode, stop marking |

### Canvas window

The canvas window opens over the Rendered view on one mockup (from a brainstorm's chips, a Mockups tab row, the
transcript's Mockup card, `Enter` or `m` on the Mockups tab, or `o`). With a brainstorm question open its tabs are the answers
and Every answer, the other mockups under one Other mockups tab; with none, every mockup. While it is open the agent
and surface keys stand down under it.

| Keys | Action |
|---|---|
| `[` / `]` | Previous / next tab |
| `1`…`9` | With a question open: show that answer's mockup; with none: show the Nth tab |
| `m` | Mark part of the board; in mark mode, stop marking |
| `Esc` | Drop the drawn mark; with none drawn, close the window. In the mark's note, `Esc` drops the mark only |

### Brainstorm

The brainstorm's keys work in its pane tab with the keyboard on the pane (on the Agent surface and in the Cockpit
zoom), or in Terminal's brainstorm center. In the center the tree stays beside it, so `j` / `k` and `Ctrl`+`Tab`
still move between agents, except that `j` / `k` move between decisions while the builder check's
review fills it and `↓` / `↑` stand down there; `d`, `f` and `F11` do not do their usual jobs.

| Keys | Action |
|---|---|
| `1`…`9` | While the brainstorm asks a question with answers to pick from: focus the answer with that number; `Enter` sends it |
| `o` | Open the canvas window on the question's mockups (during the judge's wait, the approaches'), on the focused answer's mockup or else the first; in the builder check's review, on the cursor part's mockup |
| `Esc` | Back one level, as the back control does: from the "Decided so far" history or the design back to the question. A focused field keeps its own `Esc` |
| `j` / `k` | In the builder check's review: next / previous decision |
| `Enter` | In the review: open or close the cursor decision (a focused button keeps its own `Enter`) |
| `y` | In the review: keep the cursor decision's change; on a guess, confirm it |
| `u` | In the review: put mine back |

## Cockpit

The board's keys work wherever focus sits outside a field; no click on the board is needed. `d` acts only on a
session's tile, not on an Idle name, and on an empty board none of these keys act; a key that does not act passes to
the page.

| Keys | Action |
|---|---|
| `←` / `→` | The session to the left / right on the board (the one sharing most of that edge); along the Idle line, the previous / next name |
| `↑` / `↓` | The session above / below on the board; down from the board's bottom edge to the Idle line's names (`↑` retraces) |
| `Alt`+`→` / `↓` | Widen / heighten the selected session's tile by one cell; the others refit around it. The tile shakes when it cannot |
| `Alt`+`←` / `↑` | Narrow / shorten it by one cell, down to one |
| `Space` | Zoom the selected session; on an Idle name, zoom it and bring it back to the board |
| `d` | Dismiss the selected session to the Idle line |
| `Enter` | Open the selected session on the Agent surface |

### The zoomed session

The zoom follows the Agent surface's Rendered model: [the transcript](#the-transcript-rendered-on-the-agent-surface-and-in-the-cockpit-zoom)'s
keys, its docked prompt's digits and `Enter`, [the workspace pane](#the-workspace-pane-agent-cockpit-zoom-hub)'s
keymap and the keyboard side with `h` / `l`. Its own keys:

| Keys | Action |
|---|---|
| `Esc` | Back to all sessions, on the same session. With the keyboard on the pane, `Esc` first returns it to the transcript; with a job's output peek open, `Esc` first closes it. The header names `Esc` only while a press would return |
| `Space` | Back to all sessions (outside a field) |
| `i` | Enter the session's message box (`Esc` there interrupts or returns, `Shift`+`Esc` leaves, as on the Agent surface). A send hands the keyboard back to the transcript, so the next `Esc` returns to all sessions |
| `Shift`+`Enter` | Open the session on the Agent surface (not from a focused button) |

`v`, `Ctrl`+`Shift`+`B`, `b`, `c` and `Shift`+`J` act on the Agent surface's focused agent only, so they do nothing in
the zoom; a brainstorm or canvas tab already open in the zoom's pane keeps its tab keys.

## Hub

Hub's index is its left side and its workspace pane, whose rest tab is History, the right. With the keyboard on the
index:

| Keys | Action |
|---|---|
| `j` / `k` (or `↓` / `↑`) | Move the row cursor |
| `Enter` | Open the row under the cursor: its tab in the pane, the keyboard staying on the index |
| `Space` | Peek the row in the avatar popup |

Anywhere on Hub outside a field (not under the graph peek):

| Keys | Action |
|---|---|
| `/` | Filter the Brief's rows |
| `w` | Work on the initiative under the cursor in a new agent, or go to the agent already open on it |
| `r` | New run |
| `Shift`+`N` | New initiative |
| `Shift`+`C` | Check Jira for your open tickets without an initiative |
| `Alt`+`↑` / `Alt`+`↓` | Move the chunk open on Plan up / down within its stage |
| `Shift`+`G` | Graph peek (`Esc` closes it) |
| `Esc` | With a plan menu open: close it |
| `[` / `]`, `x`, `d`, `h` / `l` | Hub's workspace pane (see above); not under the graph peek, a plan menu or an open dropdown |

## Diff

| Keys | Action |
|---|---|
| `j` / `k` (or `↓` / `↑`) | Next / previous commit |
| `Enter` | Open the open file in Code, at its first change |
| `n` / `p` | Next / previous file in the list |
| `/` | Filter history |
| `Shift`+`G` | Toggle the history graph |
| `g` `g` | Top of history |
| `Shift`+`H` | Collapse / expand history |
| `Shift`+`N` / `Shift`+`P` | Next / previous change in the open diff |
| `Shift`+`D` | Split / unified (when the pane is wide enough to split) |
| `Shift`+`W` | Ignore whitespace |
| `v` | Mark the open file reviewed (or unmark it) and open the next unreviewed file |
| `m` | Comment on the selected lines of the open diff, or the cursor's line |
| `Shift`+`Enter` | Send the pending comments to the agent |
| `r` | Refresh changes and history (in compare: the comparison) |
| `c` | In history: compare refs. In compare: change the compared refs |
| `Shift`+`S` | Swap compare refs (in compare) |
| `Tab` | Switch compare side (in compare) |
| `Esc` | Clear filters, else leave compare, else back as on any deep surface |

## Code

The ones marked "from the editor" also work while the caret is in the editor; the rest need focus outside it. The
tree keys work while the file tree holds focus.

| Keys | Action |
|---|---|
| `Alt`+`←` / `Alt`+`→` | Back / forward through opened files and jumps (from the editor) |
| `r` | Refresh the file index |
| `d` | Cycle the diff: HEAD, branch base, off; needs a git repo, so it does nothing in a plain folder |
| `b` | Turn the blame column on in Source, switching to Source from Preview or Diff; again turns it off |
| `Alt`+`M` | Comment on the selection, or the caret's line; from Preview or Diff it switches to Source first (from the editor) |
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

## Sessions

| Keys | Action |
|---|---|
| `/` | Focus the list's search field |
| `j` / `k` (or `↓` / `↑`) | Next / previous row of the list, "All activity" first |
| `Enter` | The selected session's primary action: Jump to its live agent, else Resume it |

## Usage

| Keys | Action |
|---|---|
| `j` / `k` (or `↓` / `↑`) | By provider: next / previous provider card. By work: next / previous scope card (All usage, the projects, the initiatives), then on into the rows the list shows. Moving onto a card selects it; moving onto a row only marks it |
| `Enter` | By work: on a row, open it; on a card, move the cursor to its first row |
| `Esc` | By work: from an item, back to its scope; from a project or initiative, to All usage; on All usage, leave the surface |

## Boards

The canvas keeps Excalidraw's own tool keys while it has focus.

| Keys | Action |
|---|---|
| `Esc` | Clear the board's selection or drop its tool, else, on a board opened from an agent (Open on a Board tab row or a drawer toast), back to that agent; on any other, back to the surface you came from, else to the Cockpit |

## Settings

| Key | Action |
|---|---|
| `/` | Search settings |

## Setup: Memory tab

| Keys | Action |
|---|---|
| `j` / `k` (or `↓` / `↑`) | Select the next / previous row in the list: the waiting rows, then the "Arc did this week" lines; the detail shows the selected one |
| `a` | Press the selected row's main button (Apply and switch over, Clear N, Move to …, Try again or Check now), when it is enabled |
| `x` | Press the selected row's keep button (Keep sharing, Keep them or Keep), when it is enabled |
| `u` | Undo the selected "Arc did this week" line; a split a cleanup has emptied says to undo that cleanup first |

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

## Final check viewer (a run's Final check screenshots)

| Keys | Action |
|---|---|
| `↑` / `↓` | Previous / next scenario |
| `←` / `→` | Previous / next screenshot of the scenario |
| `z` | Fit / actual size |
| `s` | Show or hide the steps |
| `Esc` | Close the viewer; what opened it stays open |

While the viewer is open these are the only cockpit keys: the surface underneath does not move.

## What changed in the hotkey rethink (2026-12)

| Keys | Was | Now |
|---|---|---|
| `Esc` in the message box | Stopped the agent (documented as returning to "Navigate") | Interrupts a working agent; with it idle, returns the keyboard to the transcript |
| `Shift`+`Esc` | Left the terminal only | Leaves the message box or the terminal without interrupting |
| `i` | Nothing | Enters the message box (Rendered) or the terminal (Terminal), on the Agent surface and in the Cockpit zoom |
| Arrival at an agent | Depended on the route | Rendered lands on the transcript; Terminal lands in the terminal |
| `j` / `k`, `↓` / `↑` in Rendered | Stepped the agent tree | Walk the transcript's cursor; `Ctrl`+`Tab` steps agents |
| `Enter` in Rendered | Answered the docked question only | Acts on the cursor entry; on the docked question or with no cursor, answers it |
| `Shift`+`G` in Rendered | Nothing | Jumps to the newest entry and follows |
| `[` / `]` | Cycled surfaces, except in the Cockpit zoom and on Hub | Step the pane's tabs (or a Terminal canvas's boards) only |
| `x`, `d`, `h`, `l` | `x` on Hub only, `d` per host, no `h` / `l` | One pane keymap on Agent, the Cockpit zoom and Hub, with the keyboard side marked |
| `←` / `→` | Stepped the agent tree | Move the keyboard between the transcript and the pane, as `h` / `l` do; `Ctrl`+`Tab` steps agents |
| A tab's own keys | Agent surface only | Every host that shows the tab, with the keyboard on the pane |
| Mockups tab list | Stepped with `[` / `]` | Walked with `j` / `k` |
| Digits and `Enter` on the docked prompt | Agent surface only, focus outside the message box | Transcript side only, on the Agent surface and in the Cockpit zoom |
| `Enter` in the Cockpit zoom | Opened the session on the Agent surface | Acts on the transcript; `Shift`+`Enter` opens on the Agent surface |
| `Ctrl`+`Shift`+`B` | Flipped the view, or by the agent's state showed its brainstorm, canvas or judge, or closed the judge | Only flips Terminal / Rendered, like `v` |
| `b`, `c`, `Shift`+`J` | `b` and `c` only; the judge had no letter | Brainstorm, canvas and judge in both views: a pane tab in Rendered, the center in Terminal |

## Keys outside the registry

Components handle these themselves, so the cheat sheet does not list them.

### Search (`Ctrl`+`P`)

One overlay with scopes: All, Needs you, Go to, Agents, Runs, Sessions, Records, Notes, Projects, Files, Commands.

| Keys | Action |
|---|---|
| `Tab` / `Shift`+`Tab` | Next / previous scope |
| `n:` `g:` `a:` `r:` `s:` `re:` `no:` `p:` `f:` `c:` typed first in All | Narrow to Needs you, Go to, Agents, Runs, Sessions, Records, Notes, Projects, Files, Commands. A `\` or `/` right after the colon keeps it as text, so a pasted `c:\path` stays a query |
| `@` `/` `#` `>` typed first in All | Jump to Agents, Sessions, Projects, Commands (the older sigils) |
| `→` with the caret at the end of the query | Open the selected row's actions (a run, agent, session, record, initiative or project). Mid-query, `→` moves the caret |
| `←` or `Backspace` on an empty action filter | Leave an action's input, then the action list, back to the results with the query and selection as they were |
| `1`…`9` in Needs you | Answer the selected ask with that option, in place |
| `Enter` in Notes | Open the selected note in its tab beside the agent, in the workspace pane. Where no Rendered pane can take it (no agent selected, the Terminal view), it opens read-only in the avatar popup instead |
| `Ctrl`+`Enter` on a note in Notes | Open it to edit, in its tab |
| `→` on a note in Notes | List its actions: Open, Edit and Copy as markdown |
| `PgUp` / `PgDn` in Notes | Scroll the selected note's preview |
| `Del` twice in Notes, caret at the end of the query | Delete the selected note. Any other key after the first `Del` cancels |
| `Enter` on "New note", the last row in Notes | Open a new note tab beside the agent, in edit mode, titled with the query. Refused where no Rendered pane can take it: the palette stays open and its error line says why. The tab's keys are under [The workspace pane](#the-workspace-pane-agent-cockpit-zoom-hub) |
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

### Peek (the avatar popup's item view)

A peek shows a run, agent, record, initiative or memory note in the avatar popup, without changing the surface
underneath. `Space` on a Hub index row peeks it (a registry key); holding `Ctrl` underlines every link that can be
peeked, and `Ctrl`+click on one peeks it instead of opening it. A link inside an item view does a full open, even with
`Ctrl` held.

| Keys | Action |
|---|---|
| `Enter` | Open the item on its own surface (absent for a memory note, which opens nowhere else) |
| `Backspace` | Back to the avatar popup's hub |
| `Esc` | Close the popup, from anywhere in the item |

### Forms and fields on the surfaces

| Where | Keys | Action |
|---|---|---|
| Hub, a record's Add decision form | `Esc` | Cancel the form, leaving the record open |
| Diff, a comment being written | `Ctrl`+`Enter` / `Esc` | Add / cancel the comment |
| Code, an `Alt`+`M` comment | `Enter` / `Esc` | Save / cancel the note |
| Code, the Changed list | `↑` / `↓`, `Enter` | Walk the rows; open one |
| Terminal canvas center, the note under a drawn box | `Enter` / `Esc` | Send the mark to the agent / drop it |
| Sessions, a session opened from a search hit | `Enter` / `Shift`+`Enter` | Next / previous match in the find bar over its transcript, wrapping |
| Sessions, the find bar | `Esc` | Close the find bar |
| Hub's Brief filter, Sessions' search, Diff's history filter, Settings' search | `Esc` | Clear the field and leave it; the next `Esc` is the surface's |
| Brainstorm, the answer field | `Esc` / `Enter` | Leave the field, the text kept and the keyboard still on its side / send the answer |
| Boards, the ask box | `Enter` | Ask the drawer (`Shift`+`Enter` is a new line) |
| Boards, an ask form (Ask something new, Ask a board about this, New board from this, New board) | `Ctrl`+`Enter` / `Esc` | Ask / cancel the form |
| Setup, the Instructions tab's editor | `Ctrl`+`S` | Save the shared doc to every harness |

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

### Image zoom (a markdown Preview image on Code, opened by clicking it)

| Keys | Action |
|---|---|
| Wheel | Zoom in or out around the pointer |
| `+` / `-` | Zoom in / out around the centre |
| Drag | Pan the zoomed image |
| `0` | Fit the image to the view again |
| `Esc` | Close the zoom view; Code stays open and focus returns to the Preview |

The surface underneath takes no keys while it is open.

### Project Overview (opened from the project switcher's "Overview of <project>" entry)

| Keys | Action |
|---|---|
| `/` | Focus History's search field (anywhere in the modal but a field) |
| `←` `→` `↑` `↓` on the Activity calendar | Move between days, never past today; the focused day shows its tooltip |

---

The keymap is fixed, not user-configurable.
