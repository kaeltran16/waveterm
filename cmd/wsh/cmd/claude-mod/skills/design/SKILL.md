---
name: design
description: Make a multi-artboard .dc.html design canvas locally, in a gitignored scratch folder, in the Claude Design format. Use when the user asks for a design canvas, or for a UI mockup or prototype of a new screen or a redesign. Not for a board or whiteboard on Arc's Boards surface: that is `wsh board draw` (arc:cockpit).
---

# Design canvas

A design canvas you write to a scratch folder and serve to the user's browser. It is scaffolding:
it settles a design before code, and once the feature ships the code is the design. So a canvas
lives outside git and is deleted when its feature lands. Nothing is published to claude.ai.

## When to use

Decide per question, not per session: would the user understand this better by seeing it than
reading it? Layouts, visual options side by side, states of a screen, polish: draw it. Scope,
trade-offs, conceptual A/B choices: stay in the terminal. A question about a UI topic is not
automatically a visual question.

## Starting a canvas

1. `<topic>` is a short kebab-case name from the brief; `<root>` is
   `.superpowers/design/<topic>/project/` in the working directory. Arc attaches one canvas per
   agent, and revealing another topic replaces it, so in a session that already has a canvas,
   add new boards to it as a new row; start a new topic only when the user asks for a separate
   canvas.
2. `git check-ignore -q .superpowers/design`. Not ignored: tell the user and ask to add
   `.superpowers/` to `.gitignore` before writing anything.
3. Copy `support.js` from this skill's directory to `<root>/support.js`, so each artboard's
   `./support.js` line resolves.
4. Read the design system (below) before choosing any look.

## The loop

Before the first board, ask only when the brief leaves two or more decisions open that would change
what you draw: one AskUserQuestion of at most 4 questions, each naming what you read and the gap in
it, its options 2–4 concrete directions that differ on an axis you can name, your pick first and
marked "(Recommended)". Otherwise, or with nobody to answer, decide, state your assumptions in a
line and draw. Never re-ask what an answer or the chat settled.

1. Write every artboard and `canvas.json` for the change in ONE message, with the Write tool.
2. Inside Arc (`wsh` is on PATH), run `wsh ui reveal canvas:<topic>` from your terminal. Arc
   serves the folder itself and attaches the canvas to you on the Agent surface without switching
   the user to it; they open it from your tab's Canvas toggle when ready, mark it, and send the
   marks back to you as one line. When the user asks to see it ("show me"), run
   `wsh ui reveal --show canvas:<topic>` instead, which takes them to it. Say the canvas is on
   their screen only after a `--show` reveal; otherwise say where to open it. Start no server.
   If the command fails or `wsh` is missing, serve the folder yourself, on `127.0.0.1`, never
   `localhost` (on Windows it can resolve to a different listener). Probe from port 8766 up:
   `curl -s -o /dev/null -w "%{http_code}" http://127.0.0.1:<port>/<topic>/project/Main.dc.html`.
   - `200`: already served; use this port.
   - `000` (nothing listening): run
     `python -m http.server <port> --bind 127.0.0.1 --directory .superpowers/design` in the
     background and probe again until `200`.
   - Any other code: a stale server with another root holds the port; try the next one.
   One server serves every topic.
3. Tell the user which artboards you added or changed, `Main.dc.html` first, with a line on what
   each shows and the assumptions you made. Outside Arc, give each one's URL
   (`http://127.0.0.1:<port>/<topic>/project/<Name>.dc.html`). When the brief asks for states,
   derive the state list from the component and its stores, not the brief, and map each state to
   the artboard that draws it; name any state left undrawn. When the boards are options, end on
   your pick and one line on why. End your turn.
