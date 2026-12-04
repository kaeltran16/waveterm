// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0
//
// Pure: what Hub's Plan view decides beyond the overview's chunk rows: whether it may edit, which chunk is open, the
// open chunk's notes, and where its plan edits land. The index math is trackeredit.ts's; nothing here derives it again.

import { NOTES_SHOWN } from "@/app/view/agents/workspaceinitiativemodel";
import { noteStamp } from "./initiativework";
import { stageRuns, type EditChunk } from "./trackeredit";

// while a conductor drives, it owns the plan; a pause hands it back, and so does the finished initiative
const HANDS_BACK = new Set(["paused", "done"]);
const AGENT_AUTHOR = "agent";

export type PlanNote = { at: number; ts: number; text: string; stamp: string; editable: boolean };

export function planLocked(autonomy: EffortAutonomy | undefined): boolean {
    return autonomy != null && !HANDS_BACK.has(autonomy.state);
}

// the open chunk, 1-based: the tab's choice, or the first active chunk while the tab has made none (undefined)
export function planOpen(chunks: { status: string }[], open: number | null | undefined): number | null {
    const n = open === undefined ? chunks.findIndex((c) => c.status === "active") + 1 : open;
    return n != null && n >= 1 && n <= chunks.length ? n : null;
}

// newest first: the newest NOTES_SHOWN draw, the earlier ones fold. An agent's note is its record of what it did and
// a Jira post's is what went to Jira, so neither edits; `at` is the note's 1-based place in the trail, which the
// note writes take
export function planNotes(notes: EffortNote[] | undefined): { shown: PlanNote[]; earlier: PlanNote[] } {
    const all = (notes ?? [])
        .map((n, i) => ({
            at: i + 1,
            ts: n.ts,
            text: n.text,
            stamp: noteStamp(n.ts),
            editable: n.author !== AGENT_AUTHOR && !n.jirapost,
        }))
        .reverse();
    return { shown: all.slice(0, NOTES_SHOWN), earlier: all.slice(NOTES_SHOWN) };
}

// the plan's one Add a chunk lands at the end of its last stage's run
export function addTarget(chunks: EditChunk[]): { stage: string; runAt: number | null } {
    const last = stageRuns(chunks).at(-1);
    return last != null ? { stage: last.stage, runAt: last.at } : { stage: "", runAt: null };
}

// the stage run a chunk sits in: a run, not a name, since one name can head two runs
export function stageOf(chunks: EditChunk[], label: string): { stage: string; at: number } | null {
    const idx = chunks.findIndex((c) => c.label === label);
    const run = stageRuns(chunks).find((r) => idx >= r.start && idx < r.end);
    return run != null ? { stage: run.stage, at: run.at } : null;
}

// the open chunk follows its label when the plan reorders under it; a label gone (renamed or deleted) keeps the place,
// and an open the tab changed (last names another place) is the tab's choice
export function followOpen(
    labels: string[],
    open: number | null,
    last: { n: number; label: string } | null
): number | null {
    if (open == null || last == null || last.n !== open || labels[open - 1] === last.label) {
        return open;
    }
    const moved = labels.indexOf(last.label);
    return moved >= 0 ? moved + 1 : open;
}
