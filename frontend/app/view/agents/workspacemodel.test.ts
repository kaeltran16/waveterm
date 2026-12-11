// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it } from "vitest";
import type { Lineage } from "./runlineage";
import {
    activateTab,
    addTab,
    closeTab,
    dropBoard,
    EMPTY_WORKSPACE,
    finishedRowTabs,
    iconOnlyTabs,
    joinBoard,
    openTab,
    paneShape,
    paneWidth,
    rekeyTab,
    seedConductor,
    setCollapsed,
    setExpanded,
    settledTabBoxes,
    tabFixed,
    tabKey,
    tabLabel,
    tabWaiting,
    toggleCollapsed,
    updateTab,
    type BoardRef,
    type RunGraphState,
    type WorkspaceState,
    type WorkspaceTab,
} from "./workspacemodel";

const run = (runId: string): WorkspaceTab => ({ kind: "run", runId, view: "tasks" });
const file = (path: string, line: number | null): WorkspaceTab => ({ kind: "file", path, line });
const changes: WorkspaceTab = { kind: "changes", selected: null };
const docs = (selected: string | null): WorkspaceTab => ({ kind: "docs", selected });
const initiative = (effortId: string, open?: number | null): WorkspaceTab => ({ kind: "initiative", effortId, open });
const history: WorkspaceTab = { kind: "history" };
const conductor = (effortId: string): WorkspaceTab => ({ kind: "conductor", effortId });

function withTabs(...tabs: WorkspaceTab[]): WorkspaceState {
    return tabs.reduce(openTab, EMPTY_WORKSPACE);
}

describe("tabKey", () => {
    it("keys one tab per run, per file path, and one each for changes, brainstorm, canvas and judge", () => {
        expect(tabKey(run("r1"))).toBe("run:r1");
        expect(tabKey(file("src/a.ts", 3))).toBe("file:src/a.ts");
        expect(tabKey(changes)).toBe("changes");
        expect(tabKey({ kind: "brainstorm" })).toBe("brainstorm");
        expect(tabKey({ kind: "canvas" })).toBe("canvas");
        expect(tabKey({ kind: "judge" })).toBe("judge");
    });

    it("keys one Task tab per run's task and one Final tab per run, whatever its round", () => {
        expect(tabKey({ kind: "task", runId: "r1", taskId: "t-4" })).toBe("task:r1:t-4");
        expect(tabKey({ kind: "final", runId: "r1", round: null })).toBe("final:r1");
        expect(tabKey({ kind: "final", runId: "r1", round: 2, session: "v1" })).toBe("final:r1");
    });

    it("keys one Docs tab per agent and one Initiative and one Conductor tab per effort", () => {
        expect(tabKey(docs("a.md"))).toBe("docs");
        expect(tabKey(docs(null))).toBe("docs");
        expect(tabKey(initiative("e1"))).toBe("initiative:e1");
        expect(tabKey(conductor("e1"))).toBe("conductor:e1");
        expect(withTabs(initiative("e1"), initiative("e2"), initiative("e1")).tabs.map(tabKey)).toEqual([
            "initiative:e1",
            "initiative:e2",
        ]);
    });

    it("keys Hub's one History tab, a Record tab per record and a Launcher tab per channel", () => {
        expect(tabKey(history)).toBe("history");
        expect(tabKey({ kind: "record", dossierId: "d1" })).toBe("record:d1");
        expect(tabKey({ kind: "launcher", channelId: "c1" })).toBe("launcher:c1");
    });

    it("keys one Note tab per note, and one per unsaved new note", () => {
        expect(tabKey({ kind: "note", ref: "2026-10-08-restart" })).toBe("note:2026-10-08-restart");
        expect(tabKey({ kind: "note", ref: "new:1" })).toBe("note:new:1");
    });
});

