# Audit fixes N2, round 2: keep held prompts ahead of a text arriving at turn end

**Effort:** effort:0b44392b-967f-497e-8ec1-5111536fba84
**Verify:** `node scripts/verify.mjs ./cmd/wsh/cmd`
**Check:** `task check:claudemod`

Round 2 of the N2 audit-fix run. The final review on the merged round 1 (68a5e21ae) found that round 1's a5-R5 fix reopened the held-queue ordering window. This round closes that window and nothing else.

### Task 1: A text arriving between turn.complete and the deferred sendHeld waits behind the held prompts
**Chunk:** low a5-R5: a turn's cache-miss notice is lost or lands on the next turn when held prompts go out at turn end
**Files:** `claude/arc-mod/hooks/register.ts`, `cmd/wsh/cmd/claude-mod/hooks/register.ts`

Read the kickoff file first and weigh every call against it: `C:\Users\kael02\IdeaProjects\obsidian_vault\efforts\0b44392b-967f-497e-8ec1-5111536fba84-kickoff.md` (done line, non-goals, failure criteria). Edit the source under `claude/`, never the copy: run `task sync:claudemod` and commit the regenerated copy with it.

The defect, in `claude/arc-mod/hooks/register.ts`:
- Round 1 changed the `turn.complete` handler to `isTurnOpen = false;` followed by `void reportCacheMiss($).then(() => sendHeld($));`, so held prompts go out only after the cache-miss notice lands.
- Before that change, `sendHeld` ran synchronously right after `isTurnOpen = false`. Its `nextAction` set `queue.isOut` before any await, so `onControl`'s `if (isHeld(msg, isTurnOpen || queue.isOut))` (under the comment "a text that arrives while the turn's end is still sending waits behind what it sends") kept a newly arriving mid-turn text behind the held ones.
- Now, while `reportCacheMiss` runs (a `session.id` read, a `wsh transcript-tail` spawn, maybe a `wsh notify` spawn), both `isTurnOpen` and `queue.isOut` are false. A text arriving in that window, such as an orchestrator wake or a `wsh agents send`, is delivered at once, ahead of the held texts. Then either its turn.start makes `sendHeld` return, so the held texts go a whole turn late and out of order, or both are submitted concurrently. Its row also resets the miss before the notice lands, which is a5-R5 again.

What to build: keep a text arriving in that window behind the queue, without making the turn's end wait for the transcript read again. The reviewer's suggestion is a module-level flag set in `turn.complete` (main loop only, beside `isTurnOpen = false`), cleared just before the deferred `sendHeld` runs, and ORed into `onControl`'s hold condition. You decide the design, and record the call in your report. Constraints:
- Do not hold a text when the deferred `sendHeld` will send nothing. While `isStopping` is set, `sendHeld` returns at once, and a text arriving after the person's Stop must still go through `deliver` and `typeDropped` as it does today, so it is not stranded until a later turn's end.
- The flag must clear on every path, including a `reportCacheMiss` rejection (it catches its own errors today, but do not depend on that) and a `session.start` that replaces `queue` in the window.
- Keep `sendHeld` deferred until after `reportCacheMiss`, which is round 1's a5-R5 fix. The review passed it apart from this window.
- Keep it in proportion: a few lines in `register.ts`. No new module and no change to `control-core.ts`.

This is a timing fix in `register.ts`, which has no test seam. Per AGENTS.md it gets no test. If you move the decision into a pure function in a `*-core.ts`, that function gets a vitest case and its copy is synced.

Acceptance:
- A main-loop text reaching `onControl` after `turn.complete` and before the deferred `sendHeld` is held, and goes out after the texts held before it, in order.
- After a Stop, a text in that window still reaches `deliver` and the dropped-prompt path.
- `task check:claudemod` and Verify pass, and `cmd/wsh/cmd/claude-mod/hooks/register.ts` is byte-identical to its source.
