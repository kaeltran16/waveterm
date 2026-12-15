# UX scan, lost work: five leftovers

Read first: `C:\Users\kael02\IdeaProjects\obsidian_vault\efforts\1e342cdc-1aa2-4bf7-a6c7-58e05b4e82ac-kickoff.md`, and weigh every call
against it (its done line, non-goals and failure criteria). The lead decides what this plan leaves open and records it.

These are leftovers of run 4c1ff75d, landed as 9150d5e1f (`wsh runs show 4c1ff75d-d6bc-4568-9a7d-1e0a25bf8f05`). What that run built
passed 174 of 174 steps and must work as it does now. The tasks share no files.

**Effort:** effort:1e342cdc-1aa2-4bf7-a6c7-58e05b4e82ac
**Verify:** `node scripts/verify.mjs ./pkg/agentask ./pkg/wshrpc/wshserver`
**Check:** `task check:ts`
**Final:** `node scripts/cdp/final-verify.mjs agent-rendered diff-comments code-handoff rendered-bs-question workspace-file`

For every task: run the app with `ARC_FINAL_OUT=<mktemp dir> node scripts/cdp/final-verify.mjs <scenario>`, one run at a time, and only
with at least 6 GB of physical memory free. Wait at most 45 minutes for that. If it does not come, or the system stops a run for low
memory, commit and list what was not seen under Not verified. Stop only an app your own run started, by PID. A scenario step waits on
a condition with a deadline, never a fixed sleep. No new motion: each view keeps the reveal it has.

### Task 1: An open question stays on screen while the agent's other tools work
**Depends on:** none
**Files:** `frontend/app/view/agents/liveagents.ts`, `frontend/app/view/agents/agentsviewmodel.ts`, `frontend/app/view/agents/agentsviewmodel.test.ts`, `pkg/wshrpc/wshserver/wshserver_ask.go`, `pkg/wshrpc/wshserver/wshserver_ask_test.go`, `scripts/cdp/scenarios-agent-rendered.mjs`

**What to build:** A turn that asks and calls other tools at once reports `working` from those tools while the question is still open. The
server knows this: `retireAskOnResume` in `wshserver_ask.go` keeps the ask while the transcript shows it unanswered, and otherwise
publishes a clear before it publishes the status. The frontend then decides again from timestamps alone (`isAskStale`, used in
`liveagents.ts`) and hides the card of a question the server kept.

Let the server alone retire asks: remove `isAskStale` and its grace constant with their tests, and have `liveagents.ts` pass the ask
it holds. Correct the Go comment that says it mirrors the frontend's constant. This was found by reading, so show it failing first.

Before removing it, check each case the frontend rule covered and confirm the server publishes a clear for it: an ask rejected or
interrupted in the agent's terminal, a harness whose transcript the server cannot read for an open question (pi), and a working
status for a block whose ask the server's registry does not hold while a window still shows its card. Arc does not restart wavesrv
under an open window, so that last case needs a fix only if you find a real way into it. A question that is over must not stay on screen.

**Acceptance:**
- an `agent-rendered` step: with a question open on an agent, a working status more than 2 s newer than the ask arrives with no clear;
  the agent still reads asking in the tree and the header, and its card still answers. It fails before the fix and passes after
- the same step, or one beside it: when the clear arrives, the card goes and the agent no longer reads asking
- Go tests cover any case above that the existing ask tests do not

### Task 2: A typed diff comment stays when you comment on other lines
**Depends on:** none
**Files:** `frontend/app/view/agents/diffcomments.ts`, `frontend/app/view/agents/diffcomments.test.ts`, `frontend/app/view/agents/diffcommentlayer.ts`, `frontend/app/view/agents/diffcommentcard.tsx`, `frontend/app/view/agents/diffcommentmodel.ts`, `frontend/app/view/agents/diffcommentmodel.test.ts`, `scripts/cdp/scenarios-files.mjs`

**What to build:** Opening a comment on other lines, or editing a saved comment, replaces the one draft in `commentDraftAtom` and loses its
text. Keep a draft per set of lines (what `sameLines` compares). A draft with typed text keeps its box open in its place when another
opens, so the text stays in view; a box with nothing typed closes when another opens, as today. Nothing asks for confirmation.

Each box is on its own: typing, adding, cancelling and the two-press Esc act on that box only, and leave the others as they are.
Commenting again on lines whose box is open puts the focus in it and keeps its text. Each draft still belongs to the source it was
typed on, and its lines stay marked while its box is open. The box's field id is single today and has to become one per draft.

A comment opened for edit whose text is still its saved note has nothing typed, as `escapeDraft` already treats it: it closes when
another box opens, and Esc closes it on one press.

Today a box takes the focus as it mounts. With several open, only the one last opened or typed in does: coming back to the surface,
or to a file, puts the focus in that box if it is among those drawn, and in none of the others.

**Acceptance:**
- unit tests: opening on other lines keeps a typed draft and drops an empty one; adding, cancelling and Esc on one draft leave the
  other; editing a saved comment keeps a typed draft elsewhere; an edit whose text is unchanged is dropped when another box opens, and
  a changed one is kept; a draft is still shown only on its own source
