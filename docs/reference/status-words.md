# Status words

One set of words for a run, an agent and a chunk, so one thing reads one way on every surface. They live in
`frontend/app/view/agents/statuswords.ts`; this page says what each means and who may act on it. The reasons are in
`docs/superpowers/specs/2026-12-16-needs-you-list-and-status-words-design.md`.

## On a new surface

- **Take the word from the module.** Never map a run, dag, agent or chunk status to text in a component or model.
- Words are lower case. A tile or head that starts a line wraps one in `sentence`.
- Detail may follow a word ("running · 2/5 tasks"), and never replaces it.
- The tone is the module's. Map it to the `@theme` tokens: `working` to `working`, `warning` to `warning`, `error` to
  `error`, `success` to `success`, and `muted` to the surface's grey.

| To show | Call |
|---|---|
| a run, from its `Run` | `runWord(runFacts(run, dag, digest))`, with what has loaded |
| a run, from a `RunInfo` | `runWord(runInfoFacts(info))` |
| whose a wait is, after the word | `ownedWord(text, owner)` |
| how many tasks are settled | `runProgress(dag)` in `runlineage.ts` |
| whether a run is finished, or counts as live | `runUnfinished(run)`, `runLive(run, now, needsYou)` |
| an agent | `STANDING_WORDS[standing]` |
| a run's worker that ended | `taskEndWord(task)` |
| a chunk, and an initiative's count | `chunkWord(status)`, `chunkCount(effort)` |

## A run

| Word | Means | Tone | Who may act |
|---|---|---|---|
| planning | a planning run, or a lead with no plan in, one that builds without a plan included | working | the lead |
| reviewing plan | the plan's reviewers are at work | working | nobody yet |
| plan review failed | the last review round failed | error | the lead |
| plan to approve | the plan waits for approval | warning | you |
| running | at work | working | nobody |
| blocked | a task, a merge or Verify holds it | warning | the wait's owner |
| lead exited, lead not responding, lead failed to start, worker exited | its agent stopped with the run unfinished | warning; muted while Arc brings it back | the wait's owner |
| verifying | the final stage runs. While the gate holds it, "waiting for CPU" or "waiting for memory" stands here | working | nobody |
| final failed | the final stage failed | error | the wait's owner |
| lead wrapping up | the final stage ended and the lead has not completed the run | working | the lead |
| landing | done, and its branch is merging back | working | nobody |
| land held | done, and something stops its branch from merging back | warning | the wait's owner |
| landed | done and merged back | success | nobody |
| done | done with nothing to merge, or with a held land you dismissed | success | nobody |
| failed | ended early by a failure | error | nobody |
| cancelled | ended early by a cancel | muted | nobody |

When two fit, the run's end comes first, then a stopped agent, then the stage it is at.

A wait has one owner, which `ownedWord` adds: "final failed · waits on you", "blocked · lead has it",
"land held · conductor has it".

- **Finished is not the dag being done.** A run is unfinished until it has an end status and its land is neither pending
  nor held. A land you dismissed no longer counts.
- **Live** is unfinished, and created within seven days unless it needs you.
- **A task is merged, a run is landed.** The count is merged tasks out of all. Skipped tasks count as settled, and a plan
  that merges nothing counts its done ones.
- The act is "Cancel run". "Stop" is an agent's or an initiative's.

## An agent

| Word | Means | Tone | Who may act |
|---|---|---|---|
| asking | it waits on an answer: a question, a permission prompt, a dialog | warning | you, or who the question went to |
| your turn | at its prompt, and not dismissed to the Idle line | warning | you |
| watching | at its prompt, and Arc or its own background work will wake it | muted | nobody |
| working | in a turn | working | nobody |
| idle | at its prompt and dismissed, or a run's worker or another agent's at its prompt | muted | nobody |

A run's ended worker reads as its task: **merged** or **done** (success), or **failed** (error), which covers a failed
review, a merge conflict and a failed Verify, also after the merge.

## A chunk

The stored status is the word.

