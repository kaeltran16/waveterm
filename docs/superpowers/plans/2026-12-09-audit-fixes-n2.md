# Audit fixes N2: arc mod register: dropped prompts, settings-path stdin, cache-miss notice, goalpost argv

**Effort:** effort:0b44392b-967f-497e-8ec1-5111536fba84
**Verify:** `node scripts/verify.mjs ./cmd/wsh/cmd ./pkg/remotemode`
**Check:** `task check:claudemod`

Fixes for findings from the 12-09 Arc audit. Every task follows the rules in its text; the kickoff file is `C:\Users\kael02\IdeaProjects\obsidian_vault\efforts\0b44392b-967f-497e-8ec1-5111536fba84-kickoff.md`.

### Task 1: Dropped prompts and snapshots naming .claude/settings are not lost
**Chunk:** low a1b-R4: A dropped cockpit prompt naming a `.claude/settings*` or `.claude/keybindings*` path is still lost after a Stop
**Chunk:** low a5-R3: a dropped cockpit prompt that names a `.claude/settings` path is still lost after Stop
**Chunk:** low b5-R2 (unsettled): the Session tab snapshot is refused whole when an unsanitized field names a Claude settings file
**Files:** `claude/arc-mod/hooks/register.ts`, `claude/arc-mod/hooks/session-core.ts`, `claude/arc-mod/hooks/session-core.test.ts`, `claude/arc-mod/hooks/control-core.ts`, `claude/arc-mod/hooks/control-core.test.ts`, `cmd/wsh/cmd/wshcmd-agentctl.go`, `cmd/wsh/cmd/wshcmd-agentctl_test.go`, `cmd/wsh/cmd/claude-mod/hooks/register.ts`, `cmd/wsh/cmd/claude-mod/hooks/session-core.ts`, `cmd/wsh/cmd/claude-mod/hooks/control-core.ts`

Read the kickoff file first and weigh every call against it: `C:\Users\kael02\IdeaProjects\obsidian_vault\efforts\0b44392b-967f-497e-8ec1-5111536fba84-kickoff.md` (done line, non-goals, failure criteria).

For each finding below: line numbers are from main 509e73aba and may have moved, so first confirm it still holds in the current code. If it no longer holds, change nothing for it and say so in your completion report, naming the finding id and the reason. Otherwise fix the root cause along its fix direction with the least code that closes it: you decide the design and record the call in your report. A fix for a narrow race must stay in proportion to the bug (the kickoff counts out-of-proportion machinery as a failure). Prove each fix with a focused unit test (vitest beside the model, or a table-driven Go test), joining the existing table for that function when one exists; per the kickoff, no scenario steps or dev-app checks. Duplicate findings in one task are one bug: fix it once.

Edit the source under `claude/` or `pi/`, never the copy: run `task sync:claudemod` and commit the regenerated copies under `cmd/wsh/cmd/` with it (`wshcmd-installhooks_test.go` compares each installed `*-core.ts` to its source).

Where the fixes land (a1b-R4 and a5-R3 are one bug): JSON-escaping keeps `.claude/`, and `.claude\\` still matches `SETTINGS_PATH` (`/\.claude[\\/]/`), so only base64 on stdin, decoded by `wsh agentctl --dropped`, or a temp file whose path is passed gets the text past the guard; a5-R3's "JSON-escaped with `.claude` split" is not a fix. Put the mod-side encoding in a tested helper in `control-core.ts`, and the Go-side decoding where `wshcmd-agentctl.go` reads stdin, with its test. Surface a remaining failure to the cockpit with a `wsh notify` that does not carry the raw prompt text (argv was never measured to pass the guard). b5-R2's `safeText` lives in `session-core.ts`: sanitize there, tested in `session-core.test.ts`.

#### Finding a1b-R4

low a1b-R4: A dropped cockpit prompt naming a `.claude/settings*` or `.claude/keybindings*` path is still lost after a Stop

