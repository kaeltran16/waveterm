# Long jobs an agent starts

## Intent and why

Agents in Arc regularly start work that runs for an hour or more: batches of headless model calls, measurement
scripts, benches and builds on the GPU host. Arc already shows a Claude agent's own background shells and monitors
under it in the Agent tree, but such a task lives and dies with the agent's process. So today:

- Long jobs are launched outside Arc to survive a session closing, which leaves them with no way to report back;
  the conductor guesses a time to wake and check.
- An agent watching remote work holds a polling shell open, so it cannot rest, its worker cannot be closed, and it
  re-reads its whole context when it wakes past its cache.
- The user cannot see how far along a job is, and asks. Over 30 days, "what is the progress" and its variants were
  asked 80 times, 60 of them in initiative sessions, and 10 times in the three days after the conductor report
  shipped. Each answer is a full turn of the working agent, spent reading a log.

This design gives Arc its own jobs: a command Arc runs for an agent, outside the agent's process, that shows its
progress where the user looks and tells the right party when it ends. It is built for the conductor first: a job
can belong to an initiative chunk, so the conductor and its workers can stop while the job runs.

## Goals

- An agent starts a long command that survives its session or worker closing.
- The job is visible as a row with its newest output line, elapsed time and, when the agent gives a total, a
  done/total bar and an ETA, so the user reads progress instead of asking.
- When the job ends, exactly one party hears, with what it needs to act: the initiative's conductor for a chunk job,
  otherwise the agent that started it.
- Remote work is visible live, through the same jobs, with no Arc code specific to remote hosts.
- Claude and pi agents get the same feature.

## Non-goals

- Surviving an Arc restart. A job dies with Arc like every other process Arc starts.
- Any ssh, docker or remote-host layer in Arc. Remote work is watched by a local job that runs ssh.
- Replacing Claude's own background shells and monitors. They stay as they are; jobs sit beside them.
- Progress from a model reading the output, or from the job calling back into Arc.

## Anti-goals

- A job that ends without anyone hearing, so an owner waits forever.
- A dropped ssh connection read as the remote work finishing.
- Steering agents to use jobs: they learn of them as a capability, stated neutrally.

## The approach

`wsh job start [--chunk <effort> <chunk>] [--total <n> --count <substring>] -- <cmd>` asks Arc to run the command.
Arc launches it outside the agent's process tree, records it, captures its output to a file, and shows it as a row.
When it exits, Arc owes its owner one line. Approaches not taken: condition-based wakes in Arc (smaller, but jobs
would still die with the agent), cheap progress answers from a side model (cheaper per ask, but leaves the root
cause), and building nothing to re-measure first.

## Decisions

### Starting a job

- Any agent can start a job with `wsh job start`, Claude and pi alike. Why: the need is the same in both, and wsh is
  the one interface both have.
- Arc gives the job wsh's auth and identity environment when it launches it, as it does for terminal blocks. Why: a
  job's own scripts can then use wsh, which the outside-Arc launches today cannot.
- A job does not get `WAVETERM_BLOCKID`: the agent hook gates on it, and a headless `claude -p` inside a job is not a
  child of the agent's claude, so its reports would take over the starting agent's row. wsh still reaches Arc through
  the job's token, and a command needing the calling block, `wsh job start` among them, is refused inside a job.
- `--chunk <effort> <chunk>` makes the job belong to that initiative chunk instead of to the session that started it.
  Why: a conductor is stopped between wakes and its workers get closed, so a session is the wrong owner for work
  that outlives it.
- `--chunk` needs an autonomous initiative whose conductor is hosted on this machine; otherwise `wsh job start
  --chunk` refuses, and the agent can start a plain job instead. Why: an ordinary initiative has no conductor to
  hear the line, and the jobs this serves are started by a conductor's own workers on its machine, so no
  cross-machine delivery is needed.

### Lifetime

- A job survives its starting session or worker closing, and a kill of that agent.
- An Arc restart kills every running job. Why: the user chose the simpler lifetime; Arc restarts are common (8 in 4
  days, mostly updates), and the cut-off line below makes a killed job visible instead of silent.
- A job can be killed from its row, as a background task can today.

### A job cut off by a restart

- Arc records each running job. On boot, a job still recorded as running was killed by the restart, and its owner is
  owed a line saying so, with its command and the tail of its output, so it can decide whether to start it again.
  Why: without it the owner waits for an exit that never comes.

### What a job row shows

- Every job row shows its newest output line and elapsed time.
- A job started with `--total <n> --count <substring>` also shows a done/total bar and an ETA. Each output line that
  contains the substring counts one done. Why: in the sampled progress answers the newest line rarely carried the
  count, but the agent knew the total (45 days, 245 scenarios, 9 runs), and counting lines needs no change to the
  job and no regex through shell quoting.
