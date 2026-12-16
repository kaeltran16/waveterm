import { chunkCount } from "@/app/view/agents/statuswords";

export type ChunkTone = "done" | "active" | "blocked" | "deferred" | "skipped" | "pending";

const TONES: Record<string, ChunkTone> = {
    done: "done", active: "active", blocked: "blocked",
    deferred: "deferred", skipped: "skipped", pending: "pending",
};

export function chunkTone(status: string): ChunkTone {
    return TONES[status] ?? "pending";
}

export const CHIP_CAP = 12;

// mirrors the first note wshserver_effort.go writes on every initiative it creates
export const EFFORT_CREATED_NOTE = "effort created";

// the Parent picker's matches: title or ticket, case-insensitive, never the initiative being edited
export function parentChoices<T extends { oref: string; title: string; ticket?: string }>(
    cards: T[],
    query: string,
    selfOid: string | null,
    max: number
): T[] {
    const q = query.trim().toLowerCase();
    return cards
        .filter((c) => c.oref.replace(/^effort:/, "") !== selfOid)
        .filter((c) => q === "" || c.title.toLowerCase().includes(q) || (c.ticket ?? "").toLowerCase().includes(q))
        .slice(0, max);
}

export type ChunkChip = { label: string; tone: ChunkTone };

// what the waiting queue says about a blocked chunk: since is null when no note recorded the block
export type BlockedChunk = { label: string; since: number | null; needs: string; latest?: EffortLastNote };

export type EffortCardModel = {
    oref: string;
    title: string;
    project?: string;
    ticket?: string;
    status: string;
    parentoid?: string;
    done: number;
    remaining: number;
    skipped: number;
    progressPct: number;
    countLine: string;
    activeChunk?: string;
    // the next chunk's tone, so a row can say the only work left is deferred
    activeTone?: ChunkTone;
    chips: ChunkChip[];
    chipOverflow: number;
    blockedChunks: BlockedChunk[];
    shortId: string;
    // each chunk's stage by label, for rows that name a chunk without its effort detail loaded
    chunkStages: Record<string, string>;
    // carried so the card can tell the detail cache how fresh the summary it is drawing from is
    updatedts: number;
    // the newest note: where the initiative was left, which Work on picks up from
    lastnote?: EffortLastNote;
    // set only while the conductor drives it
    autonomy?: EffortAutonomy;
    wake?: number | null; // when Arc next wakes the conductor for a chunk
};

// the next time Arc wakes the conductor for a chunk, null when none is set
export function nextWake(chunks: { status: string; wakets?: number }[]): number | null {
    const wakes = chunks.filter((c) => c.wakets && c.status !== "done" && c.status !== "skipped").map((c) => c.wakets!);
    return wakes.length > 0 ? Math.min(...wakes) : null;
}

// done/(total-skipped): skips shrink the denominator so a finished-by-skipping effort still reads 100%.
// the count line shows "x of y · n skipped" only when something was skipped; all-skipped is a corner.
export function buildEffortCard(e: EffortSummary): EffortCardModel {
    const { done, total } = chunkCount(e);
    const skipped = e.total - total;
    const denominator = Math.max(1, total);
    let countLine: string;
    if (e.total > 0 && skipped === e.total) {
        countLine = "all skipped";
    } else {
        countLine = `${done} of ${total}`;
        if (skipped > 0) countLine += ` · ${skipped} skipped`;
        if (e.activechunk) countLine += ` · active: ${e.activechunk}`;
    }
    const pct = skipped === e.total && e.total > 0 ? 100 : Math.round((done / denominator) * 100);
    const chunks = e.chunks ?? [];
    const chips = chunks.slice(0, CHIP_CAP).map((c) => ({ label: c.label, tone: chunkTone(c.status) }));
    return {
        oref: e.oref,
        updatedts: e.updatedts,
        title: e.title,
        project: e.project,
        ticket: e.ticket,
        status: e.status,
        parentoid: e.parentoid,
        done,
        remaining: Math.max(0, total - done),
        skipped,
        progressPct: Math.min(100, pct),
        countLine,
        activeChunk: e.activechunk,
        activeTone:
            e.activechunk != null ? chunkTone(chunks.find((c) => c.label === e.activechunk)?.status ?? "") : undefined,
        chips,
        chipOverflow: Math.max(0, chunks.length - CHIP_CAP),
        blockedChunks: chunks
            .filter((c) => c.status === "blocked")
            .map((c) => ({
                label: c.label,
                since: c.blocked?.since || null,
                needs: c.blocked?.needs ?? "",
                latest: c.blocked?.latest,
            })),
        shortId: e.oref.replace(/^effort:/, "").slice(0, 8),
        chunkStages: Object.fromEntries(chunks.map((c) => [c.label, c.stage ?? ""])),
        lastnote: e.lastnote,
        ...(e.autonomy != null ? { autonomy: e.autonomy, wake: nextWake(chunks) } : {}),
    };
}

