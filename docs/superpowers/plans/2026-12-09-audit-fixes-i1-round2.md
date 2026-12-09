# Audit fixes I1, round 2

Two defects the first round's workers found in code it changed and left open. Unit tests only, as in round 1.

### Task 1: A conductor started for an owed line never overwrites a replacement
**Depends on:** none
**Files:** `pkg/wshrpc/wshserver/wshserver_effortauto.go`, `pkg/wshrpc/wshserver/wshserver_effortauto_test.go`, `pkg/conductor/conductor.go`

`actOnAutonomy` starts a new conductor for a press that owes a line to a closed one, then records it through
`applyAutonomy`'s `then` hook without checking that the record still names the closed conductor. `replaceLocked`
(pkg/conductor/deliver.go) does not take `startLock`, so a replaceable record (closed at rest, auto or usage) can
get its replacement during this spawn, and the press then overwrites it: two conductors, one fed by nothing. This
is the same unguarded write round 1 closed for `reopenAutonomy` (b4-R3).

- Let `then` refuse the write: make it `func(*waveobj.Effort) error`, an error aborting the `effortstore.Update`.
  Every caller that passes a hook returns nil except `actOnAutonomy`.
- `actOnAutonomy`'s hook refuses with `effortauto.ErrState` when `s.Autonomy.Conductor` differs from the
  conductor it read, and then closes the tab it started (`closeConductorTab`, logging a close failure), exactly as
  `reopenAutonomy` does. The press's own action is not applied, and the error says the initiative got another
  conductor meanwhile.
- Correct the comment on `conductor.Post` in pkg/conductor/conductor.go: owed lines are no longer all
  `initiative:` lines (round 1 made `brainstorm: approved` one). Comment only.

Acceptance: a test beside `TestAnAnswerToAClosedConductorStartsANewOne`, modelled on
`TestReopenLeavesAReplacementStartedMeanwhile`, where the record's Conductor changes while `startConductor` runs: it returns an
`ErrState` error, the stored Conductor is the replacement, and the started tab is closed.
`node scripts/verify.mjs ./pkg/wshrpc/...` passes.

### Task 2: Go to it reports a reopened conductor that is slow to list instead of calling it ended
**Depends on:** none
**Files:** `frontend/app/view/jarvis/autonomyband.tsx`

Go to it on a closed conductor reopens it, then waits up to `REOPEN_LISTED_TIMEOUT_MS` (15 s) for the new tab to be
listed (`whenListed`). On timeout `whenListed` resolves anyway, so `openAfter` opens the tab and `loadAgent`
(openref.ts) answers "That agent session has ended" for a session that was just reopened.

- On timeout `whenListed` rejects with an error saying the reopened conductor has not reported yet and to try Go
  to it again shortly. `openAfter` already throws a failed wait on, and `send` reports it, so nothing opens.
- An open the user makes during the wait still supersedes it, as round 1 built.

Acceptance: a timing path in a `.tsx` component, so no new test (repo rule: a timing fix gets no unit test).
The Check passes, and existing `frontend/app/view/jarvis` vitest files pass.
