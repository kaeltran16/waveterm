# Lead exploration batching

## Intent

Find the next orchestrator change that measurably saves cost or wall clock without weakening review or
verification. This started from Google Antigravity's Orchestrator, whose planner checks the executor's work
mid-task. Measured against Arc's run data, that idea does not pay (see Non-goals). The largest lever not yet
tried is the lead's planning phase: most of its cost is exploration turns, and leads rarely put more than one
tool call in a turn.

## Goals

- Fewer, batched exploration turns in a lead's planning phase, through one line of guidance in its planning
  brief.
- A before/after measure that decides whether the line stays.

## Non-goals

- **No mid-task check on workers.** Since late September, about 1,900 tasks were reviewed and 77 rejected
  (87 rework rounds). A rework round took 5.2 min at the median and 16 min at p90, about 13 hours of lane time
  in total. A check run on every task pays its cost about 1,900 times to save part of that. Two cheap pieces
  already exist: cosmetic review points pass with a note, and the goalpost guard warns a worker as it edits.
  Rework already builds on the rejected commit.
- No engine-provided context pack at kickoff, no change to plan reviewers' or workers' prompts, no engine code.
- No code checks on the plan at submit, no live warning for edits outside a task's Files line, no narrower Final
  rerun: each was weighed and judged too small for its cost.

## Anti-goals

- The line must not trade plan quality for speed: a lead that skims instead of reading what the plan touches
  is a failure even if turns fall.

## Baseline

81 lead-written runs done since 2026-11-15, before the first task spawn: $1.58 median lead cost, 21 turns,
8 min to first spawn, peak context 121k. Exploration turns are 71% of that cost. Tool calls per turn average
1.09; 7% of turns have two or more. The global instructions leads already load ask for batched tool calls, so
the line may not move the rate; the measure exists to find that out.

## Decisions

- **One line in the lead's planning brief:** put independent reads and searches in one turn. Why: the cost is per
  turn (each turn re-reads the context), not per result size.
- **Where it goes:** the launch prompt's planning brief, which runs started from a goal ("Plan from the goal") and
  from an approved design share. Fix plans, plan revisions, the rules that return after a compaction and the plan
  skills don't get it. Why: they come after the measured phase, and they explore little.
- **Lead only.** Workers already batch more (17% of turns), and reviewers are short sessions.
- **Keep or revert on the numbers the line is for.** Over the next ~10 lead-written runs on a build that has the
  line, keep it only if the share of turns with two or more tool calls reaches at least 14% (baseline 7%) and
  exploration turns per task fall against the baseline. Any other result, including only one of the two moving,
  reverts it. Why: doubling is large enough to see over ~10 runs, counting per task removes most of the
  run-size swing, and a line that changes nothing should not stay in the brief.
- **Plan quality can force a revert.** The measure also prints plan-review findings per task about files or
  callers no task lists. A clear rise against the baseline reverts the line whatever the turn counts say. Why:
  those findings are the harm a skimming lead causes, and plan review's round-1 fail rate is already near 90%, so
  it cannot show a rise.
- **The measure reuses the existing plan-phase measure**, a scratch script kept outside the run, extended to
  split runs before and after the line.
- **The keep/revert call happens later**, after ~10 lead-written runs on an installed build with the line. This
  work adds a held entry to the open-issues list with that trigger. Why: the runs that decide it can only happen
  after the change is installed. A release bump is not part of this work; the line reaches runs at the next
  install.

## Left to the builder

- The line's exact wording and where it sits in the planning brief.
- The before/after split: count runs started after an installed build that contains the change, since runs
  execute on the installed Arc.
- The prompt line gets no phrase test.
