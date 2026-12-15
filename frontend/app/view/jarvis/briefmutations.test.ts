// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it, vi } from "vitest";
import { autonomyBand } from "./autonomymodel";
import {
    effortOps,
    moveToProjectItems,
    mutationRunner,
    pauseEntry,
    revealChanges,
    trackerEdits,
    type EffortWrites,
    type MutationDeps,
    type PauseEntry,
} from "./briefmutations";
import { chunkKey, effortKey } from "./briefundo";
import { buildEffortCard } from "./effortmodel";
import type { ChunkRowModel } from "./effortstore";

const OREF = "effort:e1";
const LINE = "initiatives:" + OREF;

const chunk = (label: string, stage = "", status = "pending"): ChunkRowModel => ({
    label,
    status,
    stage,
    tone: "pending",
    trail: [],
    workrefs: [],
});

const effort = (status: string, state?: string) => ({
    title: "Ship it",
    status,
    autonomy: state != null ? ({ state } as EffortAutonomy) : undefined,
});

// runs: 0 = A[a,b], 1 = B[c]
const plan = [chunk("a", "A", "done"), chunk("b", "A"), chunk("c", "B")];

function fakeStore(): EffortWrites {
    const ok = () => vi.fn(() => Promise.resolve());
    return {
        setEffortStatus: ok(),
        actOnAutonomy: ok(),
        setEffortProject: ok(),
        unarchiveEffort: ok(),
        deleteEffort: ok(),
        setChunkStatus: ok(),
        renameChunk: ok(),
        moveChunk: ok(),
        moveChunkToStage: ok(),
        removeChunks: ok(),
        setChunkStage: ok(),
        addChunkAt: ok(),
    };
}

// run executes the write at once, so each test reads the store calls synchronously
function fakeDeps() {
    const deps = {
        store: fakeStore(),
        undo: { notify: vi.fn(), schedule: vi.fn(), error: vi.fn() },
        run: vi.fn((fn: () => Promise<void>) => void fn()),
        setError: vi.fn(),
        closeInitiative: vi.fn(),
    } satisfies MutationDeps;
    return deps;
}

// the undo a notify call registered
const undoOf = (deps: ReturnType<typeof fakeDeps>, call = 0): (() => void) => deps.undo.notify.mock.calls[call][1];

function editsFor(deps: MutationDeps, pending = new Set<string>()) {
    return trackerEdits(deps, {
        oref: OREF,
        effort: { title: "Ship it", status: "active" },
        chunks: plan,
        pendingDeletes: pending,
        ui: { onRename: vi.fn(), onDetails: vi.fn(), onActivity: vi.fn() },
    });
}

describe("mutationRunner", () => {
    it("clears the previous error and shows a rejected write's message", async () => {
        const setError = vi.fn();
        mutationRunner(setError)(() => Promise.reject(new Error("refused")));
        expect(setError).toHaveBeenLastCalledWith(null);
        await Promise.resolve();
        await Promise.resolve();
        expect(setError).toHaveBeenLastCalledWith("refused");
    });

    it("leaves the error cleared when the write succeeds", async () => {
        const setError = vi.fn();
        mutationRunner(setError)(() => Promise.resolve());
        await Promise.resolve();
        expect(setError.mock.calls).toEqual([[null]]);
    });
});

// a promise the test settles by hand, so a toast's timing relative to the write can be asserted
function deferred() {
    let resolve!: () => void;
    let reject!: (reason?: unknown) => void;
    const promise = new Promise<void>((res, rej) => {
        resolve = res;
        reject = rej;
    });
    return { promise, resolve, reject };
}

const flush = () => new Promise<void>((r) => setTimeout(r, 0));

