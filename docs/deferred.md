# Deferred work

Running log of intentionally-deferred features. Each entry records what was deferred, why,
where it would plug in, and how to pick it back up. Append new entries at the top.

> The consolidated "what's left" view lives in `docs/open-issues.md` (2026-08-24). This file stays the
> append-only rationale log — append the full deferral here, then mirror a one-line row there. An entry
> marked RESOLVED/DECLINED is kept only while it still carries a residual or a revive condition.
>
> Pruned 2026-10-05: 27 entries whose work shipped, was retired with its subsystem, or was superseded were
> removed. Recover any of them with `git show c99f2041:docs/deferred.md`.
>
> Pruned 2026-10-16: resolved entries and those whose plug-in point is gone were removed, long-held ideas
> with no trigger moved to "Declined 2026-10-16" below, and history paragraphs were cut to their recovery
> lines. The full pre-prune text of every entry: `git show db067efe:docs/deferred.md`.

## Memory and CPU initiative: five follow-ups (deferred 2026-12-17)

Left out of `effort:cbaba883-40da-4057-b1bc-27bb7509b3d2` (Arc memory and CPU: leaks and fork-proven
optimizations, finished and archived 2026-12-17), whose kickoff ruled out new cost hunts and changes that are not a
memory or CPU cost. Its final report and profiles were in `%LOCALAPPDATA%\arc-work\tmp\cbaba-remeasure-20261217`
(scratch, not kept). Nothing was built for any of them, so there is nothing to recover.

- **`GetChannelRunChanges` leads wavesrv allocation.** In the 12-17 re-measure of the installed app (95 min,
  115.5 GB allocated) it was 20.3%: `wstore.GetChannelRunChanges` (`pkg/wstore/wstore_channel.go`) already decodes
  only runs whose version changed, but live runs bump their version constantly and each is re-decoded whole
  (`selectRuns` 17.7 GB, `waveobj.FromJson` plus mapstructure). Callers: `channelsstore.ts` and
  `cockpitsessionstore.ts`. Next were agentsessions warmup (10.8%) and GetAttention (6.8%). **Revive when** wavesrv
  memory or allocation is a complaint again; profile with pprof on localhost:6060 first.
- **WebGL contexts run out with 16 or more terminals open.** Each open terminal keeps a context (about 20 MB of
  GPU memory); the 16th passes Chromium's limit, and 20 open gave 23 context losses. The avatar and other terminals
  lose theirs; the terminal on screen kept drawing. Not a leak: closing them frees the contexts. Fix if wanted:
  release WebGL for off-screen terminals in `TermWrap.setTermRenderer` (`frontend/app/view/term/termwrap.ts`).
  **Revive when** lost terminal or avatar rendering is reported with many terminals open.
- **Restarting an agent in place closes its tab about 2 s later.** Seen in run ead51dfa with a resumed Claude.
  `checkCloseOnExit` (`pkg/blockcontroller/shellcontroller.go`) deletes the block after its 2 s wait without
  checking that the block was started again in that time. **Revive when** it is seen in use.
- **Keys typed one by one can swap on a busy machine.** "hello again" arrived as "ehllo again" in two runs at about
  99% CPU; each `ControllerInputCommand` call runs on its own goroutine, so order is not kept (cause read from the
  code). Direct console writes kept the order 50 of 50. **Revive when** swapped input is seen in use.
- **A Final can fail when the dev app's wavesrv prints nothing for 2 minutes at boot.** Seen once, in run
  2a900f35's third Final; the same commit passed on a rerun, and no changed code runs there. **Revive when** it
  recurs: keep that run's `waveapp.log`.

## A fresh Claude at its empty prompt reads "working" (deferred 2026-12-16)

UX scan W3-14. A newly launched Claude waiting at its prompt shows "Starting Claude" and a Stop button until the first
prompt. The fix assumed the session's start reports in, and it does not: a startup `SessionStart` reports no status.
`planEmission` (`cmd/wsh/cmd/wshcmd-agenthook.go`) returns an empty emission for it and the hook skips the report, so
nothing tells the cockpit the prompt is up. Making it report is a lifecycle change (`pkg/agentworker/lifecycle.go` and
`orphan.go` read a SessionStart idle as "before the first turn"), beyond a triage fix.

**Revive when** a startup `SessionStart` reports a status, or that lifecycle change is taken on in its own right.

## UX scan 12-15: medium and low findings left (deferred 2026-12-16)

From `effort:1e342cdc-1aa2-4bf7-a6c7-58e05b4e82ac`, chunk 36 (the triage). Each was found on 59b0bdd93 and read on
5c1aafb39; the code named is at `git show 5c1aafb39:<path>`. The scan's own reports (`.superpowers/ux-scan/w1..w4/report.md`)
are outside git; the trail is `wsh effort show 1e342cdc-1aa2-4bf7-a6c7-58e05b4e82ac`.

- **Not seen again, cause not traced.** W1-23: one running task showed 31 s in the run tab and 12 s in the DAG view.
  W1-26: just after a land, Hub listed the run twice for seconds. W1-45: Start run with a plan file held "Starting..."
  4 s, then jumped to Hub over a click. W1-55: a tree row stuck at its entrance's first frame (`opacity: 0`) after its
  lead died off-screen. W2-28: an agent that changed nothing showed another agent's "2 files +14 -1" for a moment.
  W2-48: a landed quick run's row read the project's name after a reload. W3-49: a drawn box clipped both ends of its
  text (font timing guessed). W1-29: Hub listed a lead-free run's workers as runs of their own ("2 live" for one run);
  rows read off the run since 1776f0993. W2-10: with its conductor closed a live quick run read "agent", "quick 0".
  **Revive when** one is seen again: trace it then.
- **Features a finding asked for.** W1-2: no `--model` in New agent's flags. W1-9: no Haiku in the model lists
  (custom id works). W1-53: a reload drops surface, project filter, pane tabs and folds. W1-61: no way back to the
  first model after an escalation. W2-49: a landed quick run's pane says "Not a git repository" for its removed tree;
  the landed commit's diff would need a new pane state. W2-57: a worker's header has no link to its conductor. W3-55:
  boards cannot be renamed or deleted. W3-56: nothing in the Mockups list picks a direction. W3-58: Code's compare has
  no take or keep per change. W3-61: a note changed elsewhere cannot be read before overwriting.
  **Revive when** the owner asks for one.
