# Conductor tab in a conductor's workspace pane

A conductor's pane on the Agent surface (and the Cockpit zoom, which draws the same pane) gets a fixed Conductor
tab before today's Initiative tab, which stays as it is. It shows the conductor's state line, a Where it stands
card holding a status the conductor writes, the chunk bar and counts, the existing wait cards, Working now and
Since you looked. The status is new data on the initiative, set by a new `wsh effort standing` command that the
arc:conductor skill rewrites at every wake.

**Verify:** `node scripts/verify.mjs ./pkg/... ./cmd/...`
**Check:** `task check:ts`
**Final:** `node scripts/cdp/final-verify.mjs conductor-tab conductor-tree conductor-pane hub-timeline`
**Prototype:** C:\Users\kael02\IdeaProjects\waveterm\.superpowers\design\conductor-workspace\project\Main.dc.html

## Decisions beyond the design

- **The status lives on `EffortAutonomy.Standing`.** Only an autonomous initiative has a conductor, and the
  autonomy record already rides every path an initiative takes (the effort cache's Clone, the vault merge's
  `pickField`, `EffortSummary.Autonomy`), so a field there needs no new merge or cache code. "Standing" because
  `Effort.Status` and `wsh effort status` are taken; the UI keeps the words "Where it stands".
- **Set by `wsh effort standing`, an `EffortAutoCommand` action.** Like `finish`, only the initiative's conductor
  may call it (its SourceBlock's tab must be `Autonomy.Conductor`), so a worker or a user's agent cannot overwrite
  the conductor's account. Allowed in every state but `kickoff` and `done`. The server stamps the time and
  validates every field (limits in Task 2): the input comes from a model.
- **Writing the status records no effort event**, so it never makes itself stale. The skill writes it as the last
  step of each wake, after the calls are logged.
- **Stale means: some initiative event is newer than the status.** An initiative event is any Hub Timeline entry
  except a conductor call: a run starting or ending, a worker starting, ending or being answered, a plan move or an
  autonomy event. Calls are excluded because they are the conductor's own reasoning, which the status summarises.
- **The Conductor tab joins only once the initiative is handed off.** During the kickoff the Initiative tab holds
  the kickoff and must stay in front; the StatusNone board is "right after handoff". The seed therefore runs once
  per row per phase, so a handoff in a live session still adds the tab.
- **Opens first:** when the Conductor tab joins, it is the pane's first tab and becomes active if the pane showed
  nothing, a tab the conductor pane drops, or the Initiative tab; otherwise it joins unseen (seedConductor's
  existing rule). The Cockpit zoom of a handed-off conductor shows it active.
- **The tab dot is amber exactly when the tab's Waits on you section has a card** (the overview's `cards`), and
  the collapsed strip's waiting count adds that number. One rule for the dot, the section and the strip.
- **Waits, the bar's counts and the states the canvas does not draw reuse the overview.** Waits on you renders
  `initiativeOverview`'s wait cards with the overview's own card component (paused, check-in, final review, asks,
  parked); done shows the overview's report card under Where it stands; the state line's badge is the autonomy
  state word the overview's header and Hub use. The footer reuses the overview's progress, live and branch strings;
  an empty live string reads "nothing working yet" (StatusNone). The bar draws one segment per chunk at any count,
  as the Main board does at 54, rather than the overview's plain bar past 24.
- **Working now and Since you looked come from Hub's Timeline model** (`hubTimeline`: its `pinned` and `fresh`),
  the one place that already derives the conductor's calls, runs and workers from the initiative. Since you looked
  reads the same seen mark Hub's Timeline reads (`briefingCursorAtom`) and, like it, never moves it.
- **Since you looked holds calls, asks, runs and workers** (the goal's list). Plan moves and autonomy events (chunks
  added, done line, check-in, pause) are left out: the bar, the counts and the wait cards already say them. A park
  shows as the conductor's call that parked it. At most 12 entries show; the rest is a "N more in Hub" link.
- **Run events are a run's start and end** as Hub's Timeline derives them. A run's intermediate stages (plan
  approved, tasks merging) are on its Working now row, which reads its live stage; reading every run's event log
  for the feed would cost an RPC per run per change.
