// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

// The project Overview's History (projecthistory.tsx): the last 30 days of the project's ended sessions, newest
// first, each with the runs it started nested under it. A run with no listed origin session stands on its own. An
// autonomous initiative's conductor sessions, the workers they started and the runs it stamped list as one conductor
// entry for that initiative.

import { formatAgeShort, formatTokens, type AgentVM } from "./agentsviewmodel";
import { samePath } from "./projectoverviewmodel";
import { leadAgentOf, runProgress, runTitle, type Lineage } from "./runlineage";
import { runtimeMeta } from "./runtimemeta";
import type { LiveSession } from "./sessionsarchivestore";
import { sessionKey } from "./sessionsruns";
import { cockpitTileOf } from "./workrefnavmodel";

export const HISTORY_WINDOW_DAYS = 30;
export const HISTORY_WINDOW_MS = HISTORY_WINDOW_DAYS * 86_400_000;
export const HISTORY_PAGE = 30;

export type HistoryRunItem = {
    key: string;
    runId: string;
    title: string;
    line: string;
    warn: string;
    tone: "ok" | "warn" | "muted";
    ts: number;
};

export type HistoryChild =
    | { kind: "session"; key: string; session: LiveSession; worker: boolean; ts: number }
    | { kind: "run"; key: string; run: HistoryRunItem; ts: number };

export type HistoryEntry =
    | { kind: "session"; key: string; session: LiveSession; runs: HistoryRunItem[]; ts: number }
    | { kind: "run"; key: string; run: HistoryRunItem; ts: number }
    | {
          kind: "conductor";
          key: string;
          effortOid: string;
          title: string;
          chunks: string;
          children: HistoryChild[];
          ts: number;
      };

export type HistoryEffort = Pick<EffortSummary, "title" | "done" | "total">;

export function sessionTitle(s: LiveSession): string {
    return s.task || "(untitled session)";
}

// the window's top-level runs: a task's, a stage's or a lead's child run belongs to its parent run, which is listed
export function historyRuns(runs: Run[], now: number): Run[] {
    const since = now - HISTORY_WINDOW_MS;
    return runs.filter((r) => !r.taskid && !r.stagerole && !r.parentleadoref && r.createdts >= since);
}

const CANCELLED_WARN = " · cancelled";

// a failed Final cancels the dag and holds the land, so it names the cause before either
function runWarn(run: Run, dag: TaskGroup | undefined): Pick<HistoryRunItem, "warn" | "tone"> {
    if (dag?.final?.state === "failed" || run.evidence?.verification?.state === "failed") {
        return { warn: " · Final failed", tone: "warn" };
    }
    if (run.land?.state === "held") {
        return { warn: " · land held", tone: "warn" };
    }
    if (run.status === "cancelled" || dag?.status === "cancelled") {
        return { warn: CANCELLED_WARN, tone: "muted" };
    }
    return { warn: "", tone: "ok" };
}

export function runItem(run: Run, dag?: TaskGroup): HistoryRunItem {
    const landed = run.land?.state === "landed";
    const warn = runWarn(run, dag);
    let line: string;
    if (dag != null) {
        const { done, total } = runProgress(dag);
        line = `${done}/${total} tasks${landed ? " · merged" : ""}`;
    } else if (warn.warn === CANCELLED_WARN) {
        // the warn already names the cancel, so the status would only repeat it
        line = "";
    } else {
        line = landed ? "merged" : run.status;
    }
    // runTitle without a dag is the run's plan title, else the goal's first line, initiative refs stripped
    return {
        key: `run:${run.id}`,
        runId: run.id,
        title: runTitle(run, undefined),
        line,
        ...warn,
        ts: run.createdts,
    };
}

// the run's Cockpit tile, as History and the Now region open it: its lead's while the lead is a Cockpit session (idle:
// on the Idle line, to return to the board first). None for a lead with no tile (an autonomous run's, one whose dag
// has not loaded) or no lead at all: the Cockpit would show some other session, so the run opens on its sheet.
export function runCardId(
    view: Parameters<typeof cockpitTileOf>[0],
    lineage: Lineage,
    roster: AgentVM[],
    runId: string
): { id: string; idle: boolean } | undefined {
    const lead = leadAgentOf(lineage, roster, runId);
    const tile = lead != null ? cockpitTileOf(view, lead.id) : null;
    return tile != null ? { id: lead.id, idle: tile === "idle" } : undefined;
}

