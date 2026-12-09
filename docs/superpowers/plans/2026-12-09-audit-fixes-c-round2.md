# Audit fixes C, round 2: brainstorm history claims need the whole transcript

**Effort:** effort:0b44392b-967f-497e-8ec1-5111536fba84
**Verify:** `node scripts/verify.mjs ./pkg/remotemode ./pkg/wshrpc/... ./pkg/agentask`

Round 1's b1b-R2 fix (`historyClaims` in `renderedbsrowsmodel.ts`) lets each answered question claim the first
prompt with its answer after the previous question's claim, starting from the first prompt it is given. RenderedView
passes the live entries (`entriesAtomFor`), which for a non-pi agent are only the streamed tail until Show earlier
reads the file (`earlierAtomFor(id)` is `"hidden"` or `"loading"` then; see `transcriptContextFor`'s `startMissing`).
In a long session the real answer prompts sit before the tail, so the first later "yes" or "main" in the tail is
claimed and drawn as "Answered question N": the reported bug, capped at one prompt per question.

### Task 1: claim history answers only from a transcript that reaches the brainstorm's start
**Files:** `frontend/app/view/agents/renderedbsrowsmodel.ts`, `frontend/app/view/agents/renderedbsrowsmodel.test.ts`, `frontend/app/view/agents/renderedbsrows.tsx`

Read the kickoff file first and weigh every call against it: `C:\Users\kael02\IdeaProjects\obsidian_vault\efforts\0b44392b-967f-497e-8ec1-5111536fba84-kickoff.md` (done line, non-goals, failure criteria).

**What to build:** `entryRowViews` takes whether its entries hold the whole file, and `historyClaims` runs only
when they do. `useEntryRowView` derives it from `earlierAtomFor(agent.id)`: whole when the value is `"shown"` or
absent (a pi stream, or a tail that came back short), not whole when `"hidden"` or `"loading"`. With a partial
transcript no prompt is claimed from the history; answer records (`recordFor`) and mark lines are unaffected, so
answers Arc sent still fold to their question. Once Show earlier reads the file, the claims come back on the next
render. No new state: the earlier atom already carries this.

Also bound the first claim at the start of the brainstorm when the transcript shows it: if the entries hold an
`action` entry that writes the brainstorm file (match its target against the file's path from `brainstormAtom`;
read how the Claude and pi projectors fill `target` for Write/Edit first), the first question's claim starts after
that entry, so a same-text prompt typed before the brainstorm began stays the person's own. With no such entry
(a file written in an earlier session, or a projector that names no path) the claims start at the first prompt, as
now. If the projectors give no usable path, skip this half and say so in the report.

**Acceptance:**
- the existing `entryRowView` table in `renderedbsrowsmodel.test.ts` gains a case with a partial transcript: a
  recordless "One Final at a time" (Q3's answer) in an earlier-hidden tail reads as no row, while the same entries
  marked whole still claim it; an entry with an answer record in the partial tail still folds to its question
- a case where a same-text prompt sits before the brainstorm file's first write and the real answer after it: only
  the later one is claimed (only if the anchor half was built)
- existing claim tests keep passing with the whole flag set; update their calls, do not loosen their assertions
