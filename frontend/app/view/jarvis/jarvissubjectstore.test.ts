// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it, vi } from "vitest";

// the module reaches the backend for a record's detail and scope; stub the RPC layer so these tests exercise only
// the synchronous atoms
vi.mock("@/app/store/wshclientapi", () => ({
    RpcApi: { GetDossierCommand: vi.fn(async () => null), ResolveFocusScopeCommand: vi.fn(async () => null) },
}));
vi.mock("@/app/store/wshrpcutil", () => ({ TabRpcClient: {} }));

import { globalStore } from "@/app/store/jotaiStore";
import { activeRunIdAtom, setActiveRunId } from "./jarvissubjectstore";

describe("setActiveRunId", () => {
    it("keys the active run by channel, leaving other channels alone", () => {
        globalStore.set(activeRunIdAtom, {});
        setActiveRunId("chan-a", "run-1");
        setActiveRunId("chan-b", "run-2");
        expect(globalStore.get(activeRunIdAtom)).toEqual({ "chan-a": "run-1", "chan-b": "run-2" });
    });
});
