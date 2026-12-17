# Open issues — consolidated backlog

**This file is the single "what's left" list.** `docs/deferred.md` holds the why; this file holds the
what. New deferrals get their full entry appended to `docs/deferred.md`, then a one-line row here.

Pruned 2026-10-05: every row was re-checked against git and the closed ones removed (the shipped
orchestrator rows F11–F26, the closed scans, the Jarvis Brief B5 table, the recall-arm held items).
Recover the pre-prune list with `git show c99f2041:docs/open-issues.md`. The orchestrator flaw history
(F1–F21) stays in `docs/orchestrator-redesign-flaws.md`; F22–F26, found live 2026-09-05, were rows of
this file only and are in that pre-prune list.

The rows of that prune were worked as chunks of `effort:c732b933-f976-4263-b191-fd95454c3d84`, archived
2026-10-06 with nothing actionable left (`wsh effort show c732b933-f976-4263-b191-fd95454c3d84`).

Status legend:

- **Actionable** — can be picked up as-is.
- **Blocked** — cannot start until a prerequisite exists.
- **Held** — deliberately deferred pending a named trigger or evidence; do not build off the spec alone.
- **Declined** — decided against; do not resurface.

---

## 1 · Actionable

Nothing actionable.

---

## 2 · Blocked

Nothing blocked.

---

## 3 · Held — pick up only on the named trigger

Each names its revive condition in `docs/deferred.md` unless a source is given.

Cockpit and surfaces:

- **A fresh Claude at its empty prompt reads "working"** (2026-12-16) — a startup `SessionStart` reports no status;
  revive when it does.
- **UX scan 12-15: medium and low findings left** (2026-12-16) — about 50 findings not fixed: not seen again,
  features a finding asked for, design calls and low ones; each carries its own revive condition.
- **Hub's seven-day live rule reaches counts, not lists** (2026-12-16) — the initiative overview's chunk lines, the
  workspace overview, the conductor tile's pause line and Hub's feed still draw a week-quiet unfinished run; revive
  when that line is reported as noise.
- **A card's edits chip blank after `commit-tree` Permission denied** (2026-11-20) — seen once in 2576 builds;
  revive when it recurs, with the waveapp.log line.
- **Rendered view: plan checklist from TodoWrite** (2026-11-16) — revive when transcripts show TodoWrite calls
  (Claude Code keeps its todo tools off here) or Arc turns them on for its agents.
- **Work on an initiative — "Save place and close"** (2026-09-29) — revive when losing a session's place
  recurs.
- **Run recovery after a restart — New Agent sessions** (2026-09-30) — revive when a session is seen
  re-running its launch prompt.
- **A lead's terminal pane rendering blank while the backend holds its output** (2026-10-05) — seen once,
  2026-09-21, on a lead launched into a freshly restarted dev app: `wavesrv` held 32 KB of scrollback
  (`filestore.db`, `db_file_data`, `name='term'`) and resizing did not repaint. Never reproduced. Revive
  when it is seen again: note the block id and keep `waveapp.log` before touching the pane. No repro
  loop exists, because nothing exposes the xterm buffer to CDP.
- **`diff-source-row` step 3 flake** (2026-11-18) — after a reload, picking the agent source sometimes failed
  (`reloadListed=false`). Not seen in a Final since (2/2, plus an isolated run 2026-11-19). `fb61503fa` split that
  one boolean into `listed`, `onEdits`, `onSession` and `readme` in the step's detail. Revive when it fails again:
  the detail names the wait that timed out. From `effort:66a0e8e3-48e1-4906-9db4-e964f056701e`, closed 2026-11-19.
- **`motion-lens` step 7a flake** (2026-11-19) — the server-down fade failed once in run b049039b's Final under
  load and passes solo. Its wait is already a `polishWaitFor` on the poller, so the fix round that moved 6, 8a and
  9b off fixed naps left it alone (`git show 213857c7e:docs/superpowers/plans/2026-11-19-canvas-tab-polish-fix-1.md`, decision 3).
  Revive when it fails again: keep the step's detail and screenshot, and check whether its sampler stopped before
  the fade began. From `effort:f2ce52d6-4889-4be7-8258-39348ddd83bf`, closed 2026-11-19.
