# Judge verdict as edits to the proposal

**Verify:** `node scripts/verify.mjs ./pkg/minijudge ./pkg/wshrpc/...`
**Check:** `node --stack-size=4000 node_modules/typescript/lib/tsc.js --noEmit`
**Final:** `node scripts/cdp/final-verify.mjs judge-working judge-verdict judge-terminal judge-card`
**Prototype:** C:\Users\kael02\IdeaProjects\waveterm\.superpowers\design\judge-verdict\project\Main.dc.html

The canvas's folder holds six boards. Main is today's Judge tab (the baseline being replaced); C3-PlanDiff,
C3-Disagrees and C3-NoEdits are the new Judge tab per stance; C3-Card is the transcript card; Send-NextMessage is
how a landed verdict reaches the agent. Builds on the /judge spec `docs/superpowers/specs/2026-12-02-mini-judge-design.md`.

Decisions beyond the design, and why:

- **The judge reports edits, not a flat claim list.** `JudgeVerdict` gains `edits`: the proposal's steps in its own
  order, then the judge's additions, each `{kind: keep|change|drop|add, text, note, claims}`. The verdict's existing
  `claims` keeps only the claims under the whole proposal (the "Claims under the whole proposal" section). Why: the
  boards attach each claim to the step it stands under, and only the judge knows which step that is.
- **Old records are not migrated.** `edits` is `omitempty`, so a verdict stored before this change has none: its box
  shows the head bar with "no edits" and its claims list under the whole proposal. Why: records are a per-session
  history, re-judging is one click, and a migration would have to invent the step mapping.
- **A claim inside an edit may have empty `claim` text** (the step itself is the claim; only its evidence shows, as
  on C3-Disagrees). A claim under the whole proposal still needs its text. A fresh report needs at least one edit.
- **The diff stat counts add, drop, change**, omitting zeros (`+1 −3`); keep rows are not counted; all zero reads
  "no edits". With every row a keep, the rows carry no action label and the line "No edits: its own pick lands on the
  same plan." sits under the box (C3-NoEdits). A keep row in a mixed verdict says "Keep" (C3-Disagrees).
- **A row opens by default when any claim under it is not held**, as the boards' script does; its toggle reads the
  claim count ("1 wrong · 1 held"). Drop rows use muted text with no strike-through (feedback 002 over 001).
- **The pick folds to its lead**: the first paragraph's leading bold span when it opens with one, else its first
  sentence, markdown markers stripped and a leading heading line ("## Pick") skipped. Opened, the whole pick renders
  as markdown with the transcript's renderer (`markdownmessage.tsx`), not as raw text as Main shows today. The
  same/different direction moves from the pick's section into the edits box's head bar.
- **The card (C3-Card) is the compact verdict**: chip, why, actions, the edits box with rows (sign, text, note,
  action) but no claim toggles, no "Claims under the whole proposal", the alternative clamped to three lines, and the
  pick folded. The Judge tab and the Terminal Judge view show the full body. The card's head bar prefix is
  "Proposal at 10:10" and it carries no direction label. The card shows no sent/unseen note; an error still shows.
- **A landed verdict rides with the next message** (Send-NextMessage). When the newest verdict lands unsent and the
  agent shows Rendered, it is staged on that agent's composer as a chip ("Judge's verdict" + the stance-toned
  headline + a remove button labelled "Don't send the verdict") and the footer hint reads "Enter sends both".
  Sending the box then delivers the person's composed text (attachments and mentions included) followed by the
  verdict, as one message through `JudgeSendCommand` with the new `text` field, which stamps the record sent. Text
  first: the tray sits above the text the way attachments do, and attachments also follow the text. Why one message
  through the judge command: the verdict's wording stays the server's (`minijudge.AgentMessage`), and sent is
  stamped in the same call.
- **Staging is frontend state** (a per-agent jotai atom holding the staged record id), not persisted: a reload or
  restart leaves the verdict unstaged with "Send to agent", which loses nothing. The stage clears on a send, on the
  chip's remove, when the staged record gets `sentts` (Send now), or when a newer judge starts. A ! bash line, a
  brainstorm-routed answer or a session command never carries it; it stays staged. An empty box cannot send the
  verdict alone (Send stays disabled as today); "Send now" in the tab does that.
- **The tab's action row has three states**: unsent → "Send to agent" (primary), note "The agent has not seen this";
  staged → "Send now" (secondary), note "Goes with your next message"; sent → "Send to agent" disabled, note "Sent to
  the agent". The Terminal Judge view has no composer, so there a staged verdict shows as unsent. The actions sit
  right under the why on every board, above the edits.
- **Colors** map onto existing tokens: diff rows on `--color-diff-added`/`--color-diff-removed` and their
  `--diff-*-tint` / `--diff-*-edge`; claim and stance tones on success/warning/error. No new tokens.
- **Fixtures use the boards' samples** (the 10:10 "What I found" partly verdict, the 09:38 disagrees verdict), so the
  Final screenshots compare against the canvas.

### Task 1: The verdict's edits and the send's text on the wire
**Depends on:** none
**Files:** `pkg/wshrpc/wshrpctypes_judge.go`, `frontend/types/gotypes.d.ts`

Goal: add `JudgeEdit {Kind, Text, Note, Claims}` (json `kind`, `text`, `note,omitempty`, `claims,omitempty`), kind
constants `JudgeEdit_Keep|Change|Drop|Add` = "keep" | "change" | "drop" | "add", `JudgeVerdict.Edits` (json
`edits,omitempty`; `claims` now documented as the claims under the whole proposal) and `CommandJudgeSendData.Text`
(json `text,omitempty`), then `task generate`.

