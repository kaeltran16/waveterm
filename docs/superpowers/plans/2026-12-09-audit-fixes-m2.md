# Audit fixes M2: Jarvis Hub: child-ask queries, graph cache, New initiative, Work on, EffortMutate

**Effort:** effort:0b44392b-967f-497e-8ec1-5111536fba84
**Verify:** `node scripts/verify.mjs ./pkg/... ./cmd/...`

Fixes for findings from the 12-09 Arc audit. Every task follows the rules in its text; the kickoff file is `C:\Users\kael02\IdeaProjects\obsidian_vault\efforts\0b44392b-967f-497e-8ec1-5111536fba84-kickoff.md`.

### Task 1: Run cards unbind and graph bloom does not cache stale
**Chunk:** low b2a-R1 (holds-weaker): every run the Waiting tray (or any run card) ever drew stays bound, and each dag:child-ask event re-queries all of them
**Chunk:** low b2a-R3: a record's graph bloom that was in flight when the record was edited lands after the invalidation and is cached as current
**Files:** `frontend/app/view/agents/childaskstore.ts`, `frontend/app/view/agents/childaskstore.test.ts`, `frontend/app/view/agents/childaskcard.tsx`, `frontend/app/view/agents/runrailsections.tsx`, `frontend/app/view/orchestrate/daggraph-header.tsx`, `frontend/app/view/jarvis/jarvisgraphstore.ts`, `frontend/app/view/jarvis/jarvisgraphstore.test.ts`

Read the kickoff file first and weigh every call against it: `C:\Users\kael02\IdeaProjects\obsidian_vault\efforts\0b44392b-967f-497e-8ec1-5111536fba84-kickoff.md` (done line, non-goals, failure criteria).

For each finding below: line numbers are from main 509e73aba and may have moved, so first confirm it still holds in the current code. If it no longer holds, change nothing for it and say so in your completion report, naming the finding id and the reason. Otherwise fix the root cause along its fix direction with the least code that closes it: you decide the design and record the call in your report. A fix for a narrow race must stay in proportion to the bug (the kickoff counts out-of-proportion machinery as a failure). Prove each fix with a focused unit test (vitest beside the model, or a table-driven Go test), joining the existing table for that function when one exists; per the kickoff, no scenario steps or dev-app checks. Duplicate findings in one task are one bug: fix it once.

#### Finding b2a-R1

low b2a-R1 (holds-weaker): every run the Waiting tray (or any run card) ever drew stays bound, and each dag:child-ask event re-queries all of them

