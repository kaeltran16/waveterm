# Notes beside the work

**Spec:** `docs/superpowers/specs/2026-12-11-notes-improvements-design.md`
**Verify:** `node scripts/verify.mjs ./pkg/notestore`
**Check:** `node --stack-size=4000 node_modules/typescript/lib/tsc.js --noEmit`
**Final:** `node scripts/cdp/final-verify.mjs note-tab palette-notes`
**Prototype:** C:\Users\kael02\IdeaProjects\waveterm\.superpowers\design\brainstorm-notes\project\Main.dc.html

Frontend only; the note RPCs, `wsh note` and storage are unchanged. Decisions beyond the spec, with why:

- **User note or vault memory note.** Both parse to the `note` target. The router reads the user note list
  (`loadPaletteNotes` / `paletteNotesAtom`); an id in it is a user note and lands in the tab, any other id keeps the
  peek. No Go change, and the read also refreshes the data the tab renders.
- **Which agent.** The note target's `from` (set in code by the transcript note card to its transcript's agent),
  else the selected agent (`model.focusIdAtom`).
- **Whether a pane can take it: one check, used by both `openTarget` and `openNewNote`.** On the Cockpit surface
  with the zoom on that agent, the zoom draws its pane in either view: the tab opens there and the user stays. Else,
  when `rendersNow(model, agent)`: the tab opens in its pane, and Arc lands on the Agent surface on that agent unless
  it is already there. Else (no agent, none selected, Terminal view, plain terminal, subagent over it) the open peeks,
  read-only, and moves nothing. New note has no peek, so it is refused instead: the palette stays open with an
  error line saying a new note opens in an agent's Rendered pane.
- **Tab identity.** `{ kind: "note"; ref }`, key `note:<ref>`; `ref` is the note id, or `new:<n>` for an unsaved new
  note, whose first save rekeys the tab in place to the saved id. Label `Note · <title>`, `Note · New note` while
  untitled.
- **Per-tab state in a jotai atom** keyed by pane and ref (mode, draft, armed press, error): tab bodies unmount on
  switch, and an unsaved draft must survive switching tabs, agents and surfaces.
- **Closing a tab with unsaved edits** (`x` or its ×) takes a second press, the same arm as Esc, and the footer
  says so; an unchanged tab closes at once.
- **Changed or deleted elsewhere.** The reading view reloads the list each time the tab is shown and after every
  write. A note missing from a loaded list shows "This note no longer exists" in the tab, still closable with `x`.
  An open draft keeps the rev it was opened at, so the existing conflict refusal covers changes made meanwhile.
- **Esc in edit mode** takes the editor's back step whether focus is in the fields or on the pane, before
  `pane:return`.
- **The shared rules stay where they are.** `palette-notes.ts` (draft, arm, conflict, title rule) and
  `palette-notesstore.ts` (the only note RPC caller) serve the tab too, unrenamed, so there is one source and no
  churn. The palette's editor (`palette-noteeditor.tsx`, `use-note-editor.ts`) is deleted.
- **Copy as markdown** goes to the row's action list through a `note` kind in the palette's action registry
  (Open, Edit, Copy as markdown). All keeps its Enter ("Show in Notes"): the spec changes only the Notes scope.

### Task 1: A user note opens as a reading tab in the agent's pane
**Depends on:** none
**Files:** `frontend/app/view/agents/workspacemodel.ts`, `frontend/app/view/agents/workspacemodel.test.ts`, `frontend/app/view/agents/workspacenotestore.ts`, `frontend/app/view/agents/workspacenotestore.test.ts`, `frontend/app/view/agents/workspacenotetab.tsx`, `frontend/app/view/agents/workspacepane.tsx`, `frontend/app/view/jarvis/address.ts`, `frontend/app/view/jarvis/openref.ts`, `frontend/app/view/jarvis/openref.test.ts`, `frontend/app/view/agents/wshcards-notes.tsx`, `scripts/cdp/scenarios-note-tab.mjs`, `scripts/cdp/scenarios.mjs`

