# Leaner process starts, landed with a check that an agent really starts

Run 2a900f35-4b21-4e68-a062-11e2c09c4e88 (`wsh runs show <id>`) built this and it is not on main: its last Final failed because the test
app did not boot (wavesrv printed nothing for two minutes), while the same commit passed on a rerun. Its work is kept as it
is. What was missing is a check in the app that an agent started without a shell works. The initiative's done line, non-goals and
failure criteria are in `C:/Users/kael02/IdeaProjects/obsidian_vault/efforts/cbaba883-40da-4057-b1bc-27bb7509b3d2-kickoff.md`: read it first.

**Effort:** effort:cbaba883-40da-4057-b1bc-27bb7509b3d2
**Verify:** `node scripts/verify.mjs ./pkg/... ./cmd/...`
**Check:** `go vet ./pkg/... ./cmd/...`
**Final:** `node scripts/cdp/final-verify.mjs agent-direct-start agent-start-failed agent-workers agent-launch-hero agent-release`

### Task 1: Bring the finished branch over and prove an agent starts, stops and restarts in the app
**Depends on:** none
**Chunk:** Check a live Claude agent in the app after run 2a900f35 lands: start, resume, interrupt and stop (no Final scenario does)
**Files:** `scripts/cdp/scenarios-agent-direct-start.mjs`, `scripts/cdp/scenarios.mjs`, `pkg/agentedits/commits.go`, `pkg/blockcontroller/blockcontroller.go`, `pkg/blockcontroller/shellcontroller.go`, `pkg/blockcontroller/shellcontroller_test.go`, `pkg/gitinfo/gitinfo.go`, `pkg/gitinfo/remote.go`, `pkg/jarvis/attentioninitiative.go`, `pkg/jarvis/runexec.go`, `pkg/jira/infer.go`, `pkg/memhygiene/git.go`, `pkg/orchestrate/land.go`, `pkg/orchestrate/liveness.go`, `pkg/orchestrate/liveness_test.go`, `pkg/orchestrate/planreview.go`, `pkg/orchestrate/worktree.go`, `pkg/shellexec/conninterface.go`, `pkg/shellexec/directexec_other.go`, `pkg/shellexec/directexec_windows.go`, `pkg/shellexec/directexec_windows_test.go`, `pkg/shellexec/shellexec.go`, `pkg/shellexec/shellexec_test.go`, `pkg/storagereport/gitfacts.go`, `pkg/util/gitexe/gitexe.go`, `pkg/util/gitexe/gitexe_test.go`, `pkg/util/shellutil/shellutil.go`, `pkg/util/shellutil/shellutil_test.go`, `pkg/wavevault/git.go`, `pkg/wshrpc/wshserver/blameruns.go`, `pkg/wshrpc/wshserver/wshserver_effortchangemap.go`

**What to build:** Cherry-pick the five code commits of branch `wave/2a900f35-4b21-4e68-a062-11e2c09c4e88` in order: `80d435b75`, `af511d8ae`,
`430cbe378`, `2291df8be`, `544034b8b`. Leave out that branch's three docs commits (plan files). It merged with main without
conflicts on 2026-12-15; resolve any new one so that both sides' behavior stays. Do not rework the code; fix it only where
the checks below show a defect, and say what you fixed.

Then add a scenario `agent-direct-start`, in its own file and listed in `scenarios.mjs`. It opens a tab on a real block with
`cmd:shell` false whose program is an .exe (`node.exe` with a small interactive script; no model call), and goes through the life of an
agent. Build it on `makeTab` and the key-probe helpers the rendered-view scenarios use.

**Acceptance:**
- the branch's own tests pass unchanged on the new base
- scenario `agent-direct-start`, one step each: the terminal shows the program's output, with an arg holding spaces, quotes and
  non-ASCII text intact; the program's parent process is wavesrv, not a shell; typed text reaches it; Ctrl+C reaches it as an
  interrupt; a terminal resize reaches it; stopping the block ends it and a child it started; starting the same block again works;
  an exit with code 3 is recorded as 3
- once, by hand, in a dev app of the worker's own (`docs/reference/cdp-verification.md`, "A second dev app beside the main one"): a
  real Claude haiku session starts in a tab without a PowerShell parent, answers a prompt, is interrupted, is stopped, and is
  resumed with its history. The report says what was seen at each step. Never touch the installed Arc or another session's app
- never print an environment: a test or probe names variables, not values
