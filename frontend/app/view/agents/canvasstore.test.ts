// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

import { globalStore } from "@/app/store/jotaiStore";
import { atom } from "jotai";
import { afterEach, describe, expect, it } from "vitest";
import type { BrainstormFile } from "./brainstormmodel";
import { attachBrainstorm, detachBrainstorm, updateBrainstorm } from "./brainstormstore";
import type { Mark } from "./canvasmarks";
import {
    attachCanvas,
    canvasOwner,
    canvasWindowAtom,
    canvasWindowScope,
    closeCanvasWindow,
    detachCanvas,
    focusedCanvas,
    getCanvas,
    openCanvasWindow,
    selectCanvasBoard,
    selectCanvasTab,
    selectCanvasWindowDigit,
    selectCanvasWindowTab,
    setCanvasMode,
    setMark,
    setMarking,
    stepCanvasBoard,
    stepCanvasWindow,
    updateCanvas,
} from "./canvasstore";
import { OTHER_TAB, windowTab, windowTabs } from "./canvaswindowmodel";
import { closeWorkspaceTab, openWorkspaceTab, workspaceAtom } from "./workspacestore";

const IDS = ["a1", "a2"];
const A = { topic: "t", dir: "/p/.superpowers/design/t", projectDir: "/p" };
const MARK: Mark = { x: 0, y: 0, w: 20, h: 20, note: "n" };
const BASE = "http://127.0.0.1:5005/canvas/tok";
const BOARDS = [
    { name: "Main.dc.html", x: 0, y: 0, w: 1440, h: 900 },
    { name: "States.dc.html", x: 0, y: 0, w: 1440, h: 900 },
];

function withMark(id: string): void {
    updateCanvas(id, (s) => ({ ...s, marking: true, mark: MARK, boards: BOARDS }));
}

afterEach(() => {
    IDS.forEach(detachCanvas);
});

describe("attachCanvas", () => {
    it("starts in terminal mode, probing, with nothing marked", () => {
        attachCanvas("a1", A, 100);
        expect(getCanvas("a1")).toEqual({
            ...A,
            mode: "terminal",
            board: null,
            all: false,
            boards: [],
            base: null,
            status: "probing",
            lastModifiedMs: null,
            lastViewedMs: 100,
            marking: false,
            mark: null,
            reloadKey: 0,
        });
    });

    it("takes the board it was given", () => {
        attachCanvas("a1", { ...A, board: "States.dc.html" }, 100);
        expect(getCanvas("a1").board).toBe("States.dc.html");
    });

    it("resets the board and mark for a new topic", () => {
        attachCanvas("a1", { ...A, board: "States.dc.html" }, 100);
        withMark("a1");
        updateCanvas("a1", (s) => ({ ...s, base: BASE }));
        attachCanvas("a1", { topic: "u", dir: "/p/.superpowers/design/u", projectDir: "/p" }, 200);
        const s = getCanvas("a1");
        expect(s.board).toBeNull();
        expect(s.mark).toBeNull();
        expect(s.base).toBeNull();
    });

    it("keeps the base and the current board for the same topic", () => {
        attachCanvas("a1", { ...A, board: "States.dc.html" }, 100);
        withMark("a1");
        updateCanvas("a1", (s) => ({ ...s, base: BASE }));
        attachCanvas("a1", A, 200);
        const s = getCanvas("a1");
        expect(s.base).toBe(BASE);
        expect(s.board).toBe("States.dc.html");
        expect(s.mark).toEqual(MARK);
    });

    it("drops the mark when a reveal moves to another board of the same topic", () => {
        attachCanvas("a1", { ...A, board: "Main.dc.html" }, 100);
        withMark("a1");
        attachCanvas("a1", { ...A, board: "States.dc.html" }, 200);
        expect(getCanvas("a1")).toMatchObject({ board: "States.dc.html", mark: null });
    });

    it("drops the mark when a reveal leaves the All view for the board already selected", () => {
        attachCanvas("a1", { ...A, board: "States.dc.html" }, 100);
        selectCanvasTab("a1", "all");
        withMark("a1");
        attachCanvas("a1", { ...A, board: "States.dc.html" }, 200);
        expect(getCanvas("a1")).toMatchObject({ all: false, board: "States.dc.html", mark: null });
    });

    it("drops the base when the same topic is re-attached from another project", () => {
        attachCanvas("a1", A, 100);
        updateCanvas("a1", (s) => ({ ...s, base: BASE }));
        attachCanvas("a1", { topic: A.topic, dir: "/q/.superpowers/design/t", projectDir: "/q" }, 200);
        expect(getCanvas("a1").base).toBeNull();
    });
});

