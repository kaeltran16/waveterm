# Worker cache misses: long commands as attached Arc jobs

## Intent

Sessions Arc launches for runs keep Claude's 5-minute prompt cache, which is the cheaper setting overall. Some of their
commands run longer than that, and the cache expires while the worker waits. The next turn then writes the whole
context to the cache again, at 1.25x the input price, instead of reading it at 0.1x. A cache write has no cap, so a
worker at 700k tokens pays to write all 700k.

Over 30 days, 922 worker and reviewer sessions had 247 such misses: 157 while waiting on a foreground command and 73
while waiting on a command they had put in the background. Together they cost about 9% of what these sessions cost.
Misses in contexts over 300k tokens are a fifth of the misses and 42% of the waste.

Arc should keep the cache alive through these waits, without making the work slower or worse.

## Goals

- A command a worker waits on no longer costs a full cache write, however long it runs.
- A worker waiting on its own background command no longer loses its cache.
- Workers get the same results as today: the same output, the same exit code, a failing check still a failure.
- Claude and pi workers are both covered.

## Non-goals

- Sessions on the 1-hour cache: leads, conductors, and sessions the user drives. Commands cause about 0.1% of their
  cost in misses; nearly all their misses are waits on the user, which a job cannot shorten.
- Misses with other causes: usage limits, a model switch, a wait on an answer.
- Making the commands themselves faster.
- Changing the cache lifetime of any session.

## Anti-goals

It fails, even if it saves money, if:

- a worker reads a check as passed when it failed, or reads an old result for new code;
- a worker is marked stalled, compacted or stopped because it waits on a job;
- a job keeps running after its worker or its task is gone;
- a check that would have run today cannot run.

## Approach

A long command runs as an Arc job that its worker stays attached to. If the command ends within about 4.5 minutes,
the worker gets its output as if it had run the command directly, with no extra turn. If it is still running then, the
worker gets the progress so far and asks again. Each ask is a request to the model, so the cache is renewed every time,
until the command ends. Why 4.5 minutes: workers' caches still hit 96 to 100% of the time up to 5 minutes after the last
request, and about 4% after 5 minutes 15.

Alternatives weighed and not taken: a cache read from the Arc mod during the wait (it read the full cache in only 2 of
19 tests, and a failed read costs extra); capping Claude's foreground timeout under 5 minutes (it saves about half as
much, and kills a moved command after about 15 minutes); the 1-hour cache for chosen workers (nothing at launch tells
which will miss); compacting before expiry (it drops the code the worker is about to fix from).

## Decisions

**Which commands become jobs.** On Claude, the Arc mod swaps a worker's command for its job form before it runs, when
the command asks for a timeout of 5 minutes or more, or is started in the background. A command that calls wsh is
never swapped: it talks to Arc, and a job does not carry the worker's block identity. Every other command runs as
today. Why: 172 of the 178 commands that blocked over 5 minutes had asked for such a timeout; background commands
cannot be told apart by timeout, and almost none are servers (3 of 671). Workers choose nothing.

**Which sessions.** The sessions Arc launches on the 5-minute cache: run workers, task and plan reviewers, final-stage
sessions, and workers an agent started. A pi worker has no mod to swap its commands, so its instructions tell it to use
the job form for long commands. Why: that is where the misses are.

**What the worker gets back.** An attached job returns the command's output and exit code as if it had run directly.
A wait that ends early says the command is still running, shows its newest output, and names the one command that
continues the wait. If the worker ends its turn without continuing the wait, the job becomes its background job from
that moment and sends its one end line when it ends. A worker never hears the same ending twice: an attached job sends no end line; a background job
sends its single end line, as jobs do today. The same holds when the worker's process exits mid-wait, and when the user
interrupts the wait (Esc): the command is not stopped, and the job becomes the worker's background job at its turn end
or exit. Why: a worker must read a check's result exactly as it does now.

**Waiting on a background command.** A worker that has nothing left to do but wait for its swapped background job ends its
turn as it does today, and the job's end line wakes it when the job ends. If the job is still running when the worker's
cache is about to expire, Arc sends the worker one line with the job's progress, and again before each later expiry,
for about 50 minutes. While a worker has a running job, the engine does not count it stalled, and Arc does not compact it
for waiting on that job. Jobs a worker starts on purpose with `wsh job start` get no progress lines. Why: most such waits (179 of 271) end within 5 minutes and need nothing new; only the long ones
get a line, and the same server-side line serves Claude and pi.

**How long an attached job may run.** It keeps the timeout its command asked for and is stopped when it reaches it, as
Claude would stop the command today, and the worker hears that it timed out. A background job has no limit beyond its
task's life, as today. Progress lines to a worker waiting on one stop after about 50 minutes, once they would cost as
much as the miss they prevent; the worker is then left to today's rules. A worker another agent started is parked, as
workers waiting on a job are today. A run worker, reviewer or final-stage session has no idle stop, so it stays alive
and waits at its prompt. Either way, the job's end line brings the worker back. Why: a line reads the context once,
about 0.1x against 1.25x for a miss, parking an agent-started worker frees its memory on a very long job, and a hung
command is still ended by its timeout or its task.

**When the worker goes away.** A swapped job belongs to its worker: it stops when the worker is stopped by the user or
closed, or its task is cancelled. Parking a worker that waits on its job is not a stop: the job runs on and its end line
brings the worker back, as for jobs today. Jobs a worker starts on purpose with `wsh job start` keep today's rules: they
outlive the session, park their worker and compact it. A swapped job runs with the identity jobs have today and the
environment settings Arc gives the worker, and its CPU and memory count as the worker's, so the engine neither marks the worker stuck nor
starts too much work beside it. Why: today a job outlives its starter and runs with Arc's own environment, which is
right for a long job someone chose, and wrong for a worker's check; the block identity stays out, as today, so a
session started inside a check cannot take over its worker's row.

**What the user sees.** A worker's job shows in the Agent tree as any job does: a row right under its worker, beside
its background tasks, with its newest output line, elapsed time and a progress bar when it counts. A command the worker
waits on gets its row only once it outlasts the first wait, about 4.5 minutes; a background job shows at once, as
background tasks do today. It gets no tab of its own, and shows once, as its job row, never also as a background task. Its end line goes to the worker, so the row
leaves when the job ends and asks nothing of the user. Why: a job has nothing to type into, and workers would start
about 127 a day, most of them ending within a few minutes.

**If the job cannot start.** The command runs directly in the worker, as today. Why: a lost cache costs money; a check
that cannot run stops the task.

**Context size changes nothing.** The saving grows with the context, and so does the cost of a progress line, in the
same proportion.

## Left to the builder

- The shape of the wait command and of the progress line.
- Exactly how the mod swaps a command, and for which of Claude's shell tools.
- The slice length, and how close to the cache's expiry a progress line goes.
- How a pi worker is told to use jobs.
- How the stall check, the idle compaction of agents on a job, the stopping of idle workers and the memory gate learn
  about a worker's job.
- How a job takes the worker's environment and stops with its worker or task.
- The wait command within Arc's 5-second call limit: a wait of minutes cannot be one plain call.
