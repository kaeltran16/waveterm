# Autonomous initiatives: from kickoff to landed implementation

Date: 2026-12-02. Source: the `autonomous-initiative-pipeline` brainstorm.

## Intent and why

An initiative goes from its creation to complete, landed implementation without the human driving each step in
between. Why: problems keep turning up while the work is done, so a design settled up front does not survive
contact with the code. The pipeline has to design as it goes and absorb new problems itself, instead of waiting for
the human to redesign and restart each chunk.

Today the run itself is already mostly unattended (since 2026-11-01, 118 of 171 orchestrator runs used Autonomous
approvals, and 111 of those finished done). What still needs the human is everything between runs: splitting the
initiative, designing each chunk, approving it, and starting each run. Conductors (one long-lived agent per
initiative that brainstorms with the human, dispatches runs and watches them) already carry most of that; over 30
days they landed 62 runs and answered 10 run asks on their own. This mode removes the conductor's asking per chunk.

## Goals

- After one short kickoff, an initiative reaches its done line with no further input from the human, unless the
  initiative stops converging, a chunk needs a person, or the human chooses to step in.
- Each chunk gets only as much design and machinery as it needs.
- The human can follow the initiative live and pause or redirect it at any time.

## Non-goals

- Changing the existing pipeline. The human-driven flow (brainstorm with the human, approve, start each run) stays
  exactly as it is, and no initiative is converted to the new mode unless the human chooses to.
- Arc originating initiatives by itself (from Radar findings, open issues or run fallout).
- A spending cap of the mode's own.
- A multi-agent engine of Arc's own: the mode composes the agents, workers and runs Arc already has.

## Anti-goals

- An initiative that keeps growing unnoticed and never reaches its end.
- Controlling the mode through a chat panel: the human acts on structured objects (the initiative, Hub cards,
  buttons) and the conductor's own terminal.
- A chunk's work landing without the review and verification a run gives it, unless it is a small change a check
  proves (decision 11, amended 2026-12-07 and 2026-12-10).
- Re-reading the same code in fresh sessions where an existing context already holds it.

## Constraints

- The initiative lead is an ordinary agent session outside any run, because run agents cannot start workers.
- Workers go through the machine's memory admission like every agent (a live claude session holds about 470 MB).
- Every run the mode starts uses Autonomous approvals.

## Approach

The initiative lead is an autonomous conductor. After a kickoff with the human, it splits the initiative into
chunks, sizes each chunk, and works it with the flow that fits: an agent with the brainstorm or design skill, a
one-task fast-track run, an autonomous orchestrator run whose lead makes the design calls, or a spec from a fork of itself
followed by a run. It answers its workers' questions itself, decides what new problems to take in, re-plans from
what each run landed and left open, and logs every call on the initiative. The human watches through the
conductor's Cockpit tile and the initiative in Hub, can pause or steer it, and is asked only at a doubling
check-in, a parked chunk, and the end.

## Decisions

### The mode

1. **A new mode, chosen per initiative.** End-to-end autonomy is opt-in; the existing pipeline is unchanged and
   nothing converts to it automatically. Why: the human-driven flow remains the right one for work where the
   human wants each start as a checkpoint.

2. **The lead is an autonomous conductor.** The same long-lived per-initiative agent the human already works with,
   running without asking after the kickoff. It starts workers with the existing agent dispatch (`wsh agents
   start`, read with `wsh agents wait` / `read`), starts autonomous runs from a goal or a spec, and keeps the
   initiative's chunks and notes current. Runs' waits already go to their conductor first, so it settles them as
   conductors do today. Why: conductors already do this work with a human in the loop; the mode removes the loop,
   not the agent.

3. **Arc wakes the conductor and restarts it.** Arc types one line into the conductor for each event that
   concerns it: a run landed or held, a chunk unblocked, a card answered, Resume, a usage limit reset. A conductor
   that has stopped (it exited, crashed, or Arc restarted) is restarted through memory admission whenever an event
   is owed to it. Why: nothing tells a conductor these things today, and without a restart one crash or restart
   overnight ends the initiative's autonomy; a conductor never holds a process just to wait.

