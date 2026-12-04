# Hub's workspace pane and the conductor timeline

Date: 2026-12-04. Source: the `conductor-dashboard` brainstorm. Prototype: the `conductor-dashboard` canvas.

## Intent and why

Conductors now drive initiatives unattended, often overnight. What a conductor decided and what its runs did is
stored, but it is scattered. The calls are notes read chunk by chunk. Hub's row shows only the latest move. The
Cockpit tile's footer is fixed-height by design. When the user comes back, they cannot read what happened, in order,
in one place.

At the same time, Hub is one column of regions. The width beside it sits empty except while a chunk is selected, and
Hub opens things in three different places: a run sheet, a chunk sidebar and a History popover.

This design gives Hub the Agent surface's workspace pane as its one right side. It makes Hub's Initiative tab the
conductor dashboard: one timeline of the conductor's calls and its runs and workers, with what is new since you last
looked marked.

## Goals

- Coming back to Hub, you can read what each conductor did since you last looked, in order, in one place.
- Everything Hub opens appears in one tabbed pane beside the index, so Hub has a single right side.
- Manual initiatives get the same tab, with their plan and notes, without the conductor's parts.

## Non-goals

- A new surface. Hub, the Agent surface and the Cockpit keep their roles.
- Changing the conductor overview being built for the Agent surface and the Cockpit zoom (the conductor-pane design):
  this design neither edits nor replaces it.
- A view of every conductor at once. Hub's rows and the Cockpit's conductor tiles already cover the glance.
- New data from the conductor. The conductor writes nothing new; Arc's own code records the few events it does not
  keep yet (decision 13).

## Anti-goals

- Hub ending up with two right-side panels, or one initiative opening in two different places in Hub.
- A chunk row drawn two different ways in Hub and on the Agent surface.
- Hub's pane changing under the user because some agent session opened a tab.

## Constraints

- The workspace pane today keys every tab to an agent session, and Hub has none.
- The run sheet's settings panel is the only place in the app that changes a live run's settings, and the sheet also
  holds the launcher for a channel with no run yet. Neither may be lost.
- The second step reuses the conductor overview's chunk rows and run lines, so it starts after that run lands.

## Approach

Hub hosts the same workspace pane the Agent surface uses, with its own tab list, beside the one-column index. Every
kind of thing Hub opens becomes a tab in it. Hub's Initiative tab is Hub's own. It has a Timeline / Plan switch:
- **Timeline** is the dashboard: the conductor's calls and its runs' and workers' events in one feed.
- **Plan** uses the same chunk rows as the Agent surface's conductor overview.

The work lands in two steps a run can take in order:
1. Hub hosts the pane, and everything Hub opens moves into tabs.
2. Hub's Initiative tab gets the Timeline / Plan switch, the timeline and the editable Plan.

## Decisions

### The pane in Hub

1. **The workspace pane replaces Hub's chunk sidebar.** It sits beside the one-column index, in the width the index
   leaves free. Why: that width is empty most of the time, and the pane already resizes, collapses and expands.

2. **The pane is Hub's one right side.** Runs, any initiative (conductor or not), tasks, records and History open in
   it as tabs. A chunk opens inside its initiative's tab, on Plan with that chunk open. The run sheet, the chunk
   sidebar, the History popover and the record peek go away. Why: one place to open anything in Hub, the same pane
   and tabs as on the Agent surface.

   Amended 2026-12-04, after use: the pane holds History and one item. An open replaces the item; reopening it keeps
   its tab as it was, and selecting History keeps it. Why: the index already lists everything the pane can show, so
   piled-up tabs only duplicated it and each had to be closed by hand.

3. **The run sheet's settings and launcher move into the pane's tabs first.** The run tab gains a Settings view. It
   holds what the sheet's panel holds today: worker parallelism, worker route, reviewers, light reviewers, Approvals,
   Save settings and Use for new runs. The launcher for a channel with no run becomes a tab too. The Agent surface's
   run tab gets the same Settings view. Why: removing the sheet must not remove the only place that changes a live
   run.

4. **A record opens as a tab** with what the peek shows today: what runs against it, its status and its decision log.
   Why: the peek is the record's only home, and a modal over a pane that can hold it is a second way to open the same
   thing.

5. **The pane is always open; at rest it shows History.** With nothing selected, the pane shows the History tab, which
   never closes. The Behind you line's History button selects it and reads as pressed while it is shown. Why: what
   moved since you last looked is the first thing to see in Hub, and the index keeps one width.

6. **Hub's tabs are its own.** Hub keeps its own tab list and pane width, apart from any agent session's. The tabs take
   a workspace key instead of an agent, so they render in Hub. Why: Hub has no agent, and sharing an agent's tabs
   would make Hub change as that agent works.

7. **A narrow window follows the Agent pane's rules.** The pane is 600px by default, 360px at minimum, a 44px strip
   when collapsed, and can expand over the index. When the window would leave the index under 360px, the pane
   collapses to its strip, showing each tab as an icon. Opening something expands it over the index. Why: the same
   rules as the Agent pane, so nothing new to learn or build.

