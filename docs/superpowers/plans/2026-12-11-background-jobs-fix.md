# Long jobs an agent starts: fix round

**Spec:** `docs/superpowers/specs/2026-12-11-background-jobs-design.md`
**Verify:** `node scripts/verify.mjs ./pkg/... ./cmd/...`
**Check:** `task check:ts`
**Final:** `node scripts/cdp/final-verify.mjs jobs jobs-initiative shell-tasks workspace-initiative`

## Decisions beyond the spec

- **A line waiting on a closed tab's prompt re-routes at close.** Task 3 left it `owed` in `waitingLines` until the
  next Arc restart, so its owner's parent (or the user) never heard the job ended. The spec routes a line to the
  starting agent "while its tab is open", then the parent, then a notification; closing the tab must move it on
  then, not at the next boot. `onTabClose` already marks the tab gone (`goneParents`), so re-running the existing
  router (`deliverJobLine`) for each waiting line of that tab picks the parent or the notification with no new rule.

### Task 1: Re-route a waiting job line when its tab closes
**Depends on:** none
**Files:** `pkg/agentworker/orphan.go`, `pkg/agentworker/jobline.go`, `pkg/agentworker/jobline_test.go`

**What to build:** when a tab closes, every job line waiting in `waitingLines` for that tab (its agent had a prompt
open when the job ended) leaves `waitingLines` and goes through `deliverJobLine` again, after `orphanChildren` has
marked the tab gone. So it reaches the parent's tab while that is open, and otherwise is taken `notified` with an Arc
notification. `deliverJobLine` takes `lifeMu` (and a resume takes it again), so the waiting entries are collected
under `lifeMu` and re-routed after it is released. Held lines are unchanged: they already wait on the job's row.

**Acceptance:**
- a plain job ends while its agent's prompt is open; the agent's tab closes while its parent's tab is open: the line
  leaves `owed` and goes to the parent by the existing rules (a live parent with no prompt open has it typed once)
- the same with no open parent: the line is `notified` and one `Event_Notify` is published
- closing a tab that has no waiting line changes no job's line state
- the existing `jobline_test.go` and `orphan` tests pass unchanged
