# UX scan triage, batches C, G and H: decisions

Builds the rows of batches C (initiative and conductor words), G (transcript and small rows) and H (scenario timing) of
the triage at `C:\Users\kael02\IdeaProjects\waveterm\.superpowers\ux-scan\fix\triage.md` (outside git), for
`effort:1e342cdc-1aa2-4bf7-a6c7-58e05b4e82ac` chunks 38, 45 and 59. Findings' steps and shots: `merged.md` and
`w1..w4/report.md` beside it.

## Recheck on the base (5be98312d)

Every row's cause was read again on 5be98312d (5c1aafb39 plus a docs commit). All reproduce in code; none is dropped.
The two rows the goal asks to check first (W2-23, W1-12) are in batches F and A, not here.

## Decisions

1. **"Done line moved" goes.** Hub's `done-line` entries come only from `chunk-done` events (`hubtimelinemodel.ts`
   `planEntries`), so every use means a chunk was ticked; a scope change already reads "Added N chunks". Hub's line
   reads `N of M chunks done`; the Conductor tab's stale note says `a chunk done` / `N chunks done`, the noun-phrase
   form its other parts use ("2 chunks added"). Why: "done line" is the kickoff's word for the goal.
2. **A chunk number is named as a chunk:** `chunk 5 held`, `chunk 50 started` (`byChunk`).
3. **Footer with every chunk done or skipped** reads `all chunks done`, not "nothing working yet"; with no chunks or
   any open chunk it is unchanged.
4. **Who wrote the last note (W2-6):** the line names another writer only when the note says who it was: `you` when
   its author is you, `agent` when an agent whose session is not the live conductor's tab wrote it (`autonomy.conductor`
   `tab:<id>` against the note's `agent:<id>`). Every other case reads `conductor` as today: no last note, a note with
   no author, and the done state, whose text is the conductor's summary, not the note. Why: the bug is crediting a
   known other writer; notes Arc writes without an author during a conductor's work are about its runs. A closed
   conductor's own note reads "agent", which is true; a time rule would credit workers' notes to the conductor.
5. **Arc's "effort created" note is not a note to pick up from (W2-4).** `lastNoteOf` skips it, identified by one
   constant for its text that `wshserver_effort.go` writes and `jarvisstate` reads, with no author. Work on then
   sends no "pick up from the newest note" line for a new initiative (`workOnPrompt` already omits it without one).
6. **One no-project text (W2-2):** Run autonomously (the server's `loadForStart` error) and Work on (the toast in
   `initiativeworkaction.ts`) both say the initiative's title has no project and to pick one with
   `... > Move to project`. The Go text and the TS text are two strings in two languages; each gets a test on the title
   it inserts. Text only, so no scenario step.
7. **`effort advance` picks the next chunk by one rule (the advance row):** active, then any open chunk not deferred,
   then a deferred one. The rule moves into `pkg/jarvis` (which `jarvisstate` already imports) and both `advance` and
   `nextChunkLabel` call it. When a chunk is still active after advance marks one done, advance activates nothing
   (one active at a time, the run-card contract).
8. **A conductor's session title (W2-55)** is `Conductor: <initiative title>`, read from its opening line with the
   existing `ConductorOpening` shape.
9. **Avatar popup names the agent (W2-27):** `queueRows` titles a row with the roster agent's name it already finds
   for Answer; `source` stays when the roster has no match. The desktop popup is out of scope.
10. **Tree line while a brainstorm asks (W1-7)** reads `question N` beside the "asking" pill.
11. **Tile ask with several questions (W2-29 count)** reads `N questions · Space to answer`; one question keeps its
    options count. The click half stays deferred (`docs/deferred.md`).
12. **Settings success swatch (W1-5 label):** `Done / accept`, desc `Finished work, accepted diffs.` (the swatch is
    the done colour since the status words were unified).
13. **Step keys past the trim (W3-34)** are `base + index`, as the timeline's folds and rows are; proven by a
    `transcript-base` step that streams a synthetic transcript past 4000 records with a step open.
14. **Answered-question card (W3-43):** the origin note may shrink and truncate first; the question keeps its width.
15. **Empty message box height (W3-30):** the composer re-measures when the textarea's width changes
    (ResizeObserver), not only on text change.
16. **Scenario timing (H):** frame samples run slowed through one shared helper that slows both the browser's
    animations (CDP `Animation.setPlaybackRate`) and the page clock motion's JS frames read (`performance.now` and
    `requestAnimationFrame` timestamps, as auto-tile's `landChunk` already overrides `performance.now`), and restores
    both in a `finally`. `reloadApp` (`scenarios-shared.mjs`) waits up to a named 120 s deadline and throws with a
    message past it, instead of giving up silently at 30 s: every caller gets the fix, diff-comments' start included.
    hub-waiting's tray waits on its condition with a 15 s deadline. hub-layout's expected today/earlier counts derive
    from the fixture rows' own dates. plan-review-light gets its own fixture plan with Files lines, so
    `models-plan.md`'s other users keep theirs.
17. **Proof for H is 3 passes, not 10:** each changed scenario passes 3 times back to back in one isolated app, one of
    them with `task check:ts` running beside it. No CPU stress loop: one froze the owner's machine before, and this
    machine runs short of memory. Recorded as a narrowing of the triage's "10 of 10".
18. **Every changed text gets a scenario step that reads it** (plan review, round 1): Hub's chunk-done line
    (`hub-timeline`), the Conductor tab's stale note and footer (`conductor-tab`), the who word (`auto-hub`), the
    popup's agent name (`needs-you`), the tile's question count (`cockpit-thumbs`) and the Settings swatch label
    (`settings-headless`). `auto-plan`'s "Done line moved" check reads a fixture summary, not Hub's line, and stays.
