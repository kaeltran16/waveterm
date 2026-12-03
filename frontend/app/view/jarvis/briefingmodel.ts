// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0
//
// The Briefing's pure projection: WorkState + the live agent roster -> render-ready rows. All
// ordering, exact worker suppression, window filtering, wording and navigation normalization happens
// here; React components do not reinterpret wire kinds inline.

import { formatAge, type AgentVM } from "@/app/view/agents/agentsviewmodel";
import { initiativeCard, type InitiativeCardWord } from "./autonomymodel";
import { buildEffortCard, type EffortCardModel } from "./effortmodel";

export const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;

export const chunkKey = (oref: string, label: string) => `chunk:${oref}:${label}`;

// The window a region opens at. This projection produces every row it knows about; the caps are what
// the Brief shows before its regions are expanded, so the hidden rows stay addressable rather than
// being discarded here. capRegion applies them.
export const EFFORT_CAP = 6;
export const ACTIVE_CAP = 8;
export const DELTA_CAP = 5;
export const SHIPPED_CAP = 3;
// a run item with no navtarget: its row has no id of its own
const KEYLESS_RUN_OREF = "run:";

export interface CappedRows<T> {
    rows: T[];
    more: number;
}

// The overflow count is what the cap actually hid, not what it was expected to hide: derived from the
// rows either side of the slice so the "+N more" on a region can never disagree with the rows above it.
export function capRegion<T>(rows: T[], cap: number, expanded: boolean): CappedRows<T> {
    const shown = expanded ? rows : rows.slice(0, cap);
    return { rows: shown, more: rows.length - shown.length };
}

// Initiatives' window: the ones holding blocked work come first, since the Waiting summary names them and the
// region must show them without a click. The rest fill the cap in list order, and the shown cards keep the
// list's order.
export function initiativeWindow<T extends { blockedChunks: unknown[] }>(
    cards: T[],
    cap: number,
    expanded: boolean
): CappedRows<T> {
    if (expanded) {
        return capRegion(cards, cap, true);
    }
    const blocked = cards.filter((c) => c.blockedChunks.length > 0).slice(0, cap);
    const rest = cards.filter((c) => c.blockedChunks.length === 0).slice(0, cap - blocked.length);
    const picked = new Set<T>([...blocked, ...rest]);
    const rows = cards.filter((c) => picked.has(c));
    return { rows, more: cards.length - rows.length };
}

export interface BriefingModelInput {
    state: WorkState;
    agents: AgentVM[];
    actualCursor: number;
    queryStartedAt: number;
    sevenDaysAgo: number;
}

export interface RunRow {
    oref: string;
    oid: string;
    goal: string;
    project: string;
    status: string;
    workerOrefs: string[];
    mode: string;
    ts: number;
    // optional so a RunRow literal built outside projectBriefing still compiles; projectBriefing always fills both
    statusTs?: number; // when the run entered its current status; ts for a run stored before the field
    channelId?: string; // the run's parent channel, which its open asks are loaded under
}
export interface BlockerRow {
    oref: string;
    objective: string;
    blockers: string;
    project: string | null;
    ts: number;
}
export interface AgentRow {
    oref: string;
    id: string;
    name: string;
    task: string;
    runtime: string;
    project: string | null;
    state: "working" | "asking";
    startedTs: number;
}
export interface DeltaRow {
    key: string;
    ts: number;
    kind: string;
    title: string;
    wording: string;
    detail: string | null;
    oref: string | null;
    // the project path, and a run event's initiative: Behind you names the one and folds into the other
    project?: string;
    effortOid?: string;
}
export interface ShippedRow {
    oref: string;
    goal: string;
    project: string;
    summary: string;
    completedTs: number;
    fresh: boolean;
    hasReport: boolean;
    effortOid: string;
    chunkLabel: string;
    mode: string;
}
// one recency-sorted list across runs, blockers and direct agents; the kind badge tells the
// story the old per-leg sub-headers told, so the section reads as one triage queue.
export type ActiveWorkKind = "run" | "blocker" | "agent";
export interface ActiveWorkRow {
    key: string;
    kind: ActiveWorkKind;
    oref: string;
    name: string;
    meta: string;
    chip: { label: string; tone: "blocked" | "asking" | "running" | "muted" } | null;
    // a run's snapshot mode, "" for the other kinds: its type badge before the live Run loads
    mode: string;
    // what the order and the stale fold read: a run's creation time
    ts: number;
    // when the row entered its current state: the time it shows
    stateTs: number;
    // an agent row titled by its task keeps the tab name here
    tab?: string;
}

