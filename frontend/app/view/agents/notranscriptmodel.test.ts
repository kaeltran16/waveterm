// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it } from "vitest";
import { noTranscriptView, type NoTranscriptInput } from "./notranscriptmodel";

const NOW = 1_000_000;
const base: NoTranscriptInput = { now: NOW, screen: null };
const done = (code: number, startts?: number, exitts?: number) => ({
    shellprocstatus: "done",
    shellprocexitcode: code,
    shellprocstartts: startts,
    shellprocexitts: exitts,
});

describe("noTranscriptView phase and labels", () => {
    it.each([
        ["no status yet", {}, { phase: "starting", title: "Starting Claude", elapsed: null }],
        [
            "running with a start stamp",
            { status: { shellprocstatus: "running", shellprocstartts: NOW - 3000 } },
            { phase: "starting", elapsed: "3s", exit: null, after: null },
        ],
        [
            "pi starting",
            { runtime: "pi", status: { shellprocstatus: "init" } },
            { phase: "starting", runtime: "pi", title: "Starting Pi", restartLabel: "Restart Pi" },
        ],
        [
            "unknown runtime reads as Claude",
            { runtime: "codex" },
            { runtime: "claude", title: "Starting Claude", restartLabel: "Restart Claude" },
        ],
        [
            "exited with a code and both stamps",
            { status: done(1, NOW - 5000, NOW - 3000) },
            {
                phase: "exited",
                runtime: "claude",
                title: "Claude exited before it started a session",
                elapsed: null,
                exit: "exit 1",
                after: "after 2s",
            },
        ],
        [
            "exited without an exit stamp",
            { runtime: "pi", status: done(2, NOW - 5000) },
            { phase: "exited", title: "Pi exited before it started a session", exit: "exit 2", after: null },
        ],
        [
            "failed start by exit code -1",
            { status: done(-1, NOW - 5000, NOW - 5000) },
            { phase: "exited", exit: "failed to start", after: null },
        ],
        [
            "a start error is exited and failed with no status",
            { startError: "refused" },
            { phase: "exited", exit: "failed to start", after: null, elapsed: null },
        ],
        [
            "a task's worker that exited says only that, and offers no restart",
            { taskWorker: true, status: done(1, NOW - 25_000, NOW) },
            {
                phase: "exited",
                title: "Its process exited",
                exit: "exit 1",
                after: "after 25s",
                restartLabel: null,
            },
        ],
        [
            "a task's worker still starting reads as any agent does",
            { taskWorker: true, status: { shellprocstatus: "running", shellprocstartts: NOW - 3000 } },
            { phase: "starting", title: "Starting Claude", elapsed: "3s" },
        ],
        [
            "an agent outside a run keeps its restart",
            { runtime: "pi", status: done(1) },
            { phase: "exited", title: "Pi exited before it started a session", restartLabel: "Restart Pi" },
        ],
    ] as const)("%s", (_name, input, want) => {
        expect(noTranscriptView({ ...base, ...input })).toMatchObject(want);
    });
});

describe("noTranscriptView peek", () => {
    const peek = (screen: string[] | null) => {
        const v = noTranscriptView({ ...base, screen });
        return { peek: v.peek, peekLabel: v.peekLabel };
    };

    it.each([
        ["null screen", null, []],
        ["all-blank screen", ["", "   ", ""], []],
        ["trailing blank rows dropped, interior kept", ["a", "", "b", "", ""], ["a", "", "b"]],
        ["at most the last rows", ["1", "2", "3", "4", "5", "6", "7", "8"], ["3", "4", "5", "6", "7", "8"]],
        [
            "cmd controller exit banners dropped",
            ["out 1", "out 2", "", "process finished with exit code = 1", "", "[command exited (exit code 1)]", "", ""],
            ["out 1", "out 2"],
        ],
        ["shell and clean-exit banners dropped", ["out", "[shell terminated]", ""], ["out"]],
        ["a banner alone leaves nothing", ["[command exited]"], []],
        [
            "failed start line kept",
            ["[failed to start: exec: not found]", "", ""],
            ["[failed to start: exec: not found]"],
        ],
    ])("%s", (_name, screen, want) => {
        expect(peek(screen).peek).toEqual(want);
    });

    it.each([
        [["a", "b", "c", "d", "e", "f", "g"], "last 6 lines"],
        [["a", "b"], "last 2 lines"],
        [["a"], "last line"],
    ])("labels %j as %s", (screen, label) => {
        expect(peek(screen).peekLabel).toBe(label);
    });
});
