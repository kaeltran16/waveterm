# Cheaper data reads: indexed status lookups, shared Agent list, lean transcript answers

wavesrv allocated 530 GB in 95 minutes on the installed app (2026-12-15). Three reads behind it do work nobody uses. The
initiative's done line, non-goals and failure criteria are in `C:/Users/kael02/IdeaProjects/obsidian_vault/efforts/cbaba883-40da-4057-b1bc-27bb7509b3d2-kickoff.md`: read it first. No answer may become stale or
lose content a reader shows.

**Effort:** effort:cbaba883-40da-4057-b1bc-27bb7509b3d2
**Verify:** `node scripts/verify.mjs ./pkg/wstore ./pkg/wshrpc/... ./pkg/orchestrate`
**Check:** `go vet ./pkg/wstore ./pkg/wshrpc/... ./pkg/orchestrate`
**Final:** `node scripts/cdp/final-verify.mjs transcript-live transcript-arc shell-tasks agent-tree-rail`

### Task 1: Index the run and dag status lookups
**Depends on:** none
**Chunk:** Index the run and dag status lookups
**Files:** `db/migrations-wstore/000029_statusidx.up.sql`, `db/migrations-wstore/000029_statusidx.down.sql`, `pkg/wstore/wstore_channel.go`, `pkg/wstore/wstore_dag.go`, `pkg/wstore/wstore_channel_test.go`, `pkg/wstore/wstore_channelrows_test.go`, `pkg/wstore/wstore_dag_test.go`

**What to build:** `GetRunsByStatus`, `GetRunsByLandState` and `GetDagsByStatus` filter on a `json_extract` with no index, so each
call reads and parses every row (about 600 ms over 7,126 runs and 156 MB, 167 ms on db_dag) at least every 30 s. Add one
expression index for each of the three filters, as `idx_run_channeloid` in `000014_channelrows.up.sql` does. An index is
used only when its expression matches the query's, so keep the two the same. The migration creates indexes and nothing
else: it touches no row.

`GetRunsByStatus` has no `ORDER BY`: its full scan returns rowid order today, but through the index an `IN` of several
statuses returns rows grouped by status. Add `ORDER BY rowid` to that query (`selectRunsWhereIn`, its only caller) to keep
the order; it still uses the index. Change the other two queries only if the planner does not pick their index.

**Acceptance:**
- `EXPLAIN QUERY PLAN` of each of the three queries, as the Go code issues them, names its new index and has no full scan
  of db_run or db_dag (a test reads the plan)
- each lookup returns the same rows in the same order as before, for one status and for several, and a run whose status or
  land state changed is found under the new value and no longer under the old. The order case creates runs with their
  statuses interleaved (executing, planning, executing), so it fails without the `ORDER BY`; it and the status change join
  `TestGetRunsByStatus` in `wstore_channel_test.go`
- the down migration drops exactly the three indexes

### Task 2: The Agent list reads through the shared cache
**Depends on:** none
**Chunk:** Agent list reads runs, tabs and channels through the shared cache
**Files:** `pkg/wshrpc/wshserver/wshserver_agentmsg.go`, `pkg/wshrpc/wshserver/wshserver_agentmsg_test.go`, `pkg/wshrpc/wshserver/wshserver_channels.go`, `pkg/wstore/wstore_tab.go`

**What to build:** `readAgentRosterFacts` decodes every tab, run and channel on each read, about 0.9 GB allocated in one sampled
minute. Read runs and channels with `GetAllRunsShared` and `GetChannelsShared`, and tabs through `selectShared` (add the tab
reader beside its siblings in `pkg/wstore`; a different file than `wstore_channel.go`, which Task 1 owns).
`GetChannelRunsCommand` takes `GetChannelRunsShared`.

Shared objects must never be modified. Follow every caller of `loadAgentRosterFacts` and what `withoutBrainstormSessions`
does to its slice and its runs; a caller that writes to a tab, run or channel it got from the roster works on its own copy.

**Acceptance:**
- a run, tab or channel changed in the store shows its new state on the very next roster read, and a deleted one is gone
- two roster reads with no write between them return the same run objects (the cache is used)
- the order of runs and channels in both answers is the same as before
- the report names every caller checked for writes to a shared object and what was found

### Task 3: Transcript answers leave out records no reader uses
**Depends on:** none
**Chunk:** Cut API request copies and unused attachments from transcript answers
**Files:** `pkg/wshrpc/wshserver/transcript.go`, `pkg/wshrpc/wshserver/transcript_test.go`, `pkg/wshrpc/wshserver/wshserver_agents.go`, `pkg/wshrpc/wshserver/wshserver_agents_test.go`

**What to build:** Claude Code writes two kinds of record into a transcript that nothing in Arc reads: `api-request*` (copies of the
request, 161 MB of the 753 MB in three days of transcripts here) and `attachment` records (95 MB), of which Arc reads only
`queued_command` and `plugin_note`. Drop the unread ones on the server, from both `GetAgentTranscriptCommand` and
`StreamAgentTranscriptCommand` (its backlog and its live lines; `RemoteTranscript` shares that stream).

The window counts kept lines only: a tail, a head and the stream's backlog return the last (or first) N lines that are kept,
reading further through the file when dropped records sit among them. Never take N raw lines and drop from those: three
readers learn that the file holds more from the number of lines they get back (`livetranscript.ts` and
`pkg/remotemode/agents.go` ask for one line past the tail, `mayHaveEarlier` in `sessionstranscript.ts` compares with the
limit), so a short answer would hide "Show earlier turns" and the phone's cut mark. With kept lines counted those checks stay
true and none of those files changes. `readTail`, `transcriptTailOffset`, the backlog's own trim to `tailLines` and
`readTranscriptHead` must all count by the same rule. An unterminated last line still counts as it does today.

Drop before the line becomes a string where that is cheap. Decide by the record's own type, never
by a match inside its content: a tool result or a message can quote such a record. An `attachment` record does not start with its
`type`, and its `attachment.type` comes before it. A line that does not parse is kept.

First confirm no reader needs them: every caller of the two commands in `frontend/app` and `pkg` (the transcript and pi and
codex projections, `extractSubagentSpawns`, shell tasks, `previousinfo`, `sessionsdetail`, `agentcwdresolve`,
`agentsessionstore`, the phone page). A record type one of them reads is kept, and the report says which. One kept list in
`transcript.go` names the attachment types that stay, with why.

**Acceptance:**
- an answer holds no `api-request*` record and no attachment other than the kept types, on the tail, head and full read and on
  the stream's backlog and live lines
- a file with more than N kept lines and dropped records among its last (and first) N raw lines returns exactly N lines on the
  tail and the head read, and the stream's backlog asked for N lines holds exactly N: such a file still reads as cut. One with
  fewer than N kept lines returns all of them, even when its raw lines number more than N
- `queued_command` and `plugin_note` lines come back byte for byte, as does every other kept line, in order
- a user or tool-result line whose content quotes an `api-request-blob` or an `attachment` record is kept
- pi and codex transcripts come back unchanged
- an answer whose lines are all dropped is an empty answer, not an error, and the stream still delivers the next kept line
- the report gives the bytes of a 2,000-line tail read of one real transcript before and after, and how many raw lines the
  after read covers
