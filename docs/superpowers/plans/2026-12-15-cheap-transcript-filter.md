# A transcript filter cheaper than the reads it saves, and shared runs for blame and Jira

Follow-up to run bd18a3a6-6b18-4f3b-8eff-48e6f7ebbc63 (`wsh runs show <id>`). The initiative's done line, non-goals and failure
criteria are in `C:/Users/kael02/IdeaProjects/obsidian_vault/efforts/cbaba883-40da-4057-b1bc-27bb7509b3d2-kickoff.md`: read it first.

**Effort:** effort:cbaba883-40da-4057-b1bc-27bb7509b3d2
**Verify:** `node scripts/verify.mjs ./pkg/wshrpc/...`
**Check:** `go vet ./pkg/wshrpc/...`
**Final:** `node scripts/cdp/final-verify.mjs transcript-live transcript-arc`

### Task 1: Decide a transcript record from the start of its line
**Depends on:** none
**Chunk:** Make the transcript filter cheaper than the reads it saves
**Files:** `pkg/wshrpc/wshserver/transcript.go`, `pkg/wshrpc/wshserver/transcript_test.go`

**What to build:** `keepsRecord` drops `api-request*` and unread `attachment` records from a transcript answer, and made the read slower: 25
to 60 ms on an 8.6 MB file, 206 to 372 ms on an 86 MB one with screenshots. It searches each whole line for two marks,
validates a multi-MB `api-request` copy only to drop it, unmarshals whole lines, and judges every line twice (to count in
`readTail`, to keep in `keptLines`).

Decide from the start of the line instead. The shapes Claude Code writes, with what decides each:
- `{"type":"api-request-blob",...}`: the type comes first. Drop it, without validating the rest
- `{"parentUuid":...,"isSidechain":false,"attachment":{"type":"environment",...},"type":"attachment",...}`: after a few short
  fields, the attachment object with its own type first. That inner type decides: an unread one drops the line there, without a parse
  of the rest
- `{"parentUuid":...,"isSidechain":false,"type":"user","message":...}`: the type comes after a few short fields. Keep it
- `{"parentUuid":...,"isSidechain":false,"message":{...long...},"type":"assistant",...}`: nearly every assistant record. The walk does
  not step over the long object: it stops there and takes the fallback

Walk the top-level keys from the front and stop at the first one that decides. A record shaped in any other way takes the
fallback, which is today's rule: search the line for the two marks, keep it when it has neither, and only then parse it whole.

`readTranscriptLastLines` judges each line once: what `readTail` found while counting is what is returned, not judged again by
`keptLines` (in a prototype, judging twice cost 17.4 ms against 10.1). The stream's backlog opens the file a second time through the
tailer and may stay as it is.

**Acceptance:**
- the kept lines, their order, their bytes and the window are the same as today, with two exceptions, both lines dropped from their
  start that today's whole-line parse kept: an `api-request` line that is cut short, and a line whose attachment object names an
  unread type first and that is cut short or whose later top-level type is not `attachment`. Any other line that does not parse is kept
- the table in `TestTranscriptDropsUnreadRecords` follows the exceptions: "api-request that does not parse", "attachment that does not
  parse" and "user record with an attachment field" become dropped. It gains a row for each shape above it lacks, a cut-short
  `queued_command` attachment (kept), a cut-short user line (kept), a type that comes after a long field (an `api-request` one, dropped,
  and an assistant one, kept), and a user line whose content quotes such a record
- the old and the new rule agree line by line over at least 300 real transcripts in `~/.claude/projects` (read only, by a probe
  that is not committed); the report gives the count and every difference. A complete real record whose attachment is dropped and whose
  type is not `attachment` is not an accepted difference: ask before going on
- the tail read is no slower than before the filter existed (commit 17ec4fbe4), within noise (10%), on both kinds of file at 1,000 and
  2,000 lines. A window of kept lines reaches further back than one of all lines (8.3 MB against 4.1 MB at 1,000 lines of the 8.6 MB
  file), so compare over the same bytes: give the old read the line count that makes it start at the same offset. The report gives the
  best of many runs for before the filter (at the same line count and over the same bytes), today and after

### Task 2: Blame and the Jira comment read runs through the shared cache
**Depends on:** none
**Chunk:** Other readers still decode every run, tab or channel on each call: measure, then move the costly ones to the shared readers
**Files:** `pkg/wshrpc/wshserver/blameruns.go`, `pkg/wshrpc/wshserver/blameruns_test.go`, `pkg/wshrpc/wshserver/wshserver_jira.go`, `pkg/wshrpc/wshserver/wshserver_jira_test.go`

**What to build:** `runsForCommits` and `jiraFinishers` decode every run, 157 MB on the installed database, on each call. Read them with
`wstore.GetAllRunsShared`. Its runs are shared and must never be modified. Where the answer depends on the order (a commit two runs
claim, two runs with the same time), keep today's answer: both readers select `db_run` with no `ORDER BY`, no index covers `version`,
so both return rowid order today. Keep the reader's order and do not sort the runs again.

**Acceptance:**
- both give the same answer as before, a tie included, and see a run written just before the call: a test of each for the tie and the
  fresh run (`jiraFinishers`' beside `seedFinishingRun`)
- neither changes a run it was given