Acceptance:
- `gotypes.d.ts` has `JudgeEdit`, `JudgeVerdict.edits?` and `CommandJudgeSendData.text?`; `go build ./...` and the
  Check pass with no other file changed.

### Task 2: The judge writes edits, and a send carries the person's text
**Depends on:** Task 1 (uses `JudgeEdit`, `JudgeVerdict.Edits` and `CommandJudgeSendData.Text`)
**Files:** `pkg/minijudge/check-prompt.md`, `pkg/minijudge/minijudge.go`, `pkg/minijudge/minijudge_test.go`, `pkg/wshrpc/wshserver/wshserver_judge.go`, `pkg/wshrpc/wshserver/wshserver_judge_test.go`

Goal: the check prompt asks for `edits` (the proposal's steps in order as keep/change/drop, each with a one-line note
and the claims it stands on, then added steps) and `claims` for the whole proposal; `ParseVerdict`, `verdictText` and
`JudgeSendCommand` follow the header's decisions.

Acceptance:
- a report's edits round-trip through `ParseVerdict` in order, claims sorted wrong → unverified → held within each
  edit and in the whole-proposal list
- `ParseVerdict` refuses no edits, an unknown kind, an empty edit text, and an empty claim text outside an edit, the
  reason naming the edit or claim; an empty claim text inside an edit is accepted
- `AgentMessage` carries every edit's kind, text and note and every claim
- `JudgeSendCommand` with `text` types exactly one message, the text, a blank line, then the verdict, and stamps
  `sentts`; without `text` it types the verdict alone (new cases beside `TestJudgeSendTypesTheVerdictAndStampsIt`)

### Task 3: The Judge tab and the card draw the verdict as edits
**Depends on:** Task 1 (uses the `JudgeEdit` type and `verdict.edits`)
**Files:** `frontend/app/view/agents/judgemodel.ts`, `frontend/app/view/agents/judgemodel.test.ts`, `frontend/app/view/agents/judgeverdict.tsx`, `frontend/app/view/agents/judgecard.tsx`, `frontend/app/view/agents/judgepane.tsx`, `scripts/cdp/scenarios-judge.mjs`

Goal: the landed body in the C3 boards' order (chip and why, actions, "Its edits to the proposal" box with its head
bar and rows, "Claims under the whole proposal" when any, the alternative, the folded pick) in the tab and the
Terminal Judge view, and the compact body in the card, per the header. Rows carry `data-judge-edit=<kind>`, the stat
`data-judge-diffstat`; the existing `data-judge-*` attributes stay.

Acceptance:
- `judgemodel.test.ts` covers the diff stat ("+3 −1 ~2", "+1 −3", "no edits"), default-open rows, the all-keep case,
  an old record with no edits, and the pick's lead (bold-span lead, first sentence, heading skipped)
- judge-verdict step: the 10:10 partly verdict in the tab in C3-PlanDiff order, stat `+3 −1 ~2`, rows A and Rebuild
  open and the rest closed, two claims under the whole proposal, the pick folded to its lead (replaces Main's layout)
- judge-verdict step: a row's toggle opens and closes its claims, and the pick's fold opens the whole pick rendered as
  markdown with no literal `##` or `**` (C3-PlanDiff)
- judge-verdict step: the 09:38 disagrees verdict: three Drop rows, a Keep row, an Add row with no claims, stat
  `+1 −3`, a claim with no text showing its evidence alone (C3-Disagrees)
- judge-verdict step: an agrees verdict whose edits all keep: "Same direction", "no edits", no action labels, the
  no-edits line, no whole-proposal section (C3-NoEdits)
- judge-card step: with Diff selected the card shows the compact verdict (rows with sign, text, note and action, no
  claim toggles, no whole-proposal section, pick folded), and a sent verdict's Send is disabled (C3-Card)
- the existing judge-working, judge-terminal and failed-judge steps still pass

### Task 4: A landed verdict rides with the next message
**Depends on:** Task 3
**Files:** `frontend/app/view/agents/judgestore.ts`, `frontend/app/view/agents/judgemodel.ts`, `frontend/app/view/agents/judgemodel.test.ts`, `frontend/app/view/agents/judgeverdict.tsx`, `frontend/app/view/agents/judgecard.tsx`, `frontend/app/view/agents/judgepane.tsx`, `frontend/app/view/agents/renderedcomposer.tsx`, `scripts/cdp/scenarios-judge.mjs`

Goal: stage the newest verdict on land, the composer's chip and hint, the box's send through `JudgeSendCommand` with
`text` while staged, and the action row's three states, per the header; the row's state is a pure
`judgeSendState(record, stagedId, hasComposer)` in `judgemodel.ts`. A failed send keeps the stage and the box's text
and reports through the composer's existing failure path.

Acceptance:
- `judgemodel.test.ts` covers `judgeSendState`'s three states and that no composer reads staged as unsent
- judge-verdict step: a verdict landing in Rendered stages it: the composer shows the "Judge's verdict" chip with the
  headline and "Enter sends both", and the tab shows "Send now" and "Goes with your next message" (Send-NextMessage)
- judge-verdict step: typing a line and pressing Enter calls `judgesend` with the block, the record's id and the typed
  text, and the chip leaves the composer
- judge-verdict step: the chip's remove button unstages it and the tab returns to "Send to agent" and "The agent has
  not seen this"; Send to agent then calls `judgesend` without text and the note reads "Sent to the agent"
- judge-terminal step: in Terminal the landed verdict shows "Send to agent", not "Send now"
