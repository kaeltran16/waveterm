# Claude Code mods and Arc's skills

How the Claude Code mods and Arc's own skills travel from this repo into every agent launch. In all cases
the repo folder named below is the source; the build and launch overwrite every copy.

## The two mods

`task sync:claudemod` (run by every dev and backend build) copies each mod, minus tests, into
`cmd/wsh/cmd/`, where `wsh` embeds it. `wsh install-agent-hooks` writes it to `~/.arc/<name>` and lists
that folder in `env.CLAUDE_CODE_PLUGIN_DIRS` of `~/.claude/settings.json`, so every claude launch loads it.

| Source | Embed | Installed to | Role |
| --- | --- | --- | --- |
| `claude/arc-mod/` | `claude-mod` | `~/.arc/claude-mod` | The arc mod. Pure logic in `hooks/*-core.ts`, tested by vitest. Check with `claude plugin validate claude/arc-mod`. |
| `claude/arc-view-mod/` | `claude-view-mod` | `~/.arc/claude-view-mod` | Draws the transcript rows of prompts the arc mod submits. |

- **arc-view-mod must stay its own plugin:** Claude Code never runs a plugin's `ui.render` hook on a row
  that plugin raised. `claude plugin test` does not apply that rule, so judge a drawn row in a live session.
- **pi's judge, mention, cache and guard extensions run the arc mod's own cores:** `wsh install-agent-hooks`
  (`installPiCoreFolder`) writes each `hooks/<name>-core.ts` from the `claude-mod` embed into
  `~/.pi/agent/extensions/waveterm-<name>/`, beside `pi/extensions/waveterm-<name>.ts` as `index.ts`. Keep those
  cores free of imports, since pi loads them as they are.
- **Removing a mod:** add its embed name to `retiredClaudeMods` (`cmd/wsh/cmd/wshcmd-installhooks.go`), or
  its `CLAUDE_CODE_PLUGIN_DIRS` entry reads as the user's own and keeps loading the last installed copy.

## Arc's skills

Arc's own skills live in `skills/` (brainstorm, cockpit, conductor, design, initiatives, notes, plan, runs,
writing-plans), embedded into `wavesrv` by `skills/skills.go`. Every agent-sync apply (each agent launch)
seeds them into the vault's skills root, which then projects them into each harness's skills dir, except Claude Code's:
`task sync:claudemod` also copies them into the arc mod, so Claude Code lists them as `arc:<skill>` and
agent-sync keeps them out of `~/.claude/skills`.

- A skill's `.arc/` delta directory in the vault is kept, but does not reach the plugin copies.
- **Renaming a shipped skill:** add the old name to `retiredShipped` (`pkg/agentsync/skills.go`), since
  nothing else marks a vault copy as Arc's.
- `pi/skills/arc-dev` and `pi/prompts/arc-review.md` stay in `pi/`: `task sync:piartifacts` copies them into
  `cmd/wsh/cmd/`, and `wsh install-agent-hooks` writes them every launch to `~/.pi/agent/skills/arc-dev/SKILL.md`
  and `~/.pi/agent/prompts/arc-review.md`, where pi loads loose skills and prompts. Arc adds no pi package (it
  removes the repo-root one an older Arc added), so pi reaches Arc's own skills only when its settings'
  `skills` names the vault.