describe("setCanvasMode", () => {
    it("marks the canvas viewed on entering it", () => {
        attachCanvas("a1", A, 100);
        setCanvasMode("a1", "canvas", 500);
        expect(getCanvas("a1").mode).toBe("canvas");
        expect(getCanvas("a1").lastViewedMs).toBe(500);
    });

    it("drops marking and the mark on leaving it", () => {
        attachCanvas("a1", A, 100);
        setCanvasMode("a1", "canvas", 500);
        withMark("a1");
        setCanvasMode("a1", "terminal", 600);
        const s = getCanvas("a1");
        expect(s.mode).toBe("terminal");
        expect(s.marking).toBe(false);
        expect(s.mark).toBeNull();
    });

    it("changes only the agent it names", () => {
        attachCanvas("a1", A, 100);
        attachCanvas("a2", A, 100);
        setCanvasMode("a2", "canvas", 500);
        setCanvasMode("a1", "canvas", 500);
        setCanvasMode("a1", "terminal", 600);
        expect(getCanvas("a1").mode).toBe("terminal");
        expect(getCanvas("a2").mode).toBe("canvas");
        expect(getCanvas("a2").lastViewedMs).toBe(500);
    });

    it("does nothing for an agent with no canvas", () => {
        setCanvasMode("a1", "canvas", 500);
        expect(getCanvas("a1")).toBeNull();
    });
});

describe("board switches", () => {
    it("steps the board and drops the mark", () => {
        attachCanvas("a1", A, 100);
        withMark("a1");
        stepCanvasBoard("a1", 1);
        expect(getCanvas("a1").board).toBe("States.dc.html");
        expect(getCanvas("a1").mark).toBeNull();
    });

    it("selects a board and drops the mark", () => {
        attachCanvas("a1", A, 100);
        withMark("a1");
        selectCanvasBoard("a1", "States.dc.html");
        expect(getCanvas("a1").board).toBe("States.dc.html");
        expect(getCanvas("a1").mark).toBeNull();
    });

    it("opens on the first board's own tab, and All keeps the selected board", () => {
        attachCanvas("a1", A, 100);
        withMark("a1");
        expect(getCanvas("a1").all).toBe(false);
        selectCanvasBoard("a1", "States.dc.html");
        withMark("a1");
        selectCanvasTab("a1", "all");
        expect(getCanvas("a1")).toMatchObject({ all: true, board: "States.dc.html", mark: null });
        selectCanvasTab("a1", "Main.dc.html");
        expect(getCanvas("a1")).toMatchObject({ all: false, board: "Main.dc.html" });
    });

    it("picking a board on the All canvas keeps the All view", () => {
        attachCanvas("a1", A, 100);
        withMark("a1");
        selectCanvasTab("a1", "all");
        selectCanvasBoard("a1", "States.dc.html");
        expect(getCanvas("a1")).toMatchObject({ all: true, board: "States.dc.html" });
    });

    it("steps from the last board to All and on to the first", () => {
        attachCanvas("a1", { ...A, board: "States.dc.html" }, 100);
        withMark("a1");
        stepCanvasBoard("a1", 1);
        expect(getCanvas("a1")).toMatchObject({ all: true, mark: null });
        stepCanvasBoard("a1", 1);
        expect(getCanvas("a1")).toMatchObject({ all: false, board: "Main.dc.html" });
    });

    it("a reveal naming a board opens its tab; one naming none keeps the view", () => {
        attachCanvas("a1", A, 100);
        selectCanvasTab("a1", "all");
        attachCanvas("a1", A, 200);
        expect(getCanvas("a1").all).toBe(true);
        attachCanvas("a1", { ...A, board: "States.dc.html" }, 300);
        expect(getCanvas("a1")).toMatchObject({ all: false, board: "States.dc.html" });
    });
});

