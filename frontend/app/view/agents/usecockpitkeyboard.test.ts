// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

import { afterEach, describe, expect, it, vi } from "vitest";

const tabbedOwns = vi.hoisted(() => ({ value: false }));
vi.mock("@/app/store/keybindings/dispatcher", () => ({ tabbedControlOwns: () => tabbedOwns.value }));

import { globalStore } from "@/app/store/jotaiStore";
import type { KeyboardEvent } from "react";
import type { GridPath } from "./cockpitgridmodel";
import { cockpitDragAtom } from "./cockpitlayoutstore";
import { useCockpitKeyboard, type CockpitKeyDeps } from "./usecockpitkeyboard";

// three tiles side by side
const PATH: GridPath = {
    grid: ["a", "b", "c"],
    idle: ["i1"],
    layout: { 0: { x: 0, y: 0, w: 1, h: 1 }, 1: { x: 1, y: 0, w: 1, h: 1 }, 2: { x: 2, y: 0, w: 1, h: 1 } },
};

function handler(cursorId: string, zoomed = false, path = PATH) {
    const deps = {
        path,
        cursorId,
        zoomed,
        setCursorId: vi.fn(),
        trailRef: { current: {} },
        zoom: vi.fn(),
        unzoom: vi.fn(),
        zoomIdle: vi.fn(),
        dismiss: vi.fn(),
        openAgent: vi.fn(),
        resize: vi.fn(),
    } satisfies CockpitKeyDeps;
    return { deps, onKey: useCockpitKeyboard(deps) };
}

const press = (key: string, over: Record<string, unknown> = {}) => {
    const e = { key, target: { tagName: "DIV" }, preventDefault: vi.fn(), ...over };
    return e as unknown as KeyboardEvent;
};

describe("the Cockpit grid's keys", () => {
    afterEach(() => globalStore.set(cockpitDragAtom, null));

    it.each<[string, string, string, (d: CockpitKeyDeps) => unknown, unknown[]]>([
        ["Space on a thumbnail zooms it", "b", " ", (d) => d.zoom, ["b"]],
        ["Space on an Idle name zooms it back out of Idle", "i1", " ", (d) => d.zoomIdle, ["i1"]],
        ["d on a thumbnail dismisses it, the cursor taking the next", "b", "d", (d) => d.dismiss, ["b", "c"]],
        ["Enter on a thumbnail opens it on the Agent surface", "b", "Enter", (d) => d.openAgent, ["b"]],
        ["Enter on an Idle name opens it on the Agent surface", "i1", "Enter", (d) => d.openAgent, ["i1"]],
        ["a bare arrow moves the cursor to the tile beside", "b", "ArrowRight", (d) => d.setCursorId, ["c"]],
    ])("%s", (_, cursor, key, pick, args) => {
        const { deps, onKey } = handler(cursor);
        const e = press(key);
        onKey(e);
        expect(pick(deps)).toHaveBeenCalledWith(...args);
        expect(e.preventDefault).toHaveBeenCalled();
        expect(deps.resize).not.toHaveBeenCalled();
    });

    it.each([
        ["ArrowLeft", "left"],
        ["ArrowRight", "right"],
        ["ArrowUp", "up"],
        ["ArrowDown", "down"],
    ])("Alt+%s resizes the selected session %s and leaves the cursor", (key, direction) => {
        const { deps, onKey } = handler("b");
        const e = press(key, { altKey: true });
        onKey(e);
        expect(deps.resize).toHaveBeenCalledWith("b", direction);
        expect(deps.setCursorId).not.toHaveBeenCalled();
        expect(e.preventDefault).toHaveBeenCalled();
    });

    const oneSession: GridPath = { grid: ["a"], idle: ["i1"], layout: { 0: { x: 0, y: 0, w: 1, h: 1 } } };

    it.each<[string, string, boolean, GridPath, Record<string, unknown>]>([
        ["while a session is zoomed", "b", true, PATH, {}],
        ["with one session", "a", false, oneSession, {}],
        ["on an Idle name", "i1", false, PATH, {}],
        ["with Ctrl held too", "b", false, PATH, { ctrlKey: true }],
        ["typed into an input", "b", false, PATH, { target: { tagName: "INPUT" } }],
    ])("Alt+arrows do nothing %s", (_, cursor, zoomed, path, over) => {
        const { deps, onKey } = handler(cursor, zoomed, path);
        onKey(press("ArrowRight", { altKey: true, ...over }));
        expect(deps.resize).not.toHaveBeenCalled();
        expect(deps.setCursorId).not.toHaveBeenCalled();
    });

    it.each<[string, Record<string, unknown>]>([
        ["ArrowRight", { altKey: true }],
        ["ArrowRight", {}],
        [" ", {}],
        ["d", {}],
        ["Enter", {}],
    ])("while a tile is dragged, %j %j stands down", (key, over) => {
        // slot 0, as any slot a drag holds
        globalStore.set(cockpitDragAtom, 0);
        const { deps, onKey } = handler("b");
        onKey(press(key, over));
        for (const fn of [deps.resize, deps.zoom, deps.dismiss, deps.openAgent, deps.setCursorId]) {
            expect(fn).not.toHaveBeenCalled();
        }
    });

    it.each<[string, string, string, boolean]>([
        ["d on an Idle name", "i1", "d", false],
        // the zoomed view's own keys hold these, and a d its pane did not take must not dismiss the session
        ["d while a session is zoomed", "b", "d", true],
        ["an arrow while a session is zoomed", "b", "ArrowRight", true],
    ])("%s does nothing", (_, cursor, key, zoomed) => {
        const { deps, onKey } = handler(cursor, zoomed);
        onKey(press(key));
        for (const fn of [deps.zoom, deps.unzoom, deps.zoomIdle, deps.dismiss, deps.openAgent, deps.setCursorId]) {
            expect(fn).not.toHaveBeenCalled();
        }
    });

    it.each<[string, Record<string, unknown>, boolean]>([
        ["outside a text field returns to the board", {}, true],
        ["typed into the composer stays zoomed", { target: { tagName: "TEXTAREA" } }, false],
    ])("Space while a session is zoomed, %s", (_, over, unzooms) => {
        const { deps, onKey } = handler("b", true);
        const e = press(" ", over);
        onKey(e);
        expect(deps.unzoom).toHaveBeenCalledTimes(unzooms ? 1 : 0);
        expect(e.preventDefault).toHaveBeenCalledTimes(unzooms ? 1 : 0);
        expect(deps.zoom).not.toHaveBeenCalled();
    });

    it.each<[string, Record<string, unknown>]>([
        ["a chord with Ctrl", { ctrlKey: true }],
        ["a chord with Alt", { altKey: true }],
        ["a key typed into an input", { target: { tagName: "INPUT" } }],
    ])("leave %s alone", (_, over) => {
        const { deps, onKey } = handler("b");
        const e = press(" ", over);
        onKey(e);
        expect(deps.zoom).not.toHaveBeenCalled();
        expect(e.preventDefault).not.toHaveBeenCalled();
    });

    it("leave Enter to a button reached with Tab", () => {
        const { deps, onKey } = handler("b");
        tabbedOwns.value = true;
        const e = press("Enter");
        onKey(e);
        tabbedOwns.value = false;
        expect(deps.openAgent).not.toHaveBeenCalled();
        expect(e.preventDefault).not.toHaveBeenCalled();
    });
});