4. **Arc compacts the conductor.** When a conductor nears the end of its context, Arc compacts it at a chunk
   boundary, as it already compacts run leads at their hand-off. A compact keeps the transcript, so the conductor
   stays bound to its initiative. Why: context grows with every chunk, nobody is there to compact it, and a fresh
   session would lose the binding and re-read what the conductor already holds.

### Starting

5. **A short kickoff with the human, then hands off.** Starting an initiative in this mode begins with a few
   questions that settle what done looks like, the non-goals, and what would make it a failure even if it works.
   After that the conductor designs and decides with no more questions to the human. Why: it is the one part of the
   design that does not drift, and it is the yardstick the conductor and the judge weigh every later call against.
   This is the first version to try.

6. **Where it starts.** The mode starts from two places: the New initiative form, with an **Approvals** choice
   (Ask me or Autonomous, named as on runs), or an existing initiative's Hub row (**Run autonomously**), which switches it into the mode with a
   kickoff for what is left. Either way the initiative exists before the kickoff and Arc starts a conductor bound to
   it, so Pause and the cards work before any run exists. Why: a conductor today is only a session whose transcript
   started a run, which is too late a binding for a mode that must be pausable from the start.

   The New initiative window takes the New run window's frame: the header with its close button, settings on the
   left (Project, Approvals with its note, Ticket, Parent initiative), the writing on the right, and a footer with a
   one-line summary, Cancel and the primary action. With Ask me the right side is the title and today's chunk list,
   and the action is Create initiative; with Autonomous it is the title and what the initiative should achieve, which
   the kickoff starts from, and the action is Start kickoff. Why: the three New windows should read as one family.

7. **The kickoff hands off and is saved.** The conductor runs the kickoff as a short brainstorm, shown in the
   workspace pane's Initiative tab in the Rendered view and in the brainstorm pane in the Terminal view. It
   ends with the landing (below), asked as the pane's last question like any other: the conductor's reason
   is the question's why, its recommendation is the pick, and the human answers. On a kickoff session the approve
   bar reads **Approve and hand off to the conductor**, names the project and the landing, and its primary button,
   **Hand off**, hands off instead of opening the New run window.
   The kickoff skips the builder check: it settles intent, not a design a run builds. Its record (done line,
   non-goals, failure criteria, landing) is saved as a short kickoff file linked from the initiative, which the judge, every brief and every
   worker read. Why: the yardstick has to reach every agent that weighs a call, in one place that does not drift.

### Landing

