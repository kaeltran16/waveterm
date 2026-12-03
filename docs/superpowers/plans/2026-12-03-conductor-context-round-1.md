# Conductor context: round 1 fix

**Spec:** `docs/superpowers/specs/2026-12-03-conductor-context-design.md`

The final stage failed on one defect: t-4 moved the conductor to the 1h prompt cache and its idle stop to 1h, which
the spec's non-goals exclude and neither the spec nor the plan lists. The change is the owner's own decision, made
during this run after dispatch (relayed to t-4 by `wsh jarvis dag amend`), so it stays. The fix records it where the
reviewers read: a Deviations section in the spec, and a header decision in the plan. No code changes.

### Task 1: Record the 1h conductor cache as a spec deviation
**Depends on:** none
**Files:** `docs/superpowers/specs/2026-12-03-conductor-context-design.md`, `docs/superpowers/plans/2026-12-03-conductor-context.md`

Add a `## Deviations` section at the end of the spec, after "Left to the builder", with one entry:

- **The conductor runs on the 1h prompt cache, and Arc stops an idle conductor after 1h, not 5m.** This changes how
  Arc stops and resumes the conductor, which the non-goals exclude. The owner decided it on 2026-12-03, after the
  first real conductor had lost its 5m cache. Why: a conductor mostly waits on runs, which outlast 5m, so each
  wake re-wrote its whole context at the cache-write rate. A 1h write costs more than a 5m one, but a wake within
  the hour then reads the cache instead. The idle stop moves with the cache, since stopping a conductor whose
  cache is still warm would throw it away. Workers keep the 5m cache and the 5m idle stop. A conductor started
  before the change takes the 1h cache at its next resume or fresh session.

In the plan's header, add decision 11 saying the same in two or three sentences. Also add one sentence to
decision 3: the resume-path compaction still applies, and a resume now comes after the 1h idle stop, when the 1h
cache has also expired.

Change no other wording in either file.

- The spec has a `## Deviations` section listing the 1h conductor cache and the 1h conductor idle stop, the owner's decision and its why.
- The plan's header lists the change as decision 11, and decision 3 no longer assumes the 5m cache.
