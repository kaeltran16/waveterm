// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0
//
// The Brief's one-line rows. The regions used to draw four row shapes: a card per waiting item, the whole
// effort card per initiative, a session row and a past row. Each is now the same line: a kind or a progress
// bar, the title with a muted tail, a meta column and a state. A row opens its sheet in one click, which is
// where every action lives, so a line carries where it goes and nothing it could do in place.
//
// Pure: no React.

import { formatAge, formatAgeShort } from "@/app/view/agents/agentsviewmodel";
import { projectLabel } from "@/app/view/agents/projectlabel";
import { runTitle } from "@/app/view/agents/runlineage";
import type { runWord, WaitOwner, WordTone } from "@/app/view/agents/statuswords";
import { parseAddress, type OpenTarget } from "./address";
import { autonomyFace, type AutonomyFace } from "./autonomymodel";
import {
    queueAction,
    queueKindLabel,
    queueOpenTarget,
    type AgentRow,
    type DeltaGroup,
    type DeltaRow,
    type QueueOpenTarget,
    type QueueRow,
    type RunRow,
    type ShippedRow,
} from "./briefingmodel";
import { headline, noteBody } from "./effortfeed";
import type { EffortCardModel } from "./effortmodel";
import type { InitiativeWait } from "./initiativewaits";
import { shortTitle } from "./runreport";

export { shortTitle };

export type LineTone = "ok" | "active" | "asking" | "error" | "muted" | "faint";
export type LineTarget = { queue: QueueOpenTarget } | { oref: string } | null;

// what a run says of itself: its name, and its word. Hub reads both off the run, never off the snapshot's item, which is
// as old as the snapshot and carries no land
export type RunRead = { title: string; word: RunWord };
export type RunWord = ReturnType<typeof runWord>;

export type BriefLine = {
    // region-prefixed: one object can sit in two regions, and j/k has to see both rows
    id: string;
    kind: string;
    kindTone: LineTone;
    title: string;
    note: string;
    meta: string;
    state: string;
    stateTone: LineTone;
    progress: { done: number; total: number; pct: number } | null;
    target: LineTarget;
    // the per-region fields the design's row anatomies read; "" where a region has none
    why: string;
    age: string;
    detail: string;
    runOid?: string;
    // Runs: the run's word, null until it loads, and who has what holds it
    run?: { word: RunWord | null; owner: WaitOwner | null };
    agentId?: string;
    hasReport?: boolean;
    fresh?: boolean;
    runType?: RunType;
    // a shipped run's initiative and the chunk it executed
    initiative?: { title: string; chunk: string };
    group?: "delta" | "shipped";
    // History: a finished run's word
    ended?: RunWord;
    // an initiative's Jira key, "" with none: the meta draws it as a link
    ticket?: string;
    // an initiative the conductor drives: its mode and the line under its title
    autonomy?: AutonomyFace;
    // Runs: a conductor's row, and the work nested under it (groupUnderConductors)
    role?: "conductor" | "worker";
    nested?: boolean;
    fold?: ConductorFold;
};

// a conductor row's fold: what nests under it, and how many of those wait on you
export type ConductorFold = { conductorId: string; label: string; open: boolean; asking: number };

export type LineGroup = { label: string; lines: BriefLine[] };

export const SHIPPED_LABEL = "Shipped · 7 days";

// What Space peeks on a row: the target its click opens, or null when it has none or names an address
// the router cannot open (a click on that row still says why).
export function lineOpenTarget(target: LineTarget): OpenTarget | null {
    if (target == null) {
        return null;
    }
    let address = "oref" in target ? target.oref : "";
    if ("queue" in target) {
        const q = target.queue;
        if (q.kind === "channel") {
            return { kind: "channel", channelId: q.channelId, runId: q.runId ?? undefined };
        }
        address = q.oref;
    }
    const parsed = parseAddress(address);
    return parsed.kind === "unsupported" ? null : parsed;
}

