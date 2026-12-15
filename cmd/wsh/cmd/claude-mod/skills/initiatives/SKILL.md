---
name: initiatives
description: Use when a task is too big for one run, when tracking multi-part work, or when brainstorming a large initiative — creates and updates Arc initiatives via `wsh effort`.
---

# Initiatives

Big initiatives — a migration, an enablement rollout, a multi-week refactor — are too large for one
Run. An initiative holds the phase list with statuses, owners, and dated note trails, and the
cockpit's briefing surfaces it as a card with an inline chunk tracker.

The CLI calls an initiative an effort: `wsh effort`, the `<effort>` argument, and `effort:<oid>`
addresses all name one.

An initiative can also run autonomously (New initiative's Autonomous approvals, or Hub's Run autonomously):
Arc starts a conductor bound to it, which follows `arc:conductor` from a short kickoff to the final report.
The user can pause and stop it at any time, and continue a stopped or finished one. The conductor owns its chunk
list: an agent of a run on it lists what is left open in the run's report, and Arc refuses its `chunk add`.

## When to create

At design approval (or when a task decomposes into 3+ ordered phases), create one initiative:

```bash
wsh effort create "<title>" --chunk "<phase 1>" --chunk "<phase 2>" [--project X] [--ticket T] [--parent <oid>]
```

Seed chunks from the plan's phase list — one `--chunk` per line is the CLI form of the cockpit's
paste-and-tick list. Ticked lines become `done`; chunks you plan but have not started stay
`pending` (never pre-mark done).

The project defaults to the Arc project holding the current directory; pass `--project` only when
the initiative belongs to another one.

## From a Jira ticket

When the human points you at a ticket (or you were started with Make initiative), read it first:

```bash
wsh jira show <KEY>
```

It prints the summary, status, description, acceptance criteria, attachments and comments, and ends
on the project Arc infers. Where the description or a comment embedded a screenshot it reads
`[image: <file> (attachment <id>)]`; when one matters, save it and open the image:

```bash
wsh jira attachments <KEY> [--only <name|id>] [--out <dir>]
```

It prints each saved path (by default under a new temp directory). When `show` says
`project unsure`, ask the human which project before creating anything. Then:

```bash
wsh effort create "<ticket title>" --ticket <KEY> --project <p> --chunk "<phase 1>" --chunk "<phase 2>"
wsh effort chunk note <oid> "<first chunk label>" --note "Made from <KEY>: <how you planned the chunks>"
```

Plan the chunks from the description and the acceptance criteria, not from the ticket's sub-tasks.
`wsh effort show` on a ticketed initiative prints the ticket line and `read it: wsh jira show <KEY>`;
`wsh jira check` lists your assigned tickets that have no initiative yet.

## When the route is still unclear

An initiative too foggy to name its phases gets a chunk list of decisions first, not build steps:

- **`Decide: <question>`** — one chunk per question you can state precisely now, even if it cannot be
  answered yet. Order it after the decisions it hangs on (`chunk move`).
- **`Fog: <area>`** — one chunk per area you can tell is coming but cannot yet phrase as a question,
  set `deferred` so it still counts as remaining. Do not pre-slice fog into decisions.
- **Resolve one decision per session.** The answer is the done note:
  `wsh effort chunk status <effort> "Decide: ..." done --note "<answer and why>"`. The note trail is
  the decision record; do not copy it elsewhere.
- **A decision waiting on the user is `blocked`** (`--note "needs: <question>"`), so it reaches the
  briefing's attention banner. **Out of scope is `skipped`** with the reason as the note.
- **Graduate fog as answers land:** add the `Decide:` chunks it now yields (`chunk add --at N`), then
  rename or remove the `Fog:` chunk.
- The route is clear when no `Decide:` or `Fog:` chunk is open. Add the build chunks then.

## Command reference

