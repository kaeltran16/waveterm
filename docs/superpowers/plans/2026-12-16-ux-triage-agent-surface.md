# UX scan triage, batch W: the Agent surface after keep-your-place

**Effort:** effort:1e342cdc-1aa2-4bf7-a6c7-58e05b4e82ac
**Spec:** `docs/superpowers/specs/2026-12-16-ux-triage-agent-surface-design.md` (each task's decision is numbered there)
**Verify:** `node scripts/verify.mjs ./pkg/remotemode`
**Check:** `task check:ts`
**Final:** `node scripts/cdp/final-verify.mjs footer-keys rendered-bs-mockup rendered-bs-question cockpit-thumbs transcript-arc auto-tile brainstorm-working transcript-initiative agent-queued code-changed code-handoff jobs hub-initiatives boards-ask workspace-run agent-tree-rail hub-timeline`

Rules for every task: each new scenario step must fail on the base and pass after (say in the report if it was not
watched failing, and why). Steps wait on a condition with a deadline, never a fixed sleep. One app run at a time,
started only with 6 GB free. No test touches the user's installed Arc, its store, its processes or `~/.claude.json`.
Logic changes get a row in the function's existing table test. Words are the app's own; no new design tokens; no
shortcut hints inside buttons.

### Task 1: The footer's fullscreen chips, Enter on the Mockups list, the rail at 1000x700
**Depends on:** none
**Chunk:** Triage fixes on the Agent surface, after keep-your-place lands
**Files:** `frontend/app/cockpit/footerhints.ts`, `frontend/app/cockpit/footer-visible.test.ts`, `frontend/app/store/keybindings/bindings.ts`, `frontend/app/store/keybindings/bindings.test.ts`, `docs/keyboard-shortcuts.md`, `frontend/app/view/agents/navrailwidth.ts`, `frontend/app/view/agents/navrailwidth.test.ts`, `frontend/app/view/agents/navrail.tsx`, `scripts/cdp/scenarios-cockpit.mjs`, `scripts/cdp/scenarios-rendered-bs-mockup.mjs`

W3-5, W3-56 (Enter), W1-39: spec decisions 1, 2 and 3.

**Acceptance:**
- At rest on the Agent surface in terminal mode the footer shows "f full" and no "F11 full"; with the keyboard in the
  terminal (where `f` does not fire) it shows "F11 full". The existing `footer-visible.test.ts` row that pins both
  changes to match. `footer-keys` gains a step showing both cases.
- On the Mockups list, Enter opens the selected mockup in the canvas window, not in marking mode; the footer shows its
  chip there; `docs/keyboard-shortcuts.md` lists it. `bindings.test.ts` row; `rendered-bs-mockup` step: Enter on a
  selected row opens the window on that board.
- `navRailCollapsed` takes the rail's measured available height (between the app bar and the hints footer, not the
  window's height) and collapses when the labelled items do not fit (table rows in `navrailwidth.test.ts`: the height
  a 1000x700 window leaves collapses, a tall one does not). `footer-keys` step at 1000x700:
  on Cockpit, Hub and Agent, the Settings item's bottom is at or above the footer's top.

### Task 2: Brainstorm option details keep their lines; no "next question" with none left
**Depends on:** none
**Chunk:** Triage fixes on the Agent surface, after keep-your-place lands
**Files:** `frontend/app/view/agents/brainstormui.tsx`, `frontend/app/view/agents/brainstormpane.tsx`, `frontend/app/view/agents/renderedbsquestion.tsx`, `frontend/app/view/agents/renderedbsrows.tsx`, `frontend/app/view/agents/workspacekickoff.tsx`, `frontend/app/view/agents/rangestrip.tsx`, `scripts/cdp/scenarios-rendered-bs-question.mjs`, `scripts/cdp/scenarios-brainstorm-working.mjs`

W1-4, W1-6: spec decisions 4 and 5.

**Acceptance:**
- An option whose `detail` holds line breaks and aligned columns draws them, in every place listed (grep `o.detail`).
  `rendered-bs-question` step with a multi-line detail: the drawn detail's text has the line breaks and its height
  is more than one line.
