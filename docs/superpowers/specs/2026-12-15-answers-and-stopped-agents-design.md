# Hub's Answer reaches the question, and a stopped lead or worker says so

Design for two chunks of the UX scan of 12-15 (effort 1e342cdc): "Hub's Answer on a run opens a card that cannot
answer" (W1-46, W1-47, W1-48) and "A dead lead or quick run is not reported, and the way back is hidden" (W1-54,
W1-63, and W1-58, W1-59 for task workers). Findings: `C:/Users/kael02/IdeaProjects/waveterm/.superpowers/ux-scan/w1/report.md`.
Done line, non-goals and failure criteria: `C:/Users/kael02/IdeaProjects/obsidian_vault/efforts/1e342cdc-1aa2-4bf7-a6c7-58e05b4e82ac-kickoff.md`.

Rechecked in code on a25150f33: nothing since 59b0bdd93 touched these paths, and each cause below is still there.
Nobody was at the cockpit; every decision was made by the run's lead.

## What is wrong, and why

- Hub's Answer (`BriefRunRow`) and the tray's Open (`queueNav`) both open the run's tab. Its wait card has no control.
  Ctrl+P already goes to the asking agent (`needsTarget`); Hub does not use that rule.
- An ask item's text is the question's raw first lines. A plan review's first line is a file path. Its source is
  `orchestrate phase (orchestrate) of run goal: …`.
- A blocked dag and its lead's open question are two items, and the blocked one gives the hand-resolve commands whoever
  holds the conflict.
- The engine notices a dead lead only at its next wake, keeps that in memory, and writes one event row. No surface but
  the DAG's timeline reads it.
- A quick run's worker that exits fails its phase, and the run goes `blocked`. No attention item exists for that, and
  the worker's tab deletes itself two seconds later, taking its tree row with it.
- A task worker's exit that no classifier knows is stored as `unknown`.

## Decisions

### Answering

1. **An ask opens its asker, everywhere.** Review asks open the review dialog over the current surface; any other ask
   goes to the agent, where its card is. One helper does it, and Hub's row, Hub's tray and the run card call it. It is
   the rule Ctrl+P has. No second answer form. An asker that is not in the roster falls back to the run, as today.
2. **A plan-review or plan-approval ask reads by the dialog's title** in the tray, the run card and the Cockpit tile.
   The server puts the title in the item's text, so `wsh runs attention` and every other reader get it too. Go and
   `docreview.ts` each hold the string; a test fails when they differ.
3. **An ask from a run's own agent is sourced by the run's title or goal headline**, without the phase frame.
4. **One waiting thing, one item.** While a run's lead has a question open with the user, its blocked dag raises no
   item. The question is what unblocks it.
5. **A merge conflict or failed Verify the lead holds says the lead has it**, and gives no hand commands. The item stays,
   so a lead that never acts is not hidden; whether such an item should count as the user's is the later "needs me" run's
   decision. The commands return when the lead is down.

### Stopped agents

6. **The run records its lead being down** (`Run.LeadDown`): when, why, the state (`exited`, `silent`, `notstarted`) and
   whether the engine is bringing it back. It is persisted, so every surface and the attention list read one field, and a
   reload or restart keeps it. `isLeadDown(events)`, the palette's event-derived copy, goes.
7. **The engine notices a lead's exit when it happens**, through the exit hook, not at the next wake. The existing
   hand-over (questions and judgment go to the user, or an autonomous run relaunches its lead) then runs at once.
   Rejected: deriving it in the frontend from the block's controller status, which would make each surface re-decide
   whether Arc is bringing the lead back.
8. **A lead that comes back by any route clears it**: a relaunch, a resume at boot, a message typed to it, a restart
   from its page. A lead at its prompt again counts as back, not only a working one.
9. **A quick run's worker keeps its tab when it exits with its run unfinished**, as a lead's does. The row, transcript
   and Resume-in-place come with it. A cancel closes it; a
   done run's worker stays at its prompt until it exits, as today, so a completion never cuts its last turn. Judge and check sessions (a stage role)
   keep closing.
10. **One new attention kind, `run-stopped`**, for a lead or quick worker nothing brings back by itself. It ranks with
    the holds. An autonomous run's lead the engine is relaunching raises none. Sessions with a stage role raise none.
    The user's store has three such runs today, the oldest 35 days: they will appear, and Cancel run settles each, so
    there is no age cutoff and no separate dismiss.
11. **A lead down beside a blocked dag keeps both items**, the lead's first. They are two different moves (relaunch, or
    act on the task by hand), and dropping the second would take Retry off the tray.
12. **The words are today's event titles**: "lead exited", "worker exited". A lead given up on while its process runs
    reads "lead not responding"; one that could not start reads "lead failed to start". While Arc relaunches it, "lead
    exited · restarting".
13. **The way back is one shared control**: Relaunch lead for a run with a dag, Resume for one without, Cancel run beside
    either. It calls the commands that exist. A run with no session to resume shows Cancel run alone.
14. **A dead quick worker gets a Cockpit tile.** Leads have one because they can bring the user a decision; a stopped
    quick run now does too. A live one still has none.
15. **A killed task worker's failure is `worker-exit-unreported`, read as "its process exited"**. Stored `unknown` reads
    the same. The task's lifecycle gets its failure row.
16. **A dead task worker's page offers its task's own actions** (Retry, Skip, Escalate), the set the DAG's peek offers,
    from one shared control. A worker the task has moved on from offers none, and says the task runs in another session.

## Not here

The Activity filter's "Attention" count, tasks shown done before they merge, whose a failed final stage is, the desktop
popup and the phone page. The first three belong to later runs of the same initiative; the last two are its non-goals.
