# Kickoff on the Initiative tab

**Verify:** `node scripts/verify.mjs ./pkg/jarvis ./pkg/effortauto ./pkg/wshrpc/... ./cmd/wsh/cmd`
**Check:** `node --stack-size=4000 node_modules/typescript/lib/tsc.js --noEmit && go vet ./pkg/jarvis ./pkg/effortauto ./pkg/wshrpc/... ./cmd/wsh/cmd`
**Final:** `node scripts/cdp/final-verify.mjs kickoff-tab kickoff-card auto-kickoff workspace-initiative`
**Prototype:** C:\Users\kael02\IdeaProjects\waveterm\.superpowers\design\kickoff-pane\project\R1-InitiativeTab.dc.html

An autonomous initiative's kickoff moves, in the Rendered view, from the Brainstorm tab into the workspace pane's
Initiative tab ("What the conductor is held to": four lines, the asked one opened as its question, the chunk list,
and the Hand off footer), and the transcript's brainstorm card becomes a Kickoff card that folds to one row while that
tab shows. The prototype is the spec; there is no separate spec file.

Decisions beyond the design, with why:

1. **Data stays where it is.** The four lines, the question, the working text and Hand off come from the conductor's
   own brainstorm.json `kickoff` record (`brainstormAtom(agent.id)`), the chunks from the effort. The tab shows the
   kickoff only in the conductor's session (its brainstorm's `kickoff.effort` is the tab's effort) while
   `autonomy.state` is `kickoff`; any other session's Initiative tab stays the read-only view. Why: one source per
   fact, no new wire for the kickoff.
2. **Which line a question asks** is the question's `part` when it is one of `done`, `notdoing`, `failedif`,
   `landing` (the ids the existing kickoff fixture already uses), else the first unsettled line in that order. The
   conductor skill now names those part ids. Why: code decides the slot deterministically; the fallback keeps a stray
   part id from hiding the question.
3. **A line is settled** when its record field is filled (`landing` non-null). An open line not asked reads "Asked
   next" when it is the first open line and nothing is asked, "Asked last" for Lands on otherwise, else "Not asked
   yet". The footer names the open lines ("Lands on is still open", "Failed if and Lands on are still open", "All four
   lines are still open"), in warning ink while a question waits on you, muted otherwise. Why: R1 (the approved board)
   uses warning while asking; S2/S6 differ, and asking is when the reason matters.
4. **Terminal view keeps the brainstorm pane's kickoff** (KickoffBar) unchanged: Terminal has no workspace pane. The
   Rendered transcript's old kickoff approve card (`renderedbscheck.tsx` KickoffCard) is replaced by the Kickoff card.
5. **Auto-open** offers the Initiative tab (`{kind:"initiative", effortId}`) instead of the Brainstorm tab for a
   kickoff brainstorm, under the same arrival rules; closing it turns auto-open down for the session as closing the
   Brainstorm tab does. The Brainstorm tab stays openable by hand.
6. **Hand off record after the kickoff:** `EffortAutonomy` gains `done`, `notdoing`, `failedif`, written by the
   hand off beside the kickoff file, so the S4 "Held to" fold reads them without parsing markdown. The kickoff file
   stays what agents read; both are written once, from the same payload, and never edited.
7. **Removed chunks (S6)** are the initiative's `chunk removed: <label>` notes stamped at or after
   `autonomy.startedts`. `removeChunk` now notes the removed chunk's label even when the op named it by index. Why:
   the chunk is gone from the list, and the note trail is the only record of it.
8. **Narrow:** under the tab's existing 420px container breakpoint the labels stack over their text, the record head
   reads "Held to", and the footer wraps (S5).
9. **Tab badge** reads `kickoff` while `autonomy.state` is `kickoff`, `autonomous` in any later autonomy state, and the
   effort status otherwise. The kickoff tab shows the amber waiting dot (strip and collapsed strip count) while the
   conductor's brainstorm waits on you (the Brainstorm tab's existing rule, moved to this tab for a kickoff).
10. **Digit keys** pick the asked question's answers in the kickoff tab, as they do in the brainstorm pane.
11. **The kickoff.md link** (tab and handed-off row) opens `autonomy.kickoff` in the workspace pane's File tab.
12. **The handed-off row** is how the `brainstorm: approved` line reads in a session whose brainstorm is a kickoff, so
    it stays where the hand off happened; the live card at the transcript's end goes once the initiative left
    `kickoff`. The conductor's first prompt (its session bound as the initiative's conductor, `conductorsAtom`) reads
    as the "Arc · kickoff for <initiative>" pill.
