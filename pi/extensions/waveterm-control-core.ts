// what the cockpit asks of this pi session over `wsh agentctl`, one JSON line each, and when pi is handed it. kept
// free of pi so vitest can run it; waveterm-control.ts holds the stream and makes pi's calls.
//
// pi queues a prompt itself while a turn runs: deliverAs "steer" joins the turn before its next model request,
// "followUp" waits for the turn to end. what it refuses, and so what is held here, is a prompt while a compaction or
// a branch summary runs, and a prompt started from idle beside one whose run has not begun. a compaction aborts a
// running turn, so it waits for idle. one queue keeps Arc's order across all of it, and each item is handed over once.

// a prompt, which midTurn asks to join the running turn, or a compaction with these instructions ("" for pi's own)
export type Item = { text: string; midTurn: boolean } | { compact: string };

// the pi call to make now. starts: the prompt goes to an idle pi, so it starts a run
export type Step = { prompt: string; deliverAs: "steer" | "followUp"; starts: boolean } | { compact: string };

// what pi is doing as a step is chosen. idle: no run, compaction or branch summary. streaming: a model turn runs,
// which takes a queued prompt. neither is the time between turns, a compaction or a branch summary, when pi may
// refuse a prompt
export type PiState = { idle: boolean; streaming: boolean };

export type Control = {
    held: Item[];
    // a prompt went to an idle pi and its run has not started: a second one now would start a run beside it
    starting: boolean;
    // a compaction this extension asked for runs: pi refuses prompts until it ends
    compacting: boolean;
};

export function newControl(): Control {
    return { held: [], starting: false, compacting: false };
}

// the whole lines a chunk completed, and what is left of the last one
export function takeLines(buffered: string): { lines: string[]; rest: string } {
    const parts = buffered.split("\n");
    const rest = parts.pop() ?? "";
    return { lines: parts.map((l) => l.trim()).filter(Boolean), rest };
}

const filled = (v: unknown): v is string => typeof v === "string" && v !== "";

// one stream line's item; null for a line that asks pi for nothing. a compaction wins over the text sent with it,
// which is the typed form a mod older than the compact field reads. measure and mcpserver ask for the Claude
// Session tab, which pi has none of yet
export function controlItem(line: string): Item | null {
    let msg: unknown;
    try {
        msg = JSON.parse(line);
    } catch {
        return null;
    }
    const m = msg as { compact?: unknown; text?: unknown; midturn?: unknown } | null;
    if (filled(m?.compact)) {
        return { compact: m.compact };
    }
    if (filled(m?.text)) {
        return { text: m.text, midTurn: m.midturn === true };
    }
    return null;
}

// the next held item pi can take now, taken off the queue as its call, or null while the head must wait
export function nextStep(c: Control, pi: PiState): Step | null {
    const [head] = c.held;
    if (head === undefined || c.starting || c.compacting) {
        return null;
    }
    if ("compact" in head) {
        if (!pi.idle) {
            return null;
        }
        c.held.shift();
        c.compacting = true;
        return { compact: head.compact };
    }
    if (!pi.idle && !pi.streaming) {
        return null;
    }
    c.held.shift();
    c.starting = pi.idle;
    // deliverAs even when idle: pi ignores it then, and it queues the prompt should a run start first
    return { prompt: head.text, deliverAs: head.midTurn ? "steer" : "followUp", starts: pi.idle };
}

// a run started, or the prompt that should have started one never will: the next may go
export function runStarted(c: Control): void {
    c.starting = false;
}

// a prompt handed to an idle pi started no run in time, so the next may go. true when pi refused it: its
// sendUserMessage swallows prompt()'s rejection (no model, no auth, a compaction running), so no run is all there is
// to see. an extension command is the one prompt pi takes without a run
export function startExpired(
    c: Control,
    prompt: string,
    commands: readonly { name: string; source: string }[]
): boolean {
    runStarted(c);
    if (!prompt.startsWith("/")) {
        return true;
    }
    const name = prompt.slice(1).split(" ", 1)[0];
    return !commands.some((cmd) => cmd.source === "extension" && cmd.name === name);
}

// the compaction asked for ended, done or failed
export function compactionEnded(c: Control): void {
    c.compacting = false;
}

// holds the early compaction a settled turn asks for, unless one is already held or running
export function holdAutoCompact(c: Control): void {
    if (!c.compacting && !c.held.some((item) => "compact" in item)) {
        c.held.push({ compact: "" });
    }
}

// pi loads every file in its extensions directory as an extension
export default function noop(): void {}
