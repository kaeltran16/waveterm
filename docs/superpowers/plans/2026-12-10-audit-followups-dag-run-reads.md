# Audit follow-ups: the engine reads only a dag's runs, and the Session tab's snapshot after a switch

**Effort:** effort:e87a7bf0-09f7-4f73-bd66-b843724633af
**Verify:** `node scripts/verify.mjs ./pkg/... ./cmd/...`

Two problems run 665491b1 found and added as chunks (read its report: `wsh runs show
665491b1-69ba-4a1f-a059-2c2667f53414`, or main's commit 3c558a766 and the commits under it). Read the kickoff
file first and weigh every call against it (done line, non-goals, failure criteria):
`C:\Users\kael02\IdeaProjects\obsidian_vault\efforts\e87a7bf0-09f7-4f73-bd66-b843724633af-kickoff.md`.
Decide the design calls yourself and record them in your report; keep each fix in proportion to what it
proves.

### Task 1: Engine and close-out read a dag's runs, not every run of the channel
**Depends on:** none
**Chunk:** Server-side callers still read every run of a channel (about 88 MB on the busiest channel): jarvis.DagChildRuns (usage.go:77; used by RunUsageCommand, evidence sealing, engine usage roll-up engine.go:1205, leadclose.go), orchestrate.taskStartBase (rewind.go:19, every task attempt start) and orchestrate.reapTreeHolders (cleanup.go:138). Measure the cost first; if it matters, move them onto GetRunCommand / wstore.GetNewestChannelRuns or a by-dag query.
**Files:** `pkg/wstore/wstore_channel.go`, `pkg/wstore/wstore_channelrows_test.go`, `pkg/jarvis/usage.go`, `pkg/jarvis/usage_test.go`, `pkg/orchestrate/rewind.go`, `pkg/orchestrate/cleanup.go`

`jarvis.DagChildRuns` (`pkg/jarvis/usage.go`), `orchestrate.taskStartBase` (`pkg/orchestrate/rewind.go`) and
`orchestrate.reapTreeHolders` (`pkg/orchestrate/cleanup.go`) each call `wstore.GetChannelRuns`, which loads
every run row of the channel (4,000+ rows, about 88 MB on waveterm) to keep the few of one dag.
`DagChildRuns` runs several times as a lead closes its run (evidence sealing in `pkg/jarvis/evidence.go`,
`leadclose.go`), and on run 665491b1 the lead's `wsh jarvis complete` did not return for over 10 minutes
after its final stage passed, which this likely explains.

Measure first: time `GetChannelRuns` for the waveterm channel against a copy of the real store (copy the
sqlite files from `%LOCALAPPDATA%\dev.arc.app\data` to a temp dir; never open the live one for writing), and
put the number in the report. If a call costs more than a few hundred milliseconds there, add a by-dag read
in `pkg/wstore` (filtering in SQL as `GetNewestChannelRuns` does, keeping the oldest-first order
`taskStartBase` relies on) and move the three callers onto it, with a wstore test that seeds runs of two dags
and other channels' runs. If it costs less, say so and change nothing.

### Task 2: Session tab: prove or rule out settling against the previous agent's snapshot
**Depends on:** none
**Chunk:** Session tab: settleChanges may settle held rows against the previous agent's useSessionSnapshot on the render right after an agent switch (workspacesessiontab.tsx). Fresh changes are empty then, so nothing visible was seen; prove or rule out, and key the snapshot by blockId if real.
**Files:** `frontend/app/view/agents/workspacesessiontab.tsx`, `frontend/app/view/agents/sessiontabmodel.ts`, `frontend/app/view/agents/sessiontabmodel.test.ts`

In `workspacesessiontab.tsx`, `useSessionSnapshot(agent.blockId, ...)` returns `held`, and `settleChanges(prev.rows,
held.ts, held.snapshot, now)` may run on the render right after an agent switch with the previous agent's
snapshot still held. Read the code to decide whether that render can settle any row the new agent holds. If it
can, key the held snapshot by blockId so a snapshot is used only for the agent it was read for, with the rule in
`sessiontabmodel.ts` and a test that fails without it. If it cannot, say why in the report and change nothing:
a ruled-out race needs no code.