- Both flags are optional together; a job without them still shows its newest line.

### Where a job shows

- A job is a row under the agent that started it in the Agent tree, beside its background tasks, with the same
  output peek and kill.
- A chunk job also shows on its chunk in the initiative tab. Why: it must stay visible after its starting worker or
  conductor session is gone.
- When a plain job's starting agent's tab is closed, its row moves under the agent that will hear its line (the
  parent); with no parent it shows at the top level of the Agent tree, with its peek and kill, until it ends. Why: a
  job is read and killed where its line will land, and is never running out of sight.

### Who hears when a job ends

- On exit the owner is owed exactly one line with the command, the exit code, the elapsed time and the tail of the
  output.
- A chunk job owes it to the initiative's conductor through the same path a due chunk wake uses, which restarts a
  stopped conductor or opens a new one. It is owed on the machine the job ran on, since conductors are hosted per
  machine.
- A chunk job that ends while its initiative is paused or at a check-in is held like a wake and delivered when the
  initiative is back in auto. Why: a job never restarts a conductor the user paused.
- If a chunk job's initiative is finished or archived when the job ends, its line goes down the plain-job chain
  below.
- Any other job sends the line to the agent that started it. If that agent's tab is closed, the line goes to its
  parent agent; with neither, it becomes an Arc notification.
- When the agent that should hear a line is open but not running (stopped idle, exited, or after an Arc restart),
  Arc resumes it and delivers the line as its next prompt. Why: the agent was waiting to act on this line, and a
  held line risks nobody acting on it.
- An agent waiting on a job is compacted while it is idle at its prompt and its cache is still warm, just before
  the cache expires, by the same rule as an idle conductor: only when its context is over 100k tokens and the job is
  still running. On a 1-hour cache (conductors) that is about 55 minutes into the wait; on a worker's 5-minute cache
  it falls within those 5 minutes. Why: the compaction reads the context at the cached price, so a resume past the
  cache writes only the summary and never pays a full cache write on a large cold context; a job that ends while the
  cache is warm resumes the agent with no compaction at all.
- Like the conductor rule it reuses, compaction applies to Claude agents only; pi agents get the rest of the feature.
- An agent the user killed is neither compacted nor resumed: its line is held, shown unread on the job row, and an
  Arc notification tells the user. Why: Arc never revives an agent the user stopped.

### A worker waiting on its job

- A worker that ends its turn with its job running is parked: the usual idle stop (past its 5-minute cache) stops
  its process, freeing its memory and its memory-gate claim, but its tab stays where it was, marked as parked on the
  job, with the job row under it. The stopped-worker sweep never closes a parked worker while its job runs.
- The job's line resumes the parked worker in that same tab. A worker over 100k tokens is compacted before it is
  stopped, by the rule above. Why: memory and CPU are tight, a live idle worker would hold about 0.7 GB and its gate
  claim for the whole job while still paying a cold re-write once its cache expires, and a worker that vanishes and
  reappears is confusing; parking frees the memory and keeps the worker where the user left it.
- Workers stay on the 5-minute cache. Why: the 1-hour cache only pays when the job reliably ends within the hour,
  which the long jobs this serves do not.

### Jobs on another machine

- A remote job is a local job whose command follows the remote work over ssh: it streams the remote container's logs
  live, keeps the connection alive with a server-alive interval, and when the container stops exits with the
  container's own exit code. So the row shows the remote output live, `--count` works on it as on a local job, and
  the job ends when the remote work does.
- ssh reserves exit code 255 for its own failures, so a 255 means the connection dropped, not that the work ended;
  the owner answers it by starting the follow again. Why: this gives the live view, the true exit and drop detection
  with no Arc code, and every remote job so far is a detached container on the GPU host.

### How agents learn of jobs

- The session-start context names `wsh job` neutrally among the other wsh capabilities, with no nudge to prefer it
  over a background shell.
- The session-start context is Claude's hook; pi has no primer today and learns of `wsh job` from `wsh --help`.
- The conductor skill says how a chunk job wakes the conductor, that a worker can close once its job is started, and
  how to watch remote work with the ssh follow above, including starting it again on exit 255.

## Constraints

- Arc runs its backend inside a Windows job object that kills every child when the app closes; jobs inherit that,
  which is the chosen lifetime.
- A stored record type needs a database migration.
- Conductor lines and wakes are per machine; a job's owner line must respect the machine it ran on.

## Left to the builder

- How the job record is stored, and the migration it needs.
- How Arc launches a job outside the agent's process tree, and how a kill stops the job's whole process tree.
- Where the output file lives and how long it is kept after the job ends.
- How the ETA is computed from the count rate.
- The exact wording of the exit line and the cut-off line.
