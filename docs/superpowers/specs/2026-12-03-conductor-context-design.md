# Conductor context: a bounded compaction

## Intent

An autonomous initiative's conductor must keep a bounded context however long the initiative runs. Today Arc
compacts the conductor with instructions that keep the whole chunk plan, every chunk's state and every call it
made, so what survives each compaction grows with every chunk; on a long initiative the summary itself fills the
context. The thresholds are also high: compaction waits until 60% of the window at a chunk boundary and 85% at
any prompt, which on a 1M window means carrying up to 600k tokens on every event.

## Goals

- What survives a compaction stays roughly the same size whatever the number of chunks.
- The conductor runs at a context share the owner is comfortable with: around 30-40%.
- A conductor whose compaction no longer frees room keeps working.

## Non-goals

- Measuring context growth now. It is measured once an initiative has run in the mode, from the conductor's
  transcript, which already records each turn's token usage; the thresholds are tuned from that.
- Changing how a run lead compacts, or how Arc wakes, stops and resumes the conductor.
- Pi conductors. The change covers claude conductors; a pi conductor keeps pi's own compaction and
  after-compaction rules. Why: no conductor has run yet, and pi can follow once claude's is proven.

## Anti-goals

- A conductor that acts after a compaction without the chunk plan or the kickoff in view.
- A conductor that compacts over and over without freeing room.

## Decisions

1. **Compaction keeps only what Arc does not store.** The compaction keeps the initiative, the kickoff file's
   path, the runs and workers in flight (their ids and chunks) and the turn in progress. It drops the chunk
   plan, the chunk states and the call log, which Arc already stores on the initiative, and tool output, code
   bodies and reports already acted on. Why: whatever the summary carries grows with the initiative; what Arc
   stores needs no carrying, and the conductor re-reads it.

2. **Lower thresholds, from hand-off on.** Once the kickoff is handed off, Arc compacts the conductor when a run lands or is held and its context is at 30% of its
   window or more, or at any prompt at 40% or more. They stay a share of the session's own window. Why: the owner
   is comfortable around 30-40%; on a 200k window this compacts at most chunk boundaries, which is cheap once a
   compaction keeps little. During the kickoff Arc does not compact the conductor at all, and the re-grounding and
   the fresh-session fallback do not apply: the user is in the conversation, the kickoff is a few questions, there
   is no kickoff file to re-read yet, and the brainstorm's own after-compaction rule covers a compaction there.

3. **Arc re-grounds the conductor after every compaction.** After a compaction Arc gives the conductor back its
   opening, the way it gives a run lead its rules after a compaction: the initiative, the kickoff file's path,
   that it works by the conductor skill, and to re-read the initiative and the kickoff file before its next call.
   Why: a compaction drops the launch prompt, and once the summary no longer holds the chunk plan, a skipped
   re-read means deciding without it. The re-read is bounded too: a short view of the initiative with each
   chunk's status and only the latest note of each open chunk, not every chunk's whole note trail; the full call
   log is read only for the final report. Why: a re-read of the whole log would grow with the initiative the way
   the summary did.

4. **A fresh session when compaction stops freeing room.** If the context share reported after a compaction is
   still at or above the chunk-boundary threshold (30%), Arc ends the conductor's session and starts a fresh one
   in the same tab. It rebuilds from the initiative, the kickoff file and the live runs and workers, as a
   restarted conductor does, and receives the lines still owed. Why: past that point the next boundary would
   compact again and free nothing. Arc starts at most one fresh session in a row: if the share after the next
   compaction since a fresh start is still at or above 30%, Arc keeps compacting at the thresholds but starts no
   other fresh session until a compaction brings the share below 30%, and logs that it held back. Why: a fresh
   start that lands near 30% would otherwise restart the conductor every chunk.

## Left to the builder

- The exact keep/drop wording of the compaction.
- How the conductor's opening comes back after a compaction; a run lead's session-start re-injection is the
  precedent.
- How a fresh session starts in the conductor's existing tab, and which line it receives.

## Deviations

- **The conductor runs on the 1h prompt cache, and Arc stops an idle conductor after 1h, not 5m.** This changes how
  Arc stops and resumes the conductor, which the non-goals exclude. The owner decided it on 2026-12-03, after the
  first real conductor had lost its 5m cache. Why: a conductor mostly waits on runs, which outlast 5m, so each
  wake re-wrote its whole context at the cache-write rate. A 1h write costs more than a 5m one, but a wake within
  the hour then reads the cache instead. The idle stop moves with the cache, since stopping a conductor whose
  cache is still warm would throw it away. Workers keep the 5m cache and the 5m idle stop. A conductor started
  before the change takes the 1h cache at its next resume or fresh session.
