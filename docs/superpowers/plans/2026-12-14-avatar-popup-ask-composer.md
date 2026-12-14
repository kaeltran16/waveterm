# Avatar popup: Ask composer line

**Verify:** `node scripts/verify.mjs ./cmd/... ./pkg/...`
**Check:** `task check:ts`
**Final:** `node scripts/cdp/final-verify.mjs jarvis-peek`
**Prototype:** C:\Users\kael02\IdeaProjects\waveterm\.superpowers\design\avatar-popup-redesign\project\Main.dc.html

The avatar popup's composer (`frontend/app/view/jarvis/peterrand.tsx`) trades its bottom row of a bordered
harness chip and a native `<select>` for one sentence above the field: "Answered by [harness ▾] · reply lands
in [project ▾]", per boards ComposerC and ComposerC-Edges. Board Main draws today's popup (quiet and busy),
including the old two-row composer with the native select: it is the reference for the rest of the popup only,
and its composer is superseded by ComposerC. Decisions beyond the design:

- **One menu mechanism, two menus.** The harness menu and the new destination menu share one anchored-menu
  hook in `frontend/app/element/anchoredmenu.tsx`, lifted out of `HarnessPicker`: portaled floating-ui at
  `z-[80]` with `flip`/`shift` (the popup's panel clips at 440x420), `PopoverReveal`, `role="menu"` with
  `menuitemradio` rows carrying `aria-checked` (the design's semantics; `aria-pressed` goes), click/Escape/
  outside dismiss, arrow-key movement between enabled rows with focus on the checked row when opened from the
  keyboard (the native select had arrow keys; the replacement must not lose them), and a pick that closes the
  menu and returns focus to its trigger so the popup still owns Escape. Two hosts justify the shared piece.
- **Escape with a menu open closes only the menu.** `petpeek.tsx`'s `onPanelKeyDown` closes the popup on
  Escape from any target, and React bubbles keydown out of the portaled menu and from the trigger (which keeps
  focus while open), so the hook stops propagation of Escape from both trigger and panel while open.
- **The scenario arranges two projects with long names**, because Final's throwaway store otherwise has one
  short-named destination: no second row to move to and no name long enough to reach the 150px cut.
- **`HarnessPicker` is restyled in place, not wrapped.** Its only host is this composer, so its trigger becomes
  the inline 20px borderless name of the design; no variant prop.
- **The amber state follows `harnessPickerFace(...).valid`**, not only the empty preference: "Choose harness"
  (none saved), "Unknown: x" and an uninstalled or non-consult harness all read amber with the warning dot,
  since each blocks Ask the same way. That carries `petErrandState`'s only surfaced blocker ("Choose a
  harness"), so the composer's separate blocker line is deleted.
- **Destination menu lists `channels` labelled by `channelProjectLabel`**, as the select did; the line's
  destination half renders only when there is at least one channel (the design's "no project" frame), and
  keeps `data-pet-errand-dest` on its trigger.
- **Colors map to existing tokens** (`bg-surface` menu, `bg-surface-raised` checked row, `bg-surface-hover`
  open/hover trigger, `text-warning-soft` + `bg-warning` amber, `text-accent` checked); no new tokens.
- **A DEV-only `setHarnessPreference` on `__wavePetStore`** (petstore.ts) lets the scenario show "no harness"
  and "saving" deterministically, the same trade `setErrand` and `setAttention` already make; the scenario's
  teardown restores by reload.

### Task 1: Shared anchored menu and the inline harness name
**Depends on:** none
**Files:** `frontend/app/element/anchoredmenu.tsx`, `frontend/app/view/agents/harnesspicker.tsx`, `frontend/app/view/agents/harnesspicker.test.ts`

Lift the menu mechanics out of `HarnessPicker` into `useAnchoredMenu` (plus whatever small render pieces both
menus repeat: the uppercase header and the `menuitemradio` row shell), and restyle `HarnessPicker`'s trigger as
the ComposerC line's inline name.

**Interfaces:** `frontend/app/element/anchoredmenu.tsx` exports the hook/components Task 2's destination menu
uses; it takes a floating-ui `Placement` (harness `top-start`, destination `top-end`) and gives the trigger's
ref/props, the floating panel's ref/props/styles, `open`, and a `pick` close-and-refocus helper. `HarnessPicker`
keeps its props, `data-testid="harness-picker"`, `data-harness-runtime` and `harness-option-<runtime>` test ids.

**Acceptance:**
- The trigger is a 20px-high borderless text button, 11px semibold, with a 10px chevron that turns up while
  open; hover and open give it the `surface-hover` fill and primary text; "saving" replaces the chevron.
- An invalid face (empty, unknown, uninstalled or non-consult runtime) renders the label in `text-warning-soft`
  with a 5px `bg-warning` dot before it.
- The menu has `role="menu"` labelled "Harness"; rows are `menuitemradio` with `aria-checked`, unavailable rows
  disabled with their note; ArrowDown/ArrowUp move between enabled rows; a pick closes the menu and focuses the
  trigger; Escape with the menu open, from the trigger or a row, closes only the menu and its keydown does not
  propagate to the host (a second Escape then reaches the host).
- `harnessPickerFace` / `harnessPickerItems` behaviour is unchanged (existing tests stay green).
- Scenario step: shown by Task 2's jarvis-peek steps 4-5 and the ComposerC-Edges step.

### Task 2: Composer line, destination menu and scenario
**Depends on:** Task 1 (uses the anchored menu and the restyled `HarnessPicker`)
**Files:** `frontend/app/view/jarvis/peterrand.tsx`, `frontend/app/view/jarvis/petstore.ts`, `scripts/cdp/scenarios-jarvis.mjs`

Rebuild `PetErrand`'s layout as ComposerC draws it: reply box (unchanged component), then the "Answered by"
line, then the field and Ask. Add the destination menu (in `peterrand.tsx`, on Task 1's hook) replacing the
native select; delete the blocker line. Add the DEV seam `setHarnessPreference(state: HarnessPreferenceState)`
to `__wavePetStore`. Update `jarvis-peek` for the new DOM and add steps for each board.

**Acceptance:**
- Line text reads "Answered by <harness> · reply lands in <project>", 11px muted, its text left-aligned with
  the field's text; it wraps with "· reply lands in <project>" as one unbreakable piece (at a 320px popup the
  destination drops to its own line; at 420px with the longest name it stays one line).
- Destination trigger: mono 10.5px semibold, `max-w-[150px]` with ellipsis, `title="Reply lands in <name>"`,
  `aria-label="Where the reply lands: <name>"`, `aria-haspopup="menu"`, `data-pet-errand-dest`.
- Destination menu: anchored top-end, 240px wide, header "Reply lands in", list scrolls past 168px, rows are
  mono `menuitemradio` with `title=<name>`, the checked one in accent with a check; a pick calls `onPick(oid)`.
- No channels: the line shows only "Answered by <harness>"; the field is disabled with "No project to send to
  yet". Streaming: field disabled, placeholder "Jarvis is thinking", line still shown.
- Scenario `jarvis-peek` (board Main): steps 1-3 and 6 keep showing the quiet and busy popup; every
  `selectedOptions` read of `[data-pet-errand-dest]` becomes the trigger's text, and step 5 reads `aria-checked`
  (not only the `options[0]` fallback).
- Step 3 (the no-project frame of board ComposerC, which Final's fresh store gives) also asserts the line's text
  is exactly "Answered by <harness face label>" and the placeholder is "No project to send to yet".
- `arrangeJarvisPeekDest` registers two projects, one with a name long enough to pass 150px in mono 10.5px
  (e.g. `verify-jarvis-peek-git-compare-parity-81920`) and one short (`verify-jarvis-peek-b`);
  `teardownJarvisPeekDest` deletes both projects and their channels.
- New steps run after steps 5 and 6, so step 5's pick has set a valid harness preference and step 6 has
  arranged the destinations; each first records the face as valid (not "Choose harness") as its precondition.
  Each takes a screenshot under `cdp-shots/`:
  - board ComposerC: the line's text matches the harness and project names and sits above the input; a typed
    draft enables Ask; `setErrand` streaming / done / error each render the reply above the line with
    "thinking" (field disabled) / "replied" / "failed" and a dismiss button only when not streaming;
    `setHarnessPreference` with `saving: true` shows "saving" in place of the chevron.
  - board ComposerC-Edges: the destination menu opens unclipped at 440x420 with `menuitemradio` rows and the
    current project checked; Escape with it open closes the menu and leaves the popup open; reopened,
    ArrowDown moves focus to the next row and Enter picks it, closing the menu with focus on the trigger and
    the trigger text updated; with the long-named project selected at 420px, the trigger is at most 150px,
    its name span ellipsizes (scrollWidth > clientWidth) and the line is one row; at a 336px-wide viewport the
    popup is at most 320px with no horizontal overflow and the "· reply lands in" piece is a single client rect
    on a row below "Answered by"; a route-less `setHarnessPreference` shows "Choose harness" with the amber
    dot and Ask disabled with a draft typed.
- Teardown restores the harness preference and destination it changed (reload for the seam).