| Command | What it does |
|---|---|
| `wsh effort list [--project P] [--archived]` | initiatives: oid, title, status, done/total, active chunk; archived hidden unless `--archived` |
| `wsh effort show <effort>` | full detail: chunks, statuses, owners, note trails |
| `wsh effort rename <effort> <title>` | retitle |
| `wsh effort project <effort> <project\|"">` | set/clear project |
| `wsh effort ticket <effort> <ticket\|"">` | set/clear ticket |
| `wsh effort status <effort> <active\|paused\|done\|archived>` | initiative-level status |
| `wsh effort unarchive <effort>` | restore an archived initiative to the status it held when archived |
| `wsh effort link <effort> --parent <effort>` / `unlink` | parent link (e.g. sub-migration under the rollout) |
| `wsh effort delete <effort> [--force]` | delete (refuses unless archived or `--force`) |
| `wsh effort advance <effort> [--note "..."]` | active chunk → done; marker moves to the next non-done chunk |
| `wsh effort reopen <effort> <chunk>` | undo an advance (done → active, previous active back to pending) |
| `wsh effort chunk add <effort> "<label>" [--at N] [--owner X]` | add a chunk |
| `wsh effort chunk rename <effort> <chunk> "<label>"` | rename a chunk |
| `wsh effort chunk move <effort> <chunk> <at>` | reorder (1-based target position) |
| `wsh effort chunk remove <effort> <chunk>` | remove a chunk |
| `wsh effort chunk status <effort> <chunk> <pending\|active\|done\|deferred\|blocked\|skipped> [--note "..."]` | set a chunk's status |
| `wsh effort chunk note <effort> <chunk> --note "..."` | append an annotation to the chunk's trail |
| `wsh effort chunk owner <effort> <chunk> <owner\|"">` | set/clear the chunk's owner |
| `wsh effort chunk attach <effort> <chunk> --run <oid> \| --agent <tabid>` | record that a run/agent is working this chunk |
| `wsh effort chunk detach <effort> [chunk] --run <oid> \| --agent <tabid>` | remove a workref |

All read commands accept `--json` for scriptable output. `<effort>` accepts an oid or `effort:<oid>`.
Chunks are always referenced by exact label, never index.

## Ticking conventions

- **Claim a chunk** when you start work on it: `wsh effort chunk attach <effort> "<chunk>" --agent <tabid>`
  (or `--run <oid>` for a run). The cockpit's initiative detail shows who is working where.
- **Tick a chunk `done` only when the work is actually complete** — not when you start, not when you
  think you are close: `wsh effort chunk status <effort> "<chunk>" done --note "..."`.
- **Annotate every significant state change** with `--note` — the note becomes the chunk's dated
  trail entry. Status changes auto-stamp; your notes add the why.
- **Advance** moves the active marker: `wsh effort advance <effort>` — use it at completion
  handoffs, or set the next chunk `active` explicitly.
- **Reopen undoes**: `wsh effort reopen <effort> "<chunk>"` when a done chunk turns out not to be.
- **Blocked is a state, not a note**: `wsh effort chunk status <effort> "<chunk>" blocked --note "why"`.
  The briefing's attention banner folds blocked chunks in, so a stuck initiative stays visible.
- **Skipped shrinks the denominator**: an initiative that finishes by skipping still reads 100%.
- **Archive a finished initiative**: when every chunk is `done` or `skipped`, run
  `wsh effort status <effort> archived` in the same session as the last tick. Nothing archives on its
  own, and a finished initiative left `active` stays on the briefing. `deferred` and `blocked` chunks
  count as remaining, so an initiative that still has one is not finished.
- Run↔chunk links detach automatically when the run's evidence seals; session workrefs detach at
  session end. Nothing auto-ticks — completion is always a deliberate action.

## Statuses

`pending` (not started) · `active` (in progress — one at a time) · `blocked` (needs eyes) ·
`deferred` (parked, counts as remaining) · `done` · `skipped` (not doing it).
