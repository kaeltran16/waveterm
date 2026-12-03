import { describe, expect, it } from "vitest";
import { closeSessionCopy, finishedWorkOf } from "./closesession";
import type { Lineage } from "./runlineage";

const base = { isLead: false, runFinished: false, runTabCount: 0, runTitle: "Resource linking", name: "lead one" };

describe("closeSessionCopy", () => {
    it("says a finished run's last open lead closes the run", () => {
        expect(closeSessionCopy({ ...base, isLead: true, runFinished: true, runTabCount: 1 })).toEqual({
            title: "Close run",
            message: `"Resource linking" has finished and its lead is its last open session. Close it? This can't be undone.`,
            confirmLabel: "Close run",
        });
    });

    it("offers the whole run for a lead whose run holds other tabs, finished or not", () => {
        for (const runFinished of [false, true]) {
            expect(closeSessionCopy({ ...base, isLead: true, runFinished, runTabCount: 3 })).toEqual({
                title: "Close lead",
                message: `"lead one" leads a run with 2 other open sessions. Close the whole run, or only the lead and leave its workers running? This can't be undone.`,
                confirmLabel: "Close run",
            });
        }
        expect(closeSessionCopy({ ...base, isLead: true, runTabCount: 2 }).message).toContain("1 other open session.");
    });

    it("keeps an agent's wording for a lead of a run still going, and for any other agent", () => {
        const agent = {
            title: "Close agent",
            message: `End the session for "lead one"? This stops the agent and can't be undone.`,
            confirmLabel: "Close agent",
        };
        expect(closeSessionCopy({ ...base, isLead: true, runTabCount: 1 })).toEqual(agent);
        expect(closeSessionCopy({ ...base, runFinished: true, runTabCount: 1 })).toEqual(agent);
    });

    it("keeps a terminal's wording", () => {
        expect(closeSessionCopy({ ...base, isTerminal: true })).toEqual({
            title: "Close terminal",
            message: `Close the terminal "lead one"? This ends its shell and can't be undone.`,
            confirmLabel: "Close terminal",
        });
    });
});

describe("finishedWorkOf", () => {
    it("takes a conductor's finished runs and stopped workers, and leaves the rest", () => {
        const run = (runId: string, status: string, over = {}) => ({
            runId,
            channelId: "",
            title: runId,
            project: "",
            status,
            conductorEffort: "e1",
            ...over,
        });
        const lineage: Lineage = {
            roles: {
                landedLead: { kind: "lead", runId: "landed" },
                landedTask: { kind: "worker", leadRunId: "landed", taskId: "t-1" },
                cancelledLead: { kind: "lead", runId: "cancelled" },
                liveLead: { kind: "lead", runId: "live" },
                heldLead: { kind: "lead", runId: "held" },
                otherLead: { kind: "lead", runId: "other" },
            },
            runs: {
                landed: run("landed", "done", { land: { state: "landed" } }),
                cancelled: run("cancelled", "cancelled"),
                live: run("live", "executing"),
                held: run("held", "done", { land: { state: "held" } }),
                other: run("other", "done", { conductorEffort: "e2" }),
            },
        };
        const worker = (id: string, parentTabId: string, stopped: boolean) => ({
            id,
            parentTabId,
            stopped,
            blockId: `${id}-b`,
        });
        const agents = [
            { id: "cond", blockId: "cond-b" },
            ...Object.keys(lineage.roles).map((id) => ({ id })),
            worker("stopped", "cond", true),
            worker("nested", "stopped", true),
            worker("running", "cond", false),
            worker("elsewhere", "user", true),
        ];
        expect(finishedWorkOf(lineage, agents, "cond", "e1")).toEqual({
            runs: 2,
            runTabIds: ["landedLead", "landedTask", "cancelledLead"],
            workers: [
                { id: "nested", parentBlockId: "stopped-b" },
                { id: "stopped", parentBlockId: "cond-b" },
            ],
        });
    });
});