4. On feedback, read the files you will change, edit them in place, and go back to step 2. Small
   requested changes stay small.
   - When the user picks an option, delete the boards they passed over (their files and
     `canvas.json` entries) and name them in one line, so the canvas shows only the pick. Then
     polish the pick in the same turn, from the files, without rendering: one filled primary
     action and quieter secondary ones; alignment and spacing matched to the neighbouring UI and
     the app's existing components of the same kind; drop marks that carry nothing, merge
     repeated entries and fold long lists; the longest real text and largest real counts. List
     what the pass changed under "Polish". Then add a row that develops it: its states and hard
     cases (empty, the largest real data, a narrow window) and, where it helps, a clickable
     prototype.
   - On a vague rejection ("boring", "generic", "not it"), say in one line which axis the redraw
     changes: content, layout, treatment or density. Unsure which, ask that one question, with
     those axes as its options.

Hand over and stop. Render, screenshot or re-read the files only when the user asks.

## Cleaning up

When the feature a canvas designed ships, delete its `.superpowers/design/<topic>/` folder in the
same session. A canvas is never committed.

## The canvas as a spec

A canvas can settle a run's design: Build this… on the canvas, or a plan's `**Prototype:**` line,
makes the plan reviewer read it as the spec and the final verifier check the built UI against
every board. So before a canvas becomes a spec, drop the options not chosen: each board then
shows one screen or state the built UI can reach, and its `title` says which.

Build this… has two outcomes, picked by Arc's lookup and never by you:

- **A canvas a run waits on** (a run started this session, from **Design first → Mock up** or the lead's
  `Needs a design` ask): Build this… attaches the canvas as the run's prototype and starts its lead, which plans
  from it. No launcher opens, and the run stops reading Designing.
- **Any other canvas**: Build this… opens the New run window on its **Approved design** start, with the
  prototype attached.

Either way, stop at the canvas: do not plan or start a run yourself.

## The design system

A repo design doc (`DESIGN.md` or the like) and its token source ARE the design system: read the
doc in full, do's and don'ts included, and match it over any craft guidance. Copy token values
from the token source itself (e.g. `@theme` in a Tailwind CSS file), never from memory or an
older canvas. When an artboard redraws a screen or component that already exists, read its source
and copy sizes, spacing, icons and primitives (buttons, toggles, key chips) from its classes: the
doc gives the rules, the code gives the numbers. With no design system, commit to a small one:
1–3 typefaces (a distinctive display face over a refined body face), a toned neutral ground, 0–2
accents sharing chroma and lightness. State the look you chose in a line.

## The files

- **`<root>/canvas.json`**, the index, which keeps the canvas importable into claude.ai Design:
  `{"v":3,"createdOnFiles":{"v":1,"at":"<now, RFC 3339>"},"title":"<canvas name>","launch":{"view":"canvas"},"pages":[],"boards":{"Main.dc.html":{"x":0,"y":0,"w":1440,"h":900,"title":"<what it shows>"}},"order":["Main.dc.html"],"notes":{},"designSystems":[]}`.
  One `boards` entry and one `order` slot per artboard, `Main.dc.html` first. `x`,`y`,`w`,`h` are
  the frame in CSS px: 80 px between frames in a row, 120 between rows. Add `"is_interactive":
  true` to an artboard with working controls, and `"expand": "fill"` to a fluid one. Arc reads
  only the frame, `title` and `order`; the other keys take effect when the canvas is imported
  into claude.ai Design. When revising, keep every key you are not changing.
- **`<root>/<Name>.dc.html`**, one self-contained file per artboard. Names start with a letter,
  digit or `_`, then only those and `.` `-`; no spaces. Sizes: desktop 1280–1440 wide, phone
  390×844.
- An image or font an artboard uses goes under `<root>/` and is linked by a relative path.

## One artboard: the skeleton

Its grey is a placeholder: the look comes from the design system.

```html
<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>Spring Menu</title>
<script src="./support.js"></script>
</head>
<body>
<x-dc>
<helmet>
<style>
body{margin:0}
a{color:#666}a:hover{color:#333}
</style>
</helmet>
<div style="width: 880px; height: 560px; box-sizing: border-box; padding: 64px; display: flex; flex-direction: column; gap: 24px">
<h1 style="margin: 0; font-size: 56px; color: {{accent}}">Spring Menu</h1>
<div>Pea soup</div>
</div>
</x-dc>
<script type="text/x-dc" data-dc-script data-props='{"accent":{"editor":"color","default":"#666666"},"$preview":{"width":880,"height":560}}'>
class Component extends DCLogic {
renderVals() {
return { accent: this.props.accent ?? '#666666' };
}
}
</script>
</body>
</html>
```