- **Design calls.** W1-37: a quick run is an unmarked agent row in the tree. W1-38: a "Land:" agent's question stays
  "your turn" after the land went through. W2-15 with W2-50: closing a conductor leaves its finished quick runs loose at
  the tree's top, and what finished work leaves in the tree depends on its kind. W2-54: Hub's initiative rows re-sort
  under the pointer. W3-42: the avatar covers the brainstorm pane's buttons until the pointer nears. W3-48: pane,
  tree and transcript say three things after "Check with a builder". W3-60: line comments work two ways in Diff and
  Code. **Revive when** the owner takes the call.
- **Low, nothing lost.** W2-21: Hub's index row lags its open tab until the next poll. W3-17: a long path link breaks
  its sentence. W3-27: a resumed session shows no mode chip until a hook reports one. W3-40: the canvas window says
  nothing after a mark is sent. W3-50: a board's agent chip reads "claude · <project>" for every Claude.
  W2-29: the Cockpit tile's ask card cannot be clicked open (`cockpitsurface.tsx`).
- **W2-23: the permission card's option 2 names a smaller grant than it gives.** `PermissionChoices`
  (`pkg/agentask/permission.go`) guesses the label from the tool name, not from Claude's own option 2. No live
  `permission_suggestions` payload was available to read its shape, and capturing one writes the user's
  `~/.claude.json`. **Revive when** a payload is captured (an isolated `CLAUDE_CONFIG_DIR` with an API key).
