# Audit fixes A, round 1: a landed board ask reads as landed

**Effort:** effort:0b44392b-967f-497e-8ec1-5111536fba84
**Verify:** `node scripts/verify.mjs ./pkg/remotemode`

One open issue from the run's Task 3, which left it as found-not-fixed.

### Task 1: A board ask that went through never reads as failed
**Files:** `frontend/app/view/boards/boardview.tsx`

In `BoardView`'s `onAsk` (`frontend/app/view/boards/boardview.tsx`, the `onAsk: async (question) =>` handler), the `tryAct("ask the board", ...)` body awaits `RpcApi.BoardAskCommand(...)` and then `loadBoardTalk(ref.channelid, ref.boardid)`. If the ask succeeds but the talk reload throws, the whole call reports false: the person sees a "Couldn't ask the board" toast, and since the run's b2b-R7 fix (`askTextAfter` in `boardtalk.tsx` clears the box only on true) the question also stays in the ask box, though the ask did go through and talk events reload the talk anyway.

Make `onAsk`'s result say only whether the ask itself landed: the flush and `BoardAskCommand` decide the boolean and the "Couldn't ask the board" toast; the talk reload after it must not turn a landed ask into false. A failed reload must still surface, not be swallowed (the file already has `act(what, fn)` for a fire-and-forget action with its own toast). Keep the `askingBoardId` flag behaviour as it is. Least code that closes it; no new helper unless the file lacks one. There is no DOM test env and the logic is two lines of wiring in a component, so no new test is required; `task check:ts` must stay clean.
