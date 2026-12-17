# Worker cache misses, chunk 4: the Arc mod swaps long and background commands; pi told to use jobs

**Spec:** `docs/superpowers/specs/2026-12-16-worker-cache-misses-design.md` ("Which commands become jobs", "Which sessions")
**Verify:** `node scripts/verify.mjs ./pkg/orchestrate ./pkg/agentworker ./cmd/wsh/cmd`
**Final:** `node scripts/cdp/final-verify.mjs --stub-claude jobs-live`

This turns the feature on: chunks 1-3 (runs a4ae602a, 34b6bb90, 0f34227c) built owned/attached jobs, `wsh job run`/`wait`,
job rows, progress lines and the engine bookkeeping, all inert until something starts an owned job. Nothing here changes
how a job runs, ends, stops or is shown.

Decisions beyond the design:

1. **Which sessions, one gate for both harnesses.** A session swaps (Claude) or is told the job form (pi) only inside Arc
   (`WAVETERM_BLOCKID` and `WAVETERM_JWT` set) and when its env has `CLAUDE_CODE_PROMPT_CACHE_TTL=5m`
   (`consult.ShortSessionCacheTTL`). Launches set it exactly for the spec's sessions: `ShortCache` (run workers, task and
   plan reviewers, stage sessions, any harness) and `workerBlockMeta` (agent-started workers). Leads never get it,
   conductors get `1h` (`longCacheEnv`), user-started sessions have none. The launch's own cache choice is the single
   source of truth; the mod and the pi extension mirror the `5m` literal with a comment naming the Go constant.
2. **Claude: Bash only, main loop only.** PowerShell calls run as today: a job runs under bash, and re-quoting a
   PowerShell script into bash risks a check that runs today not running. Subagent calls (`e.agentId` set) run as today:
   a subagent's background command wakes the subagent through Claude's own task, which a job's end line cannot reach.
3. **Swap rule.** Swap when `run_in_background === true` or `timeout >= 300000`. Never when the command text matches
   `\bwsh\b` (bare `wsh`, `wsh.exe`, a path ending in wsh): over-matching only leaves a command as today. A command the
   guard refuses stays refused (the refusal runs first).
4. **Swapped form: the command on stdin, under a quoted heredoc.**
   `'<wsh path, forward slashes>' job run [--timeout <timeout>ms] [--background] <<'<DELIM>'`, newline, the command
   exactly as written, newline, `<DELIM>`. `<DELIM>` is `ARC_JOB_EOF`, with a number appended until no line of the
   command equals it. Why: an argv that starts with `/` is rewritten by Git Bash's path conversion for a native exe, and
   `MSYS_NO_PATHCONV=1` would ride into the job's environment and change the command's own behaviour; stdin needs no
   quoting and no conversion. So `wsh job run` with no `--` reads its whole stdin as one bash script (Task 2).
5. **Foreground:** the tool call keeps the timeout it asked for, and the job gets `--timeout <that>ms`. `wsh job run`
   returns within 4m30s plus one call, so Claude's own timeout is never reached.
6. **Background:** rewritten to a foreground call (`run_in_background: false`) of `wsh job run --background`, which
   returns at once with the job id and output path. No Claude background task exists, so the only ending the worker
   hears is the job's one end line, never also a task notification.
7. **`wsh job wait`:** a Bash call whose command is `wsh job wait <id>` (a bare or path-qualified wsh, nothing chained)
   has its timeout raised to at least 300000 ms, so Claude's 2-minute default never moves a wait to the background
   mid-slice. A raise, not a swap: the command is unchanged.
