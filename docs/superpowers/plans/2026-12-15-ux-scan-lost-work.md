# UX scan: work and questions that get lost

Five confirmed bugs from the live-use scan of 12-15, each of which loses something the user typed, a question an agent
asked, or a run. The initiative's done line, non-goals and failure criteria are in
`C:/Users/kael02/IdeaProjects/obsidian_vault/efforts/1e342cdc-1aa2-4bf7-a6c7-58e05b4e82ac-kickoff.md`: read it first.
The findings' full steps and screenshots are in the main checkout, outside git:
`C:/Users/kael02/IdeaProjects/waveterm/.superpowers/ux-scan/w1/report.md` and `.../w3/report.md`, by the ids named below.

They were found on 59b0bdd93 and main has moved. Each task first checks the bug is still there by its steps; one that is
gone says so in its report, keeps the scenario step that shows it, and changes nothing else. Every scenario step below
must fail before the fix and pass after it, and the report says both were seen. The tasks share no files.

**Effort:** effort:1e342cdc-1aa2-4bf7-a6c7-58e05b4e82ac
**Verify:** `node scripts/verify.mjs ./pkg/agentask ./pkg/wshrpc/wshserver`
**Check:** `task check:ts`
**Final:** `node scripts/cdp/final-verify.mjs workspace-file rendered-bs-question boards-ask diff-comments code-handoff dag-lifecycle agent-rendered`

### Task 1: Two hosts can show one file, and a broken tab cannot take the app down
**Depends on:** none
**Chunk:** Zooming a session in the Cockpit blanks the whole app when Agent shows its File tab
**Files:** `frontend/app/monaco/monaco-react.tsx`, `frontend/app/monaco/editormodels.ts`, `frontend/app/monaco/editormodels.test.ts`, `frontend/app/element/errorboundary.tsx`, `frontend/app/view/agents/workspacepane.tsx`, `frontend/app/view/agents/workspacefiletab.tsx`, `frontend/app/view/code/codepeekstore.ts`, `frontend/app/view/code/codepeekstore.test.ts`, `scripts/cdp/scenarios-workspace-file.mjs`

**What to build:** (W3-35.) The Agent surface stays mounted off-screen, so when the Cockpit zoom opens the session Agent has
focused, both draw the same File tab. `acquireModel` in `monaco-react.tsx` then calls `createModel` a second time on one
`wave://editor/<path>` uri, which throws inside an effect, and with no error boundary above it React unmounts the whole app.

Editors on one path share one model, and the model is disposed when its last holder goes, except a kept one
(`keepModel`), whose caller still owns disposing it. Keep what a kept model does today: its undo history outlives its
editor, and text that moved on meanwhile replaces it. A read-only holder must not overwrite the text of an editor that has
unsaved changes: while an editable holder is on a model, only an editable holder's `text` prop is written to it, both when a
holder acquires the model and in the effect that keeps the model in step with the prop. With read-only holders alone, the
prop is written as today. Put the counting and that rule in `editormodels.ts`, so a unit test reaches both, and have
`monaco-react.tsx` ask it.

Sharing the model is not enough for the File tab to survive: both `FileTab`s show the one peek in `codePeekAtom`, under the
same block and path. Leaving the zoom unmounts its `FileTab`, whose cleanup (`closePeekAt`) clears the peek, and Agent's
`FileTab` reads its shown peek going away as a close and closes the tab. The peek lives until its last host leaves: each
mounted `FileTab` holds the peek at its block and path, and only the last one to let go closes it. Closing the peek itself
(Esc, its close button, Open in Code) still closes the tab everywhere, as today. Keep the holders in `codepeekstore.ts`.

Second, a tab of the workspace pane that throws shows an error in its own place, with the tab strip, the other tabs and the
app working; switching tab or reopening it tries again. `errorboundary.tsx` has only a boundary that renders nothing: give
this one a visible message. It replaces the tab's content in place, with no motion of its own.

**Acceptance:**
- unit tests of the model holders: two holders of one path, released in either order; a kept model; a read-only holder
  beside an edited one, on acquire and on a later change of its text
- unit tests of the peek's holders: of two at one block and path, the first to leave keeps the peek and the last closes it;
  a holder elsewhere does not keep it
- a new step in `workspace-file`: a File tab shown on Agent, then the same session zoomed in the Cockpit, shows the file in the
  zoom, the app stays up, and back on Agent the tab still shows its file
- a step for the pane's error state. No product hook is needed to make a tab throw: the step opens, through
  `openWorkspaceTab` from the page as the scenario's other steps reach the stores, a `file` tab object whose `line` is a
  getter that throws while a flag on `window` is set. `FileTab` reads `tab.line` as it renders and the strip never does. The
  step sees the message in the tab's place, another tab still working, and, with the flag cleared, the tab drawn again after
  switching away and back

