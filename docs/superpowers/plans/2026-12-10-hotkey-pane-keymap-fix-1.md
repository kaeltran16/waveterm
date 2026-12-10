# Hotkey pane keymap, fix round 1: release the keyboard when its pane empties; two load-sensitive checks

**Spec:** `docs/superpowers/specs/2026-12-10-hotkey-rethink-design.md`
**Verify:** `node scripts/verify.mjs ./pkg/wshrpc`
**Final:** `node scripts/cdp/final-verify.mjs pane-side agent-keys hub-pane cockpit-thumbs workspace-pane workspace-auto-open workspace-brainstorm-canvas workspace-brainstorm-check workspace-brainstorm-history workspace-changes workspace-run-graph kickoff-tab`

Why: the final stage on the merged result (8bed56e) failed on two counts.
- The end review found a real bug. `keyboardSideAtom` keeps a pane's key after that pane's last tab closes (`x`, or
  the tab's close button) or after a mouse collapse, because only `togglePaneCollapsed` (the `d` path) clears it.
  The next push or turn-end arrival reopens the pane, and `sideOf` then derives "pane" with no user action. So the
  docked permission prompt stops answering digits/Enter, and j/k go to the pane. That breaks the spec ("closing the
  last tab or collapsing returns it") and plan decision 3 (arrivals and pushes leave the side).
- Verify failed one test this run did not touch: `final-verify.test.mjs` "runs two final stages one after the other
  when one slot is free" got `code: null`, i.e. execFile's 30 s kill. In that test the second stage waits out the
  whole first stage, so it needs about two stages' time. Alone on this machine, the six build-slot tests take 6.6 s
  in total. The 30 s ran out under a full vitest run on a loaded machine, the same failure class a05b0d30a fixed for
  the no-ARC_FINAL_OUT test.

Also fixed, because it is in this run's Final list and would hold the land: `workspace-auto-open` "showing the marked
tab clears its dot". It fails on the base too (t-2 reproduced it at HEAD~1; t-4 saw it fail 1 of 2 runs). The step
waits for the store's `unseen` to empty, then reads the DOM once, before React has dropped the dot.

The three tasks share no file and run at once.

### Task 1: The keyboard side lets go when its pane empties or collapses
**Depends on:** none
**Files:** `frontend/app/view/agents/workspacestore.ts`, `frontend/app/view/agents/workspacestore.test.ts`

**What to build:** every write to a pane's state goes through `apply` in `workspacestore.ts`. After the step, if
`keyboardSideAtom` holds that pane's key and the new state has no tabs or is collapsed, the atom is cleared to
null. That one place covers the `x` key, the tab's close button, a mouse collapse, `setWorkspaceCollapsed`, a board
join that empties another pane's last Board tab, and Hub's pane (HUB_PANE goes through `stepWorkspace` → `apply`).
`openWorkspaceTab` still sets the side after its step, so an open into a collapsed pane still moves the keyboard
there. The comment on `keyboardSideAtom`, which says a collapse or last close needs no write, is corrected.
`panehost.ts` is unchanged: `togglePaneCollapsed`'s own clear stays for Hub's narrow pane, whose collapse is an
un-expand, not `collapsed`.

**Acceptance:**
- In `workspacestore.test.ts`'s "the keyboard side" table, a pane holding the side then losing its only tab via
  `closeWorkspaceTab` and then getting `pushWorkspaceTab(a, RUN)` leaves `keyboardSideAtom` null. The same holds
  for `addArrivals(a, …)` after the close, and for `setWorkspaceCollapsed(a, true)` followed by
  `setWorkspaceCollapsed(a, false)`.
- A close that leaves tabs behind, and any write to a different pane, leave the held side as it was.
- The existing keyboard-side, panehost and equivalence tests pass unchanged.

### Task 2: The two-stage build-slot tests get a load-tolerant kill budget
**Depends on:** none
**Files:** `scripts/cdp/final-verify.test.mjs`

**What to build:** test code only. `runTwo` passes `run` a kill budget sized for two stages run back to back on a
loaded machine. Use one named constant beside `NO_OUT_CHILD_MS` with a "why" comment; 60 s each is enough, since a
passing child exits as soon as its stage ends. `runTwo` asserts each result was not killed, with a message naming
the stall, before it checks the exit code, the way the no-ARC_FINAL_OUT test does. The two tests that call `runTwo`
raise their own vitest timeout above that budget, so a stall fails as a readable kill and not as a bare vitest
timeout. `final-verify.mjs` is unchanged.

**Acceptance:**
- `npx vitest run scripts/cdp/final-verify.test.mjs` passes.
- A `runTwo` child killed by its budget fails with the not-killed message, not with `expected null to be 3`.

### Task 3: workspace-auto-open waits for the cleared dot in the DOM
**Depends on:** none
**Files:** `scripts/cdp/scenarios-workspace-auto-open.mjs`

**What to build:** in the step "showing the marked tab clears its dot", the wait covers the DOM as well as the
store: it resolves once `s.active` is the clicked run, `s.unseen` is empty and no `[data-workspace-tab-unseen]`
remains under that tab. The step's pass condition is unchanged. Other steps that read dots right after a store wait
get the same treatment only if they read a dot leaving; steps that wait for a dot to appear already pass via
`polishNap`.

**Acceptance:**
- `ARC_FINAL_OUT=<tmp dir> node scripts/cdp/final-verify.mjs workspace-auto-open` passes its 9 steps, with the step
  "showing the marked tab clears its dot" passing.