describe("openTab", () => {
    it("adds a new tab and makes it active", () => {
        const s = withTabs(run("r1"), changes);
        expect(s.tabs.map(tabKey)).toEqual(["run:r1", "changes"]);
        expect(s.active).toBe("changes");
    });

    it("activates an existing key without a duplicate", () => {
        const s = openTab(withTabs(run("r1"), changes), run("r1"));
        expect(s.tabs.map(tabKey)).toEqual(["run:r1", "changes"]);
        expect(s.active).toBe("run:r1");
    });

    it("moves a reopened File tab's line", () => {
        const s = openTab(withTabs(file("a.ts", 3), changes), file("a.ts", 40));
        expect(s.tabs[0]).toEqual(file("a.ts", 40));
        expect(s.active).toBe("file:a.ts");
    });

    it("keeps a reopened Run tab's view", () => {
        const s0 = updateTab(withTabs(run("r1")), "run:r1", { view: "graph" });
        const s = openTab(s0, run("r1"));
        expect(s.tabs[0]).toEqual({ kind: "run", runId: "r1", view: "graph" });
    });

    it("keeps a reopened Run tab's graph state, which survives a swap to another view and back", () => {
        const graph: RunGraphState = { mode: "focus", focus: "t-3", trail: ["t-7"] };
        const s0 = updateTab(withTabs(run("r1")), "run:r1", { view: "graph", graph });
        const swapped = updateTab(updateTab(s0, "run:r1", { view: "activity" }), "run:r1", { view: "graph" });
        expect(openTab(swapped, run("r1")).tabs[0]).toEqual({ kind: "run", runId: "r1", view: "graph", graph });
    });

    it("keeps a reopened Changes tab's selection", () => {
        const s0 = updateTab(withTabs(changes), "changes", { selected: "b.ts" });
        expect(openTab(s0, changes).tabs[0]).toEqual({ kind: "changes", selected: "b.ts" });
    });

    it("takes a reopened Docs tab's incoming selection, and keeps the old one on null", () => {
        const s0 = withTabs(docs("a.md"), changes);
        expect(openTab(s0, docs("b.md")).tabs[0]).toEqual(docs("b.md"));
        expect(openTab(s0, docs(null)).tabs[0]).toEqual(docs("a.md"));
        expect(openTab(s0, docs(null)).active).toBe("docs");
    });

    it("switches an open Session tab to the incoming section, keeping one tab", () => {
        const s0 = withTabs({ kind: "session", section: "context" }, changes);
        const s = openTab(s0, { kind: "session", section: "skills" });
        expect(s.tabs).toEqual([{ kind: "session", section: "skills" }, changes]);
        expect(s.active).toBe("session");
    });

    it("keeps a reopened Initiative tab's open chunk", () => {
        const s0 = updateTab(withTabs(initiative("e1")), "initiative:e1", { open: 2 });
        expect(openTab(s0, initiative("e1")).tabs[0]).toEqual(initiative("e1", 2));
    });

    it("un-collapses the pane, for a new tab and an existing one", () => {
        const collapsed = setCollapsed(withTabs(run("r1")), true);
        expect(openTab(collapsed, run("r1")).collapsed).toBe(false);
        expect(openTab(collapsed, changes).collapsed).toBe(false);
    });
});

describe("closeTab", () => {
    it("activates the right neighbour of the closed active tab", () => {
        const s = closeTab(activateTab(withTabs(run("r1"), changes, file("a.ts", 1)), "changes"), "changes");
        expect(s.tabs.map(tabKey)).toEqual(["run:r1", "file:a.ts"]);
        expect(s.active).toBe("file:a.ts");
    });

    it("activates the left neighbour when the closed active tab was last", () => {
        const s = closeTab(withTabs(run("r1"), changes), "changes");
        expect(s.active).toBe("run:r1");
    });

    it("keeps the active tab when another closes", () => {
        const s = closeTab(withTabs(run("r1"), changes), "run:r1");
        expect(s.tabs.map(tabKey)).toEqual(["changes"]);
        expect(s.active).toBe("changes");
    });

    it("returns the empty workspace when the last tab closes, collapsed or expanded", () => {
        expect(closeTab(withTabs(run("r1")), "run:r1")).toBe(EMPTY_WORKSPACE);
        expect(closeTab(setExpanded(withTabs(run("r1")), true), "run:r1")).toBe(EMPTY_WORKSPACE);
    });

    it("changes nothing for an unknown key", () => {
        const s = withTabs(run("r1"));
        expect(closeTab(s, "canvas")).toBe(s);
    });

    it("refuses History, so Hub's pane keeps it and falls back to it", () => {
        const s = withTabs(history, run("r1"));
        expect(closeTab(s, "history")).toBe(s);
        expect(closeTab(s, "run:r1")).toMatchObject({ tabs: [history], active: "history" });
    });
});

