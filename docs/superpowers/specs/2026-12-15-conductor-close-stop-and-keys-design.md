# Closing, stopping and continuing a conductor, and the new keys

Settled in the kickoff of the initiative "UX scan 12-15: live-use bugs, flow and consistency". It covers the two
parts of that list that needed a decision before they could be built. The confirmed bugs need no design.

## Why

Closing a conductor has three outcomes today and one dialog that names none of them, so a close reads as ending the
work. The user closes a conductor to save resources, or because it only waits for its next wake. Neither means stop.
Stop exists only at a check-in, and nothing continues an initiative after it. Separately, no key scrolls a long
message, diff or note.

## Goals

- Closing a conductor never looks like ending its initiative, and the initiative itself says what happens next.
- An initiative can be stopped at any time and continued later.
- Everything in the transcript and the pane can be read from the keyboard.

## Not in scope

- A row in the Agent tree for a closed conductor. The initiative carries the status.
- A "Pause and close" button. Pause is already on the initiative.
- Any new key beyond the ones below.

## Closing a conductor

- **At its prompt, a close puts the tab away and the initiative keeps running**, also while a run or a worker of the
  initiative is still going. Why: that is when the user closes one, and a pause would leave landings and wake dates
  unread.
- **An answer from a worker whose conductor is closed is owed to the initiative** and opens a conductor, as a run's
  landing does. Why: otherwise a close with a worker running loses its result.
- **Mid-turn, a close pauses the initiative.** Why: the close cuts the turn off, and Resume is the safe way back.
- **The dialog says which of the two will happen, in one line**: what brings the conductor back (the run, the worker
  or the wake's date), or that the initiative pauses. The server decides which, since it alone knows whether the
  conductor is at rest. Why: a guess in the window could promise the wrong outcome.
- **The initiative shows its status wherever it is listed or opened**: the run it waits on by name, the worker, or the
  next wake with its date. "No wake date set" never shows while a run or worker is live. Why: the user reads the
  status there, not from a tab.
- **Reopen is offered while the tab is closed** and brings back the same session. Why: the new conductor an event opens
  starts fresh, and the user may want the old conversation.

## Stopping and continuing

- **Stop is offered whenever the initiative is in auto or paused**, besides the check-in. Nothing new starts, live runs
  and workers finish, then the conductor writes its report. Why: ending one should not wait for a check-in.
- **A stopped or finished initiative offers Continue.** It returns to auto with the same kickoff file, landing and
  branch, takes an optional line saying what to do next, and runs no second kickoff. Why: the intent is already settled.
- **Resume during the kickoff reopens the same talk**, not a new session. Why: a new one re-reads everything and can
  leave the question with no form.
- **Unblock on a parked chunk takes an answer**, saved as the chunk's newest note and sent with the unblocked line. An
  empty answer is allowed. Why: without it the conductor parks the chunk again.
- **A run's leftovers go to the conductor**, which takes them in or defers them; a run's lead does not add chunks to an
  autonomous initiative. Why: they trip the check-in without anyone having decided to grow the plan.
- **The check-in clears by itself** when the chunk count drops back under its threshold or no open chunk is left. Why:
  it asks whether to go on, and then there is nothing to go on with.

## Needs me

- **An agent stopped at a permission prompt counts as needing the user**, on every surface that counts. Why: it waits
  on the user like any question. Most sessions run in auto or bypass, so this adds little noise.

## Keys

- **PgUp and PgDn scroll a page, Home and End go to the top and bottom**, on the side that has the keyboard, on the
  Agent surface and in the Cockpit zoom. A focused text field keeps its own use of them. Why: they are free everywhere
  and already scroll the note preview in Search.
- **Backspace on a docked question with several parts goes back to the previous part**, outside a text field. Why:
  Backspace already means back in Search.
- **`e` returns the caret to a note with unsaved changes**, as it starts editing from reading.
- **A job's row is a stop for the transcript's cursor, and Enter opens its output.** Killing a job stays on the mouse.
  Why: a kill key one press from the close key is too easy to hit.
- **`/` focuses the Settings search**, and Esc in a search field clears it and leaves, the same on every surface that
  has one.
- **Esc leaves Settings and Setup** for the surface the user came from, as on the other surfaces.
- **A digit on a docked question marks the option and Enter sends it**, as today. The hint says so. Why: the 12-10 key
  rework chose this so a wrong digit can be put right.

## Left to the builder

- The exact wording of the dialog and the status lines, in the words the shared status vocabulary settles on.
- Where Stop and Continue sit among the initiative's controls.