- **A call's why** is the text after the skill's `Why:` marker in a call note (`"<decision>. Why: <reason>"`).
  Parsed once in Hub's Timeline model, so Hub's feed draws it too.
- **A worker's ask and the conductor's answer are recorded, not inferred.** Today a worker's question survives
  only as the first line of its `worker-ended` event, recorded once per worker, and the conductor's answer is not
  kept at all. Arc now records a `worker-answered` event when a conductor sends a line to its own worker, and
  records a worker's turn end again after each answer. The feed pairs an answer with the worker's end before it.
- **Working now names a row by its chunk** (`#49`, the chunk label as the title, as the board does); the state line
  names live work by chunk number the same way ("Watching run 49 and worker 50"), and the feed names a worker
  "Worker <chunk n>" when it is attached to a chunk, else by its tab name, as the board's "Worker 50" does.
- **The Main board's "Run 3e91b0 plan approved by its review" row is not built** (see run events above): the feed's
  run entries are starts and ends, the stage is on the Working now row.
- **A parked card gets its time ("since 12:20")** in the overview's model and card, so the Initiative tab's parked
  card shows it too: the time the chunk was marked blocked, as `EffortChunkBlocked.Since` reads it.
- **`#n` on a feed entry and a parked card's "Open its notes"** switch to the Initiative tab with that chunk open:
  the plan and its notes live there ("The plan is on the Initiative tab.").


### Task 1: The shared types: the status and the timeline's new entries
**Depends on:** none
**Files:** `pkg/waveobj/wtype.go`, `pkg/wshrpc/wshrpctypes_effort.go`, `frontend/types/gotypes.d.ts`, `frontend/app/view/jarvis/hubtimelinemodel.ts`

Land the interfaces the later tasks share, with no behavior: the status's Go types (then `task generate`) and the
Hub Timeline entry shapes.

Interfaces:
```go
// on EffortAutonomy: Standing *EffortStanding `json:"standing,omitempty"`; Clone deep-copies it (Points included)
type EffortStanding struct {
	Headline string                `json:"headline"`
	Points   []EffortStandingPoint `json:"points,omitempty"`
	Risk     string                `json:"risk,omitempty"`
	Ts       int64                 `json:"ts"` // stamped by the server
}
type EffortStandingPoint struct {
	Label string `json:"label"`
	Text  string `json:"text"`
}
// CommandEffortAutoData gains Standing *waveobj.EffortStanding `json:"standing,omitempty"`, for Action "standing"
```
```ts
// TimelineEntry: the call entry gains why; a new ask entry. question: the paired worker-ended's reason, null when the
// conductor wrote with no unanswered turn end before it
| { kind: "call"; ts: number; text: string; why: string | null; chunk: number | null }
| { kind: "ask"; ts: number; tabId: string; name: string; question: string | null; answer: string; chunk: number | null }
```

Acceptance:
- `Clone` of an autonomy with a standing shares no slice with the original.
- `hubTimeline` output is unchanged except that call entries carry `why: null` (Task 4 fills it); no ask entry is
  produced yet.

### Task 2: Set the status: the command and the skill
**Depends on:** Task 1 (the `EffortStanding` type and the `Standing` field it sets)
**Files:** `pkg/effortauto/effortauto.go`, `pkg/effortauto/effortauto_test.go`, `pkg/wshrpc/wshserver/wshserver_effortauto.go`, `pkg/wshrpc/wshserver/wshserver_effortauto_test.go`, `cmd/wsh/cmd/wshcmd-effort.go`, `cmd/wsh/cmd/wshcmd-effort_test.go`, `skills/conductor/SKILL.md`, `cmd/wsh/cmd/claude-mod/skills/conductor/SKILL.md`

The conductor sets the status with `wsh effort standing <effort> --headline "<line>" [--point "<label>: <text>"]...
[--risk "<line>"]`, sending its SourceBlock as `finish` does, through `EffortAutoCommand` action `standing`; the
arc:conductor skill rewrites it at every wake. Run `task sync:claudemod` for the skill's copy.

