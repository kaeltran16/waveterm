# UX scan fix: an autonomous initiative that tells the truth and does not stall

Read first: the spec, which holds every decision and its why, and the initiative's kickoff file
`C:/Users/kael02/IdeaProjects/obsidian_vault/efforts/1e342cdc-1aa2-4bf7-a6c7-58e05b4e82ac-kickoff.md`. The findings, with steps and
screenshots, are in `C:/Users/kael02/IdeaProjects/waveterm/.superpowers/ux-scan/w2/report.md` by id. Stay out of closing, stopping,
continuing and the check-in: the next run builds those on the same files.

Rules for every task:
- A new field is optional, and a record without it behaves as before; a test reads one.
- No test touches the real `~/.claude`, `~/.arc`, the user's vault or a running Arc: use the package's existing seams and stores.
- Go behavior is tested in the function's existing table where there is one. UI wording comes from a pure model with its own test.
  A named scenario step must fail on the code before the task and pass after it.
- Use existing `@theme` tokens and existing button and band styles.

**Effort:** effort:1e342cdc-1aa2-4bf7-a6c7-58e05b4e82ac
**Spec:** `docs/superpowers/specs/2026-12-15-autonomous-initiative-truth-design.md`
**Verify:** `node scripts/verify.mjs ./pkg/orchestrate ./pkg/jarvis ./pkg/jarvisstate ./pkg/conductor ./pkg/effortauto ./pkg/effortstore ./pkg/wavevault ./pkg/agentworker ./pkg/agentmsg ./pkg/agentsessions ./pkg/memgate ./pkg/storagereport ./pkg/waveobj ./pkg/remotemode/... ./pkg/wshrpc/... ./cmd/wsh/...`
**Check:** `task check:ts && go vet ./pkg/... ./cmd/wsh/...`
**Final:** `node scripts/cdp/final-verify.mjs auto-hub auto-plan auto-tile conductor-tree conductor-tab conductor-report kickoff-tab final-stage hub-timeline brief-act`

### Task 1: Add the stored fields the other tasks share
**Depends on:** none
**Files:** `pkg/waveobj/wtype.go`, `frontend/types/gotypes.d.ts`, `pkg/effortstore/effortstore.go`, `pkg/effortstore/effortstore_test.go`, `pkg/wavevault/effortmerge.go`, `pkg/wavevault/effortmerge_test.go`

**What to build:** the fields below, generated, copied and merged, with no behavior yet. They land first because four tasks need the
same two files. Also correct the two comments in `wtype.go` that say a task's merge, or the final Verify, closes its chunks
(`TaskGroup.EffortOID`, `TaskNode.VerifyDeferred`): the run's land does.

**Interfaces** (all `omitempty`):

```go
// on Effort
KeptBranch *EffortKeptBranch `json:"keptbranch,omitempty"`
type EffortKeptBranch struct {
	Branch   string   `json:"branch"`
	Worktree string   `json:"worktree,omitempty"`
	KeptTs   int64    `json:"keptts"`
	Merge    *RunLand `json:"merge,omitempty"` // the last merge that did not land
}
// on EffortAutonomy
StoppedTs int64           `json:"stoppedts,omitempty"`
NoCommits bool            `json:"nocommits,omitempty"`
GateWait  *EffortGateWait `json:"gatewait,omitempty"`
type EffortGateWait struct {
	Resource string `json:"resource"` // memgate.ResourceCPU | memgate.ResourceMemory
	Project  string `json:"project"`  // memgate.Key
	Role     string `json:"role"`
	Own      bool   `json:"own,omitempty"` // the conductor's own session, which the tick retries
	Ts       int64  `json:"ts"`
}
// on FinalStage and on FinalEndReview: the resource the gate holds its session for, "" when it is not held
Held string `json:"held,omitempty"`
```

**Acceptance:**
- `EffortAutonomy.Clone` and the effort store's copy share no pointer with the original for `GateWait`, `KeptBranch` or
  `KeptBranch.Merge`
- the vault merge carries `KeptBranch` by the same side rule as `Autonomy`, when only one side or both changed it; without this a
  sync drops it
- an effort file without the fields loads and saves back with none of them
- `task generate` leaves no further diff