8. **Two landings, chosen per initiative at the end of its kickoff.** Not when the initiative is created: only the
   kickoff shows how big it is and what it touches.
   - **Initiative branch.** Every chunk's work lands on one initiative branch. Before each chunk's run starts, the
     conductor merges main into that branch and resolves any conflict as run leads already resolve land conflicts,
     so the branch is never more than one chunk behind main. It is a merge, not a rebase: history is never
     rewritten, and generated files are regenerated once per chunk. The human reviews and merges the whole diff at
     the end. Why: one reversible checkpoint for a whole initiative of designs nobody approved, with drift kept to
     one chunk.
   - **Straight to main.** Each run lands on main as it finishes; the conductor stops only at its gates (a failed
     run's second failure, a chunk needing a person, the doubling check-in). Why: each chunk is in use as soon as it
     lands, for initiatives where that matters more than one undo.

### Scope

9. **The conductor judges what new problems to take in; it checks in when the initiative doubles.** When a run
   turns up a new problem, the conductor takes it in if it judges it serves the kickoff's intent, and may move the
   done line when a run shows it was wrong. Every addition and every move of the done line is logged on the
   initiative with why. When the initiative has grown to twice its kickoff chunk count, Arc raises a check-in
   card asking whether to keep going (the count is deterministic, so code watches it, not the conductor), and the
   conductor starts nothing new until the human answers. Why: a fixed rule
   either blocks the fixes that make the work land or lets everything in; one card is the signal that an initiative
   has stopped converging.

### Working each chunk

10. **The conductor sizes each chunk and picks its workflow; not every chunk is a run.** The menu:
   - an agent with the brainstorm skill, for a design question to settle;
   - an agent with the design skill, for a mockup to draw;
   - a one-task autonomous orchestrator run on the fast track, for a single change;
   - an autonomous orchestrator run, for a bounded chunk; its lead makes and records the design calls while it
     reads the code to plan, from a brief the conductor writes (the chunk's intent, the kickoff's done line,
     non-goals and failure criteria, the run reports that bear on it);
   - a spec written by a fork of the conductor, then an autonomous run that plans from it, for a cross-cutting
     chunk.

   A brainstorm or design worker's output (a spec, a mockup) feeds the run that builds it. A chunk too small for any
   of these is folded into a neighbouring chunk's run. A chunk that changes a shared contract or UI lands
   through an orchestrator run, so task review, Verify and Final apply; a small change a check proves may take a
   quick run (decision 11). Why: chunks differ in shape, and these are the flows Arc
   already has; a run lead reads the code to plan anyway, so letting it make the design calls avoids a second fresh
   read, and a fork reuses the conductor's context and prompt cache instead of starting cold.

11. **Quick runs are on the menu for changes a check proves** (amended 2026-12-07 and 2026-12-10; first written as
    "not on the menu", then limited to changes that need no review). A small change in one area whose proof is a
    check its worker runs (a test, a command, a typecheck) takes a quick run, and small changes that share no files
    run as quick runs side by side instead of one bundled plan; a change to a shared contract or to UI keeps the
    fast track. A conductor's quick run never asks: its asks would reach
    the human, so its worker stops and says why in its report. It has no land, so Arc wakes the conductor with
    `run <id8> done` on its complete and `run <id8> failed: <reason>` on its worker's exit. It commits straight into
    the tree a live run's land also writes, so Arc starts it only with no other run of the initiative working and
    starts nothing beside it (`EC-TREE-BUSY`). Why: the owner judged the fast track's checks too heavy for chunks
    that small. On 2026-12-10 conductors had started 59 orchestrator runs against 2 quick runs since the quick path
    opened, every one as the skill routed it, so the owner widened the path, trading review for speed on small
    checked changes; the initiative "Conductor quick-run routing: evaluate" judges the trade.

12. **The fork is the harness's own in-process fork.** It inherits the conductor's context and prompt cache and
    needs nothing new in Arc; its output is the spec file, which is what the run and the human see. A pi conductor,
    which has no such fork, sends cross-cutting chunks to a run whose lead designs. Why: the fork exists to reuse
    context for free, and an Arc-started fork would need a new dispatch feature for the same result.

13. **The conductor answers its workers' questions, through the existing worker dispatch.** A brainstorm or design
    worker ends each turn on its question and goes idle, which already pushes the conductor a notice. The conductor
    reads the question and sends the answer as the line Arc would send, answering from the kickoff and what landed;
    approach questions still go to the judge, as in any brainstorm. The brainstorm pane shows the worker live, so
    the human can answer there instead. A question the conductor judges only the human can answer (it would
    overturn a kickoff decision) parks the chunk. Workers in this mode ask in their terminal, never through an
    AskUserQuestion prompt, because a worker stopped on such a prompt sends its parent no notice and its question
    goes to the cockpit instead. Why: the conductor holds the kickoff and every run report, so it answers as the
    human would far more often than a guess would, and nothing new is built for the channel.

14. **The conductor decides what runs at once.** It runs chunks alongside each other when they do not depend on one
    another, within memory admission; a chunk that needs another's result waits for it to land and is designed from
    what landed. Why: shortest wall-clock where chunks are independent, while dependent chunks still see what came
    before.

### When things go wrong

15. **A failed chunk gets one retry, then parks.** When a chunk's run ends held (a failed Final, an unresolved land)
    or a worker fails, the conductor reads the report and tries the chunk once more with a changed plan or design.
    A second failure parks the chunk with both reports, and the conductor keeps working chunks that do not depend on
    it. Why: one retry catches the common transient or plan error; a second failure means judgment the conductor
    should not keep spending tokens on.

16. **Chunks that need a person park.** A chunk the conductor judges needs a person (a deploy to a real
    environment, a ticket, an account, a decision only the owner can make) parks, and the conductor keeps working
    the chunks that do not depend on it. Why: initiatives mix code with work an agent cannot do.

17. **A parked chunk is a blocked chunk.** Hub's Waiting list already shows blocked chunks with Unblock and Done.
    Why: it is exactly the state that exists for a chunk waiting on a person.

18. **Usage limits pause the initiative.** When the Claude account hits its usage limit, the conductor starts
    nothing new and resumes when the limit resets. The initiative shows what it has spent so far. Why: a limit is
    a wait, not a failure.

### Watching and steering

19. **Live view, pause and steer.** While an initiative runs on its own, the human can follow it live (its chunks,
    its live runs and workers, the conductor's log of calls) and step in at any time: pause it, or type a correction
    to the conductor, which applies it from its next decision.

20. **No new surface.** The conductor is a Cockpit tile showing its runs; zooming it shows its transcript, where
    typing steers it as with any agent. Its calls are written as notes on the initiative's chunks, which Hub already
    shows under the initiative. **Pause** (and **Resume**) acts on the initiative, from Hub and from the conductor's
    tile: a paused conductor starts nothing new and lets live runs and workers finish. Why: the Cockpit was rethought
    around conductors, so the live view already exists; a separate view would show the same thing twice.

    In Hub, an autonomous initiative keeps today's row and opened plan, marked as the conductor's in three places.
    The row's state reads auto (live), paused, check-in or review, and the line under its title is the conductor's
    latest move. Opened, a band tops the plan: what the conductor is doing now, where the work lands, the check-in
    threshold, and the one control the state needs (Pause; Resume; Keep going or Stop; Merge). Each chunk row names
    who works it (its run and stage, the fork, or that the conductor added it), and a parked chunk offers Unblock in
    place. While the conductor drives, chunk status is read-only, since it owns it; pausing brings the status menus
    back. Why: an autonomous initiative has to read differently from one you drive, without a second plan view.

21. **Arc enforces Pause and the check-in.** While an initiative is paused or waiting on its check-in, Arc refuses
    its conductor's run starts and worker starts. This state is kept apart from the initiative's existing paused
    status, which already means something else. Why: a pause the conductor can overlook mid-turn is not a pause.

22. **Initiative-level cards are a new attention kind.** The check-in, the final review card and the done card are
    attention items on the initiative, a kind of their own beside the existing ones. Why: an agent's own ask is
    retired by its next tool call while the conductor keeps working, and a stand-in chunk would distort the chunk
    count the check-in is triggered by.

### Finishing

23. **A final report, then one card.** When the conductor judges the done line met, it writes a final report on the
    initiative: what landed, the calls it made and why, how the done line moved, and what went to follow-ups. On the
    initiative-branch landing the report arrives with a card to review and merge the branch; on the main landing,
    as a done card.

24. **The final Merge is Arc's land.** On the initiative-branch landing, the card's Merge lands the branch into main
    through the same land a run uses, with its Verify and holds; a hold shows on the card with its reason. Why: the
    merged result of a whole initiative is verified before it reaches main, in one click inside Arc, instead of a
    hand merge nothing checks.

## What the human is asked, in full

- The kickoff, once.
- The doubling check-in.
- A parked chunk: one that failed twice, one that needs a person, or a worker question that would overturn a kickoff
  decision.
- The final review and merge (initiative-branch landing) or the done card (main landing).

## Left to the builder

- The conductor's rules text for the mode.
- The format of the call log as chunk notes, and of the kickoff file.
- How Pause is stored and shown on the Hub row and the Cockpit tile.
- How the conductor learns that the account hit its usage limit, and when it resets.
- How the initiative branch's worktree is created and named.
- The context threshold at which Arc compacts a conductor.
- The wording of the check-in, review and done cards.
