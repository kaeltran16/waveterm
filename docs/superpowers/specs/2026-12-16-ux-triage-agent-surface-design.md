# UX scan triage, batch W: the Agent surface after keep-your-place (design)

Effort `effort:1e342cdc-1aa2-4bf7-a6c7-58e05b4e82ac`, chunk 37. Source: the "Fix, waiting on run 2d41b224" table of
`C:\Users\kael02\IdeaProjects\waveterm\.superpowers\ux-scan\fix\triage.md` (outside git), with the findings' steps in
`merged.md` and `w1..w4\report.md` beside it. Plus a break on main (a stopped quick run lost its card) and a timing
flake (`agent-tree-rail` 9c).

Kickoff bounds that decide calls here: no feature beyond what a finding needs; nothing for Pi, the desktop popup or the
phone page; a fix must not break what works or add a step to something done often; a finding counts as fixed only
when a test or a replayed scenario step covers it. Words are the app's own; no new design tokens; no shortcut hints
inside buttons.

## Rechecked on c3359d95c (main, with 2d41b224 landed)

Every row was read again on this base. All still reproduce except one:

- **W3-5 still reproduces.** 2d41b224's footer task kept both chips: `footer-visible.test.ts` pins "f full" and
  "F11 full" side by side at rest. Kept in the batch.
- **W3-14 is deferred.** Its precondition fails: a fresh Claude's `SessionStart` (source `startup`) emits no status.
  `planEmission` (`cmd/wsh/cmd/wshcmd-agenthook.go`) returns an empty emission for it and the hook skips the report,
  so nothing tells the cockpit the prompt is up. Making it report is a lifecycle change (`pkg/agentworker/lifecycle.go`
  and `orphan.go` read a SessionStart idle as "before the first turn"), beyond a triage fix. It goes to
  `docs/deferred.md`.
- W1-17's and W2-8's tile name half moved since the scan: the conductor's tile now reads the initiative's title
  (c2f4f36f6), but not as a conductor, and the tile's transcript still has no context. Both kept.

## Decisions

1. **W3-5, F11 beside f.** The F11 chip shows only where `f` does not fire (in the terminal, in a field). Done with the
   footer's own de-dupe: the F11 hint also names `agent:fullscreen`, so it is skipped once the `f` chip shows, as the
   "entries"/"move" pair already does. Why: one rule, no new mechanism.
2. **W3-56, Enter on the Mockups list.** Enter opens the selected mockup in the canvas window, as `m` does without
   marking. "Use this one" stays deferred (a feature). The footer gets the chip, the shortcuts doc a row.
3. **W1-39, rail at 1000x700.** The rail collapses by height as well as width: it collapses when the window is shorter
   than the labelled rail needs. The comparison is against the rail's measured available height (between the app bar
   and the hints footer), not the window's: the labelled items need about 680 px, which a 700 px window would pass.
   Why not scroll: a scrolled rail hides Settings below the fold; the collapsed rail already exists and fits.
4. **W1-4, option details.** Every place that draws a brainstorm option's `detail` keeps its line breaks
   (`whitespace-pre-wrap`): the pane, the Rendered question, the decided rows, the kickoff and the judge card. The
   Diff surface's range strip is not one: its `detail` is a commit sha. Why:
   the same field, so one rule everywhere rather than the two places the scan saw.
5. **W1-6.** "The next question comes after." shows only while a question is still to come: the brainstorm's
   `questionTrack` has a "now" or an "ahead" segment (a question open, or an open decision part). With neither the
   line is gone. `brainstorm-working` step 5 (no question, no open part) changes to expect no line.