// calendar-day buckets for the since-last-visit window; empty groups are dropped so a quiet
// day simply doesn't render.
export type DeltaGroupLabel = "Today" | "Yesterday" | "Earlier";
export interface DeltaGroup {
    label: DeltaGroupLabel;
    rows: DeltaRow[];
}
export function groupDelta(delta: DeltaRow[], nowTs: number): DeltaGroup[] {
    const startOfDay = (ts: number) => {
        const d = new Date(ts);
        d.setHours(0, 0, 0, 0);
        return d.getTime();
    };
    const today = startOfDay(nowTs);
    const yesterday = today - 24 * 60 * 60 * 1000;
    const groups: DeltaGroup[] = [
        { label: "Today", rows: [] },
        { label: "Yesterday", rows: [] },
        { label: "Earlier", rows: [] },
    ];
    for (const row of delta) {
        const label: DeltaGroupLabel = row.ts >= today ? "Today" : row.ts >= yesterday ? "Yesterday" : "Earlier";
        groups.find((g) => g.label === label)!.rows.push(row);
    }
    return groups.filter((g) => g.rows.length > 0);
}

// The needs-you queue: one actionable row per waiting thing, replacing the single count banner that
// only ever opened the rail. Rows come from the live attention poll (attentionstore), not the
// snapshot, so an ask raised after the snapshot still appears; the snapshot's own attention items
// stay the delta-dedup key and nothing else.
export type QueueTone = "asking" | "error";
export type QueueNav =
    | { kind: "channel"; channelId: string; runId: string | null }
    | { kind: "effort"; oref: string }
    | { kind: "record"; oref: string }
    | { kind: "oref"; oref: string };
export interface QueueRow {
    key: string;
    title: string;
    source: string;
    detail: string;
    ts: number | null;
    action: string | null;
    nav: QueueNav | null;
    tone: QueueTone;
    // The initiative this waiting thing belongs to: the effort's title joined here from the list the
    // Brief already holds, plus the chunk the run executes. The server sends the oid and the chunk and
    // NOT the title, so the name of an initiative has one source on this surface.
    attrib: string;
    // One derived sentence of context, composed server-side from counts (pkg/jarvis/attention.go).
    why: string;
    // What the decision rests on, rendered as numbered labels. Never controls: the row itself is the
    // button, and a second control inside it is the affordance defect invariant 4 names.
    cites: string[];
    // the raw wire kind and the ids an in-place Approve or Retry acts on (queueAction)
    wireKind: string;
    channelId: string;
    runId: string | null;
    taskId: string;
    retry: boolean;
    // a blocked initiative chunk: what Unblock and Done write to, and the open that lands on it
    chunk?: QueueChunk;
    // an initiative card (autonomymodel): the initiative its buttons act on, its report file ("" before one
    // is written), and the card's detail line
    initiative?: { effortOid: string; report: string };
    subline?: string;
}
// parked: the chunk's initiative is the conductor's, which parks a chunk by blocking it
export type QueueChunk = {
    effortOref: string;
    label: string;
    needs: string;
    latest?: EffortLastNote;
    parked?: boolean;
};

// A queue row is the one region whose destination is not implied by what it is, and without this it has
// none: the decision a row waits on (a plan gate, an escalation, a released task) is resolved by the run
// body, so a row that cannot open its run cannot be acted on at all. A run is addressed through its channel
// because that is what a subject is — the run id rides along so the sheet lands on THAT run rather than on
// whatever the channel last showed. A blocked chunk names no channel and already has a surface of its own, so
// it routes by oref through the same router everything else uses.
export type QueueOpenTarget =
    | { kind: "channel"; channelId: string; runId: string | null }
    | { kind: "oref"; oref: string };

export function queueOpenTarget(nav: QueueNav | null): QueueOpenTarget | null {
    if (nav == null) {
        return null;
    }
    if (nav.kind === "channel") {
        return { kind: "channel", channelId: nav.channelId, runId: nav.runId };
    }
    return nav.oref === "" ? null : { kind: "oref", oref: nav.oref };
}

const WORKFLOW_SCAN_KIND = "workflow-scan";
const ASK_KIND = "ask";
const TAB_OREF_PREFIX = "tab:";
const ANSWER_ACTION = "Answer";

