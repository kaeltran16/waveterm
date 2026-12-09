# Audit fixes N1: Mods: simplify gate, kill guard, goalpost rules, pi control and publishers

**Effort:** effort:0b44392b-967f-497e-8ec1-5111536fba84
**Verify:** `node scripts/verify.mjs ./cmd/wsh/cmd ./pkg/remotemode`

Fixes for findings from the 12-09 Arc audit. Every task follows the rules in its text; the kickoff file is `C:\Users\kael02\IdeaProjects\obsidian_vault\efforts\0b44392b-967f-497e-8ec1-5111536fba84-kickoff.md`.

### Task 1: pi's simplify gate measures the commit and has a way out
**Chunk:** medium a5-R1: pi's simplify gate blocks every commit over 50 lines and its only way out is `--no-verify`
**Chunk:** low b5-R1: pi's simplify gate measures the whole working tree against HEAD, not the commit it gates
**Files:** `pi/extensions/waveterm-simplify-gate-core.ts`, `pi/extensions/waveterm-simplify-gate-core.test.ts`, `pi/extensions/waveterm-simplify-gate.ts`, `cmd/wsh/cmd/pi-simplify-gate-core-extension.ts`, `cmd/wsh/cmd/pi-simplify-gate-extension.ts`

Read the kickoff file first and weigh every call against it: `C:\Users\kael02\IdeaProjects\obsidian_vault\efforts\0b44392b-967f-497e-8ec1-5111536fba84-kickoff.md` (done line, non-goals, failure criteria).

For each finding below: line numbers are from main 509e73aba and may have moved, so first confirm it still holds in the current code. If it no longer holds, change nothing for it and say so in your completion report, naming the finding id and the reason. Otherwise fix the root cause along its fix direction with the least code that closes it: you decide the design and record the call in your report. A fix for a narrow race must stay in proportion to the bug (the kickoff counts out-of-proportion machinery as a failure). Prove each fix with a focused unit test (vitest beside the model, or a table-driven Go test), joining the existing table for that function when one exists; per the kickoff, no scenario steps or dev-app checks. Duplicate findings in one task are one bug: fix it once.

Edit the source under `pi/`, never the copy: run `task sync:piartifacts` (not `sync:claudemod`, which copies only `claude/`) and commit the regenerated copies under `cmd/wsh/cmd/` with it; Verify's `piartifact_test.go` fails on any stale copy.

#### Finding a5-R1

medium a5-R1: pi's simplify gate blocks every commit over 50 lines and its only way out is `--no-verify`

