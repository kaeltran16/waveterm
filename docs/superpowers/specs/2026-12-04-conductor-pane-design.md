# A conductor's own workspace pane

## Intent

On the Agent surface's Rendered view, and in the Cockpit zoom that draws the same pane, a conductor gets a workspace
pane built around the initiative it drives. Today it gets the pane made for an orchestrator run's lead: an Initiative
tab first, then a Run tab for every run it starts, plus Changes, Task and Final tabs as you click through, while the
agents it starts appear nowhere in it.

**Why:** the orchestrator pane is built around one run. A conductor has a bunch of runs and agents, so the same pane
does not fit it.

## Goals

- One place that shows where the whole initiative stands: every chunk, and the runs and agents working each one.
- What waits on you is at the top.
- Each run or agent is one click from its full detail.

## Non-goals

- A second copy of a run's or agent's view inside the conductor's pane.
- Changes to which tabs open in the pane of a run's lead or of a worker.
- A new Back control or breadcrumb.

## What would make it a failure

- Run tabs still piling up in a conductor's pane.
- The overview and the Initiative tab drifting into two views of one initiative.

## Approach

The Initiative tab grows into the overview. It already draws the title, the progress, the chunk list with notes and
the kickoff, and each chunk already names the runs and agents that work it. Adding the work lines, the wait cards and
the states to it gives one view of an initiative. A conductor's pane seeds that tab as it does today, keeps it open,
and stops opening run, task, final and Changes tabs. A separate conductor pane or a new tab kind would duplicate what
the Initiative tab draws.

## Decisions

### The pane

- **The overview is the conductor pane's fixed first tab.** It is the pane's home.
- **It has no close button while the agent is the initiative's conductor.** The pane can still collapse to its strip or
  expand over the center, as every workspace pane can.
- **A File, Boards, Session or Docs tab may join beside it.** These are things the conductor itself links or makes,
  and they stay one click away.
- **Run, task and final tabs never open in a conductor's pane, and auto-open never opens Changes there.** Those views
  live on each run's and agent's own row.
- **The conductor's own Changes tab opens only when you click its message box's files row, as for any agent.** Its own
  edits stay viewable; nothing opens it by itself.
- **A run or agent picked in the overview opens on its own row in the Agent tree**, where its own pane shows its
  detail. The tree already nests a conductor's runs and agents under it.
- **You return by clicking the conductor's row**, which sits right above them in the tree.
- **A zoomed conductor on the Cockpit shows the same overview**, and the conductor tile's chunk count opens it there,
  as it opens the Initiative tab today.
- **On the Cockpit zoom, picking a run or agent zooms onto its tile when it has one, else goes to its row on the Agent
  surface.** The Cockpit has no tree, so it stays on the board whenever it can, and the conductor is one zoom away.

### What the overview shows

- **Header:** the initiative title with its badge, "N of M chunks done", how many runs and agents are working, the
  branch it lands on, and the segment bar.
- **Wait cards, above the chunks: one amber card per thing that waits on you.** With nothing waiting, no card shows.
  - A live run's ask owned by you: the chunk, the question and its age, with a link that opens the run's row.
  - The initiative paused: since when, and a pointer to Resume, which is already in the band.
  - A chunk the conductor parked as needing you.
  - A worker agent the conductor started that asks you (a permission or a question), opening its row.
  - The check-in: the plan grew from N to M chunks, keep going? Its answer is in the band, as on the Cockpit tile.
  - The final review: the conductor's report, waiting on your merge, with the merge in the band.
  - The usage-limit and stopping states wait on no answer from you, so they get no card: the header names them, as
    the Cockpit tile does.
- **Chunks in three groups, In progress, Next and Done, each headed by its name and count.** Active and blocked chunks
  are In progress; pending and deferred chunks are Next, a deferred one with its wake; done and skipped chunks are
  Done.
- **A chunk is one row: its number, a marker, its label, and its duration or wake.** The marker is a dot while the
  chunk is worked, amber when it is blocked or its work asks you, a ring while pending or deferred, a check once done,
  and a dash when skipped, with "skipped" in place of a duration. No status word: the
  marker and the group say it.
- **Under an in-progress chunk, one line per run or agent working it:** its icon and kind, its state (for example
  "Tasks 3/5 · 3 workers", "Final", "Plan review asks you", "Working") and its age. The line opens that run's or
  agent's row. An asking line is amber.
- **A done chunk opens its landed run**, which the tree keeps in the conductor's fold of landed runs.
- **Clicking a chunk's label opens its notes, as the Initiative tab does today.**
- **Foot:** "Read-only. Ask the agent to change it." and Open in Hub, as today.

### States

- **Paused:** the paused card leads, and runs still working keep their lines.
- **Done:** the initiative is done, every chunk is in Done, and the conductor's report summary sits above the chunks with a link to the full
  report.
- **A long plan:** the bar is one plain bar instead of segments, as on the Cockpit tile. Next shows its first five
  chunks with a "N more" link, and Done folds to one line with its count, opening on click.
- **During the kickoff:** before handoff there is no work yet, so the overview's place shows the kickoff exactly as
  the Initiative tab shows it today. After handoff it becomes the overview.

### Other agents

- **Every Initiative tab shows the same overview: an ordinary agent's, a run lead's and a worker's, each of which can
  close it.** One view of an initiative. A lead's pane keeps opening it at the lead's own chunk on the Cockpit zoom,
  with that chunk's notes open. Only a conductor gets it as a fixed first tab with no run tabs beside it.

## Left to the builder

- How a run's row is found from a chunk's work ref: the lead's tab, or the landed fold.
- How a chunk parked on you is told apart from one parked until a wake.
- What a done chunk with no landed run opens.
- Which UI check scenario steps show the overview, a joined file tab, paused, done and a long plan.