describe("moveToProjectItems", () => {
    const click = (items: ContextMenuItem[], label: string) => items.find((i) => i.label === label)!.click!();

    it("toasts Moved to X after the write and reports a rejection", async () => {
        const held = deferred();
        const deps = fakeDeps();
        deps.store.setEffortProject = vi.fn(() => held.promise);
        click(moveToProjectItems(deps, OREF, "cyber", ["cyber", "jobs"]), "jobs");
        await flush();
        expect(deps.undo.notify).not.toHaveBeenCalled();
        held.resolve();
        await flush();
        expect(deps.undo.notify.mock.calls[0][0]).toBe("Moved to jobs");

        const failing = fakeDeps();
        failing.store.setEffortProject = vi.fn(() => Promise.reject(new Error("db locked")));
        click(moveToProjectItems(failing, OREF, "cyber", ["cyber", "jobs"]), "jobs");
        await flush();
        expect(failing.undo.error).toHaveBeenCalledWith("db locked");
        expect(failing.undo.notify).not.toHaveBeenCalled();
    });

    it("lists every project once, sorted, the current one checked, then no project", () => {
        const items = moveToProjectItems(fakeDeps(), OREF, "waveterm", ["siem", "waveterm", "arc"]);
        expect(items.map((i) => [i.label ?? i.type, i.checked ?? null])).toEqual([
            ["arc", false],
            ["siem", false],
            ["waveterm", true],
            ["separator", null],
            ["No project", false],
        ]);
    });

    it("moves the initiative, and its undo moves it back", async () => {
        const deps = fakeDeps();
        click(moveToProjectItems(deps, OREF, "cyber", ["cyber", "jobs"]), "jobs");
        expect(deps.store.setEffortProject).toHaveBeenCalledWith(OREF, "jobs");
        await flush();
        expect(deps.undo.notify.mock.calls[0][0]).toBe("Moved to jobs");
        undoOf(deps)();
        expect(deps.store.setEffortProject).toHaveBeenLastCalledWith(OREF, "cyber");
    });

    it("reports a failed undo through undo.error", async () => {
        const deps = fakeDeps();
        click(moveToProjectItems(deps, OREF, "cyber", ["cyber", "jobs"]), "jobs");
        await flush();
        deps.store.setEffortProject = vi.fn(() => Promise.reject(new Error("db locked")));
        undoOf(deps)();
        await flush();
        expect(deps.undo.error).toHaveBeenCalledWith("db locked");
    });

    it("clears the project, and keeps a current project Arc no longer lists", async () => {
        const deps = fakeDeps();
        const items = moveToProjectItems(deps, OREF, "gone", ["jobs"]);
        expect(items.find((i) => i.label === "gone")?.checked).toBe(true);
        click(items, "No project");
        expect(deps.store.setEffortProject).toHaveBeenCalledWith(OREF, "");
        await flush();
        expect(deps.undo.notify.mock.calls[0][0]).toBe("Moved to no project");
    });

    it("writes nothing when the current project is chosen", () => {
        const deps = fakeDeps();
        click(moveToProjectItems(deps, OREF, "jobs", ["jobs"]), "jobs");
        expect(deps.store.setEffortProject).not.toHaveBeenCalled();
        expect(deps.undo.notify).not.toHaveBeenCalled();
    });
});

