# Free what closed agents and answered calls hold

Measured live on 2026-12-15 with four real agents (about 5 MB of transcript each), opened, closed, then GC forced: four
transcript streams and four terminals survived. The streams held 24.9 MB of JS heap, 8,272 answered one-shot calls held
3.3 MB. On the packaged app, transcript reads made wavesrv allocate 1.7 to 5 GB a minute while three agents with 34 to
50 MB transcripts (about 90% screenshots) worked.

Out of scope: an index of transcript line offsets, capping scan workers by free memory, WebGL context release, and any
other read of a transcript than the two Task 3 names.

**Verify:** `node scripts/verify.mjs ./pkg/wshrpc/...`
**Check:** `task check:ts`
**Final:** `node scripts/cdp/final-verify.mjs agent-streams agent-release`

### Task 1: A finished or cancelled rpc leaves openRpcs
**Depends on:** none
**Files:** `frontend/app/store/wshrpcutil-base.ts`, `frontend/app/store/wshrpcutil-base.test.ts`, `frontend/app/store/wshclient.ts`, `frontend/app/store/wshclient.test.ts`

**What to build:** Two kinds of call stay in `WshClient.openRpcs` for good today.

- A one-shot call: `wshRpcCall` takes one value from the generator in `rpcResponseGenerator` and never resumes it, so
  the `finally` that deletes the entry and clears the timer never runs. A final message (no `cont`) closes the call
  before its value is yielded.
- A stream returned while it is parked waiting for a message: the wire cancel goes out, but the server answers a cancel
  with nothing, so the generator stays parked with its consumer's `for await` and everything that closure holds (a
  whole parsed transcript in `livetranscript.ts`). `return()` also ends the parked generator itself.

The comment in `sendRpcCommand` that says `finally` never runs for a parked stream is rewritten to match. A chunk the
server sent before it saw the cancel can now arrive with no entry: it is dropped, and the "response generator not found"
log names the `resid` only, because a logged object keeps its payload alive in the console's buffer.

**Acceptance:**
- after a one-shot call resolves with data, with an error, with an empty final response, or by timeout, its id is not in
  `openRpcs` and no timer is pending
- calling `return()` on a stream parked between chunks sends exactly one cancel, removes its entry, clears its timer, and
  its consumer's `for await` loop finishes
- a stream that is still open delivers every chunk in order, including a final message that carries data
- a message for a cancelled stream that arrives late throws nothing and is not delivered

### Task 2: A closed terminal is collectable
**Depends on:** none
**Files:** `frontend/app/store/wps.ts`, `frontend/app/store/wps.test.ts`, `frontend/app/store/global.ts`, `frontend/app/view/term/term-model.ts`, `frontend/app/view/term/term-model.test.ts`, `scripts/cdp/scenarios-agent-release.mjs`, `scripts/cdp/scenarios.mjs`

**What to build:** Two references each keep a closed terminal's `TermWrap` alive. Both must go: releasing only one was
tried live and freed nothing.

- The `blockfile` handler in `global.ts` calls `getFileSubject` for every output event, which takes a reference nothing
  releases, so the pane's own `release()` never reaches zero. An event is handed to the subject a pane already holds, and
  creates and references none. Put that lookup in `wps.ts`.
- `orefAtomCache` keeps the block's `fontsizeatom`, whose closure holds the `TermViewModel`, whose `termRef.current` is the
  disposed `TermWrap`. `TermViewModel.dispose()` clears `termRef.current`. Clear it there and not in `term.tsx`'s effect
  cleanup: that effect reruns on a settings change and reads a non-null `termRef.current` to give the focus back.

Add a scenario `agent-release` in its own file, listed in `scenarios.mjs`. It opens a terminal tab on a real block with
`makeTab`, shows it and waits for shell output, closes the tab, and counts the survivors: take the `TermWrap` prototype
from a mounted terminal (the fiber walk in `scenarios-agent-start-failed.mjs`), call `HeapProfiler.collectGarbage`, then
`Runtime.queryObjects` on that prototype through `h.cdp`, and look for one with the closed block's id.

**Acceptance:**
- an event for a file no pane holds creates no subject
- after any number of events, one `release()` of the pane's subject completes it, and the next `getFileSubject` for the
  same file returns a new one; a pane still subscribed receives every event
- after `TermViewModel.dispose()`, `termRef.current` is null
- scenario `agent-release`, step "a closed terminal leaves no TermWrap": the terminal showed output, and after the close
  no `TermWrap` with that block id is left

### Task 3: Shell-task and subagent refreshes leave out image data
**Depends on:** none
**Files:** `pkg/wshrpc/wshrpctypes_agents.go`, `pkg/wshrpc/wshserver/wshserver_agents.go`, `pkg/wshrpc/wshserver/transcript.go`, `pkg/wshrpc/wshserver/transcript_test.go`, `frontend/types/gotypes.d.ts`, `frontend/app/view/agents/shelltasksstore.ts`, `frontend/app/view/agents/shelltasksstore.test.ts`, `frontend/app/view/agents/subagentsstore.ts`, `frontend/app/view/agents/subagentsstore.test.ts`

**What to build:** `refreshShellTasks` and `refreshSubagents` read the last 2,000 and 1,000 lines of an agent's transcript on
its activity, the first also every 5 seconds while a background command runs. Neither reads an image, yet each answer
carries every screenshot the agent took. Add an optional `omitimages` field (`OmitImages bool`) to
`CommandGetAgentTranscriptData`; with it set, each returned line has the payload of its base64 image data emptied, both
in an image block's `source.data` and in the copy Claude Code keeps under `toolUseResult` (`file.base64`). The block itself
stays. Only these two calls set it: the transcript view draws tool-result images, so every other read and the live stream
keep them. Run `task generate` after the type change.

**Acceptance:**
- with `omitimages`, a line holding a tool-result screenshot comes back as valid JSON that differs only in the emptied
  payloads, and a line without image data comes back byte for byte
- a text block or tool input that quotes such JSON inside a string is left unchanged
- without `omitimages`, every line is returned unchanged, images included
- line count and order are the same with and without it
- both refreshes send `omitimages: true` and extract the same shell tasks and subagents as before
