# Measure what UI checks cost the machine

## Intent

UI scenario checks take too much CPU and memory on the machine the user works on. Before changing how
checks run, measure what each one takes, per phase and beside the machine's total load, over normal runs.
The fix (a lighter boot, fewer checks at once, lower priority) is chosen later from those numbers.

Why measure first: running the cockpit headless would save about 10% of a check's memory and no measured
CPU, and the other levers act on different phases. Recorded check times show the scenarios take most of a
check's time, but nobody has recorded how its CPU and memory split.

## Goals

- Every check that goes through `final-verify.mjs` (worker UI checks and Finals) records, for each phase it
  already times (slot wait, prep, app, verify), the CPU-seconds and peak memory of everything it started:
  every descendant process, which covers the boot builds, Vite, wavesrv, the dev app and its WebView2
  processes, `verify.mjs`, and the agents and shells scenarios start. Agent sessions and their subprocesses
  are a separate column.
- Each sample also records the machine's total CPU use and free memory, so the log shows what share of the
  load the check was while it ran.
- The figures appear on the timing line each check already prints, so transcripts and Final logs show them
  as they show times today.
- Each check appends one JSON line to a log on this machine, beside the build slots: when it started, its
  tree, the run id when known, its scenarios, and per phase its time, CPU-seconds, peak memory, the
  machine's figures, and how many other checks were running.
- A small script summarizes the log: totals and medians per phase, the check's share of machine load, and
  how often checks overlapped.

## Non-goals

- No change to how checks run: build slots, priorities and the boot steps stay as they are, so the numbers
  describe today.
- `task verify:ui` against the user's own running dev app, and Go test runs, are not measured.
- No headless mode, no CPU or memory caps.
- No per-process breakdown of what else runs on the machine: machine totals only.

## Anti-goals

- The sampler must not become load itself: well under 1% of one core.
- Measuring must never change a check's result: a sampler failure is reported on the timing line and the
  check's outcome stands.

## Decisions

- Every process the check started counts, since it is load the check puts on the machine; agents are a
  separate column so the summary tells the app's own load from what a scenario's agents cost.
- CPU-seconds are complete, processes that exited between samples included, by operating-system
  accounting (a job object around the stage), not polling: the build phases a lighter boot would cut are
  mostly short-lived compilers, which polling would miss.
- Memory is recorded as both peak summed working set and peak summed private bytes: WebView2's processes
  share pages, so one overstates and the other understates; the earlier ~10% headless estimate used
  summed working set.
- Memory peaks and machine totals are sampled every 5 s: fine enough for phases that last tens of seconds,
  cheap enough to leave on.
- Extend the existing timing line rather than add a new output: workers and Finals already print it.
- The log stays on this machine: it is about this machine's load.
- Machine totals are recorded beside the check's own figures: they tell whether checks are the cause when
  the machine feels slow.

## Left to the builder

- The Windows mechanism for the job-object accounting and the cheap sampling of the tree and machine totals
  (one long-lived sampler, not a process per sample).
- How agent subtrees are told apart from the app's own processes.
- The log file's exact location and field names.
- How overlap with other checks is counted.
- The summary script's output layout.
