# Arc boot lag, fix round 1: a spent sweep budget deletes nothing

**Spec:** `docs/superpowers/specs/2026-11-30-arc-boot-lag-design.md`

Final failed on the merged result 4de5b4b: `TestSweepDeadTabsStopsAtItsBudget`
(`pkg/wshrpc/wshserver/wshserver_tabsweep_test.go`) failed 8 of 20 runs alone with `-count=20`
(`spent budget: removed 1, left 1; want 0 and 2`). The cause is in the product code: `sweepDeadTabs` takes
`deadline := time.Now().Add(sweepBudget)` and stops on `time.Now().After(deadline)`. Windows' clock advances in
coarse ticks, so with a zero budget `time.Now()` often still equals `deadline`, `After` is false, and a tab is
deleted though the budget is spent. Everything else Final checked holds.

Decision: the budget check is "the deadline has been reached" (`!time.Now().Before(deadline)`), so a spent
budget deletes nothing whatever the clock's resolution. The test stays as it is: it already states the intent.

### Task 1: The sweep stops once its deadline is reached
**Depends on:** none
**Files:** `pkg/wshrpc/wshserver/wshserver_tabsweep.go`

In `sweepDeadTabs`, the per-tab budget check (`if time.Now().After(deadline) {`) becomes
`if !time.Now().Before(deadline) {`.

Acceptance:
- `go test ./pkg/wshrpc/wshserver -run '^TestSweepDeadTabsStopsAtItsBudget$' -count=20` passes 20 of 20 on
  Windows; the rest of the sweep tests still pass.