### Task 2: Tick a chunk when its run lands
**Depends on:** none
**Chunk:** A chunk is ticked Done before its run lands
**Files:** `pkg/orchestrate/verify.go`, `pkg/orchestrate/final.go`, `pkg/orchestrate/land.go`, `pkg/orchestrate/verify_test.go`, `pkg/orchestrate/verifybatch_test.go`, `pkg/orchestrate/verifylast_test.go`, `pkg/orchestrate/land_test.go`, `pkg/orchestrate/final_test.go`, `pkg/jarvis/effortops.go`, `pkg/jarvis/effortops_test.go`, `pkg/jarvis/plan.go`, `docs/orchestrator-guide.md`, `claude/arc-view-mod/testdata/lead-goal.txt`, `claude/arc-view-mod/testdata/lead-goal-autonomous.txt`, `claude/arc-view-mod/testdata/lead-design.txt`, `claude/arc-view-mod/testdata/lead-design-prototype.txt`

**What to build:** spec section 1. The tests of the early tick go with it. The plan format text (`planFormatRules`) and the five
places in the guide that promise the early tick (the Chunk rule, a failed final Verify, the fix round, "Who wraps up", the tracker
section) say when a chunk is ticked now. An error while ticking is logged and never fails the land, as today.
The four fixtures hold that text whole (`TestViewModFixtures`): regenerate them with `ARC_UPDATE_VIEWMOD_FIXTURES=1`.

**Acceptance:**
- after every lane merged and passed Verify, with the final stage running, failed, or passed but not landed, the chunks are unchanged
- a landed run ticks each of its chunks once, with the land commit, run and task ids in the note and one `chunk-done` event, also when
  two tasks name the chunk
- a held land ticks nothing, and ticks when a retry lands; a cancelled run ticks nothing; a forced land ticks
- a chunk named by a skipped task stays open
- a run whose merge is in the base while its land was never saved as landed ticks when it lands again, and once only
- a run with no landing tree ticks when its final stage ends passed or unverified, not when it fails
- a chunk already done gets no second `chunk-done` event, from the land or from `wsh effort chunk status ... done`

### Task 3: Make the menu's Pause pause the conductor
**Depends on:** none
**Chunk:** The initiative menu's Pause does not pause the conductor
**Files:** `frontend/app/view/jarvis/briefmutations.ts`, `frontend/app/view/jarvis/briefmutations.test.ts`, `frontend/app/view/jarvis/effortstore.ts`, `frontend/app/view/jarvis/briefprimitives.tsx`, `frontend/app/view/jarvis/briefsurface.tsx`, `frontend/app/view/jarvis/hubinitiativetab.tsx`, `frontend/app/view/jarvis/hubplanview.tsx`, `frontend/app/view/jarvis/inlinetrackerview.tsx`, `scripts/cdp/scenarios-auto-plan.mjs`

**What to build:** spec section 8, for every place that opens the menu or offers the plan's pause. The decision is one pure function of
the initiative's status and autonomy. The call carries the workspace id, as the band's does: Resume may need to start a new conductor.
The toast and its Undo stay, with the opposite action as the undo.

**Acceptance:**
- table over every autonomy state, manual and done: which entry shows and what it sends; an auto initiative never has its own status set
  to paused; one already left paused shows Resume, which sets the status to active
- a refused action shows its reason and no "Paused" toast
- scenario `auto-plan`, new steps: the auto initiative's menu Pause sends one `effortauto` pause with the initiative and workspace and no
  status write; the paused one's menu offers Resume; the check-in one's menu offers neither

### Task 4: Give a conductor in its kickoff its form
**Depends on:** none
**Chunk:** A kickoff written by a script shows no form to answer
**Files:** `pkg/conductor/kickoffform.go`, `pkg/conductor/kickoffform_test.go`, `pkg/conductor/conductor.go`, `docs/agents/brainstorm.md`, `scripts/cdp/scenarios-kickoff-tab.mjs`

**What to build:** spec section 3, called from `NoteStatus`. The write publishes the tab's update, or the window never hears of it.

**Acceptance:**
- table: attached at a turn's end in `kickoff` when the file names this initiative, for a file older than the session too; the newest of
  several; a file that already is the attached one writes nothing; not attached when the state is not `kickoff`, at a session start, while
  working, for a worker's tab, when the file names another initiative, or when it does not parse (a later turn's end retries)
- a missing brainstorm folder is not an error and logs nothing
- scenario `kickoff-tab`, new step: a conductor with no brainstorm attached, whose tab meta alone then names the file, shows the kickoff
  with its question and Hand off, with no reveal. If that already passes before the task, say so in the step's comment: it guards the
  window's half of the path, which the Go change depends on

