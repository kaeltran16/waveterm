# Every live agent on the phone

## Intent

Remote mode lets the owner reach any live agent from the phone, without having prepared that agent before
leaving the desk. An agent the owner forgot to hand over must not be out of reach until they are back.

The work has three pieces:

1. The phone lists every live agent, grouped by project, and can drive any of them. Hand-over is removed.
2. An autonomous initiative's check-in can be answered from the phone.
3. The phone draws transcripts the way the desk's Rendered view does.

## Goals

- With remote mode on, every eligible agent is on the phone's list and can be driven, with no step per agent.
- What waits on the owner shows inside the row of the agent it belongs to, and can be answered there.
- An initiative stopped at its check-in does not sit idle until the owner is back at the desk.
- A transcript on the phone has the same steps, titles and fold summaries as the same transcript in Rendered.

## Non-goals

- Acting on runs (releasing a held land, rerunning a Final, unblocking) or starting a run or agent from the phone.
- Reviewing or merging an initiative's branch from the phone.
- Brainstorm questions, run pages, usage, or workers nested under their parent on the phone.
- Diffs, file contents or opening files on the phone.
- New pushes for permission prompts or finished turns.
- Turning remote mode on from the phone.
- A per-agent or per-project way to keep an agent off the phone.

## Anti-goals

- The main backend listener, its auth key, or any command beyond the few the phone needs being reachable from off
  the machine.
- Arc holding a Cloudflare API token.
- The page staying reachable while remote mode is off.
- Text from the phone landing in a bare shell because the agent in that terminal had exited.

## Constraints

- The existing locks stand: Cloudflare Access, Arc's own check of the Access token and owner email on every request,
  and the origin and content-type checks on every write.
- The phone page stays plain JavaScript and CSS embedded in the backend. Cockpit code it shares arrives as committed
  bundles, so the backend builds in a fresh tree with no frontend build.

## The agent list

- **Who is listed.** Every live claude or pi session in a terminal that is not a run worker. Orchestrator leads and
  conductors are included. This is the same reach the owner has by typing at the desk.
- **Workers that an agent or a conductor started** are live agents too. Each gets its own row in its project, not nested
  under its parent.
- **Eligibility is checked again on every send, stop, approve and deny.** An agent can exit to its shell between the
  list being drawn and the press. An agent that fails the check for a moment keeps its place on the list for a short
  grace period, and presses on it are refused meanwhile, because live sessions have been seen to drop out briefly.
- **Grouping.** Agents are grouped by project: the agent's channel name, else the name of its working folder.
- **Order.** Projects with something waiting on the owner come first, longest wait first, then the rest by most recent
  activity. Within a project: waiting, then working, then idle. A waiting agent is then never below quiet projects.
- **No separate questions section.** An agent that asks a question shows it inside its row with a way to answer. One
  stopped on a Claude permission prompt shows the command with Approve and Deny. Each agent appears once.
- **What counts as a question for the owner** is the cockpit's own waiting list. A question a worker put to its lead
  is the lead's, and does not show on the phone as waiting on the owner.
- **A question from an agent that is not listed** (a run worker, or another harness) still gets a row in its project,
  with the question and a way to answer, but no chat. Every question the cockpit shows as waiting on the owner can be
  answered from the phone.
- **Everything else that waits at the desk** (held, blocked and unverified runs, branch reviews, held merges and the
  like) stays read-only in its own section after the projects.

## Driving an agent

- Tapping a row opens that agent's chat: its transcript, a box to send the next prompt, Stop, and Approve or Deny on a
  permission prompt.
- Approve on a plan picks "Yes, manually approve edits". A tap on the phone never puts an agent in auto mode, because
  that gives it more freedom than the owner was asked about.
- When the agent exits or its tab closes while its chat is open, the chat says so and offers the way back to the list.
- Tapping a push opens the list, where the waiting agent is among the waiting ones, above the quiet ones.

## Hand-over is removed

- The Hand to phone button in the agent header, its keyboard shortcut, the hand and take-back commands, the phone's
  Take back, and the record of handed-over agents all go. Two ways to reach the same agent would be one too many.
- The remote switch is the only thing that turns remote mode on: the cockpit's control or the command line. Either of
  those, or the phone's own button, turns it off, which closes the page for every agent at once.

## Initiative check-ins

- When an autonomous initiative stops at its check-in, its conductor's row shows the check-in line with **Keep going**
  and **Stop**. Nothing new starts in the initiative until the owner answers, and typing to the conductor cannot
  answer it.
- An initiative that finished on main shows **Acknowledge** in the same place.
- These are the same owner actions the desk offers, with the same effect. The phone gets these three and no other
  initiative action.
- **An initiative with no live conductor** still gets a row in its project, with the same buttons and no chat. Arc
  stops idle conductors, so a check-in can outlive the session that led to it. Answering starts a new conductor where
  the desk's action would.
- An action that no longer applies, because it was taken at the desk meanwhile, says so and refreshes the list.

## Transcripts

- The phone's chat draws steps grouped into folds with their summaries, thoughts, slash commands and skills, subagent
  steps, `!` shell cards, queued messages, interrupts, compactions and notices.
- The desk's transcript layout model, which decides the grouping, titles and fold summaries, is bundled into the phone
  page like the transcript parsers, with a test that fails when the bundle is stale. Desk and phone then lay out a
  transcript identically.
- The phone draws that layout in its own JavaScript and CSS, styled after Rendered with the shared color and font
  tokens. Bundling the desk's React timeline would bring most of the cockpit's frontend and its stores with it.
- A command step opens to its output, so the owner can see why something failed before sending the next prompt. Edits,
  file reads and searches stay one line, which keeps diffs and file contents off the phone.
- A subagent step expands in place to what the agent's own transcript says about it: its line and outcome.
- A pasted image shows as a named chip, because the phone's listener serves no local files.
- Context menus, copy toasts, and opening files or subagent views stay at the desk.

## Pushes

The phone buzzes for agent questions and for items waiting at the desk, initiative check-ins included. Permission
prompts are rare and get no push.

## Left to the builder

- How the list stays fresh: polling or a stream.
- The one-line summary each row shows, and whether long-idle agents collapse.
- The word a push uses for an initiative check-in.
- Separating the layout model from the one desk dependency that keeps it from bundling cleanly.
- How the phone's drawing is kept in step as Rendered changes.
- Updating the phone guide and the keyboard shortcut list, and deleting the hand-over tests and scenario steps with the
  code they cover.