describe("marking", () => {
    it("drops the mark when marking ends", () => {
        attachCanvas("a1", A, 100);
        withMark("a1");
        setMarking("a1", false);
        expect(getCanvas("a1").marking).toBe(false);
        expect(getCanvas("a1").mark).toBeNull();
    });

    it("clears the mark and keeps marking on", () => {
        attachCanvas("a1", A, 100);
        withMark("a1");
        setMark("a1", null);
        expect(getCanvas("a1").marking).toBe(true);
        expect(getCanvas("a1").mark).toBeNull();
    });
});

describe("ownership", () => {
    it("finds the agent holding a topic, and forgets it on detach", () => {
        attachCanvas("a2", A, 100);
        const live = new Set(["a2"]);
        expect(canvasOwner("t", live)).toBe("a2");
        expect(canvasOwner("u", live)).toBeNull();
        detachCanvas("a2");
        expect(getCanvas("a2")).toBeNull();
        expect(canvasOwner("t", live)).toBeNull();
    });

    it("closes the agent's Canvas tab on detach, and leaves its other tabs", () => {
        attachCanvas("a1", A, 100);
        openWorkspaceTab("a1", { kind: "changes", selected: null });
        openWorkspaceTab("a1", { kind: "canvas" });
        detachCanvas("a1");
        expect(globalStore.get(workspaceAtom("a1")).tabs.map((t) => t.kind)).toEqual(["changes"]);
        closeWorkspaceTab("a1", "changes");
    });

    it("skips an agent no longer in the roster", () => {
        attachCanvas("a1", A, 100);
        attachCanvas("a2", A, 100);
        expect(canvasOwner("t", new Set(["a2"]))).toBe("a2");
        expect(canvasOwner("t", new Set())).toBeNull();
    });
});

describe("canvas window", () => {
    const open = () => globalStore.get(canvasWindowAtom);

    afterEach(() => {
        globalStore.set(canvasWindowAtom, null);
    });

    it("opens on the named board's tab with marking on and nothing drawn", () => {
        attachCanvas("a1", A, 0);
        updateCanvas("a1", (s) => ({ ...s, boards: BOARDS, all: true, mark: MARK }));
        openCanvasWindow("a1", { board: "States.dc.html", mark: true });
        expect(open()).toBe("a1");
        expect(getCanvas("a1")).toMatchObject({ board: "States.dc.html", all: false, marking: true, mark: null });
    });

    it("keeps the current tab when no board is named", () => {
        attachCanvas("a1", A, 0);
        updateCanvas("a1", (s) => ({ ...s, boards: BOARDS, board: "States.dc.html" }));
        openCanvasWindow("a1");
        expect(open()).toBe("a1");
        expect(getCanvas("a1")).toMatchObject({ board: "States.dc.html", all: false, marking: false });
        openCanvasWindow("a1", { mark: true });
        expect(getCanvas("a1")).toMatchObject({ board: "States.dc.html", marking: true, mark: null });
    });

    it("closing clears the window, marking and the mark", () => {
        attachCanvas("a1", A, 0);
        withMark("a1");
        openCanvasWindow("a1");
        updateCanvas("a1", (s) => ({ ...s, mark: MARK }));
        closeCanvasWindow();
        expect(open()).toBeNull();
        expect(getCanvas("a1")).toMatchObject({ marking: false, mark: null });
    });

    it("closing leaves another agent's canvas alone", () => {
        attachCanvas("a1", A, 0);
        attachCanvas("a2", A, 0);
        withMark("a2");
        openCanvasWindow("a1");
        closeCanvasWindow();
        expect(getCanvas("a2")).toMatchObject({ marking: true, mark: MARK });
    });

    it("detaching the open agent's canvas closes the window, another's does not", () => {
        attachCanvas("a1", A, 0);
        attachCanvas("a2", A, 0);
        openCanvasWindow("a1");
        detachCanvas("a2");
        expect(open()).toBe("a1");
        detachCanvas("a1");
        expect(open()).toBeNull();
    });

    it("does not open for an agent with no canvas", () => {
        openCanvasWindow("a1", { mark: true });
        expect(open()).toBeNull();
    });
});

