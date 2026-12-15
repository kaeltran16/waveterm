# UX scan, lost work, second fix round: leftovers in what the run built

Leftovers of `docs/superpowers/plans/2026-12-15-ux-scan-lost-work.md`, found by its workers. The final stage passed before this
round, so everything it covers must work as it does now. The tasks share no files.

**Effort:** effort:1e342cdc-1aa2-4bf7-a6c7-58e05b4e82ac
**Verify:** `node scripts/verify.mjs ./pkg/agentask ./pkg/wshrpc/wshserver`
**Check:** `task check:ts`
**Final:** `node scripts/cdp/final-verify.mjs workspace-file rendered-bs-question boards-ask diff-comments code-handoff dag-lifecycle agent-rendered`

For both tasks: run the app with `ARC_FINAL_OUT=<mktemp dir> node scripts/cdp/final-verify.mjs <scenario>`, one run at a time, and only with
at least 6 GB of physical memory free. Wait at most 45 minutes for that. If it does not come, or the system stops a run for low
memory, commit and list what was not seen under Not verified. Stop only an app your own run started, by PID. Scenario steps wait on a
condition with a deadline, never a fixed sleep.

### Task 1: An edit typed on a brainstorm part is still there when you come back
**Depends on:** none
**Files:** `frontend/app/view/agents/brainstormpane.tsx`, `frontend/app/view/agents/brainstormreview.tsx`, `frontend/app/view/agents/brainstormcheck.tsx`, `frontend/app/view/agents/brainstormdraft.ts`, `frontend/app/view/agents/brainstormdraft.test.ts`, `scripts/cdp/scenarios-rendered-bs-question.mjs`

**What to build:** The Edit box of a part (`PartRow` in `brainstormpane.tsx`, `ReviewRowView` in `brainstormreview.tsx`) keeps `editing` and
`draft` in component state, so another agent, another pane tab or another surface drops the typed text, as the answer boxes did
before this run. Keep the edit in `brainstormdraft.ts`, keyed by the brainstorm's file and the part's id, so both views of one part
share it. No edit open is distinct from an edit with empty text. A part with an open edit comes back with its box open, and its
row open, holding the text.

Edit still starts from the part's current body. Esc still cancels with one press and drops the text, and a send that went through
clears it; a failed send keeps it. Text typed while a send is out stays, as `clearSentAnswer` does. The box takes the focus when
Edit is pressed, not when it comes back with the pane. No new motion: the box appears with the reveal it has today.

**Acceptance:**
- unit tests beside the existing ones: two parts of one file and one part id in two files do not share an edit; a send clears only
  the text it sent
- a `rendered-bs-question` step: press Edit on a part in the Brainstorm tab, type, switch agent and back, then pane tab and back; the
  box is open with the text, and Esc closes it. It fails before the fix and passes after

### Task 2: One send list at a time in Code, and no error from the diff's +
**Depends on:** none
**Files:** `frontend/app/view/code/codepathbar.tsx`, `frontend/app/view/code/codereviewbar.tsx`, `frontend/app/view/code/codereviewstore.ts`, `frontend/app/view/code/codeagentpicker.tsx`, `frontend/tailwindsetup.css`, `scripts/cdp/scenarios-code-handoff.mjs`, `scripts/cdp/scenarios-files.mjs`

**What to build:** Two small fixes.

Alt+Shift+M while Send to agent's list is open draws the review list over it. Opening the review list closes Send to agent's,
and the focus lands on the review list's first row. Closing that list then gives the focus back to where it was before the
first list opened (the editor, or the button), never to a row of the closed list.

A click on the `+` of a diff line logs the window error `className.includes is not a function`: Monaco reads `className` as a string off the
event's target, and the target is the icon's svg. Let the svg take no pointer events, so the `+`'s own node is the target. Its hover look,
size and click stay as they are.

**Acceptance:**
- a `code-handoff` step: open Send to agent, press Alt+Shift+M; only the review list is open with its first row focused; Esc leaves
  no list open and the focus where it started
- `diff-comments` step 1 also checks that clicking the `+` raised no window error, and still opens the draft
- both fail before the fix and pass after
