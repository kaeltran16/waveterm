# Every live agent on the phone

**Spec:** `docs/superpowers/specs/2026-12-03-remote-mode-rethink-design.md`
**Prototype:** C:\Users\kael02\IdeaProjects\waveterm\.superpowers\design\remote-mode-rethink\project\InRow.dc.html
**Verify:** `node scripts/verify.mjs ./pkg/remotemode/... ./pkg/agentask ./pkg/effortauto ./pkg/jarvis ./pkg/orchestrate ./pkg/wshrpc/... ./cmd/wsh/cmd ./cmd/remotepreview ./cmd/server`
**Check:** `node --stack-size=4000 node_modules/typescript/lib/tsc.js --noEmit && go vet ./pkg/remotemode/... ./pkg/agentask ./pkg/effortauto ./pkg/jarvis ./pkg/orchestrate ./pkg/wshrpc/... ./cmd/wsh/cmd ./cmd/remotepreview ./cmd/server`
**Final:** `node scripts/cdp/final-verify.mjs remote-phone remote-chat remote-switch agent-header transcript-media transcript-census-rows`

Decisions beyond the spec, which every task follows:

1. **The hand-over registry becomes a registry of live agents.** It already keeps each agent's `since`, the 15 s grace
   and the refusal while away. It now takes in every eligible agent instead of the handed ones. The only reason a chat
   ends is `exited`, since turning remote mode off closes the page.
2. **Eligible also means a running process.** A stopped worker stays in the roster and a killed pi reports no end, so a
   stopped tab is not listed, and a press on a pi agent also needs a child process under its shell (`processTree` in
   `pkg/orchestrate/liveness.go`). Only presses pay for that process read.
3. **Approve and Deny answer one recorded request**, through `agentask.DeliverPermission` as the desk's band does, and
   clear the band there. Today's blind `1` puts a plan in auto mode, and can answer a prompt newer than the one shown.
   With no recorded request, or several at once (`ErrPermissionQueued`, refused at the desk too), the row says to answer
   at the desk and takes no text. A request Arc answered stops reading as waiting at once, not when its tool ends.
