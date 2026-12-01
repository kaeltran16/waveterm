# No-transcript empty state: starting, terminal peek, exited

**Verify:** `node scripts/verify.mjs ./pkg/blockcontroller`
**Check:** `node --stack-size=4000 node_modules/typescript/lib/tsc.js --noEmit`
**Final:** `node scripts/cdp/final-verify.mjs agent-rendered rendered-shell`
**Prototype:** C:\Users\kael02\IdeaProjects\waveterm\.superpowers\design\no-transcript-empty\project\E1-Starting.dc.html

Boards: `E1-Starting` (starting, terminal empty), `B-Terminal-peek` (starting, terminal has output), `B-Exited`
(exited before a session), all in the prototype's folder. The composer under each board is a placeholder: it
stays as it is.

Decisions beyond the design, with why:

- **Where it shows.** It replaces RenderedView's `data-rendered-empty="no-transcript"` branch
  (`frontend/app/view/agents/renderedview.tsx`, an agent with no `transcriptPath`); the skeleton branch (a
  transcript path, no entries yet) is unchanged. The Agent surface and the cockpit zoom both mount RenderedView,
  so both get it.
- **Phase comes from the block's controller status, not the roster state.** Exited when the block's shell
  process status is `done` or the agent has a `startError`; starting otherwise (no status yet included). The
  roster state cannot say it: an exited agent's row reads idle, and a failed start never leaves the pending row.
- **The exited tab must survive.** Today an agent-session block is deleted 2 s after its process exits
  (`agentShouldCloseOnExit`), so B-Exited and its Restart would vanish. The backend keeps an agent-session block
  that exits without ever having recorded a transcript (no `agent:transcripts` entry, which every runtime's
  status report records); `cmd:closeonexitforce` still closes it. It applies to every agent tab, quick-run
  workers included: a worker that died before its session now keeps its tab, which shows why.
- **Times come from the backend.** `BlockControllerRuntimeStatus` gains the process start and exit stamps, so
  "Starting · 3s" and "after 2s" survive a reload. Controller status events alone are lost on reload, so the
  view seeds the block's status from `BlockService.GetControllerStatus` when it holds none.
- **Runtime naming:** pi reads "Pi" with the pi mark; anything else reads "Claude" with the Claude mark (the
  rule `askerName` in `renderedmode.ts` uses; a duplicated session has no runtime).
- **A failed start** (exit code -1, `startFailedExitCode`, or a `startError`) shows the exited board with
  "failed to start" in place of "exit N" and no "after" segment, since no process ran. The headline stays
  "<Runtime> exited before it started a session".
- **The peek is the terminal's live screen as plain text** (`screenRows` from `termscreen.ts`): trailing blank
  rows dropped, then Arc's own exit banners at the end of the screen dropped with the blank rows around them
  (`process finished with exit code = N`, `[command exited ...]`, `[shell terminated ...]`, which the cmd
  controller appends on exit), then the last 6 rows, interior blank rows kept. `[failed to start: ...]` is kept:
  it is the only text a failed start has. The colors in the boards are sample terminal output, not UI styling;
  reproducing ANSI colors would need a second terminal renderer, so the body uses one terminal foreground color.
  The label counts the lines shown ("last 6 lines", "last line"). With no row left there is no card: the
  starting board shows the ghost "Show terminal" button instead, the exited board its Restart button alone.
- **Refresh:** the elapsed time ticks on the model's 1 s `nowAtom`; the peek re-reads on the block's last-output
  stamp and on that tick.