describe("pauseEntry", () => {
    const pauseStatus = (undo: string): PauseEntry => ({
        label: "Pause",
        send: { status: "paused" },
        undo: { status: undo },
    });
    const pauseConductor: PauseEntry = { label: "Pause", send: { auto: "pause" }, undo: { auto: "resume" } };
    const resumeConductor: PauseEntry = { label: "Resume", send: { auto: "resume" }, undo: { auto: "pause" } };
    // left paused by an earlier menu Pause while its autonomy ran; its undo pauses the conductor, not the status
    const resumeStatus: PauseEntry = { label: "Resume", send: { status: "active" }, undo: { auto: "pause" } };

    it.each<[string, string, string | undefined, PauseEntry | null]>([
        ["manual", "active", undefined, pauseStatus("active")],
        [
            "manual, paused",
            "paused",
            undefined,
            { label: "Resume", send: { status: "active" }, undo: { status: "paused" } },
        ],
        ["manual, done", "done", undefined, pauseStatus("done")],
        ["kickoff", "active", "kickoff", pauseConductor],
        ["auto", "active", "auto", pauseConductor],
        ["usage", "active", "usage", pauseConductor],
        ["paused", "active", "paused", resumeConductor],
        ["check-in", "active", "checkin", null],
        ["stopped", "active", "stopped", null],
        ["review", "active", "review", null],
        ["autonomy done", "done", "done", pauseStatus("done")],
        ["autonomy done, still active", "active", "done", pauseStatus("active")],
        ["kickoff left paused", "paused", "kickoff", resumeStatus],
        ["auto left paused", "paused", "auto", resumeStatus],
        ["usage left paused", "paused", "usage", resumeStatus],
        [
            "paused conductor, left paused too",
            "paused",
            "paused",
            { label: "Resume", send: { status: "active", auto: "resume" }, undo: { auto: "pause" } },
        ],
        ["check-in left paused", "paused", "checkin", null],
        ["a state this build does not know", "active", "later", null],
    ])("%s", (_name, status, state, want) => {
        expect(pauseEntry(effort(status, state))).toEqual(want);
    });

    it.each(["kickoff", "auto", "paused", "usage", "checkin", "stopped", "review"])(
        "offers what the band offers in %s",
        (state) => {
            const band = autonomyBand({ state }, { finishing: [], wake: null, total: 1, spent: null, now: 0 });
            const control = band.controls.find((c) => c.kind === "pause" || c.kind === "resume");
            expect(pauseEntry(effort("active", state))?.label).toBe(control?.label);
        }
    );
});

