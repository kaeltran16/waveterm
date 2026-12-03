# Every live agent on the phone, fix round 2

**Spec:** `docs/superpowers/specs/2026-12-03-remote-mode-rethink-design.md`

### Task 1: An initiative's first start cannot be doubled
**Depends on:** none
**Files:** `pkg/wshrpc/wshserver/wshserver_effortauto.go`, `pkg/wshrpc/wshserver/wshserver_effortauto_test.go`, `pkg/wshrpc/wshserver/wshserver_effort.go`

**What to build:** `launchConductor` records an initiative's first conductor only after it has started, and does not
take `restartLock`. Until then the initiative is in kickoff with no conductor, which reads as a closed one, so Pause then
Resume pressed in that time starts a second conductor. The first start now takes the same lock as a restart.

Decision: the initiative is already autonomous, and so can be paused and resumed, before `launchConductor` gets the lock.
Once it has the lock it reads the initiative again, and starts nothing when a live conductor is already recorded: that
one is the initiative's, and the launch succeeds with it.

**Acceptance:**
- Pause then Resume pressed while the first conductor is starting leave exactly one conductor started and recorded, and
  the initiative back in kickoff. The test fails without the change
- a Resume that starts the conductor before the first launch gets the lock also leaves exactly one
- a first conductor that cannot start still leaves an ordinary initiative, for a new initiative and an existing one
