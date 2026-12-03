# Idle conductors and leads on the Cockpit

## Intent

A conductor or a run's lead that is idle is usually waiting on its runs or workers, not finished. The Cockpit treats
it like any idle agent: its tile goes blank after five minutes, and it can leave the board. It should keep its tile
and its output, and its tile should say where its work stands, which an ordinary agent's tile does not.

Two terms are used throughout:

- **Conductor**: the session that drives an autonomous initiative.
- **Lead**: the agent leading an orchestrator run. Only the leads of runs that are not autonomous are covered here.

## Goals

- An idle conductor or lead stays visible on the Cockpit, with its last turn readable.
- A glance at its tile says what is in progress, how far along it is and whether it needs you.
- The whole initiative or run is one click away.

## Non-goals

- Tiles for the leads of autonomous runs, or for workers, reviewers and quick-run agents.
- A list of workers, tasks or chunks on the tile. The zoomed view has those.
- Changes to the zoomed view or to Hub.

## What would make it a failure

- Progress data that takes the tile's space from the transcript, or grows with the number of workers, chunks or runs.
- An idle lead that reads as waiting on you while its workers are running.

## Constraints

- A run can have up to eight workers at once, an initiative can have more than sixty chunks, and a conductor can have
  several runs live.
- With eight sessions open, a tile is about 340px wide in a 1440px window.
- Colors and motion come from what the Cockpit already uses.

## Approach

The tile keeps its transcript, and the progress goes in the footer every tile already has. The footer has a fixed
height, so it costs the same with one worker or eight.

## Decisions

### Which tiles stay, and when

- **A conductor stays on the board until its initiative is done.** It works in bursts between wakes, so idle does not
  mean finished.
- **The lead of a run that is not autonomous gets a tile, and keeps it while its run is live.** You may have to answer
  it. An autonomous run's lead decides alone.
- **When a run's approvals change while it is live, its lead's tile comes or goes with them.** The tile follows whether
  the lead can bring you a decision.
- **Neither moves to the Idle line because it was idle when the app opened.** That rule is for sessions with nothing
  under way.
- **Pressing d still dismisses either one, until it next finishes a turn.** You stay in control of the board.
- **After Arc restarts, an idle conductor is listed again with its last turn, and its process stays stopped until
  something is owed to it.** Stopped workers already come back this way.

- **A message you send to a conductor whose process is stopped resumes its session and is delivered there.** A tile you
  can see but not answer would be worse than none, and a message to a stopped worker already does this. It must not
  collide with a line Arc is delivering to the same conductor.

### Output

- **Every tile keeps showing its last turn, however long the session has been idle, until the tile is dismissed or
  closed.** This covers ordinary sessions too, because they go blank for the same reason.
- **The zoomed view keeps its transcript in the same way.** It reads the same output.

### A lead's tile

- **The footer has a progress bar along its top and one line.** The line names the first running tasks and counts the
  rest, then gives the stage and the number of workers running. It is as tall as today's footer.
- **The tile reads Watching while its workers run, Your turn when the run needs you, and Asks you when it has an open
  question.** Only the last two take the waiting color, so the color always means you.

### A conductor's tile

- **The footer has the initiative's progress bar and two lines, about 55px in all.** A conductor drives more than one
  run, so it says more than a lead's.
  - **Now**: the chunk in progress with its live run's stage, or what that run waits on, a count of any other chunks in
    progress, and how many chunks are done. A chunk worked by an agent the conductor started, with no run, reads
    "worker agent" in place of a stage.
  - **Next**: the next chunk, with its wake time if it has one, and the live runs and workers. The workers are the live
    runs' task workers and the agents the conductor started, counted together.
- **With nothing in progress, Now says so and the bar shows no work in progress.**
- **The tile reads Working while the conductor, its runs or the agents it started work, Watching while it only waits
  for a wake, and Your turn when one of its runs waits on you.** The word then matches what is happening. Paused and the cards that go with it
  stay as they are.
- **Selecting the tile does not list its runs.** The footer keeps its height, and the zoomed view lists them.

### Both footers

- **Long names are cut short, and extra names become a count.** Neither footer gets taller.
- **A plan too long for one segment per item draws one plain bar.** Segments would be too thin to see.
- **On a narrow tile the project name gives way to the title.**

### Interactions

- **Clicking the chunk count on a conductor's tile zooms in and opens the initiative workspace.**
- **Clicking the task count, or a segment of the bar, on a lead's tile zooms in and opens the run.**
- **Pointing at a segment of a lead's bar shows that task's name, state and time in the footer.** It names every task
  without taking space for them.
- **When a task merges, its segment changes color and the count moves on. When a chunk lands, the next one slides up
  into Now, and the count and the bar move with it.** You see what changed.
- **When a run starts waiting on you, the conductor's footer flashes once.**
- **None of this motion plays under reduced motion.**

## Left to the builder

- How the board tells that a run needs you.
- How the transcript reader learns which sessions have a tile.
- Which live check shows an idle tile keeping its output.
