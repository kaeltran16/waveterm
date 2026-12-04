# A conductor's own workspace pane: paused card leads

**Spec:** `docs/superpowers/specs/2026-12-04-conductor-pane-design.md`

Decision, with why: the spec's States line says "the paused card leads"; the shipped model puts a run's ask card
before it. The paused card moves to the head of the cards; the rest keep their order.

### Task 1: The paused card leads the wait cards
**Depends on:** none
**Files:** `frontend/app/view/agents/initiativeoverviewmodel.ts`, `frontend/app/view/agents/initiativeoverviewmodel.test.ts`

**What to build:** in `cardsOf` (initiativeoverviewmodel.ts), push the paused card before the run ask cards, so a
paused initiative's overview opens on the paused card even when a run waits on the user. Every other card keeps its
order: run asks, parked chunks, the conductor's asking agents, check-in, review.

**Acceptance:**
- The existing order test ("orders what waits on you: run asks, paused, parked chunks, the conductor's asking
  agents") expects paused first, then run asks, parked chunks, asking agents; its title says so.
- The `conductor-pane` scenario's `paused` step still passes (paused card present, run lines kept).
