// the session's slash commands -> the JSON `wsh claudecmds set` reads on stdin. the Rendered box's `/` panel shows the
// list Claude Code's own typeahead shows (`$.command.list()`: the bundled skills, a mod's commands and MCP prompts
// included, none of which are on disk). kept free of the engine so vitest can run it; register.ts does the call.

// the fields of the engine's CommandInfo that cross to wavesrv; CommandInfo satisfies it
export type CommandEntry = { name: string; description: string; source: string; plugin?: string };

// Claude Code's sec-default refuses a $.process.run whose stdin names a Claude settings file ("a Claude Code settings
// file is not for plugins outside policy to write"), so a description naming one would keep the whole list from
// publishing; such a description goes out blank, its command still listed. any path under .claude, not only the
// files refused today: 2.1.339 added keybindings.json to settings*, and only interactive sessions enforce it
export const SETTINGS_PATH = /\.claude[\\/]/iu;

// the list as one JSON string, in the order given (the typeahead's), an entry's fields in a fixed order, so the same
// list is always the same string and register.ts can send only when it changed. `plugin` only when it names one.
// withDescriptions false blanks every description: the fallback when sec-default still refuses the list
export function commandsPayload(list: readonly CommandEntry[], withDescriptions = true): string {
    return JSON.stringify(
        list.map((c) => {
            const description = withDescriptions && !SETTINGS_PATH.test(c.description) ? c.description : "";
            const entry: CommandEntry = { name: c.name, description, source: c.source };
            if (typeof c.plugin === "string" && c.plugin !== "") {
                entry.plugin = c.plugin;
            }
            return entry;
        })
    );
}

// the list goes on stdin, not argv: 200 commands run past Windows' 32 K command line
export function claudecmdsArgs(): string[] {
    return ["claudecmds", "set"];
}
