# UX scan triage, batch W: round for the Hub's leftovers

**Effort:** effort:1e342cdc-1aa2-4bf7-a6c7-58e05b4e82ac
**Spec:** `docs/superpowers/specs/2026-12-16-ux-triage-agent-surface-design.md` (decision 15, W3-32)

Rules as in the run's plan: each new scenario step must fail on the base and pass after (say in the report if it was
not watched failing, and why). Steps wait on a condition with a deadline, never a fixed sleep. One app run at a time,
started only with 6 GB free. No test touches the user's installed Arc, its store, its processes or `~/.claude.json`.
Words are the app's own; no new design tokens.

### Task 1: The New initiative preview's chunk count, and hub-initiatives waits for its rows
**Depends on:** none
**Files:** `frontend/app/view/jarvis/effortcreateform.tsx`, `scripts/cdp/scenarios-hub-initiatives.mjs`

W3-32 asked for the plural on "1 chunks". Task 8 fixed the create toast, but the New initiative window's chunk
preview (`ChunkList`, the line `${lines.length} chunks · ${stages} stage…`) still reads "1 chunks · 1 stage · 0 done"
for one line. Use the `plural` helper the toast already imports from `cockpitsurfacemodel` for both the chunk and the
stage count.

Task 8 also found `hub-initiatives` step `InitiativesB1MoreOpen` failing 1 run in 6: `toggleMore` waits a fixed
`SETTLE_MS` (700ms) nap, so `before` can be read while the previous step's archived and extra rows are still
animating out (14 rows instead of 4). Replace the nap with a wait on the settled condition with a deadline: the
project's group shows the row count its control implies and the rows' rects hold still across consecutive animation
frames. Keep the step's assertions as they are.

**Acceptance:**
- The New initiative window with one chunk line reads "1 chunk · 1 stage · 0 done"; with two lines on two stages
  "2 chunks · 2 stages · 0 done". A new `hub-initiatives` step types one line into the form and reads the preview
  line, failing on the base.
- `toggleMore` waits on a condition with a deadline, not a fixed nap, and returns once settled.
- `hub-initiatives` passes whole 3 runs in a row, `InitiativesB1MoreOpen` included.
