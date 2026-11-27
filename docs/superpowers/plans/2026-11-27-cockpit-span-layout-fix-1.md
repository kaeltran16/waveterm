# Cockpit Span layout: final-stage fix, round 1

**Verify:** `node scripts/verify.mjs ./pkg/jarvis`
**Check:** `node --stack-size=4000 node_modules/typescript/lib/tsc.js --noEmit`
**Final:** `node scripts/cdp/final-verify.mjs cockpit-thumbs cockpit-layout cockpit-empty-state cockpit-keys-on-arrival agent-streams doc-review surface-smoke`
**Prototype:** C:\Users\kael02\IdeaProjects\waveterm\.superpowers\design\cockpit-layout\project\Span.dc.html

The final stage found two places where the zoomed board differs from Span.dc.html: the header hint draws Esc as
plain text, and the zoomed tile keeps the selection ring around the whole board. This round fixes both and corrects
one clause in the rethink spec that the code no longer follows.

### Task 1: The zoomed board matches the canvas
**Depends on:** none
**Files:** `frontend/app/view/agents/cockpitsurface.tsx`, `frontend/app/view/agents/cockpitthumbnail.tsx`, `scripts/cdp/scenarios-cockpit-thumbs.mjs`, `docs/superpowers/specs/2026-11-27-cockpit-rethink-design.md`

**What to build:**
- **The Esc chip.** The header's zoom hint (`data-cockpit-zoom-hint` in `cockpitsurface.tsx`) draws Esc as a key
  chip, as the canvas does (`<kbd>Esc</kbd>returns to all N`, 12 px, 6 px gap). The span becomes
  `inline-flex items-center gap-1.5 text-[12px]`. Esc is wrapped in
  `<kbd className="rounded-[4px] border border-edge-strong px-[5px] font-mono text-[10.5px] text-ink-mid">`, the
  key style the removed zoom header used. The hint keeps its microFade enter and exit.
- **No ring while zoomed.** The canvas hides the selection ring on the zoomed tile (`ringShow: sel === i && !zoom`).
  `CockpitThumbnail` draws `SelectionRing` only when the tile is selected and not zoomed. Unzooming brings the ring
  back on the same tile.
- **The spec.** In the rethink spec's "Superseded by the Span layout" section, the Alt+arrows bullet drops "a shrink
  undoing the grow before it". In its place, state the edge rule that `stepSize` in
  `frontend/app/view/agents/cockpitlayoutmodel.ts` follows, taken from the code, including which edge moves once a
  tile reaches the board's far edge. This was plan-review finding N1: on WIDE 6, a tile at x=1,w=1 grows to x=1,w=2
  and the next shrink gives x=2,w=1.

The header text the scenario reads must still contain "Esc returns to all N". `flat()` reads the header's text
content and normalises its whitespace, so keep a space between the kbd and "returns" in the text content, or change
the step's read. Either way, don't loosen what it checks.

**Acceptance:**
- In the cockpit-thumbs zoom-keys step, while the tile is zoomed:
  - the hint holds a `kbd` whose text is "Esc";
  - the header text still reads "Esc returns to all 6";
  - no `[data-cockpit-ring]` is in the document.
- After Esc unzooms, the ring is back on that tile, which the step's existing `b.ring` check already asserts.
- The step's 11 "zoom-morphed" screenshot shows the Esc chip and no accent border around the board.