Acceptance:
- Exports exactly these, which Tasks 2 and 3 build on:
```ts
// address.ts: from and edit are built in code only
| { kind: "note"; noteId: string; from?: string; edit?: boolean }
// workspacemodel.ts
| { kind: "note"; ref: string } // tabKey `note:${ref}`
// workspacenotestore.ts
export type NoteTabState = { mode: "read" | "edit"; draft: NoteDraft | null; armed: Armed | null; error?: string };
export function noteTabAtom(paneKey: string, ref: string): PrimitiveAtom<NoteTabState>;
export function openNoteTab(paneKey: string, note: UserNote, edit: boolean): void; // edit: mode "edit", draftOf(note)
export function openNewNoteTab(paneKey: string, title: string): void; // ref new:<n>, mode "edit", newDraft(title)
// openref.ts: a refusal when no agent pane can take it
export function openNewNote(model: AgentsViewModel, title: string): OpenResult;
```
- The tab renders the DOM the scenarios read: body root `[data-note-tab="<ref>"][data-note-mode="read|edit"]`,
  reading view `[data-note-read]`, gone state `[data-note-gone]`.
- `openTarget` on a user note with no caller opens or shows tab `note:<id>` in the home agent's pane (`from`, else
  the selected agent) through `openWorkspaceTab`; a second open shows the same tab, never a second one; `edit: true`
  opens it in mode `edit`. Where it lands follows the header's one "pane can take it" check: the Cockpit zoom on the
  agent keeps the user there in either view; else `rendersNow` opens it and lands on the Agent surface on the agent.
- These keep today's peek and write no tab: a vault memory note, any open with a caller (an agent's reveal), Ctrl+click
  (`openOrPeek`), an agent no pane can take by that check, and no selected agent. A missing note still says "That note no
  longer exists".
- `openNewNote` opens a `new:<n>` tab in mode `edit` titled with the trimmed query, by the same agent and pane check, and
  returns an `unavailable` result naming why when no agent pane can take it. Hub's pane never gets a note tab.
- The transcript note card's Open note passes its transcript's agent as `from`.
- The reading view, per the Main board: `notes/<id>.md` and the added day, the title, and the body rendered with the
  Docs tab's `Markdown`. The list is reloaded each time the tab is shown; a note gone from it shows `[data-note-gone]`.
  `x` closes the tab like any pane tab.
- Scenario `note-tab` (new, registered in `scenarios.mjs`), on a fixture agent in Rendered view, opening through
  `uireveal` with no `callerblockid`: a note lands as a `Note · <title>` tab rendering its markdown (shot matching the
  Main board); opening it again leaves one tab; a `uireveal` with a `callerblockid` peeks it in the avatar popup and
  adds no tab; opened from Hub it lands on the Agent surface with the tab; a note deleted while its tab is open shows
  the gone state on the next show; `x` closes the tab.

### Task 2: Edit and save a note in its tab
**Depends on:** Task 1
**Files:** `frontend/app/view/agents/workspacenotetab.tsx`, `frontend/app/view/agents/workspacenotestore.ts`, `frontend/app/view/agents/workspacenotestore.test.ts`, `frontend/app/view/agents/workspacemodel.ts`, `frontend/app/view/agents/workspacemodel.test.ts`, `frontend/app/view/agents/workspacepane.tsx`, `frontend/app/view/agents/panehost.ts`, `frontend/app/view/agents/panehost.test.ts`, `frontend/app/store/keybindings/bindings.ts`, `frontend/app/cockpit/palette-notes.ts`, `frontend/app/cockpit/palette-notes.test.ts`, `scripts/cdp/scenarios-note-tab.mjs`

Acceptance:
- `e` (pane binding `pane:edit-note`, label naming it; the cheat sheet lists it from the binding) and the reading
  view's Edit button (key in its title, not its text) switch a shown note tab to the editor: title field, markdown
  body, Save button, the footer per the Editing board.
- Ctrl+Enter saves through `saveNoteDraft` and stays in the editor; the reading view then shows the saved text. A
  title `noteTitleError` refuses is named and the text kept; a save of a note deleted elsewhere says so and keeps the
  text.
- A save refused as a conflict arms the overwrite: the Save button reads "Overwrite", the footer says it changed
  elsewhere, and a second Ctrl+Enter saves with no base rev (SaveRefused board). Any other key disarms it.
