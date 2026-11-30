# Arc boot lag: stop loading every tab ever kept

**Spec:** `docs/superpowers/specs/2026-11-30-arc-boot-lag-design.md`
**Verify:** `node scripts/verify.mjs ./pkg/wshrpc/... ./pkg/orchestrate ./cmd/server`
**Check:** `node --stack-size=4000 node_modules/typescript/lib/tsc.js --noEmit && go vet ./pkg/wshrpc/... ./pkg/orchestrate ./cmd/server`
**Final:** `node scripts/cdp/final-verify.mjs agent-tree surface-smoke`

Decisions beyond the spec (lead, autonomous run):

- An agent tab is a tab whose `session:agent` meta is non-empty (the rule `idleOnExitEvent` already uses).
- A tab's run is its `jarvis:runoref` meta. A dag child's tab (worker, reviewer, verifier) belongs to the
  orchestrator run its `DagORef` names, so the owner's status decides it. A run of any mode but orchestrator
  (quick, legacy pipeline, empty) follows the quick rule. A tab whose run no longer loads is swept.
- The sweep also keeps a tab whose brainstorm builder-check or judge state is `reading`: that is an unfinished
  run's tab that `ResumeBrainstormSessions` re-arms (the spec's anti-goal). It lives in `wshserver` beside that
  code, runs every workspace, and is off in a snapshot store like the other boot sweeps, since its close hooks
  write initiative records to the vault the snapshot shares with the user's Arc.
- Worker tabs close inside both lead-close entry points of `pkg/orchestrate`, the only places a run's end is
  acted on, but before the lead's liveness guard, so they close at once. A worker tab whose process is still
  running is left for the next startup sweep (anti-goal: never delete a tab with a running process).
- The seed is one command, `getcockpitseed`, which also returns every block oref of the tabs it names, so the
  frontend marks them all settled and makes no per-block retained read for them; tabs that join later keep
  today's per-block read.
- A status event for a block no loaded tab holds loads that one block and joins its `parentoref` tab. "The app
  opens it" is the model's `focusIdAtom`: many views set it directly, so the loaded-tabs store watches it (wired
  once in `cockpitshell.tsx`) and joins whatever tab it names.
- The sweep deletes with `recursive=false`, so it can never close the window. Each delete runs agentworker's
  `onTabClose`, which loads every tab, so the sweep is timed on a copy of the real store before it ships.
- Reordering a group (`sessionsidebarmodel.ts` drag) still walks the full `ws.tabids`, since it writes the
  whole list back.
- `numberedName` takes a `ReadonlySet<string>`; the plan has no task-level perf test, the rebuild is pure.

### Task 1: Startup sweep of dead agent tabs
**Depends on:** none
**Files:** `pkg/wshrpc/wshserver/wshserver_tabsweep.go`, `pkg/wshrpc/wshserver/wshserver_tabsweep_test.go`, `cmd/server/main-server.go`, `pkg/agentworker/lifecycle.go`

`wshserver.SweepDeadTabsAtBoot(ctx)`, called in `main-server.go` before `agentworker.ResumeWorkersAtBoot` and
skipped in a snapshot store, deletes every agent tab in every workspace through `wcore.DeleteTab` with
`recursive=false` (close hooks included) except the spec's keep set and the brainstorm rule above, drops tab ids with no tab behind them, and
logs one line with the number removed.

Acceptance:
- a table-driven test of the keep rule covers: active tab kept; plain terminal kept; agent tab with no run
  swept; worker kept while its parent survives, swept with it, kept again when a nested worker's parent is
  kept; parent of a worker whose block has `agent:noticeowed` or `agent:noticeheld` kept (and that worker
  with it); orchestrator run tabs (lead and dag child) kept for executing/planning/blocked, swept for
  done/cancelled; quick run tabs kept for executing, swept for done/cancelled/blocked; brainstorm `reading`
  kept; a tab id with no tab dropped from the workspace.
- a swept tab's initiative record is written (it goes through `DeleteTab`); sweeping every tab of a workspace
  leaves the window open.
- timed on a copy of the packaged app's store (`%LOCALAPPDATA%\dev.arc.app\data`, copied, never opened in
  place), the sweep finishes in under 2 s; if `onTabClose`'s per-delete load of every tab (`childTabs` in
  `pkg/agentworker/lifecycle.go`) puts it over, make that lookup cheaper there. Report the measured time.

### Task 2: An orchestrator run's worker tabs close when it ends
**Depends on:** none
**Files:** `pkg/orchestrate/leadclose.go`, `pkg/orchestrate/leadclose_test.go`

