# Boards and mockups: one flow

## Intent and why

Moving between drawn boards and brainstorm mockups feels rough. Each screen works on its own, but the same
thing can be reached from many places, it opens in different spots depending on where you clicked, and
"board" names two different things. This change makes seeing, asking about and picking from what an agent
drew one predictable flow: each kind of board has one home and one way in.

## Goals

- A drawn board always opens on the Boards surface, however you reach it.
- A mockup always opens in the canvas window, which always lists the same tabs.
- Beside an agent, a short row per board tells you what the drawer did and what it needs from you.
- "Board" means only a drawn board; brainstorm and design pages are mockups.

## Non-goals

- Merging drawn boards and mockups into one viewer, or retiring the drawer.
- Changing how the drawer draws, the Boards surface's own layout, or the mockup format.
- Changing the wording of the skills agents read.
- Terminal view's canvas in the center: an agent shown as Terminal keeps showing its canvas full size in the
  center, as today. This change covers the Rendered view's ways in.

## Anti-goals

- A board that opens in a different place depending on whether its agent is on screen.
- A second full copy of a board beside the agent.
- A window whose tabs depend on where you opened it.

## Decisions

### Drawn boards

- **One home: the Boards surface.** Every way of opening a drawn board (a toast's Open, the palette, an
  address, a Board tab row) lands on Boards with that board selected and its view
  following the newest drawing. The full board view beside the agent and its expanded layout are removed,
  and with them Edit being shared between two places. Why: this routing put the same board in two places.
- **A slim Board tab beside the agent.** The workspace pane keeps a Board tab (its strip label reads Boards, as
  in the prototype, since it lists several boards) that holds only one row per
  board that drew for that agent since Arc started (the board's agent as Boards names it): its name, drawing
  count and time, the newest drawing's title, and Open on Boards. A row whose drawer is waiting on you shows
  New board from this and Keep it here on that row; a failed turn shows Retry there. Rows are not dismissed
  one by one: closing the tab closes them all until the next drawing. No canvas is drawn beside the agent. Why: the needs-you choices stay next to the
  conversation that caused them.
- **When a drawing lands,** the Board tab joins the pane behind the active tab with its unseen mark, as
  today, and its row updates in place; opening a row clears the mark. Why: the tab never takes over the pane.
- **Getting back.** Opening a board from an agent (its Board tab row, or a toast about it) shows a
  Back to that agent button in the Boards header, and Esc on Boards returns to that agent instead of home.
  Back lasts for that visit to Boards, across board switches, and ends when you leave Boards or the agent
  closes. Opening Boards any other way keeps today's Esc. Why: about two in five board turns start from an agent's
  briefing, so leaving the conversation must be one key to undo.
- **Agents shown as Terminal.** The workspace pane appears only in Rendered view, so for an agent shown as
  Terminal the drawer's toast (drew on a board, or asks you) fires even while you watch that agent, and its
  Open goes to Boards. Nothing else is added to the terminal screen.
- **When the toast fires.** The drawer's toast fires whenever the board it is about is not on screen: not
  shown on Boards, and not in a visible Board tab beside its agent. Why: a toast never repeats what a visible
  row already shows.

### Mockups

- **One way in: the canvas window.** Every chip, Canvas tab row and transcript Mockup card opens the canvas
  window on that mockup. The Mockup card's Open canvas opens the window, not the side tab, and loses its ↗
  icon. Why: the window is the only place a 1440 px mockup is readable.
- **The window's tabs are always the same.** However it is opened, its tabs are the open question's answers
  by number and label, an Every answer tab when the question has one, and one Other mockups tab holding the
  rest. With no question open, the tabs are every mockup on the canvas, each named by the part or answer it belongs
  to, and the window opens on the one you clicked. The tabs are set when the window opens and do not change while it is open. The band, Pick
  and flipping work as they do in today's answer mode. Why: tabs named by file name were what could not be
  told apart.
- **The Canvas tab is a text list.** It lists the canvas's mockups by name, title, size and when each was
  updated, without previews (too small to read at pane width). Mark and Build this… stay in its header.

### Naming

- Arc's UI says mockup for the pages an agent mocks up: the Canvas tab reads Mockups, Other boards reads
  Other mockups, chips and empty states say mockup. Board means only a drawn board on the Boards surface.

### Two defects fixed with it

- Two drawer toasts arriving together no longer draw their text over each other while one replaces the
  other.
- A board with no drawings shows no drawings chip (today it shows "1 Earlier drawings").

## Constraints

- Drawn boards stay on Excalidraw; the Boards surface's talk, ask bar, drawings row and Edit are unchanged.
- Colors, spacing and motion come from the existing theme and motion tokens.
- The mockups for the Board tab row, the canvas window and the Terminal toast are the prototype.

## Left to the builder

- The Board tab row's exact layout and copy, within DESIGN.md.
- The toast's copy, the Mockups tab's title, and how Back to the agent looks on Boards.
- Which board and canvas scenarios change, and the steps that show each change.
- Removing the code the beside-the-agent canvas, its expanded layout and the Canvas tab previews leave dead.