- **Scenario flakes seen once, cause unknown** (2026-11-27 housekeeping) — each passed on rerun and has no
  named mechanism; revive one when it fails again, keeping the step's detail and screenshot:
  `motion-final` step 8 (new shot stuck at opacity 0, run b5cac5d9); `brainstorm-mode` 2j-2k3 (answer box absent
  right after Skip) and `brainstorm-run-landed` step 1 right after `rendered-bs-run` (seeded final overwritten);
  `surface-headers` "files compare at 1000px" Fetch button (2 of 5 on fa37c5d83); `brief-act` step 3 empty toast
  (run 91a9cb98 t-2); `diff-states` steps 11/13/14 in t-4's worker runs (Final passed them); `agent-rail` teardown
  EBUSY on `verify-agent-rail-*/repo` (holder transient, not reproduced 11-23). From the chunks closed in
  efforts c8108182, 55f429c3, f11e5ebd, 79b6e384, 11e5d0cd and 40b4d563.
- **Session target in `openTarget`** (2026-09-17) — revive when opening a session from a Usage session
  page is wanted.
- **Builder check end to end, with a real reviewer** (2026-10-22) — revive when the reviewer's prompt
  or route chain changes, or a check hangs or returns nothing on a real project.
- **Brainstorm judge end to end, in a real brainstorm** (2026-10-23) — revive when the judge's prompt or
  result check changes, or a judge hangs, fails its check, or returns options the agent retypes.
- **Sessions "All activity" feed peek** (2026-10-01) — revive when the feed rows carry a run, agent or
  effort target.
- **Collision guard for chats sharing one checkout** (2026-11-03) — revive when a collision on a file other
  than the scenario modules costs lost work; 10 chat pairs in a month, 26 of 31 hits on the since-split
  `scenarios.mjs`.
- **Code peek: a stranded peek band after xterm disposes the marker** (2026-11-06) — revive when a band
  shows with no peek open, after a long scroll or a `clear`.
- **Incremental stateful transcript projection** — only if the capped re-project profiles hot (CDP /
  React-DevTools pass against a populated cockpit first).

Performance (audit 2026-12-01):

- **Four measured costs left unfixed** (2026-12-01) — the startup usage scan, rare 120-310 ms keystroke
  stalls, `GetAllRunsShared` memory growing with run history, and 0.6-3 s agentedits calls right after an
  agent edits (added 12-02); each revives on its own trigger.

Memory and CPU initiative follow-ups (2026-12-17):

- **`GetChannelRunChanges` leads wavesrv allocation at 20%** (2026-12-17) — each changed run is decoded whole;
  revive when wavesrv memory is a complaint again.
- **WebGL contexts run out with 16 or more terminals open** (2026-12-17) — the avatar and off-screen terminals lose
  theirs; revive when lost rendering is reported.
- **Restarting an agent in place closes its tab about 2 s later** (2026-12-17) — `checkCloseOnExit` misses the
  restart; revive when seen in use.
- **Keys typed one by one can swap on a busy machine** (2026-12-17) — revive when swapped input is seen in use.
- **A Final can fail when the dev app's wavesrv is silent for 2 minutes at boot** (2026-12-17) — seen once; revive
  when it recurs.

Orchestrator:

- **Plan-skill bench: `arc:plan` stays the default** (2026-11-16, decided 12-15) — the bench's rule picks
  `writing-plans`; the user decided to keep `plan` (`run:planskill`). 11-17, 3
  picks: blind review tied 1-1 and `plan` had more rework. 11-27 and 12-15, 2 picks after `ded37cf8e` fixed
  `arc:plan`: each arm passed Final round 1 once, but `plan` had 3 failed Final rounds to 1, so the rework term fails
  whatever the 12-15 blind review and mutation scores say, and those were not run. The 12-15 pair was
  not like for like: the `plan` arm planned 4 tasks over 45 files, so it took the fast track with no per-task review,
  and its plan missed which project's copy of a removal wins. Both were changed on 12-15 (the fast track goes by files
  listed, `arc:plan` checks shared state). Revive with a new large pick on that build, not the memory pick, whose
  failure that check was written from. Small runs were never compared.
- **DAG liveness batching (M1)** — 42.7 ms per running task per 30 s tick on 191 session files; build
  the per-schedule snapshot only when the corpus nears ~3,000 files.
- **Automated board rendering** for the final verifier — revive when a verdict misses a layout defect a
  rendered board would have caught (spec `docs/superpowers/specs/2026-09-25-orchestrator-findings-fixes-design.md` §5).
- **A cheap-model route for judging sessions** — revive when the judging roles are a material share of
  a run's tokens (same spec).
- **An idle-lead watchdog after the dag is done** — revive on a run whose lead sat idle at `run
  finished` without completing (same spec). Measured 2026-10-21 on the packaged store: of 82 `dag-done`
  runs, 80 completed within 30 min; the one 13 h gap (`3425249d`) was a lead adding a task after `run
  finished`, not idling.
