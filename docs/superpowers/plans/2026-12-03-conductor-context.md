# Conductor context: a bounded compaction

**Spec:** `docs/superpowers/specs/2026-12-03-conductor-context-design.md`
**Verify:** `node scripts/verify.mjs ./pkg/conductor/... ./pkg/agentworker/... ./pkg/wshrpc/... ./cmd/wsh/...`
**Check:** `go vet ./pkg/conductor/... ./pkg/agentworker/... ./pkg/wshrpc/... ./cmd/wsh/...`

No Final line: nothing here renders UI.

Decisions beyond the design, with why:

1. **Re-grounding is a managed SessionStart(compact) hook**, `wsh effort reground --inject`, beside the lead's
   `jarvis dag rules --inject`, backed by a new RPC whose text `pkg/conductor` composes. Why: a hook fires on
   every compaction (Arc's, typed or auto), adds no turn, and lands before the next prompt. Typing the opening
   with the next lines would miss any compaction Arc didn't send.
2. **The bounded re-read is `wsh effort show <effort> --brief`**: every chunk with its status, and only the
   latest note of each open chunk (pending, active, blocked). Its header also prints the autonomy state,
   landing, branch/worktree and kickoff path, so one command re-reads. The skill moves every re-read (resume,
   compaction, `restarted`, `resumed`) to `--brief`, and keeps the full `show` for the final report only.
3. **Cache TTL: the thresholds also apply when Arc resumes a stopped conductor.** A conductor runs on the 5-minute
   prompt cache, and Arc stops it once it has sat idle past that, so a run's outcome almost always finds it stopped.
   Today the resume path types the lines without checking the share, so the chunk-boundary compaction would
   almost never fire. Now a stopped conductor at or above the threshold resumes into a compaction, and its lines
   go in after the compaction ends. Why: a resume past the TTL already pays an uncached read of the whole context.
   Compacting then costs that one read, and every later turn reads the small context. Since decision 11 the
   conductor runs on the 1h cache, and the resume-path compaction still applies: a resume now comes after the 1h
   idle stop, when the 1h cache has also expired. Not built: compacting while the cache is still warm, before the
   idle stop. That saves about one uncached read per chunk, but it needs a new trigger the spec doesn't name. The
   spec tunes this from transcript measurement, so it waits for that.
4. **Arc compacts only claude conductors.** A pi conductor gets no compaction, re-grounding or fresh session from
   Arc. It keeps pi's own compaction, as the spec's non-goal says.
5. **"Handed off" is `Autonomy.Kickoff != ""`**, the same mark `launchPrompt` reads. Before it, Arc never
   compacts and the re-grounding text is empty.
6. **One constant for 30%**: it is both the chunk-boundary threshold and the fresh-session bar, as decision 4
   ties them.
7. **The fresh-session check reads the first context share reported in the first turn after the compaction
   ended.** Why: a report from inside that turn surely reflects the compacted context. A status-line refresh in
   the moment right after `/compact` might not. The fresh session starts at the next delivery of owed lines and
   carries them, whether the conductor is at its prompt or stopped. Why: a fresh start never runs a turn with
   nothing to do, and a stopped conductor pays no extra cache for it. It reuses the tab through a new
   `agentworker.RestartSession`.
8. **The share and the fresh-start hold live in memory** (`sessionState`), like today's share. After an Arc restart
   the share is unknown until the first report, so a stopped conductor resumes without compacting. That is
   acceptable: the first boundary after that report compacts.
9. **A restart absorbs the replaced process's exit.** The exit hook runs asynchronously, and `onAgentExit`
   disarms any armed conductor block, so a late exit of the old process would kill the fresh session.
   `RestartSession` holds `lifeMu` from the stop through the re-arm, and marks the block to absorb one exit.
   That exit can then only run after the re-arm, and `onAgentExit` takes the mark and returns. Why: it is
   deterministic, needs no wait on the hook, and leaves a later exit of the new session disarming as it does
   today.
10. **One owner for "handed-off claude conductor".** Task 2 defines
   `handedOffClaude(a *waveobj.EffortAutonomy) bool` (`Kickoff != ""`, and `Harness` is "" or "claude"). Tasks 3
   and 4 use it, so Task 3 waits for Task 2.
11. **The conductor runs on the 1h prompt cache, and Arc stops an idle conductor after 1h, not 5m** (the spec's
   Deviations; the owner's decision of 2026-12-03). Why: a conductor mostly waits on runs that outlast 5m, so each
   wake re-wrote its whole context, while a wake within the hour now reads the cache; the idle stop moves with the
   cache so a warm cache isn't thrown away. Workers keep the 5m cache and idle stop, and a conductor started
   before the change takes the 1h cache at its next resume or fresh session.

### Task 1: Bounded initiative view for the conductor's re-read
**Depends on:** none
**Files:** `cmd/wsh/cmd/wshcmd-effort.go`, `cmd/wsh/cmd/wshcmd-effort_test.go`, `skills/conductor/SKILL.md`, `cmd/wsh/cmd/claude-mod/skills/conductor/SKILL.md`

Add `--brief` to `wsh effort show` (header decision 2). Update the conductor skill: re-read with `--brief` on
resume, after a compaction, and on `initiative: restarted` and `initiative: resumed`. The full `wsh effort show`
is for writing the final report. A compaction keeps only the initiative, the kickoff path, the runs and workers in
flight, and the turn in progress. Run `task sync:claudemod` and commit the conductor skill copy.

- With `--brief`, each chunk prints its status line. An open chunk (pending, active, blocked) prints only its newest note. Done, skipped and deferred chunks print no notes.
- The `--brief` header prints the autonomy state, landing, branch, worktree and kickoff path when the initiative has an autonomy record.
- Plain `show` and `--json` output are unchanged.

### Task 2: Re-ground the conductor after every compaction
**Depends on:** none
**Files:** `pkg/conductor/reground.go`, `pkg/conductor/reground_test.go`, `pkg/wshrpc/wshrpctypes_effort.go`, `pkg/wshrpc/wshserver/wshserver_effortauto.go`, `pkg/wshrpc/wshserver/wshserver_effortauto_test.go`, `pkg/wshrpc/wshclient/wshclient.go`, `frontend/app/store/wshclientapi.ts`, `frontend/types/gotypes.d.ts`, `cmd/wsh/cmd/wshcmd-effortreground.go`, `cmd/wsh/cmd/wshcmd-installhooks.go`, `cmd/wsh/cmd/wshcmd-installhooks_test.go`

Header decision 1. Add a new RPC, `EffortRegroundCommand` (`CommandEffortRegroundData{BlockORef}` returning
`{Text}`), and run `task generate`. Add the hidden `wsh effort reground [--inject]`, silent and successful
everywhere, which wraps the text with `sessionStartPayload`. Add the managed hook
`{Event: "SessionStart", Matcher: "compact", Args: "effort reground --inject", Timeout: 15}`, recognized by
`isManagedCommand`.
**Interfaces:** `conductor.Reground(ctx, blockORef string) string`; `handedOffClaude(a *waveobj.EffortAutonomy) bool` in `reground.go` (header decision 10; Tasks 3 and 4 use it); `conductor.identityLine(e *waveobj.Effort) string` (the "You are the conductor of …" line, which Task 4 reuses in `launchPrompt`).

- For the agent block of a handed-off claude conductor, the text names the initiative's title and oid and the kickoff file's path. It says the conductor works by `arc:conductor`, and to re-read `wsh effort show <oid> --brief` and the kickoff file before its next call.
- The text is empty in each of these cases: a block that isn't a conductor's own (its workers' blocks included), a conductor still in the kickoff, a pi conductor, and an initiative that's gone.
- `install-agent-hooks` writes the new hook, and a second merge doesn't duplicate it.

### Task 3: Bounded compaction at the new thresholds, on live and resumed sessions
**Depends on:** Task 2 (uses `handedOffClaude`)
**Files:** `pkg/conductor/deliver.go`, `pkg/conductor/session.go`, `pkg/conductor/deliver_test.go`, `pkg/conductor/session_test.go`

Spec decisions 1 and 2, plus header decisions 3, 4 and 5. Rewrite the compaction instructions to keep only the
initiative, the kickoff file's path, the runs and workers in flight (their ids and chunks) and the turn in
progress. They drop the chunk plan, the chunk states, the call log, tool output, code bodies and reports already
acted on. The `deliver_test.go` conductor fixture seeds no `Kickoff` today, so it gains one: the existing
compaction cases must keep compacting.
**Interfaces:** `compactAtBoundaryPct = 30` (Task 4 uses it as the fresh-session bar), `compactAnyPct = 40`.

- A handed-off claude conductor at its prompt compacts before its lines when a boundary line (a run landed or held) is owed at 30% or more. At any prompt it compacts at 40% or more. Below those, its lines are typed directly.
- A stopped handed-off claude conductor at the same thresholds resumes into a compaction, not into its lines. Its lines are typed only after the compaction ends. The resume's own status reports don't count as that end.
- A conductor in the kickoff never compacts, and neither does a pi conductor, at any share.

### Task 4: A fresh session when a compaction stops freeing room
**Depends on:** Task 2 (uses `identityLine`), Task 3
**Files:** `pkg/agentworker/resume.go`, `pkg/agentworker/resume_test.go`, `pkg/agentworker/lifecycle.go`, `pkg/agentworker/lifecycle_test.go`, `pkg/conductor/conductor.go`, `pkg/conductor/conductor_test.go`, `pkg/conductor/deliver.go`, `pkg/conductor/session.go`, `pkg/conductor/deliver_test.go`, `pkg/conductor/session_test.go`, `docs/reference/architecture.md`

Spec decision 4, plus header decisions 6, 7, 8 and 9. The fresh session's launch prompt says the kickoff is done and
the previous session was ended to free context. It says to treat this start as `initiative: restarted`, then
gives the owed lines. Update the Conductor entry in `docs/reference/architecture.md` to cover the thresholds,
the resume-path compaction, the re-grounding hook and the fresh session.
**Interfaces:** `agentworker.RestartSession(ctx context.Context, tabId, prompt string) error`. It ends the tab's running process if there is one, then starts a new session (new session id, the first start's base args, through memory admission) in the same tab and block, with `prompt` as the first message.

- After a compaction, the first share reported in the next turn is checked. At 30% or more, the next delivery of owed lines (at the prompt or to a stopped conductor) starts a fresh session in the same tab, carrying those lines, and drops them from Pending.
- After a fresh start, a compaction that still leaves the share at 30% or more starts no other fresh session and logs that it held back. Compactions continue at the thresholds, and a compaction that brings the share below 30% lifts the hold.
- No fresh session happens during the kickoff or for a pi conductor.
- `RestartSession` on a stopped tab, and on a running one, leaves one process running a new session id with the prompt as its message.
- A late exit of the replaced process leaves the new session armed and running. The new session's own later exit still disarms the block.
