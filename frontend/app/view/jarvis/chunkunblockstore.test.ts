// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/app/store/wshclientapi", () => ({ RpcApi: { EffortMutateCommand: vi.fn() } }));
vi.mock("@/app/store/wshrpcutil", () => ({ TabRpcClient: {} }));

import { globalStore } from "@/app/store/jotaiStore";
import { RpcApi } from "@/app/store/wshclientapi";
import { closeUnblock, openUnblock, sendUnblock, typeUnblock, unblockFieldsAtom } from "./chunkunblockstore";

const OREF = "effort:e1";
const LABEL = "S6 soak";
const KEY = "chunk:effort:e1:S6 soak";
const ANSWER = "Amend the line; keep the chunk.";

const mutate = vi.mocked(RpcApi.EffortMutateCommand);
const writes = () => mutate.mock.calls.map(([, data]) => data.ops);
const field = () => globalStore.get(unblockFieldsAtom).get(KEY);

// parked twice, with a note after: the reason is the newest mark's, not the newest note's
const effort = (
    notes = [
        { ts: 1, text: "marked blocked · the first time" },
        { ts: 2, text: "marked blocked · needs your call on the line" },
        { ts: 3, text: "The build is green meanwhile." },
    ]
) => ({ oid: "e1", chunks: [{ label: LABEL, status: "blocked", notes }] }) as unknown as Effort;

const toasts = () => ({ notify: vi.fn<(text: string, undo?: () => void) => void>(), error: vi.fn() });

beforeEach(() => {
    mutate.mockReset();
    mutate.mockResolvedValue({ effort: effort() } as CommandEffortMutateRtnData);
    globalStore.set(unblockFieldsAtom, new Map());
});

describe("unblocking a parked chunk", () => {
    it.each([
        ["an answer", ANSWER, ANSWER],
        ["an answer with room around it", `  ${ANSWER}\n`, ANSWER],
        ["nothing", "", undefined],
        ["only room", " \n ", undefined],
    ])("sends %s as the note of the change to pending", async (_, text, note) => {
        const undo = toasts();
        openUnblock(OREF, LABEL);
        await sendUnblock(effort(), LABEL, text, undo);
        expect(writes()).toEqual([[{ op: "setChunkStatus", chunk: LABEL, status: "pending", note }]]);
        expect(field()).toBeUndefined();
        expect(undo.notify).toHaveBeenCalledTimes(1);
    });

    it.each([
        ["the reason it was parked for", undefined, "needs your call on the line"],
        ["no reason when it was parked with none", [{ ts: 1, text: "marked blocked" }], undefined],
    ])("undo blocks it again with %s", async (_, notes, note) => {
        const undo = toasts();
        openUnblock(OREF, LABEL);
        await sendUnblock(effort(notes), LABEL, ANSWER, undo);
        undo.notify.mock.calls[0][1]!();
        await vi.waitFor(() => expect(mutate).toHaveBeenCalledTimes(2));
        expect(writes()[1]).toEqual([{ op: "setChunkStatus", chunk: LABEL, status: "blocked", note }]);
    });

    it("a refused write says why and keeps the field and its text", async () => {
        mutate.mockRejectedValueOnce(new Error("the store is busy"));
        const undo = toasts();
        openUnblock(OREF, LABEL);
        typeUnblock(OREF, LABEL, ANSWER);
        await sendUnblock(effort(), LABEL, ANSWER, undo);
        expect(field()).toEqual({ text: ANSWER, busy: false, error: "the store is busy" });
        expect(undo.notify).not.toHaveBeenCalled();
    });

    it("a second send while one is out writes nothing more", async () => {
        openUnblock(OREF, LABEL);
        await Promise.all([1, 2].map(() => sendUnblock(effort(), LABEL, ANSWER, toasts())));
        expect(mutate).toHaveBeenCalledTimes(1);
    });

    it("cancelling drops the field and writes nothing", () => {
        openUnblock(OREF, LABEL);
        typeUnblock(OREF, LABEL, ANSWER);
        closeUnblock(OREF, LABEL);
        expect(field()).toBeUndefined();
        expect(mutate).not.toHaveBeenCalled();
    });
});