// A direct agent's ask names no channel, only the agent's tab (pkg/jarvis/attention.go); the oref on any
// other item means something else (a workflow scan's), so only the tab: prefix makes it an agent's.
function agentAskTab(a: AttentionItem, channelId: string): string | null {
    return a.kind === ASK_KIND && channelId === "" && a.oref?.startsWith(TAB_OREF_PREFIX) ? a.oref : null;
}

// a worker whose parent's tab is gone: its answer waits on its own tab (pkg/jarvis/attention.go)
const WORKER_ORPHAN_KIND = "worker-orphan";

// a scan's run is its agent's, so the run body has nothing to decide: the picks wait in Usage › Workflow
function queueNav(a: AttentionItem, channelId: string): QueueNav | null {
    if (a.kind === WORKFLOW_SCAN_KIND && a.oref) {
        return { kind: "oref", oref: a.oref };
    }
    const tab = agentAskTab(a, channelId);
    if (tab != null) {
        return { kind: "oref", oref: tab };
    }
    if (a.kind === WORKER_ORPHAN_KIND && a.oref?.startsWith(TAB_OREF_PREFIX)) {
        return { kind: "oref", oref: a.oref };
    }
    return channelId !== ""
        ? { kind: "channel", channelId, runId: a.runid != null && a.runid !== "" ? a.runid : null }
        : null;
}

export function buildAttentionQueue(input: {
    attention: AttentionItem[];
    efforts: EffortCardModel[];
    blockers?: BlockerRow[];
    // the live roster: an agent's ask is named by the agent the Runs row names, not the server's fallback word
    agents?: { id: string; name: string }[];
}): QueueRow[] {
    // an effort the Brief is not holding (archived, or another project's) resolves to no title; the
    // chunk label still names the work, so the row keeps it rather than dropping the attribution.
    const effortTitles = new Map(input.efforts.map((e) => [e.oref.replace(/^effort:/, ""), e.title]));
    const effortsByOid = new Map(input.efforts.map((e) => [e.oref.replace(/^effort:/, ""), e]));
    const agentNames = new Map((input.agents ?? []).map((a) => [TAB_OREF_PREFIX + a.id, a.name]));
    // wire order is the priority claim (gates, then escalations, then asks; oldest first inside a
    // kind — pkg/jarvis/attention.go), so this preserves it rather than re-sorting on age.
    const rows: QueueRow[] = (input.attention ?? []).map((a) => {
        if (initiativeCard(a.kind) != null) {
            return initiativeRow(a, effortsByOid.get(a.effortoid ?? ""));
        }
        const channelId = a.channelid ?? "";
        const tab = agentAskTab(a, channelId);
        const source = (tab != null ? agentNames.get(tab) : undefined) ?? a.source;
        return {
            key: a.key,
            title: a.text,
            source,
            detail: [source, channelId !== "" && a.channelname ? "#" + a.channelname : null]
                .filter((s) => s != null && s !== "")
                .join(" · "),
            ts: a.waitingsince > 0 ? a.waitingsince : null,
            // a standalone item names no channel, so there is no run body to land on; it renders as
            // static info rather than a button that would navigate nowhere (NeedsRow's rule, kept). An
            // agent's ask lands on its agent instead.
            action: tab != null ? ANSWER_ACTION : channelId !== "" ? a.action : null,
            nav: queueNav(a, channelId),
            tone: a.kind === "dag-blocked" ? "error" : "asking",
            attrib:
                a.effortoid != null && a.effortoid !== ""
                    ? [effortTitles.get(a.effortoid) ?? "", a.chunklabel ?? ""].filter((s) => s !== "").join(" · ")
                    : "",
            why: a.why ?? "",
            cites: a.cites ?? [],
            wireKind: a.kind,
            channelId,
            runId: a.runid || null,
            taskId: a.taskid ?? "",
            retry: a.retry === true,
        };
    });
    // blocked chunks and blocked records are attention the server's attention leg never sees. They follow
    // the wire rows rather than compete with them for priority, oldest first among themselves: the longest
    // wait is the likeliest to be stale. One with no recorded age sorts last.
    const blocked: QueueRow[] = [];
    for (const e of input.efforts) {
        for (const c of e.blockedChunks) {
            blocked.push({
                key: "chunk:" + e.oref + ":" + c.label,
                title: c.label,
                source: e.title,
                detail: e.title,
                ts: c.since,
                action: "Open",
                nav: { kind: "effort", oref: e.oref },
                tone: "asking",
                // a blocked chunk IS the initiative's row, so naming the initiative again beside the
                // chunk would say the same thing twice; detail already carries the title.
                attrib: "",
                why: c.needs,
                cites: [],
                wireKind: "chunk-blocked",
                channelId: "",
                runId: null,
                taskId: "",
                retry: false,
                chunk: {
                    effortOref: e.oref,
                    label: c.label,
                    needs: c.needs,
                    latest: c.latest,
                    parked: e.autonomy != null,
                },
            });
        }
    }
    // a record with blockers waits on you as much as a gate does (design L1010: everything that needs you
    // is in this one queue), so it leaves Runs and joins here, opening its record.
    for (const b of input.blockers ?? []) {
        blocked.push({
            key: "blocker:" + b.oref,
            wireKind: "blocker",
            title: b.objective,
            source: b.project ?? "",
            detail: b.project ?? "",
            ts: b.ts,
            action: "Open",
            nav: b.oref !== "" ? { kind: "record", oref: b.oref } : null,
            tone: "asking",
            attrib: "",
            why: b.blockers,
            cites: [],
            channelId: "",
            runId: null,
            taskId: "",
            retry: false,
        });
    }
    const age = (r: QueueRow) => r.ts ?? Number.POSITIVE_INFINITY;
    rows.push(...blocked.sort((a, b) => age(a) - age(b)));
    return rows;
}

