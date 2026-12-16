# Verifying UI in the live dev app (CDP)

There is no jsdom/render-test harness for the cockpit: rendered UI is verified by screenshotting the
**live dev app** over the Chrome DevTools Protocol. Tauri renders through WebView2 (Chromium/Edge on
Windows), which speaks CDP.

## Attaching

- **Enable:** `src-tauri/src/main.rs` sets `WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=--remote-debugging-port=9222`,
  gated by `#[cfg(debug_assertions)]` (compiled out of `cargo tauri build`, so it never ships).
- **Capture:** `node scripts/cdp-shot.mjs [out.png] [port]` discovers the page target (port defaults to
  `9222`; it ignores `CDP_PORT`) and writes a PNG (the page is the Vite app inside WebView2,
  `http://localhost:5174/`). The same attach pattern drives full CDP (`Runtime.evaluate` to read the DOM /
  jotai atoms, `Input.dispatchKeyEvent` for keys). `claude-in-chrome` MCP can't attach (it needs Chrome and
  its extension); use raw CDP.
- **Two page targets share the port:** the cockpit and the hidden `attention-popup` window's `popup.html`,
  on the same origin. `attach` and `cdp-shot.mjs` never pick the popup as the main page; a scenario reaches
  it with `h.page("popup.html")`, which returns `ev`, `cdp`, `shot` and `close` for that target and records
  its shots with the run's. The popup's card can sit in the DOM of a hidden webview, so read
  `plugin:window|is_visible` on the popup's target to tell whether it is showing.

## Scenarios

`task verify:ui -- <name...>` (`scripts/cdp/verify.mjs`) runs each scenario listed in
`scripts/cdp/scenarios.mjs` as arrange → goto → shot → assert → teardown, prints a PASS/FAIL table, writes a
contact sheet to `cdp-shots/index.html`, and exits nonzero on failure. With no names it runs every scenario.
Prefer it over ad-hoc `cdp-shot.mjs` when a repeatable check exists; shared attach logic is in
`scripts/cdp/attach.mjs`.

- A scenario lives in its area's `scripts/cdp/scenarios-<area>.mjs` (Diff, Code, Agent, runs, palette, and
  so on), with helpers two areas use in `scenarios-shared.mjs`. Add a new one there and list it in
  `SCENARIOS`, never back into `scenarios.mjs` itself.
- A scenario that needs a run with a DAG follows `docs/reference/cdp-run-fixtures.md`: the arrange, seed and
  teardown helpers already exist in `scenarios-shared.mjs`.
- **A fixture agent or tab needs a real block:** create it with `makeTab` (`scripts/cdp/agent-page-fixtures.mjs`).
  A made-up `fx-blk-*` id fails its controller resync and the agent reads "failed to start".
- For a populated cockpit, inject test data first: `node scripts/inject-live-agents.mjs <scenario>` (see
  that script's header).
- **Scope element queries to a `data-*` container.** A document-wide `querySelectorAll('button')` filtered
  on `.font-mono` matches the app bar's global search button first (it has a `.font-mono` child), which
  opens the command palette instead of the row. Anchor on the owning container (e.g.
  `[data-code-project-picker]`), exclude the trigger, and record the selection as its own `steps.push(...)`
  so a miss is one clear FAIL rather than a cascade.

## Traps

- **An ad-hoc probe pins its own viewport.** `verify.mjs` sets 1600x950 (`VERIFY_VIEWPORT`) and clears the
  override when it ends, so the next probe sees the real dev window (~1000x700), where columns can collapse
  to icon-only marks and by-name clicks silently find nothing. Call `Emulation.setDeviceMetricsOverride`
  with `{width: 1600, height: 950, deviceScaleFactor: 1, mobile: false}` before selecting by name, clear it
  in a `finally`, and check `window.innerWidth` first when a by-name click unexpectedly misses.
- **Reload after moving frontend modules.** `git mv` of FE modules under a running `task dev` blanks the
  page with no Vite error overlay (`window.TabRpcClient` undefined, no nav buttons), so `task verify:ui`
  fails with `nav button "Cockpit" not found` / `reading 'wshRpcCall'`, which is not a code bug. Evaluate
  `location.reload()` over CDP, wait ~6s, re-probe, then re-run.

## A second dev app beside the main one

A worktree's dev app run beside the main checkout's needs its own everything:

- CDP port and WebView2 profile (`WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS="--remote-debugging-port=9223"`,
  `WEBVIEW2_USER_DATA_FOLDER`);
- Vite port (`task dev -- --config <json>` setting `build.devUrl` and a `beforeDevCommand` with
  `--port N --strictPort`);
- store (`ARC_DEV_DATA_DIR`, under the scratch root, e.g. `%LOCALAPPDATA%\arc-work\dev2\data`; keep it short:
  wavesrv binds `data\wave.sock` under it, and Windows caps a unix socket path at 108 bytes);
- its own `CARGO_TARGET_DIR` (e.g. `%LOCALAPPDATA%\arc-work\dev2\target`, so the root's Defender exclusion covers
  it) and `dist/bin` instead of the junctions, which a build writes through into the main checkout;
- `ARC_DEV_NO_GLOBAL_INSTALL=1`, which keeps it from installing its hooks and `~/.arc/bin/wsh` over yours, and
  its wavesrv from writing in `~/.claude`, `~/.codex` and `~/.pi` (`pkg/harness/homewrite.go`): the skills and
  instructions sync and Manage only report what they would do, and an account or API-key switch, a user-scope skill
  toggle, a memory change, a transcript clear and a file edit there are refused with `isolated app:`. Without it,
  the sync each agent launch runs deletes every Arc-managed skill the app's own vault lacks. It does not cover what
  the agents it starts write themselves (transcripts), nor `~/.claude.json`, where wavesrv still marks a worker's
  folder as trusted. Those entries, and Claude's own for each folder, are dropped once their folder is gone: every
  wavesrv start prunes the gone folders under the temp dir, `%LOCALAPPDATA%\arc-work`, and the legacy `arc-wt`
  and legacy `arc-snap\scratch` (`jarvis.PruneClaudeProjects`). A `CLAUDE_CONFIG_DIR` outside those folders stays
  writable.

`scripts/cdp/final-verify.mjs` does all of it; then `CDP_PORT=<port> task verify:ui`.

## Real agent tabs without a model: `--stub-claude`

`final-verify.mjs --stub-claude <scenario>` starts every `claude` of the isolated app as a stand-in
(`scripts/cdp/fixtures/stub-claude`, whose README lists what it follows in a message). Use it for a scenario that needs
real agents: tabs that start, take messages, report turns, resume, and run `wsh` commands against the real store and
engine. It costs no tokens and waits on no model. The flag also gives the app its own `CLAUDE_CONFIG_DIR`, as
`--isolate-claude-config` does. A scenario that only draws agents needs neither: seed a roster instead (`setRoster`).

- Write the scenario's messages as plain instructions. Without the flag it then runs against the real `claude`
  (`ANTHROPIC_MODEL` picks the model), which costs tokens and minutes. That run needs your login, so leave
  `--isolate-claude-config` out too: its transcripts and folder trust then land in your real config.
- `conductor-life` is the one that needs it: a conductor closed, replaced, reopened, stopped and continued. A
  `task verify:ui` with no names runs it against the real `claude` of the attached app, so name your scenarios.
- A start can be refused for CPU or memory on a busy machine. Try it again until the step's deadline, as
  `conductor-life` does.