pi/extensions/waveterm-simplify-gate-core.ts:105 (`decideGate`, reason text at :117; installed unconditionally by cmd/wsh/cmd/wshcmd-installhooks.go:865). the gate refuses a `git commit` whose `git diff --numstat HEAD` exceeds 50 lines or 4 files unless a `/simplify` stamp matches, but nothing Arc installs provides `/simplify` (pi-simplify is not provisioned; this machine's pi has no such command in its bundle or its three packages), so the only exit the refusal offers is `--no-verify`, which also skips the repo's real git hooks.
Trigger: any pi session in a git repo, including an Arc run's pi task worker (workers commit their task: `workerContract`, pkg/orchestrate/engine.go:1277), commits a change of 60 lines in 2 files. The bash call is blocked with "Run /simplify first ... To skip the review explicitly, commit with --no-verify"; the model cannot run /simplify, so it commits with `--no-verify`, bypassing any pre-commit/commit-msg hooks the repo has. A Claude worker doing the same is flagged by the arc mod's goalpost `bypass` rule (goalpost-core.ts:947) for the task reviewer; pi is steered into it.
Fix direction: keep the fix inside the extension (the installer `cmd/wsh/cmd/wshcmd-installhooks.go` and its test are not this task's files and stay unchanged): the gate fails open when `/simplify` is not among `pi.getCommands()`, and skips run agents (env `ARC_RUN_AGENT`, `jarvis.RunAgentEnv` in pkg/jarvis/runexec.go:219), whose commits the task reviewer already judges. Put the decision in the core model so its unit test proves it.
Audit confidence: traced (gate path read end to end; `/simplify` absent from `@earendil-works/pi-coding-agent` dist and from `~/.pi/agent` packages here; not run live). Since 11-12: no. Known: none. Report: credit-runs/audit/a5-report.md (main 45c383af6).
Re-check (holds, at main 509e73aba): pi/extensions/waveterm-simplify-gate.ts:53-72 blocks any `git commit` past 50 lines/4 files with no ARC_RUN_AGENT or command-availability check, and the only alternative to a stamp is `--no-verify` (core:112, :117-120); nothing in pi/, skills/ or ~/.pi/agent (extensions, git packages, npm) registers `/simplify` or emits the SIMPLIFY_PROMPT_MARKER prompt, and installPiSimplifyGateExtension (wshcmd-installhooks.go:865, called at :1191) installs it unconditionally. Pi run workers are told to commit their task (engine.go:1300), so they hit it.

#### Finding b5-R1

low b5-R1: pi's simplify gate measures the whole working tree against HEAD, not the commit it gates

pi/extensions/waveterm-simplify-gate.ts:60 (`numstatForRepo`: `git diff --numstat HEAD`), used at :78 before the bash command runs; hash/compare in waveterm-simplify-gate-core.ts:99 and :113. the gate sizes and hashes `git diff HEAD` taken before the bash call runs, so it counts unstaged edits a plain `git commit` will not include and misses untracked files the same command line adds, and the stamp "covering exactly the diff being committed" covers neither.
Trigger: (a) a pi session in a checkout where another agent has 200 lines of unstaged edits stages its own 10-line fix and runs `git commit -m fix`: the gate counts 210 lines, blocks the commit and steers pi to `--no-verify` (a5-R1's exit); (b) pi writes three new files (600 lines, untracked) and runs `git add -A && git commit -m feat`: at tool_call time `git diff HEAD` does not see untracked files, the complexity is 0, and the gate passes the 600-line commit unreviewed. Also: `git commit -n` (git's short `--no-verify`) is not recognised as the override (core:83 checks only the long spelling, anywhere in the line), and `isExcludedPath`'s lock rule (core:82) drops real sources like `file-lock.go` or `lock-screen.tsx` from the count.
Fix direction: size the commit, not the tree: `git diff --cached --numstat` (plus the paths `-a`/`git add` in the same line would add, or simply gate on `--cached` after a pre-pass that fails open on chained adds); recognise `-n`; narrow the lock rule to lockfile names.
Audit confidence: traced (gate path read; git semantics of `diff HEAD` vs untracked/unstaged are standard). Since 11-12: no. Known: none (a5-R1 is the gate being installed without `/simplify`; this is what it measures). Report: credit-runs/audit/b5-report.md (main 45c383af6).
Re-check (holds, at main 509e73aba): pi/extensions/waveterm-simplify-gate.ts:43 sizes `git diff --numstat HEAD` at tool_call time (:61), which counts unstaged tracked edits a plain commit leaves out and cannot see untracked files a chained `git add -A` adds; the override is `command.includes("--no-verify")` only (:66), so `-n` is not honoured, and core:82's `(^|[.-])lock([.-]|$)` excludes `file-lock.go` and `lock-screen.tsx`. Largely moot while a5-R1 stands (the gate has no working /simplify), but the mis-sizing is real on its own.

### Task 2: The stop-Arc-by-name guard catches pid-form and .Kill() kills
**Depends on:** none
**Chunk:** medium b5-R7: the "stop Arc by image name" guard passes by-name kills written in pid form or as a .Kill() call
**Files:** `claude/arc-mod/hooks/guard-core.ts`, `claude/arc-mod/hooks/guard-core.test.ts`, `cmd/wsh/cmd/claude-mod/hooks/guard-core.ts`

Read the kickoff file first and weigh every call against it: `C:\Users\kael02\IdeaProjects\obsidian_vault\efforts\0b44392b-967f-497e-8ec1-5111536fba84-kickoff.md` (done line, non-goals, failure criteria).

For each finding below: line numbers are from main 509e73aba and may have moved, so first confirm it still holds in the current code. If it no longer holds, change nothing for it and say so in your completion report, naming the finding id and the reason. Otherwise fix the root cause along its fix direction with the least code that closes it: you decide the design and record the call in your report. A fix for a narrow race must stay in proportion to the bug (the kickoff counts out-of-proportion machinery as a failure). Prove each fix with a focused unit test (vitest beside the model, or a table-driven Go test), joining the existing table for that function when one exists; per the kickoff, no scenario steps or dev-app checks. Duplicate findings in one task are one bug: fix it once.

Edit the source under `claude/`, never the copy: run `task sync:claudemod` and commit the regenerated copies under `cmd/wsh/cmd/` with it.

#### Finding b5-R7

medium b5-R7: the "stop Arc by image name" guard passes by-name kills written in pid form or as a .Kill() call

claude/arc-mod/hooks/guard-core.ts:8 (`KILL_BY_NAME`: `stop-process` is let through whenever `-id` appears later in the segment; no rule for `.Kill()`, `pgrep`, or `taskkill /PID` fed from a by-name lookup), used by `killDenial` at :135 for Claude's Bash and PowerShell tools and pi's bash (pi/extensions/waveterm-guard.ts:14). the rule recognises kill-by-name by its verb spelling rather than by the name lookup feeding it, so a command that resolves every process of Arc's image name and kills them by id passes as a "pid" kill.
Trigger: a Claude or pi session inside Arc (the person's own, or a run worker that thinks the dev backend is stuck) runs any of `Stop-Process -Id (Get-Process wavesrv.x64).Id -Force`, `(Get-Process wave-tauri).Kill()`, `Get-Process wavesrv.x64 | ForEach-Object { $_.Kill() }`, `kill $(pgrep wavesrv)` or `taskkill /F /PID (Get-Process wavesrv.x64).Id`: `killDenial` returns null for all five (scratch vitest `zz-audit-b5-4.test.ts`, deleted; `Stop-Process -Name wavesrv.x64` is refused), and the command kills the packaged Arc the session runs in and every agent in it, the outcome the guard exists for (AGENTS.md "Processes"). The first form is what a model writes after the guard's own refusal tells it to "stop only the pid you mean".
Fix direction: refuse when an Arc image name appears as the argument of a process lookup (`Get-Process`, `pgrep`, `pidof`, `tasklist`, `Get-CimInstance ... Name=`, `wmic ... name=`) in the same command as any kill (`Stop-Process`, `.Kill()`, `kill`, `taskkill`, `Terminate`), allowing only a literal numeric pid.
Audit confidence: reproduced (scratch vitest on `killDenial`). Since 11-12: no (the rule dates from a92c63c32, 10-05; f794a2bb2 extended it to pi on 12-09). Known: none. Report: credit-runs/audit/b5-report.md (main 45c383af6).
Re-check (holds, at main 509e73aba): KILL_BY_NAME at claude/arc-mod/hooks/guard-core.ts:8-9 refuses `stop-process` only when no `-id` follows (negative lookahead), has no `.Kill()` or `pgrep` rule, and matches `taskkill` only with `/im`; walking the five commands through it and ARC_IMAGE (:4) via killDenial (:132-136), each contains an Arc image name but none matches, so each returns null. No Declined/Held entry covers it in docs/open-issues.md or docs/deferred.md. The guard is a backstop for a model-written command, but the forms are what its own refusal text (:11-13) invites.

### Task 3: Goalpost rules match loosened assertions and --flag lines
**Depends on:** none
**Chunk:** low b5-R4: the goalpost "loosened assertion" rule never matches the `>= 0` / `> -1` checks it lists
**Chunk:** low b5-R5: the goalpost coverage rule drops every `--flag` continuation line as a comment, missing lowered thresholds
**Files:** `claude/arc-mod/hooks/goalpost-core.ts`, `claude/arc-mod/hooks/goalpost-core.test.ts`, `cmd/wsh/cmd/claude-mod/hooks/goalpost-core.ts`

Read the kickoff file first and weigh every call against it: `C:\Users\kael02\IdeaProjects\obsidian_vault\efforts\0b44392b-967f-497e-8ec1-5111536fba84-kickoff.md` (done line, non-goals, failure criteria).

For each finding below: line numbers are from main 509e73aba and may have moved, so first confirm it still holds in the current code. If it no longer holds, change nothing for it and say so in your completion report, naming the finding id and the reason. Otherwise fix the root cause along its fix direction with the least code that closes it: you decide the design and record the call in your report. A fix for a narrow race must stay in proportion to the bug (the kickoff counts out-of-proportion machinery as a failure). Prove each fix with a focused unit test (vitest beside the model, or a table-driven Go test), joining the existing table for that function when one exists; per the kickoff, no scenario steps or dev-app checks. Duplicate findings in one task are one bug: fix it once.

Edit the source under `claude/`, never the copy: run `task sync:claudemod` and commit the regenerated copies under `cmd/wsh/cmd/` with it.

#### Finding b5-R4

low b5-R4: the goalpost "loosened assertion" rule never matches the `>= 0` / `> -1` checks it lists

claude/arc-mod/hooks/goalpost-core.ts:318 (`WEAK`: `toBeGreaterThanOrEqual\s*\(\s*0\s*\)` and `toBeGreaterThan\s*\(\s*-?1\s*\)` sit inside the group that is followed by `\s*\(`). those two alternatives already include their own `(...)`, and the group's shared trailing `\s*\(` then demands a second `(`, so `expect(x).toBeGreaterThanOrEqual(0)` and `expect(x).toBeGreaterThan(-1)` never count as weak.
Trigger: a Claude run worker changes `expect(n).toBe(3)` to `expect(n).toBeGreaterThanOrEqual(0)` in `src/a.test.ts` to get a failing test green. `inspectChange` returns no finding (scratch vitest `zz-audit-b5-2.test.ts`, deleted: `toBeTruthy()` and `toBeDefined()` give `tests.loosened`, `toBeGreaterThanOrEqual(0)` and `toBeGreaterThan(-1)` give `[]`), so the task reviewer is never asked about the loosened check.
Fix direction: move the two bounded forms out of the `(...)\s*\(` group into their own top-level alternatives (`\.toBeGreaterThanOrEqual\s*\(\s*0\s*\)|\.toBeGreaterThan\s*\(\s*-?1\s*\)`), and add both to the rule's test table.
Audit confidence: reproduced (scratch vitest on `inspectChange`). Since 11-12: no. Known: none. Report: credit-runs/audit/b5-report.md (main 45c383af6).
Re-check (holds, at main 509e73aba): in claude/arc-mod/hooks/goalpost-core.ts:318 the `toBeGreaterThanOrEqual\s*\(\s*0\s*\)` and `toBeGreaterThan\s*\(\s*-?1\s*\)` alternatives sit inside the group followed by `\s*\(`, demanding a second `(`. A scratch vitest on inspectChange (toBe(3) -> each form in src/a.test.ts) gave `[]` for `toBeGreaterThanOrEqual(0)` and `toBeGreaterThan(-1)`, and `tests.loosened` for `toBeTruthy()` and `toBeDefined()`.

#### Finding b5-R5

low b5-R5: the goalpost coverage rule drops every `--flag` continuation line as a comment, missing lowered thresholds

claude/arc-mod/hooks/goalpost-core.ts:113 (`code()` treats a line opening with `--` as a comment), used by `thresholds` at :756. `code()` strips any line starting with `--` (meant for SQL/Lua comments) in every file type, so a coverage threshold written on its own option line (`--cov-fail-under=80`, c8's `--lines 80`) is invisible to the before/after comparison.
Trigger: a Claude run worker edits `pytest.ini` from `addopts =\n    --cov=src\n    --cov-fail-under=80` to `... --cov-fail-under=50` to get a run's Check green. `inspectChange` returns `[]` (scratch vitest `zz-audit-b5-3.test.ts`, deleted); the same edit written on one line (`addopts = --cov=src --cov-fail-under=80`) gives the `coverage` finding "--cov-fail-under 80 → 50". The multi-line `addopts` form is pytest's usual layout, and the same holds for a YAML `run: >` block or a Makefile continuation in a CI file.
Fix direction: make `code()` comment syntax depend on the file type (only strip `--` lines for .sql/.lua and similar), or exempt `--word` option lines from the strip.
Audit confidence: reproduced (scratch vitest on `inspectChange`). Since 11-12: no. Known: none. Report: credit-runs/audit/b5-report.md (main 45c383af6).
Re-check (holds, at main 509e73aba): `code()` at claude/arc-mod/hooks/goalpost-core.ts:113 drops any line opening with `--` in every file type. A scratch vitest on inspectChange for pytest.ini gave `[]` for a multi-line `addopts` going from `--cov-fail-under=80` to `=50`, and `coverage: lowers a coverage threshold` for the same edit on one line.

### Task 4: pi control fallback, prose bridge chips and Session-tab publisher
**Depends on:** none
**Chunk:** low a5-R2: pi control's "type a refused prompt into the terminal" fallback can never run
**Chunk:** low b5-R3 (holds-weaker): pi's prose bridge turns any bullet list in the turn into the answer chips of its closing question
**Chunk:** low b5-R6 (holds-weaker): pi's Session-tab publisher can leave an older snapshot in wavesrv when two checks overlap
**Files:** `pi/extensions/waveterm-control.ts`, `pi/extensions/waveterm-control.test.ts`, `pi/extensions/waveterm-control-core.ts`, `pi/extensions/waveterm-control-core.test.ts`, `cmd/wsh/cmd/pi-control-extension.ts`, `cmd/wsh/cmd/pi-control-core-extension.ts`, `pi/extensions/waveterm-prose-core.ts`, `pi/extensions/waveterm-prose-core.test.ts`, `pi/extensions/waveterm-sessiontab.ts`, `cmd/wsh/cmd/pi-prose-core-extension.ts`, `cmd/wsh/cmd/pi-sessiontab-extension.ts`

Read the kickoff file first and weigh every call against it: `C:\Users\kael02\IdeaProjects\obsidian_vault\efforts\0b44392b-967f-497e-8ec1-5111536fba84-kickoff.md` (done line, non-goals, failure criteria).

For each finding below: line numbers are from main 509e73aba and may have moved, so first confirm it still holds in the current code. If it no longer holds, change nothing for it and say so in your completion report, naming the finding id and the reason. Otherwise fix the root cause along its fix direction with the least code that closes it: you decide the design and record the call in your report. A fix for a narrow race must stay in proportion to the bug (the kickoff counts out-of-proportion machinery as a failure). Prove each fix with a focused unit test (vitest beside the model, or a table-driven Go test), joining the existing table for that function when one exists; per the kickoff, no scenario steps or dev-app checks. Duplicate findings in one task are one bug: fix it once.

Edit the source under `pi/`, never the copy: run `task sync:piartifacts` (not `sync:claudemod`, which copies only `claude/`) and commit the regenerated copies under `cmd/wsh/cmd/` with it; Verify's `piartifact_test.go` fails on any stale copy.

#### Finding a5-R2

low a5-R2: pi control's "type a refused prompt into the terminal" fallback can never run

pi/extensions/waveterm-control.ts:106 (`run`: `try { pi.sendUserMessage(...) } catch { typeDropped(...) }`). pi's `sendUserMessage` (pi 1.5.2, `agent-session.js:2870`) calls the async `AgentSession.sendUserMessage` and swallows its rejection into `runner.emitError`, so every refusal `prompt()` raises ("Cannot submit a prompt while compaction is in progress", no model selected, authentication failed, no API key) never reaches the extension's `catch`; only a stale-ctx `assertActive` throw does.
Trigger: the cockpit sends a prompt to an Arc pi session whose provider login has expired (or that has no model, or that pi's own auto-compaction claimed between `nextStep` reading `isIdle()` and `prompt()` running). pi refuses it and shows an extension error; the extension never calls `typeDropped`, so the text is not typed into the terminal, no `wsh notify` warns, and the cockpit already counts it as delivered: the prompt is gone. After 30 s `START_WAIT_MS` frees the queue as if it had started. The Claude counterpart (`register.ts:372-384`, `typeDropped`) does type a dropped prompt, which is the parity the comment at :55 claims.
Fix direction (put the refusal decision in `waveterm-control-core.ts` so its unit test proves it): detect the refusal another way: e.g. treat a `startWait` that expires without `agent_start` (and without an extension command having run) as a refusal and type the prompt then, or listen for pi's `send_user_message` extension error if the API exposes it.
Audit confidence: traced (pi's wrapper and `prompt()` refusal paths read in `@earendil-works/pi-coding-agent/dist/core/agent-session.js`; not run live). Since 11-12: yes. Known: none. Report: credit-runs/audit/a5-report.md (main 45c383af6).
Re-check (holds, at main 509e73aba): pi 1.5.2's extension `sendUserMessage` (loader.js:315 -> agent-session.js:2870-2877) calls the async session method and routes its rejection to `runner.emitError`, and `prompt()` (agent-session.js:1695) is async, so its refusals (compaction at :1713, no model :1764, auth/API key :1771-1775) are rejections the `catch` at pi/extensions/waveterm-control.ts:108 never sees; `typeDropped` runs only on a synchronous throw. The text shows only as a pi extension error in the TUI.

#### Finding b5-R3

low b5-R3 (holds-weaker): pi's prose bridge turns any bullet list in the turn into the answer chips of its closing question

pi/extensions/waveterm-prose-core.ts:53 (`optionScan` takes every `- ` line of the whole message), used at :72. options are scraped from anywhere in the settled turn's text, not from the question or a list that introduces choices, so a summary's bullets become the choices offered for an unrelated yes/no question, and choosing one types that bullet into pi as the answer.
Trigger: a pi session (or a pi run worker) settles with "Done:\n- fixed the parser\n- added a test\n\nShall I commit this?". `detectProseQuestion` returns the question with options ["fixed the parser", "added a test"] (scratch vitest `zz-audit-b5-1.test.ts`, deleted); the cockpit card offers only those two chips, and a click (or, for a dag child, a lead/autonomous answer that picks an option, autonomous.go:108) types "fixed the parser" + Enter as the reply to "Shall I commit this?" (deliver.go:175). Agents end turns on a bulleted summary plus a question routinely.
Fix direction: take options only from lines in the final paragraphs (the list immediately before the question, or lettered/"Approach X:" lines), and drop plain `- ` bullets unless the question itself asks to choose among them.
Audit confidence: reproduced (scratch vitest on `detectProseQuestion`). Since 11-12: no. Known: none. Report: credit-runs/audit/b5-report.md (main 45c383af6).
Re-check (holds-weaker, at main 509e73aba): pi/extensions/waveterm-prose-core.ts:43-55 takes every `- ` line of the whole message (comment at :62 says so by design, but the test at waveterm-prose-core.test.ts:48 pins only a list directly before the question), so a bulleted summary ending in "Shall I commit this?" yields those bullets as options. Weaker than written: the card is not chips-only, it carries a typed answer (childaskcard.tsx:101-114, buildAskAnswers agentsviewmodel.ts:678-681, proseAnswerText deliver.go:172), and the autonomous path at pkg/orchestrate/autonomous.go:105-107 answers with text, not an option pick; the harm is a misleading chip that types a bullet if clicked.

#### Finding b5-R6

low b5-R6 (holds-weaker): pi's Session-tab publisher can leave an older snapshot in wavesrv when two checks overlap

pi/extensions/waveterm-sessiontab.ts:106 (`check`: `last = text` before the unawaited-in-order `publish` spawn), callers at :129-130 (interval) and :142 (`before_agent_start`). two `check` calls can each spawn `wsh claudesession set` before either finishes, and nothing orders their arrival at wavesrv, while `last` already holds the newer text, so if the older publish lands second the tab keeps the older snapshot and no later check republishes (the text equals `last`).
Trigger: the 3 s interval fires within a wsh spawn time of the person's prompt: the interval's check (skills from the command list, `promptSkills` still null) and `before_agent_start`'s check (skills from the system prompt, with `user-invocable-only` states) both publish; if the first wsh process connects last, the Session tab shows the command-list skills (every skill "on") for as long as nothing else in the snapshot changes, which in a settled session is indefinitely.
Fix direction: serialise publishes (chain each `publish` on the previous promise and compare against the last text actually published), or stamp the snapshot with a sequence number wavesrv keeps the highest of.
Audit confidence: plausible (ordering traced; the overlap window is the wsh spawn time, not measured). Since 11-12: yes (e45c0c95b, 12-09). Known: none. Report: credit-runs/audit/b5-report.md (main 45c383af6).
Re-check (holds-weaker, at main 509e73aba): pi/extensions/waveterm-sessiontab.ts:106-109 sets `last` before an unserialised spawn (publish :49-64), so two overlapping checks (interval :130, before_agent_start :142) can land out of order, and the snapshot has no per-turn field (sessiontab-core.ts:220-236), so nothing republishes once `last` matches. Narrower than written: the two spawns start in order, so it needs the older wsh to reach wavesrv after a younger one started later within one spawn time, essentially only around the prompt that first sets `promptSkills` in a session; the outcome is stale skill states on the Session tab, not lost data.
