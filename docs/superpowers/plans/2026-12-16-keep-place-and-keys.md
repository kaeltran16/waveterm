# Keep the user's place, and the keys

**Effort:** effort:1e342cdc-1aa2-4bf7-a6c7-58e05b4e82ac
**Spec:** `docs/superpowers/specs/2026-12-15-conductor-close-stop-and-keys-design.md` (build its section "Keys" only; the rest is on main)
**Verify:** `node scripts/verify.mjs ./pkg/remotemode`
**Check:** `task check:ts`
**Final:** `node scripts/cdp/final-verify.mjs transcript-cursor pane-side agent-rendered note-tab workspace-file code-peek jobs search-fields agent-keys cockpit-keys-on-arrival agent-tree agent-queued transcript-live code-handoff code-jumps boards-workspace rendered-bs-question auto-new footer-keys`

Findings by id are in `C:\Users\kael02\IdeaProjects\waveterm\.superpowers\ux-scan\` (outside git): `merged.md` names each,
`w1..w4/report.md` have steps and shots, `w4/grid.md` table 3 lists every key per surface. They were found on 59b0bdd93.

## Decisions beyond the spec

1. **A job's row cannot be a stop of the transcript's cursor as it stands:** job rows are drawn in the Agent tree and on the
   Initiative tab, outside the transcript the cursor walks. Nearest the spec: the transcript draws the agent's
   `wsh job start` call (its result names the job: `job <id> started`) as that job's row, a cursor stop whose Enter opens
   the job's output in the shell task peek. The row reads the command and output path from the call and its result, and
   its live state (last line, elapsed, bar) from the jobs store while the store holds the job; once the job has left the
   store (ended and heard, or dismissed) the row reads ended and Enter still opens its output file. No kill key. (Spec
   change, reported.)
2. **Paging.** PgUp/PgDn scroll the side holding the keyboard by its height less one line; the transcript releases
   following, and the next `j`/`k` steps from what is in view. Home goes to the top of what is loaded (it loads no earlier
   part); End is Shift+G: the newest, following again. The pane keys are the pane's one keymap, so they work on Hub's pane
   too.
3. **Esc on a pane tab never closes it**; `x` does. With focus inside a File tab's card, Esc returns the keyboard to the
   pane side. A File tab no longer takes focus on mount, so arrival lands on the transcript (W3-29, W3-29b). This replaces
   the "Esc in the card closes its tab" step of `workspace-file`.
4. **A surface switch by key or rail remembers where it came from:** a hand switch replaces the trail with one visit
   from the surface left; a router jump (`landOn`) after it pushes onto that trail as today, so Esc walks back each visit
   in turn, then goes home. A hand switch onto the Agent surface is the same: `agent:back` already goes back through
   the trail, after leaving fullscreen. This is what "for the surface the user came from" needs for Settings and
   Setup, and it answers W3-22. The footer's `esc` chip says "back".
5. **Esc in a search field clears it and leaves**, Hub's rule, for the four surface fields `/` focuses: Hub, Sessions,
   Diff's message filter, Settings. Code's content search and symbol filter are panes their Esc closes, and the project
   overview's search is in a modal: unchanged. (Narrows the spec's "every surface that has one": reported.)
6. **Cockpit board keys move into the registry:** the board publishes a controller atom, as `listNavAtom` and
   `transcriptNavAtom` do, and its bindings run it. No key depends on where DOM focus sits (W3-3, W3-33).
7. **When the focused row leaves the Agent tree**, focus goes to the row that took its place: the ended row of the same
   worker if listed, else its parent or run lead, else the next row, else the previous; never the tree's first row. A
   notice names the agent that ended, with Resume where its session resumes. Answer keys (digits, Enter on a dock,
   Backspace on a dock) stand down while `fallbackFocusAtom` equals the focused id. The atom is cleared by any other write
   of the focus, by a pointer press and by any key but a digit, Enter or Backspace (W2-30).
8. **In the Cockpit zoom, a send from the message box hands the keyboard back to the transcript**, so the next Esc returns
   to the board (W2-25). The Agent surface keeps the caret in the box, as today. The zoom header's Esc hint shows only
   while Esc would return to the board. The Queued line names Esc only while the box holds the keyboard (W3-20).
9. **A finished turn holding the reader stays open:** when its cursor stop is inside the turn or the view is not following,
   the fold does not close as the turn ends; it closes once the reader follows again (W3-9).
10. **Resume of a closed worker under its parent (W3-24, second half) is not built** unless the parent can be read from
    data already stored: a closed tab's parent is not recorded anywhere a session scan reads. Left for the report.
11. The spec's digit line already holds on main (`answerHint`, agentsviewmodel.ts); Task 3 keeps it and its step shows it.

## Rules for every task

- Recheck your findings on this base first. A finding that no longer reproduces is dropped, with how you know, in your
  report.
- Each UI change gets a scenario step that fails on the base and passes after; pure logic gets rows in the function's
  existing table test. Run a scenario with `ARC_FINAL_OUT=<mktemp dir> node scripts/cdp/final-verify.mjs <scenario>`, one
  app at a time, only with 6 GB free; a step waits on a condition with a deadline. Never touch the installed Arc, its
  store, its processes or `~/.claude.json`.
- A new key is a binding in `frontend/app/store/keybindings/bindings.ts` and a row in `docs/keyboard-shortcuts.md`; an
  atom a `when()` reads goes in `whenstate.ts`. A focused text field keeps its own keys. No new design tokens; a shortcut
  goes in a title, never inside a button. Use the words the app uses today.
- Leave job quoting, permission-mode picks, the folder-trust prompt and Hub's initiative rows alone: another run has them.
- A task that edits a source of `task sync:remoteweb` (AGENTS.md lists them) runs it and commits the bundle.

### Task 1: PgUp, PgDn, Home and End on the transcript and the pane
**Depends on:** none
**Model:** claude-opus-5-5
**Chunk:** Keyboard: scroll the transcript and pane, and fix the keys that mislead
**Files:** `frontend/app/store/keybindings/bindings.ts`, `frontend/app/store/keybindings/bindings.test.ts`, `docs/keyboard-shortcuts.md`, `frontend/app/view/agents/transcriptcursorstore.ts`, `frontend/app/view/agents/usetranscriptcursor.ts`, `frontend/app/view/agents/transcriptcursormodel.ts`, `frontend/app/view/agents/transcriptcursormodel.test.ts`, `frontend/app/view/agents/sticktobottom.tsx`, `frontend/app/view/agents/panehost.ts`, `frontend/app/view/agents/panehost.test.ts`, `frontend/app/view/agents/workspacechangestab.tsx`, `frontend/app/view/agents/workspacefiletab.tsx`, `frontend/app/view/agents/workspacenotetab.tsx`, `frontend/app/view/agents/renderedview.tsx`, `frontend/app/view/agents/endedtranscript.tsx`, `frontend/app/view/agents/subagentview.tsx`, `frontend/app/view/code/codepeekcard.tsx`, `scripts/cdp/scenarios-transcript-cursor.mjs`, `scripts/cdp/scenarios-pane-side.mjs`
W3-21 and W3-36, as decision 2 says. `TranscriptNav` gains the paging and edge moves; the pane resolves the shown tab's
scroller (a File tab scrolls its editor). If a tab's scroller lives in a file not listed, add the file and say why.

Acceptance:
- On the transcript side, Agent surface and Cockpit zoom: PgDn/PgUp move a message taller than the view by a page, so
  its middle is reachable; Home shows the top of what is loaded; End is following the newest again.
- On the pane side: PgDn/PgUp scroll the Changes tab (a new 85-line file reads to its end), a File tab and a Note in
  reading; Home/End go to the top and bottom.
- The same four keys page a finished worker's transcript and a subagent's view on the Agent surface.
- In a field (the message box, a note's editor) the four keys stay the field's.
- A cursor step under the pinned prompt bar leaves its row's title in view below the bar (W3-36).
- Steps in `transcript-cursor` (paging, Home, End, the pinned bar, the zoom) and `pane-side` (Changes and a File tab).

### Task 2: Search fields: Esc clears and leaves, one rule
**Depends on:** none
**Model:** claude-sonnet-5-5
**Chunk:** Keyboard: scroll the transcript and pane, and fix the keys that mislead
**Files:** `frontend/app/element/searchfieldkeys.ts`, `frontend/app/element/searchfieldkeys.test.ts`, `frontend/app/view/jarvis/brieftoolbar.tsx`, `frontend/app/view/agents/sessionssurface.tsx`, `frontend/app/view/agents/historyfilterrow.tsx`, `frontend/app/view/agents/settingssurface.tsx`, `scripts/cdp/scenarios-search-fields.mjs`, `scripts/cdp/scenarios.mjs`
W4-9, decision 5. One shared key handler, Hub's behaviour, used by the four fields. Docs change in Task 10.

Interfaces: the Settings field carries `data-settings-search`. `scripts/cdp/scenarios-search-fields.mjs` exports the
scenario `search-fields`, registered in `scripts/cdp/scenarios.mjs`; Task 6 adds steps to it.

Acceptance:
- In each of the four fields with text typed, Esc empties it, the filter it drives shows everything again, and focus
  leaves the field so the surface's keys act (`j`/`k` move the list on Sessions).
- Steps in `search-fields`, one per field.

### Task 3: Docked question back step, `e` back into a note, the File tab's Esc and arrival
**Depends on:** Task 1
**Model:** claude-opus-5-5
**Chunk:** Keyboard: scroll the transcript and pane, and fix the keys that mislead
**Chunk:** Stop losing the user's place
**Files:** `frontend/app/store/keybindings/bindings.ts`, `frontend/app/store/keybindings/bindings.test.ts`, `docs/keyboard-shortcuts.md`, `frontend/app/view/agents/askflow.ts`, `frontend/app/view/agents/askflow.test.ts`, `frontend/app/view/agents/workspacenotestore.ts`, `frontend/app/view/agents/workspacenotestore.test.ts`, `frontend/app/view/agents/workspacenotetab.tsx`, `frontend/app/view/code/codepeekcard.tsx`, `frontend/app/view/agents/workspacefiletab.tsx`, `scripts/cdp/scenarios-agent-rendered.mjs`, `scripts/cdp/scenarios-note-tab.mjs`, `scripts/cdp/scenarios-workspace-file.mjs`
W3-44, W3-18, W3-11 (Esc), W3-29, W3-29b; decisions 3 and 11. Backspace on a docked question with several parts
selects the previous part and stops at the first, from the transcript side, on the Agent surface and in the zoom. `e` on
a note in edit mode with the keyboard on the pane, outside its fields, puts the caret back in the field it left (else the
body).

Acceptance:
- Backspace on part 2 of a 3-part docked question selects part 1; a digit there re-marks it; Enter sends once every part
  has an answer. The hint reads "press 1–N to mark … Enter to send" as today.
- After leaving a note's editor with unsaved text (Shift+Esc, or an agent switch and back), `e` resumes typing in it and
  no text is lost.
- Ctrl+Tab to an agent whose pane shows a File tab, and Space on a Cockpit session showing one, land on the transcript:
  `j`/`k` move its cursor at once. Esc in the File tab's card returns the keyboard to the pane side and the tab stays, on
  the Agent surface and in the zoom; `x` closes it.
- Steps in `agent-rendered` (Backspace, the hint), `note-tab` (`e` after Shift+Esc), `workspace-file` (arrival, Esc keeps
  the tab on both hosts, `x` closes it; the old "Esc closes its tab" step is replaced).

### Task 4: A job's row in the transcript, and the keys under its output
**Depends on:** Task 3
**Model:** claude-opus-5-5
**Chunk:** Keyboard: scroll the transcript and pane, and fix the keys that mislead
**Files:** `frontend/app/store/keybindings/bindings.ts`, `frontend/app/store/keybindings/bindings.test.ts`, `docs/keyboard-shortcuts.md`, `frontend/app/view/agents/usetranscriptcursor.ts`, `frontend/app/view/agents/wshrenderers.tsx`, `frontend/app/view/agents/wshcall.ts`, `frontend/app/view/agents/wshcall.test.ts`, `frontend/app/view/agents/transcriptlayout.ts`, `frontend/app/view/agents/transcriptlayout.test.ts`, `frontend/app/view/agents/jobrow.tsx`, `frontend/app/view/agents/shelltaskpeek.tsx`, `frontend/app/view/agents/jobsmodel.ts`, `frontend/app/view/agents/jobsmodel.test.ts`, `pkg/remotemode/web/static/projectors.js`, `scripts/cdp/scenarios-jobs.mjs`
W3-16 and W3-15, decision 1. Reuse what JobRow draws (command, last line, elapsed, bar) rather than a second look; the
row's peek scope keeps the tree's copy from opening too. `projectors.js` only if a `task sync:remoteweb` source changes.

Acceptance:
- An agent's `wsh job start` call reads as its job's row in the transcript; `j`/`k` stop on it and Enter opens the job's
  output in the shell task peek, a second Enter or Esc closes it, on the Agent surface and in the Cockpit zoom. Killing
  stays on the row's X and menu.
- With a peek open, `j`/`k` and the arrows move nothing underneath (no agent switch, the zoom stays) and the
  transcript draws no cursor tick.
- A job that has left the store still reads as its row, ended, and Enter opens its output; a peek being read stays open
  when the job ends. A call whose result names no job (a failed start) draws as the plain step it is today.
- Steps in `jobs`.

### Task 5: Hold the place when the focused row leaves the Agent tree
**Depends on:** none
**Model:** claude-opus-5-5
**Chunk:** Stop losing the user's place
**Files:** `frontend/app/view/agents/focusfallback.ts`, `frontend/app/view/agents/focusfallback.test.ts`, `frontend/app/view/agents/agentsurface.tsx`, `scripts/cdp/scenarios-agent-tree.mjs`
W1-18 (a worker finishing, and closing from the header), W2-30, the focus half of W3-24; decisions 7 and 10. The
fallback is a pure function of the old and new tree order and the lineage, with a table test.

Interfaces: `export const fallbackFocusAtom: PrimitiveAtom<string | null>` in `focusfallback.ts`: the row the surface
focused by itself, set by the fallback. It is cleared by any other write of `focusIdAtom` (a landing, a conductor opened
by an event, the stage handoff), by a pointer press and by any key but a digit, Enter or Backspace. Task 8's stand-down
holds only while it equals the focused id.

Acceptance:
- A focused worker that lands stays on its ended row, or goes to its lead; never the tree's first row.
- Closing an agent or run from its header focuses its neighbour; closing a worker focuses its parent.
- A focused agent whose row leaves shows a notice naming it, with Resume where its session resumes.
- Table rows: the atom is set by the fallback and cleared by another focus write, a pointer press and a non-answer key.
- Steps in `agent-tree` (a worker landing, a header close, a row removed).

### Task 6: Esc goes back on Settings and Setup, and after a key switch; `/` on Settings
**Depends on:** Task 4, Task 2 (uses `data-settings-search` and the `search-fields` scenario)
**Model:** claude-sonnet-5-5
**Chunk:** Keyboard: scroll the transcript and pane, and fix the keys that mislead
**Chunk:** Stop losing the user's place
**Files:** `frontend/app/store/keybindings/bindings.ts`, `frontend/app/store/keybindings/bindings.test.ts`, `docs/keyboard-shortcuts.md`, `frontend/app/view/jarvis/returnsurface.ts`, `frontend/app/view/jarvis/returnsurface.test.ts`, `frontend/app/view/agents/navrail.tsx`, `scripts/cdp/scenarios-search-fields.mjs`, `scripts/cdp/scenarios-agent-keys.mjs`
W4-8, W3-22, the spec's `/` line; decision 4.

Interfaces: `switchSurface(surfaceAtom, to)` in `returnsurface.ts`, the hand move the surface chords, the `g` leader and
the rail call.

Acceptance:
- `g ,` then Esc, and `g .` then Esc, return to the surface the user was on; a second Esc goes home. A field or modal on
  them keeps its Esc.
- Ctrl+5 from an agent, then Esc, returns to that agent at the same scroll.
- `/` on Settings focuses its search.
- `returnsurface.test.ts` rows: a hand switch replaces a router trail; a router jump after a hand switch pushes, and Esc
  walks back both; a hand switch onto Agent goes back through `agent:back`.
- Steps in `search-fields` (Settings and Setup Esc, `/`) and `agent-keys` (Ctrl+5 and back).

### Task 7: The zoom's Esc after a send, and the Queued line
**Depends on:** Task 1
**Model:** claude-sonnet-5-5
**Chunk:** Stop losing the user's place
**Files:** `frontend/app/view/agents/renderedview.tsx`, `frontend/app/view/agents/renderedcomposer.tsx`, `frontend/app/view/agents/cockpitzoom.tsx`, `frontend/app/view/agents/cockpitsurface.tsx`, `frontend/app/view/agents/cockpitzoommodel.ts`, `frontend/app/view/agents/cockpitzoommodel.test.ts`, `scripts/cdp/scenarios-agent-queued.mjs`
W2-25, W3-20; decision 8.

Acceptance:
- In the zoom: answer an asking session from the box, press Esc: the board shows and the agent's turn runs on.
- The zoom header's Esc hint is absent while the caret is in the box.
- With a message queued and the keyboard on the transcript, the Queued line names no key; with the caret in the box it
  says "Esc to stop and send now" as today.
- Steps in `agent-queued`.

### Task 8: Cockpit keys that never need a click, and no answer on a row you did not pick
**Depends on:** Task 6, Task 7, Task 5 (reads `fallbackFocusAtom`; adds to its `agent-tree` steps)
**Model:** claude-opus-5-5
**Chunk:** Stop losing the user's place
**Files:** `frontend/app/store/keybindings/bindings.ts`, `frontend/app/store/keybindings/bindings.test.ts`, `frontend/app/store/keybindings/equivalence.test.ts`, `frontend/app/store/keybindings/whenstate.ts`, `frontend/app/view/agents/usecockpitkeyboard.ts`, `frontend/app/view/agents/usecockpitkeyboard.test.ts`, `frontend/app/view/agents/cockpitsurface.tsx`, `scripts/cdp/scenarios-cockpit.mjs`, `scripts/cdp/scenarios-agent-tree.mjs`
W3-3, W3-33 and the key half of W2-30; decisions 6 and 7. Keep the board keys' drag, focused-button and Alt+arrow rules.

Acceptance:
- After launching from New agent onto an empty Cockpit, Enter, the arrows and Space act on the new tile with no click.
- In the zoom, `x` on a File tab and then Space returns to the board.
- A digit or Enter right after the fallback moved focus answers nothing (while `fallbackFocusAtom` equals the focused id); after a click or another key it answers as
  today.
- Steps in `cockpit-keys-on-arrival` (launch, `x` then Space) and `agent-tree` (digit after a row leaves).

### Task 9: Boards, and the brainstorm's answer field
**Depends on:** none
**Model:** claude-sonnet-5-5
**Chunk:** Keyboard: scroll the transcript and pane, and fix the keys that mislead
**Files:** `frontend/app/view/boards/boardssurface.tsx`, `frontend/app/view/boards/boardcanvas.tsx`, `frontend/app/view/boards/boardstrip.tsx`, `frontend/app/view/agents/brainstormui.tsx`, `scripts/cdp/scenarios-boards-workspace.mjs`, `scripts/cdp/scenarios-rendered-bs-question.mjs`
W4-4, W3-51, W3-46. Docs change in Task 10.

Acceptance:
- The Boards empty state names the path that works (Ctrl+P, the row, →, Ask a board about this…), not Ctrl K.
- Turning Edit on puts the keyboard on the canvas: `r`, `t` and the tool digits act with no click.
- Esc in the brainstorm's answer field leaves it, keeping the text, with the keyboard on the pane side, on the Agent
  surface and in the zoom.
- Steps in `boards-workspace` (the empty-state line, Edit then a tool key) and `rendered-bs-question` (Esc in the field).

### Task 10: The footer says the keys that act, and the docs follow
**Depends on:** Task 8, Task 2 (documents its Esc rule), Task 7 (documents the zoom's send), Task 9 (documents the brainstorm field's Esc)
**Model:** claude-sonnet-5-5
**Chunk:** Keyboard: scroll the transcript and pane, and fix the keys that mislead
**Files:** `frontend/app/cockpit/footerhints.ts`, `frontend/app/cockpit/footer-visible.ts`, `frontend/app/cockpit/footer-visible.test.ts`, `frontend/app/cockpit/hints-footer.tsx`, `frontend/app/store/keybindings/bindings.ts`, `frontend/app/store/keybindings/bindings.test.ts`, `frontend/app/store/keybindings/whenstate.ts`, `frontend/app/view/agents/panehost.ts`, `frontend/app/view/agents/panehost.test.ts`, `docs/keyboard-shortcuts.md`, `scripts/cdp/scenarios-cockpit.mjs`, `scripts/cdp/scenarios.mjs`
W3-11 (chip), W3-19, W3-31, W4-11, W3-54, W3-41, W3-29 (zoom and board chips), W3-15 (chip under the peek), and chips for
this run's new keys. A chip shows only where its key fires (`footer-visible.ts`'s rule). Bring
`docs/keyboard-shortcuts.md` in step with Tasks 2, 8 and 9 and re-date its "Verified against" line.

Interfaces: a scenario `footer-keys` in `scripts/cdp/scenarios-cockpit.mjs`, registered in `scripts/cdp/scenarios.mjs`.

Acceptance:
- With the keyboard on the pane, an `esc` chip shows; a Note in reading shows `e edit`.
- Hub with only History shows no `x close`; Hub, Sessions, Usage, Code and Setup's Memory tab show their own row keys.
- A docked question shows its digits, Enter and Backspace; a Brainstorm tab its digits, `o` and the review keys.
- In Rendered no chip says "terminal" for `b`, `c` or `⇧J`. Under a job's peek the chips show `esc`, not "entries".
- The zoom shows `i`, Esc, Space and ⇧Enter; the board its arrows, Space, Enter and `d`. The global `esc` chip says
  "back".
- Steps in `footer-keys`, one per surface or state above.

### Task 11: A finished turn keeps the reader's place
**Depends on:** Task 7, Task 1 (its step uses End)
**Model:** claude-opus-5-5
**Chunk:** Stop losing the user's place
**Files:** `frontend/app/view/agents/narrationtimeline.tsx`, `frontend/app/view/agents/narrationtimelinemodel.ts`, `frontend/app/view/agents/narrationtimelinemodel.test.ts`, `frontend/app/view/agents/transcriptcontext.ts`, `frontend/app/view/agents/renderedview.tsx`, `scripts/cdp/scenarios-transcript-live.mjs`
W3-9, decision 9. Hosts that pass no reader state (Sessions, a subagent view) keep today's fold.

Acceptance:
- During a live turn, walk up with `k`, open a step with Enter; when the turn ends the step stays open, the cursor stays on
  it and the scroll does not jump.
- Back at the end (End, Shift+G or the Latest pill), the finished turn folds into its "Worked for N" line.
- Steps in `transcript-live`.

### Task 12: Code keeps the keyboard where you are
**Depends on:** none
**Model:** claude-sonnet-5-5
**Chunk:** Code: holding Enter on Send review while its list is open types blank lines into the file, when the list was opened from the editor (seen once by a probe in run 7a019ac1)
**Chunk:** Stop losing the user's place
**Files:** `frontend/app/view/code/codereviewbar.tsx`, `frontend/app/view/code/codeagentpicker.tsx`, `frontend/app/view/code/codestore.ts`, `frontend/app/view/code/codetreepane.tsx`, `scripts/cdp/scenarios-code-handoff.mjs`, `scripts/cdp/scenarios-code-jumps.mjs`
The Send review fault (run 7a019ac1's report: caret in the editor, Alt+Shift+M, Shift+Tab to Send review, hold Enter) and
W3-23.

Acceptance:
- Held Enter on Send review with its list open closes the list once; the file has no unsaved edits and nothing is sent.
- Enter on a file in Diff opens it in Code with the tree's cursor on that file.
- Steps in `code-handoff` (the held Enter) and `code-jumps` (Diff to Code).

### Task 13: Start kickoff shows the new initiative
**Depends on:** none
**Model:** claude-sonnet-5-5
**Chunk:** Stop losing the user's place
**Files:** `frontend/app/view/jarvis/effortcreateform.tsx`, `frontend/app/view/jarvis/newinitiativecontrol.tsx`, `frontend/app/view/jarvis/hubinitiativetab.tsx`, `scripts/cdp/scenarios-auto-new.mjs`
W2-32. Open it through the router (`openTarget`, kind `effort`).

Acceptance:
- After Start kickoff, from New initiative or from an initiative's tab, Hub shows the new initiative's tab with its row
  selected.
- Steps in `auto-new`.