frontend/app/view/agents/childaskstore.ts:75. bindChildAsks adds the run to the module-level `boundRuns` map and nothing ever removes it, so the subscription outlives every row that bound it; briefwaiting.tsx:147 (new since 11-12) binds one per tray row from a useEffect that has no cleanup to give.
Trigger: Over a session, open the Hub's Waiting tray while blocked runs come and go (each TrayRow with a run binds it), plus run cards and the DAG header. Every later `dag:child-ask` event (published on any queue change in any run) fires one DagAsksCommand RPC per run ever bound, finished and deleted runs included (their errors swallowed by refreshChildAsks' catch), and childAsksAtom keeps every run's ask list. The work per event grows without bound for the life of the window.
Fix direction: Make bindChildAsks return an unbind (ref-counted per runId) and return it from the useEffects that call it (briefwaiting.tsx, childaskcard.tsx, runrailsections.tsx, daggraph-header.tsx), dropping the run's entry when the last binder unmounts.
Lead note: briefwaiting.tsx:147 already returns the bind call from an expression-body useEffect, so it needs no edit once bindChildAsks returns the unbind. childaskcard.tsx, runrailsections.tsx (useRunAsks) and daggraph-header.tsx use block-body useEffects that drop the value: each must return the unbind. Prove the ref-count in a new childaskstore.test.ts.
Audit confidence: traced. Since 11-12: yes (the tray's binder, c5f27d30a 12-03; the map itself is older). Known: none. Report: credit-runs/audit/b2a-report.md (main 45c383af6).
Re-check (holds-weaker, at main 509e73aba): boundRuns only grows (childaskstore.ts:31, 70-79; no delete anywhere), and the dag:child-ask handler refreshes every entry (childaskstore.ts:43), so each event costs one DagAsks RPC per run shown this window session. The growth is real but bounded by the runs the user views, events fire only on ask-queue changes, and a gone run's RPC just errors into the catch (childaskstore.ts:63-65). This is an unmeasured cost, which the kickoff's no-unmeasured-perf rule borders on.

#### Finding b2a-R3

low b2a-R3: a record's graph bloom that was in flight when the record was edited lands after the invalidation and is cached as current

frontend/app/view/jarvis/jarvisgraphstore.ts:97. loadBloom writes its result into graphBloomAtom whether or not it is still the record's latest request, so a ResolveDossierEdges read started before afterRecordWrite's invalidateBloom re-caches pre-write attribution, and focusDossier then never reloads it (it returns early on a cached entry).
Trigger: In a record's Hub tab press Map: the graph peek opens and blooms the record (ResolveDossierEdges, up to 15 s). Close the peek before it lands, then Detach or Accept a run edge (detachEdge/acceptEdge -> afterRecordWrite -> invalidateBloom). The old request then resolves and writes the pre-detach runs and links for the record. Press Map again: focusDossier sees the cached bloom and shows the detached run still attributed (or the accepted one missing) until some later write invalidates it again.
Fix direction: Write the bloom only when `latestBloom.get(dossierId) === req`, and have invalidateBloom bump the record's latest request (e.g. latestBloom.delete or a fresh seq) so a request from before the invalidation cannot land.
Audit confidence: reproduced (scratch vitest: focusDossier pending, invalidateBloom, then the old response resolves; the stale runs are cached and a second focusDossier makes no RPC). Since 11-12: no. Known: none. Report: credit-runs/audit/b2a-report.md (main 45c383af6).
Re-check (holds, at main 509e73aba): loadBloom writes graphBloomAtom unconditionally and gates only the status on latestBloom (jarvisgraphstore.ts:97-101), and invalidateBloom deletes the entry without bumping latestBloom (jarvisgraphstore.ts:120-125). A ResolveDossierEdges call in flight across afterRecordWrite's invalidate (recordactions.ts:29) therefore re-caches pre-write edges, and focusDossier returns early on the cached entry (jarvisgraphstore.ts:110). The window is the in-flight read of up to BLOOM_RPC_TIMEOUT_MS.

### Task 2: New initiative and Work on do not create twice
**Depends on:** none
**Chunk:** low b2a-R2 (holds-weaker): a New initiative whose chunk follow-up write fails stays open as if nothing was created, and Create again makes a second initiative
**Chunk:** low b2a-R5: Work on started twice before the first agent is listed launches two agents on one initiative
**Files:** `frontend/app/view/jarvis/effortcreateform.tsx`, `frontend/app/view/jarvis/newinitiative.ts`, `frontend/app/view/jarvis/newinitiative.test.ts`, `frontend/app/view/jarvis/initiativeworkaction.ts`, `frontend/app/view/jarvis/initiativeworkaction.test.ts`

Read the kickoff file first and weigh every call against it: `C:\Users\kael02\IdeaProjects\obsidian_vault\efforts\0b44392b-967f-497e-8ec1-5111536fba84-kickoff.md` (done line, non-goals, failure criteria).

For each finding below: line numbers are from main 509e73aba and may have moved, so first confirm it still holds in the current code. If it no longer holds, change nothing for it and say so in your completion report, naming the finding id and the reason. Otherwise fix the root cause along its fix direction with the least code that closes it: you decide the design and record the call in your report. A fix for a narrow race must stay in proportion to the bug (the kickoff counts out-of-proportion machinery as a failure). Prove each fix with a focused unit test (vitest beside the model, or a table-driven Go test), joining the existing table for that function when one exists; per the kickoff, no scenario steps or dev-app checks. Duplicate findings in one task are one bug: fix it once.

#### Finding b2a-R2

low b2a-R2 (holds-weaker): a New initiative whose chunk follow-up write fails stays open as if nothing was created, and Create again makes a second initiative

frontend/app/view/jarvis/effortcreateform.tsx:214. submit runs EffortCreateCommand and then EffortMutateCommand (stages and done marks) in one try, so a failed follow-up after a successful create leaves the form open with its error, `submitting` reset and Create enabled, with nothing recording that the initiative now exists.
Trigger: New initiative (not autonomous) with a plan whose lines carry a stage or a checked box (planCreate gives non-empty followOps). EffortCreate lands; EffortMutate rejects (a vault write error, lock contention, the 180 s budget). The window shows the error and keeps every field; the user presses Create again (or Ctrl+Enter) and EffortCreate makes a second initiative with the same title and chunks, the first one left behind with every chunk pending. The catch's comment names the half-created state but nothing stops the resubmit. A create that times out client-side after the server wrote it duplicates the same way.
Fix direction: Remember the created effort oid after EffortCreate resolves; on a follow-up failure retry only the mutate against that oid (or close the form and toast that the chunks' stages/status did not apply), never a second create.
Lead note: the create-then-mutate decision lives inside the EffortCreateDialog component, which has no test. Pull the part a test must prove (given a remembered created oid, the next submit skips EffortCreate) into newinitiative.ts beside planCreate and test it in newinitiative.test.ts; keep the component a thin caller.
Audit confidence: traced. Since 11-12: no. Known: none (same shape as a2a-R8 for decisions, different write path). Report: credit-runs/audit/b2a-report.md (main 45c383af6).
Re-check (holds-weaker, at main 509e73aba): EffortCreate and the follow-up EffortMutate share one try (effortcreateform.tsx:213-233), and the catch resets submitting and keeps the form, so Create again calls EffortCreate a second time. Nothing in docs/open-issues.md or docs/deferred.md covers it; the "documented fallback" comment is not backed by any doc. Real, but it needs a mutate on a just-created effort to fail (a vault write error or the 180 s stateRpcTimeoutMs, briefingstore.ts:84), which is rare, and the duplicate is a visible, deletable initiative.

#### Finding b2a-R5

low b2a-R5: Work on started twice before the first agent is listed launches two agents on one initiative

frontend/app/view/jarvis/initiativeworkaction.ts:46. workOnInitiative decides go-vs-start from `model.agentsAtom` alone and has no in-flight guard, so between the first launch's start and its agent appearing in the roster (two FileInfo RPCs and LaunchAgentTab, then the roster row, which arrives with the session's first status; the launch is only in `pendingLaunchesAtom` meanwhile) a second Work on starts a second session.
Trigger: On Hub, press `w` twice on an initiative row (or double-click its Work button, briefsurface.tsx:1010), or Work on from the row and then, on the Agent surface it lands on, Ctrl+Enter "Work on" for the same initiative in the palette before the new agent's row replaces its pending row. Each call finds no open agent for the effort and calls launchAgent, so two Claude sessions start with the same "where are we" prompt, both tagged with the initiative, and the row's resume hint then names one of them.
Fix direction: Count pending launches tagged with the effort (launchTabMeta's session:effort, or record the effort on PendingLaunch) in the go-vs-start decision, or hold a per-effort in-flight set in workOnInitiative until launchAgent resolves and the roster lists the tab.
Lead note (pinned): take the per-effort in-flight set in initiativeworkaction.ts, not the PendingLaunch route, so cockpit-actions.ts and agentsviewmodel.ts stay untouched. Prove it in a new initiativeworkaction.test.ts (a second workOnInitiative for the same effort while the first launch is unresolved does not launch).
Audit confidence: traced. Since 11-12: no. Known: none. Report: credit-runs/audit/b2a-report.md (main 45c383af6).
Re-check (holds, at main 509e73aba): workOnInitiative decides go-vs-start from model.agentsAtom alone (initiativeworkaction.ts:46-51; openAgentFor at initiativework.ts:28-32) and has no in-flight guard, and launchAgent awaits launchAgentTab before it records a PendingLaunch (cockpit-actions.ts:96-131), which the decision never reads anyway. A double `w` or a double click on Work on starts two sessions tagged with the same effort (launchTabMeta session:effort, cockpit-actions.ts:156).

### Task 3: EffortMutate validates each op against the batch so far
**Depends on:** none
**Chunk:** low b2a-R6: EffortMutate validates a batch against the effort as it was before the batch, so a multi-op batch can remove the last chunk or add a duplicate label
**Files:** `pkg/jarvis/effortops.go`, `pkg/jarvis/effortops_test.go`

Read the kickoff file first and weigh every call against it: `C:\Users\kael02\IdeaProjects\obsidian_vault\efforts\0b44392b-967f-497e-8ec1-5111536fba84-kickoff.md` (done line, non-goals, failure criteria).

For each finding below: line numbers are from main 509e73aba and may have moved, so first confirm it still holds in the current code. If it no longer holds, change nothing for it and say so in your completion report, naming the finding id and the reason. Otherwise fix the root cause along its fix direction with the least code that closes it: you decide the design and record the call in your report. A fix for a narrow race must stay in proportion to the bug (the kickoff counts out-of-proportion machinery as a failure). Prove each fix with a focused unit test (vitest beside the model, or a table-driven Go test), joining the existing table for that function when one exists; per the kickoff, no scenario steps or dev-app checks. Duplicate findings in one task are one bug: fix it once.

#### Finding b2a-R6

low b2a-R6: EffortMutate validates a batch against the effort as it was before the batch, so a multi-op batch can remove the last chunk or add a duplicate label

pkg/jarvis/effortops.go:264. ApplyEffortOpsAs runs every op's checks (EC-LAST-CHUNK, EC-DUPLICATE-LABEL, index ranges, chunk refs) against the unmodified effort and then applies the ops in sequence, ignoring the apply pass's own ResolveChunkIndex errors (`idx, _ :=`), so the invariants hold per op but not per batch.
Trigger: The Hub's Plan sends removals as one batch (effortstore.ts:304 removeChunks, after briefmutations' undo window). Initiative with chunks A, B, C on an autonomous initiative: the user removes A and B (the client's canRemove passes, C remains); during the undo window the conductor removes C (`wsh effort`, single op, valid). When the window closes, [removeChunk B, removeChunk A] is checked against two chunks, both pass, and the initiative is stored with zero chunks, which the server otherwise refuses ("cannot remove the last chunk"). A batch whose earlier op removes or renames a chunk a later op names resolves to -1 and panics the handler (recovered by wshrpc's handler, so the write is lost with a panic error).
Fix direction: Validate each op against the effort as the earlier ops left it (run validation and apply per op on a clone, or re-check the invariants after the apply pass and fail the whole batch), and treat an apply-pass ResolveChunkIndex error as an error.
Audit confidence: reproduced (scratch go test: ApplyEffortOps on chunks a,b with [removeChunk b, removeChunk a] returns nil and leaves 0 chunks; [addChunk c, addChunk c] returns nil with c twice). Since 11-12: no. Known: none. Report: credit-runs/audit/b2a-report.md (main 45c383af6).
Re-check (holds, at main 509e73aba): Reproduced with a scratch go test against mkEffort's three chunks: [removeChunk x3] returns nil and leaves 0 chunks, [addChunk X, addChunk X] returns nil with X twice, and [removeChunk "Phase 1", setChunkStatus "Phase 1"] panics with index out of range [-1] at the apply pass's `idx, _ :=` (effortops.go:402, 407, 413, 419). Validation reads the unmodified effort (effortops.go:232-330). removeChunks re-reads live chunks before the batch but never re-checks that one survives (effortstore.ts:297-306), so the concurrent-removal race still lands zero chunks. wshrpc recovers the panic (pkg/wshutil/wshrpc.go:363).