13. **Motion:** a line just settled and a chunk just added wash (moment 14, the chunk reading "just added" while it
    washes); a new question trades in place (moment 10's ViewSwap as the brainstorm card uses); the record and card
    grow with AutoHeight (15); the settled count ticks (12); the Ready footer's Keep talking reveals (6); the Held-to
    fold opens with PaneReveal (6); a refused Hand off nudges (13).

### Task 1: Hand off keeps the record; removed chunks keep their label
**Depends on:** none
**Files:** `pkg/waveobj/wtype.go`, `pkg/wshrpc/wshserver/wshserver_effortauto.go`, `pkg/wshrpc/wshserver/wshserver_effortauto_test.go`, `pkg/jarvis/effortops.go`, `pkg/jarvis/effortops_test.go`, `frontend/types/gotypes.d.ts`
- `EffortAutonomy` has `Done`, `NotDoing`, `FailedIf` (json `done`, `notdoing`, `failedif`, omitempty); a successful hand off stores the payload's three lines there; a refused one stores nothing. `task generate` run, `gotypes.d.ts` committed.
- `removeChunk` appends the note `chunk removed: <label>` with the chunk's label whether the op named it by label or by 1-based index.

### Task 2: Kickoff view model and the conductor's part ids
**Depends on:** none
**Files:** `frontend/app/view/agents/kickoffmodel.ts`, `frontend/app/view/agents/kickoffmodel.test.ts`, `frontend/app/view/agents/brainstormmodel.ts`, `skills/conductor/SKILL.md`, `cmd/wsh/cmd/claude-mod/skills/conductor/SKILL.md`, `docs/superpowers/specs/2026-12-02-autonomous-initiative-pipeline-design.md`
Pure model every kickoff view reads (header decisions 2, 3, 7, 9). Labels and landing words come from `brainstormmodel.ts`'s existing kickoff strings (export what is needed, never copy). Interface, exact:
```ts
export type KickoffLineKey = "done" | "notdoing" | "failedif" | "landing";
export type KickoffLine = { key: KickoffLineKey; label: string; text: string; state: "settled" | "asked" | "open"; note: string | null };
export type KickoffView = { phase: "asking" | "writing" | "ready"; lines: KickoffLine[]; settled: number; asked: KickoffLineKey | null; openLine: string };
export function kickoffView(f: BrainstormFile): KickoffView | null;            // null without f.kickoff
export function kickoffCardStatus(v: KickoffView, working: string | null, chunks: number): string;
export function workingLine(working: string): string;                          // "The conductor is sizing the chunks"
export function kickoffChunkHead(effort: Effort): string;                       // "4 chunks drafted · none started" | "2 of 4 chunks done · the conductor takes the rest"
export function whatsLeft(effort: Effort): { done: number; total: number } | null; // null when no chunk is done
export function removedChunks(effort: Effort): string[];
export function checkInAt(chunks: number): number;                             // twice the chunks
export function handedOffLine(chunks: number, landing: KickoffLanding): string; // "5 chunks · lands on the initiative branch"
export function tabBadge(effort: Effort): string;                               // decision 9
```
- Phase: `ready` when `kickoffReady(f)`; `asking` while a question is open and the conductor is not writing; else `writing`.
- `kickoffCardStatus` reads "Failed if · 2 of 4 settled" asking, "Sizing the chunks · 3 of 4 settled" writing, "All 4 settled · 5 chunks" ready.
- `removedChunks` returns the label alone: a note `chunk removed: <label> · <batch note>` (effortops' `noteSuffix`) drops everything from the first ` · `.
- Tests cover each phase, a removed-chunk note carrying a batch note, the question-part fallback, every open-line note, the footer phrasings for one, two, three and four open lines, removed chunks before and after `startedts`, and the badge per autonomy state.
- The conductor skill tells the conductor to set each kickoff question's `part` to `done`, `notdoing`, `failedif` or `landing`, and that the user answers in the Initiative tab; `task sync:claudemod` copy committed. The spec's decision 7 says the kickoff shows in the Initiative tab in Rendered and the brainstorm pane in Terminal.

### Task 3: The Initiative tab holds the kickoff
**Depends on:** Task 1 (the autonomy `done`/`notdoing`/`failedif` fields), Task 2 (the kickoff model)
**Files:** `frontend/app/view/agents/workspaceinitiativetab.tsx`, `frontend/app/view/agents/workspacekickoff.tsx`, `frontend/app/view/agents/workspaceinitiativemodel.ts`, `frontend/app/view/agents/workspaceinitiativemodel.test.ts`, `frontend/app/view/agents/workspacepane.tsx`, `frontend/app/view/agents/workspacemodel.ts`, `frontend/app/view/agents/workspacemodel.test.ts`, `frontend/app/view/agents/cockpitzoommodel.test.ts`, `frontend/app/store/keybindings/bindings.ts`, `docs/keyboard-shortcuts.md`, `scripts/cdp/scenarios-kickoff-tab.mjs`, `scripts/cdp/scenarios.mjs`, `scripts/cdp/scenarios-workspace-initiative.mjs`
The boards R1 (right side), S1-S6 as drawn, using `@theme` tokens only. Answer buttons send the brainstorm answer through the pane's existing send path, "Or say it in your own words" sends a typed answer, Keep talking and Hand off use the existing sends (`handOffKickoff`), a refused Hand off shows its reason in the shared error line.
- `kickoff-tab` scenario (new, registered), each step a screenshot:
  - asking (R1): badge `kickoff`, "2 of 4 settled", Done when and Not doing settled with checks, Failed if's question, why, three numbered answers with "Conductor's pick" on the marked one, "Or say it in your own words", Lands on "Asked last", the chunk list, footer "Failed if and Lands on are still open" with Hand off disabled, the tab's amber dot.
  - answer: clicking an answer sends it (held RPC, payload read); pressing `2` picks the second answer.
  - writing (S1): the settled line washes, "The conductor is sizing the chunks" with elapsed and latest step, Lands on "Asked next", a chunk added mid-step reads "just added".
  - landing (S2): Lands on's options show detail and +/− reasons.
  - ready (S3): "All 4 settled", the hand-off note, "check-in at 10", footer `kickoffLine` with Keep talking and an enabled Hand off; a held, refused Hand off shows its reason.
  - handed off (S4): badge `autonomous`, the Held to fold with the done line opening to all four lines, kickoff.md opening a File tab, the chunk list with the running chunk's notes.
  - narrow (S5): at the 360px pane, labels over text, "Held to", the footer wraps, nothing clipped.
  - what's left (S6): "0 of 4 settled", "A kickoff for what is left: 2 of 4 chunks are already done.", "2 of 4 chunks done · the conductor takes the rest", the removed chunk reading "removed".
- `workspace-initiative` still passes unchanged for an initiative with no autonomy record.

### Task 4: The transcript's Kickoff card, rows and arrival
**Depends on:** Task 2 (the kickoff model)
**Files:** `frontend/app/view/agents/renderedkickoff.tsx`, `frontend/app/view/agents/renderedbrainstorm.tsx`, `frontend/app/view/agents/renderedbrainstormmodel.ts`, `frontend/app/view/agents/renderedbrainstormmodel.test.ts`, `frontend/app/view/agents/renderedbscheck.tsx`, `frontend/app/view/agents/autoopenmodel.ts`, `frontend/app/view/agents/autoopenmodel.test.ts`, `frontend/app/view/agents/autoopen.ts`, `frontend/app/view/agents/arcmessage.ts`, `frontend/app/view/agents/arcmessage.test.ts`, `frontend/app/view/agents/arcmessagerow.tsx`, `frontend/app/view/agents/transcriptcontext.ts`, `frontend/app/view/agents/transcriptcontext.test.ts`, `scripts/cdp/scenarios-auto-kickoff.mjs`
The boards R1 (transcript side), R1b and S7. A kickoff brainstorm draws the Kickoff card (flag icon, "Kickoff", initiative title, chip, `kickoffCardStatus`, "Open initiative ↗" opening the Initiative tab) in place of the brainstorm card; it folds to that row while the Initiative tab for its effort is the shown tab of an uncollapsed pane, and opens otherwise (R1b: settled lines, the asked question with why and answers that send, "Or answer in the message box below."; ready: the four lines, Keep talking, Hand off). The old Rendered KickoffCard and its test rows go.
- A kickoff brainstorm's arrival opens the Initiative tab, not the Brainstorm tab; closing that auto-opened tab keeps it closed for the session (unit-tested in `autoopenmodel.test.ts`).
- `brainstorm: approved` in a kickoff session reads as the "Kickoff handed off" row with `handedOffLine` and kickoff.md; the live card is gone once `autonomy.state` left `kickoff`.
- The conductor's first prompt reads as the "Arc · kickoff for <initiative>" pill. `TranscriptContext` gains `conductorOf?: { effortId: string; title: string }`, filled by `transcriptContextFor`/`useTranscriptContext` from `conductorsAtom` (keyed by the agent's tab); `arcMessageOf` classifies the first prompt as `{ kind: "conductor", effortId, title, text }` when it is set.
- `kickoff-card`, a second scenario in `AUTO_KICKOFF_SCENARIOS`, each step a screenshot: arrival opens the Initiative tab; row while that tab shows (R1: chip "Needs your input", "Failed if · 2 of 4 settled"); pane collapsed opens the card (R1b) and an answer click sends it (held); writing and ready rows (S7); the handed-off row at the approved line; the launch pill. The existing `auto-kickoff` steps still pass (in Terminal view if the Rendered arrival no longer shows the brainstorm pane).