- `WorkingMain` shows "The next question comes after." only while `questionTrack(f)` has a "now" or "ahead"
  segment. `brainstorm-working` step 1 (a "now" segment) keeps the line; step 5 (no question, no open part) now
  expects no line, and fails on the base.

### Task 3: Arc's own messages, and the Cockpit tile's transcript and name
**Depends on:** none
**Chunk:** Triage fixes on the Agent surface, after keep-your-place lands
**Files:** `frontend/app/view/agents/arcmessage.ts`, `frontend/app/view/agents/arcmessage.test.ts`, `frontend/app/view/agents/arcmessagerow.tsx`, `frontend/app/view/agents/transcriptcontext.ts`, `frontend/app/view/agents/transcriptlayout.ts`, `frontend/app/view/agents/transcriptlayout.test.ts`, `frontend/app/view/agents/cockpitthumbnail.tsx`, `pkg/remotemode/web/static/projectors.js`, `pkg/remotemode/web/static/chatmodel.js`, `pkg/remotemode/web/chatmodel.test.js`, `scripts/cdp/scenarios-transcript-arc.mjs`, `scripts/cdp/scenarios-cockpit-thumbs.mjs`, `scripts/cdp/scenarios-auto-tile.mjs`

W1-65, W1-51, W3-13, W1-17, W2-8 (prompt and name), W1-44: spec decisions 6, 7 and 8. The quick-run flag rides on
`TranscriptContext`, which `useTranscriptContext` fills from `runAtom(agent.runId)` (the lineage records only runs
that give a role), not on `RunRole`. Every quick run counts, judges and workflow scans included. If the brief card's
role type needs a value for it, widen the ArcMessage's `role` field, not `RunRole`. A typed `/compact` arrives as a
`command` entry: the layout's command case must ask `arcMessageOf` too.

**Acceptance:**
- `arcmessage.test.ts` rows: a quick run's first prompt is a brief; a `command` entry `/compact` whose args are each
  mirrored Arc instruction text is Arc's, and a user's own `/compact focus on x` is not; each of `endLine`'s shapes (exited N, killed from
  its row, cut off by an Arc restart, with and without ` on <chunk>`) is a job end; a plain prompt stays null.
- `transcriptlayout.test.ts` row: a chained command whose `dag submit` part printed the refusal and whose last part
  exited 0 stays a step, not a Plan submitted card; an accepted submit still makes the card.
- `transcript-arc` step: the three new kinds draw as centred events, none as a user bubble, and the job line's
  backticks are not turned into markdown.
- `cockpit-thumbs` step: a lead's tile shows the folded brief, a conductor's tile the folded kickoff, and the
  conductor's tile name reads "Conductor: <initiative>" as its tree row does.
- `task sync:remoteweb` run and `projectors.js` committed; `projectors.test.js` (Verify) passes. `chatmodel.test.js`
  row: `arcLabel` gives each new kind its own label, none "Brainstorm".
- `auto-tile`'s working step expects the conductor tile's new name and passes.

### Task 4: The chunk card says what `effort advance` did, and counts after it
**Depends on:** none
**Chunk:** Triage fixes on the Agent surface, after keep-your-place lands
**Files:** `frontend/app/view/agents/initiativecards.ts`, `frontend/app/view/agents/initiativecards.test.ts`, `frontend/app/view/agents/wshcards-initiative.tsx`, `scripts/cdp/scenarios-transcript-initiative.mjs`