- **`RunSettingsPanel` (`frontend/app/view/jarvis/briefrunsheet.tsx`) has no caller** (found fixing W1-16, which
  changed only `runsettingsmodal.tsx`'s labels; the panel still says "Worker parallelism" and "Inherit the lead").
  **Revive as** a cleanup that deletes it, after grepping every import.
- **Left by the fix runs.** A down lead's run not marked blocked folds into Hub's "older than 7 days" (the tray still
  lists it; see "Live means Hub's rule" above). A wake typed but not read when its lead exits is not passed on. A
  relaunched lead's command may outlive a cancel (inferred, not confirmed). Feedback typed while rejecting a tool call,
  and slash commands, are not quoted to a conductor (no hook carries them). An initiative tree that cannot be removed at
  its merge is left for Storage, by design. The final stage's 30 minutes can get tight (runs took 6-9). A prompt
  answered in the terminal with another key reads asking until Claude reports. Hub's first visit marks History from the
  query's start (`ackBriefingVisit`; errs toward repeating). "planning" shows for a bounded goal with no plan. Hub adds
  an owner to any run word; the tree only for blocked, final failed and land held. `blockedOf` and `blockedSince`
  parse one note twice. A done chunk whose only work was a closed worker shows no worker tag in What landed.
  Phone-page and popup items (old sample wording in `cmd/remotepreview/main.go`, brainstorm waits on the phone) are
  out of the initiative's scope. Recovery: `wsh runs show` e75087d7, 776907b6, f95dff9b, 3c1425e8.
- **Pin in Sessions after a cold start** (chunk 40): read in code as waiting for the session index; `PinnedSessions`
  (`pkg/agentsessions/index.go`) locates pins directly. **Revive when** a pin is seen slow.
- **An isolated test app's page stays blank at startup** (chunk 41): "the page did not boot within 120s" before any
  step, under load, with a cold dependency cache (runs 6bf15604, e75087d7). Cause unknown; Vite's first dependency
  optimisation is the lead. **Revive when** it fails a Final: log the page's console and Vite's output on the timeout.

## Needs-you list and status words: what the run left (2026-12-16)

From `docs/superpowers/specs/2026-12-16-needs-you-list-and-status-words-design.md`:

- **"Live means Hub's rule everywhere" (W4-5) covers counts only.** Hub's link, the conductor footer and the initiative
  overview's "N runs working" count with `runLive` (seven quiet days drop a run unless it needs you). The lists that
  pick which runs to draw still take every unfinished run (`isLiveRun`, which is `runUnfinished`): the initiative
  overview's chunk lines and asks, the workspace overview, the conductor tile's pause line and Hub's feed. A
  week-quiet run therefore still has its line there. Moving them needs a `now` and the needs-you set in each, and a
  decision on whether a quiet run's chunk line should vanish. **Revive when** a quiet run's line is reported as noise.
- **Hub's Runs lists an agent only while it works or asks** (`briefingmodel.ts`, direct agents), so an agent on your
  turn has a tile and a tree row but no Hub row. The spec names no Hub row for it; left as built.

## Jarvis volunteer voice: retired (2026-12-14)

The creature no longer speaks unprompted. Removed: the `pkg/jarvisvolunteer` package (gate, judge, ledger and
the connection, loose-end and memory-hygiene candidates), its run-created, run-rest and hourly triggers, the
`jarvis:volunteer` event with `baseds.VolunteerData`, the pet's volunteer source, the decision-anchor path
(`wsh ui reveal --anchor`, the record tab's forced-open log and flash) and the "Relevant past decisions" view.
The `memhygiene:<project>` reveal address stays: it opens the Setup memory row.

**Revive when** the owner wants the creature to volunteer again. Everything is at `031f44586`:

- Package: `git show 031f44586:pkg/jarvisvolunteer/volunteer.go` (the other files sit beside it; list them with
  `git ls-tree -r --name-only 031f44586 pkg/jarvisvolunteer`).
- Triggers: `git show 4d7c1870c` (the diff that removed them from `cmd/server/main-server.go`,
  `pkg/agentobserve/entrypoint.go` and `pkg/wshrpc/wshserver/wshserver_runs.go`).
- Event and payload: `git show 031f44586:pkg/baseds/baseds.go` (`VolunteerData`), `pkg/wps/wpstypes.go`
  (`Event_JarvisVolunteer`), `pkg/tsgen/tsgenevent.go` (its mapping).
- Pet source: `git show 031f44586:frontend/app/view/jarvis/petjoin.ts` (`eventFromVolunteer`) and
  `petsources.tsx` beside it (the subscription and history backlog).
- Decision anchor: `git show 031f44586:cmd/wsh/cmd/wshcmd-ui.go` (`--anchor`), `pkg/wshrpc/wshrpctypes_ui.go`
  (`CommandUiRevealData.Anchor`), `frontend/app/view/jarvis/openref.ts` and `decisionlog.tsx`.
- Relevant decisions view: `git show 031f44586:frontend/app/view/agents/ambientviews.tsx`
  (`RelevantDecisions`) and `ambient.ts` (`decisionsFor`).

## Performance audit leftovers: measured, not fixed (deferred 2026-12-01)

`effort:b1f06124-6a3c-4c80-90dc-bf78866d4dd6` measured each of these in the packaged app and left them alone:
each is either rare, once a day, or not yet large.

- **Startup usage scan:** `usageKeepLoop` runs the all-time scan one minute after launch, then daily, holding
  wavesrv at ~46% of a core for ~30 s (`usagestats.parseClaudeFile` 63% of its CPU). It also leaves ~1.5 GB
  of HeapSys, of which ~880 MB goes back to the OS. **Revive when** the scan runs past a minute, or launch-time
  lag gets reported: make the scan incremental (per-file mtime) rather than all-time.
- **Rare keystroke stalls:** input RPC to echo is 1-2 ms p50, with stalls of 120-310 ms at 1/40-1/300 in both
  pwsh and cmd. None overlap a renderer long task, so the stall is in wavesrv, conpty or OS scheduling.
  **Revive when** typing lag in an Arc terminal gets reported again: add backend timestamps at RPC receive and
  pty write. Probe: chunk 4's note.
- **`GetAllRunsShared` memory:** 102 MB of wavesrv's ~260 MB live heap, ~18 KB per run across 5,620 runs, and
  it grows with history. wavesrv held 750-1000 MB private, with no upward trend, over 2.5 h. **Revive when**
  wavesrv's live heap passes ~500 MB: page or slim the shared runs list.
- **agentedits right after an edit** (added 2026-12-02): the per-dir checkout cache (bb71380e6) cut steady
  calls to ~4 ms p50, but a call whose transcript just gained an edit still misses and takes 0.6-1.3 s (p50
  716 ms, max ~3 s), mostly in run worktrees: about one per minute while agents edit, ~35 s/h of handler time.
  The edit list updates up to 1-3 s late. Cause unmeasured (likely per-file git work on the fresh edit).
  **Revive when** the edit list feels laggy, or wavesrv CPU while agents edit gets reported: time the stages of
  a growth call, as chunk 10 did.
- **Recovery:** the chunk notes, `wsh effort show b1f06124-6a3c-4c80-90dc-bf78866d4dd6`.

## Rendered view: plan checklist from TodoWrite (deferred 2026-11-16)

Chunk 16 of `effort:f283ad11-bcef-4053-b3f8-cda2e04998a2` asked to draw a Claude agent's TodoWrite plan as a checklist
in the Rendered view. Nothing here writes one: no transcript under `~/.claude/projects` (all of them, scanned
2026-11-16) holds a TodoWrite or TaskCreate call. Claude Code 2.1.325 turns its todo tools off for first-party models unless
`CLAUDE_CODE_ENABLE_TODO_TOOLS` is set, so a checklist would never draw. The agent row's done/total chip that
once read TodoWrite went with the Cockpit cards.

- **Why held:** a view with no source here; turning the tools on for Arc's agents changes what the model does
  and costs tool tokens, which is the user's call, not this run's.
- **Plug-in point:** `extractTasksRecords` read the latest TodoWrite; it was removed with the unread task-list
  projections on 2026-12-07 and is recovered with
  `git show a0fbf3b93:frontend/app/view/agents/transcriptprojection.ts` (its tests: the `extractTasks` block of
  `transcriptprojection.test.ts` at the same commit). It would carry each todo's `status` (`pending`,
  `in_progress`, `completed`) instead of `done`, and the layout would draw a turn's first TodoWrite step as one
  checklist holding that turn's latest list.
- **Revive when:** a transcript shows TodoWrite or TaskCreate calls (count them with a scan of
  `~/.claude/projects/*/*.jsonl` for `"name":"TodoWrite"`), or Arc decides to set `CLAUDE_CODE_ENABLE_TODO_TOOLS`
  for the agents it starts.

## Native heap-corruption crashes of wave-tauri.exe: waiting on upstream tao (deferred 2026-11-13)

**RESOLVED 2026-12-07, commit `03506a9dc`:** `src-tauri` moved to tauri 2.13.0 (tao 0.38.0, wry 0.58.2), which
ships the fix (tauri#15411). A snapshot dev app took 40 `Page.reload`s plus a 20-reload burst with no native exit,
and IPC (`get_init`, `plugin:app|version`) and a `tauri-plugin-http` fetch to wavesrv passed after every reload.
If the packaged app is ever seen to crash this way again, the patch notes below still apply.

The dev app's native exits (0xc0000374, 0xc0000005, 0xc000001d, 0xc000041d), mostly within seconds of a page
reload, are tauri-apps/tauri#15408. tao's Windows `EventLoopRunnerShared` is a non-atomic `Rc`, and Tauri
clones it off the main thread (`AppHandle`/`Webview` clones in async commands and the IPC protocol handler).
The refcount races, the runner is freed early and its memory reused. A reload fires a burst of
`tauri-plugin-http` IPC (every `fetchutil.ts` call), which is why reloads trigger it. A dump caught 0xc0000374
on a tokio worker in `tauri_plugin_http`'s fetch command. Release builds race the same way and only lack the
debug precondition check, so the packaged app can hit it too.

- **Why held:** the fix is upstream's. Patching tao in `src-tauri` (vendored or a fork) was declined.
- **Fix, proven 2026-11-13:** in tao 0.35.3 make `EventLoopRunnerShared` an `Arc`
  (`src/platform_impl/windows/event_loop/runner.rs`, and `Arc::new` in `event_loop.rs`), as tao PR #1290
  did (closed unmerged). A scratch crate cloning `EventLoopWindowTarget` on 8 threads x 200k rounds crashed
  5 of 5 runs on stock tao and passed 10 of 10 patched.
- **Revive when** tauri#15411 (or a successor) ships in a tauri/tao release: bump `src-tauri`, then reload
  a snapshot app 30+ times (`node scripts/cdp/snapshot-dev.mjs`, `Page.reload` over CDP) to confirm. Or
  revisit the patch if the packaged app is seen to crash.
- **Recovery:** the initiative note on chunk 37 of `effort:fdea6d43-219b-4cf2-b4ce-51758338103b`.

## `@@` agent tags in pi's prompt (deferred 2026-11-13)

**RESOLVED 2026-12-09, commit `dbca98b10`:** `pi/extensions/waveterm-mention.ts` runs the arc mod's own
`mention-core.ts`, which `wsh install-agent-hooks` writes beside it in `~/.pi/agent/extensions/waveterm-mention/`.
A live pi 1.5.2 session listed the project's agents on `@@`, filtered them by title, wrote the tag on Tab, and its
model answered with the tagged tab's id and `wsh agents send` command from the hidden context. One residual: pi
cannot tell the cockpit's input from the person typing in the terminal (both arrive as `interactive`), so unlike
Claude Code a tag sent from the cockpit's input is resolved too; enveloped agent messages and rpc or extension input
are not. A pi control stream that delivers the cockpit's input as extension input closes this gap by itself.

pi agents are listed by `wsh agents list` and can be messaged with `wsh agents send/read/wait`, so a Claude
Code session can tag one with `@@`. pi's own prompt has no `@@`: a pi session cannot tag another agent.

- **Why held:** the spec scopes `@@` to Claude Code for now.
- **Where it plugs in:** a pi extension under `pi/extensions/` that mirrors `claude/arc-mod/hooks/mention-core.ts`
  (typeahead rows from `wsh agents list --json --others`, the submitted tags resolved into context).
- **Revive when** a pi session needs to tag an agent.
- **Recovery:** `docs/superpowers/specs/2026-11-13-agent-mentions-design.md`.

## Collision guard for chats sharing one checkout (deferred 2026-11-03)

Collision guard (nateherkai/claude-code-mods, MIT) records the files each chat edits and asks before an
Edit or Write to a file another open chat edited in the last 30 minutes. It was parked as its own brainstorm
by `docs/superpowers/specs/2026-10-27-goalpost-guard-design.md`. Run workers each get a worktree, so only
interactive chats in one checkout can collide.

- **Why held:** measured over the main checkout's Claude Code transcripts from 2026-10-03 to 11-03 (1,424
  Edit/Write calls, 177 chats, worktree paths excluded): 31 edits hit a file another chat had edited in the
  previous 30 minutes, from 10 chat pairs on 5 days. 26 of the 31 were `scripts/cdp/scenarios.mjs`, which
  `085e43c8` split into one module per area.
- **Revive when** a collision on a file other than the scenario modules costs lost or clobbered work.
  Re-measure first: per Edit/Write `tool_use` in `~/.claude/projects/C--Users-kael02-IdeaProjects-waveterm/*.jsonl`
  (not sidechain), flag one whose `file_path` another `sessionId` edited within 30 minutes.
- **Plug-in point:** arc-mod's `tool.call` guard beside goalpost guard (`claude/arc-mod/`); Arc already knows
  every live agent's checkout, so the record could come from the cockpit rather than the mod's own file store.

## Brainstorm judge end to end, in a real brainstorm (deferred 2026-10-23)

The brainstorm judge (`docs/superpowers/specs/2026-10-23-unbiased-approach-questions-design.md`,
`docs/agents/brainstorm.md` "How Arc runs the judge") launches a one-shot claude + Opus session that weighs
an approach question's list. No test or scenario runs a live judge in a real brainstorm.

- **Done once by hand, claude only:** run 2d30d871 (10-28) passed steps 1-5 below with claude as the
  brainstorming agent; its one defect, the Usage list showing a judge session with no role, is fixed in
  17759a7c. A scan of 35 judge transcripts (10-26 to 11-03) found none reading `.superpowers/` (spec D3).
  Pi as the brainstorming agent was never run; on 11-03 the user settled for claude only.

- **Why:** a live judge costs a real session and about a minute, and its options differ on every run, so no
  CDP scenario can assert on them. The judge's path is proved in pieces instead.
- **What stands in for it:**
  - `go test ./pkg/brainstormcheck -run Judge`: the prompt Arc builds from a file, the result check and
    the shape it writes, the result path, the lines.
  - `go test ./pkg/wshrpc/wshserver -run 'BrainstormJudge|ResumeBrainstormSessions'`: the handler's
    refusals, the fixed route, delivery of both lines and the startup re-arm, with the launch stubbed.
  - `task verify:ui -- brainstorm-judged-question brainstorm-judge-tree`: the pane's judged and failed
    question and the nested tree row, with the scenario playing the agent and the server.
- **Steps for a person, once per harness (claude, then pi as the brainstorming agent):**
  1. In the dev app, start an agent on a scratch project and brainstorm something until it asks how to
     build a part.
  2. Expect `approaches` in the file with at least five entries and facts, no `options` or `read`, and
     the pane reading "The judge is weighing N approaches." with the judge's tab nested as "Judge" under
     the agent.
  3. When the judge ends, expect `judge.json` in the topic folder, the line `brainstorm: judged <path>`
     in the agent, then the question with "Judge's read", "Judge's pick", the work line and the dropped
     list. Check that the agent copied the file with a script rather than retyping it.
  4. Type "double check": expect a fresh judge with the line, and the earlier options kept until the new
     result lands.
  5. Check usage counts the run under `brainstorm-judge`, that `wsh runs list` shows no run for it, and
     that the judge's transcript shows no read of `.superpowers/` (spec D3; if it does, move the judge
     to a clean worktree or a deny rule).
