# Idle conductors and leads on the Cockpit

**Spec:** `docs/superpowers/specs/2026-12-03-idle-conductor-tiles-design.md`
**Verify:** `node scripts/verify.mjs ./pkg/conductor ./pkg/agentworker ./pkg/wshrpc/wshserver`
**Check:** `node --stack-size=4000 node_modules/typescript/lib/tsc.js --noEmit && go vet ./pkg/conductor ./pkg/agentworker ./pkg/wshrpc/wshserver ./cmd/server`
**Final:** `node scripts/cdp/final-verify.mjs agent-streams auto-tile lead-tile cockpit-thumbs cockpit-polish`
**Prototype:** C:\Users\kael02\IdeaProjects\waveterm\.superpowers\design\idle-conductor-tiles\project\Main.dc.html

Decisions beyond the design:

1. **"Needs you" is the existing run wait.** A run needs you when `runWaitAtom`'s wait is owned by `you`. One rule then drives the tile, the header count, Hub and the popup.
2. **An idle conductor past its kickoff and before `done` reads as `watching` to the wait rules, not `turn`.** Arc wakes it for a held run, so the wait is its own for the existing 5 minutes; read as `turn`, every held run would be yours the moment it held.
3. **A conductor's runs are those whose `conductoreffort` is its initiative, plus those its transcript started.** Arc can give a conductor a fresh session, which changes its transcript path; a wait finds its conductor the same way.
4. **An idle lead is `watching` once its run has a dag, and `turn` before that.** Without a dag nothing of the engine's runs, so a lead that ended its turn waits for you.
5. **Approvals are the dag's `autonomous` once it exists, else the run's**, as `jarvis.EffectiveAutonomous` reads them.
6. **The first-sight dismissal is marked apart from a pressed `d`.** Initiatives and runs load after the roster, so the view ignores the first kind for conductors and leads instead of deciding at first sight.
7. **Streams follow the board:** a session with a tile keeps its transcript stream.
8. **A message to a stopped conductor is sent under `pkg/conductor`'s delivery lock.** If a line resumed the conductor first, the message is owed like a line and goes in at its next prompt, so neither is lost or typed into a booting session.
9. **Now shows the active chunk whose run waits on you, else the first with a live run, else the first active.** Next is the first pending chunk with no future wake, else the unfinished chunk with the earliest wake. Hidden behind a count, a wait on you would be missed.
10. **Workers are dag tasks in state `running`**; a conductor adds the agents it started that are not idle or stopped.
11. **Segments up to the existing `STRIP_MAX` (24), one plain bar past it. A tile under 400px wide is narrow** and takes the Narrow board's shorter texts.

### Task 1: Idle sessions keep their output, and a stopped conductor can be answered
**Depends on:** none
**Files:** `frontend/app/view/agents/agentsviewmodel.ts`, `frontend/app/view/agents/agentsviewmodel.test.ts`, `frontend/app/view/agents/cockpitshell.tsx`, `scripts/cdp/scenarios-agent-streams.mjs`, `pkg/agentworker/boot.go`, `pkg/agentworker/boot_test.go`, `pkg/agentworker/worker.go`, `pkg/conductor/conductor.go`, `pkg/conductor/session.go`, `pkg/conductor/session_test.go`, `pkg/conductor/deliver.go`, `pkg/conductor/deliver_test.go`, `pkg/wshrpc/wshserver/wshserver_agentmsg.go`, `pkg/wshrpc/wshserver/wshserver_agentmsg_test.go`

**Acceptance:**
- A session with a Cockpit tile keeps its transcript stream however long it has been idle, on every surface; one in the Idle line or closed does not.
- `agent-streams` step `idle-tile`: a session idle for an hour, its transcript a real file, shows its last turn on its tile and in its zoomed view.
- After a wavesrv start, each conductor whose initiative is not `done` has a retained idle status with its harness, cwd and transcript path, as of its transcript's last write. Its process is not started, and one cut off mid-turn is still owed `initiative: restarted`.
- `AgentPromptCommand` to a conductor whose process is stopped resumes its own session with the text as the message. A refused start returns the error and sends nothing.
- When a line owed to the same conductor has already resumed it, the session starts once and the message is delivered at its next prompt, with no text lost or sent twice.

### Task 2: Conductors and leads hold their tiles and say whose turn it is
**Depends on:** none
**Files:** `frontend/app/view/agents/cockpitsessionmodel.ts`, `frontend/app/view/agents/cockpitsessionmodel.test.ts`, `frontend/app/view/agents/cockpitsessionstore.ts`, `frontend/app/view/agents/cockpitsessionstore.test.ts`, `frontend/app/view/agents/conductortile.ts`, `frontend/app/view/agents/conductortile.test.ts`, `frontend/app/view/agents/cockpitthumbnail.tsx`, `frontend/app/view/agents/cockpittilefooter.tsx`, `frontend/app/view/agents/cockpitleadfooter.tsx`, `frontend/app/view/agents/cockpitconductorfooter.tsx`, `frontend/app/view/agents/cockpitboard.tsx`, `frontend/app/view/agents/cockpitsurface.tsx`, `frontend/app/view/agents/cockpitzoom.tsx`, `scripts/cdp/scenarios-auto-tile.mjs`