describe("activateTab", () => {
    it("activates a known key and ignores an unknown one", () => {
        const s = withTabs(run("r1"), changes);
        expect(activateTab(s, "run:r1").active).toBe("run:r1");
        expect(activateTab(s, "canvas")).toBe(s);
    });
});

describe("updateTab", () => {
    it("patches a tab's sub-state", () => {
        const s = updateTab(withTabs(changes), "changes", { selected: "a.ts" });
        expect(s.tabs[0]).toEqual({ kind: "changes", selected: "a.ts" });
    });

    it("refuses a patch that would change the tab's kind or key", () => {
        const s = withTabs(run("r1"));
        expect(updateTab(s, "run:r1", { runId: "r2" })).toBe(s);
        expect(updateTab(s, "run:r1", { kind: "canvas" })).toBe(s);
    });

    it("changes a Docs selection and an Initiative's open chunk, never its effort", () => {
        expect(updateTab(withTabs(docs(null)), "docs", { selected: "a.md" }).tabs[0]).toEqual(docs("a.md"));
        const s = withTabs(initiative("e1"));
        expect(updateTab(s, "initiative:e1", { open: 3 }).tabs[0]).toEqual(initiative("e1", 3));
        expect(updateTab(s, "initiative:e1", { open: null }).tabs[0]).toEqual(initiative("e1", null));
        expect(updateTab(s, "initiative:e1", { effortId: "e2" })).toBe(s);
    });
});

describe("rekeyTab", () => {
    const note = (ref: string): WorkspaceTab => ({ kind: "note", ref });

    it("gives a tab its new key in place, still active", () => {
        const s = rekeyTab(withTabs(changes, note("new:1"), run("r1"), note("new:1")), "note:new:1", note("n1"));
        expect(s.tabs.map(tabKey)).toEqual(["changes", "note:n1", "run:r1"]);
        expect(s.active).toBe("note:n1");
    });

    it("keeps another tab active, and an unseen mark follows the tab", () => {
        const s = rekeyTab(addTab(withTabs(changes), note("new:1")), "note:new:1", note("n1"));
        expect(s.active).toBe("changes");
        expect(s.unseen).toEqual(["note:n1"]);
    });

    it("leaves the pane as it is when the tab is gone or the new key is taken", () => {
        const s = withTabs(note("new:1"), note("n1"));
        expect(rekeyTab(s, "note:new:2", note("n2"))).toBe(s);
        expect(rekeyTab(s, "note:new:1", note("n1"))).toBe(s);
    });
});

describe("collapse and expand", () => {
    it("collapsing clears expanded", () => {
        const s = setCollapsed(setExpanded(withTabs(run("r1")), true), true);
        expect(s.collapsed).toBe(true);
        expect(s.expanded).toBe(false);
    });

    it("expanding restores a collapsed pane", () => {
        const s = setExpanded(setCollapsed(withTabs(run("r1")), true), true);
        expect(s.expanded).toBe(true);
        expect(s.collapsed).toBe(false);
    });

    it("toggles collapse with tabs", () => {
        const s = toggleCollapsed(withTabs(run("r1")));
        expect(s.collapsed).toBe(true);
        expect(toggleCollapsed(s).collapsed).toBe(false);
    });

    it("changes nothing with no tabs", () => {
        expect(toggleCollapsed(EMPTY_WORKSPACE)).toBe(EMPTY_WORKSPACE);
        expect(setCollapsed(EMPTY_WORKSPACE, true)).toBe(EMPTY_WORKSPACE);
        expect(setExpanded(EMPTY_WORKSPACE, true)).toBe(EMPTY_WORKSPACE);
    });
});