Acceptance:
- The action replaces the whole status (a missing risk or point clears it) and stamps `Ts` with the server's time;
  the effort's events are unchanged and `effort:update` fires as for any write.
- Refused with an `EC-AUTO-STANDING` error naming the field: empty headline; more than 3 points; a point without a
  `label: text` split or a label over 12 runes; headline, point text or risk over 200 runes; any field holding a
  newline.
- Refused when the calling terminal's tab is not the initiative's `Autonomy.Conductor`, when the initiative is not
  autonomous, and in `kickoff` and `done` (an `effortauto.ErrState`).
- The skill tells the conductor to end every wake (after its calls are logged) with `wsh effort standing`: a
  headline saying how close the done line is, at most three points on what decides it, and the main risk; never
  restating the waits, the live runs and workers, or the chunk counts, which the tab already shows. The copy under
  `cmd/wsh/cmd/claude-mod/skills/` matches the source.

### Task 3: Record a conductor's answer to its worker
**Depends on:** none
**Files:** `pkg/jarvis/effortops.go`, `pkg/jarvis/effortops_test.go`, `pkg/conductor/conductor.go`, `pkg/conductor/conductor_test.go`, `pkg/wshrpc/wshserver/wshserver_agentmsg.go`, `pkg/wshrpc/wshserver/wshserver_agentmsg_test.go`

When a conductor sends a line to its own worker, the initiative records it, and the worker's next turn end is
recorded too, so each ask and its answer reach the timeline.