8. **Accepted limits of a swapped command, recorded:** a `cd` inside it does not carry back to the session (as for
   Claude's background commands), and shell functions or aliases from Claude's shell snapshot are not in the job's bash
   (exported variables are, through the env; this machine's `~/.bashrc` defines none). Both fail loudly (exit 127, a
   wrong path), never read as a pass.
9. **pi:** pi's `before_agent_start` appends one fixed paragraph to the system prompt in the sessions of decision 1:
   for a command that may run 5 minutes or more, run it in the form of decision 4 written by hand
   (`wsh job run --timeout <duration> <<'ARC_JOB_EOF'` ... `ARC_JOB_EOF`); on exit 75 continue with the `wsh job wait <id>`
   it names, giving that bash call no timeout under 5 minutes; with `--background` instead, end the turn when nothing
   else is left and the end line brings it back; never for a command that calls wsh. Fixed text, so the cache prefix is
   stable. In `waveterm-tools`, the extension wsh already installs, so no new install wiring.
10. **Engine fold-ins (run 0f34227c t-1/t-2):** `t.AskTs = now` while `r.ownedJob`, beside `r.asking`, so a tick
    between a job's end and the worker reacting to its end line cannot stall it; the grace runs from the last tick that
    saw the job. The `jobRunning` comment says it counts owned jobs too.
11. **Live check through the stub.** The Final app's real `claude` would load the packaged mod, not the run's, so
    `jobs-live` runs under `--stub-claude` and builds its commands with the mod core's own function: the exact swapped
    form, run by a real agent-started worker against the Final app's wavesrv. The mod's `tool.call` wiring is covered
    by the core tests and `task check:claudemod`. The stub gains two rules a real worker follows too: a ` ```bash `
    fenced block runs as one bash script (Git Bash on Windows) with up to Claude's 10-minute maximum, recorded with its
    exit code; and a call whose output names `` `wsh job wait <id>` `` is followed by that wait in the same turn.
12. No Effort or Chunk line, as in chunks 1-3: the conductor advances its own chunk.

### Task 1: The Arc mod swaps a 5-minute-cache worker's long and background Bash commands
**Depends on:** none
**Files:** `claude/arc-mod/hooks/jobs-core.ts`, `claude/arc-mod/hooks/jobs-core.test.ts`, `claude/arc-mod/hooks/register.ts`, `cmd/wsh/cmd/claude-mod/hooks/jobs-core.ts`, `cmd/wsh/cmd/claude-mod/hooks/register.ts`, `docs/reference/architecture.md`

A pure core decides and builds the rewrite (decisions 2-7); `register.ts`'s Bash `tool.call` hook applies it with
`next({ ...e, ...patch })` after the guard's refusal and before the goalpost wrapper, only when the session gate of
decision 1 (read once at `session.start`) holds and `e.agentId` is unset. Keep the core free of imports (pi and the
scenario load it as it is). Sync and commit the tracked copies (`task sync:claudemod`). The architecture doc's owned-jobs
entry says which sessions' commands are swapped and in what form.

**Interfaces:** `export function swapForJob(input: { command: string; timeout?: number; run_in_background?: boolean }, wshPath: string): { command: string; timeout?: number; run_in_background?: boolean } | null` in `jobs-core.ts`: the fields to rewrite, or null to run the call as it is. Task 5 imports it.

**Acceptance:**
- A command with `timeout` 300000 or more becomes the decision-4 form with `--timeout <timeout>ms`, keeping its timeout; 299999 or no timeout, and no background, is null.
- A `run_in_background: true` command becomes the `--background` form with `run_in_background: false` and no `--timeout`.
- A command naming wsh anywhere is never swapped; a lone `wsh job wait <id>` with a timeout under 300000 (or none) gets 300000 and its command unchanged.
- The heredoc delimiter never equals a line of the command; the command text in the result is byte-identical to the input; a Windows wsh path comes out with forward slashes, quoted.
- The hook rewrites nothing outside Arc, without `CLAUDE_CODE_PROMPT_CACHE_TTL=5m`, or in a subagent call; `task check:claudemod` passes.

### Task 2: `wsh job run` reads its command from stdin
**Depends on:** none
**Files:** `cmd/wsh/cmd/wshcmd-job.go`, `cmd/wsh/cmd/wshcmd-job_test.go`

With no `--`, `wsh job run` reads all of stdin as one bash script, exactly as written, and runs it as the `--` form does
(start, wait, fallback, exit codes unchanged). The help text names both forms.

**Acceptance:**
- No `--` and a script on stdin: the start request carries that script verbatim (multi-line, quotes and `$` untouched), with and without `--background`.
- With `--`, stdin is not read and behaviour is as today.
- No `--` and an empty or whitespace-only stdin is a usage error that starts and runs nothing; arguments with no `--` are still refused.
- When Arc cannot start the job, the stdin script runs directly with its exit code, as the `--` form does.

### Task 3: A pi worker is told to run long commands as jobs
**Depends on:** none
**Files:** `pi/extensions/waveterm-tools-core.ts`, `pi/extensions/waveterm-tools-core.test.ts`, `pi/extensions/waveterm-tools.ts`, `cmd/wsh/cmd/pi-tools-core-extension.ts`, `cmd/wsh/cmd/pi-tools-extension.ts`

Decision 9: the `waveterm-tools` extension's `before_agent_start` returns the system prompt with the job paragraph
appended in the sessions of decision 1, and leaves it alone otherwise. Sync and commit the tracked copies
(`task sync:piartifacts`).

**Acceptance:**
- In a session with `WAVETERM_BLOCKID` and `CLAUDE_CODE_PROMPT_CACHE_TTL=5m`, the returned system prompt is the incoming one plus the paragraph, the same text every turn; with either missing, or the TTL `1h`, the handler returns nothing.
- The paragraph's command lines are the decision-4 form a bash shell accepts (`wsh job run --timeout <duration> <<'ARC_JOB_EOF'`, the closing `ARC_JOB_EOF`, `wsh job wait <id>`); no test pins its prose.

### Task 4: The engine never stalls a worker between its owned job's end and its end line
**Depends on:** none
**Files:** `pkg/orchestrate/engine.go`, `pkg/orchestrate/liveness_test.go`, `pkg/agentworker/jobwait.go`

Decision 10. The existing `TestWorkerWaitingOnItsOwnedJobIsNotStalled` expected a stall on the first tick after the
job ended; that behaviour is replaced, so its last step changes with it.

**Acceptance:**
- A running task whose worker has a running owned job has its `AskTs` set to the tick's time, as an ask does.
- After the job ends, a worker whose turn ended does not stall on the next tick within `TurnEndedGrace`, and does stall once the grace has passed with no job, no ask and no activity.
- A gone controller and a refused route still stall a worker with a running owned job.
- The `jobRunning` comment says it counts owned jobs as well as plain ones.

### Task 5: Live in the Final app: swapped commands against a real wavesrv
**Depends on:** Task 1 (builds its commands with `swapForJob`), Task 2 (the stdin form it runs)
**Files:** `scripts/cdp/fixtures/stub-claude/main.go`, `scripts/cdp/fixtures/stub-claude/README.md`, `scripts/cdp/scenarios-jobs-live.mjs`, `scripts/cdp/scenarios.mjs`

The stub gains decision 11's two rules (README table updated); a ` ```bash ` block runs only as one script, never also
through the existing line-by-line `wsh ` rule. A new `jobs-live` scenario, registered in
`scenarios.mjs`, starts a stub agent that starts a stub worker with `wsh agents start` (an agent-started worker, so the
5-minute-cache env), and has the worker run the swapped forms `swapForJob` builds with the Final app's `wsh`. Retry a
start refused for CPU or memory until the step's deadline, as `conductor-life` does. Teardown closes the tabs, which
stops any job still running. Run it yourself with `ARC_FINAL_OUT=<mktemp dir> node scripts/cdp/final-verify.mjs
--stub-claude jobs-live` before completing; the foreground step lasts about 5 minutes by design (the real 4m30s slice).

**Acceptance (each a `jobs-live` step):**
- "jobs-live: a swapped foreground command past one slice returns its real output and exit code": `sleep 285; echo <marker>; exit 3` (timeout 600000) gives a first result with exit 75 naming `wsh job wait <id>`, then the wait's result holds `<marker>` and fails with exit code 3.
- "jobs-live: a waited-on job's row appears under its worker only after the first slice": no row under the worker a few seconds in; at 4m30s from its start, the job's row is under the worker in the Agent tree (screenshot).
- "jobs-live: a swapped background command shows its row at once and wakes its worker with one end line": a short `sleep 20; echo <marker>` returns at once with its job id, its row shows under the worker right away, and once it ends the worker's transcript holds exactly one message with that job's end line, still one 20 s later.