describe("effortOps", () => {
    it.each<[string, ReturnType<typeof effort>, string, [string, string][], [string, string][]]>([
        ["pauses the conductor", effort("active", "auto"), "Paused", [["auto", "pause"]], [["auto", "resume"]]],
        ["resumes the conductor", effort("active", "paused"), "Resumed", [["auto", "resume"]], [["auto", "pause"]]],
        ["frees one left paused", effort("paused", "auto"), "Resumed", [["status", "active"]], [["auto", "pause"]]],
        [
            "frees and resumes one paused twice",
            effort("paused", "paused"),
            "Resumed",
            [
                ["status", "active"],
                ["auto", "resume"],
            ],
            [["auto", "pause"]],
        ],
    ])("%s, and its undo does the opposite", async (_name, e, toast, sent, undone) => {
        const deps = fakeDeps();
        const calls: [string, string][] = [];
        deps.store.setEffortStatus = vi.fn(async (_oref, status) => void calls.push(["status", status]));
        deps.store.actOnAutonomy = vi.fn(async (_oref, action) => void calls.push(["auto", action]));
        effortOps(deps, OREF, e).pause!.run();
        await flush();
        expect(calls.splice(0)).toEqual(sent);
        expect(deps.undo.notify).toHaveBeenCalledWith(toast, expect.any(Function));
        undoOf(deps)();
        await flush();
        expect(calls).toEqual(undone);
    });

    it("a refused conductor pause shows its reason and no Paused toast", async () => {
        const deps = fakeDeps();
        deps.store.actOnAutonomy = vi.fn(() => Promise.reject(new Error("cannot pause")));
        effortOps(deps, OREF, effort("active", "auto")).pause!.run();
        await flush();
        expect(deps.undo.error).toHaveBeenCalledWith("cannot pause");
        expect(deps.undo.notify).not.toHaveBeenCalled();
    });

    it("offers no pause at a check-in", () => {
        expect(effortOps(fakeDeps(), OREF, effort("active", "checkin")).pause).toBeNull();
    });

    it("pauses an active initiative, and its undo sets it back", async () => {
        const deps = fakeDeps();
        effortOps(deps, OREF, effort("active")).pause!.run();
        expect(deps.store.setEffortStatus).toHaveBeenCalledWith(OREF, "paused");
        await flush();
        expect(deps.undo.notify.mock.calls[0][0]).toBe("Paused");
        undoOf(deps)();
        expect(deps.store.setEffortStatus).toHaveBeenLastCalledWith(OREF, "active");
    });

    it("a pause toasts only after the write resolves", async () => {
        const held = deferred();
        const deps = fakeDeps();
        deps.store.setEffortStatus = vi.fn(() => held.promise);
        effortOps(deps, OREF, effort("active")).pause!.run();
        await flush();
        expect(deps.undo.notify).not.toHaveBeenCalled();
        held.resolve();
        await flush();
        expect(deps.undo.notify).toHaveBeenCalledWith("Paused", expect.any(Function));
    });

    it("resumes a paused initiative", async () => {
        const deps = fakeDeps();
        effortOps(deps, OREF, effort("paused")).pause!.run();
        expect(deps.store.setEffortStatus).toHaveBeenCalledWith(OREF, "active");
        await flush();
        expect(deps.undo.notify.mock.calls[0][0]).toBe("Resumed");
    });

    it("archives, and its undo unarchives", async () => {
        const deps = fakeDeps();
        effortOps(deps, OREF, effort("active")).archive();
        expect(deps.store.setEffortStatus).toHaveBeenCalledWith(OREF, "archived");
        await flush();
        expect(deps.undo.notify.mock.calls[0][0]).toBe("Archived “Ship it”");
        undoOf(deps)();
        expect(deps.store.unarchiveEffort).toHaveBeenCalledWith(OREF);
    });

    it("a rejected archive reports through undo.error and toasts nothing", async () => {
        const deps = fakeDeps();
        deps.store.setEffortStatus = vi.fn(() => Promise.reject(new Error("db locked")));
        effortOps(deps, OREF, effort("active")).archive();
        await flush();
        expect(deps.undo.error).toHaveBeenCalledWith("db locked");
        expect(deps.undo.notify).not.toHaveBeenCalled();
    });

    it("a rejected unarchive reports through undo.error", async () => {
        const deps = fakeDeps();
        deps.store.unarchiveEffort = vi.fn(() => Promise.reject(new Error("db locked")));
        effortOps(deps, OREF, effort("archived")).unarchive();
        await flush();
        expect(deps.undo.error).toHaveBeenCalledWith("db locked");
    });

    it("a failed undo reports through undo.error", async () => {
        const deps = fakeDeps();
        effortOps(deps, OREF, effort("active")).archive();
        await flush();
        deps.store.unarchiveEffort = vi.fn(() => Promise.reject("gone"));
        undoOf(deps)();
        await flush();
        expect(deps.undo.error).toHaveBeenCalledWith("gone");
    });

    it("writes through the store, not through run", async () => {
        const deps = fakeDeps();
        effortOps(deps, OREF, effort("active")).pause!.run();
        await flush();
        expect(deps.run).not.toHaveBeenCalled();
    });

    it("deletes through the undo window and collapses the row first", () => {
        const deps = fakeDeps();
        effortOps(deps, OREF, effort("active")).remove();
        expect(deps.closeInitiative).toHaveBeenCalledWith(LINE);
        const [keys, text, commit] = deps.undo.schedule.mock.calls[0];
        expect(keys).toEqual([effortKey(OREF)]);
        expect(text).toBe("Deleted “Ship it”");
        expect(deps.store.deleteEffort).not.toHaveBeenCalled();
        void commit();
        expect(deps.store.deleteEffort).toHaveBeenCalledWith(OREF);
    });
});

