# /judge fix round 1: the chord's judge predicate is watched

**Spec:** `docs/superpowers/specs/2026-12-02-mini-judge-design.md`
**Verify:** `node scripts/verify.mjs ./pkg/... ./cmd/...`
**Check:** `node --stack-size=4000 node_modules/typescript/lib/tsc.js --noEmit`
**Final:** `node scripts/cdp/final-verify.mjs judge-working judge-verdict judge-terminal judge-card`
**Prototype:** C:\Users\kael02\IdeaProjects\waveterm\.superpowers\design\mini-judge\project\Pane.dc.html

## Decisions beyond the spec

- **Watch the judge atoms per focused agent, not in `PREDICATE_ATOMS`.** Final's Verify failed on
  `frontend/app/store/keybindings/store.test.ts` "PREDICATE_ATOMS completeness": `agent:view-chord`'s `judged()`
  predicate (Task 5) reads `judgeRecordsAtom(focusId)`, which nothing watches, so the hints footer and the chord's
  enablement go stale when a judge lands. Both judge atoms are one-per-agent, like `brainstormAtom` and
  `workspaceAtom`, so they join `watchFocusedCanvas`'s per-focus list rather than the static list. `paneShown` also
  reads `judgeModeAtom(focusId)` once records exist (Terminal's Judge view on/off decides `shown()`), so it is
  watched too; the test sweep never reaches it because its stub agent has no records.

### Task 1: Watch the focused agent's judge atoms for key predicates
**Depends on:** none
**Files:** `frontend/app/store/keybindings/whenstate.ts`, `frontend/app/store/keybindings/store.test.ts`

**What to build:** `watchFocusedCanvas` in `whenstate.ts` also subscribes `judgeRecordsAtom(id)` and
`judgeModeAtom(id)` (from `@/app/view/agents/judgestore`) for the focused agent, beside `canvasStateAtom(id)` and the
rest, and its leading comment names them. In `store.test.ts`'s "PREDICATE_ATOMS completeness" test, the `registered`
set gains `judgeRecordsAtom("a1")` and `judgeModeAtom("a1")`, and the comment above it lists the judge atoms with the
others watched by `watchFocusedCanvas`. No binding, view or visual state changes, so no scenario step.

**Acceptance:**
- `npx vitest run frontend/app/store/keybindings/store.test.ts` passes, including "PREDICATE_ATOMS completeness".
- `PREDICATE_ATOMS` is unchanged (the judge atoms are per-agent).
- The Check command passes.