// An initiative card reads under its initiative's title: the server's text is the tail after the dash, its
// why the line below, its reason the meta (pkg/jarvis attentioninitiative.go). It opens the initiative.
function initiativeRow(a: AttentionItem, effort: EffortCardModel | undefined): QueueRow {
    const oid = a.effortoid ?? "";
    return {
        key: a.key,
        title: effort?.title ?? a.source,
        source: effort?.title ?? a.source,
        detail: a.reason ?? "",
        ts: a.waitingsince > 0 ? a.waitingsince : null,
        action: null,
        nav: oid !== "" ? { kind: "effort", oref: "effort:" + oid } : null,
        tone: "asking",
        attrib: "",
        why: a.text,
        cites: a.cites ?? [],
        wireKind: a.kind,
        channelId: "",
        runId: null,
        taskId: "",
        retry: false,
        initiative: { effortOid: oid, report: effort?.autonomy?.report ?? "" },
        subline: a.why ?? "",
    };
}

export interface QueueSummary {
    title: string;
    detail: string;
    oldestTs: number | null;
}

const RUN_UNVERIFIED_KIND = "run-unverified";
const RUN_LAND_HELD_KIND = "run-land-held";

// The one source of a row's kind word: the design's four (design L1010-1013), plus the two run states and the
// orphaned worker, which name what is waiting better than "blocked" does. Every wire kind reads as one of them.
export function queueKindLabel(
    row: QueueRow
): "ask" | "failed" | "blocked" | "workflow scan" | "unverified" | "land held" | "orphaned" | InitiativeCardWord {
    const card = initiativeCard(row.wireKind);
    if (card != null) {
        return card.word;
    }
    switch (row.wireKind) {
        case WORKFLOW_SCAN_KIND:
            return "workflow scan";
        case "ask":
        case "escalation":
            return "ask";
        case "dag-blocked":
            return row.retry ? "failed" : "blocked";
        case RUN_UNVERIFIED_KIND:
            return "unverified";
        case RUN_LAND_HELD_KIND:
            return "land held";
        case WORKER_ORPHAN_KIND:
            return "orphaned";
        default:
            return "blocked";
    }
}

export type QueueAct = {
    label:
        | "Retry"
        | "Acknowledge"
        | "Open"
        | "Answer"
        | "Unblock"
        | "Done"
        | "Retry land"
        | "Dismiss"
        | "Keep going"
        | "Stop"
        | "Report"
        | "Merge"
        | "Ack";
    kind:
        | "retry-dag"
        | "ack-run"
        | "ack-orphan"
        | "open"
        | "unblock-chunk"
        | "done-chunk"
        | "land-run"
        | "dismiss-land"
        | "keep-going"
        | "stop-initiative"
        | "open-report"
        | "merge-initiative"
        | "ack-initiative";
    // the row's one filled button (an initiative's Merge)
    primary?: boolean;
};

