# Using the orchestrator

How to run work through Jarvis's orchestrator as it behaves after the 2026-09-14 redesign and the Agent
surface follow-ups. Every screenshot is from the dev app on 2026-09-17 or 18, taken while running the flow it
illustrates: a sandbox repo built to break on purpose (`orch-guide-demo`), a Quick run in the same repo, and
the backlog-cleanup initiative run through a goal-led orchestrator.

The design lives in `docs/superpowers/specs/2026-09-14-orchestrator-redesign-design.md`.

The 2026-09-25 findings fixes changed how a run starts and ends, and the screenshots predate them. An engine
run now lands on its own branch by default ([Where a run lands](#2-where-a-run-lands)). A reviewer checks the
plan before any worker starts ([The plan review](#the-plan-review)). A final stage judges the combined result
before the run is done ([The final stage](#the-final-stage)). The engine merges the branch back when the run
completes ([Landing back](#landing-back)).

The 2026-10-27 change moved design work out of the run's lead: a run's lead plans from an approved design and
holds no design conversation ([Pick a flow](#pick-a-flow), [Design first](#design-first)). The screenshots of a
lead brainstorming predate it.

## Pick a flow

| You have | Use | What runs |
|---|---|---|
| One small change you can describe in a sentence | **Quick** | One fresh worker. No lead, no plan. It stops and asks if the goal turns out bigger. |
| A goal that still needs design decisions | **A design session, then Orchestrator → Approved design** | You settle the design with an agent first (the brainstorm pane, a design canvas, or both). A lead then plans from it, never brainstorming with you. |
| A goal that needs no design | **Orchestrator → A goal** | A lead reads the goal and the code, then does it itself or hands the engine a plan. If it finds the goal needs a design, it asks you once. |
| A plan already written in the plan format | **Orchestrator → A plan file** | The engine runs the plan at once. A lead is launched only when something needs judgment. |

Everything else in this guide is how to watch those flows and what to do when they need you.

**Design happens before the run's lead, not inside it.** A run's lead plans from an approved design and then
supervises; it holds no design conversation. The design is made in a design session, an interactive agent started
for it, and reaches a run as a field of the run (`Spec`, `Prototype`):

| The work needs | Where | It becomes a run by | The lead gets |
|---|---|---|---|
| a brainstorm only | the brainstorm pane, no boards | **Approve** | the spec |
| a design only | an `arc:design` canvas | **Build this…** | the prototype |
| both | the brainstorm pane with boards | **Approve** | the spec and the prototype |
| nothing, or unclear | **+ Run → Orchestrator → A goal** | **Start run** | the goal |

A design session is **normal** (you started it in chat) or **linked** (a run started it and waits on it).
**Approve** and **Build this…** open the New run window on the Approved design start for a normal session
([Flow 2](#flow-2-orchestrator-from-a-goal)), and hand the design to the waiting run for a linked one
([A designing run](#a-designing-run)). Which one a session is, is looked up by the server, never judged by the
agent.

**The division of labor.** Code does the mechanics: scheduling, worktrees, Setup, merges, Verify, the final
stage's commands, retries, and merging the run back. Fresh reviewer sessions judge the plan, each task and the
combined result. The lead only judges what they turn up: questions, failures, conflicts, a failed Verify, a
failed review, a failed final stage. You get what the lead cannot or should not decide.

---

## Before you start

### 1. Register the project

+ Run lists projects from `projects.json`, not from anything you have talked about in Jarvis. Open the
project switcher in the app bar → **+ New project**, give it a name and the repo's local path, and
**Create project**. The command palette's "New project" opens the same modal.

![New project modal](images/orchestrator-guide/01-new-project.png)

### 2. Where a run lands

An orchestrator run lands on its own branch. At launch it creates `wave/<runId>` in a tree at
`%LOCALAPPDATA%\arc-work\wt\<first 8 of runId>`, and records the branch the checkout is on as the run's base. Its lead works in
that tree, its lanes squash-merge there, and Verify runs there. The plan's Setup runs there once when the plan is
submitted, or the project's `.arc/setup` when the plan has no Setup line. For this repo that is
`node scripts/worktree-junctions.mjs prepare`, which junctions `node_modules`, `src-tauri/target` and
`dist/bin` from the main checkout so tests run. The checkout does not move, and a dirty index there does not
hold the run's merges. When the run completes, the engine merges the branch back into the base itself (see
[Landing back](#landing-back)).

**A run started from a linked worktree** (`wsh runs start` run inside one, without `--channel`) works in that
worktree instead of the project's checkout. It still belongs to the project, and its base is the worktree's
branch and head. Its trees branch from there, and it lands back into the worktree, so an agent on a feature
branch can hand a plan to the engine and get the result on its own branch, with the main checkout untouched.
A monorepo project at a subfolder maps to the same subfolder of the worktree.

**Where engine trees live.** Every tree the engine makes (the run's, each lane's `-t-N`, and the detached
`-base` and `-bisect` trees) sits under one short root outside the project, `os.UserCacheDir()/arc-work/wt`:
`%LOCALAPPDATA%\arc-work\wt` on Windows, `~/.cache/arc-work/wt` on Linux, `~/Library/Caches/arc-work/wt` on macOS.
A tree is named by the first 8 characters of its run id plus its suffix (`wt\1a2b3c4d-t-2`), which keeps Windows
tooling inside it under 260-character paths. The run claims that prefix with a marker file `wt\<8>.run` holding its
full id. If the marker names another run, or is empty or unreadable, the run's trees take the full id instead
(`wt\<runId>-t-2`), so two runs never share a tree. A finished run's marker is swept once no folder is left under
its prefix.

Trees made before an upgrade are not moved. One under the legacy root `arc-wt` (beside `arc-work`) keeps resolving
there until it is removed, while new trees go to `wt`. A run older still keeps its trees at
`<project>\.waveterm\worktrees\<key>` until it removes them, and with no user cache dir the engine uses that legacy
in-project layout throughout. Branch names keep the full id: `wave/<runId>`. Because
the trees are no longer inside the project, a worker no longer finds an untracked `CLAUDE.md` or `AGENTS.md` in the
project's parent directories; it sees only the copies checked into the tree.

**The scratch root.** Run trees are one part of `%LOCALAPPDATA%\arc-work`, the root for the disposable folders Arc
makes:

| Folder | Holds |
|---|---|
| `wt` | engine run trees and their `.run` markers |
| `final` | the Final command's cargo target dirs, stores and vite caches |
| `snap` | the snapshot app ([Surface review](reference/surface-review.md)) |
| `node-modules` | shared installs for trees whose lock differs from main's |
| `worktrees` | `wsh agents start --worktree` and project worktrees |
| `tmp` | worker reports, changed-path lists and other temp files |

It holds unlanded work, so never wipe it whole. The dev app's store, `dev.arc.app-dev`, stays outside: it is the
app's data, not scratch, and it keeps its own exclusion. Exclude the root once from Defender, in an admin
PowerShell, and from Windows Search, under Settings > Privacy & security > Searching Windows > Add an excluded
folder:

```powershell
Add-MpPreference -ExclusionPath "$env:LOCALAPPDATA\arc-work"
```

Exclusions for the legacy folders (`arc-wt`, `arc-final`, `arc-snap`, `arc-node-modules`) can go once they are empty.
The Storage surface keeps the rows of the legacy `%LOCALAPPDATA%\arc-final` as Kept; delete that legacy folder by
hand once no run from before the move is in flight.

There is no setting for it: landing in the project checkout was removed on 2026-11-11, after no run had used it
since 2026-10-06. A profile that still says `"landing": "checkout"` loads as branch, the key ignored. A run that
landed in the checkout before then keeps its history; one still running would have no landing tree, so its final
stage reports the merged result unverified instead of checking it. A run with no base gets no landing tree
either: a directory that is not a git repository has no lanes to land, and an unborn repo's lanes merge into the
checkout, with the same unverified final stage. A run started on a detached HEAD gets its branch, but has no base
branch to merge into, so its land-back is held.

On a landed run the engine removes the tree and deletes `wave/<runId>` itself. A cancelled run, or one whose land
is held, keeps both. In this repo, remove them with `task worktree:cleanup -- %LOCALAPPDATA%\arc-work\wt\<8>` (the
tree's path as above: the full-id one if the prefix was taken, the legacy `arc-wt` or `.waveterm\worktrees\` path
for a tree made there): Setup junctioned `node_modules`, `src-tauri/target` and `dist/bin` into the tree, and a plain
`git worktree remove` can follow those junctions and delete the main checkout's copies. It deletes the branch
only once merged; `git branch -D wave/<runId>` drops an unmerged one. In a repo whose Setup makes no junctions,
`git worktree remove <path>` run from the project, and `git branch -D wave/<runId>`, do the same.

To have a run start from, and merge back into, a branch you name, give it its own worktree by hand and register
*that* path as the project:

```bash
git worktree add -b backlog-cleanup .worktrees/backlog-cleanup main
cd .worktrees/backlog-cleanup && task worktree:prepare
```

### 3. Know which app you are driving

The packaged app and the dev app keep separate stores. A run started in the dev app, its efforts and its
`wsh` calls all live in the dev store; `wsh` in a terminal of the packaged app talks to the packaged store.
Terminals the run spawns (the lead and every worker) get a `wsh` bound to the app that spawned them, so the
run's own commands always reach the right store.

### 4. Routes

Leads and workers run on **Claude Code** or **pi** only. A route is a harness plus an exact model; there are
no tiers. An orchestrator run has three routes: the lead's, the workers setting, and the reviewer route. The
launcher picks each (**Lead**, **Workers**, **Reviewers**), and the profile's run defaults fill them in.

**The workers setting** is one of:

- **Same as lead**, the default: every task runs on the lead's route.
- **A route**: every task runs on it.
- **Reviewer picks**: each task runs on its plan's `**Model:**` line when it has one
  ([The plan format](#the-plan-format)), else on the model the plan reviewer picks for it, `sonnet` or the lead's
  ([Model picks](#model-picks)). Reviewer picks and a route are one setting, so a run never has both; the server
  refuses one that sends both.

The engine resolves each task's route with one rule (`effectiveTaskRoute`, `pkg/orchestrate/modelroute.go`),
taking the first rung that applies:

1. A route you set on the task ([Model picks](#model-picks)), an escalation, or a pin in a dag submitted as JSON.
2. The plan's Model line or the reviewer's pick, only when the run is on Reviewer picks.
3. The workers route, when the run has one.
4. The lead's route.

So on Same as lead or a route, Model lines and reviewer picks are ignored, and a run that never opts in runs
exactly as before. A reviewer pick of the lead's model stores no pin, so it falls to rung 4.

**The reviewer route** is where the engine's judging sessions run: each task's reviewer, the plan review's full
reviewer and the final verifier. It is the lead's route unless you pick one. Only you set it (the launcher, the
profile, `wsh runs start`); a lead has no command that writes it. **The Light reviewers route** runs the plan
review's second pass and its round-2 follow-up ([The plan review](#the-plan-review)). Unset, it is Claude Code ·
`sonnet` on every runtime. You set it in the launcher, the profile or the run sheet; `wsh runs start` has no flag
for it.

A pi lead needs the `@juicesharp/rpiv-ask-user-question` package, so its questions reach the cockpit. The skills
it uses are Arc's own, seeded into pi: the lead plans with the run's plan skill ([The plan
skill](#the-plan-skill)), and a design session runs on the lead's route and uses `arc:brainstorm` or `arc:design`.

---

## Flow 1: Quick

Open **+ Run** on the Jarvis Brief (or press `r` there). Pick the project, **Quick**, a route, write the
goal, **Start run** (`⌘⏎`).

![+ Run with the Quick shape](images/orchestrator-guide/02-quick-modal.png)

The Brief opens the run's sheet. A Quick run has no task graph; its worker's transcript is the whole run,
so **Open in Agent ↗** is where you watch it. If that worker stops with its run unfinished, its tab stays for
**Resume** ([The lead or a Quick worker stopped](#the-lead-or-a-quick-worker-stopped)).

![A Quick run executing](images/orchestrator-guide/03-quick-running.png)

The worker is told that if the goal turns out to be more than one change or needs a design decision, it
should stop and ask instead of pushing on. That question arrives in the Hub's Waiting tray like any other.
A goal that tells the worker to get its plan approved before building gets a **Plan approval** ask, which
opens as the review dialog ([Answering the lead](#answering-the-lead)) with the plan's key decisions in place of findings.
Settings are fixed for a Quick run: there is no scheduler to reconfigure.

This run appended one line to `README.md` and committed it; the sheet went to **Done** with its evidence
sealed.

---

## Flow 2: Orchestrator from a goal

### Configure the run

![+ Run configured for a goal-led orchestrator](images/orchestrator-guide/04-goal-modal.png)

| Control | What it decides |
|---|---|
| **Project** | Where the lead works and where lanes merge. Type to filter. |
| **Shape → Orchestrator** | A lead plus the engine. |
| **Start from → A goal** | "A lead works the goal with you in its terminal, then hands the engine a plan." It holds no design conversation: a goal that needs a design is handed to a design session ([Design first](#design-first)). |
| **Start from → Approved design** | Offered only when an Approve or Build this… brought a design. The spec and prototype show read-only, the goal (it names the run) is editable, and a lead plans from the design with no design conversation. They reach the run as fields, never as goal prose. |
| **Design first** | On the Goal start: **Off**, **Brainstorm** or **Mock up**. See [Design first](#design-first). Blocked with `Design first needs Ask me approvals` when Approvals is autonomous. |
| **Parallelism** | How many workers run at once, 1-8, default 3. A task under review frees its slot for another lane. Lowerable on a live run. |
| **Lead model** | The lead's route. It reads the approved design (or the goal) and the code, writes the plan, and later judges wakes, so this is the model whose judgment a retry cannot recover. A design session started for the run uses it too. |
| **Workers model** | The workers setting ([Routes](#4-routes)): Same as lead, Reviewer picks, or a route. Changeable on a live run for tasks not yet dispatched. |
| **Reviewers model** | The reviewer route: task reviews, the plan review's full reviewer and the final verify. "Same as lead" unless set. |
| **Light reviewers model** | The Light reviewers route: the plan review's second pass and round 2's follow-up. "Sonnet (default)" (Claude Code · `sonnet`) unless set. Changeable on a live run. |
| **Goal** | What the lead starts from. |

The route picker filters by harness (**All / Pi / Claude Code**) and accepts a custom model id:

![The Lead model picker filtered to Claude Code](images/orchestrator-guide/05-route-picker.png)

For the backlog run: lead **Claude Code · opus**, workers **Claude Code · sonnet**, parallelism 3.

### The lead plans, it does not brainstorm

**Start run** creates the run and opens its sheet at **Planning** ("the lead is writing the plan"). Nothing is
dispatched until the lead submits a plan.

![A goal run in Planning](images/orchestrator-guide/06-goal-planning.png)

**Open lead ↗** takes you to the lead on the Agent surface. The lead reads the real code in its tree (the run's
branch, or the checkout) and, on an **Approved design** start, the design it was handed. The details rail's
**Run** section reads "planning · no plan submitted yet" until it submits.

![The lead in its terminal](images/orchestrator-guide/07-lead-terminal.png)

The screenshot predates the design split: its lead is brainstorming, which a lead no longer does.

### Design first

A goal that needs a design settles it before the lead starts. On the Goal start, **Design first** is
**Off** (the default), **Brainstorm** or **Mock up**. Picking one makes **Start run** create the run and start a
design session in the project instead of a lead:

- **Brainstorm** starts the session with `arc:brainstorm` and the brainstorm pane.
- **Mock up** starts it with `arc:design`, for a canvas.

It needs a human, so it is blocked on an autonomous run (`Design first needs Ask me approvals`). The server
refuses it too, and with `--plan`, a spec or a prototype, or on a Quick run.

The session is also what a lead hands the run to when it finds the goal needs a design
([What the lead does with the goal](#what-the-lead-does-with-the-goal)).

### A designing run

A run that waits on a design session reads **Designing** on its sheet (status Planning, with no lead and no
plan), with the sub **brainstorming with you** or **mocking it up with you** and the next step "a lead plans
from the design once you approve it". **Open session** takes you to the session's tab on the Agent surface.

- **Approve** in the session's brainstorm pane, or **Build this…** on its canvas, attaches the design to the run
  (its spec and prototype) and starts its lead, which plans from it. The run stops reading Designing, and the
  brainstorm agent is sent `brainstorm: run <id>`. No New run window opens.
- The same Approve or Build this… from a session no run waits on opens the New run window on the Approved
  design start. A second Approve from a session whose design a run already took is refused with
  `run <id> already took this session's design`, and opens nothing.
- If the session's tab is closed, the sub reads "the design session's tab is closed" and there is no link. The
  run keeps waiting; cancel it like any planning run. Cancelling leaves the session's tab, which is a normal
  session. Closing that tab never fails the run.

A designing run's session is not an agent of the run: it has no `ARC_RUN_AGENT`, so the brainstorm skill and
pane apply to it, and it works in the project's checkout, where `.superpowers/` and
`docs/superpowers/specs/` live.

### Answering the lead

The lead is told to put every question and approval through its ask tool, so each one lands in the Hub's
Waiting tray instead of scrolling past in a terminal. The Cockpit's nav badge carries the count, as it does for every
question, permission or trust prompt an agent's tile shows; Hub's badge counts every other wait that is yours, so the two
add up to the Ctrl+P **Needs you** list. Who has each wait, and the words every surface uses for a run and an agent, are
in [`docs/reference/status-words.md`](reference/status-words.md).

![A lead's question in the Hub's Waiting tray, open under the toolbar's waiting chip](images/orchestrator-guide/08-brief-waiting.png)

The toolbar's amber **N waiting** chip opens the tray, grouped by kind. A row carries the run's title and the
question; a plan review or plan approval reads by its dialog's title. **Answer** goes to the question, and so do
**Answer** on the run's row under **Runs**, **Answer** on the card of the run's page, and a click or `Enter` on the
tray row: a plan review or approval opens as the review dialog over the surface you are on, and any other question
opens the agent that asked, at its card. When that agent is no longer listed, the tray's button reads **Open** and
opens the run.

- **Pick an option:** click it, or press its number. A single-question, single-select card sends on the click.
- **Answer in your own words:** type in the card's "or type your own answer…" field and press `Enter`, or use the
  harness's own picker in the lead's terminal.
- **✕** dismisses the question.

While the run's own lead has a question open with you, the run has one item, the question: its blocked task raises
none of its own, and its **Retry** is back in the tray once you have answered.

**The review dialog.** The lead's round-2 **Plan review**
([The plan review](#the-plan-review)), and a Quick run worker's **Plan approval**, opens as a dialog over whatever surface you are on: the document
rendered on the left, the decisions (or findings) it asks you to accept on the right, and **Approve** (the
plan's is **Accept all and proceed**, `Ctrl Enter`) or **Request changes** at the bottom. Request changes
takes a note and sends it to the lead as your answer. Select text in the document to quote it: a note field
opens under the selection (`Enter` adds, `Esc` drops), the passage stays highlighted, and the notes collect
under the decisions, where a click reopens one and **✕** removes it. Both buttons then carry them (**Approve
with N notes**, **Request changes · N notes**, whose message becomes optional), and the lead gets one answer:
your message or the approve label, then each passage on a `> ` line with its note under it, in document order.
Once sent, the notes lock. Everywhere else the ask shows as a one-line summary with
a **Review** button: the Cockpit lead card, the Brief's card, the run sheet. On the Agent surface the lead's
tree row carries a `review` tag, the lead's header an amber `Plan review` chip, and `r` opens
it on the focused lead. It opens by itself only once per ask, when you focus the lead itself on the Agent
surface and are not typing in its terminal; never from another agent or another surface. `Esc` hides it and
leaves the question open, and it closes once the lead picks up your answer.

Push back when an option rests on something you know is wrong. On the backlog run the lead's first question
recommended deleting four channel RPCs; the answer "delete them, but grep `scripts/` for callers first" made
it find that `deletechannel` is the teardown of the CDP scenarios, and it came back with a narrower option.

### What the lead does with the goal

The lead's path is chosen in code, by what the run carries.

**A run with an approved design** (an Approved design start, `wsh runs start --spec` / `--prototype`, or a design
attached to a designing run) gets the plan-from-design prompt. The design is approved, so the lead does no
brainstorming, no classification and no Spec review. It reads the design and the code it touches, writes the
decisions it makes beyond the design, each with why, into the plan's header, then writes the plan with the run's
plan skill ([The plan skill](#the-plan-skill)) and submits it: `wsh jarvis dag submit --plan <plan> --spec <spec>` when the run has a
spec, and without `--spec` when it has only a prototype (the plan names the prototype on its `**Prototype:**` line,
and the plan reviewer reads the canvas as the spec). At submit the run's spec and prototype win over the lead's
`--spec` and the plan's line. After `dag submit` it does not ask you to review the plan or pick an execution
mode, since the engine reviews the plan.

On a branch-landed run the spec moves into the run's landing tree when the run starts or the design attaches, at
the same repo-relative path, if git does not track it in the checkout. The run names the moved copy, so the lead
revises the one copy that lands, and the checkout keeps no draft for the land to find. To read or edit the spec
mid-run, open it in the run's tree. A tracked spec, or one from another repository, stays where it is. A spec git
ignores (such as one under `.superpowers/`) is refused when the run starts or the design is approved, since the run
commits its spec with the plan and git will not add an ignored path; move it to `docs/superpowers/specs/` and retry.

**A run with no design** gets the goal prompt. You are at the lead's terminal and every question goes through its
ask tool, but it does not brainstorm. It states which path it takes and proceeds, asking about the path only when
it is genuinely unclear, and finishes accordingly:

| Class | The lead | You see |
|---|---|---|
| **Spike** (a question to answer) | writes the answer to a temp file as its report, `wsh jarvis complete --report <file>` | Done, with its answer as the summary |
| **Bounded** (one change) | asks for your yes, implements in its tree (the run's branch, or the checkout), tests, commits, writes its report to a temp file, `wsh jarvis complete --commit <sha> --report <file>` | Done, with the commit and its report as the summary, merged back |
| **Architectural** (needs a plan) | asks once, header `Needs a design`, with three options (below) | **Brainstorm it** or **Mock it up**: the run reads Designing. **Plan from the goal**: the plan review, then the sheet fills with tasks |

The `Needs a design` options:

- **Brainstorm it** and **Mock it up** run `wsh jarvis design --kind brainstorm` / `--kind canvas` and stop. The
  command starts the design session, records the run as waiting on it ([A designing run](#a-designing-run)) and
  closes the lead's tab. Closing that tab does not fail the run: the command takes the lead out of the run first.
  When you approve the design, a new lead plans from it. Refused on an autonomous run, on a run that has a dag and
  on a Quick run.
- **Plan from the goal**: the lead makes the design calls itself, records each with why in the plan's header,
  writes the plan with the run's plan skill, and runs `wsh jarvis dag submit --plan <plan>`, with no
  `--spec`, and stops.

An autonomous run never asks: with nobody to design with, the lead's design work is reading the code, which
supervision needs anyway ([Autonomous runs](#autonomous-runs)).

A plan's tasks carry the design decisions, the files each owns and the interfaces other tasks rely on, but not the
implementation: pasted code made the lead's plan-writing the longest phase of a small run (7 to 14 min for 17 to
88 KB plans), so the prompt overrides `arc:writing-plans`' complete-code rule and `arc:plan` has no such rule.

Once the plan review passes, or you accept a plan it failed, the engine waits for the lead to go idle and types a
`/compact` for a lead that planned. It keeps the interfaces and files each task relies on, why the plan is split as
it is, and your answers to the lead's own asks, and drops tool output, plan drafts and code bodies. A plan submitted as JSON, with no review, is handed
over at `dag submit`. A failed review sends the plan back to a lead that still has its context to revise it. Every compaction of a lead re-injects its orchestration rules (`wsh jarvis dag rules`), so
it knows it is the lead of a run when it next wakes.

On a run landing on its own branch, `dag submit` commits the spec and plan to `wave/<runId>` before any lane is
cut (subject `docs: spec and plan for <title>`, without the plan template's " Implementation Plan"). Every lane
branches from that
commit, so each worker and reviewer reads that snapshot in its own tree, never the lead's live copy, and the docs
land with the run. A resubmit with revised docs amends that commit while no lane has been cut from it (after a
failed plan review), and commits anew once one has (a fix round's plan); identical content commits nothing.

A lead that exits before submitting fails the run with a **Lead exited** row, and **Resume** brings it back
([The lead or a Quick worker stopped](#the-lead-or-a-quick-worker-stopped)).

### The plan skill

Two skills write the plan, and a setting picks between them. The setting is `run:planskill` (Settings > Run
defaults, beside the run route): **arc:plan** (the default) or **arc:writing-plans**. An empty or unknown value
resolves to `arc:plan`; an unknown one is logged. A new orchestrator run reads it once, and the run keeps that skill
for its whole life, so changing the setting never changes a run already started. A run or plan stored before the
setting existed reads as `arc:writing-plans`, the contract its plan was written for.

| | `arc:writing-plans` | `arc:plan` (default) |
|---|---|---|
| The plan's tasks | acceptance criteria with the focused tests that prove them, no implementation code | vertical slices: what to build, what blocks it, acceptance criteria, files, the interfaces others rely on and the scenario step for UI. No step lists, no listed tests |
| The worker | runs the tests its task names, and watches a test fail first when the task says so | picks its own test cases red-green at the public seam the criteria imply; asks the lead only when the seam is unclear; runs its tests plus Check |
| The task review | as before | also judges the worker's tests against the criteria and that seam; a criterion no test checks fails |
| The plan review | each task names the tests that prove its criteria | each task has acceptance criteria a test can check |

Both skills are Arc's: `arc:writing-plans` is a copy of the superpowers skill adapted to the engine's plan format.
The plan format below is the same under both, except that `arc:plan` drops the sentence on a step naming only focused
tests, and its example task asks for what to build and the acceptance criteria a test can check, not what to do and
the tests that prove it.

### Writing the goal

The goal is the only thing the lead starts from. The backlog run's goal named the effort to read, the scope
and the one chunk excluded, where the verified facts live, and the constraints the plan must carry (Setup and
Verify commands, which tasks must share a lane, "locate by symbol, not line number", close the chunk before
`wsh jarvis complete`). Pre-answering decisions there saves a round of questions.

Check that the constraints don't force a serial plan. That goal also said "each task updates its tracker row
in the same commit" and "two tasks that edit the same file must not run in parallel". Every task would then
edit `docs/open-issues.md`, whose rows sit on adjacent lines that conflict when merged, so the tasks could
only run one after another. The lead caught it and proposed code tasks that never touch `docs/`, plus one
final task that depends on all of them and updates the rows from each task's chunk note. A shared file
that every task must edit is what sets a plan's width, so keep that edit out of the parallel tasks.

---

## Flow 3: Orchestrator from a plan file

### The plan format

```markdown
**Setup:** `task worktree:prepare`
**Verify:** `npx vitest run`
**Check:** `node --stack-size=4000 node_modules/typescript/lib/tsc.js --noEmit`
**Final:** `node scripts/cdp/final-verify.mjs surface-smoke`
**Prototype:** .superpowers/design/<topic>/<canvas>.dc.html
**Spec:** `docs/superpowers/specs/<date>-<topic>-design.md`

### Task 1: <title>
**Depends on:** none
**Model:** sonnet
...task text...

### Task 2: <title>
...no Depends line: runs after Task 1...

### Task 3: <title>
**Depends on:** Task 1, Task 2
```

- **Setup** runs in every new lane worktree before its first worker (2-minute limit), and once in a run's own
  branch tree when the plan is submitted. A plan with no Setup line takes the project's checked-in `.arc/setup`
  (one command) as its Setup. With neither, every engine tree gets the main checkout's installed `node_modules`
  junctioned in, beside each tracked `package.json` whose manifests match main's; the worker's prompt names any
  dir left unlinked because its manifests differ, and a `.arc/setup` holding `true` opts out. Every plan command
  and worker runs with `pnpm_config_verify_deps_before_run=false`, since pnpm's install-before-run would purge the
  shared folder through the junction. **Verify** runs where lanes land (the run's own
  branch tree) after every batch of lane merges (20-minute limit), with `ARC_VERIFY_CHANGED` naming a file
  that lists the paths the batch changed, one per line: a Verify that reads it should test only what those paths
  can break.
  The final stage runs Verify once more with `ARC_VERIFY_CHANGED` unset, on the merged result, where it runs
  everything. The last merge of a plan skips its own Verify for that one
  ([The last merge](#the-last-merge-skips-its-verify)). Both are optional, both run in a POSIX shell (Git Bash on
  Windows).
  **Flaky tests.** Every Verify, at a merge and in the final stage, runs with `ARC_VERIFY_FLAKY` naming an empty
  file. A Verify that reruns a failing test and sees it pass exits 0 and appends that test's name to the file,
  one per line. The Verify still passes, but each name becomes an unverified reason of the run
  (`Verify reported flaky: <test> (failed, then passed on a rerun, in the Verify after merging t-2)`), so a race
  that passes on a rerun reaches you instead of a clean pass. A merge's report is also appended to its tasks'
  kept Verify output. A failed Verify's file is not read. The engine knows nothing else about the command:
  this repo's `scripts/verify.mjs` reruns a failed Go test alone once and reports it as `<package> <test>`.
- **Check** is a fast whole-project static check. Each worker runs it itself instead of Verify, and the final
  stage runs it once on the merged result. The engine also runs it once at submit, in a detached tree at the
  commit the lanes start from; if it fails there, the lead is woken, every worker is told those failures are
  not theirs, and the final stage and the land report a failing Check as unverified instead of failing.
  **Final** is one command the final stage runs on the merged result, and **Prototype** names the design canvas
  the result should match (a path, not in backticks). All three are optional; see
  [The final stage](#the-final-stage).
- **Spec** names the spec the plan implements: a repo-relative or absolute path in backticks, prose allowed after
  it (the plan skills write this line in every plan header). A submit without `--spec`, which is
  every **A plan file** start and `wsh runs start --plan`, takes it from here: the engine commits it with the
  plan and points the plan reviewer, task reviewers and final verifier at it. A Spec line naming no file is
  left as prose and the plan runs without a spec. The line also reaches every worker as header text.
- The header lines (Setup, Verify, Check, Final, Prototype, Spec, Effort) go before the first task heading. Submit
  refuses a Setup, Verify, Check, Final, Effort or Prototype line written after it, naming the task, since the
  engine would never run it; a plan that quotes one inside a task puts it in a code fence.
- Headings are `### Task N` or `## Task N`, numbered 1, 2, 3… in order.
- `**Depends on:**` must be the first line after the heading. Left out, the task depends on the task before it,
  so a plan with no Depends lines is **serial**. `none` means independent. References must point backwards.
  **An edge between tasks that share no file must say why.** When the task and one it lists both have Files
  lines and the two lines share no path, the reference needs a reason in parentheses saying what the task uses
  from it: `**Depends on:** Task 1 (uses the topOf rows it adds), Task 2`. Submit refuses the bare reference,
  naming both tasks: give the reason, or drop the edge so the two run at the same time. Nothing else orders two
  tasks with no file in common, so a needless edge only makes one wait for the other's review (run dfba1693:
  a fixtures task and an Evidence task were linked because one scenario's screenshot showed both). A shared
  screenshot or scenario run is not a reason; each task names that scenario step in its acceptance instead.
  Exempt: an edge between tasks that share a file (the overlap check already demands it), the implicit edge of
  a task with no Depends line, and an edge to or from a task with no Files line. The plan reviewer checks that
  each reason holds.
  A dependency on a long task for its interface alone (a type, a wire field, a table, a signature) is the
  common way a plan grows a long chain: land the interface first as its own small task, and the implementation
  and its users depend on that and run side by side. Measured over 69 finished runs (2026-10-15), worker time
  on the longest chain was about 70% of the task phase, while a replay at a width of 8 instead of 3 shortened
  the runs by about 2%.
- `**Model:** <model>` pins one task's worker model: a model id or alias as `dag escalate --model` takes it
  (`sonnet`, `claude-opus-5-5`, a pi `provider/model`), not in backticks, resolved on the lead's harness. It goes
  in the task's head block with its Chunk lines: after the Depends line, or first under the heading when there is
  none. Anywhere else it is task text. One per task; an empty value, a space or a backtick is refused. It counts
  only on a run whose workers setting is Reviewer picks ([Routes](#4-routes)), but submit checks it on every run:
  a model this machine cannot run fails the submit, naming the task.
- ``**Files:** `pkg/a.go`, `pkg/b.go` `` lists every repo-relative path the task creates, edits or deletes,
  generated files included: each in backticks, separated by commas, files only (no directories or globs). It
  goes in the same head block, a second Files line continues the list, and the line stays in the task text the
  worker reads. Submit refuses a plan in which two tasks list the same path and neither depends on the other,
  directly or through other tasks; the error names both tasks and the path. Paths compare exactly after slash
  normalisation. A task without the line takes no part in the check, so a plan with no Files lines is accepted
  as before and the plan reviewer is the only check of its file overlaps.
- There is no task cap.
- **Every worker gets the plan's header.** Its prompt is the engine's worker contract, then the prose above
  Task 1, then its own task's section (`taskPrompt`, `engine.go`). This used to be the task alone: the backlog
  plan's header said "Never edit `docs/`. Task 13 writes all docs." and five lanes edited `docs/open-issues.md`
  anyway. Put rules every task shares in the header; a rule for one task belongs in that task.
- **Worker commit ids don't survive the merge.** A worker cites the commit on its lane branch, but the lane lands
  as a new squash commit. On the backlog run t-8's doc row cited `3f6d5814`, and what landed was `5eac07ed`.
  A later task that records commits should take them from `dag status` (its `landed` lines). A
  `git cat-file` check passes for either id while the lane branch exists.

The engine turns tasks into **lanes**: a chain where each task has one dependency and is its only dependent
shares one worktree and one branch, each task a fresh worker committing on top of the last, and lands as one
squash merge. The squash commit carries its workers' commit messages, oldest first, and no trailer; the plan's
task titles stand in only when those messages are empty. Every agent that commits for a run is told to keep a
subject to 72 characters and put the detail in a body; a worker's subject that runs past it is cut, and its
whole line opens the body. The engine's own subjects (docs snapshot, lane title, land merge) are cut the same way. Independent tasks and tasks after a fork or join start their own lane. Lanes are what
parallelism counts. A task whose dependency is in another lane starts once that lane has merged, while the merge's
Verify still runs; a failed Verify holds the next merge, not a dependent's start.

**Merges batch.** When nothing holds the merge queue, every ready lane merges, each as its own squash commit,
and one Verify judges them all, scoped from the oldest of them to `HEAD`. A lane whose dependency merged earlier
in the same batch waits for the next one. A conflict ends the batch, and no Verify starts while the tree is
mid-merge: the lanes merged before it are verified with the conflicted one after the lead's `--continue`. If
the Verify of a batch of two or more fails, the engine bisects it: it verifies prefixes of the batch in a
detached tree, `wt\<8>-bisect` (see [Where a run lands](#2-where-a-run-lands)), set up with the plan's Setup, until it finds the
first lane whose merge fails. The lanes before that one land. That one is verify-failed, and the lead is woken
("… bisected from t-1, t-4, t-6"). The lanes after it stay verifying, shown as "held", and the Verify after the
lead's fix and `dag merge <task> --continue` judges them together. A single lane is never bisected, and neither
is a batch after a fix commit, since a prefix without the fix would blame that lane again: the oldest lane
takes the failure. A bisect that cannot run (the tree or its Setup fails) blames the oldest lane not yet known
good, so it never lands a lane no Verify passed. A Verify cut off by its timeout or from outside judged no lane,
so it is not bisected: the oldest lane takes it, the wake says "not bisected", and `--continue` reruns it; a bisect
step that does not finish stops the bisect the same way. When every prefix passes, the whole batch runs once more
in the bisect tree: a failure there blames the newest lane, and a pass lands every lane, the landing tree's failure
going to the final stage as a flaky item ("the whole Verify").

#### The last merge skips its Verify

When a merge leaves nothing to run, review or merge, the final stage starts next and runs the whole Verify on
that same tree, so the merge runs none of its own. The task goes straight to done, and its **Task merged** row
reads "Verify left to the final stage" (`"verify": "final"` on the `task-merged` event); there is no **Verify
started** or **Verify passed** row for it. A failure then shows as a failed final stage ("Verify … failed on the
merged result"), which blocks the run and wakes the lead for a fix round as any final Verify failure does. It is
not bisected and names no lane, because the final stage never does. A stage that ends before its Verify ran (it
could not make its tree, Check failed, or you ended it) leaves that merge with no Verify at all: the stage's own
failure or unverified reason says so.

Every other merge verifies as before:

- any task is still pending, running, in review or waiting to merge;
- the merge is one of a batch of two or more, even the plan's last batch, so a failure can still be bisected to
  its lane;
- the plan has no Verify line, so the final stage has none to run;
- the merge is a fix round's: every fix-round merge runs its Verify, the last one too.

### Start it

Pick **A plan file** and paste the plan's absolute path. The launcher parses it as you type and will not
start until it parses:

![A relative path is rejected](images/orchestrator-guide/10-plan-preview-error.png)

A plan with no Depends lines and no Verify is flagged **serial** and **unverified** before you start:

![A serial, unverified plan](images/orchestrator-guide/11-plan-preview-serial.png)

The sandbox plan: five tasks, five lanes, longest chain 2.

![The sandbox plan parsed](images/orchestrator-guide/12-plan-preview-ready.png)

A real one, the backlog cleanup plan its own lead wrote and then handed back: 13 tasks, 13 lanes, longest
chain 6. The preview line under the path is the fastest check that the Depends lines say what you meant.

The longest chain also sets how a run ends. The backlog chain is Task 2 → 3 → 4 → 6 → 7 → 13. Once the eight
independent tasks had landed, the run went one task at a time, with two of its three slots empty. `dag status`
reports such a stretch as `dependency-wait`, naming the task each waiter needs (the rail's Run section reads
"… waiting on …"). `parallelism-wait` ("waiting for a slot") means every slot is busy. To shorten that tail, cut
Depends lines in the plan. Raising parallelism won't help. When slots are short, the engine gives a free one to
the ready task with the longest chain of tasks waiting behind it, then by task id, so a chain does not queue behind
tasks nothing depends on.

Parallelism is one run's width, counted in live workers: a task whose commit is under review holds its lane, so no
task of that lane starts beside the reviewer, but not its slot. Runs share no worker cap: memory is the only
machine-wide limit (workers, reviewers and plan commands below Final run at below-normal CPU priority), and
only a new worker ever waits for memory: it starts once the machine's available memory covers the median of the
last 8 peaks learned for its project (`memfootprints.json`; 3.5 GB for a project not seen yet). Reviewers and every
plan command start at once and count their median while starting. A worker's Setup rides its worker's admission; a
detached tree's Setup (base check, Verify bisect) and the submit-time Setup take no claim, and a detached tree's
runs before its command's claim. Nothing is reserved for a running tree: what it uses is already out of the
available figure, and a just-started one counts its median only until its memory shows up (a few seconds, at most
30), so one tick cannot start a burst on the same free memory. When available memory drops under 1.5 GB, the engine
pauses one spiking worker per tick, the youngest first, never a reviewer or plan command, and resumes it before its
5-minute prompt cache would expire (at most 3 minutes), as memory recovers. While another run waits, a run refills only
to its share of the 8. A task held back stays pending and starts
on a later tick, within 30 seconds of a worker finishing or memory freeing up; `dag status` still lists it as
ready to dispatch. With no worker live anywhere, one always starts.

![The backlog plan in the launcher](images/orchestrator-guide/24-plan-dialog-backlog.png)

The New run window lists the parsed plan's tasks with a model column that follows the Workers picker. On
Reviewer picks a Model line reads `<model> · plan` and a task without one reads `at review`, under the mix line
`N set by the plan · M picked at review`. On any other workers setting a task without a Model line reads the
workers model, a Model line is struck through, and the mix line reads `all on <model>`, plus
` · plan lines ignored` when the plan has any.

**Start run** submits the plan immediately. There is no approval step from you and no lead. The engine's plan
reviewer reads the plan first ([The plan review](#the-plan-review)), and the first layer dispatches once it
passes. The launcher passes no spec of its own; the plan's `**Spec:**` line names it. On a branch-landed run the
engine commits the plan and that spec to `wave/<runId>` at submit. A plan with no Spec line runs without one.

![A plan run executing](images/orchestrator-guide/13-plan-run-started.png)

The engine launches a lead only at the first judgment event, with the orchestration rules as its prompt and
the event as its first line. A failed plan review is one. A plan that lands and ends its final stage passed or
unverified, with nothing to decide, never gets a lead: the engine closes the run, seals its evidence and merges
it back itself.

The sandbox plan (`orch-guide-demo/docs/plan.md`) was written to need judgment three ways, and the rest of
this guide uses what happened to it: task 1 sets `status.txt` to `broken` so Verify fails after it merges,
tasks 2 and 3 both rewrite the one line of `greeting.txt` so the second merge conflicts, and task 4 asks a
product question the plan's notes tell the lead to forward.

---

## The plan review

Both flows submit a plan file, and the engine reviews it before any worker starts. The dag's status reads
`plan-review`, and the scheduler dispatches nothing until the review passes or the lead accepts it. A dag
submitted as JSON, with no plan file, and a fix round skip it.

**Which review a plan gets.** A plan file whose tasks list fewer than 30 different files between them
(`FullReviewMinFiles`) takes the **fast track**: one [light review](#the-light-review) instead of the two rounds
below, no review of each task ([A task's review](#a-tasks-review)), and one [end review](#the-final-stage) in the
final stage. The track is decided once, at the first plan-file submit, and stored on the dag (`fasttrack`); a later
fix round's tasks never change it. A JSON dag never takes it. A larger plan gets the full review below, and so does one with a task that
lists no files, since its size is unknown. The number of tasks plays no part, and the lead is not told the limit:
when it was 4 tasks, leads packed large changes into 4.

Every full-review reviewer is a fresh session in the tree where lanes land. It reads the spec (or, with no spec, the plan's
design canvas), the plan and the files they name. The full checklist is that:

- every requirement in the spec has a task;
- no two tasks edit the same file without a Depends between them;
- each reason a Depends line gives holds: the dependent task really uses what it names;
- types, functions and flags have the same names in every task that mentions them;
- each claim the plan makes about existing code (what calls what, what a test asserts) holds in the tree;
- each state model or interface a task defines covers its whole lifecycle: what it does when what it depends on
  is absent, closed, replaced, re-ordered or owned elsewhere, and which side wins a concurrent change;
- no task waits for another's long implementation when it needs only its interface: the interface lands first
  as its own small task;
- each task states its acceptance criteria and names the tests that prove them;
- the commands the plan names exist;
- no Setup, Check or Verify command, and no task step, names a path a task of the plan creates, unless that
  task is among the step's Depends (Final may);
- no Verify, Check or Final command, and no task step, rebuilds the environment on every call (a scratch
  worktree, a package install per call): the engine already prepares each tree;
- asked only of a plan with no Setup (no Setup line and no `.arc/setup`), where each tree gets the main
  checkout's linked `node_modules`: a task that changes a `package.json` or lockfile comes with a Setup line that
  installs;
- every task that changes a view, a visual state or an interaction names the scenario step that shows it, and
  Final runs that scenario; with a Prototype, every board has one.

A reviewer also reports gaps in the spec and places where the spec and plan contradict each other. It only reads,
and ends with `wsh jarvis dag planreview pass "<summary>"` or `wsh jarvis dag planreview fail "<findings>"`. A
reviewer that ends without a verdict, or runs past 20 minutes, is replaced once; one that is lost twice is **lost**.

**On the full path, round 1 runs two reviewers at the same time,** each on the whole checklist, neither seeing the other's work. The
**Full review** runs on the reviewer route and is the only one that picks models ([Model picks](#model-picks)). The
**Second pass** runs on the Light reviewers route. A second independent pass catches what one reviewer misses;
splitting the checklist into narrower lenses, as an earlier build did, cost as much as the full reviewer and rarely
changed the outcome, so it was dropped. Rounds stored by that build still show their lens titles.

The round settles once no reviewer is still reviewing: one `plan-reviewed` event, one wake. It passes when both
reviewers passed, or the full reviewer passed and the second pass was lost. A lost second pass does not fail the
round, since the full reviewer ran the same checklist; the round's text says `Did not finish: Second pass (<why>).`
A lost full reviewer fails the round. When nothing failed and only the full reviewer was lost, the lead is told to
submit the same plan again.

**The merged findings** are every failed reviewer's text, whole and attributed, full review first, separated by a
blank line:

```
[Full review] <its findings>

[Second pass] <its findings>
```

A reviewer that passed is named on a closing `Passed: …` line.

The engine does not dedup across reviewers; the lead does.

- **Pass:** the workers start, and the lead gets a quiet `plan review passed; workers are starting: …` line. One
  reviewer's pass while others still review does nothing.
- **Fail:** the lead wakes with the merged findings. It revises the plan, puts any spec change to you, and runs
  `wsh jarvis dag submit` again. While no task has dispatched, a resubmit replaces the failed proposal and opens
  review round 2. A plan run started without a lead gets one launched by this wake.
- **Reading it:** the dag's status reads `plan-review` both while reviewers work and after a round failed, so
  `wsh jarvis dag status` prints a `plan review <state> round=N` line: `reviewing` with its age and each reviewer's
  state, or `failed` with the start of the findings and who it waits on. `dag submit` prints the same line for the
  round it opened. A submit whose reply does not come back in time reads the dag again and says whether the plan
  landed, did not land (resending is safe), or that it cannot tell. The DAG view shows one chip per reviewer, and
  the timeline's **Plan reviewed** row one line per reviewer.

**Round 2 is one follow-up reviewer** (**Round-2 follow-up**) on the Light reviewers route. It does not review the
plan afresh. It gets round 1's merged findings and the plan's changes as a diff against the plan round 1 read (and
the spec's, or "The spec did not change."). It confirms that each round-1 finding is fixed or soundly declined, and
checks only the changed lines against the full checklist. Its verdict has one line per round-1 finding, then any new
findings. On a Reviewer picks run it picks models too, with round 1's pick for each task listed beside it. A lost
follow-up fails the round.

- **Round 2 fails:** the lead must put it to you, as a **Plan review** ask: the plan's path and one line per
  finding, which opens as the review dialog ([Answering the lead](#answering-the-lead)). If you say to proceed
  anyway, it runs `wsh jarvis dag planreview accept "<your reason>"`, and dispatch starts on the plan as it
  stands.

A lead's resubmit replaces the plan, not your settings: the run's workers setting and both reviewer routes stay, a
change you made in the run sheet before it included, and on Reviewer picks the follow-up is asked for picks again.

### The light review

A fast-track plan gets one reviewer, titled **Light review** (lens `light`), instead of two rounds. It starts with
a brief the engine builds in code, so the lead's reasoning stays out of it. The pack, in this order:

- the plan's commands (Setup, Verify, Check, Final), `none` for one the plan does not give;
- each task's id, title and full text;
- the dependency edges the engine parsed, the same lines the full reviewers get;
- the spec inline, or with no spec the Prototype canvas's path;
- the contents of every file the tasks' `**Files:**` lines name, as they are in the landing tree. A path that does
  not exist yet is listed as `(new: it does not exist yet)`. A file is cut at 1000 lines and the whole pack at 5000
  lines; past a cap the path stays, with a line saying how many lines were left out and that the reviewer reads
  the rest from the tree.

The pack leaves out the plan's path and its header prose. The reviewer can still read the repository, so a file the
pack misses can be found. Its checklist is six of the full checklist's items, worded as the full review words them:

- every task that changes a view, a visual state or an interaction names the scenario step that shows it, and
  Final runs that scenario (with a Prototype, every board has one);
- no two tasks edit the same file without a Depends between them, and each Depends reason holds;
- the plan's claims about what calls what hold in the tree, and every file and caller a task changes is on its
  Files line;
- the spec and plan do not contradict each other, and the spec has no gap the plan falls into.

It ends with `wsh jarvis dag planreview pass` or `fail`, the way a full reviewer does, and is replaced once if it
ends without a verdict or runs past 20 minutes.

**Picks.** On a Reviewer picks run the light review runs on the reviewer route and picks each task's model, as the
full reviewer does ([Model picks](#model-picks)). On every other run it runs on the Light reviewers route and
picks nothing.

**A lost reviewer is replaced.** With no second round, a plan never dispatches without a verdict. A light reviewer
lost after its one respawn is replaced by a fresh light reviewer in the same round, up to `MaxLightReviewers` (3) a
round; the lost rows stay visible in the Agent tree. After the third loss the round settles as lost: the lead is
woken to run `wsh jarvis dag submit` again with the same plan, which opens a fresh light round. If the route keeps
failing it puts that to you, and `wsh jarvis dag planreview accept "<your reason>"` dispatches the plan unreviewed.

**Pass:** the workers start, as on the full path.

**Findings:** the lead wakes with them. It revises the plan file and runs `wsh jarvis dag submit` again. If the
plan is still small enough, the resubmit replaces the tasks and **dispatches with no second review**. The plan review reads
`accepted` with the stored marker `Amended` set, and its `plan-reviewed` event carries `amended: true`. Every
surface that would say the human accepted it says `amended by the lead` instead: the tree row, the sessions row,
the lead card, `dag status`'s plan review line (`the light review failed, then the lead amended the plan and it
dispatched`), and the verifier's brief, which lists the light review's findings so it checks each against the tree.
`wsh jarvis dag planreview accept "<why>"` still works, to proceed on the plan unchanged when no finding holds; it
leaves `Amended` unset. A resubmit that lists 30 files or more leaves the fast track and opens the full round 1 (Full
review and Second pass, with no follow-up prior); if that round fails, the Round-2 follow-up comes next, as above.
Light rounds do not count toward `MaxPlanReviewRounds`: the engine reads which rounds were light from their
reviewers' lenses.

### Model picks

On a run whose workers setting is Reviewer picks, the full reviewer (in round 2, the follow-up) also picks a model
for every task the plan gives no Model line. Its brief lists those tasks and the rule: `sonnet` only for a mechanical, tightly specified
task (a copy of an existing pattern, a field threaded through, prose against written code), `lead` for anything
with a design choice, with one line on why. Its pass carries one `--pick` per listed task:

```bash
wsh jarvis dag planreview pass "<summary>" --pick "t-2=sonnet: copies the existing row pattern" --pick "t-3=lead: picks the precedence rule"
```

The shape is `t-N=<sonnet|lead>: <reason>`. `wsh` refuses anything else before sending it (`Task 2=sonnet`,
`t-2 sonnet`, a missing reason). The server refuses the pass, naming the task,
for a missing pick, a pick for a task with a Model line, an unknown or repeated task, an empty reason, a reason of
more than one line or over 200 characters, and a `sonnet` pick when the claude harness cannot run a worker here
(it says to pick `lead`). The reviewer then resends. A run not on Reviewer picks refuses any pick, and a second pass's verdict with a pick
is refused on any run.

A fail carries picks the same way, and may leave tasks out; those stay on the lead's route. The picks are applied
to the held tasks at once, so the banner shows them while the review is failed. A resubmit replaces the tasks and
drops them, and `planreview accept` dispatches on them. `accept` itself takes no `--pick`.

The picks are applied in the same write that records the verdict, so no worker starts without its pick. `sonnet` puts
the task on Claude Code · `sonnet`; `lead` leaves it on the lead's route. Tasks the review did not pick for (a task a
failed review left out, a fix round's tasks) run on the lead's route unless they have a Model line.

**Where picks show.** The run's timeline lists them under the **Plan reviewed** row, one `t-N · <model> · <reason>`
line each. A task card whose model differs from the run's workers model carries a tag, `<model> · plan`,
`· review`, `· you`, `· escalated` or `· pinned`, and the task's peek in the DAG view names where its worker
model came from (`plan's pick`, `reviewer's pick`, `your pick`, `escalated`, `pinned`, `workers route`,
`same as lead`). The graph header shows the workers setting and the reviewer route as chips.

**Changing a pick.** While a task the reviewer put on `sonnet`, or one you changed, has not started, the live DAG
view shows a banner, "Plan review passed and put N of M tasks on sonnet. They run as picked unless you change
them.", and a **Model picks** panel above the timeline rail. Each row has a `sonnet | <lead>` toggle, the reviewer's reason, and
`waiting` or `you changed it`. **Put waiting tasks back on <lead>** moves every waiting picked task at once. A
task counts as waiting until it first dispatches; after that its row reads `running on <model>`, and a change is
refused with the task's state, shown on the row. A started task keeps its model; to move it, retry or escalate it.
Your change wins over the plan and the reviewer (rung 1 of [Routes](#4-routes)), and the reviewer's reason stays on
the row. Both banner and panel go away once every listed task has started; the cards and rail keep the source.

---

## Watching a run

### The run sheet

Open a run from the Waiting tray, **Sessions**, or right after **Start run**. Top to bottom:

- **Word**: the run's word, as every surface says it (planning, reviewing plan, plan to approve, running, blocked,
  verifying, final failed, lead wrapping up, landing, land held, landed, done, failed, cancelled, or who stopped),
  and whose a wait is after it: "final failed · waits on you", "blocked · lead has it".
- **Meter** (one segment per task) and chips: elapsed, worker minutes, landed, answered, forwarded,
  unverified, attention.
- **Timing** (orchestrator runs): one bar per activity (Planning, Execution, Task review, Merge & Verify,
  Final verification, Landing / wrap-up) on a since-launch axis. Collapsed while the run runs, with a line
  naming the executing tasks and what is still ahead of them; open on a finished run. Activities overlap, so
  the rows do not add up.
- **Questions for you**, when you hold any.
- **Tasks**: one row per task with its state and an action: **Open in Agent ↗** for a live worker, **View
  child run** for a finished one, **Open DAG ↗** for one blocked on a merge. Then a `next:` line saying what
  the run is waiting for.
- **▸ timeline**: every run event, newest first. **open the full timeline ↗** opens it in the DAG view.
- **Settings line**: `engine · orchestrator · lead … · parallelism … · workers …` with **Adjust**. A
  fast-track run ends it with a `fast track` chip, tinted as a mode, after the approvals word. `wsh runs show`
  ends the same run's route line with `  fast track`, and the run card's route text with `· fast track`.
- **Timeline and tree on a fast-track run:** the plan review's one reviewer reads **Light review**, a lost one's
  replacements as further **Light review** rows; the review's row reads `amended by the lead` when the lead's
  resubmit cleared it. Tasks go from running to done with no **Reviewing** state. The final stage's steps include
  **End review** (step key `review`, with a `final-step` event of that step in the timeline), and its end reviewer
shows as a stage session in the Agent tree and the run's sessions, titled **End review** (the timeline's session
row reads **End reviewer started**).
- **Dock**: **Open DAG**, **Open lead ↗**, **Ask Jarvis**, **Cancel run**.

A 13-task run a minute after its plan went in — every task listed with the reason it is not running yet
("waiting on …", "not dispatched yet"), the first three dispatched, and the settings line under them:

![A 13-task run executing](images/orchestrator-guide/21-run-executing.png)

The timeline is the most useful thing on the sheet when a run needs you. This is the sandbox run recovering
from its conflict and failed Verify, then taking the answer to its question:

![The run timeline](images/orchestrator-guide/16-answered-timeline.png)

### The DAG view

**Open DAG** shows the task graph with a **Lifecycle** rail (filters All / Task / Attention). Clicking a node
opens its peek beside it; a second click, a background click or `Esc` closes it. The peek's action bar has buttons
only when the node needs a decision: Retry / Skip / Escalate… on a failed or stalled task, Approve / Send back on a
failed review, Resolve on a blocked merge or failed Verify, Merge on a lane end the engine is not merging itself. **Cancel** in its header cancels the DAG.

![The Route DAG view](images/orchestrator-guide/17-dag.png)

### The Agent surface

The Agent tree groups agents by project and nests a run's workers under its lead ("◆ name"), with a chip
for live workers or "N done". Finished workers fold under **✓ N done**. A worker row reads `t-4 · Pick the
sign-off` with its lane and state. Its header links back to the lead (**↑ lead**) and names its lane.

In the Terminal view, the details rail (`d`) carries a **Run** section for a lead (progress, lanes, health, the
last timeline rows, held questions) and a **Task** section for a worker (**plan · Task N ↗**, Lead, Lane, Depends
on, Result). In the Rendered view there is no rail: the header's run link opens the run as a **Run** tab in the
workspace pane beside the transcript (Tasks, Asks, Activity, Graph).

![The sandbox lead after its run finished, with the run section in the rail](images/orchestrator-guide/19-lead-rail-done.png)

A goal-led lead reporting what it submitted, with its run row above it in the tree ("◆ backlog-cleanup ·
working · 0/13 done"). The lead stops there; the engine wakes it when it needs a decision:

![The lead after submitting its plan](images/orchestrator-guide/22-agent-tree-executing.png)

A landing doesn't wake the lead. Each task that passes review queues a line (`t-4 passed review: …`, on the fast
track the line its merge posts) that rides on
the lead's next wake, and the run-finished wake carries whatever is left, so the lead learns what landed without a
turn per task. A wake reads its action first, then the questions, then `Unverified:` (what passed reviews could
not verify), and the recaps last under `Since your last wake:`. `wsh jarvis dag status` shows each task's result and latest review. While the lead
waits at its prompt, its row reads `watching`; its Workflow mark stays accent, without the pulse, while a worker,
reviewer or Verify is at work, and goes muted only when nothing is.

---

## When the run needs judgment

The engine wakes the lead by typing one self-contained line into its terminal (for example
`wake: Verify failed after merging task t-1 (exit 1): --- FAIL: TestLand (0.02s). wsh jarvis dag status t-1`). A
task's wake carries the first fact to act on, on one line: the first line of a failed review's note, of a failed
task's detail, of the Verify output that names a failure, or the files a merge conflicts in. It ends with
`dag status <task>`, which prints only that task. A wake that does not turn the lead to working within 30 seconds
is retried once; after that the lead counts as not responding and its events come to you. A lead whose process exits
counts as stopped within a few seconds, whether or not a wake was due
([The lead or a Quick worker stopped](#the-lead-or-a-quick-worker-stopped)).

| Event | The lead | What reaches you |
|---|---|---|
| **Plan review failed** | revises the plan and runs `dag submit` again; after round 2, asks you, and on your word carries each accepted finding into the pending tasks it affects with `dag amend` (every task still waits), then runs `dag planreview accept "<your reason>"` | spec changes, and a second failed review |
| **Merge conflict** at a lane merge | resolves it where lanes land (the run's branch tree, or the checkout) and `git add`s it without committing, then `wsh jarvis dag merge <task> --continue`, which commits the squash | a blocked item that says the lead has it; yours once the lead forwards it or stops |
| **Verify failed** after a merge | fixes it, commits, `dag merge <task> --continue` (re-runs Verify at HEAD) | same |
| **Review failed** twice, or the reviewer couldn't do its job | reads the findings in `dag status <task>`; `dag sendback <task> "<guidance>"`, `dag approve <task>`, retry, escalate, skip or forward | forwarded review failures |
| **A passed task with a note for later tasks** that the engine could not deliver (nothing unfinished follows the task, or a named task already finished or without a live terminal) | amends the pending tasks the note affects (`dag amend`), or tells a running one (`dag tell`) | nothing |
| **A worker's question** | answers from the spec, plan and code; a product or scope call it asks you itself, with what it checked and its recommendation, and relays your choice with `dag answer` (it checks `dag asks` first, in case you answered on the run sheet) | its own ask, and any question it has not answered within **10 minutes**, which moves to you with `dag answer` refused to the lead from then on, even while its own ask is open |
| **Task failed** with its retry spent | `dag retry`, `dag escalate --model`, `dag skip`, or forwards | forwarded failures |
| **Worker hung** (15 min silent, process alive, no ask pending) | same as a failure | same |
| **Worker may be stuck** (worktree unchanged 20 min while active) | `dag tell`, `dag retry`, `dag escalate`, or lets it run | same |
| **Worker never started** (5 min after spawn, its terminal's shell never came up) | `dag retry` | same |
| **Worker ended its turn** (3 min idle at its prompt, its run still open, no ask pending) | reads its last message in `dag status <task>`, which says whether its complete did not land or it stopped on a question asked in prose, then acts as on a failure; the engine never retries it, since its work may be done | same |
| **Worker's last turn failed** (idle after its provider refused the turn, for example a lapsed subscription or a model the account cannot run) | reads the provider's words in the wake; a retry on the same route is refused the same way, so `dag escalate --model`, `dag skip`, or forwards | same |
| **Worker exited without reporting** (process gone while its task still runs: a reboot, a lost exit event) | same as a failure | same |
| **Final stage failed** | writes a fix plan and runs `dag submit --round --plan <fix plan>` (tasks only: the round runs the run's own Verify, Setup, Check and Final, and a fix plan naming different ones is refused); puts it to you when no round is left or the fix is a product call, and on your `One more round` submits with `--granted "<your words>"` | a failed last round, or a product call |
| **Run finished** | fixes and commits what the landed tasks left behind, writes a judgment-only report to a file (a line per task, its decisions and why, wrap-up commits, open issues; the engine records landed commits, worktrees left behind, counts and unverified reasons in the sealed record), runs one round for the open issues inside the goal when the wake says a round is left, and adds the rest to the run's effort (on an autonomous initiative they stay in the report); fixes a land conflict the wake names, and only reports any other land blocker (never touching uncommitted changes that are not its own); then completes on its own with `wsh jarvis complete --report <file>`, which lands the branch and prints `landed <sha>` or `held: <reason>` for its report | a question only when a decision is needed (a failed verification or a deviation), then the Done face |

In `dag status`, a running worker that has written nothing lately reads `idle Nm`, or `running a command Nm · <tool>`
while its processes are busy (a long test writes no transcript); a flagged one reads `stuck? <reason>`. Each done task shows one presence line naming its non-empty report sections and
the pull command, e.g. `t-3 report: differs, not verified, found not fixed (wsh jarvis dag report t-3)`; a legacy report
reads `t-3 report: unstructured (wsh jarvis dag report t-3)`.

### A task's review

Tests are not the only check. A worker ends by committing, writing its report to a file the engine names outside
every worktree (`%LOCALAPPDATA%\arc-work\tmp\reports\<dag>\<task>.md`), and running
`wsh jarvis complete --commit $(git rev-parse HEAD) --report <that file>`. The report is five sections, in this
order: `## Done`, `## Differs from plan`, `## Not verified`, `## For later tasks`, `## Found not fixed`, each with
`None` when empty and nothing before the first heading. The server refuses a task worker's `complete` without
`--report`, or with a report that doesn't parse, and prints the template in the refusal; leads, spikes, reviewers and
the final verifier are not held to it. A report written before this format falls back to being read whole.

Each section reaches the reader that acts on it: the lead's review-pass wake (a fast-track task's merge lines) carries
Differs from plan, Not verified and Found not fixed (and For later tasks only when nothing unfinished follows the task), later tasks get For later
tasks by plan edge, and the final stage lists each landed task's Not verified. A section over 2500 characters is cut
at a line and ends `… <N> more characters: wsh jarvis dag report <task> <section>`; that command (sections `done`,
`differs`, `not-verified`, `for-later`, `found-not-fixed`) reads the rest. At the lead's seal the engine records the
tasks' sections, the counts, the told messages and the worktrees left behind; `wsh runs show` and the run sidebar
render that record.

**On the fast track there is no per-task review.** A task whose worker finishes with a commit goes straight to
done and merges; it never reaches **reviewing**, a fix round's tasks included, and the Review fields on its node stay
empty. Its code is judged once, by the [end review](#the-final-stage) over the whole merged diff. The review's other
duties move to the merge, none dropped:

- the lines a review pass posts reach the lead when the merge lands the task instead: the quiet line naming the task
  as merged, and one caveat line each for the worker's Differs from plan, Not verified and Found not fixed. They
  ride on the lead's next wake and wake nothing themselves. A dag that merges nothing (outside git) posts them when
  the task is done. The task's For later tasks section goes to the lead only when no unfinished task follows it,
  as on the full path;
- a task's For later tasks reaches its dependents with no routing at merge: a dependent can only dispatch after the
  task is done, and every dispatch reads each done ancestor's section;
- a worker's Not verified still becomes one of the final stage's unverified reasons;
- the task's goalpost findings go into the end review's brief, which must pass or fail each by name.

The rest of this section is the full path. When a worker finishes with a commit, the task goes to **reviewing** and
the engine starts a reviewer in the task's lane worktree, on the reviewer route (the lead's unless you picked one, see [Routes](#4-routes)). The
reviewer reads the task, the spec, the worker's whole report and `git diff` of the task's commits. It checks the
change against what the task asked for (missing requirements, contradictions of the spec, cut corners, changes
outside the task), and ends with one command. The engine lists in its brief every path the task's commits change
that the task's `**Files:**` line does not name; the reviewer fails each one the task does not call for unless
Differs from plan names it. A requirement the report itself admits is unmet fails; a cosmetic point the task does
not require passes with a note.

- `wsh jarvis dag review pass "<summary>"`: the task lands as before. The reviewer checks the worker's For later tasks
  section instead of relaying it. `--downstream "<note>"` reaches the task's unfinished descendants (plus any
  `--for t-3,t-5`): the engine adds it to the prompt of a task that hasn't started and types it into a working one's
  terminal, and the lead reads where it went on its next wake. It wakes the lead only when no unfinished task
  follows. `--for` alone forwards the worker's For later tasks to the tasks named; it is refused when that section is
  None or the report is a legacy one. The section goes to the lead only when nothing unfinished follows the task.
  Adding `--unverified "<what, and why>"` records a check the task asked for (a test, a screenshot, a live run)
  that the diff and the report show was not done. The lead's `passed review` line prints it whole, first; `dag
  status` prints it under the task and in the report; and it becomes one of the run's unverified reasons at the
  final stage.
- `wsh jarvis dag review fail "<findings>"`: the first time, the task goes back to a worker in the same worktree,
  starting from the rejected commit with the findings in its prompt. The second time, it goes to
  **review-failed** and the lead wakes.

The reviewer also gets the task's goalpost findings: arc-mod watches a Claude Code task worker's edits and
commands for ones that lower a check (a skipped or deleted test, a loosened assertion, `--no-verify`), and reports
each to the engine with `wsh jarvis dag goalpost`, which records it on the run as `task-goalpost`. The reviewer's
brief lists them after the worker's report, and the reviewer must pass or fail each one by name in its note: pass
it when the task or spec calls for it, when the report explains it, or when the final diff no longer shows it;
otherwise fail the task. pi workers are not covered: the guard is a Claude Code mod.

A reviewer that ends without a verdict or runs past 20 minutes is replaced once; a reviewer that commits has its
verdict thrown out. Either way the task goes to review-failed after that. A worker that reports no commit is not
reviewed: the task is done, and the lead's next wake says `t-N finished without reporting a commit` with the
worker's closing note.

On a review-failed task the lead (or you, from the DAG) can `approve` it (overrule the reviewer; it lands as it
is), `sendback` it with guidance for one more round, or `retry`, `escalate`, `skip` or `forward` it.

The lead steers later tasks with `dag amend <task> "<note>"` (added to the prompt of a task that hasn't started)
and `dag tell <task> "<text>"` (typed into a running worker's terminal, logged as `lead told t-N`).

### Merge conflict and failed Verify

On the sandbox run, tasks 2 and 3 both landed, and the second merge conflicted. The sheet flagged it as
**blocked-merge** with a `resolve-merge` action, and the engine launched the plan run's first lead with the
conflict as its wake. Other lanes keep merging meanwhile:

![A blocked merge](images/orchestrator-guide/14-merge-conflict.png)

The lead resolved `greeting.txt` as the plan's notes said, committed and ran `dag merge t-3 --continue`. Task 1
had landed in the meantime with `status.txt` set to `broken`, so both merges' Verify runs failed; the engine
woke the lead with both lines in one message, it restored `status.txt`, committed, and continued both. The
timeline above records the whole sequence, conflict to **Verify passed**, in about two minutes.

While the lead has a conflict, a refused merge or a failed Verify, the run is not in the Waiting tray: its row under
**Runs** reads "blocked · lead has it", and there is nothing for you to do yet. It becomes yours, with the commands to
settle it by hand, when the lead forwards it (`wsh jarvis dag forward`) or stops. A new failure of that task, or a new
attempt at it, is the lead's again.

To do it yourself: fix the tree where lanes land (the run's own branch tree, which the card names), commit, then `resolve` on the DAG node (or
`wsh jarvis dag merge <task> --continue`).

### A worker asks a question

A worker's question goes to the lead first and stays off your Brief. While the lead holds it, the details
rail's **Run** section shows it with a countdown ("lead is answering · Nm left") and a **Take over** button
that moves it to you; the lead's `dag answer` is refused from then on.

A question the lead forwards, one it does not answer within 10 minutes, and one you take over all show up
under **Questions for you** on the run sheet, with the lead's note:

![A forwarded question](images/orchestrator-guide/15-question-for-you.png)

Pick an option or type an answer and **Send answer**. The worker continues, and the timeline records
`t-4 answered` (above). The sandbox worker wrote `ciao`, the option picked on this card.

### A task fails or hangs

A failed or stalled task shows on its row and in the DAG with `retry`, `skip` and `escalate`. The lead gets it
first; you see it when it is forwarded or the lead has stopped. Retry and escalate stop the worker they
replace, so before you retry a stalled task, check its lane worktree, `%LOCALAPPDATA%\arc-work\wt\<8>-t-N` (the
full-id or a legacy path in the cases [Where a run lands](#2-where-a-run-lands) names), for recent
writes: a worker that is still writing files is alive, and the stall signal is wrong.

A task whose dispatch fails before a worker exists, because its worktree could not be made (`worktree-failed`)
or its worker tab could not be opened or started (`spawn-failed`), is dispatched again by the engine on its next
tick, up to three times in a row. Each one is a **Task retried** row and wakes nobody; the retry rebuilds
whatever tree the failed attempt left. Only when those are spent does the task fail and the lead wake. A route
that does not resolve, a missing harness and a failed Setup are not retried: the task fails at once.

To move a task to another model, use **escalate…** in the DAG's detail panel under the graph (it opens a
route picker, then **Re-queue on model**). Escalation is one hop per task.

A task worker whose process ended reads "its process exited" on its task. Its page on the Agent surface offers the
same Retry, Skip and Escalate as the DAG; once the task has moved on, the page offers none and says the task runs in
another session.

### The lead or a Quick worker stopped

When a lead, or a Quick run's worker, exits with its run unfinished, or you close its tab, Arc notices within a few
seconds. A run with no submitted plan gets a **Worker exited** or **Lead exited** row. The run says
who stopped, "lead exited" or "worker exited", in five places, each with the way back:

- the agent's row in the Agent tree, or the run's own row once a lead's tab is closed, and the agent's header;
- its Cockpit tile. A stopped Quick worker has one, though a live one has none;
- the run's row under **Runs** in the Hub;
- the Hub's Waiting tray, under **Stopped runs**;
- a card on the run's page, which also says what is left standing.

A lead given up on while its process still runs reads "lead not responding"; one that could not be started reads
"lead failed to start".

The way back depends on whether the run has a submitted plan:

- **Relaunch lead** (after `dag submit`) starts a replacement in a new tab, and the old tab stays for its transcript.
  The replacement's prompt is the events the stopped lead missed rather than the original plan. It refuses while the
  lead is still running and answering.
- **Resume** (a Quick run, or a lead that stopped before `dag submit`) restarts the agent in its own session
  (`claude --resume`, `pi --session`), in its tab or, when that was closed, a new one, with a one-line nudge to
  check the working tree and continue, never the task again. A workflow scan whose picks are stored is nudged with
  the picks instead. The run reads Executing and the timeline gains a **Worker resumed** row. Claude and pi runs that
  recorded a session have it; any other offers **Cancel run** alone.
- **Cancel run** ends the run. It stands beside the way back in the Waiting tray, on the run's page and in the
  agent's header; the Runs row has **Cancel**, which does the same. The tree row and the tile have no room for it, so
  they show it only when there is nothing to resume.

A refusal shows its reason under the button. Relaunch lead and Resume clear all five. After `dag submit` so does a
restart from the lead's page, or a message that gets a lead that was not responding to work again. A Quick worker, or
a lead that stopped before `dag submit`, needs **Resume**: its run stays blocked until then.

The stopped agent's tab stays, with its transcript, while its run is unfinished, also over an Arc restart. Opening it
does not start the agent again while the run is blocked; a lead that stopped after `dag submit` with its run still
executing can start again when its terminal is opened, which clears the stop. Cancelling closes a Quick worker's tab. A Quick worker started before
2026-12-16 has no kept tab: its row leaves the tree when it exits, and **Resume** opens a new tab. A judge or check
session the engine starts still closes when it exits.

After `dag submit` the engine keeps merging and verifying without a lead. The timeline shows **Lead wake failed**,
which also has **Relaunch lead**, and every judgment event and lead-held question comes to you. A blocked task keeps
its own item below the stopped lead's, with its commands, so you can act on the task by hand or bring the lead back
first. Until then, answer from the run's page and act with the DAG buttons or `wsh jarvis dag`. A stalled task with no
live lead is retried once by the engine itself, so it does not park the run; a second stall waits for you.

On an autonomous run the engine relaunches the lead itself: the places above read "lead exited · restarting", with no
button, and the Waiting tray lists nothing ([Autonomous runs](#autonomous-runs)).

### The app restarted mid-run

A Quick run, or an orchestrator run before `dag submit`, whose worker was running when the app quit or crashed gets an
**Interrupted by restart** row, and Arc resumes it in its own session at once. One it cannot resume stays **Blocked**
and reads as a stopped agent, above.

A run after `dag submit` is the engine's: its watchdog picks the dag up again at boot, and its lead is resumed in its
own tab. A lead that cannot be resumed reads as stopped.

### The engine is stuck

A scheduler tick that has not finished in 76 minutes, or a merge-point Verify that has held the project checkout
for 94, is in a wait the engine cannot end. The tick threshold is the tick budget (`scheduleTickTimeout`: 8 tasks
× (the 5-minute tree checkout + the 2-minute `SetupTimeout` + a 60s spawn budget) + 10 minutes = 74) plus one
Setup holding the dag lock (remaking a vanished tree); the Verify one is `VerifyTimeout` (20) plus one tick budget (`pkg/orchestrate/watchdog.go`). Each is the longest a
healthy tick or Verify can take, so a report means a wait nothing will end rather than a slow one (a failed
batch's bisect, which runs Verify again under the same claim, can still be reported while it works). The timeline
gains an **Engine stuck** row, the lead is woken to put it to you, and the server log (`waveapp.log`) gets a dump
of every goroutine, taken at the report. The other runs keep being ticked. Nothing in the run advances until Arc
is restarted; after a restart the dag resumes from where it was, as above. The row is reported once per stuck tick or Verify.

### Autonomous runs

An orchestrator run's **Approvals** setting is **Ask me** (everything above) or **Autonomous** (the profile's run
defaults, the new-run launcher, `wsh runs start --autonomous`). On an autonomous run the lead answers what would
otherwise reach you, takes the option it would recommend, and records each call and why in its report:

- **The path and the spec.** A bounded goal or a spike goes ahead without your yes; an architectural one records
  its decisions in the spec and submits with no spec review question. It never asks `Needs a design`: Design
  first, and `wsh jarvis design` from a lead, are refused on an autonomous run because nobody is there to design
  with. A run that carries an approved design plans from it with the same autonomous rules.
- **Plan review failed after the last round, or its reviewer was lost.** It carries the findings into the pending
  tasks with `dag amend`, then runs `dag planreview accept "autonomous run"`; a resubmit past the last round is
  refused with the same instruction. Spec changes while it revises are made and recorded.
- **Worker questions, failures, stalls, conflicts.** `dag forward` is refused: the lead decides (answer, retry,
  escalate, skip or send back). A worker question past its 10 minutes stays with the lead, which is woken again.
- **Final stage failed after the last round.** It completes with the plain `wsh jarvis complete`, never
  `--force-land`; the land stays held and the report says so and why.
- **A lead that stops after `dag submit`.** The engine relaunches it by itself as soon as it exits, up to 3 times a
  run, and the lead's questions wait for the replacement. Meanwhile the run reads "lead exited · restarting" and
  nothing is asked of you.

What still reaches you: an **Engine stuck** row, a lead that stops before `dag submit`, and a stopped lead the engine
could not relaunch or has already relaunched 3 times: it reads as stopped, with **Relaunch lead**, and its questions
come to you as on an Ask me run. The
Gatekeeper still stays out of orchestrator runs, the engine plan reviewer still reviews the plan, and **Take over**
on a worker question still works.

The setting can change mid-run, from **Adjust** (the run sheet's settings line, or the **Run settings** dialog the Route DAG modal's header opens) or the palette's **Go
autonomous** / **Ask me again**. Turning it on answers the lead's own waiting question (`Needs a design`, plan
review, the land question) with one line telling it to decide, wakes it with the autonomous rules, and hands the
worker questions you were holding back to the lead; a waiting question whose picker takes no typed answer stays with you, and the save says so.
Turning it off wakes the lead to ask you again from its next decision; calls it already made stand. A run with no
lead yet gets no wake: its lead reads the setting when it starts.

---

## Steering a live run

- **Talk to a worker.** Type into its terminal on the Agent surface. What you type is logged on the lead's run
  as a `you told t-2 · …` row and in `dag status`, so the lead sees it at its next wake. It wakes nobody.
- **Change parallelism or the workers' route.** **Adjust** on the settings line, or in the Route DAG modal's
  header (which opens a **Run settings** dialog with the same controls, and **Save settings** / **Use for new
  runs** in its footer) → **Worker parallelism**, **Worker route** → **Save settings**. It applies to dispatches
  from then on.
  **Use for new runs** saves the run's settings to the project's Profile, so the next run starts this way (a finished run offers
  the same button in its dock, under **Ran with**). Shape, machine and the lead's route are fixed at launch, and nothing
  already running changes. The **Worker route** picker also offers **Reviewer picks**, and a **Reviewers**
  picker beside it sets the reviewer route ([Routes](#4-routes)). The profile's run defaults set the same pair
  in the **Worker route** row (which includes **Reviewer picks**) and the **Reviewer route** row below it.

  ![Adjust on a live run](images/orchestrator-guide/23-adjust.png)

- **Cancel.** **Cancel run**, and the DAG header's **Cancel**, always confirm first, with **Keep running** to
  back out. With workers live the dialog reads "Stop N running workers and cancel this run? Completed phases,
  transcripts, and artifacts are kept."; with none live (every task merged, the lead wrapping up) it says the
  run stops and work on its branch that has not landed stays there. Confirming kills the running workers and
  skips every task that had not started.

---

## The final stage

A run is not done when its last task lands. Once every task is terminal and merged, the dag's status reads
`finalizing` and the engine runs a final stage on the merged result. The dag is `done` only when that stage ends
passed or unverified.

**Where it runs.** In the run's landing tree at `wave/<runId>`. It never runs in the shared checkout: a run with
no landing tree (see [Where a run lands](#2-where-a-run-lands)) gets no final check, and the stage records why as
unverified.

**The steps.** Check, Verify and Final run one after another; the verifier runs after them when the plan has a
Final line, and alongside Check and Verify when it has none. On a fast-track dag the end review (step 5) runs
beside all of them:

1. **Check**, the plan's Check line, on the merged result (20-minute limit). A non-zero exit fails the stage,
   unless Check already failed on the base at submit: then the stage goes on and reports it as unverified.
2. **Verify**, the plan's Verify line with `ARC_VERIFY_CHANGED` unset, on the merged result (20-minute limit). A
   non-zero exit fails the stage. Each test it reports flaky in `ARC_VERIFY_FLAKY` becomes an unverified reason.
   It is also the only Verify of the plan's last merge ([The last merge](#the-last-merge-skips-its-verify)).
   Passing ticks no chunk: a chunk is done when the run lands ([Who wraps up](#who-wraps-up)).
3. **Final**, the plan's `**Final:**` command, in a POSIX shell with `ARC_FINAL_OUT` set to a fresh directory
   for its screenshots and reports (`<data dir>/final-shots/<dag>/<round>`, outside every tree). Exit 0 passes.
   Exit 3 means it could not verify, and its last output line becomes an unverified reason. Any other exit, or
   running past 30 minutes ("timed out"), fails the stage with the output tail. Whatever the exit, the engine
   then stores the round's screenshots on the stage (`shots`), from an optional manifest
   `$ARC_FINAL_OUT/shots.json`: a JSON array of
   `{ "name": string, "files": string[], "steps": [{ "step": string, "state": "pass"|"fail"|"skip", "detail"?: string }] }`,
   one entry per scenario, file paths relative to `ARC_FINAL_OUT` with forward slashes (`shotsmanifest` is
   set). Without one, or with one over 1 MiB, unparseable, or with another state (logged as `dag <id>: reading
   shots.json: <why>`), every `*.png` under `ARC_FINAL_OUT` becomes an entry of its own, sorted by path, named
   for its file, with no steps. A file path that is absolute, on a drive, or climbs out with `..` is dropped. A
   fix round keeps the finished round, shots included, in the dag's `pastfinals`. The round directories stay
   30 days: wavesrv sweeps older ones at startup and every 4 hours.
4. **The verifier**, a fresh session in the final tree on the reviewer route. Its brief names the spec and plan,
   `git diff <base>..<head>` of the run, `ARC_FINAL_OUT`, the `**Prototype:**` canvas, and every unverified
   note so far. It checks that the combined change does what the spec asks, and looks for breaks where tasks
   meet: code one task changed that another uses, a name two tasks spell differently, behavior two tasks both
   touch. It compares screenshots to the canvas's boards structurally (which elements, their order, copy,
   controls at that width), never by pixels, and classifies each difference as allowed (listed in the spec's
   Deviations) or a defect. It only reads, never runs the plan's commands, and ends with
   `wsh jarvis dag final pass "<summary>" [--unverified "<what, and why>"]` or
   `wsh jarvis dag final fail "<defects: each, where, the fix>"`. A verifier silent past 20 minutes, or ending
   without a verdict, is replaced once. One lost twice adds the unverified reason
   `the verifier did not finish: <why>`.

5. **The end review**, on a fast-track dag only. With no per-task review, one fresh session on the reviewer route
   (spawned as `end reviewer`, a stage session tracked on the stage and kept across a restart) reads the whole merged
   diff, `git diff <base>..<head>` of the run. Its brief has the spec and plan paths, every landed task's text with
   the paths its lane's merge changed that the task's Files lines do not list, the worker's Differs from plan and
   Not verified, and every goalpost finding, which it must pass or fail by name. It looks for real bugs, weak or
   missing tests, acceptance criteria not met or not proved, edits outside a task's files, and mismatches with the
   spec (a difference the spec's Deviations section lists is allowed). It only reads, does not run the plan's
   commands, and gives its verdict with the verifier's command, `wsh jarvis dag final pass "<summary>"
   [--unverified "<what, and why>"]` or `wsh jarvis dag final fail "<findings>"`: the server routes it to the end
   review when the caller's run id is the end review's. It has 20 minutes to give it; a session that gives none is
   replaced once.

**When the end review starts and ends.** It starts as soon as the stage's tree exists: on the landing tree at once
when the plan has no Check, Verify or Final line, otherwise as the tree step ends, so it runs alongside Check, Verify
and Final. The stage then waits for its verdict: while it waits alone the run's row reads `final: end review reviewing`, and
beside a running step it reads `· end review alongside` or `· verifier and end review alongside`. A Check, Verify or Final
failure stops a verifier working alongside, but not the end review, so every failure reaches the lead in one fix
round. A failed end review's findings join the stage's Detail after any command or verifier detail, as a block opened
by `[End review] `, so the lead's fix plan covers them with the rest. A pass's `--unverified` note becomes the
unverified reason `end review: <note>`; an end review lost twice adds `the end review did not finish: <why>`. When it
settles it records a `final-step` event with step `review` (its `ms` runs from the stage's start). A rerun of a
failed stage and every fix round run the end review again, over the whole run's merged diff, so a fix is judged in
context and no fix-round code lands unreviewed. Ending the stage by hand stops a reviewing end review.

**When the verifier starts.** With a Final line it starts only once Final is done, unless a step failed, since
it reads Final's screenshots and reports. With no Final line it starts on the merged tree as soon as the tree is
ready, while Check and Verify run, so the stage takes about the longer of the two instead of their sum; its brief
says the commands are running rather than that they passed. A verdict given before they finish waits for them.
A Check or Verify failure fails the stage with that command's output whatever the verifier said, and stops a
verifier still working; their unverified reasons join the verifier's. The tree is made once and removed once
both are done. With no Check, no Verify and no Final line, the stage goes straight to the verifier.

A server restart mid-stage runs Check and Verify again in the tree the stage recorded. A verdict given while they
ran is held in memory only, so after a restart the verifier, whose session ended with it, is replaced.

**Ending a stuck stage.** You can end a stage stuck in any running step, from the run sheet's **End final
stage** or with `wsh runs end-final <run-id> unverified|failed "<reason>"`. It stops the running commands and
the verifier, and records the reason on the stage as `ended by the human: …`. Unverified finishes the dag done but
unverified. Failed is a verifier's fail: the lead plans a fix round from the reason, so cancel the run instead
when you want no fix round.

**Could not verify.** In the final stage Check and Verify, like the Final command, may exit 3 when they cannot
reach something they need, a service that is down or a tool that is not installed. The stage reads that as
unverified, `Check `<cmd>` could not verify: <last output line>`, and goes on to the next step, instead of failing
and handing the lead a fix round no code change could pass. At a merge point an exit 3 is still a failure.

**Rerunning a failed stage.** When a stage failed on something outside the code and you fixed it, run it again
from **Rerun final stage** (the run sheet, the Final verification pane, or the palette) or with
`wsh runs rerun-final <run-id>`. It runs in the same round, so it spends no fix round. A lead that is still
running is told to drop its fix plan, and the stage's outcome wakes it as before. A fix round already submitted
refuses the rerun, since the stage is then no longer failed. A run whose land the failure held lands by itself
once the rerun passes or ends unverified, unless you dismissed that hold. A done run's lead gets no wakes.

**The outcome:**

| Outcome | When | Then |
|---|---|---|
| **passed** | nothing failed and nothing is unverified | the dag is done; the lead gets `run finished` with the outcome |
| **unverified** | nothing failed, but there is a reason: a test a merge's or the final stage's Verify reported flaky, an exit 3 from Check, Verify or Final, the verifier's `--unverified`, a reviewer's `--unverified` note, a plan with no Verify, or you ended the stage unverified | the dag is done; the `run finished` wake lists every reason in full |
| **failed** | Check, Verify, Final or the verifier failed (an exit 3 from a command is unverified instead), or you ended the stage failed | the lead wakes with the failure in full; you can rerun the stage once you fixed a cause outside the code |

`wsh jarvis dag status` prints the stage as `final <state> round=N commit=… out=<ARC_FINAL_OUT>`, then each
`final unverified:` reason and a `final failed:` detail, whole.

**Watching it run.** While a command runs, the stage names it in `step` (`tree`, which makes the tree and runs
Setup when the stage makes its own, then `check`, `verify`, `final`), with when it started and its output tail,
published at most every 10 seconds as merge Verify's is. Status adds `step=<step> (<elapsed>)` to the stage line.
In the cockpit the run's row reads `final: running Verify`, `final: running Final`, `final: verifier reviewing`
(with `· verifier alongside` while a verifier works beside Check and Verify; a fast-track stage adds `end review`
as in the steps above, and reads `final: end review reviewing` while it waits on that alone). From the moment the dag is
finalizing the Agents tree has a **Final verification** row under the run, before any verifier session exists:
focused, its pane shows the step pipeline, the running command, the output's last lines and End final stage, and
its rail the round, commit, tree, reviewers route and step list; when the verifier starts, the same row becomes
its session. The lead's rail carries a Final verification block and reads Verifying. In the DAG view the stage is
the last node, with an edge from every task nothing depends on; selecting it opens its peek beside the node with the plan's
commands, each step's state, the output and End final stage. A step's time comes from its event, so a step whose
event is no longer held shows its state with no time, and the round then shows no total. Each step that ends records a
`final-step` run event (`round`, `step`, `ms`, `ok`), so a run's timeline shows where the stage's minutes went.
Each round that ends records one `final-ended` run event (`round`, `outcome`: passed, unverified or failed),
whatever decided it, so the rail and the timeline can say the stage passed, not only that a command did.

**The fix round.** On a failed stage the lead writes a fix plan in the plan format and runs
`wsh jarvis dag submit --round --plan <fix plan>`. A run whose final stage passed or finished unverified takes the
same round for the open issues inside its goal that a worker can fix, when a round is left: the run-finished wake
ends with a line saying whether one is. The fix plan's tasks are appended as `t-(n+1)…`, with its
own numbers and Depends mapped on. Each description opens with `Fix round N: this is task K of the fix plan at
<path>`, so its worker reads the fix plan, not the run's. The dag keeps its Verify, Setup, Check, Final and
Prototype. On a branch-landed run the fix plan is committed to `wave/<runId>` first, and the new tasks cut from
the landing tree's head. A fix round skips the plan review, and each of its tasks is reviewed on the full path; on the fast track they
are not, and the end review judges the round's fix in the next final stage. When its tasks
land, the final stage runs again as the next round. The final stage runs at most three times on its own
(`MaxFinalRounds`): the first round and two fix rounds. `--round` is refused, with the reason, while the stage is
still running or when no round is left. After round 3 fails, the wake tells the lead to put it to you, with
`One more round` among the options beside `Land anyway` and `Keep the land held`. On that answer the lead submits
the fix plan with `dag submit --round --granted "<your words>"`, which the engine accepts only after a failed last
round on a run that is not autonomous, and posts your words to the channel. The granted round is the last again, so
a failed one comes back to you the same way. The lead also puts it to you when the fix is a product call.

**This repo's Final command** is `node scripts/cdp/final-verify.mjs [scenario...]`. It starts a dev app from the
final tree, runs the named `verify:ui` scenarios (all of them with none named) and writes into `ARC_FINAL_OUT`:
`cdp-shots/` (with `index.html` as the contact sheet), `shots.json` (the manifest above, one entry per
scenario with its screenshots and steps), `dev-app.log`, `waveapp.log` (the app's own log)
and `tauri.final.json`. A dev app from the main checkout is usually running, so the final one
shares nothing with it: its own CDP port, a Vite port from 5175 up (passed as `cargo tauri dev --config
tauri.final.json`), a fresh store under `%LOCALAPPDATA%\arc-work\final\stores\` (a short path, since wavesrv's
`wave.sock` must stay under Windows' 108-byte socket path limit; dropped after the run with the WebView2
profile inside it),
a cargo target dir under `%LOCALAPPDATA%\arc-work\final\` (`target`, `target-1`, `target-2`: one per build slot,
each paying one cold build), and its own `dist/bin`: it unlinks the tree's `dist/bin` and `src-tauri/target`
junctions first. It builds with `task dev:prep`, then starts the app through `npm run dev` (`cargo tauri dev`), unless
the slot's `wave-tauri.exe` was built from the same `src-tauri` files and `tauri.final.json` (a stamp beside the exe
records which): then it starts Vite and that exe directly, with `ARC_DEV_APP_PATH` pointing the exe at this tree's
`dist`, and skips the cargo build a new tree path otherwise forces. It sets `ARC_DEV_NO_GLOBAL_INSTALL`, so the run's branch installs no agent hooks or
`~/.arc/bin/wsh`, and its wavesrv writes nothing in `~/.claude`, `~/.codex` or `~/.pi`. Three final stages run at once, one per build slot (`BUILD_SLOTS`), since a stage runs the
`wave-tauri.exe` it builds in its slot's target dir; a fourth waits for a slot (`ARC_FINAL_LOCK_WAIT_MS`, default
10 minutes) and then exits 3. A tree branched before the move still builds under the legacy `arc-final`; old and
new scripts key each slot's lock on that legacy `arc-final` path, so they exclude each other. It stops only the
processes it started. It exits 3 with a reason when the app does not
come up within its boot budget (`ARC_FINAL_BOOT_MS`, default 10 minutes). Otherwise it exits with verify.mjs's
own code: 0 pass, 1 a scenario failed, 2 an unknown scenario name. `ARC_FINAL_DEV_CMD` replaces the build and
the start with one command.

---

## When the run ends

The sheet goes to **Done**: tasks, commits landed, wall clock, worker time, and **evidence sealed**. **What
landed** lists each task's commit; **Sealed evidence** has the diff stat and the lead's summary. The evidence
also seals the run's outcome from the final stage (`passed` or `unverified`, with the reasons) and the tokens
it spent.

![A finished plan run](images/orchestrator-guide/18-done.png)

Finished workers stay on the Agent tree under **✓ N done**. Opening one shows its read-only transcript
("Session ended · landed `<sha>` · read-only transcript"), starting with the worker contract it was given,
and the rail names the branch it committed on:

![A finished worker's transcript](images/orchestrator-guide/20-done-worker.png)

### Landing back

A branch-landed run's work reaches its base without you. When the run completes (the lead's `complete`, or the
engine closing a lead-free run), the engine seals the evidence, then merges `wave/<runId>` into the base branch in
the project checkout. The merge is `git merge --no-ff` with the plan's title (else the goal's first line) as a
conventional subject, typed from the branch's own commits (`feat(cockpit): Shared Surface Toolbar`). Every land gets that subject, whether the engine starts it or you do with
`wsh runs land` or **Retry land**: all of them go through one land function. The merge commit also deletes the
run's plan and its fix plans (a plan is deleted once it ships; the spec stays, and so does a plan with unstaged edits in the checkout), so no wrap-up commit has to; each
stays recoverable from the branch's docs snapshot with `git show <merge>^2:<path>`. It then removes the landing tree and
deletes the branch; the evidence keeps the branch's tip. Landing is its own step with its own state (`pending`,
`landed`, `held`). The lead's `wsh jarvis complete` waits for it and prints the outcome, `landed <sha>` or
`held: <reason>`, before the lead's session ends, so the lead's report can say where the land stands
(a second `wsh jarvis complete --report <file>` replaces the report). The lead's tab stays, with no process, so the
finished run stays in the Agent tree until you close it or restart Arc. The lead tab of a cancelled run, or
of a run an autonomous conductor started, closes by itself. A lead-free run's land runs in the background.

Before merging, the engine takes these steps:

- If the branch moved past the commit the final stage verified, or the base took commits since the run forked, it
  merges the base into the landing tree without committing and runs Check, then Verify with `ARC_VERIFY_CHANGED`
  listing what differs from the verified commit. It then aborts that merge. When the base has not moved and
  every changed path is Markdown, it skips Check, which cannot scope itself; Verify still runs.
- It removes an untracked file in the checkout that is a version of one the run adds, such as the spec or plan the
  lead wrote or adopted there before submit: the one the run adds, or any the run's branch held before, including a
  docs snapshot a resubmit amended away (its reflog keeps it), so a spec the run revised still replaces its original.
- The land notes the base commits that arrived after that check, "merged onto N commits that landed on <base>
  during the run; the combination was not verified".

It **holds** the land, with a reason, and leaves the checkout as it was, when:

- the final stage failed or has not finished;
- the run started on a detached HEAD;
- the checkout is on another branch;
- the checkout is stopped mid-merge, mid-rebase or mid-cherry-pick;
- the checkout has staged changes;
- an untracked file in the checkout differs from every version the run held of one it adds;
- the land's Check or Verify fails (a Check that already failed on the base at submit only adds a note), or
  the run conflicts with the base in the landing tree;
- the landing tree is stopped mid-merge;
- the merge conflicts (it is aborted, and the reason names the files);
- git refuses to overwrite uncommitted edits to files the merge touches (the edits stay).

Uncommitted edits to other files do not hold it, and survive the merge.

At run finished the engine checks what the land would hold on, so the lead can act or report it while its tab is
still open. It runs the land's cheap checkout checks (branch, mid-operation, staged changes, unstaged edits to files
the run changes, a differing untracked file, a detached HEAD) and `git merge-tree` of the branch against the base,
which touches no tree. The wake ends with one line per blocker, each saying what the lead may do:

- a conflict: "The land into <base> will conflict in <files>: merge <base> into this tree, resolve, commit, then
  complete". The lead's `wsh jarvis complete` checks again and is refused while the conflict stands.
  `wsh jarvis complete --hold-land` completes anyway, for when the human decides to leave it, and the land then
  holds as above.
- uncommitted changes in the checkout: they belong to another session or to you, never to the lead, so the wake
  tells it not to commit, stash, restore or delete them, only to name them in its report.
- any other checkout state (another branch, a git operation in progress, a detached HEAD): yours to clear; the
  lead leaves the checkout alone and reports it.

The checkout and the base can still change between the wake and the merge; whatever arrives then holds the land,
and `complete` prints that hold.

A hold made only by uncommitted changes in the checkout (staged changes, unstaged edits to files the run changes, a
differing untracked file) clears itself: the watchdog re-runs the land's checkout check every 30 seconds and lands
the run once those changes are committed, stashed or moved aside, with the force the land was given. A hold on a
failed final stage lands by itself once a rerun of the stage passes or ends unverified. Every other hold waits
for you. A dismissed hold is not retried.

A held land raises a **land held** item in the Hub's Waiting tray: "The run's branch was not merged back: <reason>". It
is yours at once when only the checkout holds it, since nothing tells the conductor of that; in a conducted run any other
hold is the conductor's first, for its five watching minutes. For
a hold on uncommitted changes its line says the run lands by itself once they are gone. Otherwise clear the reason,
then run `wsh runs land <run-id>`, which retries and prints where the land stands. The Jarvis
peek's row does the same with **Retry land** (a branch you merged by hand lands at once), and **Dismiss** drops
the item for a branch that will never land: the branch stays, and a later retry that holds raises it again.
`wsh runs land <run-id> --force` lands a run whose final stage failed; it is your call only. When the last final
round fails, the lead asks you what to do with the land, with at least **Land anyway** and **Keep the land held**.
On **Land anyway** it completes with `wsh jarvis complete --force-land`, and the land that follows skips the
failed-final hold; every other hold still applies. Otherwise it completes as usual and the land holds until you run
the command above.

A done run whose outcome is unverified, or whose land carries a note, raises an **unverified** item ("Finished,
but N things were not verified.") naming each reason. It holds nothing, since the run is done. It stays until you
read it and press **Acknowledge** on its row, or run `wsh runs ack <run-id>`.

`wsh runs show <run-id>` prints all of it:

- `usage`, the tokens per role, with the lead's wrap-up counted once sealed;
- `outcome` with each `unverified:` reason;
- `land <state>` with the held reason or the merge commit, and each `note:`.

`wsh jarvis dag status` prints the same token totals as a `usage` line (`lead … · workers … · reviewers … ·
plan-reviewer … · verifier …`), then one `t-N usage:` line per task for its worker and reviewer. The lead's total
counts every lead session, a relaunched lead's included. A transcript that can't be read is not read as zero: the
line ends `(N unreadable)`. The totals are tokens only; cost stays in the cockpit.

The backlog run finished on 2026-09-18 after 3h12m of wall clock and 5h46m of worker time. All 13 tasks landed
as 13 squash commits on `backlog-cleanup`, and a merge Verify passed after every one of them. One earlier
attempt had timed out and been re-run. Its Done face:

![The backlog run done](images/orchestrator-guide/27-backlog-done.png)

The finished DAG shows the plan's shape. Eight independent tasks ran up to three at a time, and the
t-3 → t-4 → t-6 → t-7 → t-13 chain ran one at a time behind them:

![The backlog run's DAG, done](images/orchestrator-guide/26-backlog-dag-done.png)

### Who wraps up

Done doesn't mean finished. The work after the last merge splits four ways:

| Work | Whose job | On the backlog run |
|---|---|---|
| The run's report | **The lead's.** Its rules (`OrchestrationRules`, `leadprompt.go`) have it fix and commit what the landed tasks left behind in docs (a code defect is never a wrap-up commit: with a round left, round work goes to a round. Round work is what a worker can fix in the feature the run built or a file it changed, older issues and missing tests or scenario steps included), write the report to a file, and add each open issue as a pending chunk on the run's effort, the plan's `**Effort:**` line or else the one picked in the composer (creating one if the run has neither). On an autonomous initiative the open issues go in the report alone: its conductor takes each in or defers it, and Arc refuses a chunk added by any agent of the run. Then it completes on its own with `wsh jarvis complete --report <file>`, without asking whether to. It asks you first only when a decision is needed: a failed verification or a deviation that needs your call. An unverified outcome never blocks completion. | Not written. The rules then said "write the report …, then `wsh jarvis complete`". The lead ran `complete` first, and the engine closed its tab before it could recover. The sandbox lead did the same. |
| Closing the initiative's tracker chunks | **The engine's.** A task names its chunks with `**Chunk:**` lines after its Depends line, and when the run lands the engine marks each one done, once, with the land commit and every task that built it. A held land, a failed final stage or a cancelled run ticks nothing; a forced land ticks. A chunk that a skipped task names stays open, and one already done is left alone. A run with no landing tree ticks when its final stage ends passed or unverified. | The plan gave it to workers through a header line they never saw. The tracker read 3/16 with all 13 tasks landed. |
| Merging the branch back | **The engine's** ([Landing back](#landing-back)); **yours** when a land is held. | The run landed on the project checkout's branch, and merging it was left to the human. |
| Checking what the final stage could not, committing anything | **Yours.** The unverified item names what nothing checked. | Four fixes still need a live check once the branch is on `main` and running in the dev app. |

Both gaps the backlog run hit are closed in code: `wsh jarvis complete --report <file>` seals the report the lead
wrote, and `**Chunk:**` lines let the engine close the tracker. If a sealed summary is still a half-sentence, the
lead ran `complete` without `--report`, or the engine closed the run itself because the lead could not be woken when
the DAG finished. Either way a later `wsh jarvis complete --report <file>` still attaches the report and replaces
that summary.

### What the backlog run left open

The run merged to `main` as `cf2fe485`. This list is the single record of what it left open; the rows it
closed in `docs/open-issues.md` point here.

- **Four fixes needed a live check in the dev app; all four passed on 2026-09-21.** Restart `task dev` on the
  merged `main` before re-running any of them — three are backend changes, and a `wavesrv` started before the
  merge doesn't have them.
  - **F25, hung agents** (`1f116196`): freeze a Claude Code agent mid-work, for example by suspending its
    process. After 3 minutes its row should read `hung · no output Nm`. **Passed**, firing at ~2m45s of true
    silence: the displayed stamp leads real silence by up to the 30s publish throttle, which errs toward
    flagging and matches the intent.
  - **F22/F23, questions and answers** (`2628c6a0`): answer a plain session's question while its agent is
    frozen. Within 30 seconds the card should come back noted "answer was sent but never confirmed". Also, an
    agent kept open after its process ended (`cmd:keeponexit`) should lose its pending question. **Both
    passed**; the note came back at 39s, which is the 30s `AnswerClearTimeout` plus one 5s sweep tick.
  - **F26, a killed worker** (`646f032c`): kill a Quick run's worker process. The run should fail with a
    `worker-exited` event. Quitting the app mid-run should not fail it. **Passed.** Note the app was killed,
    not quit, and nothing reconciled runs at boot, so the run stayed `executing` until cancelled by hand.
    Since 2026-09-30 a boot marks that run **Interrupted by restart** and resumes it
    ([The app restarted mid-run](#the-app-restarted-mid-run)). Since 2026-12-16 a killed worker's tab stays, and the
    run says so with **Resume** and **Cancel run** in
    [five places](#the-lead-or-a-quick-worker-stopped); the `stopped-agents` scenario repeats this check, and the same
    for a lead, on real runs.
  - **Chunk 8, the record peek** (`293f55ca`, frontend only): open a record peek, raise its confirm and press
    Escape. Only the confirm should close, and focus should return to the peek. **Passed.**
- **The hung overlay covers Claude Code only** (F25), and that is now the settled answer rather than an
  unmeasured gap. pi was measured on 2026-09-21: while a tool call is pending its TUI redraws an elapsed
  counter about once a second, but the moment the tool returns it renders nothing at all until the model
  replies — a minimal turn (run one `ping`, report the exit code) sat silent for 142.8s. `HUNG_AFTER_MS`
  is 180s and the frontend reads a `lastoutputts` that `blockcontroller` publishes on a 30s throttle, so
  the overlay can fire at ~150s of real silence: pi cleared a false `hung` by about 7 seconds on the
  simplest turn there is. The silence is bounded by model latency, which grows with reasoning effort and
  context, so no threshold is both safe and tight enough to be useful. Covering pi needs a liveness
  signal other than PTY bytes.
- **The frontend `deleteChannel` wrapper is gone.** It had no caller after `5827e43b` deleted the rest of the
  channel lifecycle stack. The `deletechannel` RPC and `DeleteChannelCommand` stay: `scripts/cdp/scenarios.mjs`,
  `scripts/cdp-e2e-runs-piece4.mjs` and `scripts/cdp-profile-verify.mjs` use it as their teardown.

---

## Tracking an initiative across runs

Big efforts live as initiatives (`wsh effort`, the Brief's **Initiatives** region). A run's effort is the
plan's `**Effort:**` line, else the effort picked in the composer, else one the goal names. A chunk closes when an agent runs
`wsh effort chunk status <effort> "<chunk>" done --note "…"`, or when the engine lands a run with a task that names it
in a `**Chunk:**` line (see [Who wraps up](#who-wraps-up)). When a run finishes with a round left, its lead first sends the open issues
inside the goal that a worker can fix to a round. It adds every other open issue as a pending chunk on the run's
effort, and creates one when there is none. On an autonomous initiative it adds none and lists them in its report,
for the conductor to take in or defer: Arc refuses a chunk added by any agent of a run there. To show a run against a chunk, attach it:
`wsh effort chunk attach <effort> "<chunk>" --run <run-oid>`. Expanding an initiative on the Brief shows each
chunk's status and note trail. On the backlog run the lead closed chunk 1 as already fixed, with its evidence,
before asking its first question. After that only t-4's worker closed any chunks.

---

## CLI: `wsh jarvis dag`

Inside a lead's or worker's terminal, the run is inferred. Elsewhere pass `--channel <id> --runid <id>`.

| Command | Does |
|---|---|
| `dag submit --plan <md> [--spec <md>]` | validate the plan and start the engine on it (one DAG per run); after a failed plan review, submit the revised plan again |
| `dag submit --round --plan <fix plan>` | after the final stage finishes with a round left, append the fix plan's tasks as a round |
| `dag submit --round --granted "<the human's words>" --plan <fix plan>` | after a failed last round, on the human's `One more round`: a round past the last (refused on an autonomous run) |
| `dag status` | per-task digest, the plan review's state and round, the report numbers, landed commits, Verify and merge errors, what you told workers, unverified notes, the final stage, token usage |
| `dag status <task>` | that task only: its row, its Verify or merge error, its report and review lines, what you told it |
| `dag asks` | questions the lead holds, oldest first, with every option |
| `dag answer <task> <answers-json>` | answer as the lead |
| `dag forward <task> "<note>"` | hand a question, failure, stall or conflict to the human |
| `dag amend <task> "<note>"` | add a note to a task that hasn't started; its worker's prompt carries it |
| `dag tell <task> "<text>"` | type into a running worker's or reviewer's terminal |
| `dag sendback <task> ["<guidance>"]` | one more round for a review-failed task, with your guidance beside the findings |
| `dag approve <task>` | overrule a failed review; the task lands as it is |
| `dag review <pass\|fail> "<note>" [--downstream "<note>"] [--for <task ids>] [--unverified "<what, why>"]` | a reviewer's verdict; ends the reviewer's session |
| `dag planreview <pass\|fail> "<text>" [--pick "t-N=<sonnet\|lead>: <reason>" ...]` | a plan reviewer's verdict; ends its session. On a Reviewer picks run the full or follow-up reviewer's pass carries one `--pick` per task without a Model line, and a fail the ones it can judge ([Model picks](#model-picks)) |
| `dag planreview accept "<the human's reason>"` | as the lead, proceed past a failed plan review on the human's word |
| `dag planreview findings` | print a failed plan review's findings whole, one block per reviewer; the lead's wake carries the first 2,500 characters |
| `dag final pass "<summary>" [--unverified "<what, why>"]` / `dag final fail "<defects>"` | the final verifier's verdict; ends its session |
| `dag retry <task>` | retry a failed or stalled task |
| `dag skip <task>` | drop one task that has not landed (pending, preparing, running, stalled, under review, failed): its worker or reviewer stops, its commits come off its lane, and the run goes on |
| `dag escalate <task> --model <id> [--runtime <rt>]` | re-queue on another model, once per task |
| `dag merge <task> [--continue]` | squash-merge a lane end, or finish a resolved conflict / re-run a failed Verify |
| `dag retry-cleanup <task>` | retry removing a task's worktree after its automatic attempts gave up (close whatever held it first) |
| `dag cancel` | cancel the whole run: every worker, reviewer and the lead stop, and the final stage never runs. It takes no task id; to drop one task use `dag skip` |
| `wsh jarvis complete [--commit <sha>] [--report <file>]` | finish the run or task; `--commit` scopes its evidence, `--report` seals the file as the summary (required of a task worker) |

Run-level commands, from any terminal in the project:

| Command | Does |
|---|---|
| `wsh runs start [goal] [--plan <md>]` | start a run; an orchestrator run lands on its own branch |
| `wsh runs start [goal] --spec <md> [--prototype <canvas>]` | start an orchestrator run on an approved design: a lead plans from it, with no design conversation. Paths are made absolute; orchestrator runs only |
| `wsh runs start … --worker-runtime <rt> [--worker-model <id>]` | the workers setting is that route |
| `wsh runs start … --reviewer-picks` | the workers setting is Reviewer picks; refused with `--worker-runtime`/`--worker-model` |
| `wsh runs start … --reviewer-runtime <rt> [--reviewer-model <id>]` | the reviewer route; `--reviewer-model` needs `--reviewer-runtime` |
| `wsh runs show <run-id>` | status, commits, `usage`, the task digest, `outcome` with its reasons, `land`, the report; its `route` line adds `workers=…` and `reviewers=…` when the run has them |
| `wsh runs answer <run-id> <answers-json>` | answer the run's own question (the lead's), which `runs show` prints |
| `wsh runs rerun-final <run-id>` | run a failed final stage again in the same round, once a cause outside the code is fixed |
| `wsh runs land <run-id> [--force]` | retry a held land-back; `--force` lands a failed final stage (the human's call only) |
| `wsh runs ack <run-id>` | acknowledge an unverified outcome, clearing its attention item |

From a lead's terminal only:

| Command | Does |
|---|---|
| `wsh jarvis design --kind brainstorm\|canvas` | hand the run to a design session: start it, mark the run Designing and close the lead's tab. The lead's `Needs a design` answers run it; refused on an autonomous run |

The worker and reviewer flags need an orchestrator run, like `--parallelism`. Left out, the run
takes the profile's workers setting and reviewer route ([Routes](#4-routes)).

---

## Rough edges found while writing this

Seen live on 2026-09-17 and 18 or confirmed in code; none block a run.

- **A slow Verify reads as a failed one.** Verify is capped at 20 minutes (`VerifyTimeout`,
  `pkg/orchestrate/plancmd.go`). The engine also writes the plan's Verify into every worker's contract ("Run
  `<Verify>` and get it passing before you complete", `engine.go`). So at parallelism 3 with a full-suite Verify
  (tsc, vitest, `go test ./pkg/...`), up to four copies of the suite run at once. The backlog run's first merge
  Verify ran past the cap. The task went to `verify-failed` with "timed out after 20m" and the tail of the output,
  in which every package shown had passed. The lead woke for it, timed the next package alone
  (`pkg/orchestrate`: 241s under that load), found nothing to fix and re-ran Verify with
  `dag merge t-1 --continue`. If your Verify is the full suite, lower parallelism or expect a timeout like this.
  The same load used to push a worker that was only waiting on its own test run past the stall threshold; a
  busy process tree now counts as activity.
- **The sealed summary can be the lead's previous message.** The sandbox lead ran `wsh jarvis complete` in the
  same step as its final check, so the evidence captured its mid-run update, not a report. The backlog lead
  lost more. `wsh jarvis complete` is what makes a run terminal, and the engine used to close a lead's tab the
  moment its run and DAG both were — so the lead ran `complete` mid-turn, having just said it would check why
  the tracker read 3/16, and its tab was deleted before the command returned. It never closed a chunk or wrote
  a report, and the sealed summary is that last line.

  **Fixed in `89dd3705`:** `MaybeCloseOrchestratorLead` now refuses to delete a tab whose lead process is
  still alive, and `CloseOrchestratorLeadOnExit` collects it from the lead's own exit hook instead. A
  terminal run says the work is done, not that the turn is over; only the process says that. But an
  interactive lead never exits on its own, so that left every finished lead idle in its tab (~500 MB
  each) until killed. `CloseLeadAtTurnEnd` now ends the session when the turn the run finished in ends; a lead
  the human prompts again afterwards has a later turn start and keeps its session. A done run's lead tab stays,
  with no process, so the run does not leave the Agent tree by itself, unless an autonomous conductor started it. The advice
  still stands on its own merits, though: tell a lead to do every tracker update and write its report before
  it runs `complete`, because `complete` seals the evidence from what it can see at that moment.
