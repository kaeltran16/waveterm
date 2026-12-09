# Audit fixes H2, round 3: the phone's backlog of exactly 200 lines reads as cut

**Effort:** effort:0b44392b-967f-497e-8ec1-5111536fba84

Rounds 1 and 2 passed the final stage. Round 1's t-2 fixed b1a-R1 in the cockpit (`livetranscript.ts` asks for
`STREAM_TAIL_LINES + 1` lines and only `> STREAM_TAIL_LINES` is cut) but left the phone's half, which the finding
names ("The phone's 200-line tail has the same `>=` shape"), because it was outside that task's files. This round
closes it the same way. The kickoff file still governs:
`C:\Users\kael02\IdeaProjects\obsidian_vault\efforts\0b44392b-967f-497e-8ec1-5111536fba84-kickoff.md`.

### Task 1: The phone's transcript backlog is cut only past 200 lines
**Depends on:** none
**Chunk:** low b1a-R1: a transcript of exactly 300 lines offers Show earlier when there is nothing earlier
**Files:** `pkg/remotemode/agents.go`, `pkg/remotemode/agents_test.go`

`remoteStream` in `pkg/remotemode/agents.go` (around :356-363) tails `transcriptTailLines` (200, live.go:65)
through `TranscriptHook` and marks the first send cut with `len(lines) >= transcriptTailLines`. The server trims
the backlog to at most the tail asked for, so a transcript of exactly 200 lines and one of 2,000 both arrive as
200 and both read as cut, and the phone offers earlier lines when there are none.

Fix, matching the cockpit's: ask `TranscriptHook` for `transcriptTailLines + 1` lines, call the first send cut
only when it holds more than `transcriptTailLines`, and then pass on only its last `transcriptTailLines` lines,
so the extra line only proves the file holds more and the phone still opens on 200. Later sends are unchanged
and never cut.

Test: `TestStreamSaysWhenItsBacklogIsCut` in agents_test.go is the table for this. Change its rows to state the
new rule: a backlog one line past the tail is cut and arrives trimmed to `transcriptTailLines`, and a backlog of
exactly `transcriptTailLines` is not cut. Keep the check that appended lines are never cut. The old row that
called a backlog "as long as the tail" cut asserts the behavior this replaces, so it goes in the same commit.

Check what the phone does with the cut flag (`sink.Lines(lines, cut)` and its reader) only to confirm a 200-line
first send still renders as today; no phone-page or `static/` change is expected, so no `task sync:remoteweb`.
