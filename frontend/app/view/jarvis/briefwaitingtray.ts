// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0
//
// The Waiting tray: everything waiting on you, grouped by kind, with the blocked orchestrator runs the server's
// queue leaves out. Pure: no React.

import { formatAge } from "@/app/view/agents/agentsviewmodel";
import { normProjectPath } from "@/app/view/agents/channelderive";
import { projectLabel } from "@/app/view/agents/projectlabel";
import {
    ackableRuns,
    KIND_PLURAL,
    queueActions,
    queueKindLabel,
    type QueueAct,
    type QueueRow,
    type RunRow,
} from "./briefingmodel";
import { queueLine, shortTitle, type BriefLine } from "./briefrows";
import type { EffortCardModel } from "./effortmodel";

type Projects = Record<string, { path?: string }> | null;

export type TrayItem = {
    // id "waiting:<queue key>", or "waiting:run:<oid>" for a run the queue does not list
    line: BriefLine;
    queue: QueueRow | null;
    // set on a run the queue does not list: what its open asks load under
    run: { oid: string; channelId: string } | null;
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

function trayKind(q: QueueRow): TrayKind {
    const word = queueKindLabel(q);
    if (word !== "blocked") {
        return word;
    }
    if (q.chunk != null) {
        return BLOCKED_CHUNK;
    }
    return q.wireKind === "blocker" ? BLOCKED_RECORD : BLOCKED_RUN;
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

function queueItem(q: QueueRow, kind: TrayKind, conductors: Set<string>, projects: Projects, now: number): TrayItem {
    // the conductor mark says who parked the chunk, so the line does not
    const line = queueLine(q.chunk != null ? { ...q, chunk: { ...q.chunk, parked: false } } : q, now);
    const text =
        kind === "unverified"
            ? unverifiedText(q)
            : { title: q.title, reason: q.why, where: joined([line.meta, line.detail]) };
    return {
        line,
        queue: q,
        run: null,
        kind: kind === BLOCKED_RUN ? line.kind : kind,
        ...text,
        title: shortenPaths(text.title, projects),
        conductor: q.chunk != null && conductors.has(q.chunk.effortOref),
        age: line.age,
        acts: queueActions(q),
    };
}

function runItem(r: RunRow, projects: Projects, now: number): TrayItem {
    const title = shortTitle(shortenPaths(r.goal, projects));
    const where = joined(["orchestrator", projectLabel(r.project, projects)]);
    const age = formatAge(now - stateTs(r));
    const kind = "blocked";
    return {
        line: {
            id: "waiting:run:" + r.oid,
            kind,
            kindTone: "asking",
            title,
            note: "",
            meta: where,
            state: "",
            stateTone: "asking",
            progress: null,
            target: { oref: r.oref },
            why: "",
            age,
            detail: "",
            runOid: r.oid,
        },
        queue: null,
        run: { oid: r.oid, channelId: r.channelId ?? "" },
        kind,
        title,
        reason: "",
        where,
        conductor: false,
        age,
        acts: [{ label: "Open", kind: "open" }],
    };
}

const stateTs = (r: RunRow) => r.statusTs ?? r.ts;

// Groups keep the queue's order by their first row, except that blocked runs sit directly before blocked chunks.
function groupOrder(kinds: TrayKind[]): TrayKind[] {
    if (!kinds.includes(BLOCKED_RUN) || !kinds.includes(BLOCKED_CHUNK)) {
        return kinds;
    }
    return kinds
        .filter((k) => k !== BLOCKED_RUN)
        .flatMap((k) => (k === BLOCKED_CHUNK ? [BLOCKED_RUN, BLOCKED_CHUNK] : [k]));
}

export function waitingTray(input: {
    queue: QueueRow[];
    runs: RunRow[];
    efforts: EffortCardModel[];
    projects: Projects;
    now: number;
}): WaitingTray {
    const { queue, projects, now } = input;
    const conductors = new Set(input.efforts.filter((e) => e.autonomy != null).map((e) => e.oref));
    const listed = new Set(queue.map((q) => q.runId));
    const runs = input.runs.filter((r) => r.mode === "orchestrator" && r.status === "blocked" && !listed.has(r.oid));
    const byKind = new Map<TrayKind, TrayItem[]>();
    const add = (kind: TrayKind, item: TrayItem) => byKind.set(kind, [...(byKind.get(kind) ?? []), item]);
    for (const q of queue) {
        const kind = trayKind(q);
        add(kind, queueItem(q, kind, conductors, projects, now));
    }
    for (const r of runs) {
        add(BLOCKED_RUN, runItem(r, projects, now));
    }
    const ackable = ackableRuns(queue).length;
    const groups = groupOrder([...byKind.keys()]).map((kind) => ({
        id: kind,
        label: groupLabel(kind),
        ack: kind === "unverified" && ackable > 1 ? ackable : 0,
        items: byKind.get(kind)!,
    }));
    const times = [...queue.flatMap((q) => (q.ts != null ? [q.ts] : [])), ...runs.map(stateTs)];
    const oldestTs = times.length > 0 ? Math.min(...times) : null;
    const counts = groups.map((g) => `${g.items.length} ${g.items.length === 1 ? g.id : PLURAL[g.id]}`);
    return {
        total: queue.length + runs.length,
        stats: joined([...counts, oldestTs != null ? `oldest ${formatAge(now - oldestTs)}` : ""]),
        oldestTs,
        groups,
    };
}
