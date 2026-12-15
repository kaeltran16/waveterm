# Fix round 2: checks that match the app, on the result merged with main

The final stage passed Verify and 178 of 181 scenario steps. The three that failed are `brief-act`'s steps 8, 9 and 41. They check History's
rows as they were before 4842e0131 (2026-12-04), which drew each row as three lines and did not touch the scenario. The app is right and
the checks are stale: the final stage's screenshot `brief-act-behind.png` shows the rows as that commit describes them.

Since then main was merged into the run (the merge commit "Merge main into the autonomous initiative run"), with nine conflicts. Type
check, vet and the touched frontend tests pass on it; no scenario has run on it yet. This is the last round, so this task runs every scenario
of the Final line before the final stage does.

Rules:
- A check is brought up to date, never loosened: it still fails when what it names goes missing.
- The machine is shared and short of memory. Commit before a scenario run. Start one only once 6 GB of memory has been free for a minute,
  waiting in one background command for at most 45 minutes. Kill no process you did not start.
- Stay out of closing, stopping, continuing and the check-in: the next run builds those on the same files.

**Effort:** effort:1e342cdc-1aa2-4bf7-a6c7-58e05b4e82ac
**Spec:** `docs/superpowers/specs/2026-12-15-autonomous-initiative-truth-design.md`

### Task 1: Bring the stale History checks up to date and pass every Final scenario on the merged tree
**Depends on:** none
**Files:** `scripts/cdp/scenarios-brief-act.mjs`, `scripts/cdp/scenarios-auto-tile.mjs`, `scripts/cdp/scenarios-auto-hub.mjs`, `scripts/cdp/scenarios-auto-plan.mjs`, `scripts/cdp/scenarios-conductor-tree.mjs`, `scripts/cdp/scenarios-conductor-tab.mjs`, `scripts/cdp/scenarios-conductor-report.mjs`, `scripts/cdp/scenarios-kickoff-tab.mjs`, `scripts/cdp/scenarios-final.mjs`, `scripts/cdp/scenarios-hub-timeline.mjs`, `frontend/app/view/jarvis/keptbranch.tsx`

**What to build:**
- `brief-act` steps 8, 9 and 41 check the row as `historyText` (`frontend/app/view/jarvis/briefrows.ts`) and `briefbehind.tsx` draw it: a
  title; what happened; a line of where (project, initiative and chunk, run type, report); the outcome on the right; and a tooltip of those
  three lines. Step 8: the cancelled run's title is its goal's first sentence alone, and it reads as cancelled under its project. Step 9: the
  shipped run's tooltip names its project and says its summary as prose, with no report markdown and no cwd path. Step 41: the row's title is
  the report's H1, and its tooltip starts with it and is under 200 characters. Read the row's parts rather than one joined text, where the
  row gives a way to. A time from another day now names its day (main, 9a21752a1), so no check may assume a bare clock: the fixture's
  shipped run is from yesterday whenever the stage runs before about 05:00.
- `auto-tile`'s `chunk-lands` must catch the bar between its two widths, the lines between their places and the count's roll in frames it
  samples for 600 ms. With few frames on a busy machine it fails with nothing wrong: 7 frames in one run, 26 in another, none of them in the
  bar's move. Make it prove the same moves without depending on a lucky frame, for example by slowing the page's animations while it
  samples, or by reading the moves from the running animations. It must still fail when the bar jumps, when a line does not slide and when the count does
  not roll. `reduced-motion` uses the same sampler and must keep proving that nothing moves.
- The kept branch's Merge button says "Re-runs Check and Verify, then merges the branch into main", which is untrue for a branch no planned
  run landed on. Its title becomes "Merges the branch into main, after its last plan's Check and Verify if a planned run landed on it".
- Run the Final line's ten scenarios on the merged tree and fix what fails. A check that main's or this run's change made stale is brought up
  to date. If the app is wrong, because the merge lost or crossed something, fix the app in the file at fault, add its model's test case, and
  list the file in the report under Differs from plan. The scenario files are listed so that one of them can be fixed; leave those that
  pass alone.

**Acceptance:**
- `node scripts/cdp/final-verify.mjs auto-hub auto-plan auto-tile conductor-tree conductor-tab conductor-report kickoff-tab final-stage hub-timeline brief-act`
  exits 0 on this task's last commit, with every step passed; give its step count and timing line in the report
- each of the three `brief-act` steps is shown to fail when its subject is wrong: name in the report what was changed for that (for example the
  fixture's report title or the goal's second sentence) and that it was put back
- `chunk-lands` passes three times in a row, and fails with the bar's transition removed, put back afterwards