When `ShouldCloseOrchestratorLead` holds, `MaybeCloseOrchestratorLead` and `CloseOrchestratorLeadOnExit` first
close the tab of every child run of the run's dag (tasks, reviewers, stage roles), through the same deletion
seam the lead uses, whatever the lead's liveness. A child tab already gone from the workspace is skipped (agent
blocks close on exit, and the exit entry point re-runs after the tick's), and a child delete error is logged,
never returned, so the lead close always proceeds. A quick run's tab is never closed here.

Acceptance:
- a done or cancelled orchestrator run with a terminal dag deletes its child runs' tabs even while the lead's
  process is alive (the lead tab then stays, as today).
- a child tab whose process is running is not deleted; a run still executing or blocked deletes nothing; a
  quick run deletes nothing.
- a child whose tab is already gone, or whose delete fails, does not stop the lead tab from closing.

### Task 3: Lazy tab loading from a backend seed
**Depends on:** none
**Files:** `pkg/wshrpc/wshrpctypes_agents.go`, `pkg/wshrpc/wshserver/wshserver_cockpitseed.go`, `pkg/wshrpc/wshserver/wshserver_cockpitseed_test.go`, `pkg/wshrpc/wshclient/wshclient.go`, `frontend/app/store/wshclientapi.ts`, `frontend/types/gotypes.d.ts`
**Files:** `frontend/app/view/agents/session-models/loadedtabsmodel.ts`, `frontend/app/view/agents/session-models/loadedtabsmodel.test.ts`, `frontend/app/view/agents/session-models/loadedtabsstore.ts`, `frontend/app/view/agents/session-models/agentstatusstore.ts`, `frontend/app/view/agents/session-models/agentstatusseed.test.ts`, `frontend/app/view/agents/session-models/sessionsidebarmodel.ts`, `frontend/app/view/agents/liveagents.ts`, `frontend/app/view/agents/cockpitshell.tsx`, `frontend/app/boot/boot-core.ts`, `scripts/cdp/scenarios-agent-tree.mjs`

Backend: `GetCockpitSeedCommand` returns, in workspace order, the non-agent tabs, the active tab and the agent
tabs with a retained block-scope `agent:status`, with those statuses. Frontend: boot loads only the seed's
tabs; a loaded-set atom (`ws.tabids` filtered to seed ∪ joined ∪ tabs absent from the boot-time list) replaces
`ws.tabids` in the roster, `sessionCwdsAtom`, the first-load gate (which also waits for the seed) and the
shell's pending-launch prune. The seed fills status atoms and settles its block orefs; a status for an
unloaded block joins its tab; the store watches the model's `focusIdAtom` (subscribed once from
`cockpitshell.tsx`) and joins the tab it names.

Interfaces:
```go
type CommandGetCockpitSeedData struct { WorkspaceId string `json:"workspaceid"` }
type CommandGetCockpitSeedRtnData struct {
    TabIds     []string                 `json:"tabids"`     // workspace order
    BlockORefs []string                 `json:"blockorefs"` // every block of those tabs, settled by the seed
    Statuses   []baseds.AgentStatusData `json:"statuses"`   // retained agent:status, each naming its block in oref
}
```

Acceptance:
- Go test: the seed names plain terminals, the active tab and agent tabs with a retained status, never an
  agent tab without one, and returns those statuses.
- vitest on the pure model: loaded set keeps workspace order, drops ids that left the workspace, includes a
  tab absent from the boot list, a joined tab and seeded tabs, and nothing else.
- focusing a tab outside the loaded set (any view setting `focusIdAtom`) joins it.
- boot makes no per-tab load or per-block retained read for a tab outside the seed.
- scenario step in `agent-tree`: a tab created after boot (the scenario's `makeTab` terminal) appears as a
  row in the Agent tree.

### Task 4: Roster numbering looks names up in a set
**Depends on:** none
**Files:** `frontend/app/view/agents/session-models/sessionviewmodel.ts`, `frontend/app/cockpit/cockpit-actions.ts`, `frontend/app/view/agents/launch.test.ts`

`numberedName(base, taken: ReadonlySet<string>)`; `buildSessionViewModel` keeps one set of names taken while
numbering; `cockpit-actions.ts` passes a set.

Acceptance:
- the existing `numberedName` table in `launch.test.ts` is converted to sets and passes; tab-order numbering
  stays pinned by the existing `sessionviewmodel.test.ts` case, with no new roster test.
