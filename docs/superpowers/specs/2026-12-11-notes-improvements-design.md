# Notes beside the work

## Intent

Arc notes are markdown notes, mostly long checklists and reviews written by agents, that the user works
through with an agent. Today the only place to read or edit one is the Ctrl+P palette, which closes when
Enter is pressed. This change makes a note a tab in the agent's workspace pane, where it can be read and
edited while the user drives the agent. It improves notes as a feature of their own and does not tie them
to the brainstorm.

## Goals

- A note can be read, rendered, beside the agent it is used with.
- A note can be edited and written in that same tab, so the cockpit has one note editor.

## Non-goals

- No link between notes and the brainstorm.
- No body search, tags, projects or pinning. With a handful of notes that have specific titles, title
  search finds them.
- No changes to how notes are stored, synced, or written by agents (`wsh note`).
- No checkbox ticking. No existing note uses checkboxes.

## Anti-goals

- Esc throws away unsaved edits on a single press.
- A save silently overwrites a note that was changed elsewhere.

## Decisions

- **The note tab.** A note opens as a tab in the workspace pane and shows the note rendered as markdown.
  This puts the note next to the work it is for, instead of in a palette that closes.
- **Which pane.** A note opened from Ctrl+P opens in the selected agent's pane. If the user is on another
  surface, Arc switches to the Agent surface. The note belongs beside the agent doing the work.
  - When that agent shows no pane, the note shows in the avatar popup as it does today, and Arc leaves the
    user's view choice alone. That covers Terminal view, a plain terminal, and a subagent opened over the
    agent.
  - The popup is read-only. To edit the note, open it again once the pane is showing.
- **Editing in the tab.**
  - `e` switches the tab to a markdown editor for the title and body. Ctrl+Enter saves and stays in the
    editor.
  - Esc returns to the rendered view. When there are unsaved changes, Esc has to be pressed twice, as in
    the palette editor today.
  - A save over a note changed elsewhere since it was opened is refused. A second Ctrl+Enter overwrites
    it, and after the refusal the Save button reads "Overwrite". This keeps the existing conflict rule.
  - `e` is unused by the pane keymap, and the Esc rule is the one the user already knows.
- **Closing and reopening.** `x` closes a note tab like any pane tab. Opening a note that is already open
  in that pane shows its tab instead of adding a second one.
- **Keys in Ctrl+P Notes.**
  - Enter opens the selected note in the tab.
  - Ctrl+Enter opens it already in edit mode.
  - Copying a note as markdown moves to the row's action list (→).

  Opening is now the main use, so it gets the plainest key.
- **New note.** Enter on "New note" opens a blank note tab in edit mode, titled with the typed query. Its
  tab has no reading view to go back to, so Esc closes it, twice when anything has been typed. The palette's
  note editor is removed, which leaves one editor and one set of keys.
- **Opening a note from elsewhere.** A user note that the user opens from anywhere, such as a transcript's
  note card or a note link, goes through the cockpit's open router. It lands in the note tab in the pane of
  the agent it is opened from, instead of the avatar-popup peek, so the user meets one tab everywhere.
  - **No agent in that place** (Hub, Brief, an initiative link): the note opens in the selected agent's
    pane, and Arc switches to the Agent surface as it does from Ctrl+P. Hub's own pane does not host note
    tabs, so a note has one home.
  - **Vault memory notes** share the note address but keep the popup peek. They are not Arc notes and
    cannot be edited.
  - **An agent's own reveal of a note** keeps the peek too, because an agent never moves the user.
  - **Ctrl+click** still peeks a note, like every other peekable item.

## Constraints

- Colors come from the existing theme tokens, and no new tokens are added. The rendered view follows the
  pane's existing rendered-markdown tab, and the editor follows today's palette note editor.
- Keys go in titles or a quiet footer line, never inside buttons.
- The shortcut doc and cheat sheet are updated to the new keys.

## Mockups

The canvas `brainstorm-notes` has four mockups: reading (the prototype), editing with unsaved changes, a
refused save, and a new note.

## Left to the builder

- The tab's layout and styling, within the design system.
- What closing a tab with unsaved edits does, guided by the double-Esc rule.
- How the rendered view shows a note that was deleted or changed elsewhere while it is open.
- Where a note opens when no agent exists or none is selected.
- The UI scenario steps that show opening, editing and saving a note.
