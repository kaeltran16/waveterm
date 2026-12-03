# Every live agent on the phone, fix round 1

**Spec:** `docs/superpowers/specs/2026-12-03-remote-mode-rethink-design.md`

Two defects the run's workers found and did not fix, and one leftover. The tasks share no file.

### Task 1: A cut transcript's oldest prompt is not called Arc's brief
**Depends on:** none
**Files:** `frontend/app/view/agents/arcmessage.ts`, `frontend/app/view/agents/arcmessage.test.ts`, `frontend/app/view/agents/transcriptcontext.ts`, `frontend/app/view/agents/transcriptcontext.test.ts`, `frontend/app/view/agents/transcriptlayout.ts`, `frontend/app/view/agents/transcriptlayout.test.ts`, `frontend/app/view/agents/pinnedprompt.test.ts`, `frontend/app/view/agents/narrationtimeline.tsx`, `frontend/app/view/agents/livetranscript.ts`, `frontend/app/view/agents/livetranscript.test.ts`, `pkg/remotemode/agents.go`, `pkg/remotemode/agents_test.go`, `pkg/remotemode/handler.go`, `pkg/remotemode/handler_test.go`, `pkg/remotemode/live.go`, `cmd/remotepreview/main.go`, `cmd/remotepreview/chatfixture.go`, `cmd/remotepreview/chatfixture_test.go`, `pkg/remotemode/web/static/chat.js`, `pkg/remotemode/web/static/chatmodel.js`, `pkg/remotemode/web/chatmodel.test.js`, `pkg/remotemode/web/static/projectors.js`, `scripts/cdp/scenarios-remote-chat.mjs`, `scripts/cdp/scenarios-transcript-census-rows.mjs`

**What to build:** `arcMessageOf` reads the first prompt of a lead, worker or conductor as Arc's run brief or kickoff.
Both views usually load only a transcript's tail (the phone 200 lines, the desk 300), so in a long session the oldest
prompt they hold, often one the person typed, is labelled as Arc's. A window that does not reach the transcript's start
has no first prompt: its oldest one draws as any other prompt does.

Decisions:
- One field on `TranscriptContext` says the transcript's start is missing, and only `arcMessageOf` reads it, so the
  layout and the pinned prompt agree. `role` and `conductorOf` stay set: other rows use them.
- The desk takes it from `earlierAtomFor` ("hidden" or "loading"), in `useTranscriptContext`. A stream that held the
  whole file and then drops its oldest lines at `MAX_RETAINED_LINES` also becomes "hidden", which offers Show earlier.
- The phone is told by the server: the `lines` event carries `cut: true` on a backlog that came back as long as the tail
  asked for, with that length a named constant in `pkg/remotemode`. The page also counts as cut once it drops lines at
  its own `MAX_LINES`, and a reconnect's backlog sets it afresh.
- `rowStateLabel` in `chatmodel.js` has no caller left but its tests (the list uses the one in `model.js`): delete it
  and its assertions, and keep those of `headerStateLabel`.

`arcmessage.ts` is bundled into the phone page: run `node scripts/sync-remote-web.mjs` and commit `projectors.js`.

**Acceptance:**
- with the start missing, the oldest prompt of a lead, a worker and a conductor is an ordinary prompt, and the desk can
  pin it; with the start present, it is still the brief or the kickoff. Wakes, agent messages and the other messages
  told by their own text are labelled either way
- pressing Show earlier on the desk brings the brief's label back, on the real first prompt
- a phone stream's first `lines` event says `cut` when the backlog is as long as the tail, and not when it is shorter;
  later events do not
- `remote-chat` has a step that shows a lead's chat with its start cut: the oldest prompt is the person's own message,
  with no "Run brief from Arc" row. The existing brief step still passes
- `transcript-census-rows` has a step that shows the same on the desk, through the fixture's `ctx`

### Task 2: One press starts one conductor
**Depends on:** none
**Files:** `pkg/wshrpc/wshserver/wshserver_effortauto.go`, `pkg/wshrpc/wshserver/wshserver_effortauto_test.go`, `pkg/wshrpc/wshserver/wshserver_remoteinitiative_test.go`

**What to build:** when an initiative's conductor tab is closed, `actOnAutonomy` starts a new conductor and only then
records it. Two presses at once (the phone and the desk, or a double tap) each start one; the second is refused when it
is recorded, and its tab stays open with a conductor nobody asked for. The second press now waits for the first, reads
the initiative again, and is judged on what it finds.

Decision: one lock for every initiative is enough, since only an action that finds its conductor gone takes it. An
action whose conductor is live does not wait on it.

**Acceptance:**
- two concurrent Keep going presses on a check-in whose conductor tab is closed start exactly one conductor: one press
  succeeds, the other fails with `effortauto.ErrState`, and the recorded conductor is the one that started. The test
  fails without the change
- when the first start fails, the initiative is unchanged and the waiting press starts a conductor itself
