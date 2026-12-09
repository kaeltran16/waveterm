# Audit fixes M1, round 3: edge writes report what really happened

**Effort:** effort:0b44392b-967f-497e-8ec1-5111536fba84
**Verify:** `node scripts/verify.mjs ./pkg/remotemode ./pkg/wshrpc/wshserver`

Round 1 fixed a2a-R8: `write` in `frontend/app/view/jarvis/recordactions.ts` now separates the op from the record's re-read, so a decision that was recorded no longer reads as failed when the refresh after it fails. Round 1's t-2 worker reported the same bug, unfixed, in the two edge actions beside it. This round closes it.

### Task 1: Detach and attach of a run report success when only the re-read failed
**Files:** `frontend/app/view/jarvis/recordactions.ts`, `frontend/app/view/jarvis/recordactions.test.ts`

Read the kickoff file first and weigh every call against it: `C:\Users\kael02\IdeaProjects\obsidian_vault\efforts\0b44392b-967f-497e-8ec1-5111536fba84-kickoff.md`.

The bug: `detachEdge` and `acceptEdge` (recordactions.ts:173-195 at 6a2ad1b57) run the RPC and `afterEdgeWrite` in one try. When `DetachDossierEdgeCommand` or `AcceptDossierEdgeCommand` succeeds and the re-read after it (`afterRecordWrite`) fails, `reportFailure` shows "Couldn't detach the run" or "Couldn't attach the run", though the edge changed.

Fix direction: route both through `write(dossierId, what, op)`, so a failed RPC still reports and a failed re-read only warns, as for decisions. Then refresh the detached edges of both sides (`loadDetachedEdges("task:" + dossierId)` and of `runORef`) after a successful write, so the list reflects the change even when the record re-read failed. Drop `afterEdgeWrite` if nothing else is left for it. Keep the user-visible failure wording unchanged.

Prove it with one case added to the existing `edge writes` or `detachEdge` describe in `recordactions.test.ts` (an `it.each` over detach and attach if that keeps it one case), using the file's existing mocks: the RPC resolves, the re-read rejects, and no failure is reported. The test must fail on the current code. A case that already covers "a failed RPC reports" stays as it is.

Acceptance: `npx vitest run frontend/app/view/jarvis/recordactions.test.ts` passes, and `task check:ts` is clean.