export const age = (ts: number, now: number) => formatAge(now - ts);
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;
const joined = (parts: (string | undefined)[]) => parts.filter((p) => p != null && p !== "").join(" · ");

export function queueLine(q: QueueRow, now: number): BriefLine {
    const tone: LineTone = q.tone === "error" ? "error" : "asking";
    const target = queueOpenTarget(q.nav);
    return {
        id: "waiting:" + q.key,
        kind: queueKindLabel(q),
        kindTone: tone,
        title: q.title,
        note: q.why,
        meta: joined([q.attrib, q.detail]),
        state: "",
        stateTone: tone,
        progress: null,
        target: target != null ? { queue: target } : null,
        why: q.why,
        age: q.ts != null ? age(q.ts, now) : "",
        detail:
            q.chunk != null
                ? joined([
                      q.chunk.parked ? "parked by the conductor" : "",
                      // a note written after the block often says it cleared, which is what Unblock and Done act on
                      q.chunk.latest != null ? `latest ${age(q.chunk.latest.ts, now)} · ${q.chunk.latest.text}` : "",
                  ])
                : (q.subline ?? ""),
    };
}

// whole keys only: SIEM-170 is not named by a title about SIEM-1707
const namesTicket = (title: string, ticket: string) =>
    title
        .toLowerCase()
        .split(/[^a-z0-9-]+/)
        .includes(ticket.toLowerCase());

// waits: the live work an autonomous initiative waits for (initiativewaits.ts)
export function initiativeLine(card: EffortCardModel, now = Date.now(), waits: InitiativeWait[] = []): BriefLine {
    const blocked = card.blockedChunks.length;
    const ticket = card.ticket ?? "";
    // an archived initiative's conductor is gone, whatever its last mode was
    const auto =
        card.status === "archived"
            ? null
            : autonomyFace(card.autonomy, {
                  lastnote: card.lastnote,
                  waits,
                  wake: card.wake ?? null,
                  now,
              });
    // the conductor's mode first: its parked chunks are on the Waiting list. Otherwise blocked first: it is
    // the one state that is waiting on someone
    const [state, stateTone]: [string, LineTone] =
        card.status === "archived"
            ? ["archived", "faint"]
            : auto != null
              ? [auto.state, auto.tone]
              : blocked > 0
                ? [`${blocked} blocked`, "asking"]
                : card.activeTone === "deferred"
                  ? ["deferred", "muted"]
                  : card.status === "active"
                    ? ["", "muted"]
                    : [card.status, card.status === "paused" ? "muted" : "ok"];
    return {
        id: "initiatives:" + card.oref,
        kind: "",
        kindTone: "muted",
        title: card.title,
        note: card.activeChunk ?? "",
        // the row draws neither (the project is its heading), but the Hub's filter finds it by both
        meta: joined([ticket, card.project || "no project"]),
        ticket: namesTicket(card.title, ticket) ? "" : ticket,
        state,
        stateTone,
        progress: { done: card.done, total: card.done + card.remaining, pct: card.progressPct },
        target: { oref: card.oref },
        why: "",
        age: formatAgeShort(now - card.updatedts),
        detail: "",
        ...(auto != null ? { autonomy: auto } : {}),
    };
}

// the counts beside a heading of initiatives, the section's or one project's, with the zero ones dropped
export function initiativeStats(n: {
    conductors?: number;
    blocked: number;
    paused?: number;
    quiet: number;
    archived: number;
}): string[] {
    return [
        n.conductors ? plural(n.conductors, "conductor") : "",
        n.blocked > 0 ? `${n.blocked} blocked` : "",
        n.paused ? `${n.paused} paused` : "",
        n.quiet > 0 ? `${n.quiet} quiet 7d+` : "",
        n.archived > 0 ? `${n.archived} archived` : "",
    ].filter((part) => part !== "");
}