- **Revive when:** the judge's prompt or result check changes, or a judge is seen to hang, fail its
  check, or return options the agent then retypes.

Nothing was built for this beyond the tests above, so there is nothing to recover from git.

## Builder check end to end, with a real reviewer (deferred 2026-10-22)

The brainstorm builder check (`docs/superpowers/specs/2026-10-22-brainstorm-builder-check-reviewer-design.md`,
`docs/agents/brainstorm.md` "How Arc runs the builder check") launches a one-shot reviewer session. No test
or scenario runs it with a real claude or pi reviewer.

- **Why:** a real reviewer costs a whole session and several minutes, and the model's questions differ on
  every run, so no CDP scenario can assert on them. The reviewer path is proved in pieces instead.
- **What stands in for it:**
  - `go test ./pkg/brainstormcheck` (`Decide`, the prompt fill, the report path, the delivery line).
  - `go test ./pkg/wshrpc/wshserver -run 'BrainstormCheck|BuilderCheck'`: the handler's refusals, the route
    chain, the watcher delivering, failing and re-arming at startup, with the launch stubbed.
  - `go test ./pkg/orchestrate -run 'StageSession|JudgingSession'`: the launcher the check shares with the
    plan reviewer and final verifier.
  - `task verify:ui -- brainstorm-builder-check`: the pane's pending, result, failed and Try again states,
    with the scenario playing the server by setting the tab meta.
