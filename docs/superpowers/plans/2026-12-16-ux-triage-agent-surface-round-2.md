# UX scan triage, batch W: round for hub-initiatives step 5

**Effort:** effort:1e342cdc-1aa2-4bf7-a6c7-58e05b4e82ac
**Spec:** `docs/superpowers/specs/2026-12-16-ux-triage-agent-surface-design.md` (decision 15, W3-32)

Rules as in the run's plan: steps wait on a condition with a deadline, never a fixed sleep. One app run at a time,
started only with 6 GB free. No test touches the user's installed Arc, its store, its processes or `~/.claude.json`.

### Task 1: hub-initiatives step 5 waits for the revealed row to be in view
**Depends on:** none
**Files:** `scripts/cdp/scenarios-hub-initiatives.mjs`

Step 5 ("a chunk landing on an initiative behind +N more or the folded projects ...") failed 1 run in 4 with
`folded.inView` false. Its `reveal` helper reads the cursor row's rect after a fixed `nap(SETTLE_MS)` (700ms), but
since Task 8 the app scrolls to the revealed row through `scrollToCursorOnceSettled` (`briefsurface.tsx`), which can
take up to its 2s cap under load. In `reveal`, replace that nap with a wait, with a deadline above the app's cap, on
the cursor row lying inside `[data-jarvis-brief-scroll]`, then read as before. Keep the step's assertions as they are;
no product code change.

**Acceptance:**
- `reveal` waits on the in-view condition with a deadline, not a fixed nap.
- `hub-initiatives` passes whole 3 runs in a row, step 5 included.
