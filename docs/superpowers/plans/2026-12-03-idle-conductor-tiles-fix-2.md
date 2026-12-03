# Idle conductors and leads on the Cockpit: round 2, a settled header count

**Spec:** `docs/superpowers/specs/2026-12-03-idle-conductor-tiles-design.md`
**Verify:** `node scripts/verify.mjs ./pkg/conductor ./pkg/agentworker ./pkg/wshrpc/wshserver`
**Check:** `node --stack-size=4000 node_modules/typescript/lib/tsc.js --noEmit && go vet ./pkg/conductor ./pkg/agentworker ./pkg/wshrpc/wshserver ./cmd/server`
**Final:** `node scripts/cdp/final-verify.mjs agent-streams auto-tile lead-tile cockpit-thumbs cockpit-polish`

The Cockpit header's "N on your turn" is a `TickNumber` (`frontend/app/element/ticknumber.tsx`). While it rolls, both values are in the DOM, so its text reads as both numbers run together ("12 on your turn" for 1 → 2). Two of the run's scenarios read it right after a change:
- `auto-tile` `words` naps a fixed `COUNT_ROLL_MS` (500) first, about the roll's own length, so under load it can still read mid-roll.
- `lead-tile` `your-turn` reads `turnAfter` with `READ_TURN` and no wait at all.

t-3 saw `words` fail on this in 2 of 3 runs before the nap was added.

### Task 1: The scenarios read the header's turn count only once its roll has settled
**Depends on:** none
**Files:** `scripts/cdp/scenarios-auto-tile.mjs`, `scripts/cdp/scenarios-lead-tile.mjs`

**What to build:** each read of the header's turn count that follows a change waits, up to the scenario's existing wait bound, until the count has settled, then reads it. Settled means the `TickNumber` holds one value (its exiting element is gone) and the text is the same over two frames. This replaces `words`' fixed `COUNT_ROLL_MS` nap and covers `your-turn`'s `turnAfter`, plus any other such read in these two files. Put the wait where both scenarios can use it without duplicating it: one helper in the file both import, if there is one, else beside each read. A count that never settles still fails the step, with the text it last read in the detail. No assertion changes its expected value.

**Acceptance:**
- `auto-tile` `words` and `lead-tile` `your-turn` pass with `ARC_FINAL_OUT=<tmp dir> node scripts/cdp/final-verify.mjs auto-tile lead-tile`, with every other step in those scenarios still passing.
- The wait cannot pass on a mid-roll read. Check this once by reading the count without the wait right after the change, confirming the concatenated value is seen, then revert that probe.
