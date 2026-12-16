// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0
//
// The Runs region's row builders: a live session's line, its face, and the window and counts that decide which
// sessions are live. Split from briefrows.ts so the Runs region owns them.
//
// Pure: no React.

import type { AgentVM } from "@/app/view/agents/agentsviewmodel";
import { projectLabel } from "@/app/view/agents/projectlabel";
import { isTerminal } from "@/app/view/agents/runmodel";
import { runStopped, type StoppedAgent } from "@/app/view/agents/runstopped";
import {
    chunkCount,
    ownedWord,
    STANDING_WORDS,
    type AgentStanding,
    type WaitOwner,
} from "@/app/view/agents/statuswords";
import {
    ACTIVE_CAP,
    mergeActiveWork,
    needsEyes,
    SEVEN_DAYS_MS,
    type ActiveWorkRow,
    type AgentRow,
    type RunRow,
} from "./briefingmodel";
import {
    age,
    LINE_TONE,
    runKindCounts,
    runType,
    type BriefLine,
    type EffortRef,
    type LineTone,
    type RunKindFilter,
    type RunRead,
    type RunType,
} from "./briefrows";

// a run quiet past seven days folds, unless it needs you: a week-old block its lead never came back to is a leftover the
// Runs count would otherwise call live (runLive in statuswords.ts, the Cockpit's count of the same runs)
const isStale = (row: ActiveWorkRow, now: number) =>
    row.kind === "run" && !row.needsYou && now - row.ts > SEVEN_DAYS_MS;

// what does not hold its run: a check nobody made of a finished one, and a scan's picks, which wait at its agent
const HOLDS_NO_RUN = new Set(["run-unverified", "workflow-scan"]);

// the runs the needs-you list names, by id. leadOf gives a task worker's run its lead's, whose row it is
export function runsThatNeedYou(items: AttentionItem[], leadOf: (runId: string) => string): Set<string> {
    return new Set(items.filter((a) => a.runid && !HOLDS_NO_RUN.has(a.kind)).map((a) => leadOf(a.runid)));
}

// A run's word, and who has what holds it. A held run reads in its owner's tone, amber for you alone.
function runState(run: BriefLine["run"]): { state: string; stateTone: LineTone } {
    const { word, owner } = run ?? { word: null, owner: null };
    if (word == null) {
        return { state: "", stateTone: "faint" };
    }
    if (owner != null) {
        return { state: ownedWord(word.text, owner), stateTone: owner === "you" ? "asking" : "muted" };
    }
    const returning = word.key === "stopped" && word.tone === "muted";
    return { state: returning ? word.text + " · restarting" : word.text, stateTone: LINE_TONE[word.tone] };
}

// read: what the run itself says, undefined until it loads. owner: its lead or conductor, when one of them has its wait
export function sessionLine(
    row: ActiveWorkRow,
    now: number,
    read?: RunRead,
    owner: WaitOwner | null = null
): BriefLine & { stale: boolean } {
    const eyes = needsEyes(row);
    const running = row.chip?.tone === "running";
    const isRun = row.kind === "run";
    const run = isRun ? { word: read?.word ?? null, owner: row.needsYou ? "you" : owner } : undefined;
    const chipTone = eyes ? "asking" : running ? "active" : "faint";
    return {
        id: "sessions:" + row.key,
        kind: (eyes ? "!" : running ? "▶" : "·") + " " + row.kind,
        kindTone: eyes ? "asking" : running ? "active" : "muted",
        title: read?.title ?? row.name,
        note: "",
        meta: row.meta,
        ...(isRun ? runState(run) : { state: row.chip?.label ?? row.kind, stateTone: chipTone }),
        progress: null,
        // a run has a sheet; a blocker or a direct agent has none yet, so its row opens nothing
        target: isRun ? { oref: row.oref } : null,
        why: "",
        age: age(row.stateTs, now),
        // the tooltip, and what keeps the filter matching the tab name
        detail: row.tab != null ? row.tab + " · " + row.name : "",
        runOid: isRun ? row.oref.replace(/^run:/, "") : undefined,
        run,
        agentId: row.kind === "agent" ? row.key.split(":")[1] : undefined,
        runType: isRun ? runType(row.mode) : undefined,
        stale: isStale(row, now),
    };
}

export type RunRowFace = {
    type: RunType | "agent" | "conductor" | "worker";
    meta: string;
    elapsed: string;
    state: string;
    stateTone: LineTone;
    dot: "live" | "asking" | "done" | "error" | "idle";
    asking: boolean;
    canCancel: boolean;
    cancelled: boolean;
    // the chunk link's text and tooltip, "" when the run names no loaded initiative
    chunkLabel: string;
    chunkTip: string;
    effortOref: string;
    chunk: string;
    // the run's lead or worker that stopped: its way back
    down: StoppedAgent | null;
};