describe("canvas window tabs", () => {
    const labels = () => windowTabs(canvasWindowScope()!, getCanvas("a1")!.boards).map((t) => t.label);
    const shownTab = () => windowTab(canvasWindowScope()!, getCanvas("a1")!);
    const answer = (label: string, board: string) => ({ label, detail: "", boards: [board] });
    const asked = (over: Partial<BrainstormFile> = {}): BrainstormFile => ({
        v: 1,
        title: "Lag",
        spec: "",
        canvas: "t",
        question: {
            n: 1,
            text: "Which layout?",
            part: "layout",
            options: [answer("Main", "Main.dc.html"), answer("States", "States.dc.html")],
        },
        working: null,
        parts: [{ id: "layout", title: "Layout", state: "asked", body: "" }],
        history: [],
        done: false,
        check: null,
        run: null,
        ...over,
    });
    const WITH_EXTRA = [...BOARDS, { name: "X.dc.html", x: 0, y: 0, w: 1440, h: 900 }];
    const WITH_TWO = [...WITH_EXTRA, { name: "Y.dc.html", x: 0, y: 0, w: 1440, h: 900 }];
    const attach = (boards = BOARDS, file: BrainstormFile | null = asked()) => {
        attachCanvas("a1", A, 0);
        updateCanvas("a1", (s) => ({ ...s, boards }));
        if (file != null) {
            attachBrainstorm("a1", { topic: "lag", cwd: "/p" }, 0);
            updateBrainstorm("a1", (s) => ({ ...s, file }));
        }
    };

    afterEach(() => {
        closeCanvasWindow();
        detachBrainstorm("a1");
    });

    it("are the open question's whatever board the window opens on", () => {
        attach(WITH_EXTRA);
        const opened = ["Main.dc.html", "States.dc.html", "X.dc.html"].map((board) => {
            openCanvasWindow("a1", { board });
            return { labels: labels(), board: getCanvas("a1")!.board };
        });
        const tabs = ["1 · Main", "2 · States", "Other mockups · 1"];
        expect(opened).toEqual([
            { labels: tabs, board: "Main.dc.html" },
            { labels: tabs, board: "States.dc.html" },
            { labels: tabs, board: "X.dc.html" },
        ]);
        expect(shownTab()).toBe(OTHER_TAB);
    });

    it("stay as they were while the brainstorm moves on, and follow it on the next open", () => {
        attach(WITH_EXTRA);
        openCanvasWindow("a1", { board: "Main.dc.html" });
        const options = asked().question!.options;
        const answered = asked({
            question: null,
            history: [{ kind: "question", n: 1, q: "Which layout?", a: "Main", into: ["layout"], options, picked: 0 }],
        });
        updateBrainstorm("a1", (s) => ({ ...s, file: answered }));
        expect(labels()).toEqual(["1 · Main", "2 · States", "Other mockups · 1"]);
        closeCanvasWindow();
        openCanvasWindow("a1", { board: "Main.dc.html" });
        expect(labels()).toEqual(["1 · Main", "2 · States", "X"]);
        expect(canvasWindowScope()?.source).toEqual({ kind: "canvas" });
    });

    it("with no brainstorm on the canvas are every mockup, with no All and no Other mockups", () => {
        attach(WITH_EXTRA, null);
        openCanvasWindow("a1", { board: "States.dc.html" });
        expect(canvasWindowScope()?.source).toEqual({ kind: "canvas" });
        expect(labels()).toEqual(["Main", "States", "X"]);
        stepCanvasWindow("a1", 1);
        stepCanvasWindow("a1", 1);
        expect(getCanvas("a1")).toMatchObject({ all: false, board: "Main.dc.html" });
    });

    it("a mockup written while the window is open joins them", () => {
        attach(BOARDS, null);
        openCanvasWindow("a1");
        updateCanvas("a1", (s) => ({ ...s, boards: WITH_EXTRA }));
        expect(labels()).toEqual(["Main", "States", "X"]);
    });

    it("are gone once the window closes or its canvas detaches", () => {
        attach();
        openCanvasWindow("a1");
        closeCanvasWindow();
        expect(canvasWindowScope()).toBeNull();
        openCanvasWindow("a1");
        detachCanvas("a1");
        expect(canvasWindowScope()).toBeNull();
    });

    it("[ and ] step through them both ways, wrapping through Other mockups", () => {
        attach(WITH_EXTRA);
        openCanvasWindow("a1", { board: "States.dc.html" });
        stepCanvasWindow("a1", 1);
        expect(getCanvas("a1")).toMatchObject({ all: false, board: "X.dc.html" });
        stepCanvasWindow("a1", 1);
        expect(getCanvas("a1")).toMatchObject({ all: false, board: "Main.dc.html" });
        stepCanvasWindow("a1", -1);
        expect(getCanvas("a1")).toMatchObject({ all: false, board: "X.dc.html" });
    });

    it("stepping onto Other mockups shows the grid when there are several, and drops the mark", () => {
        attach(WITH_TWO);
        openCanvasWindow("a1", { board: "States.dc.html" });
        setMark("a1", MARK);
        stepCanvasWindow("a1", 1);
        expect(getCanvas("a1")).toMatchObject({ all: true, mark: null });
    });

    it("selecting a mockup from the grid shows it alone, the tab staying Other mockups", () => {
        attach(WITH_TWO);
        openCanvasWindow("a1");
        selectCanvasWindowTab("a1", OTHER_TAB);
        selectCanvasWindowTab("a1", "Y.dc.html");
        expect(getCanvas("a1")).toMatchObject({ all: false, board: "Y.dc.html" });
        expect(shownTab()).toBe(OTHER_TAB);
    });

    it("a digit shows that answer's tab, and does nothing past the answers", () => {
        attach();
        openCanvasWindow("a1", { board: "Main.dc.html" });
        selectCanvasWindowDigit("a1", 1);
        expect(getCanvas("a1")!.board).toBe("States.dc.html");
        selectCanvasWindowDigit("a1", 5);
        expect(getCanvas("a1")!.board).toBe("States.dc.html");
    });

    it("opening leaves the Terminal view's All for the shown mockup", () => {
        attach();
        updateCanvas("a1", (s) => ({ ...s, all: true }));
        openCanvasWindow("a1");
        expect(getCanvas("a1")!.all).toBe(false);
    });
});

describe("focused canvas", () => {
    const model = { focusIdAtom: atom("a1") } as any;

    it("reads the focused agent's canvas", () => {
        attachCanvas("a1", A, 100);
        attachCanvas("a2", A, 100);
        expect(focusedCanvas(model)).toBe(getCanvas("a1"));
    });

    it("is null with nothing focused", () => {
        attachCanvas("a1", A, 100);
        expect(focusedCanvas({ focusIdAtom: atom(undefined) } as any)).toBeNull();
    });
});
