// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it } from "vitest";
import { noticeHead } from "./noticehead";

describe("noticeHead", () => {
    it.each([
        [
            "a background command whose summary says how it ended",
            { source: "command", status: "failed", summary: 'Background command "go test" failed with exit code 2' },
            { label: "Background command", text: '"go test" failed with exit code 2', word: undefined },
        ],
        [
            "a subagent whose summary does not",
            { source: "subagent", status: "completed", summary: 'Agent "Explore" finished' },
            { label: "Subagent", text: '"Explore" finished', word: "completed" },
        ],
        [
            "a monitor event",
            { source: "monitor", notice: true, summary: 'Monitor event: "deploy log"' },
            { label: "Monitor", text: '"deploy log"', word: undefined },
        ],
        [
            "a task of no known source",
            { summary: "Task done" },
            { label: "Background task", text: "Task done", word: undefined },
        ],
        [
            "a free-text notice, by its first line",
            { notice: true, summary: "A hook was skipped\nits config is gone" },
            { label: "Notice", text: "A hook was skipped", word: undefined },
        ],
        [
            "a notice with a status",
            { notice: true, status: "killed", summary: "The shell ended" },
            { label: "Background task", text: "The shell ended", word: "killed" },
        ],
    ] as const)("heads %s", (_name, notice, want) => {
        expect(noticeHead(notice)).toEqual(want);
    });
});