4. **Wire.** `remotemode.PhoneAgent` replaces `HandedAgent` with the same fields, plus `lead` (bool, an orchestrator
   run's lead), `initiative` `{id, title}` (the one it conducts) and `permission` `{id, kind, tool, text}`, where `kind`
   is `command`, `edit`, `plan` or `tool`, and an edit's text is only its path. Approve and deny post `{permid, text?}`.
   `openChat(root, tab, ui)` keeps its `ui` fields; `ui.initial` is a `PhoneAgent`.
5. **The server groups and orders the list**, so Go tests cover it and the page only draws. Among a project's waiting
   rows, questions and permission prompts come before check-ins, as on the board, each longest wait first.
6. **An escalated question is a question.** Its attention item does not name its ask, so the item gains `askoref`.
7. **A new conductor opens in the first window's workspace** (`client.WindowIds[0]`), since the phone has none.
8. **Freshness and motion.** The list keeps its 10 s poll and the chat its stream. The page has no motion layer, so state
   changes draw without one. Long-idle agents do not collapse.
9. **Layout items the spec does not name:** a message Arc typed draws as a labelled row that opens to its text, and a wsh
   change card as a command step. Both stay readable without the desk's cards.
10. **Task 1 splits the files the chat and the list share** (CSS, preview fixtures, scenario), so Tasks 3 and 4 run
    beside each other.

### Task 1: Every live agent can be driven, and hand-over is gone
**Depends on:** none
**Files:** `pkg/remotemode/handover.go`, `pkg/remotemode/handover_test.go`, `pkg/remotemode/live.go`, `pkg/remotemode/live_test.go`, `pkg/remotemode/agents.go`, `pkg/remotemode/agents_test.go`, `pkg/remotemode/handler.go`, `pkg/remotemode/handler_test.go`, `pkg/remotemode/remote.go`, `pkg/remotemode/remote_test.go`, `pkg/remotemode/waiting.go`, `pkg/agentask/permission.go`, `pkg/agentask/permission_test.go`, `pkg/orchestrate/liveness.go`, `pkg/orchestrate/liveness_test.go`
**Files:** `pkg/wshrpc/wshrpctypes_remote.go`, `pkg/wshrpc/wshclient/wshclient.go`, `pkg/wshrpc/wshserver/wshserver_remote.go`, `pkg/wshrpc/wshserver/wshserver_remoteagents.go`, `pkg/wshrpc/wshserver/wshserver_remoteagents_test.go`, `pkg/wshrpc/wshserver/wshserver_permission.go`, `cmd/server/main-server.go`, `cmd/wsh/cmd/wshcmd-remote.go`, `cmd/wsh/cmd/wshcmd-remote_test.go`, `frontend/app/store/wshclientapi.ts`, `frontend/types/gotypes.d.ts`
**Files:** `frontend/app/view/agents/handtophone.ts`, `frontend/app/view/agents/handtophone.test.ts`, `frontend/app/view/agents/agentheader.tsx`, `frontend/app/view/agents/remotestore.ts`, `frontend/app/view/agents/remotemarkdown.ts`, `frontend/app/store/keybindings/bindings.ts`, `frontend/app/store/keybindings/bindings.test.ts`, `docs/keyboard-shortcuts.md`, `docs/remote-phone.md`
**Files:** `pkg/remotemode/web/static/phone.js`, `pkg/remotemode/web/static/model.js`, `pkg/remotemode/web/model.test.js`, `pkg/remotemode/web/static/chat.js`, `pkg/remotemode/web/static/chatmodel.js`, `pkg/remotemode/web/chatmodel.test.js`, `pkg/remotemode/web/static/phone.css`, `pkg/remotemode/web/static/chat.css`, `pkg/remotemode/web/static/index.html`, `pkg/remotemode/web/static/sw.js`, `pkg/remotemode/web/sw.test.js`
**Files:** `cmd/remotepreview/main.go`, `cmd/remotepreview/main_test.go`, `cmd/remotepreview/chatfixture.go`, `cmd/remotepreview/chatfixture_test.go`, `scripts/cdp/scenarios.mjs`, `scripts/cdp/scenarios-agent.mjs`, `scripts/cdp/scenarios-agent-header.mjs`, `scripts/cdp/scenarios-settings.mjs`, `scripts/cdp/remote-phone-kit.mjs`, `scripts/cdp/scenarios-remote-phone.mjs`, `scripts/cdp/scenarios-remote-chat.mjs`

Goal: with remote mode on, the phone lists and drives every eligible agent with no step per agent, and nothing of
hand-over is left.

**Acceptance:**
- The list holds every live claude or pi session in a terminal that is not a run worker: leads, conductors and
  agent-started workers included; stopped workers, exited sessions, other harnesses and run workers left out.
- Send, stop, approve and deny each re-check eligibility. A press on an agent that exited to its shell, a killed pi
  included, types nothing. An agent failing the check for under 15 s stays listed and its presses are refused; after that
  its chat ends with `exited`.
- Approve on `ExitPlanMode` picks "Yes, manually approve edits", and on any other prompt "Yes". Deny with text rejects,
  then sends the text. A `permid` no longer waiting answers 409 and types nothing. After an answer the desk's permission
  band clears and the row no longer waits. Decision 3's other cases hold.
- `since` is when the agent entered its state: one idle for 40 minutes reads 40 minutes on the first open.
- `PhoneAgent` carries decision 4's fields, and the stream sends the agent again when its permission changes.
- Hand to phone, its `p` key, `wsh remote hand` and `take-back`, both RPC commands, `RemoteStatusData.Handed`, the phone's
  Take back and its route, and the `remote-hand` scenario are deleted; the phone guide and shortcut list match.
  `agent-header` gains a step showing the header without the phone button.
- Tapping a push opens the list, also when the page is open on a chat: a test of `sw.js`'s click handler, and a
  `remote-phone` step that sends the page the same message from a chat.
- The phone scenario is split: helpers in `remote-phone-kit.mjs`, `remote-phone` (the list) and `remote-chat` (the chats,
  each opened by `#agent/<tab>` on the preview's `chat` fixture from `chatfixture.go`). `chat.css` holds the chat's
  styles. Every existing step passes in one of the two, less Take back's.
- `remote-chat` shows the permission card for a command and for a plan with its whole text, Approve and Deny with their
  `permid` recorded, the answer-at-the-desk case, and a chat whose agent exits while open, with the way back to the list.

### Task 2: An initiative's owner actions work with no window
**Depends on:** none
**Files:** `pkg/effortauto/effortauto.go`, `pkg/effortauto/effortauto_test.go`, `pkg/wshrpc/wshserver/wshserver_effortauto.go`, `pkg/wshrpc/wshserver/wshserver_effortauto_test.go`, `pkg/wshrpc/wshserver/wshserver_remoteinitiative.go`, `pkg/wshrpc/wshserver/wshserver_remoteinitiative_test.go`, `pkg/wshrpc/wshserver/wshserver_blocks.go`

Goal: `func RemoteInitiative(ctx context.Context, effortOID, action string) error` in wshserver applies Keep going, Stop or
Acknowledge exactly as the desk's `EffortAutoCommand` does.

**Acceptance:**
- It accepts `keepgoing`, `stop` and `ack`, and refuses every other action before reading the initiative.
- With the conductor's tab closed, `keepgoing` and `stop` start a new conductor in decision 7's workspace, and the line
  owed reaches it. `ack` starts none.
- An action the initiative's state no longer takes, and an initiative that is gone or no longer autonomous, return an
  error wrapping the new sentinel `effortauto.ErrState`. The `EC-AUTO-STATE:` message text is unchanged.

### Task 3: The phone draws transcripts as Rendered lays them out
**Depends on:** Task 1
**Files:** `frontend/app/view/agents/attachmentsblock.ts`, `frontend/app/view/agents/attachmentsblock.test.ts`, `frontend/app/view/agents/composerattachments.ts`, `frontend/app/view/agents/composerattachments.test.ts`, `frontend/app/view/agents/transcriptlayout.ts`, `frontend/app/view/agents/noticehead.ts`, `frontend/app/view/agents/noticehead.test.ts`, `frontend/app/view/agents/narrationtimeline.tsx`, `frontend/app/view/agents/remoteprojectors.ts`, `scripts/sync-remote-web.mjs`, `Taskfile.yml`, `AGENTS.md`
**Files:** `pkg/remotemode/web/static/projectors.js`, `pkg/remotemode/web/projectors.test.js`, `pkg/remotemode/web/static/transcript.js`, `pkg/remotemode/web/static/chat.js`, `pkg/remotemode/web/static/chatmodel.js`, `pkg/remotemode/web/chatmodel.test.js`, `pkg/remotemode/web/static/chat.css`, `pkg/remotemode/web/static/sw.js`, `cmd/remotepreview/chatfixture.go`, `cmd/remotepreview/chatfixture_test.go`, `cmd/remotepreview/testdata/transcript-kinds.jsonl`, `cmd/remotepreview/testdata/phone-chat.jsonl`, `cmd/remotepreview/testdata/siem-deploy.jsonl`, `cmd/remotepreview/testdata/vault-sync.jsonl`, `cmd/remotepreview/testdata/docs-worker.jsonl`, `scripts/cdp/scenarios-remote-chat.mjs`

Goal: a transcript on the phone has the same steps, titles, folds and fold summaries as the same transcript in Rendered.

**Acceptance:**
- `projectors.js` also exports the desk's layout: `layoutTranscript`, `stepRows`, `stepTitle`, the notice labels now in
  `narrationtimeline.tsx`, `extractSubagentSpawns` and the queued-prompt list. It holds no React, store or RPC code; the
  attachment helpers the layout needs move to `attachmentsblock.ts`. The freshness test fails on a stale bundle, and
  `AGENTS.md` names the added sources, and so does the `sources` list of `sync:remoteweb` in `Taskfile.yml`, with every file
  they import at run time, so an edit to any of them rebuilds the bundle.
- The phone passes the layout what Rendered passes: thoughts on, the agent working as `active`, its lead role and the
  initiative it conducts (decision 4), and the subagents still running, read from its own transcript. The same entries
  and options give the same items as `transcriptlayout.ts`.
- `remote-chat` gains steps over `transcript-kinds.jsonl` showing: a closed fold with its "Worked for" summary and the
  same fold open; a thought; a slash command and a skill; a `!` shell card; a compaction; an interrupt; a notice; a
  queued message at the foot; a message Arc typed, opened; a pasted image and an attached file as named chips.
- A command step opens to its output, a failed one showing its exit code. Edits, reads and searches are one line that
  does not open. A subagent step expands in place to its line and outcome. Each has a `remote-chat` step.
- An open fold or step stays open, and the scroll position holds, when new lines arrive (a `remote-chat` step).
- Every string from the transcript is drawn as text. The existing `remote-chat` steps still pass. The note on an agent that is
  asking sends the owner to the list, not to a Questions section, which Task 4 removes.
- At the desk, `transcript-media` and `transcript-census-rows` pass unchanged.

### Task 4: The list by project, with what waits inside its row
**Depends on:** Task 1, Task 2 (calls its `RemoteInitiative` and reads `effortauto.ErrState`)
**Files:** `pkg/jarvis/attention.go`, `pkg/jarvis/attention_ask_test.go`, `pkg/wshrpc/wshrpctypes_channels.go`, `frontend/types/gotypes.d.ts`, `pkg/remotemode/waiting.go`, `pkg/remotemode/waiting_test.go`, `pkg/remotemode/list.go`, `pkg/remotemode/list_test.go`, `pkg/remotemode/live.go`, `pkg/remotemode/live_test.go`, `pkg/remotemode/agents.go`, `pkg/remotemode/agents_test.go`, `pkg/remotemode/handler.go`, `pkg/remotemode/handler_test.go`, `pkg/remotemode/remote.go`, `pkg/remotemode/remote_test.go`, `pkg/remotemode/pusher.go`, `pkg/remotemode/pusher_test.go`, `cmd/server/main-server.go`
**Files:** `pkg/remotemode/web/static/phone.js`, `pkg/remotemode/web/static/model.js`, `pkg/remotemode/web/model.test.js`, `pkg/remotemode/web/static/phone.css`, `cmd/remotepreview/main.go`, `cmd/remotepreview/main_test.go`, `scripts/cdp/scenarios-remote-phone.mjs`, `docs/remote-phone.md`

Goal: the phone's list is the Prototype's board, and questions, permission prompts and check-ins are answered from it.

**Acceptance:**
- Agents group by channel name, else working folder name. Projects with something waiting come first, longest wait first,
  then by most recent activity. Rows go waiting, working, idle (decision 5). Each agent has one row.
- A question is inside its agent's row with Answer, escalated ones included. One from an agent that is not listed gets a
  row in its project with Answer and no chat. A question owned by a lead neither shows nor counts as waiting on the owner.
- A permission prompt shows its command in the row with Approve and Deny, which send its `permid`.
- A check-in shows its line with Stop and Keep going in its conductor's row, and an initiative finished on main shows
  Acknowledge. With no live conductor the initiative has its own row in its project, the same buttons and no chat. The
  routes go through the existing Access, origin and content-type checks, and no other initiative action is reachable.
- An action or answer that no longer applies (409) says so and refreshes the list.
- Everything else waiting at the desk, branch reviews and held merges included, is in the read-only section after the
  projects.
- Pushes: one per new question and per new waiting item, check-ins ("Check-in") and finished initiatives ("Initiative
  done") included; none for a permission prompt or a finished turn.
- `remote-phone` has a step drawing the Prototype's board from the main fixture, with its header counts, rows and Held runs,
  and steps for: answering from a row; Approve and Deny; Keep going and Stop; Acknowledge; an initiative row with no
  conductor; a question row with no chat; an action gone at the desk; opening a plain row and an "Open the transcript"
  link; the empty list. The phone guide describes the list and check-ins.