// What the row's button does in place (design L1598-1609). Retry needs the exact task the server named;
// without it the row opens its run rather than guessing one. An agent's ask opens its agent, which is where
// it is answered, so its open reads as the Runs row's Answer.
export function queueAction(row: QueueRow): QueueAct {
    if (row.wireKind === ASK_KIND && row.channelId === "" && row.nav?.kind === "oref") {
        return { label: "Answer", kind: "open" };
    }
    if (row.wireKind === "dag-blocked" && row.retry && row.taskId !== "" && row.runId != null) {
        return { label: "Retry", kind: "retry-dag" };
    }
    if (row.wireKind === RUN_UNVERIFIED_KIND && row.channelId !== "" && row.runId != null) {
        return { label: "Acknowledge", kind: "ack-run" };
    }
    if (row.wireKind === WORKER_ORPHAN_KIND && row.nav?.kind === "oref") {
        return { label: "Acknowledge", kind: "ack-orphan" };
    }
    return { label: "Open", kind: "open" };
}

// A blocked chunk is often stale (its last note says the blocker cleared), so its row settles it in place:
// Unblock returns it to pending, Done finishes it. The row's own click still opens it.
const CHUNK_ACTS: QueueAct[] = [
    { label: "Unblock", kind: "unblock-chunk" },
    { label: "Done", kind: "done-chunk" },
];

// a held land is landed again or dismissed in place, the verbs the pet offers for the same item (petacts.ts)
const LAND_ACTS: QueueAct[] = [
    { label: "Retry land", kind: "land-run" },
    { label: "Dismiss", kind: "dismiss-land" },
];

// every button a row carries, in order. A row with no chunk and nowhere to open carries none: its Open
// would do nothing, so the row stays static info.
export function queueActions(row: QueueRow): QueueAct[] {
    if (row.chunk != null) {
        return CHUNK_ACTS;
    }
    const card = initiativeCard(row.wireKind);
    if (card != null) {
        return card.acts;
    }
    if (queueOpenTarget(row.nav) == null) {
        return [];
    }
    if (row.wireKind === RUN_LAND_HELD_KIND && row.channelId !== "" && row.runId != null) {
        return LAND_ACTS;
    }
    return [queueAction(row)];
}

// Unblock and Done hide their chunk at the click, since the snapshot that lists it blocked reloads ~14s
// later. A snapshot whose query started after the act has read the write and decides again; one already in
// flight when the user clicked has not, so the hide holds through it.
export function withoutSettledChunks(
    efforts: EffortCardModel[],
    settled: Map<string, number>,
    snapshotTs: number
): EffortCardModel[] {
    if (settled.size === 0) {
        return efforts;
    }
    return efforts.map((e) => {
        const kept = e.blockedChunks.filter((c) => {
            const at = settled.get(chunkKey(e.oref, c.label));
            return at == null || snapshotTs > at;
        });
        return kept.length === e.blockedChunks.length ? e : { ...e, blockedChunks: kept };
    });
}

// mark seen moves the visit cursor at once and the snapshot's only on the reload, so what has been seen is
// the later of the two
export function effectiveCursor(snapshotCursor: number, visitCursor: number | null | undefined): number {
    return visitCursor == null ? snapshotCursor : Math.max(snapshotCursor, visitCursor);
}

// the rows Acknowledge all settles: exactly the ones whose own button is Acknowledge
export function ackableRuns(rows: QueueRow[]): { channelId: string; runId: string }[] {
    return rows
        .filter((r) => queueAction(r).kind === "ack-run")
        .map((r) => ({ channelId: r.channelId, runId: r.runId! }));
}

export const KIND_PLURAL: Record<ReturnType<typeof queueKindLabel>, string> = {
    ask: "asks",
    failed: "failed",
    blocked: "blocked",
    "workflow scan": "workflow scans",
    unverified: "unverified",
    "land held": "held lands",
    orphaned: "orphaned",
    "check-in": "check-ins",
    review: "reviews",
    held: "held",
    done: "done",
};