- **Steps for a person, once per harness (claude, then pi):**
  1. In the dev app, start an agent on a scratch project and brainstorm something small to `done`, every
     part confirmed.
  2. Press Check with a builder. Expect the pane to read "A builder is reading the design.", Check
     unavailable, and the reviewer's tab in the roster as a solo session with no run row.
  3. When the reviewer ends, expect `builder-check.md` in the topic folder, the line `brainstorm: builder
     questions <path>` in the agent, then `check` filled in the file and the questions in the pane.
  4. Repeat with the route set to a pi reviewer in the run settings, and once with a bad route to see the
     failed card and Try again.
  5. Check usage counts the run under `builder-check`, and that `wsh runs list` shows no run for it.
- **Revive when:** the reviewer's prompt or the route chain changes, or a check is seen to hang or return
  nothing on a real project.

Nothing was built for this beyond the tests above, so there is nothing to recover from git.

## Declined 2026-10-16 — held for weeks with no trigger

Each was held on a revive condition that never fired. Nothing here is to be resurfaced without new evidence;
the full design notes are in `git show db067efe:docs/deferred.md` under the entry named.

- **Cockpit focus remnants** (entry "Cockpit focus — deferred until evidence"): relationship annotation
  (mocked up and declined as noise 2026-10-08), companion split, time correlation, drag courier. Focus
  itself was removed 2026-10-06; peek covers side-by-side reading. Focus frontend:
  `git show 43d8365a:frontend/app/view/agents/focusstore.ts` (siblings `focusswitcher.tsx`, `focusscope.ts`,
  `focusbanner.tsx`, `focussubject.ts`, `focusfor.ts`).
- **Pet courier gestures and higher acting tiers** (entry "Jarvis pet — 2D creature"). Gatekeeper is
  declined, so the tiers have nothing to act through; the courier only made sense with the drag courier.
  Do not re-add the two top pet corners (`PET_CORNERS`): they sat on the surface heading band.
- **Resource linking beyond navigation** (Related Work, the Work Trail strip, structured refs, file/diff/commit
  targets, a shared action builder, unifying the attachment oref namespace). The spec's "Deferred until
  evidence" section keeps each settled decision:
  `docs/superpowers/specs/2026-09-15-cross-surface-resource-linking-design.md`. The **session target** in
  `openTarget` stays held below.
- **Cross-surface Back history, its context strip, and a Space filter on the Brief.** Built and unit-tested,
  never merged; parked as `09e86573` on branch `feat/surface-integration` — keep the branch as the recovery
  point. Navigation: `git show 09e86573:frontend/app/cockpit/surfacenavigation.ts`; the callers' wiring is
  `git diff eb5a3654 09e86573 -- frontend`. Back needs its own chord: Code owns `Alt+ArrowLeft/Right`.
- **Diff surface repository actions** (checkout, cherry-pick, revert from the Diff surface). Agents do the
  git writes; the surface stays read-only. The deleted revert plumbing, with tests:
  `git show 553658ba:pkg/gitinfo/gitinfo.go`, `pkg/gitinfo/gitinfo_test.go`, `pkg/wshrpc/wshrpctypes_projects.go`,
  `pkg/wshrpc/wshserver/wshserver_projects.go`, `frontend/app/view/agents/gitdiff.ts`, then `task generate`.
- **Diff surface hiding whitespace-only files.** Shift+W (`files:toggle-whitespace`) covers reading through a
  reformat. If ever built, it needs one `--numstat` / `--numstat -w` read in `gitinfo.Changes` deciding both
  the list and its counts; two reads contradict each other.
- **Lead-authored task routing, Phase 4** (the cost/outcome measurement gate). Opus stays the default worker
  (2026-09-29 A/B), so cheap-first routing waste cannot bite. Roadmap:
  `docs/superpowers/briefs/2026-08-19-lead-authored-task-routing-roadmap.md` §"Phase 4".
- **Jarvis U2 Tasks editing** (in-Wave `## Notes` editing, a decision supersede UI over the existing
  `SupersedeDecision`, manual dossier creation, live push) and **U3 graph** follow-ups (search/filter, a read
  rail, cross-surface nav out of a node, whole-vault attribution, calibrating the PLACEHOLDER edge/node
  constants in `jarvisgraphderive.ts`). Dossiers are still written, but neither was asked for since July.

## Memory hygiene: what the first version leaves out (deferred 2026-10-14)

Memory hygiene (`docs/superpowers/specs/2026-10-13-memory-hygiene-design.md`, `pkg/memhygiene`) checks
Claude Code's auto memory only. Three pieces of the spec's design were left out:

- **Pi and Codex memory** (`~/.pi/agent/memory`, `~/.codex/memories`).
  - **Why:** the same model would apply, but each harness has its own folders and its own loader, and Claude
    Code's index is the one whose size notice keeps firing.
  - **Revive when** a Pi or Codex memory index nears its harness's load limit, or a session is seen pruning
    one. Discovery, the index limits and the apply targets are the parts that change; the judge, the merge
    and the store carry over.
- **Merges across batches.** The judge sees the whole index, but a merge can name only memories in its own
  batch of up to 60 KB of bodies.
  - **Why:** related entries sit next to each other in index order, so they mostly share a batch. Merging
    across batches would need a second pass over every batch's bodies.
  - **Revive when** a check's proposals leave two memories that say one thing in different batches, seen
    on a real project.