### Task 5: Wake a conductor when there is room for the start it was refused
**Depends on:** Task 1 (the GateWait field)
**Chunk:** A conductor whose start is refused for CPU stalls, and Hub says Working
**Files:** `pkg/memgate/gate.go`, `pkg/memgate/gate_test.go`, `pkg/agentworker/worker.go`, `pkg/agentworker/worker_test.go`, `pkg/conductor/gatewait.go`, `pkg/conductor/gatewait_test.go`, `pkg/conductor/session.go`, `pkg/conductor/session_test.go`, `pkg/conductor/deliver.go`, `pkg/conductor/deliver_test.go`, `pkg/effortauto/effortauto.go`, `pkg/effortauto/effortauto_test.go`, `pkg/wshrpc/wshserver/wshserver_agentstart.go`, `pkg/wshrpc/wshserver/wshserver_agentstart_test.go`, `pkg/wshrpc/wshserver/wshserver_runs.go`, `pkg/wshrpc/wshserver/wshserver_memgate_test.go`, `frontend/app/view/jarvis/autonomymodel.ts`, `frontend/app/view/jarvis/autonomymodel.test.ts`, `frontend/app/view/jarvis/briefingfixtures.ts`, `frontend/app/view/agents/conductorrowmodel.ts`, `frontend/app/view/agents/conductorrowmodel.test.ts`, `frontend/app/view/agents/conductortile.ts`, `frontend/app/view/agents/conductortile.test.ts`, `frontend/app/view/agents/cockpitthumbnail.tsx`, `frontend/app/view/agents/conductortabmodel.ts`, `frontend/app/view/agents/conductortabmodel.test.ts`, `scripts/cdp/scenarios-auto-hub.mjs`, `scripts/cdp/scenarios-conductor-tree.mjs`, `scripts/cdp/scenarios-auto-tile.mjs`, `scripts/cdp/scenarios-conductor-tab.mjs`, `skills/conductor/SKILL.md`, `cmd/wsh/cmd/claude-mod/skills/conductor/SKILL.md`

**What to build:** spec section 4 but for its last point (Task 6). The refusal's wording and `autonomyWord`'s signature stay as they are. The line is exactly
`initiative: room to start: CPU is free` or `initiative: room to start: memory is free`.

The skill, then `task sync:claudemod` and the copy: "Arc holds the brakes" tells a refusal for the initiative's state from one for CPU or
memory, and says of the second to end the turn, set no wake and not retry until the new line comes; the line gets its row in the table
(start what was refused, if it is still what should start). This task also adds what Task 7 makes true, to "Your workers": a worker's
notice can quote what the user said to that worker; that is the user steering the work, so take it as given, note it on the chunk, and
start nothing that undoes it.

**Acceptance:**
- a worker start and a run start by the conductor, refused on CPU or on memory, record the wait with the right resource, project and role,
  and still return the refusal; the same refusal for a conductor's worker, an ordinary agent or the user records nothing
- the tick owes the line once, only when the gate would admit that start, only in `auto`, also after a restart of Arc; asking the gate
  takes no claim and marks nothing held
- an admitted start of the same project and role clears the wait with no line, another one leaves it; Stop and finish clear it; a pause
  keeps it and it fires after Resume
- no idle line is owed while a wait is set, and one can be after it clears
- a resume or replacement of the conductor refused by the gate sets an own wait, owes no room line, and is cleared by the start that
  works; a failure of another kind sets none
- the user's message to a stopped conductor, refused by the gate, sets no wait; after a refused replacement, a conductor the user
  reopened has the own wait dropped at the next tick and can be owed the idle line again, and so does one nothing is owed to
- scenario steps: `auto-hub`, the row and the band read waiting for CPU with Pause still there; `conductor-tree`, the conductor's row;
  `auto-tile`, the tile's word; `conductor-tab`, the tab's line; each while the session is idle, and the tree, tile and tab as today while
  it works. One of them shows waiting for memory

### Task 6: Say a held final stage is waiting for CPU
**Depends on:** Task 1 (the Held fields)
**Chunk:** A conductor whose start is refused for CPU stalls, and Hub says Working
**Files:** `pkg/orchestrate/stagesession.go`, `pkg/orchestrate/stagesession_test.go`, `pkg/orchestrate/verifier.go`, `pkg/orchestrate/verifier_test.go`, `pkg/orchestrate/endreview.go`, `pkg/orchestrate/endreview_test.go`, `pkg/orchestrate/planreview.go`, `frontend/app/view/agents/finalstage.ts`, `frontend/app/view/agents/finalstage.test.ts`, `frontend/app/view/agents/runstrip.ts`, `frontend/app/view/agents/runstrip.test.ts`, `frontend/app/view/agents/runmodel.ts`, `frontend/app/view/agents/runmodel.test.ts`, `frontend/app/view/agents/workspaceruntabmodel.ts`, `frontend/app/view/agents/workspaceruntabmodel.test.ts`, `frontend/app/view/agents/cockpitsessionmodel.ts`, `frontend/app/view/agents/cockpitsessionmodel.test.ts`, `frontend/app/view/jarvis/hubtimelinemodel.ts`, `frontend/app/view/jarvis/hubtimelinemodel.test.ts`, `frontend/app/view/jarvis/hubtimeline.tsx`, `scripts/cdp/scenarios-final.mjs`, `scripts/cdp/scenarios-hub-timeline.mjs`