const DOT: Record<LineTone, RunRowFace["dot"]> = {
    active: "live",
    asking: "asking",
    ok: "done",
    error: "error",
    muted: "idle",
    faint: "idle",
};

// A Runs row (design L266-278, model L1615-1627) from its line, the live Run object and the roster.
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
        return {
            // a run whose Run has not loaded yet is still a run: its badge comes from the snapshot's mode
            type: line.runOid != null ? (line.runType ?? "quick run") : (line.role ?? "agent"),
            meta: line.meta,
            elapsed: line.age,
            state: line.state,
            stateTone: line.stateTone,
            dot: DOT[line.stateTone],
            asking: i.asking,
            canCancel: false,
            cancelled: false,
            chunkLabel: "",
            chunkTip: "",
            effortOref: "",
            chunk: "",
            down: null,
        };
    }
    const down = runStopped(run);
    // a question its asker stopped on has nobody to take the answer, so the way back comes first
    const asking = i.asking && down == null;
    // the roster knows of the question up to a poll before the needs-you list does
    const { state, stateTone } = runState({
        word: line.run?.word ?? null,
        owner: line.run?.owner ?? (asking ? "you" : null),
    });
    const ref = run.effortref;
    const linked = ref != null && i.effort != null;
    return {
        type: runType(run.mode),
        meta: run.mode === "orchestrator" ? `lead · ${i.project}` : `${run.runtime || "claude"} · ${i.project}`,
        // how long it has been down, not how long the run has been in its status
        elapsed: down != null && down.since > 0 ? age(down.since, now) : line.age,
        state,
        stateTone,
        dot: DOT[stateTone],
        asking,
        canCancel: !isTerminal(run.status),
        cancelled: run.status === "cancelled",
        chunkLabel: linked ? ref.chunklabel : "",
        chunkTip: linked ? i.effort.title : "",
        effortOref: linked ? i.effort.oref : "",
        chunk: ref?.chunklabel ?? "",
        down,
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
    projects: Record<string, { path?: string }>,
    needsYou?: ReadonlySet<string>
): { rows: ActiveWorkRow[]; more: number } {
    const activeRuns = legs.activeRuns.map((r) => ({ ...r, project: projectLabel(r.project, projects) }));
    const merged = mergeActiveWork({ activeRuns, blockers: [], directAgents: legs.directAgents, needsYou });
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
    now: number,
    needsYou?: ReadonlySet<string>
): Record<RunKindFilter, number> {
    const live = mergeActiveWork({ ...legs, blockers: [], needsYou }).filter((r) => !isStale(r, now));
    return runKindCounts(
        live.filter((r) => r.kind === "run").map((r) => r.mode),
        live.filter((r) => r.kind === "agent").length
    );
}

type RunsLine = BriefLine & { stale: boolean };
type GroupAgent = Pick<AgentVM, "id" | "name" | "parentTabId" | "state" | "project" | "agent">;
type GroupEffort = Pick<EffortSummary, "oref" | "title" | "done" | "total" | "chunks">;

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
    // each roster agent's standing (standingsAtomFor)
    standings: Record<string, AgentStanding>;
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
    return order.flatMap((o) => {
        if (!("members" in o)) {
            return [o];
        }
        const agent = byId.get(o.id);
        const own = o.own ?? standingLine(agent, i.standings[o.id] ?? agent.state);
        return conductorLines({ ...o, own }, i.conductors[o.id], i.collapsed);
    });
}

function conductorLines(
    g: { id: string; own: RunsLine; members: RunsLine[] },
    effort: GroupEffort,
    collapsed: ReadonlySet<string>
): RunsLine[] {
    const { own } = g;
    const runs = g.members.filter((m) => m.runOid != null).length;
    const open = !collapsed.has(g.id);
    const { done, total } = chunkCount(effort);
    const head: RunsLine = {
        ...own,
        title: effort.title,
        meta: [own.meta, `${done}/${total} chunks`].filter(Boolean).join(" · "),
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

// a conductor with no Runs line of its own (it waits between wakes, or the kind filter left only its runs)
function standingLine(a: GroupAgent, standing: AgentStanding): RunsLine {
    const asking = standing === "asking";
    const working = standing === "working";
    const { text, tone } = STANDING_WORDS[standing];
    return {
        id: "sessions:agent:" + a.id,
        kind: (asking ? "!" : working ? "▶" : "·") + " agent",
        kindTone: asking ? "asking" : working ? "active" : "muted",
        title: a.name,
        note: "",
        meta: [a.agent, a.project].filter(Boolean).join(" · "),
        state: text,
        stateTone: LINE_TONE[tone],
        progress: null,
        target: null,
        why: "",
        age: "",
        detail: a.name,
        agentId: a.id,
        stale: false,
    };
}
