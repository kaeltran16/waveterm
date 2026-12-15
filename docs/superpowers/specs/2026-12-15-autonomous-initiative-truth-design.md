# An autonomous initiative that tells the truth and does not stall

Eight findings of the 12-15 UX scan (W2-16, 36, 37, 40, 42, 59, 60, 61, 62, 64 and M-1), each rechecked against a25150f33:
all still reproduce from the code. The yardstick is the initiative's kickoff file
(`efforts/1e342cdc-1aa2-4bf7-a6c7-58e05b4e82ac-kickoff.md` in the vault). The next run builds
`2026-12-15-conductor-close-stop-and-keys-design.md` on the same files: closing, stopping, continuing and the check-in are
its work, and nothing here contradicts it.

Every new stored field is optional. A record without it reads and behaves as it does today.

## 1. A chunk is done when its run lands

- The engine ticks a plan's chunks when the run's land succeeds (`landRunLocked`, state landed), not at a lane's merge. A run
  whose final stage failed, whose land is held, or that is cancelled ticks nothing. A forced land is a land, and ticks.
- The tick comes after the merge and before the land is saved as landed. Why: a landed run is never landed again, so an Arc
  stopped between the two would leave the chunks open for good. Stopped before the save, the next land finds the merge and
  ticks then; the rule below makes a repeat harmless.
- A run with no landing tree has no land. Its chunks tick when its final stage ends passed or unverified.
- One tick per chunk: a single `setChunkStatus` whose note names the land commit, the run and every task that built it.
- A chunk is ticked only when every task naming it landed; one named by a skipped task stays open. Why: part of it was not
  built.
- A chunk already done is left alone, and setting a done chunk to done again adds its note but no second `chunk-done` event.
  Why: the conductor ticks on the landed line too, and History counted both.

## 2. The kept branch

- `Effort.KeptBranch` (branch, worktree, when, last merge outcome) is written by Make manual when the initiative's branch has
  commits main lacks, or when git cannot say. Nothing is written for a merged or empty branch. Why a field: Make manual drops
  the autonomy record, which held the only name of the branch.
- Hand off takes an existing `wave/init-<oid8>` up again: its registered tree when it is on disk, else a new tree on the
  existing branch. It decides from git, not from the field, so an initiative made manual before this change works too.
- **Undoing a failed hand off never removes a branch or tree it took up.** The undo is for one it created. Why: today's undo
  deletes the branch, which would now delete landed work.
- Hand off on the branch landing clears the field (the branch is the autonomy record's again). On the main landing the field
  stays, since that work is still not on main.
- The initiative's tab in Hub shows the kept branch with Merge whenever the field is set, and the hold's reason when a merge
  was held. Merge goes through `EffortMergeCommand` and the same land. A landed one clears the field and notes it on the
  initiative; it does not mark a manual initiative done.
- Merge takes a branch no run has landed on, with the conductor's own commits only: the project comes from the initiative, and
  no plan means no Check or Verify to run again, as for a branch only quick runs landed on. Why: Make manual keeps such a
  branch, so a refusal would show a Merge that can never work.
- **A merge and a hand off of one initiative exclude each other, and the second is refused with the reason.** One try-lock per
  initiative in the server is held by a merge from before it reads the initiative until the branch and tree are removed, and by
  a hand off from before it takes the branch until the record is saved. Why: a merge runs for minutes (Check, Verify) and ends by
  removing the tree a hand off in between would have given a new conductor.
- Storage treats a kept branch and its tree as it treats a live initiative's: kept, never offered for clearing.

## 3. The kickoff's form

- When a conductor's turn ends in the `kickoff` state, Arc looks in `.superpowers/brainstorm/*/brainstorm.json` under the
  session's directory for files whose `kickoff.effort` is this initiative, and attaches the newest (`session:brainstorm` on
  the tab), as the write hook does. The window already attaches from that meta.
- At the turn's end, not at each tool call: by then the conductor has written the file or chosen not to, and an old file is
  what it is asking about. A session's start is not a turn's end. The hook stays, since it attaches sooner.

## 4. Waiting for room

- A start refused by the CPU or memory gate is a typed error carrying the short resource and what was asked for (project and
  role). When the caller is the initiative's conductor, it is recorded as `Autonomy.GateWait`. A message of the conductor's
  that has to start its stopped worker again is such a start. A worker's refused start is not: the worker tells its conductor.
