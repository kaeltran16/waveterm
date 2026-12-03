// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0
//
// The Hub's Initiatives, grouped under their projects: what moved in the last 7 days, with the quiet ones
// behind each group's control and the quiet projects behind one line. Pure: no React.

import { SEVEN_DAYS_MS } from "./briefingmodel";
import { keepsProject } from "./briefrows";
import type { EffortCardModel } from "./effortmodel";

const MOVED_CAP = 4;
const ARCHIVED_CAP = 3;

export type InitiativeGroupRow = {
    card: EffortCardModel;
    quiet: boolean;
    archived: boolean;
    // drawn only while the group is open, so the group's control reveals it
    extra?: boolean;
};

export type InitiativeGroup = {
    project: string;
    label: string;
    // every row of the project, hidden ones included
    count: number;
    blocked: number;
    quiet: number;
    archived: number;
    rows: InitiativeGroupRow[];
    // the row the quiet divider sits before, null where none is drawn
    quietFrom: number | null;
    // how many rows are hidden, and the group's control: "" draws none
    more: number;
    moreLabel: string;
    open: boolean;
};

export type InitiativeGroups = {
    flat: boolean;
    groups: InitiativeGroup[];
    // kept while unfolded, so the line can fold them back
    folded: { project: string; label: string; count: number }[];
    head: { count: number; conductors: number; blocked: number; paused: number; quiet: number; archived: number };
};

type ProjectRows = {
    project: string;
    moved: InitiativeGroupRow[];
    quiet: InitiativeGroupRow[];
    archived: InitiativeGroupRow[];
    newestTs: number;
};

const newestFirst = (a: EffortCardModel, b: EffortCardModel) => b.updatedts - a.updatedts;
const isBlocked = (c: EffortCardModel) => c.blockedChunks.length > 0;
const projectLabel = (project: string) => project || "no project";
const rowCount = (p: ProjectRows) => p.moved.length + p.quiet.length + p.archived.length;

function byProject(live: EffortCardModel[], archived: EffortCardModel[], now: number): ProjectRows[] {
    const projects = new Map<string, ProjectRows>();
    const add = (card: EffortCardModel, kind: "moved" | "quiet" | "archived") => {
        const project = card.project ?? "";
        let rows = projects.get(project);
        if (rows == null) {
            rows = { project, moved: [], quiet: [], archived: [], newestTs: 0 };
            projects.set(project, rows);
        }
        rows[kind].push({ card, quiet: kind === "quiet", archived: kind === "archived" });
        rows.newestTs = Math.max(rows.newestTs, card.updatedts);
    };
    [...live].sort(newestFirst).forEach((c) => add(c, now - c.updatedts > SEVEN_DAYS_MS ? "quiet" : "moved"));
    [...archived].sort(newestFirst).forEach((c) => add(c, "archived"));
    return [...projects.values()].sort(
        (a, b) => Number(a.project === "") - Number(b.project === "") || b.newestTs - a.newestTs
    );
}

// The no-project group is not a project, so with archived rows to draw it keeps its heading.
const folds = (p: ProjectRows) => p.moved.length === 0 && (p.project !== "" || p.archived.length === 0);

function groupOf(p: ProjectRows, rows: InitiativeGroupRow[], open: boolean, moreLabel: string): InitiativeGroup {
    const quietAt = open ? rows.findIndex((r) => r.quiet) : -1;
    return {
        project: p.project,
        label: projectLabel(p.project),
        count: rowCount(p),
        blocked: [...p.moved, ...p.quiet].filter((r) => isBlocked(r.card)).length,
        quiet: p.quiet.length,
        archived: p.archived.length,
        rows,
        quietFrom: quietAt >= 0 ? quietAt : null,
        more: rowCount(p) - rows.length,
        moreLabel,
        open,
    };
}

const wholeGroup = (p: ProjectRows, moreLabel = "") =>
    groupOf(p, [...p.moved, ...p.quiet, ...p.archived], true, moreLabel);

function cappedGroup(p: ProjectRows, open: boolean): InitiativeGroup {
    const rows = [...p.moved.slice(0, MOVED_CAP), ...p.archived.slice(0, ARCHIVED_CAP)];
    const hidden = rowCount(p) - rows.length;
    if (open) {
        const whole = wholeGroup(p, hidden > 0 ? "Show less" : "");
        return { ...whole, rows: whole.rows.map((r) => (rows.includes(r) ? r : { ...r, extra: true })) };
    }
    const word = hidden === p.quiet.length ? "quiet" : "more";
    return groupOf(p, rows, false, hidden > 0 ? `+${hidden} ${word}` : "");
}

// archived holds the archived initiatives being shown, so it is empty while they are not.
export function initiativeGroups(input: {
    live: EffortCardModel[];
    archived: EffortCardModel[];
    project: string | null;
    matches: ((c: EffortCardModel) => boolean) | null;
    open: Set<string>;
    foldedOpen: boolean;
    now: number;
}): InitiativeGroups {
    const { project, matches, now } = input;
    const keeps = (c: EffortCardModel) => keepsProject(project, c.project) && (matches == null || matches(c));
    const live = input.live.filter(keeps);
    const archived = input.archived.filter(keeps);
    const projects = byProject(live, archived, now);
    const head = {
        count: live.length + archived.length,
        conductors: live.filter((c) => c.autonomy != null).length,
        blocked: live.filter(isBlocked).length,
        paused: live.filter((c) => c.status === "paused").length,
        // a paused initiative was stopped on purpose, so the head counts it apart from the quiet ones; a group
        // counts the rows under its quiet divider, paused ones included
        quiet: live.filter((c) => c.status !== "paused" && now - c.updatedts > SEVEN_DAYS_MS).length,
        archived: archived.length,
    };
    if (project != null) {
        const groups = projects.map((p) => ({ ...wholeGroup(p), quietFrom: null }));
        return { flat: true, groups, folded: [], head };
    }
    if (matches != null) {
        return { flat: false, groups: projects.map((p) => wholeGroup(p)), folded: [], head };
    }
    return {
        flat: false,
        groups: projects
            .filter((p) => input.foldedOpen || !folds(p))
            .map((p) => (folds(p) ? wholeGroup(p) : cappedGroup(p, input.open.has(p.project)))),
        folded: projects
            .filter(folds)
            .map((p) => ({ project: p.project, label: projectLabel(p.project), count: rowCount(p) })),
        head,
    };
}
