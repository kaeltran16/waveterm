// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0
//
// Cockpit addresses: the strings a card, citation, palette row, graph node or pet act points at, and the one
// place a string becomes a destination. Go emits the canonical dialect. The legacy strings are read here only
// because persisted conversation turns and effort WorkRefs still carry them. Pure and total: malformed input
// is unsupported, never a throw.

export type OpenTarget =
    | { kind: "channel"; channelId: string; runId?: string }
    | { kind: "run"; runId: string }
    // effortId: built in code only. The initiative the agent worked for, whose worker-started event finds the session
    // of a worker whose tab is gone
    | { kind: "agent"; tabId: string; effortId?: string }
    | { kind: "record"; dossierId: string }
    // chunk: built in code only (a run row's chunk line, a parked chunk's waiting row); it lands on Plan, open there
    | { kind: "effort"; effortId: string; chunk?: string }
    // from and edit: built in code only. from: the agent whose pane a user note opens in (else the selected agent's);
    // edit: open it in the editor
    | { kind: "note"; noteId: string; from?: string; edit?: boolean }
    | { kind: "canvas"; topic: string; board?: string }
    | { kind: "brainstorm"; topic: string }
    | { kind: "memhygiene"; project: string }
    | { kind: "workflowscan"; runId: string }
    | { kind: "dag"; dagId: string; taskId?: string }
    // built in code only (a terminal path peek's Open in Code); parseAddress never produces it
    | { kind: "code"; projectPath: string; rel: string; line?: number }
    // built in code only (a draw toast's Open, a follow chip); parseAddress never produces it. from: the agent tab
    // the open came from, which Back on Boards returns to
    | { kind: "board"; channelId: string; boardId: string; from?: string };

export type Unsupported = { kind: "unsupported"; message: string };

// what a citation knows beyond its address: the source type. A reveal from an agent's terminal also knows
// which agent asked, and where it was standing.
export type AddressHint = {
    sourceType?: string;
    // show: the user asked to see the caller's canvas or brainstorm, so the reveal takes them to it
    caller?: { blockId: string; cwd: string; show?: boolean };
};

export const CANNOT_OPEN = "This item can't be opened";
export const CANNOT_LOCATE_RECORD = "This citation can't locate its record";

const MEMHYGIENE_PREFIX = "memhygiene:";

export function parseAddress(address: string, hint?: AddressHint): OpenTarget | Unsupported {
    // a project name may hold ":", so this kind alone splits at the first one
    if (address?.startsWith(MEMHYGIENE_PREFIX)) {
        const project = address.slice(MEMHYGIENE_PREFIX.length);
        return project !== "" ? { kind: "memhygiene", project } : { kind: "unsupported", message: CANNOT_OPEN };
    }
    const parts = (address ?? "").split(":");
    if (parts.length !== 2 || parts[0] === "" || parts[1] === "") {
        return { kind: "unsupported", message: CANNOT_OPEN };
    }
    const [kind, id] = parts;
    switch (kind) {
        case "run":
            return { kind: "run", runId: id };
        case "channel":
            return { kind: "channel", channelId: id };
        case "tab":
        case "agent":
            return { kind: "agent", tabId: id };
        case "task":
            return { kind: "record", dossierId: id };
        // memory: and vault:+memory still arrive from persisted turns and effort WorkRefs
        case "memnote":
        case "memory":
            return { kind: "note", noteId: id };
        case "effort":
            return { kind: "effort", effortId: id };
        case "vault":
            return parseVaultNode(id, hint?.sourceType);
        case "canvas":
            return parseCanvas(id);
        case "workflowscan":
            return { kind: "workflowscan", runId: id };
        case "dag":
            return parseDag(id);
        case "brainstorm":
            return isCanvasSegment(id)
                ? { kind: "brainstorm", topic: id }
                : { kind: "unsupported", message: CANNOT_OPEN };
        default:
            return { kind: "unsupported", message: CANNOT_OPEN };
    }
}

// vault:<id> named a node without its collection. The card's source type recovers the collection — except for
// a decision, whose record the card never recorded.
function parseVaultNode(id: string, sourceType: string | undefined): OpenTarget | Unsupported {
    if (sourceType == null || sourceType === "" || sourceType === "dossier") {
        return { kind: "record", dossierId: id };
    }
    if (sourceType === "memory") {
        return { kind: "note", noteId: id };
    }
    if (sourceType === "decision") {
        return { kind: "unsupported", message: CANNOT_LOCATE_RECORD };
    }
    return { kind: "unsupported", message: CANNOT_OPEN };
}

// dag:<oid>[#<taskId>]: the graph, with one task selected when named
function parseDag(id: string): OpenTarget | Unsupported {
    const [dagId, taskId, ...rest] = id.split("#");
    if (dagId === "" || taskId === "" || rest.length > 0) {
        return { kind: "unsupported", message: CANNOT_OPEN };
    }
    return taskId != null ? { kind: "dag", dagId, taskId } : { kind: "dag", dagId };
}

// a design canvas topic and board are single path segments; anything that could walk the tree is refused here
const CANVAS_SEGMENT = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;
const BOARD_EXT = ".dc.html";

// exported for the router, which also lands canvas targets built in code rather than parsed here
export function isCanvasSegment(s: string): boolean {
    return CANVAS_SEGMENT.test(s) && !s.includes("..");
}

function parseCanvas(id: string): OpenTarget | Unsupported {
    const [topic, board, ...rest] = id.split("/");
    if (rest.length > 0 || !isCanvasSegment(topic)) {
        return { kind: "unsupported", message: CANNOT_OPEN };
    }
    if (board == null) {
        return { kind: "canvas", topic };
    }
    if (!isCanvasSegment(board)) {
        return { kind: "unsupported", message: CANNOT_OPEN };
    }
    return { kind: "canvas", topic, board: board.endsWith(BOARD_EXT) ? board : board + BOARD_EXT };
}
