# Canvas window without the answers band

## Intent

The canvas window opened from a brainstorm question shows a band of answers over the mockup: each answer's
label, the judge's pick mark, its description, its pros and cons and a Pick button. The pros and cons make the
band fill up to 40% of the window, cut the second answer off below the fold and leave the mockup half the
height. The window is for looking at mockups; the answers are weighed and chosen in the brainstorm pane, which
already shows all of that. So the band goes.

## Goals

- The mockup gets the window's full height under the toolbar, however the window is opened.
- Choosing an answer happens in one place: the brainstorm pane.

## Non-goals

- No change to the brainstorm pane's question view: its answer rows keep their pros, cons, pick mark and Pick.
- No change to the window's tabs, their labels or the keys that switch them.

## Anti-goals

- The band's content moved somewhere else in the window (a rail, a bar, a popover, a toolbar button): the
  point is that the window carries none of it.

## Decisions

- **No band, in any scope.** No answers band on a question's tabs, no "This mockup applies to every answer"
  line on an Every answer tab, and no part title and gist when the window opens from a part. The window is the
  toolbar (the question or canvas name, the tabs, Mark, Open in browser, close) and the mockup. Why: the tabs
  already name each answer or part, and every line of band text costs the mockup height.
- **No pros and cons in the window.** Why: they were the band's bulk, and the question shows them.
- **No Pick in the window.** An answer is chosen in the brainstorm pane. Why: one place to choose, beside the
  reasons; the window is for looking.
- **No judge's pick mark in the window**, not moved onto a tab either. Why: with no Pick there is nothing for it
  to steer, and the question shows it beside the answer.

## Left to the builder

- Remove the band and the code only it uses, with its tests, rather than leave it unused.
- The band's presence also marks a canvas as a brainstorm's, which hides Build this… on it in the window (the
  brainstorm owns the run launch). Keep that behaviour, decided by the same canvas match the band used.
- An answer tab keeps the numbers of the answers it shows, so the digit keys and o find an answer's tab as they
  do now.
- Update the six UI scenario files that check the band (the brainstorm, builder, working, motion-lens and the two
  workspace brainstorm ones) to the window without it; a step that picked through the band picks in the
  brainstorm pane instead. Name a scenario step that shows a question's window with the mockup directly under
  the toolbar.