describe("trackerEdits", () => {
    it("names the plan it edits", () => {
        const e = editsFor(fakeDeps());
        expect(e.oid).toBe("e1");
        expect(e.total).toBe(3);
        expect(e.stages).toEqual(["A", "B"]);
        expect(e.effortStatus).toBe("active");
    });

    it("sets a chunk's status, and its undo restores the one it had", () => {
        const deps = fakeDeps();
        editsFor(deps).onSetStatus("a", "blocked");
        expect(deps.store.setChunkStatus).toHaveBeenCalledWith(OREF, "a", "blocked");
        expect(deps.undo.notify.mock.calls[0][0]).toBe("Marked “a” blocked");
        undoOf(deps)();
        expect(deps.store.setChunkStatus).toHaveBeenLastCalledWith(OREF, "a", "done");
    });

    it("moves a chunk inside its run, and its undo puts it back at its old position", () => {
        const deps = fakeDeps();
        const e = editsFor(deps);
        expect(e.canMove("a", "up")).toBe(false);
        expect(e.canMove("b", "down")).toBe(false);
        e.onMoveChunk("a", "down");
        expect(deps.store.moveChunk).toHaveBeenCalledWith(OREF, plan, "a", 2);
        undoOf(deps)();
        expect(deps.store.moveChunk).toHaveBeenLastCalledWith(OREF, plan, "a", 1);
    });

    it("does nothing for a move that has nowhere to go", () => {
        const deps = fakeDeps();
        editsFor(deps).onMoveChunk("a", "up");
        expect(deps.store.moveChunk).not.toHaveBeenCalled();
        expect(deps.undo.notify).not.toHaveBeenCalled();
    });

    it("moves a chunk to another stage, and its undo returns it to its own", () => {
        const deps = fakeDeps();
        editsFor(deps).onMoveToStage("a", "B");
        expect(deps.store.moveChunkToStage).toHaveBeenCalledWith(OREF, plan, "a", "B", 3);
        expect(deps.undo.notify.mock.calls[0][0]).toBe("Moved to B");
        undoOf(deps)();
        expect(deps.store.moveChunkToStage).toHaveBeenLastCalledWith(OREF, plan, "a", "A", 1);
    });

    it("deletes a chunk through the undo window", () => {
        const deps = fakeDeps();
        editsFor(deps).onDeleteChunk("b");
        const [keys, text, commit] = deps.undo.schedule.mock.calls[0];
        expect(keys).toEqual([chunkKey(OREF, "b")]);
        expect(text).toBe("Deleted “b”");
        void commit();
        expect(deps.store.removeChunks).toHaveBeenCalledWith(OREF, plan, ["b"]);
    });

    it("refuses to delete the last chunk left once pending deletes are counted", () => {
        const deps = fakeDeps();
        const pending = new Set([chunkKey(OREF, "a"), chunkKey(OREF, "b")]);
        editsFor(deps, pending).onDeleteChunk("c");
        expect(deps.setError).toHaveBeenCalledWith("An initiative keeps at least one chunk.");
        expect(deps.undo.schedule).not.toHaveBeenCalled();
    });

    it("deletes a whole stage run, naming the stage and its count", () => {
        const deps = fakeDeps();
        editsFor(deps).onDeleteStage(0);
        const [keys, text] = deps.undo.schedule.mock.calls[0];
        expect(keys).toEqual([chunkKey(OREF, "a"), chunkKey(OREF, "b")]);
        expect(text).toBe("Deleted stage “A” · 2 chunks");
    });

    it("renames a stage run's chunks together", () => {
        const deps = fakeDeps();
        editsFor(deps).onRenameStage(0, "Alpha");
        expect(deps.store.setChunkStage).toHaveBeenCalledWith(OREF, ["a", "b"], "Alpha");
    });

    it("adds a chunk at the end of a stage run, or at the end of the plan", () => {
        const deps = fakeDeps();
        const e = editsFor(deps);
        e.onAddChunk("x", "A", 0);
        expect(deps.store.addChunkAt).toHaveBeenCalledWith(OREF, "x", "A", 3);
        e.onAddChunk("y", "", null);
        expect(deps.store.addChunkAt).toHaveBeenLastCalledWith(OREF, "y", "", undefined);
    });

    it("hands the footer's status actions to the same ops the context menu uses", () => {
        const deps = fakeDeps();
        editsFor(deps).onDelete();
        expect(deps.closeInitiative).toHaveBeenCalledWith(LINE);
        expect(deps.undo.schedule.mock.calls[0][0]).toEqual([effortKey(OREF)]);
    });
});