6. **Arc's own messages (W1-65, W1-51, W3-13).** `arcMessageOf` learns three kinds, each drawn as a centred event,
   never a user bubble:
   - a quick run's brief: the first prompt of an agent whose run (`AgentVM.runId`) is mode `quick` reads as the brief
     card the lead's does ("Run brief from Arc"). The context carries it (`TranscriptContext`), read from
     `runAtom(agent.runId)` since the lineage records only runs that give a role; `RunRole` is not widened, since the
     tree's nesting reads it. Every quick run counts, mini judges and workflow scans included: Arc typed each of
     their first prompts, so "Run brief from Arc" is true for all of them.
   - Arc's `/compact`: a typed `/compact` is projected as a `command` entry, not a user one, so the layout's command
     case asks `arcMessageOf` too. It is Arc's when its args equal one of the instruction texts mirrored from the Go
     constants that type it (`orchestrate.HandoffCompact`, the conductor's `compactCommand`), with a comment naming
     them. A `/compact` the user typed stays theirs.
   - a job's end line: told by `pkg/jobs/run.go` `endLine`'s shape (`job <id>[ on <chunk>] exited N after …`, killed
     from its row, cut off by an Arc restart), drawn as plain text, not markdown.
   The phone page's bundle is regenerated (`task sync:remoteweb`) and committed with it. The phone's `arcLabel`
   (`chatmodel.js`, hand-written) gets a label for each new kind, since it would otherwise call them "Brainstorm":
   not phone work, just not breaking it.
7. **W1-17, W2-8, the Cockpit tile.** The tile's transcript gets the same `TranscriptContext` the Agent view builds
   (`useTranscriptContext`), so a brief and a kickoff fold there too. A conductor's tile names it as the tree does:
   "Conductor: <initiative>". `auto-tile`'s name check follows.
8. **W1-44.** A `dag submit` whose output says the submit was refused stays a failed step, even inside a chained
   command whose last part succeeded. The refusal is read from the text `wsh jarvis dag submit` prints on refusal,
   mirrored with a comment naming its source.
9. **W2-3, the chunk card.** An `effort advance` that only activated a chunk reads as that chunk becoming active (the
   row `chunk status` draws), not "Chunk done". `advance` logs no effort event for an activation, so it is told by the
   chunk's "activated" note nearest the call's time; a chunk-done event as near wins. The card's count is the
   record's as of the call: today's done and total less the chunk-done and chunk-added events after the call's own
   event, so a card drawn again after later advances keeps its count; a cached record older than the call is
   fetched again.
10. **W3-4, a draft's border.** A box holding a draft without focus draws a quieter accent border than focus
    (an opacity step of the existing accent token, no new token).
11. **W3-26, long names in the placeholder.** The name in "Reply to <name>, …" is cut to a fixed length with "…", the
    length a named constant.
12. **W3-58, Keep mine and save.** The stale bar offers "Keep mine and save" beside Discard and Compare when the open
    file has a draft: it writes the draft over the disk copy, as a note's second Ctrl+Enter does. Per-change take/keep
    stays deferred.
13. **W3-60.** After Code sends comments it says "Sent N comments to <agent>", the line and component Diff uses. The note
    is kept per project path and cleared by the next comment there; the review bar draws it though it has no comments
    left. The two comment flows stay two (deferred).
14. **W3-62, an ended job's row and peek.** An unread end line of a job that exited (end `exited`) with code 0 reads in
    the success tone, not warning; a non-zero exit, a kill and an Arc-restart cutoff (which leaves the code at 0) stay
    warning. The peek of an ended job no longer says "live".
15. **W3-32, Hub.** "1 chunk" in the create toast; "⇧N" leaves the New initiative button for its title; the selected
    row's empty progress track stays visible on the selected fill.
16. **W3-53.** The ask box's "Selected …" follows the canvas's own selection: when the canvas shows nothing selected
    (after Esc from Ask something new), the label is gone and the next question goes out about no shape.
17. **W2-47, Open agent on an ended worker.** When the worker's tab is gone, Open agent opens its transcript in
    Sessions. The link is found through the initiative's `worker-started` event, which records the tab and its
    Claude session; both callers know the initiative (Hub's timeline, and the conductor's "Worker finished" card
    through `ctx.conductorOf?.effortId`, falling back to `ctx.effortId`), so the agent target carries an optional
    `effortId` and openref does the fallback once. The archive is loaded first if it is not, and the session selected
    through `sessionSelection` (which puts a run member in view too). A `worker-started` event with an empty session,
    or a session not in the archive (its 30-day window), keeps the toast as it is.
18. **A stopped quick run's card.** The stopped card ("Worker exited", Resume, Cancel run) is one component used in two
    places: the Tasks view, as now, and the run tab's shell for a run whose views have no Tasks (a quick run), above
    whichever view shows. 7fbda327's call stands: a quick run has no Tasks or Graph view. Proof: `workspace-run`'s
    "worker stopped" step, which fails on main.
19. **`agent-tree-rail` 9c.** The step waits for its settled condition with a deadline before reading overlaps:
    the tree's rows unchanged across consecutive animation frames (not two wall-clock samples, which a loaded page can
    take with no frame painted between them) and no running animation inside the tree.

## Left out, with reasons

- W3-14 (above): deferred to `docs/deferred.md`.
- The "missing `--model`", "Use this one", per-change take/keep and one comment flow halves stay deferred, as the
  triage said.
