// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0
//
// The Runs region's row builders: a live session's line, its face, and the window and counts that decide which
// sessions are live. Split from briefrows.ts so the Runs region owns them.
//
// Pure: no React.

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
    type: RunType | "agent";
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
    // what Answer does: a run answers in its sheet, loaded or not; a direct agent's is on the Agent surface
    answer: "sheet" | "agent" | null;
};

// A Runs row (design L266-278, model L1615-1627) from the live Run object and the roster.
export function runRowFace(i: {
    line: BriefLine;
    run?: Run;
    asking: boolean;
    project: string;
    effort?: EffortRef;
}): RunRowFace {
    const { line, run } = i;
    if (run == null) {
        const asking = i.asking || line.state === "asking";
        const waiting = asking || line.stateTone === "asking";
        const isRun = line.runOid != null;
        return {
            // a run whose Run has not loaded yet is still a run: its badge comes from the snapshot's mode
            type: isRun ? (line.runType ?? "quick run") : "agent",
            meta: line.meta,
            elapsed: line.age,
            state: asking ? "asking" : line.state === "working" ? "running" : line.state,
            stateTone: waiting ? "asking" : "active",
            dot: waiting ? "asking" : "live",
            asking,
            canStop: false,
            stopped: false,
            chunkLabel: "",
            chunkTip: "",
            effortOref: "",
            chunk: "",
            answer: isRun ? "sheet" : line.agentId != null ? "agent" : null,
        };
    }
    const orch = run.mode === "orchestrator";
    const status = run.status ?? "";
    const [state, stateTone]: [string, LineTone] = i.asking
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
        elapsed: line.age,
        state,
        stateTone,
        dot: stateTone === "asking" ? "asking" : terminal ? (status === "done" ? "done" : "idle") : "live",
        asking: i.asking,
        canStop: !terminal,
        stopped: status === "cancelled",
        chunkLabel: linked ? ref.chunklabel : "",
        chunkTip: linked ? i.effort.title : "",
        effortOref: linked ? i.effort.oref : "",
        chunk: ref?.chunklabel ?? "",
        answer: "sheet",
    };
}

// The Sessions region's rows. Blockers are not among them: they wait on you, so they join the queue
// (buildAttentionQueue). Stale runs leave before the cap: capped first, a window full of week-quiet runs
// drew nothing but the fold, and its "+N more" only fed the fold. The live rows still cap per kind, as the
// legs always did, and the stale ones follow them, drawn only while the fold is open.
export function sessionWindow(
    legs: { activeRuns: RunRow[]; directAgents: AgentRow[] },
    open: boolean,
    now: number
): { rows: ActiveWorkRow[]; more: number } {
    const merged = mergeActiveWork({ activeRuns: legs.activeRuns, blockers: [], directAgents: legs.directAgents });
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
