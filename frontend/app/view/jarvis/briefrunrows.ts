// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0
//
// The Runs region's row builders: a live session's line, its face, and the window and counts that decide which
// sessions are live. Split from briefrows.ts so the Runs region owns them.
//
// Pure: no React.

import type { AgentVM } from "@/app/view/agents/agentsviewmodel";
import { projectLabel } from "@/app/view/agents/projectlabel";
import { runStopped, type StoppedAgent } from "@/app/view/agents/runstopped";
import {
    ACTIVE_CAP,
    mergeActiveWork,
    SEVEN_DAYS_MS,
    type ActiveWorkRow,
    type AgentRow,
    type RunRow,
} from "./briefingmodel";
import {
    age,
    runKindCounts,
    runType,
    type BriefLine,
    type EffortRef,
    type LineTone,
    type RunKindFilter,
    type RunType,
} from "./briefrows";

const needsEyes = (row: ActiveWorkRow) =>
    row.kind === "blocker" || row.chip?.tone === "blocked" || row.chip?.tone === "asking";
// a run that needs nothing from you reads by how long it has been quiet; anything else by its state
const isDated = (row: ActiveWorkRow) => row.kind === "run" && !needsEyes(row);
// a run quiet past seven days folds, and so does one blocked that long: a week-old block is a leftover the
// Runs count would otherwise call live while nothing runs. An asking row stays, its ask is still open.
const isStale = (row: ActiveWorkRow, now: number) =>
    row.kind === "run" && (isDated(row) || row.chip?.tone === "blocked") && now - row.ts > SEVEN_DAYS_MS;

export function sessionLine(row: ActiveWorkRow, now: number): BriefLine & { stale: boolean } {
    const eyes = needsEyes(row);
    const running = row.chip?.tone === "running";
    const dated = isDated(row);
    const shownAge = age(row.stateTs, now);
    return {
        id: "sessions:" + row.key,
        kind: (eyes ? "!" : running ? "▶" : "·") + " " + row.kind,
        kindTone: eyes ? "asking" : running ? "active" : "muted",
        title: row.name,
        note: "",
        meta: row.meta,
        state: dated ? shownAge : (row.chip?.label ?? row.kind),
        stateTone: eyes ? "asking" : !dated && running ? "ok" : "muted",
        progress: null,
        // a run has a sheet; a blocker or a direct agent has none yet, so its row opens nothing
        target: row.kind === "run" ? { oref: row.oref } : null,
        why: "",
        age: shownAge,
        // the tooltip, and what keeps the filter matching the tab name
        detail: row.tab != null ? row.tab + " · " + row.name : "",
        runOid: row.kind === "run" ? row.oref.replace(/^run:/, "") : undefined,
        agentId: row.kind === "agent" ? row.key.split(":")[1] : undefined,
        runType: row.kind === "run" ? runType(row.mode) : undefined,
        stale: isStale(row, now),
    };
}

export type RunRowFace = {
    type: RunType | "agent" | "conductor" | "worker";
    meta: string;
    elapsed: string;
    state: string;
    stateTone: LineTone;
    dot: "live" | "asking" | "done" | "idle";
    asking: boolean;
    canStop: boolean;
    stopped: boolean;
    // the chunk link's text and tooltip, "" when the run names no loaded initiative
    chunkLabel: string;
    chunkTip: string;
    effortOref: string;
    chunk: string;
    // the run's lead or worker that stopped, and the words that say so on the second line, "" with none
    down: StoppedAgent | null;
    downWords: string;
};

// the state column fits one short word; downWords carries the whole of it
const DOWN_STATE: Record<string, string> = { exited: "exited", silent: "silent", notstarted: "failed" };

