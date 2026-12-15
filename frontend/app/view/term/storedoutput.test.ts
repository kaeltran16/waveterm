// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it } from "vitest";
import { loadStoredOutput } from "./storedoutput";

// a term file the process appends to: during[i] lands after the i-th read took its snapshot, and its event is held
function fakeTerm(stored: string, during: string[]) {
    let file = stored;
    let held = false;
    let reads = 0;
    let shown = "";
    return {
        io: {
            read: async (offset: number) => {
                const data = file.slice(offset);
                const size = file.length;
                const next = during[reads++];
                if (next != null) {
                    file += next;
                    held = true;
                }
                return size === 0 ? null : { data: new TextEncoder().encode(data), end: size };
            },
            write: async (data: Uint8Array) => {
                shown += new TextDecoder().decode(data);
            },
            takeHeld: () => {
                const was = held;
                held = false;
                return was;
            },
        },
        shown: () => shown,
        reads: () => reads,
    };
}

describe("loadStoredOutput", () => {
    it.each([
        ["nothing arrives while it loads", "old ", [], "old ", 1],
        ["the first output of a new process arrives while it loads", "", ["hello"], "hello", 2],
        ["output arrives during two reads in a row", "old ", ["a", "b"], "old ab", 3],
    ])("shows every byte once when %s", async (_name, stored, during, want, reads) => {
        const t = fakeTerm(stored, during);
        await loadStoredOutput(t.io, 0);
        expect(t.shown()).toBe(want);
        expect(t.reads()).toBe(reads);
    });

    it("starts at the offset the cached screen covers", async () => {
        const t = fakeTerm("cached new", []);
        await loadStoredOutput(t.io, 7);
        expect(t.shown()).toBe("new");
    });

    it("gives up catching up with output that never pauses", async () => {
        const t = fakeTerm("", Array(1000).fill("x"));
        await loadStoredOutput(t.io, 0);
        expect(t.reads()).toBeLessThan(100);
    });
});
