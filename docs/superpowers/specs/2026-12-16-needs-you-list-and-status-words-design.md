# One "needs you" list, and one set of status words

Two shared fixes of the 12-15 UX scan (effort 1e342cdc): "One 'needs me' list for every surface" and "One set of status
words for a run, agent and chunk". Findings: `C:/Users/kael02/IdeaProjects/waveterm/.superpowers/ux-scan/` (merged.md
sections 2, 5, 8, 10, 11; w1..w4/report.md; w4/grid.md table 1). Yardstick: the initiative's kickoff file. It builds on
`2026-12-15-answers-and-stopped-agents-design.md` and `2026-12-15-autonomous-initiative-truth-design.md`. Nobody was at the
cockpit: every decision here was made by the run's lead.

Rechecked in code on c31101c19. Already gone: W1-58 (a killed worker reads "its process exited", with its lifecycle row).
Partly gone: W1-19 (a stage the gate holds says what it waits for), W1-14 (a run keeps its plan's title, and the waiting
list and the tree use it). Every other finding below still follows from the code.

## Who has to act

Something counts as waiting on the user only when the user is the one who has to act. Every waiting thing has one owner:
**you**, **the lead** or **the conductor**.

## Part 1: the list

1. **One list in the window, and every surface reads it.** The server's list (`pkg/jarvis/attention.go`) holds every wait the
   server can see. The window adds the two things only it knows: a brainstorm or kickoff file that waits (`brainstormWaitOf`),
   and whether a live lead or conductor has a run's wait. The result is the list the taskbar and the popup already read
   (`outwardAttentionAtomFor`), renamed and used everywhere: Hub's chip, tray and rows, the nav badges, Ctrl+P, the Cockpit,
   the avatar, the popup and the taskbar. The raw server list stays inside its store.
   Why in the window: who has a wait depends on session states and a five-minute clock that live there, and the brainstorm
   rules read unsent picks. A second copy in Go would be the second way this fix removes.
   `wsh runs attention` prints the server's list and marks what a lead has.
2. **New server kinds.** Each names the agent's tab, so every surface can open it:
   - `agent-permission`: an agent stopped at Claude's permission prompt, from `GlobalPermissions`. Claude's question dialog
     also raises a request; that one is the question's and is left out. One item per agent, whoever started the agent: only
     the user can answer it.
   - `agent-trust`: a claude agent that has reported nothing since its process started, in a folder Claude's own config does
     not trust. Why not read the terminal: the config says the same thing exactly, and it changes when the user answers.
   - `agent-dialog`: an agent whose last report says it waits (`waiting`, or `asking`) with no question and no permission
     request on record. Its dialog is only in its terminal.
   - `chunk-blocked`: a blocked chunk of any initiative Hub lists. Hub stops adding its own.
   The three agent kinds are yours at once, also in a conducted run: no lead or conductor can press a key in that prompt. A trust
   item leaves on the poll after the user answers, within 10 s, since only the config tells.
3. **An agent has one item.** A question beats a permission request, which beats a dialog, a brainstorm and a kickoff.
4. **The roster says what the list says.** An agent the list names reads `asking` in the tree, header, tiles and lists. The
   `waiting` report stops folding into `working`.
5. **An answered permission prompt moves the agent on at once.** Arc publishes the state the answer leaves: working after an
   allow, idle after a refusal, whether the answer came from the card, the phone or the agent's terminal. In the terminal only
   three inputs are certain: `1` is always Yes, Enter before any other key takes the highlighted Yes, and a lone Escape refuses.
   For any other key Arc says nothing and waits for Claude's next report, because the prompt can show options its hook does not
   name. It goes the way a reported status goes, so an idle ends the turn for a worker's notice and a lead's wakes, as Claude's
   own idle would a minute later.
   Why: Claude reports nothing until the allowed tool ends, and nothing at all after a refusal (W2-24), so the new "asking"
   would otherwise stay up through a long command.
6. **A blocked dag is its lead's while the lead can act.** Every way a dag blocks wakes the lead (task failed, review failed,
   conflict, Verify failed, final stage failed or killed). So the item is the lead's unless the lead is down or forwarded the
   failure. It becomes yours when the lead sits at its prompt for five minutes with nothing running, the conductor's rule and
   clock. A lead that asks replaces the item with its question, as today.
7. **A conductor has a blocked dag only while that run's lead is down.** It is told that its lead exited, and relaunching it is
   the first move, so the block follows the stopped lead's own item: one owner, one clock. A failure the lead forwarded is
   yours at once, since nothing tells the conductor of it; if the lead is also down, down wins. Otherwise a conductor has what
   it is told of: a stopped lead or worker and a held land. A land held only by the checkout is yours at once, since Arc does
   not tell the conductor of it and only the user can clear it.
8. **The list follows the run.** A run event reloads the list, at most once a second, beside the 10 s poll. Why: a requeued
   task kept its failed card for up to a poll (W1-60).