// A Runs row (design L266-278, model L1615-1627) from the live Run object and the roster.
export function runRowFace(i: {
    line: BriefLine;
    run?: Run;
    asking: boolean;
    project: string;
    effort?: EffortRef;
    now?: number;
}): RunRowFace {
    const { line, run, now = Date.now() } = i;
    if (run == null) {
        const asking = i.asking || line.state === "asking";
        const waiting = asking || line.stateTone === "asking";
        const isRun = line.runOid != null;
        // only a conductor's row draws an idle agent: it stands for the live work nested under it
        const idle = line.state === "idle";
        return {
            // a run whose Run has not loaded yet is still a run: its badge comes from the snapshot's mode
            type: isRun ? (line.runType ?? "quick run") : (line.role ?? "agent"),
            meta: line.meta,
            elapsed: line.age,
            state: asking ? "asking" : line.state === "working" ? "running" : line.state,
            stateTone: waiting ? "asking" : idle ? "faint" : "active",
            dot: waiting ? "asking" : idle ? "idle" : "live",
            asking,
            canStop: false,
            stopped: false,
            chunkLabel: "",
            chunkTip: "",
            effortOref: "",
            chunk: "",
            down: null,
            downWords: "",
        };
    }
    const orch = run.mode === "orchestrator";
    const status = run.status ?? "";
    const down = runStopped(run);
    // a question its asker stopped on has nobody to take the answer, so the way back comes first
    const asking = i.asking && down == null;
    const [state, stateTone]: [string, LineTone] =
        down != null
            ? [DOWN_STATE[run.leaddown?.state] ?? DOWN_STATE.exited, down.returning ? "muted" : "asking"]
            : asking
              ? ["asking", "asking"]
              : status === "blocked"
                ? ["blocked", "asking"]
                : status === "awaiting-review"
                  ? ["review", "asking"]
                  : status === "cancelled"
                    ? ["stopped", "faint"]
                    : status === "done"
                      ? ["done", "ok"]
                      : status === "planning"
                        ? ["planning", "active"]
                        : ["running", "active"];
    const terminal = status === "done" || status === "cancelled";
    const ref = run.effortref;
    const linked = ref != null && i.effort != null;
    return {
        type: runType(run.mode),
        meta: orch ? `lead · ${i.project}` : `${run.runtime || "claude"} · ${i.project}`,
        // how long it has been down, not how long the run has been in its status
        elapsed: down != null && down.since > 0 ? age(down.since, now) : line.age,
        state,
        stateTone,
        dot:
            stateTone === "asking" ? "asking" : status === "done" ? "done" : terminal || down != null ? "idle" : "live",
        asking,
        canStop: !terminal,
        stopped: status === "cancelled",
        chunkLabel: linked ? ref.chunklabel : "",
        chunkTip: linked ? i.effort.title : "",
        effortOref: linked ? i.effort.oref : "",
        chunk: ref?.chunklabel ?? "",
        down,
        downWords: down == null ? "" : down.returning ? down.word + " · restarting" : down.word,
    };
}

// The Sessions region's rows. Blockers are not among them: they wait on you, so they join the queue
// (buildAttentionQueue). Stale runs leave before the cap: capped first, a window full of week-quiet runs
// drew nothing but the fold, and its "+N more" only fed the fold. The live rows still cap per kind, as the
// legs always did, and the stale ones follow them, drawn only while the fold is open. A run's project is named
// here: the work state gives its path, and the Hub's filter reads the line.
export function sessionWindow(
    legs: { activeRuns: RunRow[]; directAgents: AgentRow[] },
    open: boolean,
    now: number,
    projects: Record<string, { path?: string }>
): { rows: ActiveWorkRow[]; more: number } {
    const activeRuns = legs.activeRuns.map((r) => ({ ...r, project: projectLabel(r.project, projects) }));
    const merged = mergeActiveWork({ activeRuns, blockers: [], directAgents: legs.directAgents });
    const live = merged.filter((r) => !isStale(r, now));
    const perKind = new Map<string, number>();
    const shown = live.filter((r) => {
        const n = (perKind.get(r.kind) ?? 0) + 1;
        perKind.set(r.kind, n);
        return open || n <= ACTIVE_CAP;
    });
    return { rows: [...shown, ...merged.filter((r) => isStale(r, now))], more: live.length - shown.length };
}

// The Runs chips count what the head's "N live" counts: a stale run is stated by its fold, not by a chip.
export function liveRunKindCounts(
    legs: { activeRuns: RunRow[]; directAgents: AgentRow[] },
    now: number
): Record<RunKindFilter, number> {
    const live = mergeActiveWork({ ...legs, blockers: [] }).filter((r) => !isStale(r, now));
    return runKindCounts(
        live.filter((r) => r.kind === "run").map((r) => r.mode),
        live.filter((r) => r.kind === "agent").length
    );
}

type RunsLine = BriefLine & { stale: boolean };
type GroupAgent = Pick<AgentVM, "id" | "name" | "parentTabId" | "state" | "project" | "agent">;
type GroupEffort = Pick<EffortSummary, "oref" | "title" | "done" | "total">;

