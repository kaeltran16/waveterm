// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0
//
// The Waiting tray: everything waiting on you, grouped by kind, with the records that say they are blocked after it.
// Pure: no React.

import { formatAge } from "@/app/view/agents/agentsviewmodel";
import { normProjectPath } from "@/app/view/agents/channelderive";
import {
    ackableRuns,
    BLOCKED_RECORD_KIND,
    KIND_PLURAL,
    queueActions,
    queueKindLabel,
    type QueueAct,
    type QueueRow,
} from "./briefingmodel";
import { queueLine, type BriefLine } from "./briefrows";

type Projects = Record<string, { path?: string }> | null;

export type TrayItem = {
    // id "waiting:<queue key>"
    line: BriefLine;
    queue: QueueRow;
    kind: string;
    title: string;
    reason: string;
    where: string;
    // a conductor drives the blocked chunk's initiative
    conductor: boolean;
    age: string;
    acts: QueueAct[];
};
// ack: how many runs the group's Acknowledge N settles, 0 when it offers none
export type TrayGroup = { id: string; label: string; ack: number; items: TrayItem[] };
// total, stats and oldestTs leave the blocked records out: nobody is asked for anything there
export type WaitingTray = { total: number; stats: string; oldestTs: number | null; groups: TrayGroup[] };

const BLOCKED_RUN = "blocked run";
const BLOCKED_CHUNK = "blocked chunk";
const BLOCKED_RECORD = "blocked record";

// "blocked" is three things here, each its own group
type TrayKind =
    | Exclude<ReturnType<typeof queueKindLabel>, "blocked">
    | typeof BLOCKED_RUN
    | typeof BLOCKED_CHUNK
    | typeof BLOCKED_RECORD;

const PLURAL: Record<TrayKind, string> = {
    ...KIND_PLURAL,
    [BLOCKED_RUN]: "blocked runs",
    [BLOCKED_CHUNK]: "blocked chunks",
    [BLOCKED_RECORD]: "blocked records",
};

const joined = (parts: string[]) => parts.filter((p) => p !== "").join(" · ");
const capitalize = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

const isRecord = (q: QueueRow) => q.wireKind === BLOCKED_RECORD_KIND;

function trayKind(q: QueueRow): TrayKind {
    const word = queueKindLabel(q);
    if (word !== "blocked") {
        return word;
    }
    if (q.chunk != null) {
        return BLOCKED_CHUNK;
    }
    return isRecord(q) ? BLOCKED_RECORD : BLOCKED_RUN;
}

// a path under a registered project reads from that project's root, the most specific one; any other stays whole
function shortenPaths(text: string, projects: Projects): string {
    const roots = Object.values(projects ?? {})
        .map((p) => normProjectPath(p.path ?? "").toLowerCase())
        .filter((root) => root !== "")
        .sort((a, b) => b.length - a.length);
    let out = text;
    const find = (root: string, from: number) =>
        out
            .replace(/\\/g, "/")
            .toLowerCase()
            .indexOf(root + "/", from);
    for (const root of roots) {
        let at = find(root, 0);
        while (at >= 0) {
            // the root's letters inside a longer path are not the project
            const inside = at > 0 && /[\w\\/.-]/.test(out[at - 1]);
            if (!inside) {
                out = out.slice(0, at) + out.slice(at + root.length + 1);
            }
            at = find(root, inside ? at + 1 : at);
        }
    }
    return out;
}

// the words unverifiedItem (pkg/jarvis/attention.go) wraps the reasons in
function unverifiedReason(why: string): string {
    return why.replace(/^Not verified: /, "").replace(/\.?\s*Once read, acknowledge it with [^]*?(\.(?=\s|$)|$)/, "");
}

// an unverified item's text only counts its reasons; its source is the run's goal, which the detail repeats
// before the channel
function unverifiedText(q: QueueRow): Pick<TrayItem, "title" | "reason" | "where"> {
    return {
        title: q.source || q.title,
        reason: unverifiedReason(q.why),
        where: q.detail.slice(q.source.length).replace(/^( · )?#/, ""),
    };
}

// a group's head names its rows; the counts line keeps the shorter plural
const groupLabel = (kind: TrayKind) => (kind === "stopped" ? "Stopped runs" : capitalize(PLURAL[kind]));

function queueItem(q: QueueRow, kind: TrayKind, projects: Projects, now: number): TrayItem {
    // the conductor mark says who parked the chunk, so the line does not
    const line = queueLine(q.chunk != null ? { ...q, chunk: { ...q.chunk, parked: false } } : q, now);
    const text =
        kind === "unverified"
            ? unverifiedText(q)
            : { title: q.title, reason: q.why, where: joined([line.meta, line.detail]) };
    return {
        line,
        queue: q,
        kind: kind === BLOCKED_RUN ? line.kind : kind,
        ...text,
        title: shortenPaths(text.title, projects),
        conductor: q.chunk?.parked === true,
        age: line.age,
        acts: queueActions(q),
    };
}

// Groups keep the queue's order by their first row, except that blocked runs sit directly before blocked chunks. The
// records come last already: the queue ends with them.
function groupOrder(kinds: TrayKind[]): TrayKind[] {
    if (!kinds.includes(BLOCKED_RUN) || !kinds.includes(BLOCKED_CHUNK)) {
        return kinds;
    }
    return kinds
        .filter((k) => k !== BLOCKED_RUN)
        .flatMap((k) => (k === BLOCKED_CHUNK ? [BLOCKED_RUN, BLOCKED_CHUNK] : [k]));
}

export function waitingTray(input: { queue: QueueRow[]; projects: Projects; now: number }): WaitingTray {
    const { queue, projects, now } = input;
    const byKind = new Map<TrayKind, TrayItem[]>();
    for (const q of queue) {
        const kind = trayKind(q);
        byKind.set(kind, [...(byKind.get(kind) ?? []), queueItem(q, kind, projects, now)]);
    }
    const ackable = ackableRuns(queue).length;
    const groups = groupOrder([...byKind.keys()]).map((kind) => ({
        id: kind,
        label: groupLabel(kind),
        ack: kind === "unverified" && ackable > 1 ? ackable : 0,
        items: byKind.get(kind)!,
    }));
    const waiting = queue.filter((q) => !isRecord(q));
    const times = waiting.flatMap((q) => (q.ts != null ? [q.ts] : []));
    const oldestTs = times.length > 0 ? Math.min(...times) : null;
    const counts = groups
        .filter((g) => g.id !== BLOCKED_RECORD)
        .map((g) => `${g.items.length} ${g.items.length === 1 ? g.id : PLURAL[g.id]}`);
    return {
        total: waiting.length,
        stats: joined([...counts, oldestTs != null ? `oldest ${formatAge(now - oldestTs)}` : ""]),
        oldestTs,
        groups,
    };
}
