# Audit fixes M1: Jarvis router and Hub: close-back, landings, reveals, Jira, decisions

**Effort:** effort:0b44392b-967f-497e-8ec1-5111536fba84
**Verify:** `node scripts/verify.mjs ./pkg/remotemode ./pkg/wshrpc/wshserver`

Fixes for findings from the 12-09 Arc audit. Every task follows the rules in its text; the kickoff file is `C:\Users\kael02\IdeaProjects\obsidian_vault\efforts\0b44392b-967f-497e-8ec1-5111536fba84-kickoff.md`.

### Task 1: Router: close goes back to the right surface, code landings use current state
**Chunk:** medium a2a-R4: closing a DAG opened from Hub sends the user back to the surface an earlier jump came from
**Chunk:** low a2a-R3: a code landing still finishing its project index overwrites a newer code landing
**Files:** `frontend/app/view/jarvis/openref.ts`, `frontend/app/view/jarvis/openref.test.ts`, `frontend/app/view/jarvis/returnsurface.ts`, `frontend/app/view/jarvis/returnsurface.test.ts`, `frontend/app/view/code/codestore.ts`, `frontend/app/view/code/codestore.test.ts`

Read the kickoff file first and weigh every call against it: `C:\Users\kael02\IdeaProjects\obsidian_vault\efforts\0b44392b-967f-497e-8ec1-5111536fba84-kickoff.md` (done line, non-goals, failure criteria).

For each finding below: line numbers are from main 509e73aba and may have moved, so first confirm it still holds in the current code. If it no longer holds, change nothing for it and say so in your completion report, naming the finding id and the reason. Otherwise fix the root cause along its fix direction with the least code that closes it: you decide the design and record the call in your report. A fix for a narrow race must stay in proportion to the bug (the kickoff counts out-of-proportion machinery as a failure). Prove each fix with a focused unit test (vitest beside the model, or a table-driven Go test), joining the existing table for that function when one exists; per the kickoff, no scenario steps or dev-app checks. Duplicate findings in one task are one bug: fix it once.

#### Finding a2a-R4

medium a2a-R4: closing a DAG opened from Hub sends the user back to the surface an earlier jump came from

frontend/app/view/jarvis/openref.ts:606. selectDag calls returnWhenClosed("dag") even when its landOn was a no-op (already on Hub), so it stamps the closer onto the previous, unrelated visit at the top of the trail.
Trigger: On the Agent surface, open a run through the router (tree row, palette, citation): Hub's trail now holds {from: agent}. In that run's Hub tab press its DAG control (workspaceruntab.tsx:93, openTarget kind "dag"). The jump adds no visit (from === to), and returnWhenClosed marks the Agent visit with closer "dag". Close the DAG modal: closeDagModal -> returnToOrigin("dag") -> backToOrigin moves the user off Hub to the Agent surface, though they opened and closed the DAG while reading Hub.
Fix direction: Have landOn report whether it pushed a visit and call returnWhenClosed only then (or have returnWhenClosed take the visit landOn just pushed). Plan note: the fix may live in returnsurface.ts (landOn/returnWhenClosed) or inside selectDag; either is in this task's files.
Audit confidence: reproduced (scratch vitest driving landOn/returnWhenClosed/returnToOrigin in the order openTarget dag runs them on Hub: surface ends on "agent"). Since 11-12: yes (line 606 rewritten 12-04, run-tab DAG control routed 11-19/12-04). Known: none. Report: credit-runs/audit/a2a-report.md (main 45c383af6).
Re-check (holds, at main 509e73aba): selectDag -> selectHubTab -> landOn is a no-op when already on Hub (returnsurface.ts:62-64), yet selectDag still calls returnWhenClosed("dag") (openref.ts:606), which stamps the closer on the top visit, the earlier Agent->Hub jump (returnsurface.ts:73-78). Closing the modal then runs returnToOrigin("dag") (dagmodalstate.ts:91) and moves the user to Agent. The run tab's DAG control routes through openTarget (workspaceruntab.tsx:91-94). No test pins this: returnsurface.test.ts's "adds nothing for a jump made from the destination" covers a first jump that itself carried the dag closer.

#### Finding a2a-R3

low a2a-R3: a code landing still finishing its project index overwrites a newer code landing