describe("paneWidth", () => {
    it("keeps the stored width when it fits", () => {
        expect(paneWidth(600, 1400)).toBe(600);
    });

    it("never goes under 360", () => {
        expect(paneWidth(200, 1400)).toBe(360);
    });

    it("clamps down so the transcript keeps 360", () => {
        expect(paneWidth(900, 1000)).toBe(640);
    });

    it("holds its own 360 floor on a window too narrow for both", () => {
        expect(paneWidth(600, 500)).toBe(360);
    });

    it("reads a stored width that is not a number as the 600 default", () => {
        expect(paneWidth(Number.NaN, 1400)).toBe(600);
    });
});

describe("paneShape", () => {
    it("is none with no tabs, whatever the flags say", () => {
        expect(paneShape(EMPTY_WORKSPACE)).toBe("none");
    });

    it("is open with tabs, strip when collapsed, and expanded when expanded", () => {
        const s = withTabs(run("r1"));
        expect(paneShape(s)).toBe("open");
        expect(paneShape(setCollapsed(s, true))).toBe("strip");
        expect(paneShape(setExpanded(s, true))).toBe("expanded");
    });
});

describe("tabLabel", () => {
    it("names a run by its title, and by its id until the title loads", () => {
        expect(tabLabel(run("r-7f3a"), "stats and dedupe")).toBe("Run · stats and dedupe");
        expect(tabLabel(run("r-7f3a"), undefined)).toBe("Run · r-7f3a");
    });

    it("names Changes plainly and a file by its base name, on either separator", () => {
        expect(tabLabel(changes, undefined)).toBe("Changes");
        expect(tabLabel(file("internal/stats/stats.go", 17), undefined)).toBe("stats.go");
        expect(tabLabel(file("C:\\src\\pkg\\main.go", null), undefined)).toBe("main.go");
    });

    it("names the brainstorm and the canvas by their topic, and by kind alone without one", () => {
        expect(tabLabel({ kind: "brainstorm" }, "tag search")).toBe("Brainstorm · tag search");
        expect(tabLabel({ kind: "canvas" }, "import-screen")).toBe("Mockups · import-screen");
        expect(tabLabel({ kind: "brainstorm" }, undefined)).toBe("Brainstorm");
        expect(tabLabel({ kind: "canvas" }, "")).toBe("Mockups");
    });

    it("names Docs plainly and an Initiative by its title, and by kind alone until the title loads", () => {
        expect(tabLabel(docs(null), undefined)).toBe("Docs");
        expect(tabLabel(initiative("e1"), "Stats and dedupe")).toBe("Initiative · Stats and dedupe");
        expect(tabLabel(initiative("e1"), undefined)).toBe("Initiative");
        expect(tabLabel(conductor("e1"), "Stats and dedupe")).toBe("Conductor");
    });

    it("names a Task tab by its task id, and the Final and Judge tabs plainly", () => {
        expect(tabLabel({ kind: "task", runId: "r1", taskId: "t-4" }, undefined)).toBe("Task · t-4");
        expect(tabLabel({ kind: "final", runId: "r1", round: 2 }, undefined)).toBe("Final");
        expect(tabLabel({ kind: "judge" }, undefined)).toBe("Judge");
    });

    it("names a Note tab by its title, a new one New note while untitled", () => {
        expect(tabLabel({ kind: "note", ref: "n1" }, "Restart checklist")).toBe("Note · Restart checklist");
        expect(tabLabel({ kind: "note", ref: "new:1" }, "Restart checklist")).toBe("Note · Restart checklist");
        expect(tabLabel({ kind: "note", ref: "new:1" }, "")).toBe("Note · New note");
        expect(tabLabel({ kind: "note", ref: "n1" }, undefined)).toBe("Note");
    });
});

