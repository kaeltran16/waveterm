// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

import { afterEach, describe, expect, it, vi } from "vitest";

import { globalStore } from "@/app/store/jotaiStore";
import type { ArrowKey, GridPath } from "./cockpitgridmodel";
import { cockpitDragAtom } from "./cockpitlayoutstore";
import { cockpitBoardNav, type CockpitBoardNav, type CockpitKeyDeps } from "./usecockpitkeyboard";

// three tiles side by side
const PATH: GridPath = {
    grid: ["a", "b", "c"],
    idle: ["i1"],
    layout: { 0: { x: 0, y: 0, w: 1, h: 1 }, 1: { x: 1, y: 0, w: 1, h: 1 }, 2: { x: 2, y: 0, w: 1, h: 1 } },
};

function board(cursorId: string | undefined, path = PATH) {
    const deps = {
        path,
        cursorId,
        setCursorId: vi.fn(),
        trailRef: { current: {} },
        zoom: vi.fn(),
        zoomIdle: vi.fn(),
        dismiss: vi.fn(),
        openAgent: vi.fn(),
        resize: vi.fn(),
    } satisfies CockpitKeyDeps;
    return { deps, nav: cockpitBoardNav(() => deps) };
}

const actions = (d: CockpitKeyDeps) => [d.zoom, d.zoomIdle, d.dismiss, d.openAgent, d.setCursorId, d.resize];

describe("the Cockpit board's keys", () => {
    afterEach(() => globalStore.set(cockpitDragAtom, null));

    it.each<[string, string, (n: CockpitBoardNav) => boolean, (d: CockpitKeyDeps) => unknown, unknown[]]>([
        ["Space on a thumbnail zooms it", "b", (n) => n.zoom(), (d) => d.zoom, ["b"]],
        ["Space on an Idle name zooms it back out of Idle", "i1", (n) => n.zoom(), (d) => d.zoomIdle, ["i1"]],
        [
            "d on a thumbnail dismisses it, the cursor taking the next",
            "b",
            (n) => n.dismiss(),
            (d) => d.dismiss,
            ["b", "c"],
        ],
        ["Enter on a thumbnail opens it on the Agent surface", "b", (n) => n.open(), (d) => d.openAgent, ["b"]],
        ["Enter on an Idle name opens it on the Agent surface", "i1", (n) => n.open(), (d) => d.openAgent, ["i1"]],
        [
            "a bare arrow moves the cursor to the tile beside",
            "b",
            (n) => n.move("ArrowRight"),
            (d) => d.setCursorId,
            ["c"],
        ],
    ])("%s", (_, cursor, act, pick, args) => {
        const { deps, nav } = board(cursor);
        expect(act(nav)).toBe(true);
        expect(pick(deps)).toHaveBeenCalledWith(...args);
        expect(deps.resize).not.toHaveBeenCalled();
    });

    it.each<[ArrowKey, string]>([
        ["ArrowLeft", "left"],
        ["ArrowRight", "right"],
        ["ArrowUp", "up"],
        ["ArrowDown", "down"],
    ])("Alt+%s resizes the selected session %s and leaves the cursor", (key, direction) => {
        const { deps, nav } = board("b");
        expect(nav.resize(key)).toBe(true);
        expect(deps.resize).toHaveBeenCalledWith("b", direction);
        expect(deps.setCursorId).not.toHaveBeenCalled();
    });

    const oneSession: GridPath = { grid: ["a"], idle: ["i1"], layout: { 0: { x: 0, y: 0, w: 1, h: 1 } } };

    it.each<[string, string, GridPath]>([
        ["with one session", "a", oneSession],
        ["on an Idle name", "i1", PATH],
    ])("Alt+arrows pass the key %s", (_, cursor, path) => {
        const { deps, nav } = board(cursor, path);
        expect(nav.resize("ArrowRight")).toBe(false);
        expect(deps.resize).not.toHaveBeenCalled();
        expect(deps.setCursorId).not.toHaveBeenCalled();
    });

    it.each<[string, (n: CockpitBoardNav) => boolean]>([
        ["Alt+arrow", (n) => n.resize("ArrowRight")],
        ["an arrow", (n) => n.move("ArrowRight")],
        ["Space", (n) => n.zoom()],
        ["d", (n) => n.dismiss()],
        ["Enter", (n) => n.open()],
    ])("while a tile is dragged, %s stands down", (_, act) => {
        // slot 0, as any slot a drag holds
        globalStore.set(cockpitDragAtom, 0);
        const { deps, nav } = board("b");
        expect(act(nav)).toBe(false);
        for (const fn of actions(deps)) {
            expect(fn).not.toHaveBeenCalled();
        }
    });

    it.each<[string, string | undefined, (n: CockpitBoardNav) => boolean]>([
        ["d on an Idle name", "i1", (n) => n.dismiss()],
        ["Space with no cursor", undefined, (n) => n.zoom()],
        ["Enter with no cursor", undefined, (n) => n.open()],
    ])("%s passes the key", (_, cursor, act) => {
        const { deps, nav } = board(cursor);
        expect(act(nav)).toBe(false);
        for (const fn of actions(deps)) {
            expect(fn).not.toHaveBeenCalled();
        }
    });
});
