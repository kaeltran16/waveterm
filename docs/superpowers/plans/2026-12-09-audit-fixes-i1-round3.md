# Audit fixes I1, round 3

One defect the round 2 review found in code this run changed. Unit tests only, as in rounds 1 and 2.

### Task 1: A wait that fails after the user moved on stays silent
**Depends on:** none
**Files:** `frontend/app/view/jarvis/openref.ts`, `frontend/app/view/jarvis/openref.test.ts`

`openAfter` (openref.ts) awaits `ready()` and only then checks whether a later open or a surface switch superseded
it. When `ready()` throws (Go to it's `whenListed` now rejects after 15 s), the throw escapes before that check,
so the band's `send` shows a "Reopen the conductor" error toast even when the user has already opened something
else or left the surface.

- When `ready()` throws and the open is superseded (`!current()` or the surface changed), `openAfter` returns
  `SUPERSEDED` instead of throwing. An unsuperseded failure still throws on, unchanged.
- Update the comment above `openAfter` to match.

Acceptance: the existing `openAfter` supersede `it.each` table in openref.test.ts gets a rejecting-wait variant
(a later open, and a surface switch, during a wait that rejects: resolves `SUPERSEDED`), and an unsuperseded
rejection still rejects. `npx vitest run frontend/app/view/jarvis/openref.test.ts` passes, and the Check passes.
