// Pure logic of the phone page's chat with an agent, with no DOM, so chatmodel.test.js can cover
// it; chat.js and transcript.js draw from it. The transcript is the desk's own layout (projectors.js).

import { parseMarkdown } from "./markdown.js";
import { formatAge, stateWord } from "./model.js";
import {
    actionCommand,
    extractSubagentSpawns,
    fmtDuration,
    formatDuration,
    layoutTranscript,
    projectFor,
    queuedPrompts,
    stepTitle,
} from "./projectors.js";

// the lines of a transcript the page keeps
export const MAX_LINES = 2000;
const SECOND = 1000;
// a quicker step's time is noise on its row
const STEP_DURATION_MIN_MS = SECOND;
// the states the desk counts as a working agent, whose last turn it lays out open
const ACTIVE_STATES = new Set(["working", "permission", "input"]);
// the calls whose row says what came of them: a search's matches, a question's answer
const NOTED_VERBS = new Set(["grep", "glob", "asked"]);

const PERMISSION_ASKS = {
    command: "Wants to run a command",
    edit: "Wants to edit a file",
    plan: "Wants its plan approved",
    tool: "Wants to use a tool",
};

// the mdast nodes a reply keeps (transcript.js draws exactly these) and highlight, for the ==...== marks
// agents put around the sentences to read; any other node gives way to its children or its text
const KEPT = new Set([
    "root",
    "paragraph",
    "heading",
    "thematicBreak",
    "blockquote",
    "list",
    "listItem",
    "table",
    "tableRow",
    "tableCell",
    "code",
    "text",
    "emphasis",
    "strong",
    "delete",
    "inlineCode",
    "break",
    "link",
]);
// nodes whose children are blocks, where block-level HTML (now text) needs a paragraph of its own
const BLOCK_PARENTS = new Set(["root", "blockquote", "listItem"]);
const HIGHLIGHT = "==";
const DELIM = { type: "delim" };
const WEB_PROTOCOLS = new Set(["http:", "https:"]);

const textNode = (value) => ({ type: "text", value });

/** The http(s) address a link may open, or null: any other scheme or a relative path stays text. */
export function webHref(url) {
    try {
        const u = new URL(url);
        return WEB_PROTOCOLS.has(u.protocol) ? u.href : null;
    } catch {
        return null;
    }
}

function mergeText(nodes) {
    const out = [];
    for (const n of nodes) {
        const prev = out[out.length - 1];
        if (n.type === "text" && prev?.type === "text") {
            out[out.length - 1] = textNode(prev.value + n.value);
        } else if (n.type !== "text" || n.value) {
            out.push(n);
        }
    }
    return out;
}

// A run between two == marks becomes a highlight node. As with ** in markdown, a mark that opens has no
// space after it and one that closes none before it, so "x == y" stays as written; a mark with no
// partner stays text. Code spans hold no marks: they are not text nodes.
function markHighlights(children) {
    const seq = [];
    for (const c of children) {
        if (c.type !== "text") {
            seq.push(c);
            continue;
        }
        c.value.split(HIGHLIGHT).forEach((v, i) => {
            if (i) {
                seq.push(DELIM);
            }
            if (v) {
                seq.push(textNode(v));
            }
        });
    }
    const blankAt = (n, last) => !n || (n.type === "text" && /\s/.test(last ? n.value.at(-1) : n.value[0]));
    const out = [];
    let open = -1;
    seq.forEach((n, i) => {
        if (n !== DELIM) {
            out.push(n);
        } else if (open >= 0 && seq[i - 1] !== DELIM && !blankAt(seq[i - 1], true)) {
            const inner = out.splice(open).slice(1);
            out.push({ type: "highlight", children: inner });
            open = -1;
        } else if (open < 0 && seq[i + 1] !== DELIM && !blankAt(seq[i + 1], false)) {
            open = out.length;
            out.push(DELIM);
        } else {
            out.push(textNode(HIGHLIGHT));
        }
    });
    return mergeText(out.map((n) => (n === DELIM ? textNode(HIGHLIGHT) : n)));
}