// The one format of a count while the Brief's filter is active: the matching rows "of" the unfiltered count,
// so a filter never leaves a number that disagrees with the rows beneath it. With no filter, the count alone.
export function filterCount(matched: number, total: number, filtering: boolean): string {
    return filtering ? `${matched} of ${total}` : String(total);
}

// Acknowledge takes a run's unverified row at the click, and Unblock or Done a blocked chunk's, ahead of the server's
// next list. One raised after that is new, so it stays.
export const ackKey = (runId: string) => `ack:${runId}`;
function settleKey(r: QueueRow): string | null {
    if (r.chunk != null) {
        return r.key;
    }
    return queueAction(r).kind === "ack-run" ? ackKey(r.runId ?? "") : null;
}
export function withoutSettledRows(rows: QueueRow[], settled: Map<string, number>): QueueRow[] {
    return rows.filter((r) => {
        const key = settleKey(r);
        const at = key != null ? settled.get(key) : undefined;
        return at == null || (r.ts ?? 0) > at;
    });
}

export type EffortRef = { oref: string; title: string; chunkStages: Record<string, string>; ticket: string };
// keyed by effort oid, the way a run's effortref names its effort
export type EffortIndex = Map<string, EffortRef>;

// The Runs filter. An orchestrator run carries the most to read, so it can be looked at alone; a direct
// agent is neither kind, so a filtered view drops it. Any mode but orchestrator reads as a quick run,
// the same split runRowFace badges.
export type RunKindFilter = "all" | "orchestrator" | "quick";
export const RUN_KIND_FILTERS: readonly RunKindFilter[] = ["all", "orchestrator", "quick"];

// Whether the Behind you line is on screen enough to have been read: half of it, or half the viewport when it is
// taller than that.
export function readsAsInView(visible: number, height: number, viewport: number): boolean {
    return height > 0 && visible >= Math.min(height, viewport) / 2;
}

export type RunType = "quick run" | "orchestrator";

export function runType(mode: string): RunType {
    return mode === "orchestrator" ? "orchestrator" : "quick run";
}

export function keepsRunKind(filter: RunKindFilter, mode: string): boolean {
    return filter === "all" || (mode === "orchestrator") === (filter === "orchestrator");
}

export function runKindLegs(
    legs: { activeRuns: RunRow[]; directAgents: AgentRow[] },
    filter: RunKindFilter
): { activeRuns: RunRow[]; directAgents: AgentRow[] } {
    if (filter === "all") {
        return legs;
    }
    return { activeRuns: legs.activeRuns.filter((r) => keepsRunKind(filter, r.mode)), directAgents: [] };
}

// The Initiatives filter: null is every project, and "" picks the initiatives that name none. The options
// sort by name rather than by count, so a chip does not move while you reach for it.
export function initiativeProjects(cards: { project?: string }[]): string[] {
    const names = [...new Set(cards.map((c) => c.project ?? ""))];
    return names.sort((a, b) => (a === "" ? 1 : b === "" ? -1 : a.localeCompare(b)));
}

export function keepsProject(filter: string | null, project: string | undefined): boolean {
    return filter == null || (project ?? "") === filter;
}

export function projectCounts(cards: { project?: string }[]): Map<string, number> {
    const counts = new Map<string, number>();
    for (const c of cards) {
        counts.set(c.project ?? "", (counts.get(c.project ?? "") ?? 0) + 1);
    }
    return counts;
}

// a direct agent is neither kind, so only all counts it
export function runKindCounts(modes: string[], unkinded = 0): Record<RunKindFilter, number> {
    const orchestrator = modes.filter((m) => keepsRunKind("orchestrator", m)).length;
    return { all: modes.length + unkinded, orchestrator, quick: modes.length - orchestrator };
}