describe("tabWaiting", () => {
    const ask = (runId: string, owner: string) => ({ runId, owner });
    const asks = (...items: { runId: string; owner: string }[]) =>
        items.reduce<Record<string, { owner?: string }[]>>((acc, a) => {
            (acc[a.runId] ??= []).push({ owner: a.owner });
            return acc;
        }, {});

    it("counts a Run tab's user-owned asks, not the lead's", () => {
        const runAsks = asks(ask("r1", "user"), ask("r1", "lead"), ask("r1", "user"), ask("r2", "user"));
        expect(
            tabWaiting(run("r1"), {
                runAsks,
                brainstormAsking: false,
                failedFinals: [],
                kickoffEffort: null,
                conductorWaits: 0,
            })
        ).toBe(2);
        expect(
            tabWaiting(run("r3"), {
                runAsks,
                brainstormAsking: false,
                failedFinals: [],
                kickoffEffort: null,
                conductorWaits: 0,
            })
        ).toBe(0);
    });

    it("counts one for an asking Brainstorm tab and nothing for the other kinds", () => {
        const input = { runAsks: {}, brainstormAsking: true, failedFinals: [], kickoffEffort: null, conductorWaits: 0 };
        expect(tabWaiting({ kind: "brainstorm" }, input)).toBe(1);
        expect(
            tabWaiting(
                { kind: "brainstorm" },
                { ...input, brainstormAsking: false, failedFinals: [], kickoffEffort: null }
            )
        ).toBe(0);
        expect(tabWaiting(changes, input)).toBe(0);
        expect(tabWaiting(file("a.go", 1), input)).toBe(0);
        expect(tabWaiting({ kind: "canvas" }, input)).toBe(0);
    });

    it("moves an asking kickoff's one from the Brainstorm tab to its initiative's tab", () => {
        const kickoff = {
            runAsks: {},
            brainstormAsking: true,
            failedFinals: [],
            kickoffEffort: "e1",
            conductorWaits: 0,
        };
        const initiative = (effortId: string): WorkspaceTab => ({ kind: "initiative", effortId });
        expect(tabWaiting(initiative("e1"), kickoff)).toBe(1);
        expect(tabWaiting(initiative("e2"), kickoff)).toBe(0);
        expect(tabWaiting({ kind: "brainstorm" }, kickoff)).toBe(0);
        expect(tabWaiting(initiative("e1"), { ...kickoff, brainstormAsking: false })).toBe(0);
        expect(tabWaiting(initiative("e1"), { ...kickoff, kickoffEffort: null })).toBe(0);
    });

    it("marks a Final tab while its run's current round failed and the run holds an ask of yours", () => {
        const final: WorkspaceTab = { kind: "final", runId: "r1", round: null };
        const input = {
            runAsks: asks(ask("r1", "user")),
            brainstormAsking: false,
            failedFinals: ["r1"],
            kickoffEffort: null,
            conductorWaits: 0,
        };
        expect(tabWaiting(final, input)).toBe(1);
        expect(tabWaiting(final, { ...input, failedFinals: [] })).toBe(0);
        expect(tabWaiting(final, { ...input, runAsks: asks(ask("r1", "lead")) })).toBe(0);
    });

    it("counts the Conductor tab's wait cards, on that tab alone", () => {
        const input = {
            runAsks: {},
            brainstormAsking: false,
            failedFinals: [],
            kickoffEffort: null,
            conductorWaits: 2,
        };
        expect(tabWaiting(conductor("e1"), input)).toBe(2);
        expect(tabWaiting(initiative("e1"), input)).toBe(0);
        expect(tabWaiting(conductor("e1"), { ...input, conductorWaits: 0 })).toBe(0);
    });
});

describe("iconOnlyTabs", () => {
    // three 100px tabs with the strip's 2px gaps between them take 304px
    const widths = [100, 100, 100];

    it("keeps every label while the full widths fit, the room exactly included", () => {
        expect(iconOnlyTabs(widths, 400, 0)).toEqual([false, false, false]);
        expect(iconOnlyTabs(widths, 304, 1)).toEqual([false, false, false]);
    });

    it("drops every tab but the shown one to its icon once the full widths overflow", () => {
        expect(iconOnlyTabs(widths, 303, 1)).toEqual([true, false, true]);
        expect(iconOnlyTabs(widths, 50, 2)).toEqual([true, true, false]);
    });

    it("never compacts the shown tab, even alone and over the room", () => {
        expect(iconOnlyTabs([500], 100, 0)).toEqual([false]);
    });

    it("compacts every tab when none is shown", () => {
        expect(iconOnlyTabs(widths, 303, -1)).toEqual([true, true, true]);
        expect(iconOnlyTabs([], 0, -1)).toEqual([]);
    });
});