8. **Keys.** The pane uses the Agent pane's keybindings for switching and closing tabs. Hub's row cursor and its open
   key stay on the index, and opening a row opens its tab. Why: one set of pane keys across surfaces.

### Hub's Initiative tab

9. **Hub's Initiative tab is Hub's own; the Agent surface keeps its conductor overview.** The Agent surface's pane and
   the Cockpit zoom keep the conductor overview from the conductor-pane design, unchanged. Hub's tab shares that
   overview's chunk rows and run lines underneath. Why: each surface gets the view it is for (Hub for what happened,
   the Agent surface for driving) without two chunk-row designs.

10. **A Timeline / Plan switch.** The tab switches between Timeline and Plan. A conductor's initiative opens on
    Timeline and a manual one on Plan. Opening an initiative in Hub selects its row and opens its tab. The index no
    longer expands the plan in place. Why: one place to read an initiative, opening on what you use it for.

11. **The tab's head.** The tab shows:
    - **Header:** the title, a mode badge (autonomous, paused), chunks done of total with a bar, what is working now,
      and the branch it lands on.
    - **Band:** a conductor's initiative keeps today's autonomy band from Hub's opened plan: what it is doing now,
      Make manual, Go to conductor, the one control its state needs (Pause, Resume, Keep going or Stop, Merge), where
      it lands, the check-in threshold and spend.
    - **Waiting cards:** parked chunks show as amber cards with Unblock.
    - **The initiative's menu:** a menu button on the header holds what the opened plan's action bar and the row's
      context menu hold today: Work on, Open activity, Rename, Details, Move to project, Post to Jira, Pause or
      Resume, Archive or Unarchive, and Delete.

    Why: the band already has the controls; the tab only changes where it lives. The initiative's own actions lived
    on the plan that opened in place, which goes, so they move to the tab with it.

12. **The timeline's layout.** Under the head, live runs and workers are pinned, one line each: kind, id, what it
    works, its state and its age. Below them, one feed runs newest first:
    - **Calls:** the conductor's calls (its chunk notes) are lines on a rail.
    - **Runs and workers:** cards with their state (started, landed, held, failed, cancelled, done) and a one-line
      reason when there is one.
    - **Since you last looked:** a divider separates what is new from what was seen, and new items are marked.
    - **Chunk links:** each entry links its chunk, which opens on Plan.

    Why: a held run and the call that retried it sit next to each other. That is the story you come back for.

13. **What the timeline holds:**
    - the conductor's calls
    - runs and workers starting and ending
    - chunks it added and moves of the done line
    - parked chunks, the check-in, and pause and resume

    Live runs and workers stay pinned until they end. On a manual initiative it holds your chunk notes and its runs.

    Some of these are derived from what is stored today: calls, runs, chunks added, and chunk status. The rest are not
    kept after the fact, so Arc starts recording them as initiative events from now on:
    - pause and resume
    - the check-in raised, and its answer
    - each worker's start and end, with its outcome

    Events from before this change are not reconstructed. Why: the timeline exists to tell what happened while you
    were away, and a past pause or a failed worker otherwise leaves no trace. Arc's own code writes these events, so
    the conductor does nothing new.

14. **One seen mark.** The timeline and History read the same "since you last looked" cursor. The timeline marks
    new every entry newer than it, calls included. History keeps counting what it counts today (runs and initiative
    moves) and does not start counting calls. The cursor is global, for all of Hub. Only History's mark seen and the
    Behind you line's dwell move it. The timeline has no mark-seen control of its own, and opening a timeline does
    not move it. Why: one cursor means both agree on when you last looked, and a conductor's calls (72 overnight on
    one initiative) would drown History's cross-project digest.

15. **The Plan view is editable.** Plan groups chunks as In progress, Next and Done, with the conductor overview's
    chunk rows. It gains every edit Hub's plan and chunk sidebar have today: the status menus, chunk adding, chunk
    rename, move up and down (with the chunk-move keys), move to a stage, chunk delete, stage rename and delete, and
    note adding, editing and deleting. An open chunk shows its notes in place. It is read-only while a conductor
    drives, as now. Why: the plan is where a manual initiative is worked, and it now lives only on the tab, so nothing
    the plan and sidebar could do may be lost.

16. **A manual initiative's tab.** An initiative with no conductor opens the same tab, on Plan. The band, the check-in
    threshold and Pause are left out, and its timeline holds your chunk notes and its runs. It offers Run autonomously.
    Why: one tab for every initiative in Hub, with the conductor's parts added only when there is one.

## Left to the builder

- How a tab is keyed without an agent, and where Hub's tab list is stored.
- Whether Hub's pane width is stored apart from the Agent pane's.
- How timeline events are derived from chunk notes and run records.
- Where the shared seen mark is kept.
- The run tab's Settings view layout.
- Which live checks show the Hub pane and the timeline.