const counted = (n: number, noun: string) => (n > 0 ? `${n} ${noun}${n === 1 ? "" : "s"}` : "");

// Runs nests a conductor's live work under it, as the Agent tree does: the runs its initiative stamped, and the agents
// whose parent chain reaches it. The conductor's row names the initiative, and stands while the conductor itself idles
// or a kind filter drops it, for as long as anything under it shows. A week-silent run stays in the stale fold.
export function groupUnderConductors(i: {
    lines: RunsLine[];
    agents: GroupAgent[];
    // the initiative each conductor drives, by its tab id
    conductors: Record<string, GroupEffort>;
    // the initiative that started each run, by run oid
    runConductor: Record<string, string | undefined>;
    collapsed: ReadonlySet<string>;
}): RunsLine[] {
    const byId = new Map(i.agents.map((a) => [a.id, a]));
    const conductorOf = new Map<string, string>(); // tab id by the initiative's bare oid
    for (const [tabId, e] of Object.entries(i.conductors)) {
        const oid = e.oref.replace(/^effort:/, "");
        if (byId.has(tabId) && !conductorOf.has(oid)) {
            conductorOf.set(oid, tabId);
        }
    }
    const isConductor = (id: string) => i.conductors[id] != null && byId.has(id);
    const ownerOf = (l: RunsLine): string | undefined => {
        if (l.stale) {
            return undefined;
        }
        if (l.runOid != null) {
            const oid = i.runConductor[l.runOid];
            return oid ? conductorOf.get(oid) : undefined;
        }
        const seen = new Set<string>();
        for (let id = l.agentId; id != null && !seen.has(id); id = byId.get(id)?.parentTabId) {
            if (isConductor(id)) {
                return id;
            }
            seen.add(id);
        }
        return undefined;
    };

    type Group = { id: string; own?: RunsLine; members: RunsLine[] };
    const groups = new Map<string, Group>();
    const order: (RunsLine | Group)[] = [];
    for (const l of i.lines) {
        const c = ownerOf(l);
        if (c == null) {
            order.push(l);
            continue;
        }
        let g = groups.get(c);
        if (g == null) {
            g = { id: c, members: [] };
            groups.set(c, g);
            order.push(g);
        }
        if (l.agentId === c) {
            g.own = l;
        } else {
            g.members.push(l);
        }
    }
    return order.flatMap((o) =>
        "members" in o ? conductorLines(o, byId.get(o.id), i.conductors[o.id], i.collapsed) : [o]
    );
}

function conductorLines(
    g: { id: string; own?: RunsLine; members: RunsLine[] },
    agent: GroupAgent,
    effort: GroupEffort,
    collapsed: ReadonlySet<string>
): RunsLine[] {
    const own = g.own ?? idleConductorLine(agent);
    const runs = g.members.filter((m) => m.runOid != null).length;
    const open = !collapsed.has(g.id);
    const head: RunsLine = {
        ...own,
        title: effort.title,
        meta: [own.meta, `${effort.done}/${effort.total} chunks`].filter(Boolean).join(" · "),
        role: "conductor",
        fold:
            g.members.length > 0
                ? {
                      conductorId: g.id,
                      label: [counted(runs, "run"), counted(g.members.length - runs, "worker")]
                          .filter(Boolean)
                          .join(" · "),
                      open,
                      asking: g.members.filter((m) => m.kindTone === "asking").length,
                  }
                : undefined,
    };
    const nested = open
        ? g.members.map((m): RunsLine => ({ ...m, nested: true, ...(m.runOid == null ? { role: "worker" } : {}) }))
        : [];
    return [head, ...nested];
}

// a conductor with no Runs line of its own (it idles between wakes, or the kind filter left only its runs)
function idleConductorLine(a: GroupAgent): RunsLine {
    const asking = a.state === "asking";
    const working = a.state === "working";
    return {
        id: "sessions:agent:" + a.id,
        kind: (asking ? "!" : working ? "▶" : "·") + " agent",
        kindTone: asking ? "asking" : working ? "active" : "muted",
        title: a.name,
        note: "",
        meta: [a.agent, a.project].filter(Boolean).join(" · "),
        state: asking ? "asking" : working ? "working" : "idle",
        stateTone: asking ? "asking" : working ? "ok" : "faint",
        progress: null,
        target: null,
        why: "",
        age: "",
        detail: a.name,
        agentId: a.id,
        stale: false,
    };
}