describe("settledTabBoxes", () => {
    const full = [100, 100, 100];
    const icon = [40, 40, 40];

    it.each([
        {
            name: "full widths that fit sit side by side, 2px apart",
            iconOnly: [false, false, false],
            room: 400,
            shown: 0,
            boxes: [
                { x: 0, w: 100 },
                { x: 102, w: 100 },
                { x: 204, w: 100 },
            ],
        },
        {
            name: "the icon-only tabs take their icon width and the shown one keeps its label",
            iconOnly: [true, false, true],
            room: 300,
            shown: 1,
            boxes: [
                { x: 0, w: 40 },
                { x: 42, w: 100 },
                { x: 144, w: 40 },
            ],
        },
        {
            name: "still short of room, the shown tab shrinks by the overflow",
            iconOnly: [true, false, true],
            room: 160,
            shown: 1,
            boxes: [
                { x: 0, w: 40 },
                { x: 42, w: 76 },
                { x: 120, w: 40 },
            ],
        },
        {
            name: "the shown tab never shrinks below its icon",
            iconOnly: [true, false, true],
            room: 50,
            shown: 1,
            boxes: [
                { x: 0, w: 40 },
                { x: 42, w: 40 },
                { x: 84, w: 40 },
            ],
        },
    ])("$name", ({ iconOnly, room, shown, boxes }) => {
        expect(settledTabBoxes(full, icon, iconOnly, room, shown)).toEqual(boxes);
    });
});

describe("addTab", () => {
    it("opens the pane on the tab when it has none", () => {
        const s = addTab(EMPTY_WORKSPACE, changes);
        expect(s.tabs.map(tabKey)).toEqual(["changes"]);
        expect(s.active).toBe("changes");
        expect(s.unseen).toEqual([]);
    });

    it("joins behind the active tab, marked unseen", () => {
        const s = addTab(withTabs(file("a.ts", 3)), run("r1"));
        expect(s.tabs.map(tabKey)).toEqual(["file:a.ts", "run:r1"]);
        expect(s.active).toBe("file:a.ts");
        expect(s.unseen).toEqual(["run:r1"]);
    });

    it("marks an existing tab once and keeps its sub-state", () => {
        const s0 = updateTab(withTabs(changes, file("a.ts", 3)), "changes", { selected: "b.ts" });
        const s = addTab(addTab(s0, changes), changes);
        expect(s.tabs[0]).toEqual({ kind: "changes", selected: "b.ts" });
        expect(s.unseen).toEqual(["changes"]);
    });

    it("leaves the active tab unmarked", () => {
        expect(addTab(withTabs(changes), changes).unseen).toEqual([]);
    });

    it("keeps a collapsed pane collapsed", () => {
        const s = addTab(setCollapsed(withTabs(file("a.ts", 3)), true), changes);
        expect(s.collapsed).toBe(true);
        expect(paneShape(s)).toBe("strip");
    });
});

describe("unseen", () => {
    const marked = () => addTab(withTabs(file("a.ts", 3)), run("r1"));

    it("clears when the tab is activated", () => {
        expect(activateTab(marked(), "run:r1").unseen).toEqual([]);
    });

    it("clears when the tab is opened", () => {
        expect(openTab(marked(), run("r1")).unseen).toEqual([]);
    });

    it("goes with its closed tab", () => {
        expect(closeTab(marked(), "run:r1").unseen).toEqual([]);
    });
});

