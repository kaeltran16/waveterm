# Retire the Jarvis volunteer voice

## Intent

Jarvis's volunteer voice is a background check that asks a cheap model, hourly and whenever a run is created
or reaches rest, whether something is worth saying unprompted, and if so has the pet say it in a bubble. From
2026-12-10 to 2026-12-14 it made 166 attempts and spoke zero times (108 rate-limited, 58 judge-declined), while
each judged attempt cost a model call. Retire it: Jarvis should carry less, not do more, until usage shows a gap.

## Goals

- No volunteer model calls, triggers or sweep remain in the backend.
- No frontend code remains whose only purpose is receiving or showing volunteered lines.
- Everything else Jarvis shows keeps working unchanged.

## Non-goals

- No replacement voice, rule-based or otherwise.
- No change to run capture, continuity narratives, records, attribution, Hub or the pet's other inputs.
- No record lifecycle or archiving work.

## Anti-goals

- Breaking the pet's resume narrative or notifies, which share the voice seam with volunteered lines.
- Breaking Hub's graph, which reads attribution edges.

## Decisions

- **Remove the volunteer package whole**, with its four producers (connection, loose end, ledger, memory
  check), its rate gate and its judge. Why: none of them produced an utterance in the measured window, and a
  partial keep would still need the judge.
- **Remove what starts it:** the run-created and run-rest triggers in the run server and the hourly loose-end
  sweep started at server boot. Why: they exist only to feed the package.
- **Remove the `jarvis:volunteer` event and its payload type**, regenerating bindings. Why: no producer is left.
- **Remove the frontend pieces that only serve volunteered lines:** the pet's volunteer source and its backlog
  fetch, and the volunteered kinds and their labels. Why: dead once the event is gone.
- **Remove the whole decision-anchor path:** the decision-log flash, the pending decision anchor, the anchor
  carried on record targets, addresses and pet events, the record peek's anchored opening, the
  `wsh ui reveal --anchor` flag and its RPC field (bindings regenerated), and the already-unused Relevant
  decisions view. Why: volunteered lines were its only real user; the flag is undocumented and no agent has ever
  run it, and keeping it without the flash would make it a silent no-op. An agent passing `--anchor` now gets an
  unknown-flag error.
- **Keep the pet voice seam**, continuity, capture and attribution. Why: the seam still carries the launch
  resume narrative and notifies; Hub reads records and the graph reads attribution.
- **Waiting memory-check changes show only on the Setup surface's memory section**, with no new notice. Why:
  the voice was their only announcer and it has been silent, so this matches what the user has in practice.
- **Settings text that names the volunteer judge** (the headless runtime and its model descriptions) drops the
  mention. Why: it would describe a consumer that no longer exists.

## Left to the builder

- Delete the voice's own tests and any dev fixture or CDP seam that only fed volunteered lines, keeping the
  seam's other inputs working.
- Update the architecture map's Jarvis line.
- Add a `docs/deferred.md` entry with the recovery command for the removed code.
- Older specs that describe the voice stay as history.
