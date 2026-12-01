# No-transcript empty state, round 1: the exited board survives a terminal remount

**Verify:** `node scripts/verify.mjs ./pkg/blockcontroller`
**Check:** `node --stack-size=4000 node_modules/typescript/lib/tsc.js --noEmit`
**Final:** `node scripts/cdp/final-verify.mjs agent-rendered rendered-shell`

The run kept an agent tab whose process exited before it reported a session, so the Rendered view can show
B-Exited and its Restart. That board does not survive a remount of the tab's terminal: `TermWrap` calls
`resyncController("initial resize")` on its first layout, and `ResyncController`
(`pkg/blockcontroller/blockcontroller.go`) destroys and restarts any controller whose status is `done`, so an
app reload relaunches the agent by itself. The run's design makes Restart the user's action, so the automatic
relaunch defeats the board.

Decision: a non-forced resync leaves a `done` controller in place when its block is one the pre-session keep
rule kept (an agent-session tab, no `agent:transcripts` entry, not `cmd:closeonexitforce`); a forced resync
(Restart, `forcerestart: true`) restarts it as today. Every other block keeps today's resync behavior,
plain terminals and agent tabs with `cmd:keeponexit` included. The rule that decides "kept before a session"
has one definition, shared by `checkCloseOnExit` and `ResyncController`. Out of scope: a wavesrv restart, where
no controller exists in memory and the resync starts one.

### Task 1: A non-forced resync keeps a pre-session exit exited
**Depends on:** none
**Files:** `pkg/blockcontroller/blockcontroller.go`, `pkg/blockcontroller/shellcontroller.go`, `pkg/blockcontroller/blockcontroller_test.go`, `scripts/cdp/scenarios-agent-rendered.mjs`

Goal: an agent tab that exited before it reported a session stays exited, with its stamps, when its terminal
mounts again; only Restart (a forced resync) runs it again.

Acceptance:
- A non-forced resync of a `done` controller whose block the keep rule kept leaves the controller and its
  status (exit code, start and exit stamps) as they were; a forced resync restarts it; a `done` controller on
  a plain terminal, or on an agent tab with an `agent:transcripts` entry, restarts on a non-forced resync as
  before.
- Scenario `agent-rendered`, step "rendered: exited": after the exited board shows, the step remounts X's
  terminal so that its first-layout resync runs, and the board is still exited with the same
  `shellprocstartts`; the step fails without the fix. The step's settle-then-force workaround for the
  first-layout relaunch is removed if the fix makes it unneeded. Restart still returns the view to starting
  with a new start stamp.