- a `diff-comments` step: type on one line, press the `+` of another and type there; both boxes are open with their text; add the
  second, and the first still holds its text. It fails before the fix and passes after
- the same step, or one beside it: with both boxes typed in, the first one last, leave the Diff surface and come back; both are open
  with their text and the focus is in the first
- every existing `diff-comments` step passes unchanged

### Task 3: Holding Alt+Shift+M opens the review list once, and only one list shows
**Depends on:** none
**Files:** `frontend/app/view/code/codereviewbar.tsx`, `frontend/app/view/code/codereviewstore.ts`, `frontend/app/view/code/codeagentpicker.tsx`, `frontend/app/store/keybindings/bindings.ts`, `frontend/app/store/keybindings/types.ts`, `frontend/app/store/keybindings/dispatcher.ts`, `frontend/app/store/keybindings/dispatcher.test.ts`, `scripts/cdp/scenarios-code-handoff.mjs`

**What to build:** Two fixes in Code's review bar.

`code:send-review` toggles the send list, so the key's auto-repeat flips it open and closed while it is held. A held key acts once; a
second press still closes the list. The repeat must not reach the editor or the page either. Every other binding keeps repeating as it
does now.

The comment-count button's list has its own open state, so Alt+Shift+M over it draws the send list on top. Opening either list of
the bar closes the other. The focus rules stay: the send list takes the focus on its first row, and closing it gives the focus back
to where it was before the first list opened, never to a row of a closed list.

`useListFocus` in `codeagentpicker.tsx` holds that rule, and takes the focused element as the opener when no other agent list is open.
The comment list is not one it knows, so with the focus on a comment row (the user tabbed into the list) it records that row. The
opener has to be what had the focus before the comment list opened. Code's Send to agent list uses the same hook and keeps its
behavior.

**Acceptance:**
- a `dispatcher` test: a repeated keydown on a binding that acts once is claimed and not run, and one on any other binding runs
- a `code-handoff` step with real key events: hold Alt+Shift+M through several repeats, and the send list is open and stays open;
  release and press again, and it closes
- a `code-handoff` step: open the comment list, press Alt+Shift+M; only the send list is open with its first row focused, and Esc
  leaves no list open. It does this twice, the second time with the focus on a comment row before the key, and each time Esc puts the
  focus where it was before the comment list opened. Both steps fail before the fix and pass after

### Task 4: An edit on an unchanged part or a note shows in the check review
**Depends on:** none
**Files:** `frontend/app/view/agents/brainstormreview.tsx`, `frontend/app/view/agents/brainstormdraft.ts`, `frontend/app/view/agents/brainstormdraft.test.ts`, `scripts/cdp/scenarios-rendered-bs-question.mjs`

**What to build:** The check review lists the parts under "Yours, unchanged" and "What the agent found" (notes) only as links that
open their text, both through `PartLinks` in `brainstormreview.tsx`. The design has Edit on both kinds (`PartRow` in
`brainstormpane.tsx`). An edit started there is kept (`partEditAtom`) but nothing in the review shows it, so it looks lost.

While a part in either line has an open edit, show its edit box in the review, under the line, holding the text, without a press. Reuse
the box of the review's rows (`ReviewRowView`, same file) rather than writing a second one: the same keys, the same send, the same
rule for text typed while a send is out. It
takes no focus when it comes back with the pane. When the edit is sent or cancelled, the part is a plain link again. Several parts
with open edits each show theirs. The review gets no Edit button of its own on these links.

**Acceptance:**
- a `rendered-bs-question` step: start an edit in the design on a part that the check leaves unchanged, open the check review; the box
  is there with the text; Esc closes it and the link stays. It fails before the fix and passes after
- the same step does it on a note too, with both edits open at once: each box is under its own line with its own text, and Esc in one
  leaves the other. If the scenario's file has no note, add one to it there
- the existing check-review step passes unchanged

### Task 5: Clicking the tab of a view that failed tries it again
**Depends on:** none
**Files:** `frontend/app/view/agents/workspacepane.tsx`, `frontend/app/view/agents/workspacestore.ts`, `frontend/app/view/agents/workspacemodel.ts`, `frontend/app/view/agents/workspacemodel.test.ts`, `frontend/app/element/errorboundary.tsx`, `scripts/cdp/scenarios-workspace-file.mjs`

**What to build:** A pane tab that failed to draw shows its error in place and tries again on a switch away and back. Clicking that tab
while it is the active one does nothing, because activating the active tab changes no state. Make that click draw it again, and say so
in the error's hint. A click on an active tab that drew fine must not remount it or change anything: it would lose its scroll position.

**Acceptance:**
- a `workspace-file` step, beside the one for a File tab that throws: with the error shown and the tab able to draw again, one click
  on that tab draws it, with no switch. It fails before the fix and passes after
- the same step: a click on the active tab once it is drawn leaves its view in place (the same DOM node)
