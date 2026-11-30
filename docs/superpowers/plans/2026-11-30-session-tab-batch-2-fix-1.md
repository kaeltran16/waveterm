# Session tab batch 2, fix round 1

Fixes the failed Final step "rendered: session tab toggles" and the end review's two findings. The run's plan
(`docs/superpowers/plans/2026-11-30-session-tab-batch-2.md`) and spec still hold; read the run plan's header for
the wire and the pending rule.

Decisions, and why:

- **A refusal outlives the next snapshot, in the mod.** The end review found that the tab's once-a-second measure
  requests publish snapshots without `mcpRefused` that land after (or race) the toggle's own, so a mid-turn, thrown
  or dropped refusal usually ends in the timeout note. The mod now keeps each server's refusal and repeats it in
  every snapshot it publishes until that server is toggled again or `SESSION_ANSWER_MS` (15000) passes since the
  refusal. The tab already reads `mcpRefused` only from a snapshot stamped at or after the toggle, so an older one
  never settles a newer ask. Fixing it in the mod beats pausing the tab's polling: the poll is what lets a skill
  write and a slow `/mcp` settle, and one source of truth stays in the mod.
- **The no-stream check waits for the stream to be gone.** The failure detail shows the tab's request taken
  (`view: "ready"`) when the step's no-stream checks ran: the previous session-tab step's stream was still
  registered in wavesrv (it opens one with the default 5 s RPC timeout and closes it with `return()` at its end).
  Task 3 saw the same once and could not find the cause. The step must not start its no-stream checks until
  wavesrv no longer takes a request for the block.

### Task 1: the mod repeats an MCP refusal until the server is toggled again or 15 s pass
**Depends on:** none
**Files:** `claude/arc-mod/hooks/session-core.ts`, `claude/arc-mod/hooks/session-core.test.ts`, `claude/arc-mod/hooks/register.ts`, `cmd/wsh/cmd/claude-mod/hooks/session-core.ts`, `cmd/wsh/cmd/claude-mod/hooks/register.ts`

The held refusals and their expiry are a pure piece in `session-core.ts` (note a refusal with its time, clear one
server, read the live ones at a time); `register.ts` holds one instance, clears the toggled server's entry
before its first `await` in `onMcpToggle` (so no snapshot published after the toggle arrives carries the old
reason), notes the refusal when `toggleMcp` refuses, and has every `publishSession` (measure or toggle) carry the
live ones as `mcpRefused`, omitted when none. The hold is 15000 ms, named as one constant beside the code, with a
comment that it matches the tab's `SESSION_ANSWER_MS`. Copies via `task sync:claudemod`, committed with the
sources.

Acceptance:
- A refusal noted for a server is still among the live ones on a later read inside 15000 ms (the read a following
  measure publish makes), and is gone at 15000 ms or later.
- Clearing a server drops only its own entry; another server's refusal stays.
- A second refusal of the same server replaces the first, with the new reason and time.
- `register.ts` publishes the live refusals on every snapshot, and `onMcpToggle` clears the toggled server before
  it awaits anything.

### Task 2: the toggles step starts with no stream, and the model's comments match the rows
**Depends on:** none
**Files:** `scripts/cdp/scenarios-agent-rendered.mjs`, `frontend/app/view/agents/sessiontabmodel.ts`

In the step "rendered: session tab toggles", before it opens the Skills section for the no-stream checks, wait
(bounded by the scenario's `WAIT_MS`, failing the step when it runs out) until wavesrv answers
`requestclaudesession` for P's block with false, so a stream left by the previous step has ended. Find out why
that stream outlived its close (does the `return()` cancel reach wavesrv and end `AgentControlCommand`'s
goroutine, or does it last until its 5 s timeout?) and state the cause in the task's report. If the close is lost
in the frontend's stream plumbing, say where; that file is not this task's to change.

In `sessiontabmodel.ts`, the `toggleName` comment says what the rows are now: a claude.ai connector's row is
named by its toggle name when the mod can rebuild it, and keeps its tool spelling with no `toggleName` when it
cannot. The `mcpRefused` comment says the mod repeats a refusal in each snapshot until that server is toggled
again or `SESSION_ANSWER_MS` passes. Comments only: no behavior change in the model.

Acceptance:
- `node scripts/cdp/final-verify.mjs agent-rendered` passes "rendered: session tab toggles", run at least twice
  back to back, with every other step still passing.
- The two comments in `sessiontabmodel.ts` match Task 1's mod and t-2's row naming.