W2-3: spec decision 9. Do not edit `wshcall.ts` (a phone-bundle source Task 3's bundle covers). `advance` logs no
effort event for an activation (`pkg/jarvis/effortops.go`), so the kind is told in `initiativecards.ts` by the chunk's
"activated" note nearest the call's time versus a chunk-done event.

**Acceptance:**
- `initiativecards.test.ts` rows in the existing `effort-advance` table: an advance whose nearest record is a chunk's
  "activated" note reads as that chunk's status row (active), not chunk-done; the existing done rows hold.
- The card's progress is the record's as of the call's end: read once the call has ended, then fixed, so a later
  advance does not change an older card. `transcript-initiative` step: an activating advance draws no "Chunk done"; a done advance's card
  reads "1 of 3 done" once the call has ended.

### Task 5: The message box: a draft's border, long names, and W3-14 deferred
**Depends on:** none
**Chunk:** Triage fixes on the Agent surface, after keep-your-place lands
**Files:** `frontend/app/view/agents/renderedcomposer.tsx`, `frontend/app/view/agents/renderedmode.ts`, `frontend/app/view/agents/renderedmode.test.ts`, `scripts/cdp/scenarios-agent-queued.mjs`, `docs/deferred.md`

W3-4, W3-26: spec decisions 10 and 11. Add W3-14 to the top of `docs/deferred.md` with the spec's reason (a startup
SessionStart reports no status; `planEmission` in `cmd/wsh/cmd/wshcmd-agenthook.go`) and its revive condition.