- **Restart Claude** re-runs the block's own launch: destroy the controller, then a force resync of the same
  block (same `cmd:args`). One shared helper serves it and the term view's `forceRestartController`, so there
  is one restart path. It takes the tab id as a parameter: RenderedView passes `agent.id` (the agent's own tab),
  the term view the value it passes today. It resyncs through `resyncController`, which already records a
  refusal as the agent's `startError`.
- **Layout:** the content column is top-anchored (the boards' fixed offset), not vertically centered, so the
  peek appearing grows downward without moving the header.
- **Motion** (`docs/reference/motion-system.md`): the peek card appearing is moment 6b (`PaneReveal`); starting
  ↔ exited swaps the block through `ViewSwap` keyed on the phase; the starting dot is moment 7 (`pulseDot`); a
  refused restart nudges the button, moment 13 (`errorNudge`).
- Colors map onto existing `@theme` tokens; no new tokens.

### Task 1: Keep a pre-session exit, and stamp process start and exit
**Depends on:** none
**Files:** `pkg/blockcontroller/shellcontroller.go`, `pkg/blockcontroller/blockcontroller.go`, `pkg/blockcontroller/blockcontroller_test.go`, `frontend/types/gotypes.d.ts`

Goal: an agent tab whose process exits before it reports a session keeps its block and tab, and the controller
status says when the process started and ended.

Interfaces: `BlockControllerRuntimeStatus` gains `ShellProcStartTs int64 json:"shellprocstartts,omitempty"`
(UnixMilli the current process started running) and `ShellProcExitTs int64 json:"shellprocexitts,omitempty"`
(UnixMilli it ended; a failed start sets it with no start stamp); a restart clears the exit stamp. Regenerated
with `task generate`.

Acceptance:
- `agentShouldCloseOnExit` keeps an agent-session block with no `agent:transcripts` entry on any exit code;
  one with an entry closes as before; `cmd:keeponexit` keeps and `cmd:closeonexitforce` closes as before; plain
  terminals are unchanged (new rows in its existing table test).
- The runtime status (and its `controllerstatus` event) carries the start stamp while running and both stamps
  once done; a failed start carries the exit stamp only.

### Task 2: The empty state's view model
**Depends on:** none
**Files:** `frontend/app/view/agents/notranscriptmodel.ts`, `frontend/app/view/agents/notranscriptmodel.test.ts`

Goal: a pure model that turns an agent's runtime, controller status, start error, the clock and its terminal
screen into what the empty state shows.

Interfaces:
```ts
export const PEEK_MAX_LINES = 6;
export type NoTranscriptInput = {
    runtime?: string;
    status?: { shellprocstatus?: string; shellprocexitcode?: number; shellprocstartts?: number; shellprocexitts?: number };
    startError?: string;
    now: number;
    screen: string[] | null; // screenRows(blockId)
};
export type NoTranscriptView = {
    phase: "starting" | "exited";
    runtime: "claude" | "pi"; // the mark to draw
    title: string; // "Starting Claude" | "Claude exited before it started a session"
    elapsed: string | null; // starting: fmtDuration(now - start); null without a start stamp
    exit: string | null; // exited: "exit 1" | "failed to start"
    after: string | null; // exited: "after 2s" from the two stamps; null when either is missing
    restartLabel: string; // "Restart Claude" | "Restart Pi"
    peek: string[]; // empty: no card
    peekLabel: string; // "last 6 lines" | "last line"
};
export function noTranscriptView(input: NoTranscriptInput): NoTranscriptView;
```

Acceptance:
- starting vs exited, the pi/claude naming, "exit N" vs "failed to start" (code -1 or a start error), and the
  elapsed and after durations (through `fmtDuration`) follow the plan header's rules.
- the peek drops trailing blank rows, keeps interior blank rows, returns at most `PEEK_MAX_LINES`, and is empty
  for a null or all-blank screen.
- a screen ending in the cmd controller's exit banners (blank, `process finished with exit code = 1`, blank,
  `[command exited (exit code 1)]`) peeks the process's own last lines with no banner row; a screen holding only
  `[failed to start: ...]` peeks that line.

### Task 3: The starting, peek and exited states in the Rendered view
**Depends on:** Task 1 (uses the status stamps it adds to the generated types), Task 2 (renders its `noTranscriptView`)
**Files:** `frontend/app/view/agents/agentcontrollerstore.ts`, `frontend/app/view/agents/agentcontrollerstore.test.ts`, `frontend/app/view/term/term-model.ts`, `frontend/app/view/agents/notranscript.tsx`, `frontend/app/view/agents/renderedview.tsx`, `scripts/cdp/scenarios-agent-rendered.mjs`, `scripts/cdp/scenarios-rendered-shell.mjs`

Goal: the three boards, built to the prototype, in place of the no-transcript line; the controller store holds
each block's latest status (seeded on mount when it holds none) and owns the one restart helper the term view
also uses.

Acceptance:
- The store's per-block status follows `controllerstatus` events and is seeded from `GetControllerStatus` when
  empty; the existing exit and start-error atoms keep their behavior.
- The restart helper takes the tab id and block id; RenderedView restarts with `agent.id`, and the term view's
  restart passes the tab id it passes today, with its behavior unchanged.
- Scenario `agent-rendered`, step "rendered: starting": an agent with no transcript whose terminal printed
  nothing shows the mark with its live dot, "Starting Claude", its project and elapsed time, "Its transcript
  appears here once it reports a session.", and a "Show terminal" button (title "Show terminal (V)") that opens
  the terminal (E1-Starting).
- Scenario `agent-rendered`, step "rendered: terminal peek": text written to that agent's terminal (the
  folder-trust prompt) appears in a "Terminal · last N lines" card, at most 6 lines, whose "Show terminal" opens
  the terminal; the header does not move when the card appears (B-Terminal-peek).
- Scenario `agent-rendered`, step "rendered: exited": an agent whose process exited 1 before reporting a session
  shows the dimmed mark with its error badge, "Claude exited before it started a session", "exit 1", "after
  <duration>", a "Restart Claude" button (title "Run the same launch again in this tab") and its terminal's last
  lines, the last of which is the fixture's own output, not an exit banner. The fixture exits 1 on its first run
  and stays up on the next (a marker file in the scenario's temp dir), so clicking Restart runs the block's
  process again and the view returns to starting, with a new process start stamp; the block joins the
  scenario's teardown (B-Exited).
- Scenario `rendered-shell`, step "Empty" checks the new starting headline in the top-anchored column, in place
  of the old centred line; the old "No transcript for this session yet." wording is gone from both scenarios.