// one count per kind word in queue order (design L1010-1013), then how many initiatives the blocked chunks span: ten blockers
// read as "10 blocked", not as the word ten times, and one reads as "1 blocked", so every part is a count
export function summarizeAttentionQueue(rows: QueueRow[], now: number): QueueSummary | null {
    if (rows.length === 0) {
        return null;
    }
    const oldestTs = rows.reduce<number | null>(
        (o, r) => (r.ts == null ? o : o == null ? r.ts : Math.min(o, r.ts)),
        null
    );
    const n = rows.length;
    const kinds = new Map<ReturnType<typeof queueKindLabel>, number>();
    for (const r of rows) {
        const k = queueKindLabel(r);
        kinds.set(k, (kinds.get(k) ?? 0) + 1);
    }
    const parts = [...kinds].map(([k, c]) => `${c} ${c === 1 ? k : KIND_PLURAL[k]}`);
    const initiatives = new Set(rows.flatMap((r) => (r.chunk != null ? [r.chunk.effortOref] : []))).size;
    if (initiatives > 0) {
        parts.push(`${initiatives} initiative${initiatives === 1 ? "" : "s"}`);
    }
    if (oldestTs != null) {
        parts.push(`oldest ${formatAge(now - oldestTs)}`);
    }
    return {
        title: `${n} ${n === 1 ? "thing is" : "things are"} waiting on you`,
        detail: parts.join(" · "),
        oldestTs,
    };
}

// needing-eyes first (blocked run / blocker / asking agent), recency within tier, identity last.
// an agent's ts is when its state last changed, which every new turn moves, so ordering by it
// reshuffled the list: agents follow the dated rows of their tier in the order they arrive (the roster).
export function mergeActiveWork(input: {
    activeRuns: RunRow[];
    blockers: BlockerRow[];
    directAgents: AgentRow[];
}): ActiveWorkRow[] {
    const agentOrder = new Map(input.directAgents.map((a, i) => ["agent:" + a.id, i]));
    const rows: ActiveWorkRow[] = [
        ...input.activeRuns.map((r) => ({
            // a run with no navtarget has no id of its own: its ts names it, so its key never waits on another row
            key: r.oref === KEYLESS_RUN_OREF ? "run:" + r.oref + ":" + r.ts : "run:" + r.oref,
            kind: "run" as const,
            oref: r.oref,
            name: r.goal,
            meta: [r.project, r.status].filter(Boolean).join(" · "),
            chip:
                r.status === "blocked"
                    ? { label: "blocked", tone: "blocked" as const }
                    : { label: r.status || "running", tone: "running" as const },
            mode: r.mode,
            ts: r.ts,
            stateTs: r.statusTs ?? r.ts,
        })),
        ...input.blockers.map((b) => ({
            key: "blocker:" + b.oref,
            kind: "blocker" as const,
            oref: b.oref,
            name: b.objective,
            meta: b.blockers,
            chip: b.project == null ? { label: "Unscoped record", tone: "muted" as const } : null,
            mode: "",
            ts: b.ts,
            stateTs: b.ts,
        })),
        ...input.directAgents.map((a) => ({
            key: "agent:" + a.id,
            kind: "agent" as const,
            oref: a.oref,
            name: a.task || a.name,
            tab: a.task && a.task !== a.name ? a.name : undefined,
            meta: [a.runtime, a.project].filter(Boolean).join(" · "),
            chip: { label: a.state, tone: a.state === "asking" ? ("asking" as const) : ("running" as const) },
            mode: "",
            ts: a.startedTs,
            stateTs: a.startedTs,
        })),
    ];
    return uniqueKeys(
        rows.sort((x, y) => {
            const s = (r: ActiveWorkRow) =>
                r.kind === "blocker" || (r.chip != null && (r.chip.tone === "blocked" || r.chip.tone === "asking"))
                    ? 0
                    : 1;
            const d = s(x) - s(y);
            if (d !== 0) {
                return d;
            }
            const ax = agentOrder.get(x.key);
            const ay = agentOrder.get(y.key);
            if (ax != null || ay != null) {
                return (ax ?? -1) - (ay ?? -1);
            }
            const t = y.ts - x.ts;
            if (t !== 0) {
                return t;
            }
            return x.key < y.key ? -1 : x.key > y.key ? 1 : 0;
        })
    );
}

// A key names the thing, never where it sits: a position suffix moved every later row's id when a row arrived
// above it, so the cursor fell back to the first row and the rest replayed their entrance. Only rows whose key is
// exactly equal (two keyless runs with one ts) take an ordinal among the identical ones.
function uniqueKeys(rows: ActiveWorkRow[]): ActiveWorkRow[] {
    const byKey = new Map<string, number>();
    for (const r of rows) {
        byKey.set(r.key, (byKey.get(r.key) ?? 0) + 1);
    }
    const seen = new Map<string, number>();
    return rows.map((r) => {
        let key = r.key;
        if ((byKey.get(key) ?? 0) > 1) {
            const ordinal = seen.get(key) ?? 0;
            seen.set(key, ordinal + 1);
            key += ":" + ordinal;
        }
        return key === r.key ? r : { ...r, key };
    });
}