// the same counts over drawn lines: a run line carries its type, a direct agent's carries none
export function lineKindCounts(lines: BriefLine[]): Record<RunKindFilter, number> {
    const runs = lines.filter((l) => l.runType != null);
    return runKindCounts(
        runs.map((l) => (l.runType === "orchestrator" ? "orchestrator" : "quick")),
        lines.length - runs.length
    );
}

// the kind chips' labels: each kind's count, or while filtering its matching lines of that count
export function kindLabels(
    total: Record<RunKindFilter, number>,
    matched: Record<RunKindFilter, number> | null
): Record<RunKindFilter, string> {
    const label = (k: RunKindFilter) => filterCount(matched?.[k] ?? total[k], total[k], matched != null);
    return { all: label("all"), orchestrator: label("orchestrator"), quick: label("quick") };
}

// kind chips over nothing of any kind filter nothing; a kind still picked keeps them, as the way back to all
export function kindFilterShown(total: number, kind: RunKindFilter): boolean {
    return total > 0 || kind !== "all";
}

// the project chips' labels, the same way: matched is the initiatives the filter keeps, null with no filter
export function projectCountLabels(
    cards: { project?: string }[],
    matched: { project?: string }[] | null
): { all: string; byProject: Map<string, string> } {
    const filtering = matched != null;
    const hits = projectCounts(matched ?? cards);
    const byProject = new Map(
        [...projectCounts(cards)].map(([p, n]) => [p, filterCount(hits.get(p) ?? 0, n, filtering)])
    );
    return { all: filterCount((matched ?? cards).length, cards.length, filtering), byProject };
}

// A region filter's chips get a line of their own under the head while there are few; past this many
// choices besides all, a line of them runs on and wraps, so the head carries one menu instead.
export const FILTER_LINE_MAX = 6;

// options counts the all choice, which every filter leads with
export function filterAsMenu(options: number): boolean {
    return options - 1 > FILTER_LINE_MAX;
}

const CHUNK_EVENTS = new Set(["effort-note", "chunk-status", "chunk-done", "chunk-added"]);
const EFFORT_EVENTS = new Set([...CHUNK_EVENTS, "effort-created", "effort-status"]);

const isEffortEvent = (row: DeltaRow): boolean => EFFORT_EVENTS.has(row.kind) && (row.oref ?? "").startsWith("effort:");

// the timeline folds a chunk event's label into its detail as "<label> · <text>"
function eventText(row: DeltaRow): string {
    const detail = row.detail ?? "";
    if (!CHUNK_EVENTS.has(row.kind)) {
        return detail;
    }
    const at = detail.indexOf(" · ");
    return at < 0 ? "" : detail.slice(at + " · ".length);
}

const RUN_EVENTS = new Set(["run-created", "run-done"]);