**What to build:** the last point of spec section 4 (W2-62). `tendStageSession` reports the hold to its caller; a plan reviewer's is not
stored. `finalStageView` and `finalStageActivity` read `Held` for a session not started yet, so a caller with no events is right too.
Where events are read, their text with figures stays.
Hub's pinned run line passes `runStage` no digest today, so it can only say Running: give it the digest the open tab already
loads for its live runs (`useRunDigests`), with no new request.

**Acceptance:**
- a refused verifier and a refused end review each store the resource on their own record, spend no respawn, and clear it when admitted
- with no events, a held verifier's stage reads "waiting for CPU" (or memory) in the tree's final row, the tree's run line in place of
  "verifying", the strip's label, the run tab's Tasks list and Hub's run line; nothing calls a held session "reviewing" or "alongside"
- a stage that failed, or that a human ended, with `Held` still set reads exactly as it does without it
- a command running beside a held session still reads as that command, with the session waiting
- scenario `final-stage`, new step: a stage with its verifier held and no memory event loaded reads waiting for CPU in the tree's final
  row, run line and strip label and in the Tasks list, and verifier reviewing again once the session runs
- scenario `hub-timeline`, new step: the pinned line of a run whose digest has that held stage reads waiting for CPU

### Task 7: Tell the conductor what the user told its worker
**Depends on:** none
**Chunk:** What you tell a conductor's worker never reaches the conductor
**Files:** `pkg/agentmsg/agentmsg.go`, `pkg/agentmsg/agentmsg_test.go`, `pkg/agentworker/lifecycle.go`, `pkg/agentworker/lifecycle_test.go`, `pkg/agentworker/usersaid.go`, `pkg/agentworker/usersaid_test.go`, `pkg/agentsessions/humanprompts.go`, `pkg/agentsessions/humanprompts_test.go`, `frontend/app/view/agents/arcmessage.test.ts`

**What to build:** spec section 5. All three notices (finished, exited, standing by) carry the words, and a notice held for its parent
carries them when it goes out. `HumanPrompts` keeps its results for its other callers. The skill's half is Task 5's.

**Acceptance:**
- table over claude and pi transcripts: a typed message, two messages, one typed mid-turn, and an answer to the worker's ask are quoted;
  the brief (inline and as a file pointer), an agent's message, a builder check's and a judge's line, a job's end line and the restart
  nudge are not; line breaks collapse; a long message is cut visibly at 1000 characters
- a conductor's worker that owes no notice, whose turn the user opened, notifies its conductor with the user's words; another agent's
  worker in the same case does not; a turn neither opened nor typed in by the user sends nothing extra
- the same words are never sent in two notices, also across a held notice and a restart of Arc
- a notice with no user words reads exactly as today, and one with them is still one line that `arcMessageOf` reads as the worker's

### Task 8: Keep the last known permission mode
**Depends on:** none
**Chunk:** A worker started while its parent sits idle drops to default permission mode
**Files:** `pkg/wshrpc/wshserver/wshserver.go`, `pkg/wshrpc/wshserver/wshserver_statusmode_test.go`, `pkg/baseds/baseds.go`, `cmd/wsh/cmd/wshcmd-agenthook.go`

**What to build:** spec section 6, in `publishEvent`. The comments in the hook command (the field's and `hookStatusIdentity`'s) and in
`baseds.go` say that a Notification carries no mode.

**Acceptance:**
- table: a Notification idle with no mode after a bypassPermissions Stop is published with bypassPermissions, and `LatestAgentStatus`
  returns it, so `agentworker.Start` launches the worker in that mode; a report with its own mode keeps it; nothing is carried from an
  ended session, from another harness, or when none was known; a usage-only event and every other field are unchanged

