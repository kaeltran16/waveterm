# Conductor report, round 2: the empty range and the change map's timeouts

Two leftovers from the run's task reports. A main landing whose runs recorded no commits returns a change map with
empty `Base`/`Head`, and the footer's Open the diff still opens a compare on two empty refs. The server bounds the
map's git reads at 60 s (`changeMapTimeout`) while the frontend's RPC timeout is also 60 s
(`CHANGE_MAP_TIMEOUT_MS`), so a read near the bound fails on the frontend's clock first and shows a timeout instead
of the server's error.

### Task 1: Open the diff needs a range, and the frontend outwaits the server
**Files:** `frontend/app/view/agents/conductorreport.tsx`, `frontend/app/view/agents/conductorreportstore.ts`, `scripts/cdp/scenarios-conductor-report.mjs`

**What to build:** the footer's Open the diff is disabled when the loaded map has an empty `base` or `head`, with
the title "No commits recorded for this landing" (it stays disabled while the map is loading or failed, as now).
`CHANGE_MAP_TIMEOUT_MS` becomes 75 s, with a why-comment naming the server's 60 s `changeMapTimeout` it must exceed.
The server is unchanged.

**Acceptance:**
- a step in `scenarios-conductor-report.mjs` stubs a main-landing map with `commits: 0`, empty `base`/`head` and no
  groups, and asserts `[data-report-open-diff]` is disabled with that title; the existing steps where the map has a
  range still find the button enabled
- `task check:ts` stays clean
