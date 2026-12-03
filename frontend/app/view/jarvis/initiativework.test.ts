import type { AgentVM } from "@/app/view/agents/agentsviewmodel";
import { describe, expect, it } from "vitest";
import {
    initiativeLinkText,
    initiativeResume,
    noteStamp,
    openAgentFor,
    projectPathFor,
    workOnPrompt,
} from "./initiativework";

const agent = (over: Partial<AgentVM>): AgentVM => ({ id: "t", name: "a", task: "", state: "idle", ...over });

describe("workOnPrompt", () => {
    it("asks where we are, naming the initiative by title and id", () => {
        expect(workOnPrompt("Anomaly-driven hypothesis system", "c4157d0e")).toBe(
            "check the initiative Anomaly-driven hypothesis system (effort:c4157d0e), where are we"
        );
    });

    it("points at the newest note when there is one", () => {
        const ts = new Date(2026, 8, 29, 16, 17).getTime();
        expect(workOnPrompt("X", "e1", { ts })).toBe(
            "check the initiative X (effort:e1), where are we. Pick up from the newest note (09-29 16:17)."
        );
    });
});

describe("noteStamp", () => {
    it("reads as month-day hour:minute, the way wsh effort show prints notes", () => {
        expect(noteStamp(new Date(2026, 0, 5, 9, 3).getTime())).toBe("01-05 09:03");
    });
});

describe("openAgentFor", () => {
    it("finds the open agent linked to the initiative", () => {
        const agents = [agent({ id: "a" }), agent({ id: "b", effortId: "e1" })];
        expect(openAgentFor("e1", agents)?.id).toBe("b");
    });

    it("ignores run agents and terminals: their run or shell owns them", () => {
        const agents = [
            agent({ id: "w", effortId: "e1", runId: "r1" }),
            agent({ id: "t", effortId: "e1", kind: "terminal" }),
        ];
        expect(openAgentFor("e1", agents)).toBeUndefined();
    });

    it("prefers the agent that needs you, then the busy one, then the most recently idle", () => {
        const idleOld = agent({ id: "old", effortId: "e1", idleSince: 100 });
        const idleNew = agent({ id: "new", effortId: "e1", idleSince: 200 });
        const working = agent({ id: "work", effortId: "e1", state: "working" });
        const asking = agent({ id: "ask", effortId: "e1", state: "asking" });
        expect(openAgentFor("e1", [idleOld, idleNew])?.id).toBe("new");
        expect(openAgentFor("e1", [idleNew, working])?.id).toBe("work");
        expect(openAgentFor("e1", [working, asking])?.id).toBe("ask");
    });
});

describe("initiativeResume", () => {
    it.each([
        [
            "Go to it, naming the open agent's harness",
            [agent({ effortId: "e1", agent: "claude" })],
            "go",
            "open · claude",
        ],
        ["Go to it for an agent whose harness is unknown", [agent({ effortId: "e1" })], "go", "open"],
        ["Work on with no agent open on it", [agent({ effortId: "e2", agent: "claude" })], "work", ""],
    ])("offers %s", (_name, agents, kind, open) => {
        expect(initiativeResume("e1", agents)).toEqual({ kind, open });
    });
});

describe("initiativeLinkText", () => {
    const effort = { title: "Anomaly-driven hypothesis system" };

    it("names the initiative", () => {
        expect(initiativeLinkText("some ai title", effort)).toBe("◇ Anomaly-driven hypothesis system");
    });

    it("does not repeat a title the session is already named after", () => {
        expect(initiativeLinkText("Anomaly-driven hypothesis system", effort)).toBe("◇ initiative");
    });

    it("reads as a plain link until the initiative has loaded", () => {
        expect(initiativeLinkText("x", undefined)).toBe("◇ initiative");
    });
});

describe("projectPathFor", () => {
    const registry = { waveterm: { path: "C:/src/waveterm" }, bare: {} };

    it("resolves a registered project's folder", () => {
        expect(projectPathFor("waveterm", registry)).toBe("C:/src/waveterm");
    });

    it("has no folder for an unset, unknown or pathless project", () => {
        expect(projectPathFor(undefined, registry)).toBe("");
        expect(projectPathFor("nope", registry)).toBe("");
        expect(projectPathFor("bare", registry)).toBe("");
    });
});