export function sessionLine(s: LiveSession): string {
    const rt = runtimeMeta(s.runtime);
    const parts = [rt.id === "unknown" ? s.runtime : rt.id];
    if (s.durationms > 0) {
        parts.push(formatAgeShort(s.durationms));
    }
    parts.push(`${formatTokens(s.tokenstotal)} tokens`);
    return parts.join(" · ");
}

// a plain substring, case folded: a query is what the user typed, never a pattern
function matches(text: string, q: string): boolean {
    return text.toLowerCase().includes(q);
}

function keepEntry(e: HistoryEntry, q: string): boolean {
    if (e.kind === "run") {
        return matches(e.run.title, q);
    }
    if (e.kind === "conductor") {
        return (
            matches(e.title, q) ||
            e.children.some((c) => matches(c.kind === "run" ? c.run.title : sessionTitle(c.session), q))
        );
    }
    return matches(sessionTitle(e.session), q) || e.runs.some((r) => matches(r.title, q));
}

// the runs the first `count` entries draw, nested or top-level: only their dags are read, the rest as paging reaches them
export function pagedRuns(entries: HistoryEntry[], count: number, runs: Run[]): Run[] {
    const ids = new Set<string>();
    for (const e of entries.slice(0, count)) {
        if (e.kind === "run") {
            ids.add(e.run.runId);
        } else if (e.kind === "conductor") {
            e.children.forEach((c) => c.kind === "run" && ids.add(c.run.runId));
        } else {
            e.runs.forEach((r) => ids.add(r.runId));
        }
    }
    return runs.filter((r) => ids.has(r.id));
}

export function historyEntries(
    sessions: LiveSession[],
    runs: Run[],
    dags: Record<string, TaskGroup | undefined>,
    path: string,
    now: number,
    query: string,
    efforts: Record<string, HistoryEffort> = {}
): HistoryEntry[] {
    const since = now - HISTORY_WINDOW_MS;
    const listed = sessions.filter(
        (s) => !s.live && !s.runid && s.lastactivets >= since && samePath(s.projectpath, path)
    );
    const groups = new Map<string, Extract<HistoryEntry, { kind: "conductor" }>>();
    const groupOf = (oid: string) => {
        let g = groups.get(oid);
        if (g == null) {
            const e = efforts[oid];
            g = {
                kind: "conductor",
                key: `conductor:${oid}`,
                effortOid: oid,
                // an initiative the list no longer holds (archived, deleted) still groups, by its id
                title: e?.title ?? `Initiative ${oid.slice(0, 8)}`,
                chunks: e != null ? `${e.done}/${e.total} chunks` : "",
                children: [],
                ts: 0,
            };
            groups.set(oid, g);
        }
        return g;
    };
    const entries: HistoryEntry[] = [];
    // a run started from a grouped session joins that session's group even when it carries no initiative stamp
    const groupByTranscript: { path: string; oid: string }[] = [];
    for (const s of listed) {
        const oid = s.conductoreffort;
        if (oid) {
            groupOf(oid).children.push({
                kind: "session",
                key: sessionKey(s),
                session: s,
                worker: !!s.conductorworker,
                ts: s.lastactivets,
            });
            groupByTranscript.push({ path: s.transcriptpath, oid });
        } else {
            entries.push({ kind: "session", key: sessionKey(s), session: s, runs: [], ts: s.lastactivets });
        }
    }
    for (const r of historyRuns(runs, now)) {
        const item = runItem(r, r.dagoref ? dags[r.dagoref] : undefined);
        const fromGroup = r.origintranscript
            ? groupByTranscript.find((g) => samePath(g.path, r.origintranscript))?.oid
            : undefined;
        const oid = r.conductoreffort || fromGroup;
        if (oid) {
            groupOf(oid).children.push({ kind: "run", key: item.key, run: item, ts: item.ts });
            continue;
        }
        const origin = r.origintranscript
            ? entries.find((e) => e.kind === "session" && samePath(e.session.transcriptpath, r.origintranscript))
            : undefined;
        if (origin?.kind === "session") {
            origin.runs.push(item);
        } else {
            entries.push({ kind: "run", key: item.key, run: item, ts: item.ts });
        }
    }
    for (const g of groups.values()) {
        g.children.sort((a, b) => b.ts - a.ts);
        g.ts = g.children[0].ts;
        entries.push(g);
    }
    for (const e of entries) {
        if (e.kind === "session") {
            e.runs.sort((a, b) => b.ts - a.ts);
        }
    }
    entries.sort((a, b) => b.ts - a.ts);
    const q = query.trim().toLowerCase();
    return q ? entries.filter((e) => keepEntry(e, q)) : entries;
}
