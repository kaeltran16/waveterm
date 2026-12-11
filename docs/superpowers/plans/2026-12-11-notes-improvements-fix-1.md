# Notes beside the work: fix round 1

**Spec:** `docs/superpowers/specs/2026-12-11-notes-improvements-design.md`

The final stage failed because the run's Task 4 never landed. Its worker could not launch: an upstream report held
typographic quotes, which the engine's PowerShell quoting does not escape. This round delivers Task 4's two parts
unchanged in scope. Everything else passed Final: the code matches the spec and the four boards.

Write every string in this task's files with plain ASCII quotes; do not add typographic quotes anywhere.

### Task 1: New note end to end in the note-tab scenario, and the shortcut doc
**Depends on:** none
**Files:** `scripts/cdp/scenarios-note-tab.mjs`, `docs/keyboard-shortcuts.md`

**What to build:** the new-note flow that Tasks 2 and 3 of the run's plan already landed (the palette's "New note"
row opening an editing tab in the agent's pane, `openNewNote`, `NEW_NOTE_REF`, `rekeyTab`) gets its steps in the
`note-tab` scenario, and the shortcut doc stops describing the deleted palette editor. No product code changes; if a
step shows a product bug, fix it in the file that owns it and add that file to your report.

**Acceptance:**
- Scenario `note-tab`, new steps after the existing ones (before teardown), with the fixture agent in the Rendered
  view as the scenario already arranges:
  - Ctrl+P, a typed query, Enter on "New note" opens the note tab in edit mode, blank body, title set to the query
    (`[data-note-tab][data-note-mode="edit"]`); shot this state, matching the Prototype's NewNote board.
  - Esc on that untyped new note closes the tab on one press.
  - Open a new note again and type in the body: the first Esc asks and keeps the tab, the second closes it.
  - Open a new note again, type, Ctrl+Enter: the tab key becomes `note:<id>` in place (same tab position, edit mode
    kept), and `notelist` holds a note with that id and the typed title; teardown deletes it with the other notes.
- `docs/keyboard-shortcuts.md`, the Search (Ctrl+P) table:
  - Enter in Notes opens the selected note's tab beside the agent (read-only popup when no Rendered pane can take
    it); Ctrl+Enter on a note opens it to edit; the right arrow lists Open, Edit and Copy as markdown.
  - Enter on "New note" opens a new note tab in edit mode titled with the query (refused, with the reason in the
    palette's error line, when no Rendered pane can take it).
  - The "In the note editor" row is deleted.
- `docs/keyboard-shortcuts.md`, "The workspace pane" section: the note tab's keys. `e` edits the open note;
  Ctrl+Enter saves and stays in the editor (after a refused save, a second Ctrl+Enter overwrites); Esc goes back
  to reading, pressed twice over unsaved changes, and on an unsaved new note it closes the tab; `x` or the tab's
  close button takes two presses over unsaved edits.