Interfaces: event kind `worker-answered` (`jarvis.EffortEvent_WorkerAnswered`), text `"<tabId> <answer>"` where
answer is the first non-empty line of the sent text, capped as `WorkerEndedText` caps its reason; label the chunk
the worker is attached to ("" for none). `conductor.WorkerAnswered(ctx, tabId, text string)`, called by
`AgentsSendCommand` after a successful send that `sendToAgent` reads as `fromParent` (the sender's tab is the
target's parent tab).

Acceptance:
- A send from a worker's parent to a worker whose tab carries `agentworker.MetaWorkerInitiative` appends one
  `worker-answered` event to the initiative that stamp names. A send from any other tab (a sibling worker, the
  user's agent), or to a worker with no stamp, appends none. A failure to record is logged and never fails the send.
- `worker-answered` is an initiative event (`IsInitiativeEvent`), so the briefing's Timeline and Delta leave it out.
- A worker's end is recorded once per turn the conductor answered: `WorkerEndRecorded` is true only while the
  newest `worker-ended`/`worker-answered` event of that tab is a `worker-ended`. A worker that settled and then
  closes still records no second end; one answered, then settled again, records a new `worker-ended` with its new
  answer; one answered, then closed before settling, records `closed`.

### Task 4: Asks, answers and whys in Hub's Timeline
**Depends on:** Task 1 (the entry shapes, in a file it shares)
**Files:** `frontend/app/view/jarvis/hubtimelinemodel.ts`, `frontend/app/view/jarvis/hubtimelinemodel.test.ts`, `frontend/app/view/jarvis/hubtimeline.tsx`, `scripts/cdp/scenarios-hub-timeline.mjs`

Teach `hubTimeline` the `worker-answered` event (Task 3's wire format) and a call's why, and draw both in Hub's feed.

Acceptance:
- A call note `"<decision>. Why: <reason>"` gives `text` "<decision>." and `why` "<reason>"; a note with no
  `Why:` gives the whole text and `why: null`.
- Each `worker-answered` pairs with the newest unpaired `done` `worker-ended` of the same tab before it: one `ask`
  entry at the answer's time carrying the question and answer, and the paired end no longer appears as its own
  worker entry. An answer with nothing to pair is an `ask` with `question: null`. Text that does not parse yields
  no entry.
- A worker is pinned (live) while it is under the conductor and its newest `worker-ended`/`worker-answered` event
  is not a `worker-ended`, so an answered worker that resumed is pinned again.
- Hub's feed draws an ask entry (the worker's question and the conductor's answer in one card) and a call's why
  under its text; scenario `hub-timeline` gains a step whose fixture holds an answered worker and a call with a
  why, showing both.

### Task 5: The Conductor tab's model, and the parked card's time
**Depends on:** Task 1 (the `EffortStanding` type and the entry shapes)
**Files:** `frontend/app/view/agents/conductortabmodel.ts`, `frontend/app/view/agents/conductortabmodel.test.ts`, `frontend/app/view/agents/initiativeoverviewmodel.ts`, `frontend/app/view/agents/initiativeoverviewmodel.test.ts`

Pure: everything the Conductor tab draws, from the initiative, its overview, its timeline and the sessions.

Interfaces:
```ts
export type ConductorTabInput = {
    effort: Effort;
    overview: InitiativeOverview; // initiativeOverview(...)
    timeline: HubTimeline; // hubTimeline(...), seenTs from briefingCursorAtom
    conductor: AgentVM; // the pane's agent
    workers: AgentVM[]; // the roster (model.agentsAtom), for the pinned workers' activity
    dags: Record<string, TaskGroup | undefined>; // by run id, for the pinned runs
    seenTs: number | null;
    now: number;
};
export function conductorTab(i: ConductorTabInput): ConductorTabModel;
// WaitCard's parked variant gains since: number | null
```
`ConductorTabModel` holds: `line` (tone working | watching | asks | idle, text, time, the autonomy state word);
`standing` (`{ kind: "none" }` or headline, points, risk, an age, and `stale`: the note or null); `footer`
(segment tones for every chunk, progress, live, branch); `cards` and `report` (the overview's); `working` rows;
`feed` (rows, new count, the seen mark's clock, how many more than shown).

Acceptance:
- Parked card: `since` is when its chunk was marked blocked (the newest blocked status note's time), null when no
  note records it.
- Line: the conductor asking you reads "Asks you" in the asks tone; in its turn, its activity (else "Working")
  with "since HH:MM" of the turn's start; else with live work, "Watching" and the live runs and workers by chunk
  number ("Watching run 49 and worker 50"; past two, counts: "Watching 2 runs and 3 workers") with
  "wakes HH:MM" when a chunk wake is set (`nextWake`); else "Idle" with the wake. The word is the autonomy state's
  ("auto", "paused", "check-in", "review", "done").
- Standing: none before the first status; else its fields and age ("updated 14m ago"). Stale exactly when a
  non-call timeline entry is newer than its `ts`; the note then reads "Written before <what happened>." naming
  what the newer entries were (for example "2 runs landed and 50 started", a count when they are many), followed
  by "Newer events are under Since you looked." when they are in the fresh list.
- Footer: one tone per chunk whatever the count; the overview's progress and branch; its live string, or
  "nothing working yet" when empty.
- Working: one row per pinned run or worker, newest first: chunk number and the chunk's label (the run's title or
  worker's task when it has no chunk), "Run <id6>" or "Agent", for a run the fraction of its dag's tasks done
  (null without a dag) and its stage text, for a worker its roster activity (else its state word), and its age.
- Feed: the timeline's fresh calls, asks, runs and workers only, newest first, at most 12, each with its clock time,
  a tone, who ("Conductor", "Run <id6>", "Worker <chunk n>" or "Worker <name>" with no chunk), text, why (an ask's
  why is "Conductor: <answer>") and chunk number; `more` counts the rest; the new count and the seen mark's clock
  (null with no mark).

### Task 6: The Conductor tab in the pane and the Cockpit zoom
**Depends on:** Task 5 (renders `conductorTab`), Task 4 (the paired ask entries its scenario's feed shows)
**Files:** `frontend/app/view/agents/conductortab.tsx`, `frontend/app/view/agents/workspacepane.tsx`, `frontend/app/view/agents/workspacemodel.ts`, `frontend/app/view/agents/workspacemodel.test.ts`, `frontend/app/view/agents/workspacestore.ts`, `frontend/app/view/agents/workspacestore.test.ts`, `frontend/app/view/agents/cockpitzoommodel.ts`, `frontend/app/view/agents/cockpitzoommodel.test.ts`, `frontend/app/view/agents/cockpitzoom.tsx`, `frontend/app/view/agents/agentsurface.tsx`, `frontend/app/view/agents/autoopenmodel.ts`, `frontend/app/view/agents/workspaceoverview.tsx`, `scripts/cdp/scenarios-conductor-tab.mjs`, `scripts/cdp/scenarios.mjs`, `scripts/cdp/scenarios-conductor-tree.mjs`

Add the tab kind and draw the boards Main, StatusStale and StatusNone (`DESIGN.md`, `@theme` tokens only, no new
tokens), following the board's layout: the state line, the Where it stands card with the bar footer, Waits on you,
Working now, Since you looked, and the foot ("The plan is on the Initiative tab." and Open in Hub).

Interfaces: `WorkspaceTab` gains `{ kind: "conductor"; effortId: string }`, key `conductor:<effortId>`, label
"Conductor", the board's icon (a center dot with four ticks; the nearest lucide icon); `autoOpenKind` returns null
for it. `WaitInput` gains `conductorWaits: number` (the overview's card count for the pane's conducted initiative,
0 when none or not loaded). `seedConductor(state, effortId, handedOff)` and
`seedConductorRow(agentId, effortId, handedOff)`; `handedOff` is the autonomy state past `kickoff`.

Acceptance:
- A handed-off conductor's pane holds the Conductor tab first and the Initiative tab second, neither closable; the
  Conductor tab is active per the header's rule; a conductor in its kickoff gets the Initiative tab alone, as
  today; a handoff during the session adds the Conductor tab. The Cockpit zoom of a handed-off conductor shows the
  same two tabs with the Conductor tab active.
- The tab's dot is the amber waiting dot exactly while its Waits on you has a card, and the collapsed strip's
  waiting count adds those cards.
- The tab draws the model's sections; Waits on you, Working now and Since you looked are hidden when empty; a
  stale status dims its headline and points and shows its note first (StatusStale); none shows the placeholder
  "No status yet. The conductor writes one once its first chunk starts, and rewrites it at every wake."
  (StatusNone). Waits on you reuses the overview's card component (exported from `workspaceoverview.tsx`), whose
  parked card now shows "since HH:MM"; done shows the overview's report card under Where it stands.
- A Working now row opens its run's lead row or its worker's row (`openWorkRef`); `#n` on a feed entry and a parked
  card's "Open its notes" activate the Initiative tab with chunk n open; "N more in Hub" and Open in Hub open the
  initiative in Hub.
- New scenario `conductor-tab` (registered in `scripts/cdp/scenarios.mjs`, built on the `conductors` fixture as
  `conductor-pane` is), with a step and screenshot per state and interaction:
  - `main` (board Main): line "Watching run … and worker …" with its wake and badge, a fresh status with a risk, the
    bar and counts, a parked card with its time, the amber tab dot, a run row with its bar and an agent row with its
    activity, a feed holding a call with its why, an ask with its answer, a run start and a run landing (no mid-run
    stage row);
  - `stale` (board StatusStale): the same fixture with a status older than its newest events: dimmed, its note
    first; the parked card stays, so the dot stays amber as the board draws it;
  - `none` (board StatusNone): no status and nothing live: the placeholder, "nothing working yet", no dot, the empty
    sections absent;
  - `open-work`: clicking the run row focuses its lead's row, and the agent row its worker's row;
  - `chunk-link`: `#n` on a feed entry, and the parked card's Open its notes, land on the Initiative tab with that
    chunk open;
  - `hub`: Open in Hub (and "N more in Hub", with a fixture of more than 12 fresh entries) opens the initiative in Hub;
  - `zoom`: the Cockpit zoom shows the Conductor tab active, Initiative second;
  - `paused` and `done`: the overview's paused card and the "paused" badge; the report card and the "done" badge;
  - `strip`: the collapsed strip's count includes the parked card.
- `conductor-tree`'s steps that expect the Initiative tab first or active in a handed-off conductor's pane now
  expect the Conductor tab first and active, with the Initiative tab second and still without a close control.