frontend/app/view/jarvis/openref.ts:332. landCode checks `current()` only before it calls openInCode, and openInCode awaits the project's index (selectProject) before it sets the cursor, the pending jump and openPath, so a superseded landing still writes all three when its index arrives.
Trigger: With Code on repo Y (or nothing), click a `code` citation for file A in repo X, then, while X's git ls-files index loads, click a citation for file B in X. B's landing sees X already selected (A's selectProject set it synchronously), so it opens B at once; then A's index resolves and A's openInCode runs revealPath(A), sets codeCursorAtom and codePendingJumpAtom to A and calls openPath(A), which takes the file token. Code shows A, the file the user clicked first, with A's line jump.
Fix direction: Pass the router's `current` into the code landing (or give openInCode a latest-jump token) and stop after `await selecting` when a newer open or jump has started. Plan note: openref cannot stop openInCode after its internal `await selecting` (codestore.ts:1374), and openInCode's other callers (palette-files, codeviewer, codesearchpane and the rest) race the same way, so put the guard inside openInCode (a latest-open token or equivalent) rather than only in landCode.
Audit confidence: traced. Since 11-12: no. Known: none. Report: credit-runs/audit/a2a-report.md (main 45c383af6).
Re-check (holds, at main 509e73aba): landCode checks current() only after FileInfo (openref.ts:327), then openInCode awaits selectProject's loadIndex (codestore.ts:1319-1321, 325) and afterwards unconditionally sets codeCursorAtom/codePendingJumpAtom and calls openPath, which takes the file token (codestore.ts:963). B's landing on the already-selected X skips the select and lands at once, so A overwrites it. Only on an uncached index, i.e. the first jump into X this session (codestore.ts:423-427).

### Task 2: Jira post and recorded decisions report what really happened
**Depends on:** none
**Chunk:** medium b2a-R4 (holds-weaker): a Jira post that reached Jira but failed afterwards reads "Couldn't post the comment" with Post re-enabled, so a retry comments twice on the ticket
**Chunk:** low a2a-R8 (holds-weaker): a decision that was recorded is reported as failed when the refresh after it fails, and Save again duplicates it
**Files:** `frontend/app/view/jarvis/jirapostdialog.tsx`, `frontend/app/view/jarvis/jirapost.ts`, `frontend/app/view/jarvis/jirapost.test.ts`, `pkg/wshrpc/wshserver/wshserver_jira.go`, `pkg/wshrpc/wshserver/wshserver_jira_test.go`, `pkg/wshrpc/wshrpctypes_jira.go`, `frontend/types/gotypes.d.ts`, `frontend/app/view/jarvis/recordactions.ts`, `frontend/app/view/jarvis/recordactions.test.ts`

Read the kickoff file first and weigh every call against it: `C:\Users\kael02\IdeaProjects\obsidian_vault\efforts\0b44392b-967f-497e-8ec1-5111536fba84-kickoff.md` (done line, non-goals, failure criteria).

For each finding below: line numbers are from main 509e73aba and may have moved, so first confirm it still holds in the current code. If it no longer holds, change nothing for it and say so in your completion report, naming the finding id and the reason. Otherwise fix the root cause along its fix direction with the least code that closes it: you decide the design and record the call in your report. A fix for a narrow race must stay in proportion to the bug (the kickoff counts out-of-proportion machinery as a failure). Prove each fix with a focused unit test (vitest beside the model, or a table-driven Go test), joining the existing table for that function when one exists; per the kickoff, no scenario steps or dev-app checks. Duplicate findings in one task are one bug: fix it once.

#### Finding b2a-R4

medium b2a-R4 (holds-weaker): a Jira post that reached Jira but failed afterwards reads "Couldn't post the comment" with Post re-enabled, so a retry comments twice on the ticket

frontend/app/view/jarvis/jirapostdialog.tsx:172. submit treats every JiraPostCommand rejection as "not posted" (postError, posting reset, canPost true again), but the handler (pkg/wshrpc/wshserver/wshserver_jira.go:493 and :510) returns an error after AddComment succeeded when recordPost or recordMove fails, and the client's 30 s POST_TIMEOUT_MS can expire while the server goes on to post.
Trigger: Open Post progress on an initiative with a ticket and press Post. Jira accepts the comment; then the effort write fails (vault write error or lock contention: "the comment is on Jira (<url>), but Arc could not record it"), or the request outlives 30 s (Issue + transitions + AddComment + transition + Issue re-read against a slow Jira). The dialog shows "Couldn't post the comment. ..." and Post is enabled; pressing it (the obvious move after a failure) posts the same comment a second time on the Jira ticket, where Arc cannot remove it, and with a picked move tries the transition again.
Fix direction: Return the posted state separately from the error (e.g. an rtn with CommentURL and a recordError field instead of an error once AddComment succeeded) and have the dialog close or switch to a "posted, not recorded" state with Post disabled; on a client timeout, say the post may have landed rather than offering a plain retry. Plan note: a new field on CommandJiraPostRtnData (wshrpctypes_jira.go) needs `task generate` (it rewrites frontend/types/gotypes.d.ts; edit the Go type, never the generated file). Prove the server side in wshserver_jira_test.go, and put the dialog's outcome decision (posted / posted-not-recorded / timed out, may have landed / failed) in a pure helper in jirapost.ts with its case in jirapost.test.ts, since jirapostdialog.tsx has no test.
Audit confidence: traced. Since 11-12: no. Known: none. Report: credit-runs/audit/b2a-report.md (main 45c383af6).
Re-check (holds-weaker, at main 509e73aba): JiraPostCommand returns an error after AddComment succeeded when recordPost or recordMove fails (wshserver_jira.go:493-495, 509-511), and the dialog treats any rejection as not posted, re-enabling Post (jirapostdialog.tsx:172-176, 148). The record-failure path is weaker than written: parseJiraError passes the server text through (jiraticket.ts:46), so the dialog reads "Couldn't post the comment. the comment is on Jira (<url>), but Arc could not record it". The client timeout (POST_TIMEOUT_MS 30 s, jirapostdialog.tsx:38) stays a plain failure that invites a duplicate comment Arc can't remove.

#### Finding a2a-R8

low a2a-R8 (holds-weaker): a decision that was recorded is reported as failed when the refresh after it fails, and Save again duplicates it

frontend/app/view/jarvis/recordactions.ts:61. `write` wraps the mutation and afterRecordWrite (GetDossier + ResolveFocusScope re-reads) in one try, so a failed re-read returns false and toasts "Couldn't record the decision" after AppendDossierDecision already succeeded.
Trigger: In a record's tab, Add decision, fill Summary and Rationale, Save. The append lands; then ResolveFocusScopeCommand (jarvisattrib.EdgesFor over the vault, under the default RPC budget) or GetDossierCommand times out or errors. appendDecision resolves false, AppendForm (decisionlog.tsx:89) keeps the form open with both fields "intact" as its comment intends for a failed write, and the Brief toasts that the decision was not recorded. The user presses Save again and a second identical decision is appended to the record's log. setDossierStatus shows the same false "Couldn't set the record's status" toast for a status that was set.
Fix direction: Return success once the op resolves and run the cache refresh in its own try (report a refresh failure as stale data, not as a failed write), in `write` itself so every record mutation gets it.
Audit confidence: reproduced (scratch vitest: AppendDossierDecision resolves, ResolveFocusScope rejects, appendDecision returns false and logs "couldn't record the decision"). Since 11-12: no. Known: none. Report: credit-runs/audit/a2a-report.md (main 45c383af6).
Re-check (holds-weaker, at main 509e73aba): write wraps the op and afterRecordWrite in one try (recordactions.ts:61-70), and both re-reads rethrow (jarvissubjectstore.ts:59-64, 119-124), so a failed refresh after a successful AppendDossierDecision returns false. AppendForm keeps the form open (decisionlog.tsx:89-92), and the server appends with no dedupe (wshserver_jarvis.go:437-453), so a resubmit duplicates the entry. Real, but it needs a read to fail right after a write succeeded, and the harm is a duplicate log line or a false toast, so low rather than medium.

### Task 3: Brief reveals use current state and effort sync keeps initiatives
**Depends on:** Task 1 (both edit openref.test.ts)
**Chunk:** low a2a-R2: an initiative opened before the Brief's first snapshot loads is never revealed in the index
**Chunk:** low a2a-R5 (holds-weaker): effort sync drops an initiative cached while its list read was in flight, leaving its Hub tab blank
**Chunk:** low a2a-R7: a router open made off Hub reveals the pane by a stale narrow flag, so the item opens as the strip or over the whole index
**Files:** `frontend/app/view/jarvis/briefsurface.tsx`, `frontend/app/view/jarvis/briefmutations.ts`, `frontend/app/view/jarvis/briefmutations.test.ts`, `frontend/app/view/jarvis/jarvisstore.ts`, `frontend/app/view/jarvis/effortsync.ts`, `frontend/app/view/jarvis/effortsync.test.ts`, `frontend/app/store/keybindings/bindings.test.ts`, `frontend/app/view/jarvis/openref.test.ts`

Read the kickoff file first and weigh every call against it: `C:\Users\kael02\IdeaProjects\obsidian_vault\efforts\0b44392b-967f-497e-8ec1-5111536fba84-kickoff.md` (done line, non-goals, failure criteria).

For each finding below: line numbers are from main 509e73aba and may have moved, so first confirm it still holds in the current code. If it no longer holds, change nothing for it and say so in your completion report, naming the finding id and the reason. Otherwise fix the root cause along its fix direction with the least code that closes it: you decide the design and record the call in your report. A fix for a narrow race must stay in proportion to the bug (the kickoff counts out-of-proportion machinery as a failure). Prove each fix with a focused unit test (vitest beside the model, or a table-driven Go test), joining the existing table for that function when one exists; per the kickoff, no scenario steps or dev-app checks. Duplicate findings in one task are one bug: fix it once.

#### Finding a2a-R2

low a2a-R2: an initiative opened before the Brief's first snapshot loads is never revealed in the index

frontend/app/view/jarvis/briefsurface.tsx:661. The once-per-opened-initiative reveal runs against whatever `initiatives` holds at mount, and `revealedEffort` records it as done even when the card was not found because the briefing snapshot (or the archived list) had not loaded yet.
Trigger: Launch the app on Cockpit (the briefing is loaded only by the Brief's own mount), then open an initiative from the palette or a citation: one in a folded quiet project, outside a capped group, or archived. openTarget opens its tab and lands on Hub; the Brief mounts with snapshot null, revealChanges finds no card and changes nothing, and `revealedEffort.current` is set. When the snapshot arrives the effect does not re-run (openEffortId unchanged), so the row stays folded / Show archived stays off, the row is not drawn as selected, and the stored cursor id resolves to the first row instead. The snapshot is module-scoped, so this hits the first Hub visit of each launch, and any initiative opened (from the palette, a citation or the Agent tree) while that first JarvisState load is out (effortsync.ts calls it a ~14 s read).
Fix direction: Only mark the reveal consumed once the card was found (or the lists have loaded), e.g. skip setting `revealedEffort.current` while revealChanges had no card and both snapshot and archived list are still pending. Plan note: briefsurface.tsx has no unit test, so give the consume-once-found rule a tested home (e.g. a result from revealChanges in briefmutations.ts, proven in briefmutations.test.ts) and keep the effect a thin caller.
Audit confidence: traced. Since 11-12: yes. Known: none. Report: credit-runs/audit/a2a-report.md (main 45c383af6).
Re-check (holds, at main 509e73aba): efforts is [] while the briefing snapshot is null (briefsurface.tsx:348-354), so revealChanges finds no card and changes nothing (briefmutations.ts:233-260), yet revealedEffort.current is set (briefsurface.tsx:665) and the effect returns early on every later run, including the one the snapshot's new revealInitiative identity triggers (briefsurface.tsx:662). One correction: the row is drawn selected once it is visible, since selectedInitiative comes from openEffortId (briefsurface.tsx:316). The defect is only that a folded, capped or archived row stays hidden.

#### Finding a2a-R5

low a2a-R5 (holds-weaker): effort sync drops an initiative cached while its list read was in flight, leaving its Hub tab blank

frontend/app/view/jarvis/effortsync.ts:40. flushEffortSync reads `cachedORefs()` after awaiting the effort list, so an effort that entered the cache after the list was taken is missing from that list and is dropped as deleted.
Trigger: Efforts are being written out of band (a conductor or agent ticking, so effort:update flushes run every 500 ms). While one flush's EffortList read is out, create an initiative (or open one created by `wsh effort` a moment ago): openTarget's loadEffort caches it and Hub opens its tab. The older list response then arrives without it, and dropDetails removes it from effortDetailAtom. HubInitiativeTab renders its empty frame (effort == null, no error), its load effect does not re-run (oref unchanged), and later flushes refresh cached orefs only, so the tab stays blank until it is closed and reopened.
Fix direction: Take the cached oref set before the list read and drop only orefs that were cached then and are absent now (or skip dropping an entry whose updatedts is newer than the list's read time).
Audit confidence: reproduced (scratch vitest on flushEffortSync: an oref added to the cache while listEfforts is pending is passed to dropDetails); the timing window in the live app is traced, not observed. Since 11-12: no. Known: none. Report: credit-runs/audit/a2a-report.md (main 45c383af6).
Re-check (holds-weaker, at main 509e73aba): flushEffortSync reads cachedORefs() after awaiting listEfforts (effortsync.ts:34-44), so an oref cached during the read is dropped, and later flushes refresh only cached orefs. The window is narrower than written: HubInitiativeTab's mount effect refetches with ALWAYS_REFETCH (hubinitiativetab.tsx:64-67) and re-caches the effort, so the tab stays blank only if the stale list resolves after both openTarget's loadEffort (openref.ts:792) and that mount refetch.

#### Finding a2a-R7

low a2a-R7: a router open made off Hub reveals the pane by a stale narrow flag, so the item opens as the strip or over the whole index

frontend/app/view/jarvis/jarvisstore.ts:89. revealHubPane picks expand-vs-uncollapse from hubNarrowAtom, which only the mounted Brief writes (briefsurface.tsx:299), so every open made while Hub is unmounted reads the window width of the last Hub visit.
Trigger: Leave Hub while its window was wide (hubNarrowAtom false), make the window narrow (or widen the stored pane width) on another surface, then open an initiative, run or record from the palette, a citation or the Agent tree. openHubTab calls setWorkspaceCollapsed(false) instead of setWorkspaceExpanded(true); the Brief mounts narrow with expanded false, so hubShape is "strip": the item the user asked for is not shown, only the strip's tab chip. The reverse (narrow at the last visit, wide now) sets expanded true, so on a wide window the pane opens over the whole index (index invisible) until the user un-expands it.
Fix direction: Decide the reveal when Hub renders rather than at open time (e.g. the Brief expands a narrow pane whose active item changed), or have the router store "reveal requested" and let the mounted Brief apply it with its measured width. Plan note: this is the Brief's reveal, like a2a-R2, so the two share a design in this task; bindings.test.ts (:2225, :2276) and openref.test.ts (:133, :201) set hubNarrowAtom and move with whatever replaces it.
Audit confidence: traced. Since 11-12: yes. Known: none. Report: credit-runs/audit/a2a-report.md (main 45c383af6).
Re-check (holds, at main 509e73aba): revealHubPane chooses expand vs uncollapse from hubNarrowAtom (jarvisstore.ts:88-94), which only the mounted Brief writes from its measured row width (briefsurface.tsx:296-301), so a router open made off Hub uses the width from the last Hub visit. The Brief then derives hubShape from the live width (briefsurface.tsx:302): narrow with expanded=false draws the strip, and wide with expanded=true draws the pane over the index. The flag even defaults to false before Hub's first mount.

### Task 4: Shortcuts doc and Cancel run's timeout
**Depends on:** none
**Chunk:** low a2a-R6: the shortcuts doc says Alt+Up/Down moves the chunk under the cursor; the key moves Plan's open chunk
**Chunk:** low a3a-R2 (holds-weaker): The cockpit's Cancel run reports a timeout for a cancel that still lands
**Files:** `docs/keyboard-shortcuts.md`, `frontend/app/view/agents/runactions.ts`, `frontend/app/view/agents/runactions.test.ts`

Read the kickoff file first and weigh every call against it: `C:\Users\kael02\IdeaProjects\obsidian_vault\efforts\0b44392b-967f-497e-8ec1-5111536fba84-kickoff.md` (done line, non-goals, failure criteria).

For each finding below: line numbers are from main 509e73aba and may have moved, so first confirm it still holds in the current code. If it no longer holds, change nothing for it and say so in your completion report, naming the finding id and the reason. Otherwise fix the root cause along its fix direction with the least code that closes it: you decide the design and record the call in your report. A fix for a narrow race must stay in proportion to the bug (the kickoff counts out-of-proportion machinery as a failure). Prove each fix with a focused unit test (vitest beside the model, or a table-driven Go test), joining the existing table for that function when one exists; per the kickoff, no scenario steps or dev-app checks. Duplicate findings in one task are one bug: fix it once.

#### Finding a2a-R6

low a2a-R6: the shortcuts doc says Alt+Up/Down moves the chunk under the cursor; the key moves Plan's open chunk

docs/keyboard-shortcuts.md:210. The Hub table documents Alt+Up/Down as moving "the chunk under the cursor", but the Hub cursor only ever sits on index rows (initiatives, runs, Waiting items), and jarvis:chunk-up/down (bindings.ts:811) act on chunkMoveAtom, which HubPlanView publishes for the chunk open on Plan (hubplanview.tsx:107).
Trigger: With the cursor on an initiative row and no chunk open on its Plan tab, Alt+Up does nothing (the binding is inactive); with a chunk open on Plan, Alt+Up moves that chunk whatever row the cursor is on. A user following the doc moves a different chunk than the one the doc names, or nothing.
Fix direction: Reword the doc row to "Move the chunk open on Plan up / down within its stage", matching the binding's label.
Audit confidence: traced. Since 11-12: yes. Known: none. Report: credit-runs/audit/a2a-report.md (main 45c383af6).
Re-check (holds, at main 509e73aba): docs/keyboard-shortcuts.md:210 says Alt+Up/Down moves "the chunk under the cursor", but jarvis:chunk-up/down act on chunkMoveAtom (bindings.ts:811-825), which HubPlanView publishes for the chunk open on Plan (hubplanview.tsx:107), and the Hub cursor sits on index rows. A doc-only defect.

#### Finding a3a-R2

low a3a-R2 (holds-weaker): The cockpit's Cancel run reports a timeout for a cancel that still lands

frontend/app/view/agents/runactions.ts:129 (handler pkg/wshrpc/wshserver/wshserver_runs.go:1096, work in pkg/orchestrate/mutation.go:648-683). `cancelRun` calls `CancelRunCommand` with no timeout, so the frontend's 30 s safety timeout (`RpcCallSafetyTimeoutMs`, wshclient.ts:14) applies, while the handler detaches its context and synchronously waits on the dag lock ("can be held for minutes") and then removes every task's worktree in turn ("each removal takes tens of seconds"); `wsh runs cancel` gives the same command 60 s (`runsCancelTimeoutMs`) for this reason.
Trigger: cancel an orchestrator run with a few task worktrees from the Brief (briefruns.tsx:356) or the DAG header (daggraph-header.tsx:150). After 30 s the call rejects with a timeout; `briefUndo.error` / `setCancelError` shows the cancel as failed and `cancellingRunIdsAtom` drops the run, while the server goes on, writes the cancel and removes the trees. A user who presses Cancel again runs a second `CancelRunCommand` on the now-cancelled run, which appends a second run-cancelled event to the timeline.
Fix direction: pass a cancel budget from the frontend like the CLI does (a shared constant at least as long as the server's cleanup), or have the handler reply once `cancelLocked` has written the state and run the tree cleanup in a goroutine (it already persists each cleanup outcome). Plan note: at HEAD cancelRun already passes RUN_STOP_TIMEOUT_MS (60 s, runactions.ts:128-137, commit efa720eb9), so this likely no longer holds: confirm and close it per the re-check rule.
Audit confidence: traced. Since 11-12: no. Known: none. Report: credit-runs/audit/a3a-report.md (main 45c383af6).
Re-check (holds-weaker, at main 509e73aba): Confirmed: `cancelRun` passes no timeout (frontend/app/view/agents/runactions.ts:129) so the 30 s client bound applies (frontend/app/store/wshclient.ts:14,72), while `cancelDag` waits on the dag lock and removes every task tree inline before returning (pkg/orchestrate/mutation.go:648-690), and the CLI gives the same call 60 s (cmd/wsh/cmd/wshcmd-runs.go:37,957); the error reaches `briefUndo.error`/`setCancelError` via runactions.ts:188. Weaker than written: the cancel itself still lands and a repeat only appends a duplicate run-cancelled event (wshserver_runs.go:1099, only Done is refused), so the harm is a false error message, not a lost or broken cancel.