| Word | Means | Tone | Who may act |
|---|---|---|---|
| pending | not started | muted | who drives the initiative |
| active | work is attached to it | working | its worker |
| blocked | it needs something before it can go on. "Parked" is the conductor's verb for putting it there, never the word | warning | you |
| deferred | put off | muted | who drives the initiative |
| done | finished | success | nobody |
| skipped | left out of the plan, and of the count's total | muted | nobody |

## An initiative

An autonomous initiative's row reads its mode (`autonomyFace` in `autonomymodel.ts`), with two words of this list: one
whose conductor's tab is closed reads **asleep**, and one whose start the CPU or memory gate refused reads **queued**, both
muted. "waiting" is kept for what waits on you. The Conductor tab's badge reads the same function, so it says the same.

## Who needs you

The words say what a thing does. Whether it waits on you is decided once, in the needs-you list:

- `pkg/jarvis/attention.go` lists every wait the server can see.
- `frontend/app/view/agents/cockpitsessionmodel.ts` decides each wait's owner, and `cockpitsessionstore.ts` beside it
  publishes the list, with the waits only the window knows. Hub, the nav badges, Ctrl+P, the Cockpit, the avatar, the
  popup and the taskbar read it from there.

A new surface reads that list, never the server's, and never decides an owner of its own. Whose each wait is:

| Wait | Owner |
|---|---|
| an agent at a permission, folder trust or other prompt | you, at once, also in a conducted run |
| a blocked dag its lead was woken for | the lead while it works or has a shell task or subagent running, and for its first five idle minutes; then you. Never the conductor |
| a blocked dag its lead forwarded | you, at once |
| a blocked dag whose lead is down | as the stopped lead's own item: the conductor, else you |
| a land only the checkout holds | you, at once |
| any other wait of a conducted run | the conductor while it works, and for its first five watching minutes; then you |
| a wait with no run, or of a run with no conductor | you |

The Cockpit's badge counts the items its tiles show: an agent's own, those of the agents it started, and a check-in. Hub's
counts every other one, so the two add up to the list.

## Word functions that stay outside the module

Each of these turns something into a word, and none of them names a run's, an agent's or a chunk's state, so they stay
where they are. A new one that does goes into `statuswords.ts`.

| Function | Where | Why it stays |
|---|---|---|
| `taskStateLabel`, `taskStripLabel`, `treeStripLabel`, `wordTone`, `timedWord`, `laneWord`, `reviewStateText` | `runlineage.ts`, `runstrip.ts`, `dagnodes.tsx`, `workspacerungraphmodel.ts`, `taskroute.ts` | A task's state and its review's, not a run's. An ended worker that reads as its task takes `taskEndWord` |
| the final stage's step and hold words (`finalStageHold`, `FINAL_SLOT_WORDS`, `finalEndedWords`) | `finalstage.ts`, `runstrip.ts`, `runtimeline.ts` | The stage's own progress; `runWord` puts the hold in place of "verifying" through `finalStageHold` |
| `waitShort`, `waitLabel`, `queueKindLabel`, `NEEDS_STATUS`, `rowKindLabel` | `cockpitsessionmodel.ts`, `briefingmodel.ts`, `palette-items.ts`, `petpeekmodel.ts` | Name a kind of wait, not a state. `waitShort` takes a run's word from `RUN_WORDS` where one fits |
| `stepLabel`, `eventTone`, the feed's worker and check-in words | `timelinegroups.ts`, `runtimeline.ts`, `cockpitevents.ts`, `hubtimeline.tsx` | What happened at a time, not the state now. The Hub feed's run-end card reads `runWord` |
| `chunkTone`, `chunkParts` | `effortmodel.ts`, `conductortile.ts` | A chunk dot's class and a bar's part, with no text; the word is `chunkWord` |
| `autonomyWord`, `tileWord` | `conductortile.ts` | An initiative's autonomy state, which the conductor run's band owns ("Not here" in the spec) |
| `judgeRunState`, `statusTone` (narration, Jira) | `runlineage.ts`, `narrationtimelinemodel.ts`, `jiraticket.ts` | A judge's link, a narration line and a Jira status, none of them a run's word |
| `isLiveRun` | `cockpitsessionmodel.ts` | `runUnfinished` under another name: it picks which runs a surface reads and draws. A count of live runs takes `runLive` |