- The conductor's minute tick asks the gate, without taking a claim, whether it would admit that start. When it would, Arc
  clears the wait and owes `initiative: room to start: CPU is free` (or `memory is free`). Once a minute is enough, and it
  needs no new loop. Like a chunk wake it fires only in `auto`, and waits through a pause.
- A later start of the same project and role that is admitted clears the wait with no line. Stop and finish clear it too.
- No idle line is owed while a wait is set. Why: it would start a sweep whose only move is refused.
- The conductor's own session, refused while Arc resumes or replaces it, sets the same wait marked as its own. The tick
  already retries that start, so it owes no line, and the start clears it. It is set only where the tick retries: in a delivery
  of owed or held lines, not when the user's message to a stopped conductor is refused, which tells the user and queues nothing.
- The tick drops an own wait once the conductor's session runs, however it was started (Reopen included), or once nothing is
  owed or held any more. So it can never outlast what it waits for.
- Only one wait is kept, the latest. If an earlier, larger start is still refused on the retry, it waits again.
- While a wait is set in `auto`, the initiative reads "waiting for CPU" or "waiting for memory": Hub's row and band whatever
  the session does; the Conductor tab, the tree's row and the Cockpit tile when the session is neither working nor asking.
  A tile that says it is your turn keeps saying so: what you can act on comes before what nobody can.
- A press the user makes (Run autonomously, Resume) is refused as today: nothing waits behind it.
- A final stage whose verifier or end review the gate holds records the resource on the stage (`Held`), written where the
  session is refused and cleared where it is admitted. The views read it only while the stage runs and that session has not
  started, so one left on a stage that failed or that a human ended says nothing. Why on the record: the tree, the strip and Hub read no events. They
  say "waiting for CPU"; the figures stay where events are read. The Run section's headline says it too.

## 5. What the user tells a conductor's worker

- A worker's notice quotes what the user said to it since the last notice, from the worker's transcript, so the message box,
  the terminal and the brainstorm pane all count. So does the user's answer to a question the worker asked with its ask tool.
- Not the user's words: the worker's brief, another agent's message, and lines Arc sends by itself (a builder check's or
  judge's result, a job's end line, the restart nudge).
- The notice stays one line, so every reader of notices still knows it. The user's messages are joined with their whitespace
  collapsed, in quotes, capped at 1000 characters with a visible cut; `wsh agents read` shows the rest of the context.
- For a conductor's worker, a turn the user opened owes the conductor a notice too. Why: the skill has a worker end its turn on
  a question, so its notice is gone before the user answers, and the conductor would answer again or undo the answer.
  Other agents' workers keep today's rule.
- A mark on the worker's block keeps a message from being quoted twice.

## 6. The permission mode

- A status report that carries no permission mode takes the one its session last reported, before it is published. Not from a
  status that ended its session, and not across harnesses. Arc's own start-of-process status is left alone: the first
  prompt's report follows it.

## 7. After a stop

- Stop records `Autonomy.StoppedTs`, which outlives the move to review or done.
- A clause whose `reading` starts with "not met" (any case) is not met. Every count uses that rule.
- The report answers "Did it do what I asked?": "Stopped" after a stop, else "Yes" when every clause is met, "Partly" when
  some are, "No" when none is. Under it, "N of M done clauses met", then the count of other readings.
- The waiting item says the same: "done line met" only when every clause is met and nothing stopped it; otherwise that it was
  stopped, and N of M clauses met. With no report data it says "stopped" after a stop, else "finished". The done card on a main
  landing follows the rule.
- "What's left?" counts every chunk that is neither done nor skipped, not only the deferred ones, and says "Nothing" only when
  there is none. The band is not green for an initiative that was stopped.
- Finish records `Autonomy.NoCommits` when the branch has no commit main lacks (git unreadable: not set). Merge is then never
  the primary button: in the waiting card, the band and the report. Where it was the only primary one, Report takes its place.

## 8. The menu's Pause

- On an initiative its conductor drives, the menu's Pause and Resume send the band's actions, and the entry follows the
  autonomy state. Where the band has neither (check-in, stopped, review), the menu has neither.
- An initiative whose own status an earlier menu Pause left `paused` while its autonomy runs shows Resume, which sets that
  status back to active. Why: such an initiative never gets a replacement conductor.
- A done or manual initiative keeps today's entry.
