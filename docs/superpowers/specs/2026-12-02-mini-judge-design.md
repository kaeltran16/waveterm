# /judge: a quick check of an agent's reasoning

## Intent

When an agent proposes an approach partway through a session, the user wants an independent check of its reasoning
before acting on it. Today the only check is the brainstorm judge, which comes with the whole brainstorm flow: an
interview, parts, a spec and a builder check. Twice now the user opened a brainstorm only to ask "is this approach
valid?", and got a design board they did not want.

`/judge` is that check on its own: one command, one fresh judge, one verdict shown in the agent view.

## Goals

- A second opinion on the agent's latest proposal, started with one command, while the user keeps working.
- A judge that forms its own view of the problem before it sees the agent's proposal, so it does not inherit the
  agent's framing.
- A verdict that checks the facts the proposal stands on, not only which option wins: the brainstorm judge's measured
  value was catching wrong claims.
- A verdict read inside the agent view, not a document opened elsewhere.

## Non-goals

- No chat with the judge and no back-and-forth relay between judge and agent. Past sessions show only one-round
  "judge this" relays.
- No judging of every ask an agent raises: the user already takes the recommended answer about three times in four.
- No pi support in the first version. All the checks so far were in Claude sessions.
- No change to the brainstorm judge.

## Anti-goals

- The agent reacting to the verdict before the user has read it. The agent only gets the verdict when the user sends
  it.
- A judge whose "own pick" is really the agent's summary of the problem, restated.
- A markdown file the user has to open and read beside the transcript.

## Decisions

**Trigger.** The user types `/judge` in a Claude session running in Arc, optionally followed by a line: the problem
in their words, or where it lives (an initiative, a spec, a table). The arc mod handles the command, replies that the
judge started, and the session carries on. One command keeps it as light as asking the agent a question.

**The judge session.** Each `/judge` starts a fresh Opus session, launched and watched by Arc the same way as the
brainstorm judge and the builder check, and counted under its own usage role. This reuses a lifecycle that already
works: the brainstorm judge's runs take about a minute. One judge runs at a time per agent: a `/judge` typed while one is still
reading says so in the session and starts nothing.

**What the judge reads first.** Arc cuts the session's transcript to the user's turns and the agent's tool calls with
their results, drops the agent's own prose, and appends the line typed after `/judge`. The judge writes its own pick
from that and the repo before it reads anything else. The problem usually lives in the data the agent gathered, not
in what the user typed, and dropping the agent's prose keeps its framing out.

What counts as the agent's framing, and is dropped: its prose, the options of the questions it asked, the content it
wrote with Write and Edit (the path stays), and skill bodies injected into the session. Subagent results stay, as data
the agent gathered. A compaction summary stays, labelled as the agent's summary, because after a compaction it may be
the only statement of the problem.

**The judged message.** The proposal is the text that ended the agent's last finished turn, or the question that turn
ended on. A `/judge` typed while the agent is mid-turn judges that message, never a half-written turn.

**How much transcript.** The cut runs from the session's last compaction (or its start) to the agent's last message.
When it would not fit the judge's context, the oldest tool results go first, because the newest measurements are
what the proposal stands on.

**Two phases.** Arc gives the judge only the cut and the user's line at first. Once the judge's pick lands as a file,
Arc sends the proposal as a second message in the same session. The judge cannot read ahead to a proposal it was
never given, and the pick landing is the signal the Judge tab's steps follow.

**The audit.** In the second phase, the judge reads the judged message as the proposal and checks it: each claim
the proposal stands on, re-checked against the code and data, and the strongest alternative the proposal rejected,
argued for once.

**The verdict.** Structured data that Arc draws, in this order:
- a chip (agrees, partly, disagrees) and one sentence saying why, with a link back to the message it judged;
- the actions Send to agent and Judge again, with a note saying whether the agent has seen it;
- the judge's edits to the proposal, tagged same or different direction: the proposal's steps in order, each kept,
  changed or dropped with a one-line note, then the steps the judge adds, under a diff count (`+3 −1 ~2`, or "no
  edits"). Each step holds the claims it stands on, wrong first, then unverified, then held, each with its evidence;
  a step with a doubt opens by default;
- the claims under the whole proposal, in the same order;
- the strongest rejected alternative, argued for;
- the judge's own pick, folded to its lead.

Doubts come first because they are what the user acts on.

**Where it shows.** In the Rendered view, the verdict shows in a Judge tab in the workspace pane first. While another
pane tab is selected, the transcript card after `/judge` shows the full verdict instead; with the Judge tab on screen,
that card is one row. This is how the Brainstorm board and its card already behave, so the user meets one pattern.

Each `/judge` keeps its own card at the point in the transcript where it was typed, which Arc records when the command
runs, since a mod-handled command may never reach the transcript itself. An older card folds to one row, and the Judge
tab shows the newest verdict. Verdicts are kept on disk, so they survive a reload and an Arc restart.

**While it works.** The Judge tab appears when `/judge` starts. It names the message being judged and shows the
judge's two steps (forming its own pick from the turns and tool output, then checking the proposal and its claims) with
a clock. The transcript card is one row naming the current step.

**When it lands.** The Judge tab shows the verdict. If the user is reading another pane tab at that moment, Arc does
not switch it: the Judge tab gets a dot and the transcript card shows the full verdict. Taking the user off what they
are reading costs more than one glance down.

**Sending it to the agent.** Send to agent delivers the verdict to the agent as a message. Until then the agent never
sees it. The user settles any dispute between the judge and the agent. A verdict that lands while the agent shows
Rendered is staged on its message box as a chip, and the next message the user types carries it, the text first and
the verdict after, as one message; the tab's action then reads Send now. A slash command, a ! bash line or a routed
answer never carries it, and the chip's remove unstages it. The Terminal view has no box, so it never stages.

**Pushing back.** `/judge again <line>` starts a fresh judge with the earlier verdict and the user's line verbatim,
as the brainstorm judge's rerun does. A bare request for another look is no reason to change the verdict; only a fact
the judge finds or a reason the user gives is. Judge again on the verdict does the same with no line. Both re-judge
the same message with the same cut; a later `/judge` judges the agent's newest message.

**Terminal view.** Terminal view has no transcript card or pane beside the terminal, so the Judge view opens where
the Brainstorm board opens in that view, with the same toggle back to the terminal. Rendered is the default view, so
this path matters less.

## Prototype

The canvas `mini-judge` holds the three states: the verdict landed in the Judge tab, another tab selected with the
full card in the transcript, and the judge at work. Its verdict is a sample on a real SIEM proposal; which claims it
marks held or unverified is illustrative.

## Left to the builder

- The judge prompt's wording.
- The token budget for the transcript cut and how tool results are trimmed within it.
- The verdict file's exact shape.
- The usage role's name.
- How the mod command reaches the backend.