claude/arc-mod/hooks/register.ts:390. `typeDropped` (fae4a315d) recovers a prompt the engine dropped after the person's Stop by piping its text to `wsh agentctl --dropped` through `$.process.run` stdin, unguarded, but Claude Code's sec-default refuses any mod `process.run` whose stdin names a `.claude/settings…` or `.claude/keybindings…` path (the trap commands-core.ts:8 already guards for the slash list), so that prompt throws, is debug-logged, and is lost while AgentPromptCommand has already reported it sent.
Trigger: An agent edits `.claude/settings.json`; the person presses Esc to stop it, then sends a batch of Diff comments on that file (commentsend's live path, AgentPromptCommand without `person`), or another agent `wsh agents send`s it a line naming the file. The mod's submit returns `{drop}`, `typeDropped` runs `process.run([...,"--dropped"], {stdin: text})`, sec-default refuses it, and the `.catch` writes only `arc: running the cockpit's prompt failed` to the debug log. The comments were already removed from the Diff (sendBatch's `removeComments`) and the line never reaches the agent.
Fix direction: Pass the dropped text so the guard cannot read it (write it to a temp file and pass the path, or base64 it on stdin and decode in `agentctl --dropped`), and surface a failure to the cockpit (`wsh notify`) rather than only the debug log.
Audit confidence: traced (the refusal itself is the measured behavior in commands-core.ts:8 and the 2026-12-08 note on 2.1.339; not re-run in a pty here). Since 11-12: yes. Known: none. Report: credit-runs/audit/a1b-report.md (main 45c383af6).
Re-check (holds, at main 509e73aba): typeDropped pipes the raw prompt as stdin to `$.process.run` with no SETTINGS_PATH guard (claude/arc-mod/hooks/register.ts:389-394), the refusal sec-default is measured to apply to such stdin (commands-core.ts:8-12; the 12-08 note), and the `.catch` only debug-logs (register.ts:382-384). The trigger needs Stop plus a mod-streamed (non-person) prompt naming `.claude/settings*`/`keybindings*`, so it is narrow; not re-run in a pty.

#### Finding a5-R3

low a5-R3: a dropped cockpit prompt that names a `.claude/settings` path is still lost after Stop

claude/arc-mod/hooks/register.ts:390 (`typeDropped`, called from `onControl` at :378). `typeDropped` pipes the prompt text as stdin to `$.process.run([WSH, "agentctl", "--dropped"])`, which Claude Code's sec-default refuses (throws) in interactive sessions when stdin names a `.claude/settings*` or `.claude/keybindings*` path, the same refusal `publishCommands` works around at :84-93; here the rejection reaches only the debug log.
Trigger: the person presses Stop, then (before typing anything) sends from the cockpit "add a PostToolUse hook to .claude/settings.json". The engine answers the submit with `{ drop }`, `typeDropped` throws on the sec-default refusal, `.catch` at :382 logs to debug, and the prompt is neither delivered nor typed, while the cockpit already shows it as sent: the case fae4a315d set out to close, for this class of text.
Fix direction: on a refusal, fall back to a stdin that does not trip the guard (e.g. pass the text base64- or JSON-escaped with `.claude` split, decoded by `wsh agentctl --dropped`), or report the loss to the cockpit via `wsh notify` with the text.
Audit confidence: plausible (code path traced; the refusal rule as measured in memory note claude-mod-classic-events-bypassed on 2.1.327/2.1.339, not re-run for this call). Since 11-12: yes. Known: none. Report: credit-runs/audit/a5-report.md (main 45c383af6).
Re-check (holds, at main 509e73aba): claude/arc-mod/hooks/register.ts:390 pipes the raw prompt as stdin with no SETTINGS_PATH check or fallback (contrast publishCommands :82-93 and session-core.ts:46), and a throw lands in the `.catch` at :382 that logs to debug only. The refusal of stdin naming `.claude/settings*`/`.claude/keybindings*` is measured in interactive sessions (memory note claude-mod-classic-events-bypassed, 2.1.327/2.1.339), not re-run here; the trigger needs Stop followed by a cockpit prompt naming such a path.

#### Finding b5-R2

low b5-R2 (unsettled): the Session tab snapshot is refused whole when an unsanitized field names a Claude settings file

claude/arc-mod/hooks/register.ts:301 (`publishSession` pipes the whole snapshot on stdin); only `description` and connect `message` go through `safeText` (session-core.ts:47, :63, :187). `errors` (settings.read / command.list / MCP connect messages, register.ts:249-252, :287), `mcpRefused` reasons (:342) and `usage.context` (memory file paths) go out raw, and unlike `publishCommands` (:84-93) there is no fallback when sec-default refuses the stdin, so one such string loses the whole snapshot.
Trigger: `~/.claude/settings.json` (or the project's `.claude/settings.local.json`) has a JSON syntax error and `$.settings.read` throws a message naming that file; the person opens the Session tab. `errors["settings.read"]` carries `.claude\settings.json`, `$.process.run` throws on sec-default's settings-file rule, the catch at :309 logs to debug only, and the tab never gets an answer: the Skills/MCP sections stay empty and the error that would explain it is the reason it is lost. The same for an MCP connect error or `/mcp` refusal text that names a settings file.
Fix direction: run every free-text field (errors, mcpRefused reasons, memory paths) through `safeText`, or on a refused publish retry once with those fields blanked, as `publishCommands` does.
Audit confidence: plausible (the unsanitized fields and the missing fallback are traced; whether the engine's settings.read / connect errors actually name the file was not probed: a malformed settings file in a live session would settle it). Since 11-12: yes (178525187 / 7c4ed9169, 11-30). Known: none. Report: credit-runs/audit/b5-report.md (main 45c383af6).
Re-check (unsettled, at main 509e73aba): the gap is real: claude/arc-mod/hooks/register.ts:248-252, :287 and :291 put raw error/refusal text in the snapshot, only skill descriptions and connect messages go through safeText (session-core.ts:47, :64, :187), and the publish at :303 has no blanked retry. The trigger is unproven: the engine's own doc for `$.settings.read` (~/.arc/claude-mod/.claude-plugin/types/claude-code/index.d.ts:5206-5250) says a source with no file answers `{}` and that problems go to "the settings error list"; it never says a read throws naming the file, and no thrown MCP connect error naming `.claude/settings*` was shown. A live interactive session with a malformed `.claude/settings.json` (and a failing MCP connect) would settle it.

### Task 2: Cache-miss notice and long goalpost findings reach their turn
**Chunk:** low a5-R5: a turn's cache-miss notice is lost or lands on the next turn when held prompts go out at turn end
**Chunk:** low a5-R6: a goalpost finding with long lines overflows Windows' command line and is dropped from the task
**Files:** `claude/arc-mod/hooks/register.ts`, `claude/arc-mod/hooks/goalpost-core.ts`, `claude/arc-mod/hooks/goalpost-core.test.ts`, `cmd/wsh/cmd/wshcmd-jarvisdag.go`, `cmd/wsh/cmd/wshcmd-jarvisdag_goalpost_test.go`, `cmd/wsh/cmd/claude-mod/hooks/register.ts`, `cmd/wsh/cmd/claude-mod/hooks/goalpost-core.ts`

Read the kickoff file first and weigh every call against it: `C:\Users\kael02\IdeaProjects\obsidian_vault\efforts\0b44392b-967f-497e-8ec1-5111536fba84-kickoff.md` (done line, non-goals, failure criteria).

For each finding below: line numbers are from main 509e73aba and may have moved, so first confirm it still holds in the current code. If it no longer holds, change nothing for it and say so in your completion report, naming the finding id and the reason. Otherwise fix the root cause along its fix direction with the least code that closes it: you decide the design and record the call in your report. A fix for a narrow race must stay in proportion to the bug (the kickoff counts out-of-proportion machinery as a failure). Prove each fix with a focused unit test (vitest beside the model, or a table-driven Go test), joining the existing table for that function when one exists; per the kickoff, no scenario steps or dev-app checks. Duplicate findings in one task are one bug: fix it once.

Edit the source under `claude/` or `pi/`, never the copy: run `task sync:claudemod` and commit the regenerated copies under `cmd/wsh/cmd/` with it (`wshcmd-installhooks_test.go` compares each installed `*-core.ts` to its source).

Where the fixes land: a5-R5 is an ordering fix in `register.ts`, which has no test seam; per AGENTS.md a timing fix gets no test, so it needs none (if you choose the turn-stamp design and it lives in a pure function, test that). a5-R6 lands either as a per-line evidence cap in `goalpost-core.ts`, tested in `goalpost-core.test.ts`, or as findings on stdin, which needs `wsh jarvis dag goalpost` (`cobra.ExactArgs(1)` in `wshcmd-jarvisdag.go`) to read stdin, tested in `wshcmd-jarvisdag_goalpost_test.go`.

#### Finding a5-R5

low a5-R5: a turn's cache-miss notice is lost or lands on the next turn when held prompts go out at turn end

claude/arc-mod/hooks/register.ts:698 with :715 (`turn.complete`: `sendHeld($)` then the unawaited `reportCacheMiss($)`). `turn.complete` starts the next prompt (`sendHeld`) before the cache-miss report has read the transcript, and `reportCacheMiss` neither checks that the turn it measured is still the latest nor runs before the next `turn.start` clears the band.
Trigger: the cockpit held a mid-turn text (or a command) while a turn ran that re-billed 30k tokens. At the turn's end `sendHeld` submits the held prompt while `wsh transcript-tail` is still spawning. If the new prompt's user row is in the transcript when the tail is read, `turnMisses` resets at that prompt (cache-core.ts:75) and the miss is never shown or sent to the cockpit; if it is not yet, the notice is computed and `update(cacheMiss)` lands after the new turn's `turn.start` cleared the atom, so the band shows the previous turn's miss through the whole next turn.
Fix direction: compute the notice before handing out held prompts (await `reportCacheMiss` ahead of `sendHeld`, it already runs off the turn's critical path for the person), or stamp the report with the turn it measured and drop it if a newer turn started.
Audit confidence: plausible (ordering traced in register.ts; the transcript write timing of the held prompt not observed). Since 11-12: yes (the turn-end send, b75e3439b 11-17). Known: none. Report: credit-runs/audit/a5-report.md (main 45c383af6).
Re-check (holds, at main 509e73aba): claude/arc-mod/hooks/register.ts:698 hands out the held prompt before :715 starts the unawaited reportCacheMiss, and inside Arc an awaited `wsh agentstatus` spawn (:703) sits between them, widening the gap; reportCacheMiss (:517-529) has no turn stamp, so either the new prompt's user row resets `misses` (cache-core.ts:74-76) and the miss is lost, or `update(cacheMiss)` lands after turn.start cleared it (:652). Only turns that end with held cockpit texts are affected; the transcript-write timing was not observed.

#### Finding a5-R6

low a5-R6: a goalpost finding with long lines overflows Windows' command line and is dropped from the task

claude/arc-mod/hooks/register.ts:470 (`reportGoalposts` passes the findings JSON as one argv), evidence lines uncapped in goalpost-core.ts:429-430 (and :442, :525, :670, :729, :800, :1023). each finding carries up to `SAMPLE` (3) whole source lines for before and after, with no per-line cap, and the whole list goes to `wsh jarvis dag goalpost` as a single argument, so a report past 32,767 characters cannot spawn on Windows; the failure is logged to debug and `goalpostRole` then reads the worker as "run-agent".
Trigger: a Claude task worker in a run rewrites three inline expected values of ~6,000 characters each (golden HTML/JSON strings in `expect(...).toBe("...")`). `inspectChange` yields one `tests.expected` finding whose wire JSON is 36,313 characters (scratch test `zz-audit-a5-2.test.ts`, deleted); `$.process.run` fails, the finding is never stored on the task, so the task reviewer is not asked to pass or fail it, and Claude is told only to "Name each one in your final report".
Fix direction: cap each evidence line (e.g. a few hundred characters with an ellipsis) in goalpost-core, or send the findings on stdin as `claudecmds set` and `claudesession set` already do for the same 32K reason.
Audit confidence: reproduced (scratch vitest measured the argv length; the Windows spawn failure itself not run). Since 11-12: no. Known: none. Report: credit-runs/audit/a5-report.md (main 45c383af6).
Re-check (holds, at main 509e73aba): claude/arc-mod/hooks/register.ts:470 passes the findings JSON as one argv, and goalpost-core.ts:429-430 samples up to three whole lines with no per-line cap (rewrittenValues :143-159 keeps the raw lines); a scratch vitest with three rewritten ~6,000-char `toBe("...")` literals gave one `tests.expected` finding whose wire JSON is 36,308 chars, past Windows' 32,767-char command line, and a failed run is only logged (:477-479). The spawn failure itself was not run; the trigger needs very long single-line literals, which is rare.