Rules that bite (each fails silently):

- Keep the `<script src="./support.js"></script>` head line exactly.
- Close every non-void element and quote every attribute.
- Root: fixed at the board's `w`×`h` for a device mockup, poster or print piece; fluid for a
  page or app screen (no px width, a `max-width` container, %/rem/fr; at narrow widths menus
  stack, toolbars wrap and wide tables scroll in a box), with `"expand": "fill"` on its board
  entry and `h` its height at `w`. `$preview` is `w`×`h` either way.
- Inline `style="…"` for the design; `<helmet><style>` only for page basics and `a`/`a:hover`.
- Lay out sibling groups with flex or grid plus `gap`.
- `{{hole}}` is a dotted lookup into `renderVals()`, never an expression.
- Always include the `<script type="text/x-dc" data-dc-script>` block: classic JS,
  `class Component extends DCLogic`, no imports.
- All UI is `<x-dc>` markup (`<sc-for>`, `<sc-if>`, `<dc-import>`), never script-built.
- `data-props` (single-quoted JSON) declares tweaks, which are levers, not copy.
- Network: only a Google Fonts `css2` `<link>` in `<helmet>`. Icons: inline stroke SVG.
- No `<iframe>`, `<object>`, `<embed>` or global keydown handlers.

Events, state, repeats, branches, child components and links between artboards
(`<a href="Other.dc.html">`): `reference/format.md`. Read it before a first artboard.

## Designing well

The long form, for pushback on a design call or a specific kind of piece: `reference/craft.md`.

- Real copy; a missing fact becomes a placeholder like `[RUN NAME]`. No lorem ipsum, invented
  stats or filler. Include at least one detail only this subject has (its real units, terms or
  data shapes), as content, not ornament.
- Rationale and option notes go in your reply; an artboard's `title` names what it shows.
- Options differ in layout and treatment of what the brief asks for, each on an axis you can name,
  never shades of one idea.
- Redrawing an existing screen: a control, step or section the brief did not ask for is a question
  in your reply, not an artboard. Start from the simplest design the brief allows: no multi-step
  flows, merged controls or extra variants unless asked.
- An open brief (a new screen, alternatives, ideas, "something like X"): draw today's screen as a
  baseline board when one exists, then 3–4 options whose layouts differ. When the user names a
  product, one option takes its layout; the design system still sets the look.
- When an artboard redraws an existing screen, every piece of information it shows today (cost,
  time, tokens, counts) stays visible, and its labels and names stay as they are. Moving one
  behind a tooltip, dropping or renaming it is a question in your reply, not a design choice.
- For an app screen, write its one question in a line before drawing: its answer is the biggest
  block, and a block that answers no question is cut.
- Plain surfaces: no gradient washes, left-border cards or emoji; no Inter, Roboto or Arial.
- With no design system, avoid the looks AI design clusters around: warm cream with a serif
  display and a terracotta accent; near-black with one acid-green or vermilion pop; broadsheet
  hairline rules over dense columns; a purple-to-blue gradient hero; Space Grotesk as the safe
  face; everything centred; one large radius on every box.
- Over-tall beats clipped: grow a board's `h` rather than cut content off.
- Accessible as drawn: real `<button>`, `<a href>`, `<input>` + `<label>`; `aria-label` on
  icon-only buttons. Text 4.5:1 (3:1 at 24px+); colors that must be told apart also differ in
  lightness. Touch targets ≥44px.
- Before handing over, check each artboard for the defaults a model reaches for: only the success
  state drawn (no loading, empty, error or longest-content case); a second accent, radius rule or theme creeping in;
  shared parts of side-by-side cards misaligned; an uppercase label over every heading; decorative
  dots and section numbers; "Oops!" errors, filler verbs and stock names (`Acme`, `John Doe`). The
  design system overrides any of these. Full list: "AI tells to design past" in
  `reference/craft.md`; a marketing piece also takes the list under "Landing pages" there, an app
  screen the one under "App screens".
