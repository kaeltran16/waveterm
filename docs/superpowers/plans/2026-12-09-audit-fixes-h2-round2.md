# Audit fixes H2, round 2: uuid-less records repeated around Show earlier

**Effort:** effort:0b44392b-967f-497e-8ec1-5111536fba84
**Verify:** `node scripts/verify.mjs ./pkg/remotemode ./pkg/brainstormcheck ./pkg/wshrpc/wshserver`

The final stage of round 1 (merged result a1e5959) failed on one item: a1a-R3 is only half closed. Everything
else passed and stays as it is. The kickoff file still governs:
`C:\Users\kael02\IdeaProjects\obsidian_vault\efforts\0b44392b-967f-497e-8ec1-5111536fba84-kickoff.md`.

### Task 1: Dedupe the reads around Show earlier by raw line, not uuid
**Depends on:** none
**Chunk:** low a1a-R3 (holds-weaker): Show earlier can duplicate records the whole-file read already holds
**Files:** `frontend/app/view/agents/livetranscript.ts`, `frontend/app/view/agents/livetranscript.test.ts`

Round 1 (commit 4f3b9d453) made `showEarlierTranscript` keep `handle.readTail`, a Set of the uuids among the
read's last `STREAM_TAIL_LINES` records, and the chunk loop in `startTranscriptStream` drops a later chunk's
records whose uuid is in it. Records with no uuid pass the filter (`.filter((u) => u != null)`), so a
`queue-operation` line written before the read's snapshot whose chunk lands after the read's response is still
appended twice. `waitingPrompts` in `queuedprompts.ts` replays enqueue/dequeue, so a repeated enqueue leaves a
phantom waiting prompt at the foot after its dequeue, and a repeated dequeue drops a real waiting prompt. The
commit body claims the fix, so this round closes it.

`mergeFullRead` has the same gap for chunks that land while the read is in flight: it dedupes `during` against
the read by uuid and keeps every uuid-less record, so the same `queue-operation` arriving in a `during` chunk
and in the read is also kept twice. Close both paths with one rule.

Fix: dedupe by raw line text instead of uuid. Every JSONL record carries its own timestamp, so equal text
means the same record.
- After the read: keep a Set of the read's last `STREAM_TAIL_LINES` raw lines (`rtn.lines`, before parse) in
  place of the uuid set, and filter each later chunk's raw lines against it before `parseTranscriptLines`.
- During the read: keep the in-flight chunks' raw lines (or pair them with their records) so `mergeFullRead`
  can drop the ones the read holds by text, uuid-less ones included. Your call on the shape; keep it small.
- Remove whatever uuid-only dedupe this replaces, and keep `uuidOf` only if something else still uses it.

Tests (livetranscript.test.ts):
- Add a case to "drops a record the read already holds from a chunk that lands after the read" with a
  `queue-operation` line (no uuid) that is in the read and arrives again in a chunk after it: it appears once.
- Add the same uuid-less case to the in-flight path (the `mergeFullRead` test, or the "earlier-merge" stream
  test, whichever already covers a chunk during the read), joining its existing table if it has one.
- Existing tests that assert uuid-based behavior this replaces change in the same commit.

No dev-app check (per the kickoff). Neither file is a `sync:remoteweb` source.