- **A numeric retention score, and least-recently-read ordering when an index is over budget** (LRU, LFU,
  TTL as eviction rules).
  - **Why:** read counts miss most use, because the index line loads in every session. Recency alone would
    evict rules whose index line does the work.
  - **Revive if** a few weekly checks show the judge's proposals don't keep the indexes under budget.

Nothing was built for these, so there is nothing to recover from git.

## Radar (retired 2026-10-21)

- **Retired:** the Radar surface and everything behind it: the fix-sibling audit scan (`pkg/reporadar`), its
  findings and investigation runs, the audit kinds (sibling, introduced, hotspot), the Radar route settings, the
  `g r` chord, the peek view for a finding and the `radarreport:` address. This
  replaces the earlier Radar entries here: the held security-review and missing-test-coverage audit kinds
  (2026-10-13, with their probe prompts) and the metadata collectors and clustering pipeline (2026-10-06).
- **Why:** measured 2026-10-21 against the packaged store and git. 26 scans from 2026-07-13 to 2026-10-15,
  every one started by hand, none from Jul 30 to Sep 14; the newest waveterm report's 7 open findings (6 low)
  were never triaged. The fix-sibling pipeline (since 10-06) fed 7 investigation runs: 2 real fixes
  (`9db5359f`, and `3759a483` from run `22fdbe4c`), 4 that found nothing left to fix, and 1 re-run of an
  already fixed finding. The six October scans cost about 14.5M tokens, cache reads excluded. It was about 10.9k
  lines (2.7k in `pkg/reporadar` without tests), and 123 commits mention Radar, 21 of them since 10-06. On
  2026-10-08 the findings were already judged not good or stable enough to integrate elsewhere.
- **Revive when** a fix-sibling check is wanted again. Prefer a post-`fix:` agent step that reads the code for
  the same bug at sibling sites over a surface (design: `docs/superpowers/specs/2026-10-06-radar-fix-sibling-audit-design.md`).
- **Recover** with `git show b6fa1229:<path>`, the last commit with Radar in it: `pkg/reporadar/` (with each
  `_test.go`), the frontend `radar*` files under `frontend/app/view/agents/` and `frontend/app/view/jarvis/peek/`,
  and the audit prompts in `pkg/reporadar/audit.go` and `pkg/reporadar/kinds.go`. The retired metadata collectors
  are older still: `git show 78fe087a:pkg/reporadar/<file>`, where `<file>` is one of `collect.go`,
  `collect_config.go`, `collect_dependency.go`, `collect_git.go`, `collect_runs.go`, `collect_structure.go`,
  `collect_transcript.go`, `modes.go`, `prepare.go`, `security.go`, `synth.go`, `validate.go` (each with its
  `_test.go`), or the old `scan.go`, `lifecycle.go` and `types.go` they plugged into. The held security and
  test-coverage probe prompts are in the text this entry replaced: `git show dd32f48d:docs/deferred.md`.

## Sessions "All activity" feed rows peeking a run, agent or initiative (deferred 2026-10-01)

- **Deferred:** the peek gesture on the Sessions "All activity" feed, where `Main.dc.html` in the cockpit-peek mockup
  shows each row peeking a run, agent or initiative.
- **Why:** those rows link sessions today, not runs, and giving them targets was scoped out of the cockpit-peek run.
  The gesture is demonstrated on the Brief's run rows instead (CDP scenario `peek-ctrl-click`). No feed-row-to-target
  mapping was built.
- **Revive when** the feed rows carry a target (a run oref, an agent tab id or an effort id). Wire each row through
  `openOrPeek` in `frontend/app/view/jarvis/openref.ts`, the way the Brief's `openLine` does, and mark it `data-peek`.
  Nothing was built for this, so there is nothing to recover from git.

## Terminal file drop pastes the file's path (deferred 2026-09-30, declined 2026-10-21)

- **Declined 2026-10-21**, with drag-drop onto the New run goal: the user never drops files, they paste. The
  terminal's `pasteHandler` already saves a pasted image to a temp file and types its path, and the goal takes
  pasted files. The cost was lower than noted below: no surface uses HTML5 drag-and-drop (the pet drags by
  pointer events), so flipping `dragDropEnabled` would mainly need a live check of text drags in inputs.
- **Deferred:** dropping a file onto a terminal to paste its quoted path. The Electron build read the path with
  `webUtils.getPathForFile`; the Tauri port stubbed that to return `""`, so the drop handler never pasted anything.
  The stub and the handler are gone; `termwrap.ts` now only swallows the drop so the webview doesn't navigate to the file.
- **Why:** a webview `File` carries no path. Tauri's native drag-drop event does, but it needs `dragDropEnabled: true`
  on the window (`src-tauri/tauri.conf.json`), which takes HTML5 drag-and-drop away from every surface.
- **Revive when** file drops onto a terminal are wanted: listen to `getCurrentWebview().onDragDropEvent` and hit-test the
  drop position against the terminal, which needs that flag flipped and every HTML5 drag target re-checked. The old
  handler: `git show a4b5bd4f:frontend/app/view/term/termwrap.ts` (`dropHandler`).

## Final stage: a verifier's verdict held during Checking is not persisted (declined 2026-09-30)

- **Declined:** persisting the verdict of a final verifier that finishes before the stage's Check and Final
  commands. It lives in `finalRuns.verdicts` (`pkg/orchestrate/final.go`), so a wavesrv restart in that window
  loses it, and the next tick restarts the commands and replaces the verifier.
- **Why:** the commands restart anyway and take longer (the Final command is bounded at 30 min, and every final
  verifier since `0c1e4523` gave its verdict in 0.7 to 2.6 min), so the respawned verifier costs one session's
  tokens and no wall-clock. Persisting needs a `FinalStage` field and restart handling for a window no run has been
  seen to hit.
- **Revive when** a run's history shows a final verifier replaced after a restart, or restarts during Checking
  become routine (auto-update mid-run, for example).

## Run recovery after a restart — New Agent sessions (deferred 2026-09-30)

- **Deferred:** stopping a New Agent session (a block with no `agent:runid`) from replaying its launch prompt
  when its tab remounts after a restart. `shouldRelaunchWorker`
  (`frontend/app/view/agents/session-models/agentresumestore.ts`) still relaunches every such block.
