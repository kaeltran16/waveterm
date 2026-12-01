---
name: cockpit
description: Use when the user asks to be shown something in the Arc cockpit (a run, an agent terminal, a record, a memory note, a surface), read what they're looking at, or run a cockpit action for them — via `wsh ui`; or to put or show something on a board or whiteboard — via `wsh board draw`.
---

# Driving the Arc cockpit

You run inside Arc. `wsh ui` lets you see and steer the cockpit the user is looking at.

- `wsh ui state` — JSON: current surface, `busy`, `selection` (addresses), and the `actions` available now.
- `wsh ui reveal <address>` — take the user to an entity. Addresses: `run:<id>`, `channel:<id>`,
  `dag:<oid>[#<taskId>]` (a run's task graph, on one task when named), `agent:<tabId>`, `task:<id>`, `memnote:<id>`, `effort:<id>`,
  `surface:<cockpit|jarvis|agent|code|files|sessions|usage|setup|settings>`.
  Your own terminal is `agent:$WAVETERM_TABID`. Files: use `wsh view <path>` instead.
  A `memnote:` has no surface: it shows in the avatar popup and leaves the user where they are.
- `wsh ui actions` — the actions available right now (they depend on the surface and selection).
- `wsh ui do <action-id>` — run one, exactly as if the user pressed its key.

Rules:
- Read `state` before `do`: actions act on the current selection, so `reveal` the target first.
- `reveal` only when the user asks to see something: it moves them off the surface they are working on.
  Otherwise name the entity in your reply. Only `do` what they asked for.
- "the user is busy" means they are typing or in a dialog — wait and retry; never loop tightly.
- "waiting on the user's confirmation" means they must approve it; check `state` later, don't re-issue.
- Closing sessions and answering asks are not available here (use `wsh ask` for your own questions).
- Every successful call shows the user a toast naming you, so keep calls purposeful.

## Boards

When the user asks you to put something on a board, run
`wsh board draw --board "<name>" --context "<briefing>" --ask "<question>"`. Write the briefing yourself: what the
user asked, the facts, and the files involved. A separate drawer answers on that board and the user carries on the
talk on Boards; you draw nothing yourself. Never draw unasked.

A board you create, or draw on while it has no agent, is tied to you and opens in your workspace. A board already
tied to another agent stays tied to them and opens in their workspace; your request is still drawn. Only the first
request carries `--context`; once the board exists, a later request is one line: `wsh board draw --board "<name>" --ask "<what to change>"`.

A message that starts with `[From board "<name>" ...]` is the user's own question from that board, typed to you
by Arc: answer it in words, here. Draw again only when your answer changes the picture.