**Acceptance:**
- `renderedmode.test.ts` row: a name longer than the constant is cut with "…" in the placeholder; a short one is whole.
- `agent-queued` steps: a box with a draft and no focus has a border colour different from the same box focused;
  with a long agent name the placeholder fits on one line (its scrollHeight equals one line's height).

### Task 6: Code: Keep mine and save; Sent N comments
**Depends on:** none
**Chunk:** Triage fixes on the Agent surface, after keep-your-place lands
**Files:** `frontend/app/view/code/codestore.ts`, `frontend/app/view/code/codestore.test.ts`, `frontend/app/view/code/codestalebar.tsx`, `frontend/app/view/code/codereviewbar.tsx`, `frontend/app/view/code/codereviewstore.ts`, `frontend/app/view/agents/commentsendbar.tsx`, `scripts/cdp/scenarios-code-changed.mjs`, `scripts/cdp/scenarios-code-handoff.mjs`

W3-58, W3-60 (sent): spec decisions 12 and 13. Reuse Diff's `SentNote` (export it from `commentsendbar.tsx`) rather
than a second copy. The note is kept per project path and cleared by the next comment in it; `codereviewbar.tsx`
returns null at 0 comments today, so it must still draw the note then.

**Acceptance:**
- `codestore.test.ts` row: keeping mine writes the draft over a disk copy that moved, clears the draft, the conflict
  and the stale bar; a plain save over a moved disk copy is still refused.
- `code-changed` step: with a draft in a file an agent changed, "Keep mine and save" puts the draft's text on disk and
  the bar goes away.
- `code-handoff` step: after sending, Code shows "Sent 1 comment to <agent>"; adding the next comment removes it.

### Task 7: An ended job's row and peek
**Depends on:** none
**Chunk:** Triage fixes on the Agent surface, after keep-your-place lands
**Files:** `frontend/app/view/agents/jobrow.tsx`, `frontend/app/view/agents/shelltaskpeek.tsx`, `scripts/cdp/scenarios-jobs.mjs`

W3-62 (row): spec decision 14. Do not edit `shelltasks.ts` (a phone-bundle source): the peek decides from the job's
ended state.

**Acceptance:**
- Success is keyed on end `exited` with code 0; a kill and an Arc-restart cutoff (`pkg/jobs/boot.go` leaves its code
  at 0) stay warning, as does a non-zero exit.
- `jobs` steps: an unread end line of a job that exited 0 reads in the success tone; a cut-off job's stays warning;
  the peek of an ended job does not contain "live".

### Task 8: Hub: the create toast, New initiative's shortcut, the selected row's track
**Depends on:** none
**Chunk:** Triage fixes on the Agent surface, after keep-your-place lands
**Files:** `frontend/app/view/jarvis/effortcreateform.tsx`, `frontend/app/view/jarvis/newinitiativecontrol.tsx`, `frontend/app/view/jarvis/briefinitiatives.tsx`, `scripts/cdp/scenarios-hub-initiatives.mjs`

W3-32: spec decision 15.

**Acceptance:**
- `hub-initiatives` steps: creating an initiative with one chunk toasts "· 1 chunk"; the New initiative button's text
  has no "⇧N" and its title names the shortcut; the selected row with 0 done draws a visible track (its colour differs
  from the selected fill's).

### Task 9: The board ask box follows the canvas's selection
**Depends on:** none
**Chunk:** Triage fixes on the Agent surface, after keep-your-place lands
**Files:** `frontend/app/view/boards/boardview.tsx`, `frontend/app/view/boards/boardcanvas.tsx`, `scripts/cdp/scenarios-boards-ask.mjs`

W3-53: spec decision 16. Replay the scan's steps first (select a shape, Ask something new, Esc); if the label already
clears, drop the row and say so in the report.

**Acceptance:**
- `boards-ask` step: after those steps no shape is selected and the ask box shows no "Selected" label; asking then
  sends no selected ids.

### Task 10: A stopped quick run shows its card again
**Depends on:** none
**Chunk:** Triage fixes on the Agent surface, after keep-your-place lands
**Files:** `frontend/app/view/agents/workspaceruntab.tsx`, `frontend/app/view/agents/workspaceruntasks.tsx`, `frontend/app/view/agents/workspacerunstopped.tsx`

Spec decision 18. Move `StoppedCard` and the wait it reads (`runWaitAtom`, the `run-stopped` rule) into
`workspacerunstopped.tsx`; the Tasks view and the run tab's shell both use it. The shell draws it only for a run
whose `runViews` has no Tasks, so an orchestrator run's Tasks view is unchanged.

**Acceptance:**
- `workspace-run`'s step "worker stopped: a quick run's card reads Worker exited with Resume and Cancel run" passes
  (it fails on main), and every other `workspace-run` step still passes.
- A quick run's tab still offers only Activity and Settings.

### Task 11: `agent-tree-rail` 9c waits for the tree to settle
**Depends on:** none
**Chunk:** Triage fixes on the Agent surface, after keep-your-place lands
**Files:** `scripts/cdp/scenarios-agent.mjs`

Spec decision 19. Test-only.

**Acceptance:**
- `settleTreeRows` reports settled only when the rows are unchanged across consecutive animation frames and no
  animation is running in the tree, or reports not settled at its deadline; 9c reads overlaps only after it.
- `agent-tree-rail` passes 3 of 3 runs with `task check:ts` running beside it, each 9c detail sampling more frames than
  the failing run's 4.

### Task 12: Open agent on an ended worker opens its transcript in Sessions
**Depends on:** Task 3
**Chunk:** Triage fixes on the Agent surface, after keep-your-place lands
**Files:** `frontend/app/view/jarvis/address.ts`, `frontend/app/view/jarvis/openref.ts`, `frontend/app/view/jarvis/openref.test.ts`, `frontend/app/view/jarvis/hubinitiativetab.tsx`, `frontend/app/view/agents/arcmessagerow.tsx`, `scripts/cdp/scenarios-hub-timeline.mjs`

W2-47: spec decision 17.

**Interfaces:** the `agent` target of `OpenTarget` (`address.ts`) gains `effortId?: string`; every existing caller
keeps compiling unchanged.

**Acceptance:**
- `openref.test.ts` rows: a tab in the roster opens on Agent as now; a gone tab whose initiative's `worker-started`
  event names a session lands on Sessions with that session selected; a gone tab with no such event keeps the
  "That agent session has ended" toast.
- The archive is loaded first when it is not, and the session selected through `sessionSelection` (a run member put
  in view too). A `worker-started` event with an empty session, or a session not in the archive, keeps the toast.
- Hub's timeline passes its initiative; the "Worker finished" card passes `ctx.conductorOf?.effortId`, falling back to
  `ctx.effortId`.
- `hub-timeline` steps: Open agent on an ended worker's timeline entry lands on Sessions at that worker's session; so
  does Open agent on that worker's "Worker finished" card in the conductor's transcript.
