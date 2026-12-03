# Idle conductors and leads on the Cockpit: Final fix, round 1

**Spec:** `docs/superpowers/specs/2026-12-03-idle-conductor-tiles-design.md`
**Verify:** `node scripts/verify.mjs ./pkg/conductor ./pkg/agentworker ./pkg/wshrpc/wshserver`
**Check:** `node --stack-size=4000 node_modules/typescript/lib/tsc.js --noEmit && go vet ./pkg/conductor ./pkg/agentworker ./pkg/wshrpc/wshserver ./cmd/server`
**Final:** `node scripts/cdp/final-verify.mjs agent-streams auto-tile lead-tile cockpit-thumbs cockpit-polish`

Final on 7061e1c passed 65 of 66 steps. The one failure is `cockpit-polish`'s step "motion: under the window:reducedmotion setting alone a modal's one-shot fade lands fully shown within 2 frames … where without reduced motion the same fade is seen mid-way". Its detail was `{"control":{"landFrames":0,"goneFrames":15,"midway":false},"fade":{"landFrames":1,"goneFrames":0,"midway":false}}`. The reduced-motion half passed. The control half failed: without reduced motion, the cheatsheet modal was already fully shown on the first frame it existed, yet its exit took 15 frames. One long frame at mount outlasted the entry fade. In the same app, wavesrv's transcript warm-up was reading 3673 transcripts.

### Task 1: The modal-fade control tells a fade from an instant land under load
**Depends on:** none
**Files:** `scripts/cdp/scenarios-cockpit-polish.mjs`

**What to build:** first find out whether this run caused the long mount frame. Open the cheatsheet with the `cockpit-polish` fixture on the board, without reduced motion. Time the frame from `cheatsheetOpenAtom` set to the panel's first frame (rAF delta, or a `PerformanceObserver` on `longtask`). Measure it on this tree and on `main` (`git worktree` at `main`, `task worktree:prepare`, its own `ARC_FINAL_OUT`; clean up with `task worktree:cleanup -- <path>`). Use a handful of runs each, no CPU stress loop: the human works on this machine.
- If this run's changes make that frame consistently longer, fix the cause in the file that adds the work, list the file in your report and keep the step's assertion as it is. Candidates are the Cockpit board's tiles, footers and streams: `cockpitthumbnail.tsx`, `cockpittilefooter.tsx`, `cockpitleadfooter.tsx`, `cockpitconductorfooter.tsx`, `cockpitsurface.tsx`, `cockpitsessionstore.ts`, `agentsviewmodel.ts`.
- If it does not, the control's evidence is too narrow. A fade seen at either end proves the probe can tell a fade from an instant land. The control passes when its entry is seen mid-way or its exit takes more than `FADE_INSTANT_FRAMES`. The reduced-motion half's assertion stays exactly as it is: lands within `FADE_INSTANT_FRAMES` and leaves within `FADE_INSTANT_FRAMES`.

**Acceptance:**
- `cockpit-polish` step "motion: under the window:reducedmotion setting alone a modal's one-shot fade …" passes on this tree with `ARC_FINAL_OUT=<tmp dir> node scripts/cdp/final-verify.mjs cockpit-polish`. Every other `cockpit-polish` step still passes in that run.
- The step still fails when reduced motion does not reach the modal. Check this once by making `timeModalFade` run its second probe with the setting off, then revert that.
- The report states the mount-frame times measured on this tree and on `main`, and which branch above was taken.
