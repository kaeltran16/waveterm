import { describe, expect, it } from "vitest";
import {
    closeConductorCopy,
    closeSessionCopy,
    finishedWorkOf,
    KEPT_IN_HISTORY,
    withLiveJobs,
    type CloseSessionCopy,
    type CloseSessionInput,
    type ConductorClose,
} from "./closesession";
import type { Lineage } from "./runlineage";

const base = { isLead: false, runFinished: false, runTabCount: 0, runTitle: "Resource linking", name: "lead one" };

describe("closeSessionCopy", () => {
    const UNDONE = " This can't be undone.";
    const WHOLE_RUN = `"lead one" leads a run with 2 other open sessions. Close the whole run, or only the lead and leave its workers running?`;

    // finished work stays in Hub History, so its close is a plain confirm; a live run's is destructive
    it.each<[string, CloseSessionInput, CloseSessionCopy]>([
        [
            "a finished run's last open lead closes the run",
            { ...base, isLead: true, runFinished: true, runTabCount: 1 },
            {
                title: "Close run",
                message: `"Resource linking" has finished and its lead is its last open session. Close it? ${KEPT_IN_HISTORY}`,
                confirmLabel: "Close run",
                destructive: false,
            },
        ],
        [
            "a live run's lead with other tabs is offered the whole run",
            { ...base, isLead: true, runTabCount: 3 },
            { title: "Close lead", message: WHOLE_RUN + UNDONE, confirmLabel: "Close run", destructive: true },
        ],
        [
            "a finished run's lead with other tabs is offered the whole run",
            { ...base, isLead: true, runFinished: true, runTabCount: 3 },
            {
                title: "Close lead",
                message: `${WHOLE_RUN} ${KEPT_IN_HISTORY}`,
                confirmLabel: "Close run",
                destructive: false,
            },
        ],
    ])("%s", (_name, input, copy) => {
        expect(closeSessionCopy(input)).toEqual(copy);
    });

    it("counts one other open session in the singular", () => {
        expect(closeSessionCopy({ ...base, isLead: true, runTabCount: 2 }).message).toContain("1 other open session.");
    });

    it("keeps an agent's wording for a lead of a run still going, and for any other agent", () => {
        const agent = {
            title: "Close agent",
            message: `End the session for "lead one"? This stops the agent and can't be undone.`,
            confirmLabel: "Close agent",
            destructive: true,
        };
        expect(closeSessionCopy({ ...base, isLead: true, runTabCount: 1 })).toEqual(agent);
        expect(closeSessionCopy({ ...base, runFinished: true, runTabCount: 1 })).toEqual(agent);
    });

    it("keeps a terminal's wording", () => {
        expect(closeSessionCopy({ ...base, isTerminal: true })).toEqual({
            title: "Close terminal",
            message: `Close the terminal "lead one"? This ends its shell and can't be undone.`,
            confirmLabel: "Close terminal",
            destructive: true,
        });
    });
});

describe("withLiveJobs", () => {
    const copy: CloseSessionCopy = {
        title: "Close agent",
        message: "End it?",
        confirmLabel: "Close agent",
        destructive: true,
    };
    const job = (command: string, over: Partial<Job> = {}) => ({ command, tabid: "tab-1", ...over });
    const LONG = "npm run test -- --reporter verbose --run frontend/app/view/agents";

    it.each<[string, ReturnType<typeof job>[], string]>([
        ["no jobs", [], "End it?"],
        ["one live job", [job("npm test")], 'End it? Its job "npm test" keeps running.'],
        [
            "ended jobs are left out",
            [job("npm test", { end: "exit" }), job("go vet")],
            'End it? Its job "go vet" keeps running.',
        ],
        ["another tab's jobs are left out", [job("npm test", { tabid: "tab-2" })], "End it?"],
        // owned jobs stop with the tab
        [
            "a tab whose only live jobs are owned",
            [job("npm test", { owned: true }), job("go vet", { owned: true, attached: true })],
            "End it?",
        ],
        [
            "owned jobs are left out beside one that keeps running",
            [job("npm test", { owned: true }), job("go vet")],
            'End it? Its job "go vet" keeps running.',
        ],
        // the starter is the tab that ran wsh job start; its parent did not start it
        [
            "a job only parented by the tab is left out",
            [job("npm test", { tabid: "tab-2", parenttabid: "tab-1" })],
            "End it?",
        ],
        [
            "more than one names the first and counts the rest",
            [job("npm test"), job("go vet"), job("cargo test")],
            'End it? Its jobs "npm test" and 2 more keep running.',
        ],
        [
            "a long command is cut short",
            [job(LONG)],
            'End it? Its job "npm run test -- --reporter verbose --run…" keeps running.',
        ],
        [
            "a command's first line stands for it",
            [job("make build\nmake test")],
            'End it? Its job "make build" keeps running.',
        ],
    ])("%s", (_name, jobs, message) => {
        expect(withLiveJobs(copy, "tab-1", jobs as Job[])).toEqual({ ...copy, message });
    });
});