9. **Each item has one badge.** The Cockpit's badge counts the items a tile shows: an agent's own, its agents' (a conductor's
   worker, W2-43) and a check-in. Hub's badge counts every other one. The two always add up to the list.
10. **A blocked record stays in the tray and is not counted.** Its blockers say what holds the work, and nobody is asked. The
    user's vault has none. Hub's own extra leg, "blocked orchestrator runs the queue leaves out", goes: the item it stood in
    for exists now, or the lead has it.
11. **A working agent leaves the Cockpit's Idle line.** A turn that starts brings the session back, as an ask does (W3-8).
12. **The project overview's Now lists an asking agent** and a run whose lead asks (W2-34).

## Part 2: the words

One pure module, `frontend/app/view/agents/statuswords.ts`, and its reference `docs/reference/status-words.md`. Words are
lower case; a tile or head that starts a line capitalizes them. A surface may add detail after a word and never replaces it.

**Run** (one function, `runWord`):

| State | Word |
|---|---|
| an orchestrator run with no plan in, or a planning run | planning |
| plan under review / its last round failed / waiting for approval | reviewing plan / plan review failed / plan to approve |
| at work | running |
| a task, merge or Verify holds it | blocked |
| its lead or worker stopped | lead exited, lead not responding, lead failed to start, worker exited |
| the final stage runs / failed | verifying / final failed |
| the stage ended and the lead has not completed | lead wrapping up |
| done: merging back / held / merged back / nothing to merge | landing / land held / landed / done |
| ended early | failed, cancelled |

- With an owner it reads "blocked · lead has it", "land held · conductor has it", "final failed · waits on you".
- **"planning" also covers a lead that judged its goal bounded** and builds with no plan: nothing on record tells the two apart.
- **A run is finished when it has landed, not when its dag is done.** While its land is pending or held it stays in Hub's
  Runs, in the tree (also with no lead tab, W1-33) and in the live counts, and no surface says Done or "what landed".
- **A task's work is "merged", a run's is "landed".** The count is merged tasks out of all, "2/5 tasks", on every surface; a
  task the user skipped counts as settled, and a plan that merges nothing counts its done tasks.
- **Live means Hub's rule everywhere**: not finished, and not quiet for seven days unless it needs you (W4-5).
- **One name**: the plan's title once there is one, else the goal's first line. One short id: eight characters.
- **The act is Cancel run and the end is cancelled.** "Stop" is an agent's or an initiative's.

**Agent** (one standing per agent): asking, your turn, watching, working, idle; then done, failed, stopped and the stopped
words above.

- An agent at its prompt reads **your turn** (amber, still) until it is dismissed to the Idle line, then **idle**. Why not
  idle everywhere: the Cockpit, where the user triages, says your turn, and its Idle line is the user's own "not now".
- **watching** is an agent at its prompt that Arc or its own background work will wake: a run's lead with a plan, a conductor,
  an agent with a job. It replaces "standing by".
- A conductor reads as its tile does: working while its runs or agents work. "Waiting for CPU" shows only when nothing works.
- A run's worker or reviewer, or an agent another agent started, reads idle at its prompt, never your turn.
- An ended worker reads as its task: merged, done, failed. A reviewer says it is one (W1-67).

**Chunk**: pending, active, blocked, deferred, done, skipped.

- A pending chunk becomes active when work is attached to it, in the store. Why there: three surfaces read the stored status
  and one the attached runs (W2-12).
- **blocked** is the word. "Parked" stays the conductor's verb, where the timeline says who did it.
- The count leaves skipped chunks out of the total (Hub's rule), so a finished plan reads whole (W2-14).

**Initiative**: an initiative whose conductor's tab is closed reads **asleep**, and one whose start the gate refused
**queued**. "waiting" is kept for the user (W4-7).

Colors: working is the working blue, a wait of yours amber, a failure red, done or landed green, everything else grey. In
Sessions' activity, started is blue and finished green (W4-14).

## Other fixes that go with it

- The run page's held-land card says whether the land goes by itself and offers Retry land, Fix with agent and Dismiss, the
  tray's own acts (W1-31).
- A failed plan review's folded row shows the failure, not a check (W1-42).
- A cancelled run's final verification reads "did not run", and its page says its branch is kept, when it is (W1-40). The page
  offers Cancel run while the run is live (W1-24).

## Not here

- The status line and controls of the initiative's band and Conductor tab, and what a pause names (W2-46): the run building
  `2026-12-15-conductor-close-stop-and-keys-design.md` owns them. "Asks you" and the six-character run ids there stay until it
  adopts the words.
- A permission prompt answered in the terminal with any other key (a digit past 1, an arrow then Enter) reads asking until
  Claude's next report: the end of the tool, or about a minute after a refusal.
- A lone Escape while several permission prompts are queued refuses the oldest only, and the agent reads asking until the last
  is answered or Claude reports again: nothing shows that the other prompts left the screen.
- Pi agents, the desktop popup's look and the phone page. The phone keeps its own permission rows, so the new agent kinds and
  what a lead has are left out of its waiting list.
- Keeping your place, the keyboard, and who answers a worker's question.
