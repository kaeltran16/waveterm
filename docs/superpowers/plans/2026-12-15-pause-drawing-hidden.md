# Stop drawing while the window is minimized or the session is locked

With one working agent, Arc's renderer and GPU processes use about 29% of a core whether the window is visible, minimized or
behind the lock screen, because the page is never told it is out of sight: `document.hidden` stays false (measured 2026-12-15 on a
dev app at `289c3699c`, 60 s windows, three rounds each). With three loops paused by a script while minimized it was 3%. The initiative's done line,
non-goals and failure criteria are in `C:/Users/kael02/IdeaProjects/obsidian_vault/efforts/cbaba883-40da-4057-b1bc-27bb7509b3d2-kickoff.md`:
read it first. The one that matters most here: no ask, toast or status may be late or missing while Arc is out of sight.

**Effort:** effort:cbaba883-40da-4057-b1bc-27bb7509b3d2
**Verify:** `node scripts/verify.mjs ./pkg/util/...`
**Check:** `task check:ts && cargo check --manifest-path src-tauri/Cargo.toml`
**Final:** `node scripts/cdp/final-verify.mjs window-out-of-sight`

### Task 1: Pause the drawing loops while nobody can see the window
**Depends on:** none
**Chunk:** Stop drawing while the window is minimized or hidden: measure, then fix
**Files:** `frontend/app/cockpit/windowsight.ts`, `frontend/app/cockpit/windowsight.test.ts`, `frontend/app/cockpit/cockpit-root.tsx`, `frontend/app/element/pulsedriver.tsx`, `frontend/app/view/jarvis/petview.tsx`, `frontend/app/view/jarvis/peterrand.tsx`, `frontend/app/view/agents/nowlineview.tsx`, `frontend/tailwindsetup.css`, `src-tauri/src/main.rs`, `src-tauri/src/sessionlock.rs`, `src-tauri/Cargo.toml`, `src-tauri/Cargo.lock`, `scripts/cdp/scenarios-window-sight.mjs`, `scripts/cdp/scenarios.mjs`

**What to build:** One source of truth in the main window for "out of sight": minimized, or the Windows session is locked.

- **Minimized** comes from the window API in the frontend (a resize event, then `isMinimized()`); no polling.
  Also read it once at start: a page that loads while the window is already minimized gets no resize event. Replies can arrive out of order,
  so only the reply to the latest call counts, and a call that fails counts as visible: Arc must never stay frozen on screen.
- **Locked** needs the shell: Windows session notifications (`WTSRegisterSessionNotification`, lock and unlock) for the main window, sent to the
  main window as an event. Missing an unlock must never leave Arc frozen: a window focus, key press or pointer event also clears "locked".
  If registration fails, log it and carry on as unlocked.
- **While out of sight, pause only the endless drawing loops:** the avatar's frame loop (`petview.tsx`), the pulse tick
  (`pulsedriver.tsx`), the endless CSS animations (`.scan-line` and the `flowBar` bar in `peterrand.tsx`, Tailwind's `animate-spin` and `animate-pulse`) through
  an attribute on the root element, and the endless spinner and shimmer loop of the working line (`nowlineview.tsx`, which the first measurement did not cover: it shows on the Agent surface). On return each carries on at once.
- **A loop that starts while out of sight starts paused**, and runs on return. `useSpinnerMotion` restarts both its animations whenever the verb's
  length changes, so pausing only the ones already running would leave a live loop behind the lock screen. The same goes for an avatar or a
  pulsing dot that mounts while out of sight.

Do not pause one-shot animations or anything that waits on their end, do not wrap `requestAnimationFrame` or any timer, and do not hide the webview from Rust or make
`document.hidden` true: Chromium slows timers on hidden pages, and `attentionpoller.tsx`, `backgroundagentsstore.ts` and the toasts run on timers.
The attention popup is its own window and stays untouched. A window merely covered by another has no clean signal: leave it drawing.

**Acceptance:**
- the out-of-sight rule (minimized, locked, what clears locked, a failed `isMinimized()` read as visible, an older reply after a newer one ignored)
  is pure logic with a table test in `windowsight.test.ts`
- scenario `window-out-of-sight`, in its own file and listed in `scenarios.mjs`, on the Cockpit surface with a working agent from the existing
  fixtures (avatar, pulsing dots, the tile's `.scan-line`). The other loops are mounted from their real components with the motion scenarios'
  mount helper (`lookEval`, as `scenarios-motion-agent.mjs` mounts `WorkingLine`): `WorkingLine` with a verb; `PetErrand` with a streaming
  `petErrandAtom` for the `flowBar` bar; a component that draws `animate-spin` and one that draws `animate-pulse`.
  **All loops pause** means, over 2 s: the avatar draws no new frame; no pulsing dot changes; the `[data-working-glyph]` text and transform and
  the working line's `--shimmer` do not change; and `.scan-line`, the `flowBar` bar, the `animate-spin` and the `animate-pulse` element
  each compute `animation-play-state: paused`. **All loops run** is the reverse of each one. Its steps, one each:
  - visible at the start: all loops run, so a still loop later proves the pause
  - minimized through the window API: all loops pause
  - still minimized, the verb changes to one of another length: the new verb shows, and its glyph and shimmer stay still over 2 s
  - still minimized, a toast raised then appears and goes on its normal schedule
  - restored: all loops run
  - the lock event (emitted by the scenario): all loops pause; the unlock event: all loops run
  - a lock event with no unlock, then a pointer event: all loops run
  - the page reloaded while minimized: it comes up out of sight (the root attribute is set, the avatar draws no new frame); restored, it runs

  The scenario always restores the window, also when a step fails
- the Rust half checked once by hand by the worker, since the scenario emits the event itself and would pass with `sessionlock.rs` broken: in its own
  dev app, find the main window by that app's process id and post it `WM_WTSSESSION_CHANGE` (0x02B1) with `WTS_SESSION_LOCK` (7), then with
  `WTS_SESSION_UNLOCK` (8). This locks nothing. The page must pause after the first and run after the second, with no focus, key or pointer event in
  between (one would clear the lock by itself). A posted message does not prove the registration, so also confirm that
  `WTSRegisterSessionNotification` succeeded in that app (no failure line in its log). The report gives both results
- measured once by hand by the worker, in its own dev app (`docs/reference/cdp-verification.md`, "A second dev app beside the main one"): CPU seconds of
  the GPU and renderer processes over 60 s with one working agent, visible and minimized, before and after the change. The scripts of the first
  measurement are in `C:/Users/kael02/AppData/Local/Temp/cond-mem/live` (`p2.mjs`, `cpu.ps1`, `win.ps1`; their process ids are stale). The report gives the numbers, and says that a real
  lock was not seen, only the posted message, unless one happened by itself. Never lock the user's session, and never touch the installed Arc or another session's app