**Interfaces:**
- `CockpitSession` gains `lead?: Run` (the run it leads, also in `runs`) and `helpers?: number` (set on a conductor: the agents it started that are at work); `state` is the state the tile shows.
- `runWorkers(dag: TaskGroup | undefined): number` in `cockpitsessionmodel.ts`.
- `cockpittilefooter.tsx` exports today's `ThumbFooter`, moved, and `TileBar({ parts: RowDot[], hot?: number, onPoint?: (i: number | null) => void, onPick?: (i: number) => void })`, filled with `STRIP_FILL`. It owns the bar's look for both footers: one segment per part up to `STRIP_MAX`, past it one plain bar (merged, working, rest); a fill that changes color or width eases over moment 18's 150ms, at once under reduced motion; the `hot` segment is drawn taller.
- `LeadFooter` and `ConductorFooter` in their own files take `{ session: CockpitSession; now: number; openTab: (tab: WorkspaceTab) => void }`. Here each draws its `TileBar` over today's run line; Tasks 3 and 4 write their text.
- `openTab` zooms the tile with that workspace tab showing, not the default run's. Pressing it neither selects nor drags the tile.

**Acceptance:**
- The lead of a live run that is not autonomous has a tile. Changing the run's approvals while it is live removes or adds it; an autonomous run's lead, workers, reviewers and quick-run agents have none.
- A conductor (until its initiative is `done`) or such a lead idle at first sight is on the board. `d` moves either to the Idle line until it next finishes a turn.
- A lead reads Asks you with an open question, Working in its own turn, Your turn when its run needs you, and otherwise Watching while its run goes on.
- An `auto` conductor reads Asks you with an open question, Your turn when one of its runs waits on you, Working while it, a run of its or an agent it started works, else Watching. Paused, check-in and the other initiative states keep their words, cards and controls.
- Only Your turn and Asks you take the waiting color and count in the header's "on your turn".
- An idle conductor shown as Working draws its last turn as finished, not live.
- On a narrow tile the project name shrinks away before the title is cut.
- `auto-tile` steps: `narrow-header` (eight sessions at 1440px: a title that fits is whole while its project is cut), `plain-bar` (an initiative of over 24 chunks draws one bar), `words` (an idle conductor as Working, Watching and Your turn), `lead` (a lead's tile, gone when its approvals turn autonomous), `dismiss` (`d` on an idle conductor), `open-tab` (a click on the bar of a lead's tile zooms with its Run tab showing).

### Task 3: A lead's footer says where its run stands
**Depends on:** Task 2
**Files:** `frontend/app/view/agents/cockpitleadfooter.tsx`, `frontend/app/view/agents/cockpitleadfootermodel.ts`, `frontend/app/view/agents/cockpitleadfootermodel.test.ts`, `scripts/cdp/scenarios-lead-tile.mjs`, `scripts/cdp/scenarios.mjs`

**Acceptance:**
- The footer is the bar and one line, as tall as an ordinary tile's footer with one task or sixty: the first two running tasks and "N more", then "Task 4 of 12 · 7 workers". Before a plan it reads "Writing the plan" with no bar; a wait on you reads "Final failed · waits on you" in the waiting color.
- Narrow, it names one task and the count reads "4/12 · 7 workers". Long names truncate; nothing wraps.
- Pointing at a segment shows that task's name, state and time in the line; leaving restores it. Clicking a segment or the count zooms in on the run.
- A merge changes its segment's color (`TileBar`'s) and rolls the count (moment 12). Under reduced motion both change at once.
- `lead-tile` steps: `watching`, `your-turn`, `asks` (board LeadStates), `point`, `open-run`, `merge` (board Interactions), `reduced-motion`, `long-plan` (over 24 tasks, one plain bar), `narrow` (board Narrow: eight sessions at 1440px).

### Task 4: A conductor's footer says what is now and next
**Depends on:** Task 2
**Files:** `frontend/app/view/agents/cockpitconductorfooter.tsx`, `frontend/app/view/agents/cockpitconductorfootermodel.ts`, `frontend/app/view/agents/cockpitconductorfootermodel.test.ts`, `frontend/app/view/agents/cockpittilefooter.tsx`, `frontend/app/view/agents/conductortile.ts`, `frontend/app/view/agents/conductortile.test.ts`, `frontend/app/view/agents/cockpitthumbnail.tsx`, `scripts/cdp/scenarios-auto-tile.mjs`

**Acceptance:**
- The footer is the initiative's bar and two lines, about 55px, whatever the number of chunks, runs or workers, and the same when the tile is selected.
- Now: the chunk in progress; its live run's stage, what that run waits on, or "worker agent" when an agent works it with no run; "N more chunks"; "16/40 chunks". With none in progress it reads "Nothing in progress" and the bar has no working part.
- Next: the next chunk, "wakes at 18:30" when it has a wake, and "2 runs · 3 workers", counting live runs and, together, their task workers and the agents the conductor started.
- Narrow, the counts read "16/40" and "3 workers", and the stage and the wake give way to the names. Long names truncate; nothing wraps.
- Clicking the chunk count zooms in with the initiative's workspace tab showing.
- When a chunk lands, the next one slides up into Now (moment 18's slide) while the count (moment 12) and the bar (`TileBar`'s) move with it. When a run starts waiting on you the footer flashes once (moment 14). Under reduced motion none of it plays.
- `auto-tile` steps: `main` (board Main: three chunks in progress, beside a lead's and an ordinary tile), `wake`, `waits-on-you`, `paused` (board ConductorStates), `open-initiative`, `chunk-lands`, `flash` (board Interactions), `reduced-motion`, `selected`, `narrow` (board Narrow: eight sessions at 1440px, long chunk names).