### Task 2: An open question comes back after a reload
**Depends on:** none
**Chunk:** After a reload an agent's open question can only be answered in its terminal
**Files:** `frontend/app/view/agents/agentaskstore.ts`, `frontend/app/view/agents/agentaskstore.test.ts`, `frontend/app/view/agents/liveagents.ts`, `scripts/cdp/scenarios-agent-rendered.mjs`

**What to build:** (W1-52, 3 of 3 reloads.) `agentaskstore.ts` expects the broker to send a persisted `agent:ask` again when the
window subscribes. It never does: `Subscribe` in `pkg/wps/wps.go` only registers the route, and nobody reads the retained
event. `agentstatusstore.ts` had the same gap and closes it with `readRetainedStatus` and `seedAgentStatus`: read the block's
retained event once, when its atom is first made. Do the same for asks. A retained clear restores nothing, a live event that
arrived first wins, and a retained raise whose answer was already sent stays locked or cleared as the server has it.

The question must also read as open: `liveagents.ts` drops an ask that `isAskStale` judges older than the status, so check
that the restored ask passes it after a reload, for a question raised through the structured ask and for a run lead's.

**Acceptance:**
- unit tests: the retained raise is restored, a retained clear is not, a live event beats the retained read in both orders
- a step in `agent-rendered` reloads the app with a question open, then finds the agent asking and its card with the
  options, and answers it from the card. The scenario's `raiseAsk` puts the ask on a fixture roster with `withAsk`, which
  bypasses `liveagents.ts`, and a reload drops that roster, so after the reload the step reads the live roster and never
  re-runs `raiseAsk` or sets `devMockAgentsAtom`. The agent is on the live roster only with a retained status: publish one
  with `persist: 1` before the reload, as `publishIdle` in `scenarios-agent-workers.mjs` does, and reload with `h.reload()`.
  The answer is caught at `AnswerAgentCommand` as the scenario's other ask steps do, patched again after the reload. Steps
  that need the fixture roster must still have it, so this one goes last or puts the roster back

### Task 3: Cancelling an unfinished run always asks
**Depends on:** none
**Chunk:** DAG Cancel ends a run with no question when no task worker is live
**Files:** `frontend/app/view/agents/runactions.ts`, `frontend/app/view/agents/runactions.test.ts`, `docs/orchestrator-guide.md`, `scripts/cdp/scenarios-dag.mjs`

