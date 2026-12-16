// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it } from "vitest";
import { FINAL_FAILED_HOLD } from "./landhold";
import { actsForAttention, actsForEvent } from "./petacts";

function gate(): AttentionItem {
    return {
        kind: "gate",
        key: "gate:run1",
        channelid: "ch1",
        channelname: "wave",
        runid: "run1",
        phaseidx: 1,
        source: "refactor the parser",
        text: "Approve before Jarvis proceeds.",
        action: "Review",
        waitingsince: 1000,
    } as AttentionItem;
}

describe("actsForAttention", () => {
    it("escorts to the waiting thing", () => {
        expect(actsForAttention(gate()).map((a) => a.label)).toEqual(["Open"]);
        expect(actsForAttention(gate())[0]).toMatchObject({ verb: "open", target: { kind: "oref", ref: "run:run1" } });
    });

    // Slice 5c deleted the review gate; nothing but an unverified run is settled by a click, so every other
    // kind offers the escort alone.
    it("offers an escort and nothing else for a kind a click cannot settle", () => {
        for (const kind of ["gate", "escalation", "ask", "dag-blocked"]) {
            const it = { ...gate(), kind, key: `${kind}:m1` } as AttentionItem;
            expect(actsForAttention(it).map((a) => a.label)).toEqual(["Open"]);
        }
    });

    // the button used to be an Open relabelled "Acknowledge", so pressing it never cleared the row
    it("acknowledges an unverified run in place, and still escorts to it for reading first", () => {
        const unverified = { ...gate(), kind: "run-unverified", key: "run-unverified:run1" } as AttentionItem;
        expect(actsForAttention(unverified)).toEqual([
            { id: "run-unverified:run1:ack", verb: "ack", label: "Acknowledge", channelId: "ch1", runId: "run1" },
            {
                id: "run-unverified:run1:open",
                verb: "open",
                label: "Open",
                target: { kind: "oref", ref: "run:run1" },
            },
        ]);
    });

    it("retries a held land, hands it to an agent or dismisses it, and still escorts to its run", () => {
        const held = { ...gate(), kind: "run-land-held", key: "run-land-held:run1" } as AttentionItem;
        expect(actsForAttention(held)).toEqual([
            { id: "run-land-held:run1:land", verb: "land", label: "Retry land", channelId: "ch1", runId: "run1" },
            { id: "run-land-held:run1:fix", verb: "fix-land", label: "Fix with agent", runId: "run1" },
            { id: "run-land-held:run1:dismiss", verb: "ack", label: "Dismiss", land: true, channelId: "ch1", runId: "run1" }, // prettier-ignore
            { id: "run-land-held:run1:open", verb: "open", label: "Open", target: { kind: "oref", ref: "run:run1" } },
        ]);
        expect(actsForAttention({ ...held, channelid: "" } as AttentionItem).map((a) => a.verb)).toEqual(["open"]);
        // a retry never clears a failed final stage, so the agent leads
        const failed = { ...held, reason: FINAL_FAILED_HOLD } as AttentionItem;
        expect(actsForAttention(failed).map((a) => a.label)).toEqual(["Fix with agent", "Dismiss", "Open"]);
    });

    it("escorts an unverified run that names no channel, since the ack needs one", () => {
        const unverified = { ...gate(), kind: "run-unverified", channelid: "" } as AttentionItem;
        expect(actsForAttention(unverified).map((a) => a.verb)).toEqual(["open"]);
    });

    it("offers nothing at all for an item with no run to address", () => {
        const orphan = { ...gate(), runid: "" } as AttentionItem;
        expect(actsForAttention(orphan)).toEqual([]);
    });

    // a scan's run is its agent's, so Decide on it used to land on a run sheet instead of the scan's picks
    it("escorts a workflow scan to its oref, not its run", () => {
        const scan = { ...gate(), kind: "workflow-scan", key: "workflow-scan:run1", oref: "workflowscan:run1" } as AttentionItem; // prettier-ignore
        expect(actsForAttention(scan)).toEqual([
            { id: "workflow-scan:run1:open", verb: "open", label: "Open", target: { kind: "oref", ref: "workflowscan:run1" } }, // prettier-ignore
        ]);
    });

    // an orphaned worker has no run: what waits is its answer, on its own tab
    it("escorts an orphaned worker to its tab", () => {
        const orphan = { ...gate(), kind: "worker-orphan", key: "worker-orphan:t9", channelid: "", runid: "", oref: "tab:t9" } as AttentionItem; // prettier-ignore
        expect(actsForAttention(orphan)).toEqual([
            { id: "worker-orphan:t9:open", verb: "open", label: "Open", target: { kind: "oref", ref: "tab:t9" } },
        ]);
    });

    it.each<[string, Partial<AttentionItem>, string]>([
        ["an agent's prompt in a run, at the agent", { kind: "agent-permission", oref: "tab:t9" }, "tab:t9"],
        ["an agent's prompt outside any run", { kind: "agent-trust", runid: "", oref: "tab:t9" }, "tab:t9"],
        ["a blocked chunk, at its initiative", { kind: "chunk-blocked", runid: "", effortoid: "e1" }, "effort:e1"],
        ["a check-in, at its initiative", { kind: "initiative-checkin", runid: "", effortoid: "e1" }, "effort:e1"],
        ["a run of an initiative, at the run", { kind: "dag-blocked", effortoid: "e1" }, "run:run1"],
        ["a kickoff, at its form", { kind: "brainstorm", runid: "", oref: "brainstorm:lag" }, "brainstorm:lag"],
    ])("opens %s", (_, over, ref) => {
        expect(actsForAttention({ ...gate(), ...over } as AttentionItem)).toEqual([
            { id: "gate:run1:open", verb: "open", label: "Open", target: { kind: "oref", ref } },
        ]);
    });

    it("falls back to the run for a workflow scan with no usable oref", () => {
        const scan = { ...gate(), kind: "workflow-scan", key: "workflow-scan:run1" } as AttentionItem;
        expect(actsForAttention(scan)[0]).toMatchObject({ target: { ref: "run:run1" } });
        expect(actsForAttention({ ...scan, oref: "nonsense" } as AttentionItem)[0]).toMatchObject({
            target: { ref: "run:run1" },
        });
    });
});

describe("actsForEvent", () => {
    it("offers one Open per source and nothing else", () => {
        const acts = actsForEvent({
            id: "e1",
            sources: [
                { ref: "task:t1", title: "Spawn test", sourceType: "task" },
                { ref: "run:r1", title: "Run r1", sourceType: "run" },
            ],
        } as any);
        expect(acts).toEqual([
            {
                id: "e1:task:t1:open",
                verb: "open",
                label: "Open Spawn test",
                target: { kind: "oref", ref: "task:t1" },
            },
            {
                id: "e1:run:r1:open",
                verb: "open",
                label: "Open Run r1",
                target: { kind: "oref", ref: "run:r1" },
            },
        ]);
    });

    it("offers nothing for an event with no sources", () => {
        expect(actsForEvent({ id: "e2" })).toEqual([]);
    });
});