- **Why:** a transcript scan on 2026-09-30 (798 claude and 353 pi sessions) found no session that re-ran its
  launch prompt after a restart: resume-on-reopen bakes `--resume`/`--session` into the block's `cmd:args`
  once the session reports its transcript.
- **Revive when** a session is seen re-running its prompt after a restart. The gate to change is
  `shouldRelaunchWorker`; nothing was built for this, so there is nothing to recover from git.

## Work on an initiative — "Save place and close" (deferred 2026-09-29)

Work on (the Brief's initiative row, `w`, and the palette's ctrl+enter) starts an agent with "where are
we" and points it at the initiative's newest note, and sends you to the agent already open on it instead
of starting a second one. What it does **not** do is capture where a session was when it closes.

- **Deferred:** the close dialog (header ✕, tree "Close agent", double ctrl+c — all `confirmCloseSession`)
  offering **Save place and close** for a session linked to an initiative. Arc would type a "record where
  we are as one left-off note" prompt into the agent, wait for a note from that session with a new
  `--left-off` flag on `wsh effort chunk note`, then close the tab; ctrl+c in the dialog closes without saving.
- **Why:** agents already write where they are. Since note authorship shipped (2026-09-23), 23 sessions
  wrote 185 notes to initiatives, including explicit "END-OF-DAY STATE (resume here)" notes, so the newest
  note is usually the resume point. Losing mid-conversation state ("I was at question 10+") showed up once
  in 30 days of transcripts. Saving costs a turn on every close, and a full cache write when the session
  has sat idle past the cache TTL — the cost that ruled out resuming the last session instead.
- **Revive when** losing a session's place recurs. It plugs in on top of what shipped: the link is the
  tab's `session:effort`, and `confirmCloseSession` (`frontend/app/view/agents/agentactions.ts`) is the one
  place to add the option. The design was a local `.dc.html` canvas and was never committed, so there is
  nothing to recover from git; the steps above are the whole design.

## Composer attachments on a steer (2026-09-18, goal half shipped 2026-10-12)

`composerattachments.ts` and `attachmenttray.tsx` are mounted by `newruncontrol.tsx` for the New run goal.
Still deferred: WSL path translation (drag-drop onto the goal was declined 2026-10-21, see the terminal file drop entry). The Steer half (attachments in
`RunComposer`, `frontend/app/view/jarvis/briefcomposer.tsx`) was declined 2026-10-21: the user does not
attach files to a steer. Nothing was built for it, so there is nothing to recover.

## Session target in `openTarget` (2026-09-17)

The one held item of the resource-linking spec's deferrals (the rest are declined above): a session target
kind, so a Usage session page gets an open button the way a run page does. A new target kind is a union
member in `frontend/app/view/jarvis/address.ts`, a landing in `openref.ts`, and a row in `openref.test.ts`.
Revive when opening a session from Usage is wanted.

## Codex and opencode run workers (2026-09-14)

The orchestrator redesign (`docs/superpowers/specs/2026-09-14-orchestrator-redesign-design.md` §8) scopes
run workers, both leads and task workers, to Claude Code and pi, the two harnesses the owner uses. Consults
still run on codex; only the unattended run path lost them.

- **What was removed:** `RunWorkerCapable` false for codex and opencode (`pkg/harness/catalog.go`); their arms
  of `RunWorkerSpecFor` (`pkg/jarvis/runexec.go`); the codex entry in `livenessRuntimes`
  (`pkg/orchestrate/liveness.go`); their route-table rows and `codexSafe` (`pkg/runroute/runroute.go`).
- **Recovery:** `git show adfcbebc:<path>` for each of `pkg/jarvis/runexec.go`, `pkg/orchestrate/liveness.go`,
  `pkg/runroute/runroute.go`, `pkg/harness/catalog.go` and their `_test.go`.
- **Where to pick it up:** re-add the adapter arm, the route validation (a model namespace check) and the
  `RunWorkerCapable` flag together; a runtime needs all three to dispatch, plus the redesign's per-harness
  pieces (wake, compaction rules, ask delivery) before it can lead. codex also needs its `livenessRuntimes`
  entry back.

## OpenCode in the harness catalog (2026-10-13)

OpenCode leaves the harness catalog: no Setup row, no instruction or skill sync into `~/.config/opencode`,
and no consults. It had 0 sessions in the 7 days measured; Codex had 9 and stays. Launching an OpenCode
agent tab, its status plugin and its transcripts were left in place.

**Runtime support removed too, 2026-12-09, commit `3fced5387`:** launching an OpenCode agent tab, the status plugin
(`cmd/wsh/cmd/opencode-plugin.js`, now deleted from `~/.config/opencode/plugins` on each launch), the
`agent-hook --agent/--shadow/--state` flags, the transcript projector, session and usage scanning, and the
OpenCode branches of the runtime maps, launch flags, resume and brand chrome (label, color, logo). Stored
data naming `opencode` (an old agent tab, a saved route, kept usage rows) falls back the way an unknown
runtime does. Pricing for pi's `opencode-go` models stays: that is a pi provider, not the runtime.

- **Recovery:** `git show 51b0213a:<path>` for `pkg/harness/catalog.go`, `pkg/consult/consult.go`,
  `pkg/consult/consult_test.go`, `pkg/runroute/catalog.go`, `pkg/runroute/catalog_test.go`. The runtime
  support: `git show 3fced5387^:<path>`, e.g. `cmd/wsh/cmd/opencode-plugin.js`,
  `frontend/app/view/agents/opencodetranscriptprojection.ts`, `pkg/agentsessions/agentsessions.go`,
  `pkg/usagestats/usagestats.go`.

## Channel data-model scaling — what Phase 3 left behind (2026-10-06)

Phase 3 (Contract) shipped 2026-10-06: a channel row is metadata, and messages and runs live only in
`db_channelmessage` / `db_run` (spec `docs/superpowers/specs/2026-07-21-channel-data-model-scaling-design.md`).

