# Retire the Jarvis volunteer voice

**Spec:** `docs/superpowers/specs/2026-12-14-jarvis-improvements-design.md`
**Verify:** `node scripts/verify.mjs ./cmd/... ./pkg/...`
**Check:** `task check:ts && go build ./cmd/... ./pkg/...`
**Final:** `node scripts/cdp/final-verify.mjs brief-peek resource-linking jarvis-motion jarvis-peek notification-toasts`

Decisions beyond the spec, with why:

- **Three tasks: Go removal and frontend removal side by side, then the wire types.** The event, its payload
  and the reveal RPC field feed generated TS types (`gotypes.d.ts`, `waveevent.d.ts`) that the frontend reads;
  removing them first would break `check:ts`. So Task 3 removes them and regenerates only after Task 1 (the
  event's only publisher) and Task 2 (its only readers) have landed.
- **Task 2 stops `handle_uireveal` passing `data.anchor`; Task 3 removes the field and the `--anchor` flag.**
  Between the two the field is sent and ignored, which is harmless and keeps each task green.
- **The `memhygiene:<project>` address and its route stay.** It is part of the reveal dialect that opens the
  Setup surface's memory row, and the spec does not list it; only the volunteer emitted it, but it is
  navigation, not a volunteered line.
- **A decision address (`task:<id>` with `sourceType: "decision"`) still opens its record's tab**; only the
  anchor, the forced-open log and the flash go. `reloadRecordDetail` stays (other callers use it).
- **With `RelevantDecisions`, the frontend's `decisionsFor` / `AmbientDecisionCard` / `MAX_DECISIONS` go too**:
  they had no other reader. The backend `ResolveAmbient` `decisions` wire field stays: it is the attribution
  read the spec puts out of scope.
- **The jarvis-motion scenario's injected pet events switch from kind `loose-end` to `notify`**, a kind that
  survives, so step 6 still has two updates to fill its drawer.
- **The deferred entry's recovery commit is `031f44586`**, the base this run starts from, which holds every
  removed file.

### Task 1: Remove the volunteer package and what starts it
**Depends on:** none
**Files:** `pkg/jarvisvolunteer/candidate.go`, `pkg/jarvisvolunteer/connection.go`, `pkg/jarvisvolunteer/connection_test.go`, `pkg/jarvisvolunteer/gate.go`, `pkg/jarvisvolunteer/gate_test.go`, `pkg/jarvisvolunteer/judge.go`, `pkg/jarvisvolunteer/judge_test.go`, `pkg/jarvisvolunteer/ledger.go`, `pkg/jarvisvolunteer/ledger_test.go`, `pkg/jarvisvolunteer/looseend.go`, `pkg/jarvisvolunteer/looseend_test.go`, `pkg/jarvisvolunteer/main_test.go`, `pkg/jarvisvolunteer/memhygiene.go`, `pkg/jarvisvolunteer/memhygiene_test.go`, `pkg/jarvisvolunteer/volunteer.go`, `pkg/jarvisvolunteer/volunteer_test.go`, `cmd/server/main-server.go`, `pkg/wshrpc/wshserver/wshserver_runs.go`, `pkg/agentobserve/entrypoint.go`

Delete `pkg/jarvisvolunteer` whole (four producers, rate gate, judge, tests), the run-created and run-rest
`EvaluateAsync` triggers in `wshserver_runs.go` with their comments, and the `StartLooseEndSweep` boot call in
`main-server.go` (`memhygiene.StartSweep` and the rest of that block stay). Drop "volunteer" from the headless
judges listed in `agentobserve/entrypoint.go`'s comment.

Acceptance:
- `git grep jarvisvolunteer -- '*.go'` finds nothing; `go build ./cmd/... ./pkg/...` passes.
- Run creation and run seal behave as before: the existing `pkg/wshrpc/wshserver` and `cmd/server` tests pass.

### Task 2: Remove the frontend's volunteered lines and the decision-anchor path
**Depends on:** none
**Files:** `frontend/app/view/jarvis/petsources.tsx`, `frontend/app/view/jarvis/petjoin.ts`, `frontend/app/view/jarvis/petjoin.test.ts`, `frontend/app/view/jarvis/petvoice.ts`, `frontend/app/view/jarvis/petvoice.test.ts`, `frontend/app/view/jarvis/petstore.ts`, `frontend/app/view/jarvis/petacts.ts`, `frontend/app/view/jarvis/petacts.test.ts`, `frontend/app/view/jarvis/petpeekmodel.ts`, `frontend/app/view/jarvis/petpeekmodel.test.ts`, `frontend/app/view/jarvis/petactrun.ts`, `frontend/app/view/jarvis/petactrun.test.ts`, `frontend/app/view/jarvis/petpeek.tsx`, `frontend/app/view/jarvis/address.ts`, `frontend/app/view/jarvis/address.test.ts`, `frontend/app/view/jarvis/openref.ts`, `frontend/app/view/jarvis/openref.test.ts`, `frontend/app/view/jarvis/peekstore.ts`, `frontend/app/view/jarvis/peekstore.test.ts`, `frontend/app/view/jarvis/decisionlog.tsx`, `frontend/app/view/jarvis/briefpeek.ts`, `frontend/app/view/jarvis/briefpeek.test.ts`, `frontend/app/view/jarvis/briefpeekview.tsx`, `frontend/app/cockpit/uiclient.ts`, `frontend/app/view/agents/ambientviews.tsx`, `frontend/app/view/agents/ambient.ts`, `frontend/app/view/agents/ambient.test.ts`, `frontend/app/view/agents/settingsmodel.ts`, `scripts/cdp/scenarios-brief-peek.mjs`, `scripts/cdp/scenarios-brief.mjs`, `scripts/cdp/scenarios-jarvis.mjs`

Volunteered lines: remove the pet's `jarvis:volunteer` subscription and its backlog read (`loadVolunteerBacklog`),
`eventFromVolunteer`, the `connection` / `loose-end` / `ledger` / `memory-hygiene` kinds and their labels, their
tests, and comments that name the volunteer (petsources header, petstore's seam and dev-hook comments). The
launch resume narrative, notifies, asks, run-landed and background-agent events keep flowing through the same
seam unchanged. The Headless AI settings blurb and the Cheap model description no longer mention the volunteer
judge.

Decision anchor: remove `pendingDecisionAnchorAtom`, the decision-log flash (`FLASH_MS`, the highlighted state
and `data-jarvis-decision-highlighted`), `decisionsOpenOnMount` and the record peek's anchored opening,
`anchor` from the record `OpenTarget`, `AddressHint`, `PetEventSource` and `PetTarget`, the anchored fresh read
in `selectRecord`, the anchor `handle_uireveal` passes, and the unmounted `RelevantDecisions` view with the
provider's `decisionsFor`. Scenario upkeep: brief-peek steps 14 and 15 and the decision seeding only they use go;
resource-linking step 3 opens the decision address without an anchor; jarvis-motion's injected events use
kind `notify`.

Acceptance:
- `git grep -n -e 'jarvis:volunteer' -e eventFromVolunteer -e pendingDecisionAnchorAtom -e decisionsOpenOnMount -e RelevantDecisions -e decisionsFor -- frontend scripts` finds nothing; `task check:ts` passes.
- `parseAddress("task:d-1", { sourceType: "decision" })` yields `{ kind: "record", dossierId: "d-1" }`, and
  `openAddress` of it selects the record's Hub tab.
- The pet still speaks a resume narrative and a notify: the existing petjoin/petvoice/petpeekmodel tests for
  those sources pass.
- Scenario steps: brief-peek "12. the footer's decisions count opens the record's log with Add decision in
  sight, and closes it" passes (the log, no longer anchor-driven); resource-linking "3. a decision address opens
  its record's tab in Hub's pane" passes; jarvis-motion "6. the drawer toggles its updates list, height on the
  outside and the scroller within" passes on notify events; notification-toasts' bubble still shows.

### Task 3: Remove the volunteer event, its payload and the reveal anchor; regenerate; docs
**Depends on:** Task 1 (the volunteer package was the event's only publisher), Task 2 (the frontend no longer reads `VolunteerData`, `jarvis:volunteer` or `CommandUiRevealData.anchor`)
**Files:** `pkg/wps/wpstypes.go`, `pkg/baseds/baseds.go`, `pkg/tsgen/tsgenevent.go`, `pkg/tsgen/tsgenevent_test.go`, `pkg/wshrpc/wshrpctypes_ui.go`, `cmd/wsh/cmd/wshcmd-ui.go`, `frontend/types/gotypes.d.ts`, `frontend/types/waveevent.d.ts`, `docs/reference/architecture.md`, `docs/deferred.md`

Remove `wps.Event_JarvisVolunteer` (constant and list entry), `baseds.VolunteerData`, its `tsgenevent.go`
mapping and `TestVolunteerEventHasDataType`, `CommandUiRevealData.Anchor`, and the `wsh ui reveal --anchor`
flag; run `task generate` and keep its output. Drop `jarvisvolunteer` from the architecture map's Jarvis line.
Add a `docs/deferred.md` entry for the retired voice (package, triggers, event, pet source, decision-anchor
path, Relevant decisions view) with recovery commands of the form `git show 031f44586:<path>`.

Acceptance:
- `git grep -n -e Event_JarvisVolunteer -e VolunteerData -e 'jarvis:volunteer' -- pkg cmd frontend` finds nothing;
  `task generate` leaves the tree unchanged; `task check:ts` and `go build ./cmd/... ./pkg/...` pass.
- `wsh ui reveal task:x --anchor y` fails with cobra's unknown-flag error; `wsh ui reveal --help` lists `--show`
  but no `--anchor`.
- The remaining `pkg/tsgen` event-type tests pass.