describe("closeConductorCopy", () => {
    const now = new Date(2026, 11, 16, 9, 0).getTime();
    const conductor = (check: ConductorClose["check"], over: Partial<ConductorClose> = {}): ConductorClose => ({
        check,
        finished: { runs: 0, runTabIds: [], workers: [] },
        waits: [],
        wake: null,
        gate: null,
        now,
        ...over,
    });
    const closing = (c: ConductorClose) => closeConductorCopy("Conductor: Tally", c);
    const waits: ConductorClose["waits"] = [
        { kind: "run", id: "r1", name: "Fix pager" },
        { kind: "worker", id: "w1", name: "Bench" },
    ];
    const wake = new Date(2026, 11, 16, 15, 30).getTime();
    const KEEP_GOING = " Runs and agents still working keep going.";

    it.each<[string, ConductorClose, string]>([
        [
            "runs-on with live work",
            conductor({ outcome: "runs-on", state: "auto" }, { waits: waits.slice(0, 1), wake }),
            "The initiative keeps running. Arc opens a conductor again for run “Fix pager”.",
        ],
        [
            "runs-on with a start waiting for room, before the live work",
            conductor({ outcome: "runs-on", state: "auto" }, { gate: "CPU", waits, wake }),
            "The initiative keeps running. Arc opens a conductor again once there is CPU for what it asked to start.",
        ],
        [
            "runs-on with a wake only",
            conductor({ outcome: "runs-on", state: "auto" }, { wake }),
            "The initiative keeps running. Arc opens a conductor again at its next wake, 15:30.",
        ],
        [
            "runs-on with nothing due",
            conductor({ outcome: "runs-on", state: "auto" }),
            "The initiative keeps running, with nothing due to bring a conductor back. Reopen it from the initiative.",
        ],
        [
            "runs-on at the usage limit",
            conductor({ outcome: "runs-on", state: "usage" }, { waits, wake }),
            "The initiative keeps running. Arc opens a conductor again when the usage limit resets.",
        ],
        [
            "runs-on after a stop, with live work",
            conductor({ outcome: "runs-on", state: "stopped" }, { waits, wake }),
            "The initiative stays stopped. Arc opens a conductor for its report after run “Fix pager” and 1 more.",
        ],
        [
            // a wake fires only in auto
            "runs-on after a stop, with a wake only",
            conductor({ outcome: "runs-on", state: "stopped" }, { wake }),
            "The initiative stays stopped. Nothing is due to open a conductor for its report. Reopen it from the initiative.",
        ],
        [
            "pauses",
            conductor({ outcome: "pauses", state: "auto" }),
            "It is at work, so closing it pauses the initiative. Resume continues it.",
        ],
        [
            "pauses, with live work",
            conductor({ outcome: "pauses", state: "auto" }, { waits }),
            "It is at work, so closing it pauses the initiative. Resume continues it." + KEEP_GOING,
        ],
        [
            "pauses in the kickoff",
            conductor({ outcome: "pauses", state: "kickoff" }),
            "Closing it pauses the kickoff. Resume brings this talk back.",
        ],
        ["stays paused", conductor({ outcome: "stays", state: "paused" }), "The initiative stays paused."],
        [
            "stays at a check-in",
            conductor({ outcome: "stays", state: "checkin" }),
            "Your answer to the check-in opens a conductor again.",
        ],
        [
            "stays in review",
            conductor({ outcome: "stays", state: "review" }),
            "The initiative is finished and keeps its report.",
        ],
        [
            "stays done",
            conductor({ outcome: "stays", state: "done" }),
            "The initiative is finished and keeps its report.",
        ],
        [
            "the check failed",
            conductor({ error: "timeout" }),
            "Arc could not tell what this does to the initiative: timeout.",
        ],
    ])("says what the close does to the initiative: %s", (_name, c, line) => {
        expect(closing(c)).toEqual({
            title: "Close conductor",
            message: `End the session for "Conductor: Tally"? ${line}`,
            confirmLabel: "Close conductor",
            destructive: true,
        });
    });

    it("names a conductor's finished work before the outcome", () => {
        const finished = { runs: 3, runTabIds: [], workers: [{ id: "w", parentBlockId: "b" }] };
        expect(closing(conductor({ outcome: "stays", state: "paused" }, { finished })).message).toBe(
            'End the session for "Conductor: Tally" and close its 3 finished runs and 1 finished agent? The initiative stays paused.'
        );
    });

    it("keeps an agent's wording for a conductor that is no initiative's", () => {
        expect(closing(conductor({ outcome: "none", state: "" }))).toEqual({
            title: "Close agent",
            message: `End the session for "Conductor: Tally"? This stops the agent and can't be undone.`,
            confirmLabel: "Close agent",
            destructive: true,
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