- Esc returns to the reading view; with unsaved changes the first Esc arms ("esc again discards your changes") and
  the second discards. A held key never confirms its own arm. Esc acts the same with focus on the pane, ahead of
  `pane:return`.
- A new-note tab: Esc closes it, twice once anything was typed; its first save rekeys the tab to `note:<id>` in place
  and keeps it active and in edit mode.
- Closing a tab with unsaved edits by `x` or its × takes a second press; an unchanged one closes at once.
- Scenario `note-tab` steps: `e` opens the editor and an edit shows "Editing · unsaved changes" (shot matching the
  Editing board); a click on the reading view's Edit button opens the editor too; Ctrl+Enter saves and the note reads
  the new text; an emptied title is refused with the title rule's message and the text kept; a save of a note deleted
  through the `notedelete` RPC after opening says so and keeps the text; Esc on a changed draft asks once, then
  returns to reading; with focus moved to the pane (not a field), Esc takes the same back step and the keyboard stays
  on the pane; a note changed through the `noteupdate` RPC after opening refuses the save, shows Overwrite (shot
  matching the SaveRefused board), and a second Ctrl+Enter overwrites; on a changed draft, `x` asks once and so does a
  click on the tab's ×.

### Task 3: Ctrl+P Notes opens notes in the tab
**Depends on:** Task 1 (uses the note target's `edit`, `openNewNote` and the tab's `data-note-mode` marker)
**Files:** `frontend/app/cockpit/command-palette.tsx`, `frontend/app/cockpit/palette-items.ts`, `frontend/app/cockpit/palette-items.test.ts`, `frontend/app/cockpit/palette-noteeditor.tsx`, `frontend/app/cockpit/use-note-editor.ts`, `frontend/app/cockpit/actions/types.ts`, `frontend/app/cockpit/actions/index.ts`, `frontend/app/cockpit/actions/note.ts`, `frontend/app/cockpit/actions/note.test.ts`, `scripts/cdp/scenarios-palette.mjs`

Acceptance:
- In Notes, Enter closes the palette and opens the selected note through `openTarget(model, { kind: "note", noteId })`;
  Ctrl+Enter the same with `edit: true`. The rows' verb and footer say so.
- → on a note row lists Open, Edit and Copy as markdown (`NOTE_KIND`, key `note:<id>`); Copy writes `noteMarkdown`
  and closes, and a refused clipboard says so and keeps the palette open.
- Enter on "New note" calls `openNewNote` with the query and closes; a refusal keeps the palette open with its message
  in the error line.
- The palette's note editor is gone: `palette-noteeditor.tsx` and `use-note-editor.ts` are deleted with every import,
  and Del twice still deletes the selected note.
- Scenario `palette-notes`: the editor steps (13-21, 24) are removed; step 23 (Enter copies) is replaced, and step 22
  is rewritten to reach Copy through → and "Copy as markdown" with the refusing clipboard stub, checking "Copy
  failed" with the palette kept open. New steps on a fixture agent in Rendered view: Enter opens the note's tab and
  closes the palette; Ctrl+Enter opens it with `data-note-mode="edit"`; → lists the three actions and Copy copies;
  Enter on "New note" with a query opens a `Note · <query>` tab in edit mode. With the fixture agent in Terminal view,
  Enter on "New note" keeps the palette open and shows the refusal in its error line.

### Task 4: New note end to end, and the shortcut doc
**Depends on:** Task 2, Task 3 (drives Task 3's New note row into Task 2's editor)
**Files:** `scripts/cdp/scenarios-note-tab.mjs`, `docs/keyboard-shortcuts.md`

Acceptance:
- Scenario `note-tab` steps: Ctrl+P, a typed query, Enter on "New note" opens a blank editor titled with the query
  (shot matching the NewNote board); Esc on it untyped closes the tab; typed, Esc asks once then closes; typed and
  Ctrl+Enter saves it, the tab becomes the note's and the note is in `notelist`.
- `docs/keyboard-shortcuts.md`: the Notes palette rows give the new keys (Enter opens, Ctrl+Enter opens to edit, →
  for Copy as markdown, New note opens a tab), the palette-editor row is gone, and the workspace pane section lists
  the note tab's `e`, Ctrl+Enter, Esc and `x` rules.
