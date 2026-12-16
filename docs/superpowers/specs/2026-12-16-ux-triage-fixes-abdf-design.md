# UX scan triage fixes: batches A, B, D and F

Effort `effort:1e342cdc-1aa2-4bf7-a6c7-58e05b4e82ac`, chunk 39. The rows are the triage's
(`C:\Users\kael02\IdeaProjects\waveterm\.superpowers\ux-scan\fix\triage.md`, outside git), read on 5c1aafb39. The
findings' steps are in `merged.md` and `w1..w4\report.md` beside it. Every row below was rechecked on this run's base,
5be98312d, by reading the code it names.

## Recheck on 5be98312d

| Row | Result |
|---|---|
| W1-2, W1-3 | reproduce: `#na-cmd` is sized by `style.width` in ch; the footer's path and branch share one `truncate` |
| W1-8 | reproduces: `ModelRow label="Lead"` for both shapes |
| W1-64 | reproduces: `launcherReading` is drawn only in `hublaunchertab.tsx` |
| W1-16 | reproduces, in two places: `briefrunsheet.tsx` and `runsettingsmodal.tsx` (the DAG's Run settings) both say "Worker parallelism" and "Inherit the lead" |
| W1-30 | reproduces: `launchBlocker` says "Give the plan's absolute path" |
| W1-12 | reproduces. The opener is `openRunLauncher` in `brainstormsend.ts`, not `brainstormui.tsx`, so it does not wait on run 2d41b224 |
| 5 s timeouts | half reproduces. `timelinerail.tsx` sends relaunch-lead with the 5 s default and `resumeRun` has no timeout. The Hub band's (`autonomyband.tsx`) and `initiativeact.ts`'s Resume already pass `stateRpcTimeoutMs` (180 s): dropped |
| W1-22, W1-36, W1-43 | reproduce |
| W1-49 | reproduces. The doubled file comes from `landingTreeChanges` (`worktree.go`), which returns `git diff --name-only`'s lines as they come, and it has four callers |
| W1-62 | reproduces |
| W2-33 | reproduces by a race: `selectBrainstorm` (`openref.ts`) attaches the brainstorm with `file: null` and shows the pane at once, so `showPane`'s kickoff redirect (`kickoffOnTab`) reads no kickoff on a first reveal |
| W2-58, W3-39 | reproduce (`revealTrail` in `uiapi.ts`) |
| W1-41, W3-62 (close) | reproduce. The red comes from `destructive: true` in `agentactions.ts`, set for every close |
| W1-27, lead tab after cancel, CommitBefore, W3-6 | reproduce |
| W2-23 | not built: its precondition failed (below) |

## Decisions

1. **W2-23 is deferred.** The row asks for one live `permission_suggestions` payload to be read first. None is recorded
   anywhere (Arc's hook keeps only `HasSuggestions`; no log holds the raw input), and capturing one means an
   interactive Claude session at a permission prompt on the user's real config, which writes a trust entry into
   `~/.claude.json`: the goal forbids touching it. It goes into `docs/deferred.md` under the UX scan entry, with its
   revive condition.
2. **W1-12 passes its conductor-gate check.** Sending `originblockid` runs the start through `conductorInitiative` and
   `gateConductorRunAgent`. For a session under no run or initiative both are no-ops, so the common case only gains
   `OriginTranscript`. For a session under an autonomous initiative the run is gated and shaped exactly as that
   session's own `wsh runs start` is, which is the initiative's rule for work started from it. The id goes through
   `NewRunPrefill` (set by `openRunLauncher`) to `CreateRunOpts.originBlockId`; other openers send none.
3. **W1-16's words are the launcher's** ("Workers at once", "Same as lead") in the DAG's Run settings modal, the one
   live place they differ. The triage named `briefrunsheet.tsx`, but its `RunSettingsPanel` has no caller, so nobody
   sees it: left alone (an open issue for a cleanup, not this run).
4. **W1-49 dedupes at the source**, in `landingTreeChanges`, so the merge, land and queue messages that list its
   paths all get it. "resolve" is also verify-failed's action, so the button is labelled by the task's state:
   "Continue merge" (resolve and `git add` first) on blocked-merge, "Continue" (commit the fix first) on verify-failed.
   All three refusals on the continue path (`mergetask.go` twice, `merge.go`'s "nothing to commit") drop "run
   --continue", a flag no screen has, for "then continue again".
5. **W1-64 shows the line only when a run is live** in the picked project ("N runs still live in this project",
   `launcherReading`'s words). "Nothing running" adds nothing to a window whose job is starting one.
6. **W1-36: a quick run's tab has no plan words and no Tasks or Graph view**; it opens on Activity. The facts line and
   the rail headline keep the run word and id.
7. **W1-41: closing finished work is a plain confirm** (not destructive), saying the run, its report and its diff stay
   in Hub History: both the last lead of a finished run and the run row's close of a finished run. The copy decides
   `destructive`, so `agentactions.ts` stops hard-coding it. Closes of live work stay destructive.
8. **W3-6: the toast names no ids, and the server's text stays.** `wsh agents send` and agents read the server's
   refusal, and `wshserver_agentmsg_test.go` pins that it names the block, so the change is in `agentsend.ts` alone:
   it drops its own "send to block <id>:" prefix (the doubling), logs the refusal with the id, and throws it with the
   exact `block <id>` subject replaced by "the agent" ("the agent has no live terminal: nothing was sent"). The
   replacement keys on the known id, not on wording.
9. **CommitBefore follows 9b5c00ead's rule:** a git that did not answer is an error; "not a repository" or an unborn
   HEAD stays "", nil. `GitChangesCommand` returns that error rather than diffing the live HEAD, as `GetChanges` does.
10. **Scenario files.** Run 2d41b224 and the C/G/H run own `scenarios.mjs`, `scenarios-dag.mjs`,
    `scenarios-workspace-run.mjs`, `scenarios-plan-review.mjs` and the other files they list, so the steps here go
    into existing scenarios no other run edits: `agent-direct-start`, `cockpit-launch-stays`, `dag-run-settings`,
    `brainstorm-run-landed`, `workspace-run-activity`, `workspace-finished-final`, `agent-workers`, `kickoff-tab`,
    `agent-tree-rail`. No new scenario is registered.
11. **W2-33 reads before it shows.** On a reveal that asks for the pane and finds the file unread, `selectBrainstorm`
    awaits one read and then calls `showPane`, whose existing kickoff rule covers Rendered, Terminal (flips to
    Rendered) and an agent that cannot render yet (keeps the pane). No poll redirects: a restart re-attach or a pane
    the user left moves nothing. A failed read shows the pane as today.
12. **Reveal toasts:** a kickoff reads `opened the kickoff of "<initiative title>"`; a canvas, which has no title of
    its own, `opened the canvas "<topic>"`.
13. **W3-62's job line** is added to every close dialog (agent, lead, conductor) of a tab whose started jobs are live:
    the first job's command cut short, "and N more" past one, and that they keep running.
14. **CommitBefore stays one git call**, so its timeout test is its own (`cutShortAtHang` on `rev-list`) rather than a
    row in the repo-check table, which hangs on `--is-inside-work-tree`.
15. **W1-12's scenario step never spawns a session**: it wraps the page's `CreateRunCommand` to add `deferstart`, since
    a real lead writes `~/.claude.json` trust before CreateRun returns.
16. **W1-64:** a runs read that returns after another project was picked is dropped.

## Not built here

W2-23 (decision 1). `briefrunsheet.tsx`'s uncalled `RunSettingsPanel` (decision 3). The band's and `initiativeact.ts`'s Resume timeouts (already right on base). Everything the triage
lists under other batches or as deferred.
