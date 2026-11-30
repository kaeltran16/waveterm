# Session tab batch 2: turn skills and MCP servers on and off

## Intent

The Session tab shows a Claude agent's skills and MCP servers read-only; changing one still means flipping to the
terminal's /skills or /mcp dialog. Managing skills and MCP servers is the part of those dialogs that matters, so the
tab gains switches that turn a skill or an MCP server on and off without leaving the Rendered view.

## Goals

- Turn a skill on or off for this project, or off (and back on) in every project, from the Skills section.
- Turn an MCP server on or off for this project from the MCP section.
- The rows always show what the session holds after a change, not what was clicked.

## Non-goals

- /config is not ported; it keeps flipping to the terminal. It is rarely needed (one use in the last month).
- No other MCP management (reconnect, sign-in, adding or removing servers): Open in terminal stays for that.
- pi agents: the Session tab stays Claude-only.

## Anti-goals

- A toggle that disagrees with what /skills or /mcp shows in the terminal afterwards.
- A change written over the other keys of a settings file, or racing the files Claude itself keeps rewriting.

## Constraints

- A skill toggle has no command form in Claude Code; /skills keeps `skillOverrides` (`on` | `off` |
  `user-invocable-only`) in the project's local settings. A write there reaches a running session within about 3 s
  (probed on 2.1.332: the skill turned off and its tokens left the context). A `skillOverrides` entry in the user
  settings reaches a running session the same way (probed).
- The mod cannot write settings: its API has no settings write, and Claude Code's security policy refuses a mod's write
  that names a Claude settings file.
- Claude Code has `/mcp enable <server>` and `/mcp disable <server>`, which apply live, are per project even for a
  user-scope server, and are kept.
- The global Claude config file is rewritten by every running Claude process, so Arc must not edit it.

## Approach

- **MCP:** the cockpit asks the session's Arc mod, over the control stream it already reads for measure requests, to
  run Claude's own `/mcp enable|disable <server>`. The message is run at once, like a measure request, never held
  behind a turn, and is never submitted as a prompt if the command is refused. Why: Claude then changes its own config,
  the way the terminal does, with no write race.
- **Skills:** wavesrv writes `skillOverrides` itself, merging the one key into the settings file and keeping every
  other key. Why: the only path that exists, and probed live.

## Decisions

- **Where a skill toggle applies.** The switch writes the project's local settings, as /skills does. A second action on
  the row turns the skill off in every project through the user settings, and back on there, and also removes this
  project's own entry for that skill, so the row changes in the session being looked at. Other projects that set the
  skill themselves keep their entry, since the project's setting wins over the user one as Claude merges them; the row
  says which scope set its state. The project is the session's own working directory.
- **Where an MCP toggle applies.** Per project and kept, because that is what `/mcp enable|disable` does.
- **The controls.** Each Skills and MCP row gets an on/off switch; each skill row also gets the every-project action. A
  skill in `user-invocable-only` shows that state, and its switch turns it fully on or off. After a toggle the tab asks
  for a fresh snapshot and the row reads pending until it lands, then shows the session's state.
- **When a toggle cannot land.** A failed settings write or a refused `/mcp` command shows its reason on the row, which
  stays at the session's state. A session whose mod has no open stream has every switch disabled with the reason, skill
  switches included, since no snapshot could confirm a change; Open in terminal still works. If Claude cannot run `/mcp`
  while a turn is running, the mod refuses at once and the row says to try again when the turn ends; nothing is queued.

## Left to the builder

- Probe first: whether the mod's command call runs `/mcp disable <server>` while a turn is in progress.
- Where the every-project action sits on the row.
- How the settings files are merged and written without losing other keys or a concurrent edit.
- The shape of the new control-stream message and of the skill-write command.
- The test cases.