const MD_LIST = /^(?:[-*+]|\d+[.)])\s+/;
const MD_INLINE = /\*\*|__|`/g;
const MD_LINK = /\[([^\]]*)\]\([^)]*\)/g;

// A run's summary is often its report's markdown ("# Run report: ... ## Tasks - t-1: ..."); a row's second
// line takes its first line of prose instead: headings and bare labels ("Tasks:") skipped, list markers, emphasis,
// code ticks and link targets dropped.
export function plainSummary(md: string): string {
    const line = md
        .split("\n")
        .map((l) => l.trim())
        .filter((l) => !l.startsWith("#") && !/^[-*_=|]{3,}/.test(l))
        .map((l) => l.replace(MD_LIST, "").replace(MD_LINK, "$1").replace(MD_INLINE, "").trim())
        .find((l) => l !== "" && !l.endsWith(":"));
    return headline(line ?? "");
}

const DIGEST_KIND = "Initiative";

// One row per initiative per day: the day's notes read as what was written, finished and planned, led by
// the newest note's first sentence, with the runs it started or finished counted beside them. A burst of
// forty notes from one agent would otherwise be forty rows.
function digestLine(
    group: string,
    oref: string,
    title: string,
    rows: DeltaRow[],
    now: number,
    project: string
): BriefLine {
    const newestFirst = [...rows].sort((a, b) => b.ts - a.ts);
    const notes = newestFirst
        .filter((r) => r.kind !== "chunk-added" && CHUNK_EVENTS.has(r.kind))
        .map((r) => ({ ts: r.ts, text: eventText(r) }))
        .filter((n) => n.text !== "");
    const done = rows.filter((r) => r.kind === "chunk-done").length;
    const added = rows.filter((r) => r.kind === "chunk-added").length;
    const runs = new Set(rows.filter((r) => RUN_EVENTS.has(r.kind)).map((r) => r.oref)).size;
    const status = newestFirst.find((r) => r.kind === "effort-status");
    const top = newestFirst[0];
    return {
        id: `behind:effort:${group}:${oref}`,
        kind: DIGEST_KIND,
        kindTone: "muted",
        title,
        note: notes.length > 0 ? headline(noteBody(notes[0])) : "",
        meta: project,
        detail: joined([
            notes.length > 0 ? plural(notes.length, "note") : "",
            done > 0 ? plural(done, "chunk") + " done" : "",
            added > 0 ? plural(added, "chunk") + " added" : "",
            runs > 0 ? plural(runs, "run") : "",
            rows.some((r) => r.kind === "effort-created") ? "created" : "",
            status != null ? "marked " + eventText(status) : "",
        ]),
        state: age(top.ts, now),
        stateTone: "muted",
        progress: null,
        target: { oref },
        why: "",
        age: "",
        group: "delta",
    };
}

const DELTA_TONE: Record<string, LineTone> = {
    "run-created": "active",
    "run-done": "ok",
    decision: "muted",
    dossier: "asking",
};

// what happened: a run's start says the run's word now, its finish its summary. The project is the line's meta.
function deltaDetail(row: DeltaRow, run: RunRead | undefined): string {
    const detail = row.detail ?? "";
    if (row.kind === "dossier" && detail.startsWith("status: ")) {
        return "current status: " + detail.slice("status: ".length);
    }
    if (row.kind === "run-done") {
        return plainSummary(detail);
    }
    return row.kind === "run-created" ? (run?.word.text ?? "") : detail;
}

const RUN_OREF = "run:";
export const runIdOf = (oref: string | null): string | undefined =>
    oref?.startsWith(RUN_OREF) ? oref.slice(RUN_OREF.length) : undefined;
const runOf = (oref: string | null, runs: BehindContext["runs"]) => runs?.get(runIdOf(oref) ?? "");

function deltaLine(row: DeltaRow, now: number, project: string, runs: BehindContext["runs"]): BriefLine {
    const run = runOf(row.oref, runs);
    return {
        id: "behind:" + row.key,
        // a dossier's wording carries its status after " · "; the kind column takes only the event
        kind: row.wording.split(" · ")[0],
        kindTone: DELTA_TONE[row.kind] ?? "muted",
        title: RUN_EVENTS.has(row.kind)
            ? (run?.title ?? runTitle({ goal: row.title }, undefined))
            : shortTitle(row.title),
        note: "",
        meta: project,
        state: age(row.ts, now),
        stateTone: "muted",
        progress: null,
        target: row.oref != null ? { oref: row.oref } : null,
        why: "",
        age: "",
        detail: deltaDetail(row, run),
        group: "delta",
    };
}

// what Behind you reads beyond the rows: initiative titles for a run's fold, project names for the rest
export type BehindContext = {
    efforts?: EffortIndex;
    projects?: Record<string, { path?: string }> | null;
    // what each run says of itself, by oid. One that has not loaded is named by its goal and says nothing more
    runs?: ReadonlyMap<string, RunRead>;
};

// an initiative the index does not hold (archived, or another project's) has no title to show
function shippedInitiative(s: ShippedRow, efforts: EffortIndex | undefined): BriefLine["initiative"] {
    const title = s.effortOid ? efforts?.get(s.effortOid)?.title : undefined;
    return title != null ? { title, chunk: s.chunkLabel } : undefined;
}

export function behindGroups(
    groups: DeltaGroup[],
    shipped: ShippedRow[],
    now: number,
    ctx: BehindContext = {}
): LineGroup[] {
    const name = (path: string | undefined) => projectLabel(path ?? "", ctx.projects);
    const out: LineGroup[] = groups.map((g) => {
        // an initiative's title: from its own events that day, else the index; a run whose initiative has
        // neither (archived, or another project's) stays its own row rather than a digest with no name
        const titles = new Map<string, string>();
        for (const r of g.rows.filter(isEffortEvent)) {
            titles.set(r.oref!, r.title);
        }
        const foldKey = (r: DeltaRow): string | null => {
            if (isEffortEvent(r)) {
                return r.oref!;
            }
            if (!RUN_EVENTS.has(r.kind) || !r.effortOid) {
                return null;
            }
            const oref = "effort:" + r.effortOid;
            const indexed = ctx.efforts?.get(r.effortOid)?.title;
            if (!titles.has(oref) && indexed != null) {
                titles.set(oref, indexed);
            }
            return titles.has(oref) ? oref : null;
        };
        const byEffort = new Map<string, DeltaRow[]>();
        for (const r of g.rows) {
            const k = foldKey(r);
            if (k != null) {
                byEffort.set(k, [...(byEffort.get(k) ?? []), r]);
            }
        }
        const lines: BriefLine[] = [];
        const placed = new Set<string>();
        for (const r of g.rows) {
            const k = foldKey(r);
            if (k == null) {
                lines.push(deltaLine(r, now, name(r.project), ctx.runs));
            } else if (!placed.has(k)) {
                // the digest sits where the initiative's first event did, so the day keeps its order
                placed.add(k);
                const rows = byEffort.get(k)!;
                const project = name(rows.find((x) => x.project)?.project);
                lines.push(digestLine(g.label, k, titles.get(k)!, rows, now, project));
            }
        }
        return { label: g.label, lines };
    });
    if (shipped.length > 0) {
        out.push({
            label: SHIPPED_LABEL,
            lines: shipped.map((s) => ({
                id: "behind:shipped:" + s.oref,
                kind: "Shipped",
                kindTone: "ok",
                title: runOf(s.oref, ctx.runs)?.title ?? runTitle({ goal: s.goal }, undefined),
                ended: runOf(s.oref, ctx.runs)?.word,
                note: "",
                meta: name(s.project),
                state: age(s.completedTs, now),
                stateTone: "muted",
                progress: null,
                target: { oref: s.oref },
                why: "",
                age: "",
                detail: plainSummary(s.summary),
                hasReport: s.hasReport,
                fresh: s.fresh,
                runType: runType(s.mode),
                initiative: shippedInitiative(s, ctx.efforts),
                group: "shipped" as const,
            })),
        });
    }
    return out;
}

export type HistoryOutcome = { text: string; tone: LineTone } | null;

export const LINE_TONE: Record<WordTone, LineTone> = {
    working: "active",
    warning: "asking",
    error: "error",
    success: "ok",
    muted: "faint",
};

function outcomeOf(line: BriefLine): HistoryOutcome {
    if (line.state === "unverified") {
        return { text: line.state, tone: "asking" };
    }
    return line.ended != null ? { text: line.ended.text, tone: LINE_TONE[line.ended.tone] } : null;
}

const TIP_MAX = 199;

// A row's lines as its tooltip. Over the limit the longest are cut, so each still shows.
function tooltip(lines: string[]): string {
    const shown = lines.filter((l) => l !== "");
    let room = TIP_MAX - (shown.length - 1);
    const shortestFirst = shown.map((_, i) => i).sort((a, b) => shown[a].length - shown[b].length);
    shortestFirst.forEach((at, i) => {
        const share = Math.floor(room / (shown.length - i));
        if (shown[at].length > share) {
            shown[at] = shown[at].slice(0, share - 1).trimEnd() + "…";
        }
        room -= shown[at].length;
    });
    return shown.join("\n");
}
// what a row is about, which picks its icon: the same icons as the pane's tabs
export type HistoryMark = "initiative" | "run" | "record";

// A History row reads as what happened (an initiative's newest note, a run's summary) over where it happened
// (project, initiative and chunk, run type, or an initiative's counts). A finished run says whether it still
// waits on you.
export function historyText(line: BriefLine): {
    text: string;
    meta: string;
    tip: string;
    outcome: HistoryOutcome;
    mark: HistoryMark;
} {
    const digest = line.kind === DIGEST_KIND;
    const shipped = line.group === "shipped";
    const initiative = [line.initiative?.title, line.initiative?.chunk]
        .filter((p) => p != null && p !== "")
        .join(" › ");
    const runTarget = line.target != null && "oref" in line.target && line.target.oref.startsWith("run:");
    const text = digest ? line.note : line.detail;
    const meta = digest
        ? joined([line.meta, line.detail])
        : shipped
          ? joined([line.meta, initiative, line.runType ?? "", line.hasReport ? "report" : ""])
          : joined([line.meta, line.kind]);
    return {
        text,
        meta,
        tip: tooltip([line.title, text, meta]),
        outcome: outcomeOf(line),
        mark: digest ? "initiative" : shipped || runTarget ? "run" : "record",
    };
}

export function filterLines<T extends BriefLine>(lines: T[], query: string): T[] {
    const q = query.trim().toLowerCase();
    if (q === "") {
        return lines;
    }
    return lines.filter((l) =>
        [l.kind, l.title, l.note, l.meta, l.detail, l.state].join(" ").toLowerCase().includes(q)
    );
}

// whether the Hub's filter keeps an initiative; null with no filter
export function initiativeMatcher(query: string): ((card: EffortCardModel) => boolean) | null {
    return query.trim() === "" ? null : (card) => filterLines([initiativeLine(card)], query).length > 0;
}

// a path as the registry compares it: forward slashes, no trailing slash, any case
const normPath = (p: string) => p.replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();

// How many registered projects the work-state keys name. The server keys work by every item's raw path, so a
// run worktree, a temp dir, "(none)" and one project as both its path and its name are all keys; only a key
// that is a registered name, or whose path is a registered project's, counts, and each project once.
export function workProjectCount(keys: string[], projects: Record<string, { path?: string }>): number {
    const byPath = new Map(
        Object.entries(projects).flatMap(([name, v]) => (v.path ? [[normPath(v.path), name] as const] : []))
    );
    const named = new Set<string>();
    for (const k of keys) {
        const name = Object.prototype.hasOwnProperty.call(projects, k) ? k : byPath.get(normPath(k));
        if (name != null) {
            named.add(name);
        }
    }
    return named.size;
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const hhmm = (d: Date) => `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;

// The Behind you line's window (design L1793). firstVisit: no stored cursor, so the window is the seven-day default.
export function sinceLabel(cursorTs: number, nowTs: number, firstVisit: boolean): string {
    if (firstVisit) {
        return "the last 7 days";
    }
    const d = new Date(cursorTs);
    const today = new Date(nowTs);
    today.setHours(0, 0, 0, 0);
    const day = new Date(cursorTs);
    day.setHours(0, 0, 0, 0);
    const diff = Math.round((today.getTime() - day.getTime()) / 86_400_000);
    if (diff === 0) {
        return `since today ${hhmm(d)}`;
    }
    if (diff === 1) {
        return `since yesterday ${hhmm(d)}`;
    }
    return `since ${MONTHS[d.getMonth()]} ${d.getDate()}`;
}
