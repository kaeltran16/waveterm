// frontend/app/view/code/codesearchstore.test.ts
// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

import { globalStore } from "@/app/store/jotaiStore";
import { describe, expect, it, vi } from "vitest";

const gitGrep = vi.fn();
vi.mock("@/app/store/wshclientapi", () => ({ RpcApi: { GitGrepCommand: (...a: any[]) => gitGrep(...a) } }));
vi.mock("@/app/store/wshrpcutil", () => ({ TabRpcClient: {} }));

import { DEFAULT_SEARCH_OPTS } from "./codesearchopts";
import { codeSearchAtom, runSearch } from "./codesearchstore";

describe("runSearch", () => {
    it("drops a grep still in flight when the query is cleared", async () => {
        const project = { path: "C:\\repo" };
        let resolve: (v: unknown) => void;
        gitGrep.mockReturnValueOnce(new Promise((r) => (resolve = r)));
        const inflight = runSearch(project, "foo", DEFAULT_SEARCH_OPTS);

        await runSearch(project, "  ", DEFAULT_SEARCH_OPTS);
        resolve({ matches: [{ path: "a.ts", line: 1, text: "foo" }] });
        await inflight;

        expect(globalStore.get(codeSearchAtom)).toEqual({ kind: "idle" });
    });
});