// A stage is a label on chunks, not a container: grouping is by CONSECUTIVE run, never a global
// group-by. Chunk order is the plan's order, so gathering scattered same-stage chunks would silently
// reorder the plan; a stage that reappears later simply prints its header again. Chunks with no
// stage form their own unlabelled runs and render without a header.
export type StageGroup<T> = { stage: string; rows: T[]; fraction: string; done: number; total: number };

// the card's rule, kept: skipped chunks shrink the denominator, so a stage finished by skipping
// reads as finished rather than stuck.
function stageCounts(rows: { status: string }[]): { done: number; total: number } {
    const skipped = rows.filter((r) => r.status === "skipped").length;
    return { done: rows.filter((r) => r.status === "done").length, total: rows.length - skipped };
}

export function groupChunksByStage<T extends { stage: string; status: string }>(rows: T[]): StageGroup<T>[] {
    const groups: StageGroup<T>[] = [];
    for (const row of rows) {
        const last = groups[groups.length - 1];
        if (last != null && last.stage === row.stage) {
            last.rows.push(row);
            continue;
        }
        groups.push({ stage: row.stage, rows: [row], fraction: "", done: 0, total: 0 });
    }
    return groups.map((g) => {
        const { done, total } = stageCounts(g.rows);
        return { ...g, done, total, fraction: `${done}/${total}` };
    });
}

// The datalist behind every stage editor: the stages already on this effort, in first-seen order.
// Assigning a chunk to an existing stage is then a pick rather than a retype — which matters because
// a typo does not error, it silently starts a second run under a near-identical name.
export function stageOptions(rows: { stage: string }[]): string[] {
    const seen: string[] = [];
    for (const row of rows) {
        if (row.stage !== "" && !seen.includes(row.stage)) {
            seen.push(row.stage);
        }
    }
    return seen;
}

const settled = (c: { status: string }) => c.status === "done" || c.status === "skipped";

// the chunk an initiative picks up next: the active one, else the first open one, a deferred one only when nothing
// else is open. It is the rule the backend's summary leg applies, so every surface that names "next" names the same
// chunk.
export function nextChunk<T extends { status: string }>(chunks: T[]): T | undefined {
    return (
        chunks.find((c) => c.status === "active") ??
        chunks.find((c) => !settled(c) && c.status !== "deferred") ??
        chunks.find((c) => !settled(c))
    );
}

// the bar's order: settled work first, then what is moving, then what is waiting
const BAR_TONES: ChunkTone[] = ["done", "active", "blocked", "pending", "deferred"];

// an initiative's own status, read in the chunk icon set: a paused initiative is parked like a deferred chunk
const EFFORT_TONES: Record<string, ChunkTone> = { active: "active", paused: "deferred", completed: "done" };

function effortTone(status: string): ChunkTone {
    return EFFORT_TONES[status] ?? "pending";
}

export type EffortChild = { oref: string; title: string; status: string; tone: ChunkTone; done: number; total: number };

export type EffortFacts = {
    // the quiet line under the title; the updated age is left to the caller, which owns the clock
    meta: [string, string][];
    done: number;
    // skips shrink the total, as on the Brief's row and the stage headers
    counted: number;
    skipped: number;
    // the statuses present, in bar order
    segments: { tone: ChunkTone; n: number }[];
    next: { label: string; stage: string; tone: ChunkTone } | null;
    // what the Next card says when there is no chunk to name
    idle: string;
    children: EffortChild[];
};

// The sheet's header block: the facts, the progress, the chunk picked up next, and the children still in
// play. Parent and children come off the briefing's summaries because that is the one list holding every effort.
export function effortFacts(effort: Effort, all: EffortSummary[]): EffortFacts {
    const chunks = effort.chunks ?? [];
    const meta: [string, string][] = [["project", effort.project ?? "none"]];
    if (effort.ticket != null && effort.ticket !== "") {
        meta.push(["ticket", effort.ticket]);
    }
    const parent = effort.parentoid ? all.find((e) => e.oref === "effort:" + effort.parentoid) : undefined;
    if (parent != null) {
        meta.push(["parent", parent.title]);
    }
    const count = (tone: ChunkTone) => chunks.filter((c) => chunkTone(c.status) === tone).length;
    const skipped = count("skipped");
    const next = nextChunk(chunks);
    return {
        meta,
        done: count("done"),
        counted: chunks.length - skipped,
        skipped,
        segments: BAR_TONES.map((tone) => ({ tone, n: count(tone) })).filter((s) => s.n > 0),
        next: next != null ? { label: next.label, stage: next.stage ?? "", tone: chunkTone(next.status) } : null,
        idle: next != null ? "" : chunks.length === 0 ? "No chunks yet." : "No open chunk.",
        children: all
            .filter((k) => k.parentoid === effort.oid && k.status !== "archived")
            .map((k) => ({
                oref: k.oref,
                title: k.title,
                status: k.status,
                tone: effortTone(k.status),
                ...chunkCount(k),
            })),
    };
}
