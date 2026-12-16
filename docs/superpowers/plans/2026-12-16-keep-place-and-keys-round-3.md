# Keep the user's place, and the keys: fix round 3

**Effort:** effort:1e342cdc-1aa2-4bf7-a6c7-58e05b4e82ac
**Spec:** `docs/superpowers/specs/2026-12-15-conductor-close-stop-and-keys-design.md` (build its section "Keys" only; the rest is on main)
**Verify:** `node scripts/verify.mjs ./pkg/remotemode`
**Check:** `task check:ts`
**Final:** `node scripts/cdp/final-verify.mjs transcript-cursor pane-side agent-rendered note-tab workspace-file code-peek jobs search-fields agent-keys cockpit-keys-on-arrival agent-tree agent-queued transcript-live code-handoff code-jumps boards-workspace rendered-bs-question auto-new footer-keys`

Final on 54733eb failed two steps, both in `cockpit-keys-on-arrival`: "Agent -> Ctrl+P 'cockpit' -> Enter: the Cockpit
takes ArrowDown" and "Agent -> nav click Cockpit: the Cockpit takes ArrowDown" (`taken` false, focus on the Cockpit
container). Every other step passed.

## Lead's decision

The app is right and the steps are stale. Round 2's Task 3 (t-16) made the board's arrows, Space and Enter stand down
on a board with no tiles or Idle names (`hasStops()`), so their footer chips are not dead keys. Final starts on an
empty store, so steps 1 and 2 press ArrowDown on an empty Cockpit, where the key now passes on. What those steps
guard (W3-3/W3-33: a Cockpit key works on arrival with no click) needs a board with something on it. The steps
change; the binding does not.

### Task 1: The arrival steps press on a board that has a tile
**Depends on:** none
**Model:** claude-sonnet-5-5
**Chunk:** Stop losing the user's place
**Files:** `scripts/cdp/scenarios-cockpit.mjs`

In `cockpitKeysOnArrival`, give the board a session before steps 1 and 2. Reuse the fixture path step 3 already
uses to add `ARRIVAL_TILE`, or the package's existing roster fixture helper, and remove it in the same scenario so
step 3 still starts on an empty Cockpit, as its title says. Steps 1 and 2 keep their arrival paths (palette, nav
click) and their `taken` check, and add that the board's cursor is on that session after the press (read `cursorIdAtom` as
`waitCockpit` does). Update the comment above `COCKPIT_SURFACE` to say why the board needs a tile.

**Acceptance:**
- `cockpit-keys-on-arrival` passes in full, steps 1 and 2 on a board with one session and step 3 on an empty one.
- With the board's arrows forced to stand down (for example `hasStops()` returning false, a local check not
  committed), steps 1 and 2 fail.