export type SourceLeg = "Runs" | "Records" | "Initiatives";

// The legs a partial snapshot could not read, in the order the Brief names them. Sessions is left out: the Brief
// projects no row from it, and a cold transcript scan reports it incomplete on routine launches.
export function missingLegs(sources: SourceHealth): SourceLeg[] {
    const legs: [boolean, SourceLeg][] = [
        [sources.runs, "Runs"],
        [sources.dossiers, "Records"],
        [sources.efforts, "Initiatives"],
    ];
    return legs.filter(([ok]) => ok !== true).map(([, leg]) => leg);
}
export interface SourceHealthSummary {
    complete: boolean;
    missingLegs: SourceLeg[];
    attentionState: string;
}
export interface BriefingModel {
    activeRuns: RunRow[];
    blockers: BlockerRow[];
    directAgents: AgentRow[];
    delta: DeltaRow[];
    shipped: ShippedRow[];
    efforts: EffortCardModel[];
    health: SourceHealthSummary;
    counts: { runs: number; agents: number; delta: number; shipped: number };
}

// the ledger retains no dossier status-transition history; "Record updated · current status: X" is
// the honest shape of a dossier's UpdatedTs event (detail arrives as "status: X").
function dossierWording(detail: string | undefined): string {
    if (detail != null && detail.startsWith("status: ")) {
        return "Record updated · current status: " + detail.slice("status: ".length);
    }
    return "Record updated";
}

const RUN_EVENTS = new Set(["run-created", "run-done"]);

const DELTA_WORDING: Record<string, string> = {
    "run-created": "Run started",
    "run-done": "Run completed",
    decision: "Decision recorded",
};

// exact identity only: a delta attention event and the current attention item come from the same
// GatherAttention read, so the (ts, title, detail) triple is exact, never fuzzy.
function matchesAttention(ev: TimelineEvent, items: ActiveWorkItem[]): boolean {
    return items.some(
        (a) => a.kind === "attention" && a.ts === ev.ts && a.title === ev.title && a.detail === ev.detail
    );
}

function sortBy<T>(rows: T[], score: (r: T) => number, tsOf: (r: T) => number, idOf: (r: T) => string): T[] {
    return [...rows].sort((a, b) => {
        const s = score(a) - score(b);
        if (s !== 0) {
            return s;
        }
        const t = tsOf(b) - tsOf(a); // timestamp descending
        if (t !== 0) {
            return t;
        }
        return idOf(a) < idOf(b) ? -1 : idOf(a) > idOf(b) ? 1 : 0; // stable identity
    });
}

