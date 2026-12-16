---
name: runs
description: Use when you need to start an Arc run (quick, or orchestrator from a goal or a plan file), check on or cancel a run, or see what is waiting on the user — via `wsh runs`; or start a worker (what "worker" means in Arc: an agent in its own tab, nested under yours in the Agent tree) or message a live agent tab, and read its answer — via `wsh agents`; or clean up what runs left on disk (run trees, wave/* branches, Final outputs) — via `wsh storage`.
---

# Arc runs from the command line

`wsh runs` does what the cockpit's + Run launcher and run sheet do. `wsh runs <cmd> --help` has every flag.

- `wsh runs start "<goal>"` or `wsh runs start --plan <plan.md>`: a plan implies an orchestrator run.
  `--effort <id> --chunk <label|n>` attaches it to an initiative chunk (ids from `wsh effort list`).
- `wsh runs list` shows this project's top-level runs; `--tasks` adds the runs that work one task of another.
- `wsh runs show <run-id>` shows status, route, commits, the task digest and the sealed report.
- `wsh runs answer <run-id> '<answers-json>'` answers the run's own pending question (a lead's AskUserQuestion), which `wsh runs show` prints with numbered options.
- `wsh runs cancel <run-id>` cancels a run.
- `wsh runs attention` lists everything waiting on the user, across every project. A row marked `(lead has it)` is a
  blocked run its own lead is on, not the user.

Message a live agent (claude or pi) with `wsh agents`:

- `wsh agents list` shows the live agent tabs, with a tab prefix, each one's state, the folder it works in
  when that is not the project's checkout (a worktree), and its task title. `(you)` marks your own tab.
  Rows of one project can share a name: pick the target by folder and title, never by name alone.
- `wsh agents start "<task>"` starts a worker: a claude or pi agent in its own tab, nested under yours, and
  prints its tab id. Harness, model and permission mode default to yours; `--file <path>` reads the task from a
  file, `--worktree <branch>` gives it a new worktree on a new branch off your HEAD. `wsh agents start --help`
  lists the other options. Read its answer with `wsh agents read <tab>` or `wsh agents wait <tab>`.
- `wsh agents send <tab> "<text>"` hands the agent a prompt; `--file <path>` reads the text from a file, `--wait` blocks until it has answered.
- `wsh agents wait <tab>` blocks until the agent is idle (printing its answer) or asking the user; `--until idle|asking` waits for one of them.
- `wsh agents read <tab>` prints the agent's last answer.
- `wsh agents explain <tab>` prints why a tab reads as it does: live or not and why, its latest status and the hook behind it.
- `wsh agents close <tab>` closes the tab of a worker you started, once you have read its answer and are finished
  with it; Arc otherwise closes a stopped worker's tab after an hour. It refuses another agent's worker and one that
  still runs, owes you its notice or has workers of its own.

Rules:
- A launch can take minutes. If `start` reports no reply, the run may have started anyway:
  `wsh runs list` first, and start it again only when it is not there. A retry is a second full run.
- The project is the git repository you are in; a worktree resolves to its main checkout's project. It must
  be a project in the cockpit already, otherwise pass `--channel <id>`.
- Started from a linked worktree, the run works in that worktree: it branches from your branch's head and
  lands back into your branch, never the main checkout. Commit first (uncommitted work is not in the base),
  and leave the files the run changes alone until it lands: the land holds on edits to them. `--channel`
  turns this off.
- The lead route is the project's saved route unless you pass `--runtime`/`--model`. Pass one only
  when the user asked for it.
- `cancel` stops live workers, so it asks for `--yes` when there are any. Cancel only a run the user
  asked you to stop. A finished run cannot be cancelled.
- Steer one task of a run (asks, approve, retry, merge, message a worker) with `wsh jarvis dag <cmd>
  --channel <id> --runid <run-id>`. A lead spawning a child of its own run uses `wsh jarvis run`.
- For follow-up work on something a finished run did, look for that run's agent in `wsh agents list`
  first. When its tab is live, send it the follow-up and read the answer; start a new run only when
  no live agent holds that context. The target answers in its own turn and the sender reads it, so a
  target does not send a message back.
- Starting a run does not call for showing it: the user sees it in the cockpit already, and a reveal
  takes them off the surface they are working on. Run `wsh ui reveal run:<id>` only when the user asks
  to see the run.

Clean up what runs left on disk with `wsh storage` (the Settings > Storage section):

- `wsh storage scan --wait` scans afresh and prints the report; `wsh storage report` prints the last scan
  (`--json` for every row's facts). Rows are grouped left over, in use and kept; only left over rows are
  ever deleted.
- `wsh storage clear --all --wait`, or `clear <id...> --wait`, deletes the left over rows marked
  clearable: they lose nothing, and each is re-checked right before it goes.
- A left over row with unmerged commits or uncommitted files is skipped by clear. Check whether its work
  reached main another way (squash-merged, cherry-picked: compare its commit subjects and diffs with
  `git log main`), then show the user the row, its commits or files, and what you found, and ask.
  Only for a row the user approved, run `wsh storage delete <id> --tip <tip> --wait` with the tip the
  report printed. That work is gone afterwards.