### Task 9: Take the kept branch up again, and merge it from a manual initiative
**Depends on:** Task 1 (the KeptBranch field), Task 3
**Chunk:** An initiative cannot be handed off again after Make manual
**Files:** `pkg/effortauto/branch.go`, `pkg/effortauto/branch_test.go`, `pkg/orchestrate/worktree.go`, `pkg/orchestrate/worktree_test.go`, `pkg/wshrpc/wshserver/wshserver_effortauto.go`, `pkg/wshrpc/wshserver/wshserver_effortauto_test.go`, `pkg/wshrpc/wshserver/wshserver_effortmerge.go`, `pkg/wshrpc/wshserver/wshserver_effortmerge_test.go`, `pkg/wshrpc/wshserver/wshserver_runs_autonomy_test.go`, `pkg/storagereport/scan.go`, `pkg/storagereport/scan_test.go`, `frontend/app/view/jarvis/keptbranchmodel.ts`, `frontend/app/view/jarvis/keptbranchmodel.test.ts`, `frontend/app/view/jarvis/keptbranch.tsx`, `frontend/app/view/jarvis/hubinitiativetab.tsx`, `frontend/app/view/agents/initiativeoverviewmodel.ts`, `frontend/app/view/agents/initiativeoverviewmodel.test.ts`, `scripts/cdp/scenarios-auto-plan.mjs`

**What to build:** spec section 2. `CreateBranch` says whether it created the branch or took it up, and the hand off's undo removes
only what it created. The tab's header names the kept branch where it now falls back to the project.

**Acceptance** (git tests on temp repositories):
- Hand off, commits on the branch, Make manual, Hand off: the second one succeeds with the same branch, its commits and the same tree;
  with the tree deleted from disk, and with it deleted but still registered in git, it succeeds with a new tree on the same branch
- a hand off that took the branch up and then fails to save leaves the branch, its commits and its tree; one that created it removes both
- Make manual records the kept branch when it has commits main lacks or git cannot be read, and records none for an empty or merged one
- the field is cleared by a hand off on the branch landing and by a merge that landed, and kept by a hand off on main and by a held merge,
  which stores its reason
- while a merge of the initiative's branch runs, a hand off is refused and says so, and nothing is created or removed; while a hand off
  runs, a merge is refused; each goes through once the other ended, and a merge then finds no kept branch and is refused
- merging a manual initiative's kept branch lands it on main through the same land and leaves the initiative's status as it was; an
  initiative with neither a branch in review nor a kept branch is refused as today
- a kept branch's tree and branch are in storage's kept group and not clearable
- scenario `auto-plan`, new steps: a manual initiative's tab shows its kept branch with Merge, and pressing it sends the merge for that
  initiative (the call caught); a held merge shows its reason with Merge still there

### Task 10: Report a stopped initiative as stopped
**Depends on:** Task 5, Task 9
**Chunk:** A stopped initiative reports that it did what was asked
**Files:** `pkg/jarvis/attentioninitiative.go`, `pkg/jarvis/attentioninitiative_test.go`, `pkg/effortauto/effortauto.go`, `pkg/effortauto/effortauto_test.go`, `pkg/wshrpc/wshserver/wshserver_effortauto.go`, `pkg/wshrpc/wshserver/wshserver_effortauto_test.go`, `frontend/app/view/agents/conductorreportmodel.ts`, `frontend/app/view/agents/conductorreportmodel.test.ts`, `frontend/app/view/agents/conductorreport.tsx`, `frontend/app/view/jarvis/autonomymodel.ts`, `frontend/app/view/jarvis/autonomymodel.test.ts`, `frontend/app/view/jarvis/briefingmodel.ts`, `frontend/app/view/jarvis/briefingmodel.test.ts`, `frontend/app/view/jarvis/briefingfixtures.ts`, `scripts/cdp/scenarios-conductor-report.mjs`, `scripts/cdp/scenarios-auto-hub.mjs`, `docs/reference/architecture.md`

**What to build:** spec section 7. It is last because it edits Task 5's and Task 9's files. Its docs part is the Conductor paragraph of
`architecture.md` for the whole run: the room line, the kickoff's form, the kept branch, the user's words in a notice, and what a stop records.

**Acceptance:**
- a Stop, then finish, in review and on main: `StoppedTs` is set and survives; a finish without a stop has none
- finish sets `NoCommits` for a branch with no commit main lacks, and not for one with commits or when git fails
- table for the waiting item and the report's first answer, each over: all met, some met, none met, stopped with some and with none met,
  a reading that is not "not met", "Not met" in another case, and no report data; the two agree on the counts, and a clause read as not
  met is never counted as met or worded "read as not met"
- with `NoCommits`, no surface has Merge as its primary button; with commits, all three keep it
- scenario steps: `conductor-report`, a stopped report with no clause met reads Stopped, 0 of 3 met, with no primary Merge; `auto-hub`, the
  stopped initiative's waiting card and its band say the same with Report first