// One mdast node as the nodes the reply draws: positions dropped, raw HTML and images as their text,
// links only to http(s) addresses, and the rest of what GFM parses as its children or its text.
function keep(node) {
    const { position: _position, children, ...rest } = node;
    if (node.type === "html") {
        return [textNode(node.value)];
    }
    if (node.type === "image" || node.type === "imageReference") {
        return node.alt ? [textNode(node.alt)] : [];
    }
    if (node.type === "footnoteReference") {
        return [textNode(`[^${node.label ?? node.identifier}]`)];
    }
    let kids = children?.flatMap(keep);
    if (BLOCK_PARENTS.has(node.type)) {
        kids = kids.map((k) => (k.type === "text" ? { type: "paragraph", children: [k] } : k));
    }
    if (kids?.some((k) => k.type === "text")) {
        kids = markHighlights(mergeText(kids));
    }
    if (node.type === "link") {
        const href = webHref(node.url);
        return href ? [{ type: "link", url: href, children: kids }] : kids;
    }
    if (!KEPT.has(node.type)) {
        return kids ?? (typeof node.value === "string" ? [textNode(node.value)] : []);
    }
    return [kids ? { ...rest, children: kids } : rest];
}

/**
 * A reply as the markdown tree the phone draws: the cockpit's own parser (markdown.js, GFM included),
 * cut down to the nodes transcript.js knows. Every value in it is drawn as text, so markup an agent writes
 * shows as the text it is. An unclosed fence runs to the end as code.
 */
export function replyTree(text) {
    return keep(parseMarkdown(text ?? ""))[0];
}

// One key per entry, the same whichever older lines the transcript's window has dropped: the last time seen up to it,
// and how many entries came at that time before it.
function entryKeys(entries) {
    const seen = new Map();
    let at = "";
    return entries.map((e) => {
        at = e.ts ?? at;
        const n = seen.get(at) ?? 0;
        seen.set(at, n + 1);
        return `${at}:${n}`;
    });
}

/**
 * The transcript window after a "lines" event: its last MAX_LINES lines, and cut once the transcript's start is not
 * among them. shown is the window before it, null for a connection's backlog, which replaces it.
 */
export function addLines(shown, event) {
    const lines = (shown?.lines ?? []).concat(event.lines ?? []);
    return {
        lines: lines.slice(-MAX_LINES),
        cut: event.cut === true || shown?.cut === true || lines.length > MAX_LINES,
    };
}

/**
 * An agent's transcript as the desk's Rendered view lays it out (transcriptlayout.ts), from the options that view
 * passes: items, the key of each entry they name by index, its subagent spawns by call id, and the messages queued
 * behind the turn. cut says the lines do not reach the transcript's start.
 */
export function chatLayout(agent, lines, cut = false) {
    const entries = projectFor(agent.runtime, lines);
    const last = entries[entries.length - 1];
    // the permission card shows the call it waits on in full
    if (agent.permission && last?.pending) {
        entries.pop();
    }
    const spawns = extractSubagentSpawns(lines);
    const { lead, initiative } = agent;
    const items = layoutTranscript(entries, {
        active: ACTIVE_STATES.has(agent.state),
        thoughts: true,
        ctx: {
            role: lead ? { kind: "lead" } : undefined,
            conductorOf: initiative ? { effortId: initiative.id, title: initiative.title } : undefined,
            startMissing: cut,
        },
        // a foreground subagent runs as its pending call does; only a background one outlives its call's result
        runningSubagents: new Set(spawns.filter((s) => s.background && !s.done).map((s) => s.toolUseId)),
    });
    return {
        items,
        keys: entryKeys(entries),
        spawns: new Map(spawns.map((s) => [s.toolUseId, s])),
        queued: queuedPrompts(lines),
    };
}

const firstLine = (text) => text.trim().split("\n")[0];

function subagentBody(step, spawn) {
    const ended = step.status === "ok" ? "done" : step.status === "fail" ? "failed" : step.status;
    return {
        kind: "subagent",
        line: firstLine(spawn?.prompt || step.action.target),
        // a background spawn's own call only launched it
        outcome: spawn?.failed ? "failed" : ended,
    };
}

// what a step opens to: a command its output, a subagent its line and outcome. Every other step is one line, which
// keeps diffs and file contents off the phone.
function stepBody(step, spawn) {
    const { verb, detail, error } = step.action;
    if (verb === "spawned") {
        return subagentBody(step, spawn);
    }
    if (detail?.kind === "bash") {
        return { kind: "command", command: actionCommand(step.action) ?? "", output: detail.output, error };
    }
    return null;
}

