# stub-claude

A stand-in for the `claude` CLI, so a scenario can drive real agent tabs without tokens or a model.
`final-verify.mjs --stub-claude` builds it into the app's throwaway store as `claude.exe` and puts it first on that
app's PATH. Nothing else builds or starts it. Windows only, like the app.

It is an interactive session in its terminal:

- **Sessions:** `--session-id` names a new one, `--resume` takes an existing one up and ends with an error when there is
  none. The transcript is `$CLAUDE_CONFIG_DIR/projects/<folder>/<session>.jsonl`, in claude's record format. Without
  `CLAUDE_CONFIG_DIR` it does not start, so it never writes in the real `~/.claude`.
- **Turns:** it reports `UserPromptSubmit`, `PreToolUse`, `PostToolUse` or `PostToolUseFailure`, `Stop`, and a resume's
  `SessionStart`, through `wsh agent-hook`, as the hooks Arc installs do. The answer is written after `Stop`, as claude's
  is.
- **Messages:** the launch prompt, then whatever is typed or pasted before an Enter. A message that comes during a turn
  runs as the next one.

What it does with a message, in this order:

| The message holds | It does |
|---|---|
| ``Wait until the file `<path>` exists`` | waits for the file, and answers with what it holds |
| a ` ```bash ` fenced block | runs it as one bash script (Git Bash), for up to Claude's 10-minute maximum; a failure is recorded with `Exit code <n>` |
| another fenced block with lines that start with `wsh ` | runs each of those lines, and no other |
| `read its answer with wsh agents read <tab>` (Arc's worker notice) | runs that read |
| a call whose output names `` `wsh job wait <id>` `` | runs that wait next, in the same turn, for up to 5 minutes (as the Arc mod raises a lone wait) |
| ``answer with exactly `<text>` `` | answers with that text |
| none of these | answers `Noted.` |

Write a scenario's messages as instructions a person would give, so the same scenario runs against the real `claude`.

It leaves out: print mode (`-p`), slash commands, the mod's control stream (so Arc types to it), permission prompts,
questions, background tasks, subagents, compaction, usage figures and `SessionEnd`. A flag it does not know ends it with
an error.