- **Keep or revert the lead's batched-exploration line** (2026-12-14; spec
  `docs/superpowers/specs/2026-12-14-midtask-checkin-design.md`) — `planBatchStep` in `pkg/jarvis/leadprompt.go`.
  Trigger: ~10 lead-written runs on an installed build containing the line. First extend the main checkout's
  `.superpowers/dag-measure/planphase.mjs` with a split date argument (the install of the first build with the
  line; runs started after it count as "after") printing both halves: the share of turns with 2+ tool calls,
  exploration turns per task, and plan-review findings per task about files or callers no task lists. Keep the
  line only if the share reaches at least 14% (baseline 7%) and exploration turns per task fall against the
  baseline; any other result, including only one of the two moving, reverts it. A clear rise in those
  plan-review findings per task reverts it whatever the turn counts say.

Memory hygiene:

- **Pi and Codex memory, merges across batches, a retention score / LRU ordering** (2026-10-14) — each
  with its own revive condition in `docs/deferred.md`.
- **Undoing a split can stop half way** (2026-12-15, read from the code, not reproduced) — `undoWhole`
  (`pkg/memhygiene/auto.go`) undoes the settings switch first, then each move and copy, and stops at the first file
  edited since the split. An edited `settings.local.json` stops it with nothing undone; an edited memory stops it
  with the project back on the shared folder and the rest of the split still in place. The error says how many were
  undone. Revive when someone hits it: check every file for a conflict before undoing any.

Jarvis:

- **A per-task resume card** beyond the pet's newest-narrative peek — when an ambient surface wants it.

---

## 4 · Declined / permanent limitations (do not resurface)

- Declined 2026-10-16 after weeks held with no trigger (`docs/deferred.md` "Declined 2026-10-16" has the
  recovery lines): the cockpit-focus remnants (relationship annotation, companion split, time correlation,
  drag courier); pet courier gestures and higher acting tiers; resource linking beyond navigation;
  cross-surface Back and its context strip (branch `feat/surface-integration` kept); Diff repository actions;
  Diff hiding whitespace-only files; lead-authored routing Phase 4; Jarvis U2 Tasks editing and U3 graph
  follow-ups.
- Dropped 2026-10-16 as superseded or unpluggable: Jarvis Briefing cross-project progress (efforts carry
  done/total), Jarvis D attribution tuning and E's cheap tier (their consumers, proactive resurfacing and
  recall, are gone), Pi Part B `wave_create_widget` (the vdom commands it wrapped no longer exist).
- File drop (onto a terminal, onto the New run goal) and Steer attachments — declined 2026-10-21: files
  reach an agent by paste, which the terminal and the goal already handle (`docs/deferred.md`).
- Remote/WSL worker host operations (git surfaces for SSH/WSL agents, and the E8 connserver readiness
  handshake that rode on it) — declined 2026-10-21: agents here run on the local host. The design was
  pre-consolidation issue 5: `git show c99f2041:docs/open-issues.md`.
- Cockpit light/Paper theme — declined; code removed 2026-08-24.
- Gatekeeper v1.1 (make-a-rule + countdown) — revive only on recurring-ask or misfire evidence. Measured
  2026-10-12 over 879 structured asks since 08-11: 737 distinct headers, and the ones that recur (spec
  review, scope, plan review, commit) are approval gates, not routine asks a rule could answer.
- Arc Environment capability — restore via `git show 4e80bf4f:docs/environment-roadmap.md` if needed.
- Agents-tab fit-one-screen density engine — obsolete, un-executable against the card grid.
- Diff-surface row-density variants and the rest of the narrow-window cascade — the commit column fold
  shipped (`19d324e5`); the rest only on a narrow-window user.
- Rate-limit token *cap* and plan-tier badge — no honest Anthropic-side source.
- Codex/OpenAI 5h-window bars — Codex has no such window.
- Codex subagents + depth>1 subagent nesting — no per-subagent files exist; closed no-go.
- Usage pricing family-substring drift (historical Opus billed at current tier) — accepted estimate error.
- Codex and opencode as run workers — declined 2026-09-17: this install only uses claude and pi.
  Recovery path: `docs/deferred.md` 2026-09-14 entry.
- Final stage: persisting a verifier's verdict held during Checking — declined 2026-09-30.
- The memory subsystem and the Jarvis recall arm (Ask, proactive cards, embeddings) — removed
  2026-09-22/23 on measured usage. Revive only on evidence that note bodies, not index lines, change an
  agent's behaviour (`docs/deferred.md`).