describe("the Board tab", () => {
    const ref = (boardId: string): BoardRef => ({ channelId: "ch1", boardId });
    const rows = (s: WorkspaceState) => s.tabs.find((t) => t.kind === "board")?.boards.map((b) => b.boardId) ?? null;

    it("is one tab, keyed board and labelled Boards, however many boards it lists", () => {
        const tab: WorkspaceTab = { kind: "board", boards: [ref("b1"), ref("b2")] };
        expect(tabKey(tab)).toBe("board");
        expect(tabLabel(tab, undefined)).toBe("Boards");
    });

    it("joins behind the active tab with its unseen mark, the active tab kept", () => {
        const s = joinBoard(withTabs(changes), ref("b1"));
        expect(s.tabs.map(tabKey)).toEqual(["changes", "board"]);
        expect(s.active).toBe("changes");
        expect(s.unseen).toEqual(["board"]);
        expect(rows(s)).toEqual(["b1"]);
    });

    it("opens the pane on it when the agent has no tabs", () => {
        const s = joinBoard(EMPTY_WORKSPACE, ref("b1"));
        expect(s.active).toBe("board");
        expect(s.unseen).toEqual([]);
        expect(paneShape(s)).toBe("open");
    });

    it("keeps a board's row in place when it draws again, and adds a new board's row after the others", () => {
        const s = [ref("b1"), ref("b2"), ref("b1"), ref("b3")].reduce(joinBoard, withTabs(changes));
        expect(rows(s)).toEqual(["b1", "b2", "b3"]);
        expect(s.tabs.map(tabKey)).toEqual(["changes", "board"]);
    });

    it("marks nothing unseen when it lands on the tab you are looking at", () => {
        const s = joinBoard(activateTab(joinBoard(withTabs(changes), ref("b1")), "board"), ref("b2"));
        expect(s.active).toBe("board");
        expect(s.unseen).toEqual([]);
    });

    it("clears its unseen mark when it is shown", () => {
        expect(activateTab(joinBoard(withTabs(changes), ref("b1")), "board").unseen).toEqual([]);
    });

    it("drops one board's row, and closes when its last row goes", () => {
        const two = [ref("b1"), ref("b2")].reduce(joinBoard, withTabs(changes));
        expect(rows(dropBoard(two, "b1"))).toEqual(["b2"]);
        const none = dropBoard(dropBoard(two, "b1"), "b2");
        expect(none.tabs.map(tabKey)).toEqual(["changes"]);
        expect(none.unseen).toEqual([]);
        expect(dropBoard(withTabs(changes), "b1")).toEqual(withTabs(changes));
    });

    it("comes back after a close with only the board that drew next", () => {
        const closed = closeTab([ref("b1"), ref("b2")].reduce(joinBoard, withTabs(changes)), "board");
        expect(rows(joinBoard(closed, ref("b2")))).toEqual(["b2"]);
    });
});

describe("finishedRowTabs", () => {
    const lineage = {
        roles: {
            "ended:r1:t-4": { kind: "worker", leadRunId: "r1", taskId: "t-4" },
            "ended:r1:verifier:v2": { kind: "stage", leadRunId: "r1", stageRole: "verifier" },
            "ended:r1:review:rv1": { kind: "stage", leadRunId: "r1", stageRole: "plan-reviewer" },
            "final:r1": { kind: "stage", leadRunId: "r1", stageRole: "verifier" },
        },
        runs: {
            r1: {
                runId: "r1",
                channelId: "c1",
                title: "stats",
                project: "linkshelf",
                dag: { final: { state: "passed", round: 2, verifierrunid: "v2" } },
            },
        },
    } as unknown as Lineage;

    it.each<[string, string, WorkspaceTab[]]>([
        [
            "a done worker: its Task tab, then Changes",
            "ended:r1:t-4",
            [{ kind: "task", runId: "r1", taskId: "t-4" }, changes],
        ],
        [
            "the Final stage row: the current round's Final tab, then Changes",
            "final:r1",
            [{ kind: "final", runId: "r1", round: null }, changes],
        ],
        [
            "an ended verifier: the Final tab on its round, marked as its session, then Changes",
            "ended:r1:verifier:v2",
            [{ kind: "final", runId: "r1", round: 2, session: "v2" }, changes],
        ],
        ["an ended plan reviewer: nothing", "ended:r1:review:rv1", []],
        ["a live agent: nothing", "tab-1", []],
        ["an ended id the lineage has not placed yet: nothing", "ended:r9:t-1", []],
    ])("%s", (_what, id, want) => {
        expect(finishedRowTabs(id, lineage)).toEqual(want);
    });
});

