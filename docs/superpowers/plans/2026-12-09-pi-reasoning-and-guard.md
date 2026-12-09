# pi reasoning in the transcript, and the kill-by-name guard for pi

**Effort:** effort:86f738d2-90f2-4a8a-826d-f6e2cc7254a2
**Verify:** `node scripts/verify.mjs ./cmd/wsh/... ./pkg/remotemode/...`

Two independent chunks of the initiative "pi integration parity with Claude Code". Before any call, read the
kickoff file `C:\Users\kael02\IdeaProjects\obsidian_vault\efforts\86f738d2-90f2-4a8a-826d-f6e2cc7254a2-kickoff.md`
and weigh every decision against its done line, its non-goals and its failure criteria (a Claude session must
behave exactly as before). Make the design calls yourself and record them in your report.

### Task 1: pi reasoning shows in the transcript as it does in pi's TUI
**Depends on:** none
**Chunk:** pi reasoning in the transcript matches the TUI
**Files:** `frontend/app/view/agents/pitranscriptprojection.ts`, `frontend/app/view/agents/pitranscriptprojection.test.ts`, `pkg/remotemode/web/static/projectors.js`

`thoughtOf()` in `frontend/app/view/agents/pitranscriptprojection.ts` drops a message's thinking whenever the
same message also has reply text, a rule copied from the Claude projector. Claude writes each content block as
its own transcript line, so its thinking usually stands alone; pi keeps thinking, text and tool calls in one
message, so most pi reasoning never shows. Confirm this on a real pi session file under
`~/.pi/agent/sessions/` (the waveterm project's folder) before changing anything.

Make the pi projector emit a message's thinking whenever it has any, in the order pi's TUI shows the blocks
(thinking before the reply text and tool calls of that message), keeping the existing timestamp. Leave the
Claude projector untouched.

Acceptance:
- A case added to the existing table or fixtures in `pitranscriptprojection.test.ts` (built with its existing
  helpers): a pi assistant message holding thinking, text and a toolCall projects a thought entry, then the
  message, then the action. Whitespace-only thinking still projects nothing.
- `task sync:remoteweb` regenerates `pkg/remotemode/web/static/projectors.js`, committed with the change; the
  phone bundle's `projectors.test.js` passes.
- `npx vitest run frontend/app/view/agents/pitranscriptprojection.test.ts` passes.

### Task 2: pi refuses stopping Arc by image name
**Depends on:** none
**Chunk:** pi guard: refuse stopping Arc by image name
**Files:** `pi/extensions/waveterm-guard.ts`, `pi/extensions/waveterm-guard.test.ts`, `claude/arc-mod/hooks/guard-core.ts`, `claude/arc-mod/hooks/guard-core.test.ts`, `cmd/wsh/cmd/pi-guard-extension.ts`, `cmd/wsh/cmd/pi-guard-core-extension.ts`, `cmd/wsh/cmd/claude-arc-mod/hooks/guard-core.ts`, `Taskfile.yml`, `cmd/wsh/cmd/wshcmd-installhooks.go`, `cmd/wsh/cmd/wshcmd-installhooks_test.go`, `cmd/wsh/cmd/piartifact_test.go`

A Claude session in Arc is refused a shell command that stops processes by image name (`taskkill /im`,
`Stop-Process` without `-Id`, `kill -name`, `pkill`, `killall`): the dev app and the installed Arc share image
names, so it kills the Arc the session runs in. The rule lives in `claude/arc-mod/hooks/guard-core.ts`
(`KILL_BY_NAME`, `KILL_REASON`); pi has no such guard.

Add it to pi as a `tool_call` block on its bash tool, the way `pi/extensions/waveterm-simplify-gate.ts` blocks a
tool call. Reuse the one rule, never a hand copy of the regex: one source, delivered to pi the way the other pi
extension files are (synced by `task sync:piartifacts`, embedded and written by `wsh install-agent-hooks`). Bring
only the kill-by-name rule: the redirect rule is about Claude Code's background-task output files, and the lane
rules belong to run worktrees, so neither applies to every pi session. If exporting the rule from guard-core.ts
changes that file, the Claude mod's behaviour must stay identical, and `task sync:claudemod` updates its tracked
copy; `task check:claudemod` passes.

Files the list above names but your design does not need: leave them untouched. If the design needs a path the
list lacks, use it and say so in your report.

Acceptance:
- A unit test (table-driven, beside the extension) shows a pi bash call that kills by image name is blocked with
  the guard's reason, and a kill by pid passes.
- The install test in `wshcmd-installhooks_test.go` and the artifact test in `piartifact_test.go` cover the new
  extension file(s), as they cover the simplify gate.
- Seen in a live pi: load the extension into a headless pi (`pi -p`) without touching the user's `~/.pi`
  (pi's extension flag, or a temporary agent dir; never run `wsh install-agent-hooks` from a run tree, which
  rewrites the user's installed extensions), ask it to run `taskkill /im wavesrv-guard-probe.exe` (a name no
  process has), and show in your report that the call was refused with the guard's reason. Never probe with a
  real Arc image name.