**What to build:** (W1-57.) `confirmCancelRun` skips its dialog when no worker is live, so a run whose tasks are all merged and whose
lead is wrapping up ends on one click and its branch never lands. Ask for every run that is not finished. With no live
worker the text says what is lost: the run stops, and work on its branch that has not landed stays there. Callers do not
change. Correct the **Cancel** bullet in `docs/orchestrator-guide.md` (it says "cancels on the first click" and "treat the button as
immediate"), dropping its link to Rough edges: that section has no entry for Cancel, so nothing changes there.

**Acceptance:**
- the existing `confirmCancelRun` table covers no live worker, one and several
- only "cancels directly when no workers are live" is deleted. "a refused cancel reaches onError" and "no onError still logs"
  are the only cover of a failed cancel, so they stay: they confirm first (the pushed modal's `onConfirm`) and keep their
  error assertions. "a channel-less cancel reaches onError without the RPC" is unchanged
- a step in `dag-lifecycle` presses the DAG header's Cancel with no worker live, sees the dialog, backs out, and the run is
  still running

### Task 4: What you typed is still there when you come back
**Depends on:** none
**Chunk:** Typed text is lost on a switch: brainstorm answer, board question, diff comment
**Files:** `frontend/app/view/agents/brainstormui.tsx`, `frontend/app/view/agents/brainstormcheck.tsx`, `frontend/app/view/agents/brainstormpane.tsx`, `frontend/app/view/agents/brainstormdraft.ts`, `frontend/app/view/agents/brainstormdraft.test.ts`, `frontend/app/view/boards/boardtalk.tsx`, `frontend/app/view/boards/boardaskform.tsx`, `frontend/app/view/boards/boardssurface.tsx`, `frontend/app/view/boards/boarddrafts.ts`, `frontend/app/view/boards/boarddrafts.test.ts`, `frontend/app/view/agents/diffcommentcard.tsx`, `frontend/app/view/agents/diffcommentlayer.ts`, `frontend/app/view/agents/diffcomments.ts`, `frontend/app/view/agents/diffcomments.test.ts`, `frontend/app/view/agents/diffpane.tsx`, `frontend/app/view/agents/filessurface.tsx`, `scripts/cdp/scenarios-rendered-bs-question.mjs`, `scripts/cdp/scenarios-boards-ask.mjs`, `scripts/cdp/scenarios-files.mjs`

**What to build:** (W3-45, W3-52, W3-57.) Three text fields lose what is typed when their view is built again, so a switch of
tab, agent or surface empties them. The brainstorm and board fields keep it in component state. The message box already
keeps its draft outside the component (`composerDraftAtom` in `agentcomposer.tsx`): follow it for those two.

Brainstorm answers. `useAnswer(agent, kind)` in `brainstormui.tsx` is told no question, so its callers pass which draft it
holds. Every key starts with the brainstorm's file (`BrainstormState.path`), so the Agent pane and the Cockpit zoom share it:
- a talk question, by its `n`. The judging view and the question that follows it have one `n` and share the draft
- a builder question (`brainstormcheck.tsx`), by its place and its text: a later check's question 1 is another question
- the line typed while no question is open (`LineBar`, drawn by `brainstormpane.tsx` and `brainstormcheck.tsx`), one per
  brainstorm, apart from every question's

Board questions. `boardssurface.tsx` renders both fields and passes each what it keys on:
- the ask box (`BoardTalk`), by board id
- the ask form (`BoardAskForm`), its name and question together, by the request that opened it: its kind, its project
  (`channelId`), and for `about` the thing it is about, for `handoff` the board it copies, for `briefing` that board and the
  turn. So the new-board form has one draft per project and no other form's text shows in it. `NewBoardDialog`, the same
  form for a project with no board yet, shares the new-board draft
- a `briefing` form starts from its `initialQuestion` only when it has no draft; a draft wins
- Cancel, a board made, and the second Esc below clear the draft. Every other way out keeps it (a surface or project
  switch, a click outside the dialog, its X). Coming back does not reopen the form; opening it again shows the text

Diff comment. Its text is already outside the component: `commentDraftAtom` in `diffcomments.ts` is module-level, so that the
card comes back, and it comes back empty for another reason. Reproduce it first, find what empties it, fix that, and name the
cause in the report. `diffpane.tsx` and `filessurface.tsx` are listed for the case that it is there; leave them alone if it is
not. The draft also names no source, so another source with the same path and refs shows it and would save it to its own
batch: record the source's key on the draft, and draw and save it only under that source. There is still one open comment
at a time, as today.

A sent or saved text clears its draft, and only its own; one that fails to send keeps it.

Esc over typed text in the diff comment, the ask form or the dialog asks for a second press before it drops the text, as the
note editor does (`workspacenotetab.tsx`: "esc again discards your changes"); typing again, or leaving, takes the first press back. With
nothing typed, or a briefing's question left as it came, one Esc closes as today. The ask form has two Esc paths, its own
`onKeyDown` and the `setBoardFormEscape(closeForm)` in `boardssurface.tsx` that answers when the focus is on a button: both
follow the one rule. The dialog's Esc is `ModalShell`'s window listener, so its body takes the key first. The Cancel buttons
still drop at once. The only new visual state is the hint line's words changing to say a second Esc drops the text: they
change in place, with no motion.

**Acceptance:**
- unit tests of the keying: another question, board, form or brainstorm does not see the draft, a builder question and the
  line box are apart from a talk question, and sending clears only its own; a diff draft is not another source's
- `rendered-bs-question`: type an answer, switch agent and back, and pane tab and back; the text is there
- `boards-ask`: type a question, switch surface and back; the text is there; one Esc on a filled new-board
  form keeps it, with the focus in a field and on a button, a surface switch keeps it for the next opening, and a second Esc
  drops it
- `diff-comments`: type a comment, switch surface and back; the text is there; one Esc keeps it and a second drops it

### Task 5: The send menu in Code takes the keyboard
**Depends on:** none
**Chunk:** Code's send menu leaves the keyboard in the editor, so picking an agent types into the file
**Files:** `frontend/app/view/code/codeagentpicker.tsx`, `frontend/app/view/code/codereviewbar.tsx`, `frontend/app/view/code/codepathbar.tsx`, `scripts/cdp/scenarios-code-handoff.mjs`

**What to build:** (W3-59.) Alt+Shift+M opens the agent list but the focus stays in the editor, so Down moves the caret and Enter puts a
line in the file. Opened by a click, Down does nothing either. When the list opens, by key or click, its first row takes the
focus; Up and Down move between rows and wrap, Enter picks, Esc closes it. However the list closes (Esc, a pick, a click
outside, the shortcut again) the focus goes back to where it was when the list opened: the editor when opened by key, the button when
opened by click. Sending a review can take that button away with the bar; the focus then goes to the editor. The Enter that
picks must not reach the editor the focus returns to. In Send to agent the note field above the rows is reached with
Shift+Tab, and Up and Down in it stay the field's. Both
senders that use the list (Send to agent, Send review) behave the same, with no agent running too, where its one button is the
row. Use the app's existing menu key handling if there is one that fits. Name the close and open moment it uses today; it
adds no motion.

**Acceptance:**
- `code-handoff`: with the caret in the editor and a comment saved, Alt+Shift+M, Down, Enter sends the review to the second
  agent, the file is unchanged and the caret is back in the editor; a second step opens it and presses Esc, and the caret is back in the editor