describe("seedConductor", () => {
    const task: WorkspaceTab = { kind: "task", runId: "r1", taskId: "t-1" };
    const final: WorkspaceTab = { kind: "final", runId: "r1", round: null };

    // handedOff false is the kickoff: the Initiative tab alone
    it.each<[string, WorkspaceState, boolean, WorkspaceTab[], string, string[]]>([
        ["an empty pane opens the initiative", EMPTY_WORKSPACE, false, [initiative("e1")], "initiative:e1", []],
        [
            "drops run, task and final tabs, the initiative taking the shown run's place",
            withTabs(file("a.ts", null), task, final, run("r1")),
            false,
            [initiative("e1"), file("a.ts", null)],
            "initiative:e1",
            [],
        ],
        [
            "moves a held initiative first with its open chunk, leaving the shown tab shown",
            withTabs(docs(null), initiative("e1", 3), file("a.ts", null)),
            false,
            [initiative("e1", 3), docs(null), file("a.ts", null)],
            "file:a.ts",
            [],
        ],
        [
            "a pane of only run tabs leaves the initiative alone",
            withTabs(run("r1"), task),
            false,
            [initiative("e1")],
            "initiative:e1",
            [],
        ],
        [
            "joins a new initiative behind a shown tab that stays, unseen",
            withTabs(file("a.ts", null)),
            false,
            [initiative("e1"), file("a.ts", null)],
            "file:a.ts",
            ["initiative:e1"],
        ],
        [
            "handed off, an empty pane opens the Conductor tab before the initiative",
            EMPTY_WORKSPACE,
            true,
            [conductor("e1"), initiative("e1")],
            "conductor:e1",
            [],
        ],
        [
            "handed off, the Conductor tab takes over a shown initiative, which keeps its open chunk",
            withTabs(file("a.ts", null), initiative("e1", 3)),
            true,
            [conductor("e1"), initiative("e1", 3), file("a.ts", null)],
            "conductor:e1",
            [],
        ],
        [
            "handed off, the Conductor tab takes a dropped run's place",
            withTabs(file("a.ts", null), run("r1")),
            true,
            [conductor("e1"), initiative("e1"), file("a.ts", null)],
            "conductor:e1",
            [],
        ],
        [
            "handed off, both join behind a shown tab that stays, unseen",
            withTabs(file("a.ts", null)),
            true,
            [conductor("e1"), initiative("e1"), file("a.ts", null)],
            "file:a.ts",
            ["initiative:e1", "conductor:e1"],
        ],
        [
            "handed off, a pane that has both is left as it is",
            withTabs(conductor("e1"), initiative("e1"), file("a.ts", null)),
            true,
            [conductor("e1"), initiative("e1"), file("a.ts", null)],
            "file:a.ts",
            [],
        ],
    ])("%s", (_what, before, handedOff, tabs, active, unseen) => {
        const s = seedConductor(before, "e1", handedOff);
        expect(s.tabs).toEqual(tabs);
        expect(s.active).toBe(active);
        expect(s.unseen).toEqual(unseen);
    });

    it("a handoff after the kickoff's seed puts the Conductor tab first and shows it", () => {
        const kickoff = seedConductor(withTabs(file("a.ts", null)), "e1", false);
        const s = seedConductor(activateTab(kickoff, "initiative:e1"), "e1", true);
        expect(s.tabs).toEqual([conductor("e1"), initiative("e1"), file("a.ts", null)]);
        expect(s.active).toBe("conductor:e1");
    });
});

describe("tabFixed", () => {
    it.each<[string, WorkspaceTab, string | null, boolean]>([
        ["the conductor's own initiative", initiative("e1"), "e1", true],
        ["another initiative in a conductor's pane", initiative("e2"), "e1", false],
        ["another tab in a conductor's pane", file("a.ts", null), "e1", false],
        ["an initiative in a pane that is no conductor's", initiative("e1"), null, false],
        ["the conductor's own Conductor tab", conductor("e1"), "e1", true],
        ["a Conductor tab in a pane that is no conductor's", conductor("e1"), null, false],
        ["Hub's History", history, null, true],
    ])("%s", (_what, tab, conductorEffort, fixed) => {
        expect(tabFixed(tab, conductorEffort)).toBe(fixed);
    });
});