describe("revealChanges", () => {
    const DAY = 24 * 60 * 60 * 1000;
    const NOW = 100 * DAY;
    const card = (oid: string, project: string, days: number, over: Partial<EffortSummary> = {}) =>
        buildEffortCard({
            oref: "effort:" + oid,
            title: "Brief polish",
            project,
            status: "active",
            done: 0,
            total: 1,
            updatedts: NOW - days * DAY,
            ...over,
        } as EffortSummary);
    const old = { status: "archived" };
    const input = {
        oref: OREF,
        // a collapsed group draws its four newest, so arc's fifth is behind its control; siem is quiet, so folded
        live: [...["e1", "e2", "e3", "e4", "e5"].map((oid, i) => card(oid, "arc", i + 1)), card("quiet", "siem", 20)],
        archived: [
            ...["a1", "a2", "a3", "a4"].map((oid, i) => card(oid, "arc", i + 1, old)),
            card("a-done", "done", 9, old),
        ],
        showArchived: false,
        project: null,
        query: "",
        only: null,
        open: new Set<string>(),
        foldedOpen: false,
        now: NOW,
    };
    type Input = Parameters<typeof revealChanges>[0];
    const NOTHING = {
        found: true,
        clearProject: false,
        openGroup: null,
        unfoldProjects: false,
        showArchived: false,
        clearQuery: false,
        clearOnly: false,
    };

    it.each<[string, Partial<Input>, Partial<ReturnType<typeof revealChanges>>]>([
        ["changes nothing for an initiative already drawn", {}, {}],
        ["opens the group whose control hides it", { oref: "effort:e5" }, { openGroup: "arc" }],
        ["leaves an open group open", { oref: "effort:e5", open: new Set(["arc"]) }, {}],
        ["unfolds the quiet projects", { oref: "effort:quiet" }, { unfoldProjects: true }],
        ["leaves unfolded projects unfolded", { oref: "effort:quiet", foldedOpen: true }, {}],
        ["shows the archived ones for an archived initiative", { oref: "effort:a1" }, { showArchived: true }],
        [
            "shows the archived ones and opens the group past its first three",
            { oref: "effort:a4" },
            { showArchived: true, openGroup: "arc" },
        ],
        [
            "shows the archived ones and unfolds a project with nothing else",
            { oref: "effort:a-done" },
            { showArchived: true, unfoldProjects: true },
        ],
        // a Waiting row matches on its chunk's label and needs, which the initiative's line does not carry
        ["clears a query its line does not match", { query: "G4 label" }, { clearQuery: true }],
        [
            "opens what the cleared query uncovers",
            { oref: "effort:e5", query: "G4 label" },
            { clearQuery: true, openGroup: "arc" },
        ],
        ["keeps a query its line matches, which draws every match", { oref: "effort:e5", query: "polish" }, {}],
        ["keeps its own picked project, which draws every row", { oref: "effort:e5", project: "arc" }, {}],
        [
            "clears a picked project it is not in, and opens its group",
            { oref: "effort:e5", project: "siem" },
            { clearProject: true, openGroup: "arc" },
        ],
        ["clears another region's only", { only: "sessions" }, { clearOnly: true }],
        ["keeps its own region's only", { only: "initiatives" }, {}],
        // the briefing and archived list not loaded yet: the reveal waits for them rather than being spent
        ["reports an initiative in neither list as not found", { live: [], archived: [] }, { found: false }],
    ])("%s", (_name, over, changes) => {
        expect(revealChanges({ ...input, ...over })).toEqual({ ...NOTHING, ...changes });
    });
});

describe("renaming a chunk", () => {
    it("renames it on the plan it was drawn from", () => {
        const deps = fakeDeps();
        editsFor(deps).onRenameChunk("b", " b2 ");
        expect(deps.store.renameChunk).toHaveBeenCalledWith(OREF, plan, "b", " b2 ");
    });
});
