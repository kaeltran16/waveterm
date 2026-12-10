# Audit fixes J2, fix round 1: the final Verify's test timeouts and vitest hang

**Effort:** effort:0b44392b-967f-497e-8ec1-5111536fba84
**Verify:** `node scripts/verify.mjs ./pkg/... ./cmd/...`

The final stage ran the full Verify (no changed-file list, so every Go package and the whole vitest suite) on the merged result d265e39 and failed on tests in code this run did not touch. Every failure must pass for the run to land.

### Task 1: The full Verify passes: gitinfo test timeouts and the vitest suite that never exits
**Files:** `pkg/gitinfo/gitinfo_test.go`, `pkg/gitinfo/patch_test.go`, `vitest.config.ts`, `scripts/bench/blindreview.test.mjs`, `scripts/bench/tsmutate.test.mjs`

The final Verify `node scripts/verify.mjs ./pkg/... ./cmd/...` failed with three problems. None is in a file this run changed (this run touched `pkg/agentworker`, `pkg/conductor`, `pkg/wshrpc`, `frontend/app/store/wshclientapi.ts`, `frontend/app/view/agents/agentsurface.tsx`).

1. `TestListWorktreesFromALinkedWorktreeListsMainFirst` (pkg/gitinfo/gitinfo_test.go:813) failed after 31 s: `git worktree add ... -b feat/x: exit status 1: Preparing worktree (new branch 'feat/x')`. On Windows a context-killed process exits 1, so this is likely `gitTimeout` (10 s, pkg/gitinfo/gitinfo.go:25) running out.
2. `TestGetPatchNoCommitsReturnsUntracked` (pkg/gitinfo/patch_test.go:480) failed after 21 s: `git --no-optional-locks status --porcelain=v1 -z -uall -- .: context deadline exceeded`.
   verify.mjs reruns a failed Go test alone once, so both also failed their rerun. Run alone afterwards, both passed in 1.6 s.
3. vitest did not exit within verify.mjs's 10-minute limit. The final stage named `scripts/bench/blindreview.test.mjs` and `scripts/bench/tsmutate.test.mjs` as never reporting (its third name, `writeStoredReviews`, is a log line, not a file). Those two pass in 4 s alone. The lead then ran `node node_modules/vitest/vitest.mjs run` on the merged tree: after 7 minutes, all 529 listed files had printed results, but there was still no `Test Files` summary and no exit. Either a test is still pending or a handle is keeping the process open. The suite normally finishes in about a minute.

Machine load was very high during both runs: CPU near 97%, with Defender (MsMpEng), SearchIndexer and a wavesrv taking most of it. Your job is to separate an environment slowdown from a real defect, with evidence.

- First check whether each failure reproduces on the base commit 48dbd570a as well as on HEAD. Use a scratch `git worktree add` at that commit, run with `task worktree:prepare`, and removed with `task worktree:cleanup -- <path>`. Do not run the whole suite more often than you need to: it loads the machine for every other session.
- For the vitest hang, find the test or handle that keeps the run from finishing. Candidates: `--reporter=verbose` with a per-test timeout, `--pool=forks`, or running the suite in halves. Fix the root cause in that test or its setup. If the culprit is in a test file not on this task's Files list, it may be edited; name it in your report.
- For the gitinfo tests, fix them only if the failure reproduces without the machine being saturated, for example when they run with the rest of the package (`go test ./pkg/gitinfo -count=1`). Do not raise the production `gitTimeout` to make a test pass. If they pass every time on an unloaded machine, change nothing for them, and report the timings you measured as evidence.
- Done when `go test ./pkg/gitinfo -count=1` passes and `node node_modules/vitest/vitest.mjs run` exits by itself with a `Test Files` summary. Report each problem's cause, or why you judged it environmental, with the numbers.