export function projectBriefing(input: BriefingModelInput): BriefingModel {
    const { state, agents, actualCursor, queryStartedAt } = input;
    const projects = state.projects ?? [];

    // the snapshot's attention items are the delta-dedup key and nothing else — the rendered queue
    // reads the live poll (buildAttentionQueue), so these are never projected into a row.
    const attentionItems = projects.flatMap((p) => p.active ?? []).filter((a) => a.kind === "attention");

    // active runs + blocked records
    const runItems = projects.flatMap((p) => p.active ?? []).filter((a) => a.kind === "run");
    const activeRuns: RunRow[] = sortBy(
        runItems.map((a) => ({
            oref: a.navtarget ?? KEYLESS_RUN_OREF,
            oid: (a.navtarget ?? "").replace(/^run:/, ""),
            goal: a.title,
            project: a.project,
            status:
                a.detail != null && a.detail.startsWith("status: ")
                    ? a.detail.slice("status: ".length)
                    : (a.detail ?? ""),
            workerOrefs: a.workerorefs ?? [],
            mode: a.mode ?? "",
            ts: a.ts,
            statusTs: a.statusts || a.ts,
            channelId: a.channeloid ?? "",
        })),
        (r) => (r.status === "blocked" ? 0 : 1),
        (r) => r.ts,
        (r) => r.oref
    );

    const blockerItems = projects.flatMap((p) => p.active ?? []).filter((a) => a.kind === "blocker");
    const blockers: BlockerRow[] = sortBy(
        blockerItems.map((a) => ({
            oref: a.navtarget ?? "",
            objective: a.title,
            blockers: a.detail ?? "",
            project: (a.project ?? "") === "" ? null : a.project,
            ts: a.ts,
        })),
        () => 0,
        (b) => b.ts,
        (b) => b.oref
    );

    // direct agents: only working/asking roster rows, never terminal/background/idle; a row whose
    // tab oref belongs to an active run is represented by the Run only — no fallback dedup. Asking
    // first, then roster order: startedTs is time in the current state, too restless to sort on.
    const runWorkerOrefs = new Set(activeRuns.flatMap((r) => r.workerOrefs));
    const directAgents: AgentRow[] = agents
        .filter(
            (a) =>
                (a.state === "working" || a.state === "asking") &&
                a.kind !== "terminal" &&
                a.kind !== "background" &&
                !runWorkerOrefs.has("tab:" + a.id)
        )
        .map((a) => ({
            oref: "agent:" + a.id,
            id: a.id,
            name: a.name,
            task: a.task ?? a.name,
            runtime: a.agent ?? "",
            project: a.project ?? null,
            state: a.state as "working" | "asking",
            startedTs: queryStartedAt - (a.state === "asking" ? (a.blockedMs ?? 0) : (a.activeMs ?? 0)),
        }))
        .sort((x, y) => (x.state === "asking" ? 0 : 1) - (y.state === "asking" ? 0 : 1));

    // shipped: only the rolling seven-day window (the server may return more when the cursor is
    // older than seven days); `fresh` when the matching run-done event is in the client-side delta.
    // newest first across projects: the server sorts within each project, and projects by path.
    const shippedItems = projects.flatMap((p) => p.shipped ?? []);
    const windowedShipped = shippedItems
        .filter((s) => s.completedts >= input.sevenDaysAgo)
        .sort((a, b) => b.completedts - a.completedts);

    // delta: client-side window back to actualCursor (the server fetched since min(cursor, 7d)),
    // minus current-attention duplicates, minus completions promoted into the shipped section.
    const rawDelta = projects
        .flatMap((p) => p.delta ?? [])
        .filter((ev) => ev.ts >= actualCursor && ev.kind !== "session" && !matchesAttention(ev, attentionItems));
    const promotedOrefs = new Set(windowedShipped.map((s) => "run:" + s.runoid));
    // a shipped run's start and finish both repeat its Shipped row. Newest first across projects, as Shipped
    // is: the server groups the delta per project and orders the projects by path, so "" (decisions,
    // records) would otherwise lead.
    const delta: DeltaRow[] = rawDelta
        .filter((ev) => !RUN_EVENTS.has(ev.kind) || !promotedOrefs.has(ev.navtarget ?? ""))
        .map((ev) => {
            const wording = ev.kind === "dossier" ? dossierWording(ev.detail) : (DELTA_WORDING[ev.kind] ?? ev.kind);
            return {
                key: ev.kind + ":" + ev.ts + ":" + ev.title,
                ts: ev.ts,
                kind: ev.kind,
                title: ev.title,
                wording,
                detail: ev.detail ?? null,
                oref: ev.navtarget || null,
                project: ev.project ?? "",
                effortOid: ev.effortoid ?? "",
            };
        })
        .sort((a, b) => b.ts - a.ts || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));

    const shipped: ShippedRow[] = windowedShipped.map((s) => ({
        oref: "run:" + s.runoid,
        goal: s.goal,
        project: s.project,
        summary: s.summary ?? "",
        completedTs: s.completedts,
        fresh: rawDelta.some((ev) => ev.kind === "run-done" && ev.navtarget === "run:" + s.runoid),
        hasReport: s.hasreport === true,
        effortOid: s.effortoid ?? "",
        chunkLabel: s.chunklabel ?? "",
        mode: s.mode ?? "",
    }));

    const missing = missingLegs(state.sources);

    // efforts: non-archived only, newest-updated first (the wire already sorts; the defensive sort
    // keeps the projection total regardless of server ordering).
    const effortCards = (state.efforts ?? [])
        .filter((e) => e.status !== "archived")
        .sort((a, b) => b.updatedts - a.updatedts)
        .map(buildEffortCard);

    return {
        activeRuns,
        blockers,
        directAgents,
        delta,
        shipped,
        efforts: effortCards,
        health: { complete: missing.length === 0, missingLegs: missing, attentionState: state.sources.attention },
        counts: { runs: activeRuns.length, agents: directAgents.length, delta: delta.length, shipped: shipped.length },
    };
}