// the step's right side, as the desk's step rows end: a failure's exit code, the word for a call that did not finish,
// a running one's start, else its time unless it was quick
function stepFact({ status, action }, spawn) {
    if (status === "fail") {
        const exit = action.detail?.kind === "bash" ? action.detail.exit : null;
        return { kind: "fail", text: exit ? `exit ${exit}` : "failed" };
    }
    if (status === "running") {
        return { kind: "running", since: action.startedTs ?? action.ts };
    }
    if (status !== "ok") {
        return { kind: status, text: status };
    }
    const timed = action.durationMs >= STEP_DURATION_MIN_MS && !spawn?.background;
    return timed ? { kind: "time", text: formatDuration(action.durationMs) } : null;
}

/** One step's row, named as the desk names it; spawn is what the transcript says of the subagent it started. */
export function stepRow(step, spawn) {
    const { action } = step;
    const named = stepTitle(action);
    const row = {
        ...(spawn?.subagentType ? { title: spawn.subagentType, mono: named.subject } : named),
        background: spawn?.background === true,
        note: NOTED_VERBS.has(action.verb) ? action.summary : undefined,
        edits: step.edits,
        fact: stepFact(step, spawn),
        body: stepBody(step, spawn),
    };
    if (action.detail?.kind === "edit") {
        row.adds = action.detail.files.reduce((n, f) => n + f.adds, 0);
        row.dels = action.detail.files.reduce((n, f) => n + f.dels, 0);
    }
    return row;
}

/** How long a call running since then has run, or "" when its start is unknown. */
export function liveElapsed(since, now) {
    return since > 0 ? fmtDuration(Math.max(SECOND, now - since)) : "";
}

/** Who a message Arc typed is from, as the desk labels it. */
export function arcLabel(message) {
    switch (message.kind) {
        case "wake":
            return "Arc woke the lead";
        case "brief":
            return "Run brief from Arc";
        case "conductor":
            return `Arc · kickoff for ${message.title}`;
        case "agent":
            return `Message from ${message.sender}`;
        case "worker":
            return `Worker finished · ${message.sender}`;
        case "initiative":
            return "Initiative";
        case "board":
            return `From ${message.board}`;
        case "compact":
            return "Arc · /compact";
        case "job":
            return "Job ended";
        default:
            return "Brainstorm";
    }
}

/** What a permission prompt asks of the owner. */
export function permissionAsk(permission) {
    return PERMISSION_ASKS[permission.kind];
}

/** The message box for the agent's state, with Stop and the permission card when they apply. */
export function composerFor(agent) {
    const message = `Message ${agent.name}`;
    const base = { label: message, placeholder: message, disabled: false, stop: false, permission: false };
    switch (agent.state) {
        case "working":
            return { ...base, label: "Add to this turn", placeholder: "Add to this turn", stop: true };
        case "permission":
            if (!agent.permission) {
                return { ...base, disabled: true, note: "Needs approval · answer it at the desk" };
            }
            return {
                ...base,
                label: `Deny and tell ${agent.name} why`,
                placeholder: "Deny and say what to do instead",
                permission: true,
            };
        case "input":
            return { ...base, disabled: true, note: "Needs input · answer it at the desk" };
        case "asking":
            return { ...base, disabled: true, note: "Asking you · answer it on the list" };
        default:
            return base;
    }
}

function ageOf(agent, now) {
    return agent.since > 0 ? formatAge(now - agent.since) : "";
}

const withAge = (word, age, sep = " ") => (age ? `${word}${sep}${age}` : word);

/** The chat header's state line. */
export function headerStateLabel(agent, now) {
    const age = ageOf(agent, now);
    switch (agent.state) {
        case "idle":
            return age ? `idle · replied ${age} ago` : "idle";
        case "permission":
        case "input":
        case "asking":
            return withAge(stateWord(agent.state), age, " · ");
        default:
            return withAge(agent.state, age);
    }
}

/** The tab a "#agent/<tab>" hash opens, else null. */
export function chatTab(hash) {
    const m = /^#agent\/(.+)$/.exec(hash ?? "");
    if (!m) {
        return null;
    }
    try {
        return decodeURIComponent(m[1]);
    } catch {
        return null;
    }
}
