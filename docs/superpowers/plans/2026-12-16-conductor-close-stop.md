# Closing, stopping and continuing a conductor

**Effort:** effort:1e342cdc-1aa2-4bf7-a6c7-58e05b4e82ac
**Spec:** `docs/superpowers/specs/2026-12-15-conductor-close-stop-and-keys-design.md` (only "Closing a conductor", "Stopping and continuing" and what "Left to the builder" leaves open for them; "Needs me" and "Keys" are other runs' work)
**Verify:** `node scripts/verify.mjs ./pkg/conductor ./pkg/effortauto ./pkg/agentworker ./pkg/agentmsg ./pkg/jarvis ./pkg/jarvisstate ./pkg/orchestrate ./pkg/effortstore ./pkg/wavevault ./pkg/waveobj ./pkg/storagereport ./pkg/remotemode/... ./pkg/wshrpc/... ./cmd/wsh/...`
**Check:** `task check:ts && go vet ./pkg/... ./cmd/wsh/...`
**Final:** `node scripts/cdp/final-verify.mjs --stub-claude --isolate-claude-config conductor-life auto-plan auto-hub hub-timeline hub-waiting conductor-tree conductor-tab conductor-pane conductor-report kickoff-tab transcript-arc`

## For every worker

- Read first: the kickoff file `C:\Users\kael02\IdeaProjects\obsidian_vault\efforts\1e342cdc-1aa2-4bf7-a6c7-58e05b4e82ac-kickoff.md`, and the findings your task names in `C:\Users\kael02\IdeaProjects\waveterm\.superpowers\ux-scan\w2\report.md`. They were found on an older build: recheck each in the code before you fix it, and say in the report what you found.
- Another run changes the attention list, the run, agent and chunk status functions and the rows and tiles that draw them, at the same time. Keep edits in those files to what your task names. Add no attention kind.
- Records written before this change read and save unchanged: new stored fields are `omitempty`, and an initiative whose `Autonomy.Conductor` still names a closed tab keeps working as today.
- The user's installed Arc, its store and its processes are never touched. One app run at a time, only with 6 GB of memory free, through `ARC_FINAL_OUT=<tmp dir> node scripts/cdp/final-verify.mjs <scenario>`. Scenario steps wait on a condition with a deadline, never on a fixed sleep alone.
- A UI step must fail on the code before your change. Run it there once, or say in the report that you did not.
- Go behavior is tested in the function's existing table where there is one. Words in prompts and skills get no phrase tests (AGENTS.md).
- No new design tokens. Add no chunks to the initiative: what is left goes in your report.

## Decisions beyond the design

**Closing**
1. **A close at the prompt ignores workers.** `atRest` counted a running worker as work, which paused the initiative. Only the conductor's own turn, its own open question, or a background task the close would kill counts as "mid-turn" now. The idle stop keeps its worker check: it ends a process that a worker still reports to.
2. **A close during the kickoff always pauses, also at the prompt.** No event can open a conductor then, so "keeps running" would be false. Resume brings the same talk back.
3. **A conductor stopped but not yet reported behaves as one in `auto` on close**: at its prompt the next event opens a new one, which writes the report; mid-turn it pauses, and Resume returns to `stopped`. Otherwise the report is lost. The server takes a pause from `stopped` for this; no control offers one.
4. **Every recorded close clears `Autonomy.Conductor`** (it keeps `Workspace` and `Session`), in any state. So `conductor` empty with `workspace` set is the one sign of "its tab is closed", which the window reads for Reopen.
5. **The server says which outcome, the window says what brings it back.** The window already holds the live runs, workers and jobs, and the initiative's status line is built from the same function, so the dialog and the status cannot disagree.
6. **The confirm asks again.** The conductor can start a turn while the dialog is open. If the outcome changed, or the check now fails, the dialog comes back with the new line and nothing is closed. A confirm on a dialog that already said Arc could not tell closes: the user chose it knowing that.
7. **A new or reopened conductor takes over the workers of the closed one** (their `agent:parenttab`), once it is recorded as the initiative's conductor. It must be able to read, answer and close them, and notices, the tree and the cards all go by that tab. Waiting for the record keeps a start that loses to another conductor from taking them along; until then a worker's notice reaches the initiative anyway.

**Stopping and continuing**

8. **Stop is refused while paused in the kickoff**, and not offered there: there is no kickoff file to report against or to continue from. Make manual ends a kickoff. Stop during a usage limit stays out, as the spec names only auto and paused.
9. **Continue raises the check-in's baseline to the current chunk count**, as Keep going does. Otherwise an initiative stopped at a check-in would raise it again at the next chunk.
10. **Continue clears what the last finish wrote**: `StoppedTs`, `NoCommits`, `Report`, `Summary`, `ReportData`, `Merge`, `Acked`, `CheckInTs`, `GateWait`. It sets the initiative's own status back to `active`. A `Merge` left as landed would make Arc read the new branch as merged.
11. **On the branch landing Continue takes the branch up again, or makes it again under the same name** when a merge removed it. It excludes a merge and a hand off as those exclude each other.
12. **The phone's Stop stays check-in only.** A stale press there must not stop an initiative that has moved on, and the phone page is out of scope.
13. **A cleared check-in keeps its baseline.** "Open" means not done, skipped or deferred. The conductor is owed a line, since it waits for an answer.
14. **A finish is refused while the continue line is still owed.** The conductor may still be writing its report when the user continues; the user's later word wins. Once the line is delivered, that turn is over.
15. **The server refuses a chunk added by any agent of a run on an autonomous initiative.** A rule in a prompt alone was broken in 2 of 2 runs.
16. **The Waiting tray's Unblock on an autonomous initiative opens its tab with the answer field open**: press, type, Enter, as many steps as a field in the tray, with one place that takes the answer, and the tray's rows stay the other run's. An ordinary initiative's Unblock is unchanged.

**The lines Arc sends** (exact, shared by tasks 4, 5 and 10)

| Line | When |
|---|---|
| `initiative: stop` | Stop from auto or paused. From a check-in it stays `initiative: check-in: stop` |
| `initiative: continue` or `initiative: continue: <what to do next>` | Continue; the text on one line |
| `initiative: check-in: cleared` | the check-in cleared by itself |
| `initiative: chunk unblocked: <label>` or `initiative: chunk unblocked: <label> (the user answered: "<answer>")` | Unblock; the answer on one line, cut at 1000 characters as a worker's notice is, since the chunk's note holds it whole |

**Events** on the initiative: `auto-stopped` (a Stop outside a check-in), `auto-continued` (its text is what to do next), and `checkin-answered` with the text `cleared`.

### Task 1: Add the wire forms the window and the server share
**Depends on:** none
**Files:** `pkg/wshrpc/wshrpctypes_effort.go`, `pkg/wshrpc/wshserver/wshserver_conductorclose.go`, `pkg/wshrpc/wshclient/wshclient.go`, `frontend/app/store/wshclientapi.ts`, `frontend/types/gotypes.d.ts`

**What to build:** Only the types and the generated bindings, so the window's tasks run beside the server's. The new command answers with an error that says it is not built yet; task 2 fills it in. The new field is read by nothing until task 5.

**Interfaces:**
- `ConductorCloseCheckCommand(ctx, CommandConductorCloseCheckData{TabId string "tabid"}) (*CommandConductorCloseCheckRtnData, error)`; the answer has `Outcome string "outcome"` and `State string "state"` (the initiative's state). `outcome` is `runs-on` (an event opens a conductor again), `pauses`, `stays` (paused, at a check-in, in review or done: the close changes no state), or `none` (the tab is no initiative's current conductor).
- `CommandEffortAutoData.Next string` (`json:"next,omitempty"`), what to do next, for the action `continue`, which its `Action` comment lists.

**Acceptance:**
- `task generate` leaves no further change, and Check passes

### Task 2: Decide on the server what closing a conductor does
**Depends on:** Task 1
**Files:** `pkg/conductor/conductor.go`, `pkg/conductor/session.go`, `pkg/conductor/deliver.go`, `pkg/conductor/kickoffform.go`, `pkg/conductor/conductor_test.go`, `pkg/conductor/session_test.go`, `pkg/conductor/deliver_test.go`, `pkg/conductor/kickoffform_test.go`, `pkg/effortauto/effortauto.go`, `pkg/effortauto/effortauto_test.go`, `pkg/wshrpc/wshserver/wshserver_conductorclose.go`, `pkg/wshrpc/wshserver/wshserver_conductorclose_test.go`, `pkg/wshrpc/wshserver/wshserver_effortauto.go`, `pkg/wshrpc/wshserver/wshserver_effortauto_test.go`, `pkg/waveobj/wtype.go`

**What to build:** Closing a conductor's tab follows decisions 1 to 4 (findings W2-9, W2-31), and one function decides the outcome for both the close itself and `ConductorCloseCheckCommand`, which tells the window beforehand. A conductor reopened while its initiative is in the kickoff, or paused from it, comes up with its kickoff form attached at once (`session:brainstorm`, the file `attachKickoffForm` would pick), since the new tab has no turn's end yet to attach it (W2-36).

**Interfaces:**
- `effortauto` takes `pause` from `stopped`.
- `conductor.Start` and `conductor.Reopen` keep their signatures.

**Acceptance:**
- at its prompt in `auto`: with a worker running, a run live, or neither, a close leaves the state `auto` and clears the conductor; the next owed line opens a new one. The same holds in `usage`, where the new one opens after the reset
- mid-turn, on its own open question, or with a background task of its own running, a close in `auto`, `usage` or `stopped` pauses, and Resume returns to the state before it
- in `stopped` at its prompt, a close leaves `stopped`, and a landing after it opens a new conductor carrying that line
- in `kickoff`, a close pauses in both cases. In `paused`, `checkin`, `review` and `done` the state stays and the conductor is cleared; the user's answer to a check-in then opens a new one as today
- every close keeps the session and the workspace; a stale tab of a replaced conductor changes nothing; a close whose workspace is unknown keeps the old record
- for each of those cases the command answers the outcome the close then has
- the first start of a conductor still never doubles one that a Pause and Resume already started and the user closed
- reopening in the kickoff sets the new tab's `session:brainstorm`; in other states, or with no such file, nothing is set
- a conductor opened while the initiative is `stopped` is told so in its launch prompt: start nothing, and once live runs and workers have finished write the final report and finish
- the idle stop still leaves a conductor alone while a worker of its own runs

### Task 3: Owe a worker's answer to the initiative when its conductor is closed
**Depends on:** Task 2
**Files:** `pkg/agentworker/lifecycle.go`, `pkg/agentworker/orphan.go`, `pkg/agentworker/usersaid.go`, `pkg/agentworker/boot.go`, `pkg/agentworker/lifecycle_test.go`, `pkg/agentworker/orphan_test.go`, `pkg/agentworker/usersaid_test.go`, `pkg/agentworker/boot_test.go`, `pkg/conductor/conductor.go`, `pkg/conductor/deliver.go`, `pkg/conductor/workers.go`, `pkg/conductor/workers_test.go`, `pkg/conductor/deliver_test.go`

**What to build:** A conductor's worker (one stamped `agent:initiative`) that finishes, exits or is settled at boot with its parent's tab gone owes its usual notice to the initiative instead of becoming an orphan, and that opens a conductor as a landing does. The initiative's recorded conductor takes over its workers whose parent tab is gone (decision 7): when a replacement is recorded, when that conductor's turn opens or ends, and on the minute tick, which covers a Reopen or a user's action recorded outside this package.

**Acceptance:**
- a worker that ends its turn after the conductor's close: its notice is on the initiative's owed lines once, it is not marked orphaned, its recorded end reads `done` (`exited` when its process exited), and in `auto` or `stopped` a new conductor opens with the notice
- the same for a notice already owed or held when the tab closes. It is never typed into the closing session, and it is delivered at the latest on the next minute tick
- what the user told that worker after the close is quoted and owed too
- in `paused`, `usage` and `checkin` the notice is kept and delivered once the initiative is back; in `review`, `done`, or after Make manual, the worker is raised as an orphan as today, and so is any worker with no initiative stamp
- after a replacement or a Reopen, the workers' parent tab is the new conductor's, their tabs are published, and their next notice goes to it the normal way; a worker whose parent tab still exists is not moved; a start that is refused, or one closed because another conductor was recorded first, moves none, and the recorded one gets them
- a run's workers and leads are never touched

### Task 4: Keep a check-in true, carry an unblock's answer, and keep runs from adding chunks
**Depends on:** Task 2
**Files:** `pkg/effortauto/effortauto.go`, `pkg/effortauto/effortauto_test.go`, `pkg/jarvis/effortops.go`, `pkg/conductor/events.go`, `pkg/conductor/events_test.go`, `pkg/wshrpc/wshserver/wshserver_effort.go`, `pkg/wshrpc/wshserver/wshserver_effort_test.go`, `frontend/app/view/agents/arcmessagemodel.ts`, `frontend/app/view/agents/arcmessagemodel.test.ts`, `scripts/cdp/scenarios-transcript-arc.mjs`

**What to build:** What a change to the chunks does to an autonomous initiative (findings W2-19, W2-44, W2-65; decisions 13 and 15).

**Acceptance:**
- a check-in clears to `auto` in the same write that brings the chunk count under twice the baseline or leaves no open chunk: after a remove, done, skipped or deferred through `EffortMutateCommand`, and after a landed run ticks its chunks, before that run's own line is delivered. The event and the line are recorded once, and with the conductor's tab closed it opens one
- it stays up when the count is still at the threshold with an open chunk, a parked one included; a later added chunk past the threshold raises it again
- the user's change of a blocked chunk to another status owes the unblocked line with the answer given in the op's note; with no note, or a blank one, the line is as today. The note is the chunk's newest. The conductor's own unblocks owe nothing, as today
- adding a chunk from a run's lead or worker on an autonomous initiative, in any of its states, is refused with an error that says to list it in the run's report, and nothing in that batch is applied; its other ops, the conductor, its workers, the user, and a run on an ordinary initiative are not refused
- the transcript's row for an unblocked line shows the label as the chunk and the answer as its detail, also when the label holds quotes or parentheses. Scenario `transcript-arc` gets a step that shows that row with an answer, and one without

### Task 5: Stop an initiative at any time, and continue it
**Depends on:** Task 2, Task 4
**Files:** `pkg/effortauto/effortauto.go`, `pkg/effortauto/effortauto_test.go`, `pkg/effortauto/branch_test.go`, `pkg/jarvis/effortops.go`, `pkg/wshrpc/wshserver/wshserver_effortauto.go`, `pkg/wshrpc/wshserver/wshserver_effortauto_test.go`, `pkg/wshrpc/wshserver/wshserver_effortmerge.go`, `pkg/wshrpc/wshserver/wshserver_effortmerge_test.go`, `pkg/wshrpc/wshserver/wshserver_remoteinitiative.go`, `pkg/wshrpc/wshserver/wshserver_remoteinitiative_test.go`

**What to build:** The server side of Stop from auto and paused, of Continue from `stopped`, `review` and `done`, and of a Resume that reopens the kickoff's talk (findings W2-17, W2-31, W2-36, W2-38, W2-56; decisions 8 to 12 and 14). With the conductor's tab closed, Stop and Continue open a new conductor that gets the line, as Resume does today; a Resume to the kickoff reopens the closed session instead, and falls back to a new one only when no session was recorded. The `initiative: resumed` line still follows, because a talk cut off mid-turn would otherwise sit silent.

**Interfaces:** action `continue` of `EffortAutoCommand`, with the optional line in `CommandEffortAutoData.Next`. Actions `stop`, `resume` and `reopen` keep their shape.

**Acceptance:**
- Stop from `auto` and `paused` (also paused from `stopped` or `usage`) ends in `stopped` with the stop time, the gate wait cleared, the line and the event; starts are refused from then on; live runs are not cancelled. From a check-in nothing changes. From `kickoff`, `usage`, or paused in the kickoff it is refused and changes nothing
- Continue from each of the three states ends in `auto` with the same kickoff file, done lines, landing and branch name, everything in decision 10 cleared, the status `active`, and the baseline at the current chunk count; the event keeps the line; no kickoff runs
- an initiative stopped, continued and finished again reports as finished, not stopped
- on the branch landing: a branch still there is taken up with its commits; one a merge removed is made again and its tree recorded; a Continue that fails, or whose conductor the gate refuses, removes only a branch it made and leaves the state as it was; Continue and a merge refuse each other while one runs
- Continue from any other state is refused, and so is one whose conductor runs on another machine, as a Reopen is, before any branch is made
- a finish that arrives while the continue line is still owed is refused with an error that says the user continued and to end the turn, and changes nothing; after the line is delivered a finish is taken
- Resume of a kickoff whose tab was closed reopens the recorded session and starts no new one
- the phone's Stop outside a check-in is refused

### Task 6: Say what an initiative with a closed conductor waits for
**Depends on:** none
**Chunk:** chunkWorkers in autonomymodel.ts has no caller: remove it, or draw its 'added <time>'
**Files:** `frontend/app/view/jarvis/initiativewaits.ts`, `frontend/app/view/jarvis/initiativewaits.test.ts`, `frontend/app/view/jarvis/initiativewaitsstore.ts`, `frontend/app/view/jarvis/autonomymodel.ts`, `frontend/app/view/jarvis/autonomymodel.test.ts`, `frontend/app/view/jarvis/autonomyband.tsx`, `frontend/app/view/jarvis/effortmodel.ts`, `frontend/app/view/jarvis/effortmodel.test.ts`, `frontend/app/view/jarvis/briefrows.ts`, `frontend/app/view/jarvis/briefrows.test.ts`, `frontend/app/view/jarvis/briefsurface.tsx`, `frontend/app/view/jarvis/briefmutations.test.ts`, `frontend/app/view/jarvis/briefingfixtures.ts`, `frontend/app/view/jarvis/hubtimelinemodel.ts`, `frontend/app/view/jarvis/hubtimelinemodel.test.ts`, `frontend/app/view/jarvis/hubtimeline.tsx`, `frontend/app/view/agents/initiativeoverviewmodel.ts`, `frontend/app/view/agents/initiativeoverviewmodel.test.ts`, `frontend/app/view/agents/agentsviewmodel.ts`, `frontend/app/view/agents/agentsviewmodel.test.ts`, `frontend/app/view/agents/liveagents.ts`, `frontend/app/view/agents/session-models/sessionviewmodel.ts`, `frontend/app/view/agents/session-models/sessionviewmodel.test.ts`, `pkg/remotemode/web/static/projectors.js`, `scripts/cdp/scenarios-auto-plan.mjs`, `scripts/cdp/scenarios-auto-hub.mjs`

**What to build:** Hub's row and band name the run, worker or job an initiative waits for, or its next wake (W2-9). One pure function finds that work from the loaded runs, the roster and the jobs; the row, the band and (task 7) the close dialog all read it. Workers are found by a new `AgentVM.initiativeId`, read from the tab's `agent:initiative`, with the current conductor's tab as the fallback for older workers. With the conductor closed, the Timeline keeps its conductor's entries and pinned workers (it drops both today because it tests for a conductor tab), and the cards still show a worker that asks. A parked card's text is the note that parked the chunk, not the newest note (W2-19). Remove `chunkWorkers`, and `runStages`, which only fed it, with their tests.

**Interfaces** (used by tasks 7 and 9):
```ts
export type InitiativeWait = { kind: "run" | "worker" | "job"; id: string; name: string };
// live runs first, then workers, then running chunk jobs, oldest first in each
export function initiativeWaits(i: { effortOid: string; conductor?: string; runs: Run[]; agents: AgentVM[]; jobs: Job[] }): InitiativeWait[];
// "run “Fix pager”", "worker “Bench: worker” and 2 more"; "" for none
export function waitsText(waits: InitiativeWait[]): string;
// initiativewaitsstore.ts
export function initiativeWaitsAtom(model: AgentsViewModel, effortOid: string, conductor?: string): Atom<InitiativeWait[]>;
// autonomymodel.ts: the conductor's tab was closed here
export const conductorClosed: (a: EffortAutonomy) => boolean;
```
A run's name is its title as Hub's Runs list writes it; a job's is its chunk. A held or finished run and a stopped worker are not waits.

**Acceptance:**
- closed in `auto`: the row reads `tab closed` with `waits for run “X”`, and the band `Waiting, conductor tab closed: run “X”`; with nothing live, `next wake <time>`; with nothing live and no wake, `no wake date set`. That last text never shows while a run, worker or job is live, whether or not a chunk names it
- paused: the row and the band name what finishes by these names (not a short id), and only work that is still live
- stopped with work live: the band reads `Stopped. Run “X” finishes, then the conductor writes its report.`; with none, as today
- a start refused for CPU or memory still reads first, as today
- the text follows a run's landing or a worker's end without a reload
- `projectors.js` is regenerated with `task sync:remoteweb` and committed
- scenario `auto-plan`: the closed conductor's band with a live run seeded in the page names that run, then its wake once the run has landed, and its Timeline still lists its entries. `auto-hub`: the closed row and the paused row name their run

### Task 7: Say in the close dialog what happens to the initiative
**Depends on:** Task 1 (uses ConductorCloseCheckCommand's types), Task 6 (uses initiativeWaits and waitsText)
**Files:** `frontend/app/view/agents/closesession.ts`, `frontend/app/view/agents/closesession.test.ts`, `frontend/app/view/agents/agentactions.ts`, `scripts/cdp/scenarios-conductor-tree.mjs`

**What to build:** The dialog for a conductor gives the outcome in one line (W2-9, W2-31; decisions 5 and 6), keeps naming the finished runs and agents that close with it, and no longer says "This can't be undone", since Reopen undoes it. The other dialogs stay as they are.

| Outcome | The line |
|---|---|
| `runs-on`, with live work | `The initiative keeps running. Arc opens a conductor again for run “X”.` |
| `runs-on`, with a start waiting for room | `The initiative keeps running. Arc opens a conductor again once there is CPU for what it asked to start.` (or `memory`). It comes first, as in the status line |
| `runs-on`, with a wake only | `The initiative keeps running. Arc opens a conductor again at its next wake, <time>.` |
| `runs-on`, with neither | `The initiative keeps running, with nothing due to bring a conductor back. Reopen it from the initiative.` |
| `runs-on` in `usage` | the first line's form, for when the usage limit resets |
| `runs-on` in `stopped` | `The initiative stays stopped.`, then what opens a conductor for its report, or Reopen |
| `pauses` | `It is at work, so closing it pauses the initiative. Resume continues it.` |
| `pauses` in the kickoff | `Closing it pauses the kickoff. Resume brings this talk back.` |
| `stays` | `The initiative stays paused.` / `Your answer to the check-in opens a conductor again.` / for review and done, `The initiative is finished and keeps its report.` |
| the check failed | `Arc could not tell what this does to the initiative: <reason>.` |

**Acceptance:**
- each row above from the model, and `none` gives the ordinary agent dialog
- confirming asks the server again: the same outcome closes the finished work and then the conductor; a different one, or a check that fails now, brings the dialog back with the new line and closes nothing; a confirm on the line that says Arc could not tell closes
- scenario `conductor-tree` with the command answered in the page: `main-close` shows the live run's name and still closes what it closed; a new step shows the pausing line; another answers `runs-on` first and `pauses` at the confirm, and sees the new line with no close sent; another answers an error and shows the last row's line

### Task 8: Take an answer when a parked chunk is unblocked
**Depends on:** none
**Files:** `frontend/app/view/jarvis/replyfield.tsx`, `frontend/app/view/jarvis/chunkunblock.tsx`, `frontend/app/view/jarvis/chunkunblockstore.ts`, `frontend/app/view/jarvis/hubinitiativetab.tsx`, `frontend/app/view/jarvis/briefqueueactions.ts`, `frontend/app/view/jarvis/briefqueueactions.test.ts`, `frontend/app/view/agents/workspaceoverview.tsx`, `scripts/cdp/scenarios-hub-timeline.mjs`, `scripts/cdp/scenarios-hub-waiting.mjs`, `scripts/cdp/scenarios-conductor-tab.mjs`

**What to build:** Unblock on a chunk the conductor parked opens an answer field with what the chunk needs above it, and sends the answer as the note of the change to pending (W2-19). It is on Hub's parked card and on the Conductor and Initiative tabs' parked card, which only link to the notes today and keep that link. The Waiting tray's Unblock follows decision 16. The undo toast stays, and puts the chunk back to blocked with the reason it was parked for.

**Interfaces** (used by task 9): `ReplyField({ label, placeholder, send, busy, onSend, onCancel })` in `replyfield.tsx`: focused when it opens; Enter sends, Shift+Enter breaks the line, Esc cancels; an empty text may be sent; `onSend(text: string)` gets it trimmed. It carries `data-reply-field`, and its send button `data-reply-send`.

**State changes and their moments:** the field opens and closes as an inline reveal (6); an unblocked card leaves and the rest close up, as today (1, 2).

**Acceptance:**
- sending with text writes `setChunkStatus pending` with the text as its note; sending it empty writes it with no note; Esc writes nothing
- a refused write shows its reason and keeps the field and its text
- the tray's Unblock on a parked chunk of an autonomous initiative opens that initiative's tab with the chunk's field open and writes nothing by itself; on an ordinary initiative, and for Done, it acts as today
- scenario `hub-timeline`: the parked card's field opened, its question shown, a refused send showing its reason with the text kept, then an answer sent and read in the write; `conductor-tab`: the same on the Conductor tab; `hub-waiting`: the tray's Unblock lands on the open field

### Task 9: Put Stop, Continue and Reopen on the initiative
**Depends on:** Task 1 (uses the action continue and its next field), Task 6, Task 8
**Files:** `frontend/app/view/jarvis/autonomymodel.ts`, `frontend/app/view/jarvis/autonomymodel.test.ts`, `frontend/app/view/jarvis/autonomyband.tsx`, `frontend/app/view/jarvis/effortcontinue.tsx`, `frontend/app/view/jarvis/conductorreopen.ts`, `frontend/app/view/jarvis/briefmutations.test.ts`, `frontend/app/view/jarvis/hubtimelinemodel.ts`, `frontend/app/view/jarvis/hubtimelinemodel.test.ts`, `frontend/app/view/jarvis/hubtimeline.tsx`, `frontend/app/view/agents/conductortabmodel.ts`, `frontend/app/view/agents/conductortabmodel.test.ts`, `frontend/app/view/agents/initiativeact.ts`, `frontend/app/view/agents/workspaceoverview.tsx`, `frontend/app/view/agents/conductorreport.tsx`, `scripts/cdp/scenarios-auto-plan.mjs`, `scripts/cdp/scenarios-conductor-tab.mjs`, `scripts/cdp/scenarios-conductor-pane.mjs`, `scripts/cdp/scenarios-conductor-report.mjs`, `scripts/cdp/scenarios-auto-hub.mjs`

**What to build:** The controls (findings W2-9, W2-17, W2-31, W2-38, W2-56).

Hub's band, in this order, the primary one last: auto `Stop`, `Pause`; paused `Stop`, `Resume`; paused in the kickoff `Resume` only; stopped `Continue`; review `Report`, `Continue`, `Merge`; done `Report`, `Continue`. Which is primary stays as today, the branch with nothing to merge included. While the conductor's tab is closed and its session is recorded, `Reopen` stands in place of `Go to it` (decision 4); an older record that names a closed tab keeps `Go to it`. When the tab is too narrow for the text and the buttons in one line, the buttons wrap under the text.

`Continue` opens the answer field of task 8 under the band, for "what to do next", which may stay empty; sending it continues.

On the Agent surface and the Cockpit zoom, where there is no band: the paused card gets `Stop` beside `Resume` (not in the kickoff); the report's footer and the final review card get `Continue`, which opens the same field; and an Initiative tab shown on another agent's pane while the conductor is closed gets one status line under its header, with the band's text and `Reopen`.

The Timeline and the Conductor tab's "Written before ..." note word the new events: stopped, continued (with what to do next), and a check-in that cleared.

**State changes and their moments** (`docs/reference/motion-system.md`): the controls swapping keep `StepSwap` (10); the field opens and closes as an inline reveal (6); the Agent surface's status line enters as a card (1, 2); a refused action shows its reason as today.

**Acceptance:**
- the controls per state as above, from the model
- Stop and Continue send one `EffortAutoCommand` with the action, the workspace and, for Continue, `next`; the press is held while it runs, and a refusal shows its reason and keeps the typed text
- Reopen opens the same session and lands on its tab; it is absent while the tab is open, and when no session was recorded
- after Continue no surface shows the old report, the Stopped word or its muted tone
- scenario `auto-plan`: Stop in auto and in paused, with what each sends; Reopen on a closed conductor; Continue on a stopped, a reviewed and a done initiative, typing a line and reading what is sent, with one refused first and its reason shown beside the kept text; the band at 600 px with its text readable and every button inside it. `conductor-tab`: Stop on the paused card and the new timeline entries. `conductor-report`: Continue in the footer. `conductor-pane`: the status line with Reopen on another agent's Initiative tab, and Continue on the final review card of an initiative that filed no report data

### Task 10: Tell conductors and leads the new rules
**Depends on:** none
**Files:** `skills/conductor/SKILL.md`, `cmd/wsh/cmd/claude-mod/skills/conductor/SKILL.md`, `skills/initiatives/SKILL.md`, `cmd/wsh/cmd/claude-mod/skills/initiatives/SKILL.md`, `pkg/jarvis/leadprompt.go`, `pkg/jarvis/leadprompt_test.go`, `pkg/orchestrate/queue.go`, `claude/arc-view-mod/testdata/plan-lead.txt`, `claude/arc-view-mod/testdata/plan-lead-replacement.txt`, `docs/orchestrator-guide.md`, `docs/reference/architecture.md`, `docs/agents/brainstorm.md`

**What to build:** The text side of this plan. The conductor's skill gets a row per line in the header's table, plus:
- a stop outside a check-in is handled as `check-in: stop` is
- in the state `stopped`, whatever line woke it (a landing, a worker's notice, `restarted`, `resumed`): start nothing, and once no run or worker is live write the report and finish. The rows that say "carry on" or "start what is ready" name this exception
- a finish refused because the user continued: end the turn, and the line follows
- on `continue`: run no kickoff, re-read the initiative and the kickoff file, take the user's line as their steering (as new chunks when it needs them), and carry on
- on `check-in: cleared`: carry on
- on `chunk unblocked`: the answer is in the line and whole in the chunk's newest note; with none, work the chunk on your own best call and do not park it again for the same reason
- on `resumed` while in the kickoff: carry on the same talk, and ask the open question again, without a fresh read of the code
- on `run landed`: take each open issue of the run's report in as a chunk or defer it, since the run adds none
- a conductor may be one that was reopened, or one that took over the workers of a closed one

A run lead's wrap-up rule: its open issues become chunks only on an ordinary initiative; on an autonomous one (`wsh effort show <effort> --brief` prints its autonomy) they go in the report alone, and the server refuses the add. The line for a last round follows the same rule. The guide's two passages, the architecture's conductor paragraph (what a close does per decisions 1 to 4, the worker's answer, Stop, Continue, the check-in clearing) and the brainstorm doc's attach paragraph say what the code of this plan does.

**Acceptance:**
- the copies under `cmd/wsh/cmd/claude-mod` come from `task sync:claudemod` and match their sources
- the lead prompt's fixtures match what the code builds, and the existing prompt tests pass
- no text anywhere still says that closing a conductor with a worker running pauses the initiative, or that Stop exists only at the check-in

### Task 11: Walk the whole path on the real engine
**Depends on:** Task 3 (its scenario needs the worker's answer to open a conductor), Task 5 (Stop and Continue on the server), Task 4 (the unblock line it reads), Task 7 (the dialog it closes through), Task 9 (the band it drives), Task 10 (the skill its run against the real claude follows)
**Chunk:** Build what closing, stopping and continuing a conductor does (designed in the kickoff)
**Files:** `scripts/cdp/scenarios-conductor-life.mjs`, `scripts/cdp/scenarios.mjs`, `scripts/cdp/final-verify.mjs`, `scripts/cdp/final-verify.test.mjs`, `scripts/cdp/fixtures/stub-claude/main.go`, `scripts/cdp/fixtures/stub-claude/README.md`, `docs/reference/cdp-verification.md`

**What to build:** A scenario `conductor-life` in the isolated app, on real tabs, the real store and the real `pkg/conductor` and `pkg/agentworker`, with no RPC caught. Only the agent is a stand-in: `final-verify.mjs --stub-claude` builds a small program named `claude` and puts it first on the app's PATH, so a run costs no tokens and waits on no model. The stand-in keeps a session open in its terminal, reports its turns the way claude's hooks do, writes the transcript Arc reads, resumes a session by id, and runs the `wsh` commands a message tells it to. Without the flag the same scenario runs against the real `claude`: its messages are written as plain instructions a model can follow.

The path, one step each with a screenshot: the initiative in `auto` with a conductor at its prompt and a live worker; the close dialog naming the worker; the tab closed, with the initiative still running and the band naming the worker; the worker's answer opening a new conductor that has it; closed again and reopened on the same session; a parked chunk unblocked with an answer the conductor receives; Stop from the band, and the conductor's finish; Continue with a line, back in `auto` with that line received and no kickoff.

The scenario makes its own scratch project and removes it, its initiative and its tabs in teardown. The kickoff's hand off may be sent by RPC.

**Acceptance:**
- every step above passes under `--stub-claude --isolate-claude-config`, waits on conditions with deadlines, and survives a start refused for CPU or memory by trying again until its deadline
- nothing is written outside the app's store, the scratch project and the output folder; the stand-in never runs without the flag
- the flag is parsed, and is never passed on as a scenario name (`final-verify.test.mjs`)
- one run against the real `claude` on Haiku (`ANTHROPIC_MODEL`), in the isolated app, is tried once with 6 GB free. The report says which steps passed and what a model did differently; a step that fails only because of the model's behavior is reported, not chased
- the doc names the flag and when to use it