- **A reader that crosses channels sees only each channel's newest 500 messages**
  (`wstore.DefaultChannelMessageLimit`). The needs-you count and a record's fleet read `channelMessagesAtom`,
  one `GetChannelMessages` window per channel, so a dispatch or an answered-ask card older than the window
  drops out. Not built: a query by ref (`GetMessagesByRef` is the server half). On 2026-10-06 the packaged
  store held 110 messages across 9 channels. Build it when a channel nears 500 messages.
- **A store still below migration `000023`** runs it and `000024` (which drops `db_channel_precontract`)
  before the strip pass, so it keeps no copy: back its `waveterm.db` up by hand first.
- **Whole-list reads left as they were:** the active channel re-reads its message window (newest 500) on
  every channel version bump, and the palette (`palette-data.ts`) and a channel peek (`openref.ts`) read a
  whole run list when opened. The run list itself answers a bump incrementally (`GetChannelRunChanges`).
  Revisit either on a measured cost.

## Jarvis continuity: a per-task resume card (2026-07-24)

`jarviscontinuity` writes a dossier's narrative at each rest boundary, and the pet peeks only the newest one
(`GetLatestResumeCommand`). A per-task resume card consuming `Resume` (`pkg/jarviscontinuity/continuity.go`)
is held for an ambient surface that wants it. PLACEHOLDER tuning left as is: the rest-state set
`{awaiting-review, blocked, done}` (`IsRestState`) and `continuityCaptureTimeout = 90s`
(`pkg/wshrpc/wshserver/wshserver_runs.go`).

## Arc Environment capability — declined (2026-07-16)

An agent-aware local dev-environment manager (discover services from project manifests, launch and observe
them in dependency order, let agents share them), decided against before any implementation.
**To revive:** `git show 4e80bf4f:docs/environment-roadmap.md` restores the full design and its 6-phase plan.

## Usage surface (2026-06-26)

- **Plan-tier badge — deferred, source exists.** `~/.claude/.credentials.json` → `claudeAiOauth` carries
  `subscriptionType` (`max`, already read as an account's `Plan` in `pkg/jarvis/claudeaccount.go`) and
  `rateLimitTier` (`default_claude_max_5x`, undocumented format, so fall back to the plan on an unknown
  value). Deferred because a single known account gains little from it.
- **Permanent limitations:** no rate-limit token *cap* (the 5h/weekly `%` is Anthropic's opaque number, so
  the used-token count has no denominator); no Codex window bars (OpenAI has no 5h/weekly window); pricing
  matches by family, so a historical Opus transcript is priced at the current tier.

## Diff surface — narrow-window cascade (2026-08-03)

The list column (history over the selected commit's files, since 2026-11-16) folds to a 44px rail where its
narrowest would push the diff under 640px (`HISTORY_COLLAPSE_PX` in `difflayout.ts`; first a fixed 1280px,
`19d324e5`). The rest of the mockup's cascade stays
declined (author-column drop, three-lane graph, history drawer, a second row density; `historypane.tsx`
keeps `ROW_H = 34`). Revive only on a narrow-window user.

## The memory subsystem and the Jarvis recall arm, removed (2026-09-22/23)

Measured before removal: note **bodies** were opened in 5.3% of 416 Claude Code sessions, and Pi was
write-only; the behaviour came from the one-line `MEMORY.md` index entries. Of 89 runs with a proactive
evaluation 14 hit and one was useful; attribution layer 4 produced 0 of 352 edges. Memory hygiene
(`pkg/memhygiene`) keeps the index small and does not revive recall.

**Revive only on evidence that note bodies, not index lines, change an agent's behaviour.**

- **Recovery:** memory, `git show f5e2179a:pkg/memvault/memvault.go` (any path; the surface is
  `frontend/app/view/agents/vaultsurface.tsx`). Recall arm, `git log --diff-filter=D --oneline -- pkg/jarvisrecall
  pkg/jarvisproactive pkg/jarvisembed` names the deleting commit, then `git show <commit>^:<path>`; the table
  comes back with `db/migrations-wstore/000020_drop_jarvisconversation.down.sql`. The deleted notes are in the
  vault repo: `git -C ~/IdeaProjects/obsidian_vault show 41047c4:memory/<name>.md`.
- **Kept:** `pkg/memroots`, `pkg/wavevault`, `pkg/agentsync`, the resume narrative (`jarviscontinuity`), the
  ledger, attribution L1–3, and OpenRouter as the headless runtime (key in `jarvis_embedapikey`, set from
  Settings → Headless AI).
- **Self-healing cleanup that must stay:** the `agent-memory-*` forms stay in `isManagedCommand`'s allowlist so
  a stale hook is recognized and pruned, and `install-agent-hooks` deletes a leftover
  `~/.pi/agent/extensions/waveterm-memory.ts`.

## Code peek: a stranded peek band after xterm disposes the marker (2026-11-06)

When xterm disposes the peek's marker itself (a scrollback trim or a clear), it disposes the band decoration
after the marker, so the band can be left in xterm's decoration list. The marker's `onDispose` in
`frontend/app/view/code/codepeekhost.tsx` closes the peek; the band stays until xterm's own order catches up.
Rare and xterm-internal; never seen in use. Moved out of `effort:3f309f6d-eecd-4142-b0c8-9ffd0a5d642b`
(Code peek: open issues), archived 2026-11-06.

**Revive when a highlighted line band is seen with no peek open,** after a long scroll or a `clear`.
Nothing was built, so there is nothing to recover.

## Agent edits: a blank edits chip after `commit-tree` Permission denied (2026-11-20)

`agentedits.BuildCommits` (`pkg/agentedits/commits.go`) once failed on Windows with `commit-tree: unable to write
.git/objects/... Permission denied` while builds for a repo and its worktree ran at once, so a card's edits chip
stayed blank until its next refresh. Seen once in 2576 logged builds (dev 1/854, packaged 0/1722). 1920 stress
builds (16 parallel identical BuildCommits over a repo and its worktree, with and without open `cat-file`
readers) never reproduced it, so no fix could be verified. Found by the CDP sweep,
`effort:6df1a7ca-932a-463b-b5c4-abf60765aef5` step 5.

**Revive when it recurs:** take the `waveapp.log` line (the object path and which tree built it) and what else
was touching that repo's `.git/objects` (an antivirus scan, an agent's own git, a second build). Nothing was
built, so there is nothing to recover.
