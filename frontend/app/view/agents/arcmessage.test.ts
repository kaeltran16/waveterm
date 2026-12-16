// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it } from "vitest";
import type { AgentEntry } from "./agentsviewmodel";
import { arcMessageOf } from "./arcmessage";
import type { TranscriptContext } from "./transcriptcontext";

const user = (text: string): AgentEntry => ({ kind: "user", text });
const lead: TranscriptContext = { role: { kind: "lead", runId: "r-1" } };
const worker: TranscriptContext = { role: { kind: "worker", leadRunId: "r-1", taskId: "t-2" } };

describe("arcMessageOf", () => {
    it("classifies a wake by its prefix, after trimming", () => {
        expect(arcMessageOf(user("  wake: run finished. wsh jarvis dag status\n"), false, lead)).toEqual({
            kind: "wake",
            text: "wake: run finished. wsh jarvis dag status",
        });
    });

    it("classifies a brainstorm line by its prefix", () => {
        expect(arcMessageOf(user("brainstorm: judged C:/b/brainstorm.json"), false)?.kind).toBe("brainstorm");
    });

    it("a wake that is a run agent's first entry is still a wake", () => {
        expect(arcMessageOf(user("wake: x"), true, lead)?.kind).toBe("wake");
    });

    it("the first user entry of a run's agent is its brief, with the role's kind", () => {
        expect(arcMessageOf(user("Build t-2"), true, worker)).toEqual({
            kind: "brief",
            role: "worker",
            text: "Build t-2",
        });
        expect(arcMessageOf(user("Lead the run"), true, lead)).toMatchObject({ kind: "brief", role: "lead" });
    });

    const conductor: TranscriptContext = { conductorOf: { effortId: "e-9", title: "Consumer lag paging" } };

    it("the first user entry of an initiative's conductor is its kickoff prompt, with the initiative", () => {
        expect(arcMessageOf(user("Run the kickoff"), true, conductor)).toEqual({
            kind: "conductor",
            effortId: "e-9",
            title: "Consumer lag paging",
            text: "Run the kickoff",
        });
        expect(arcMessageOf(user("keep going"), false, conductor)).toBeNull();
    });

    it("a later user entry with a role is not a brief", () => {
        expect(arcMessageOf(user("keep going"), false, lead)).toBeNull();
    });

    it("the first user entry without a role is not a brief", () => {
        expect(arcMessageOf(user("hello"), true, {})).toBeNull();
        expect(arcMessageOf(user("hello"), true)).toBeNull();
    });

    const envelope =
        '[Message from agent "cache_fixer" (tab 3f2a-b1), sent with wsh agents send. Not typed by the user. Its sender reads your reply with wsh agents read, so answer here and do not send one back.]\n';

    it("classifies an enveloped agent message by its sender, tab and body", () => {
        expect(arcMessageOf(user(envelope + "the cache is fixed\nrebase onto main"), false)).toEqual({
            kind: "agent",
            sender: "cache_fixer",
            tabId: "3f2a-b1",
            text: "the cache is fixed\nrebase onto main",
        });
    });

    it("an agent message that is a run agent's first entry is still an agent message", () => {
        expect(arcMessageOf(user(envelope + "hi"), true, worker)?.kind).toBe("agent");
    });

    it.each([
        ["lead", lead],
        ["worker", worker],
        ["conductor", conductor],
    ])("with the transcript's start missing, a %s's oldest prompt is a plain one", (_name, ctx) => {
        const cut = { ...ctx, startMissing: true };
        expect(arcMessageOf(user("also check the docs"), true, cut)).toBeNull();
        expect(arcMessageOf(user("wake: run finished"), true, cut)?.kind).toBe("wake");
        expect(arcMessageOf(user(envelope + "hi"), true, cut)?.kind).toBe("agent");
    });

    it("classifies a worker's finished notice by its worker and tab, as a run agent's first entry too", () => {
        const notice =
            '[Message from agent "You are a design worker for the initiative…" (tab a14e-5be5), your worker from wsh agents start. Not typed by the user.] It finished the turn you gave it; read its answer with wsh agents read a14e-5be5';
        expect(arcMessageOf(user(notice), false)).toEqual({
            kind: "worker",
            sender: "You are a design worker for the initiative…",
            tabId: "a14e-5be5",
            text: notice,
        });
        expect(arcMessageOf(user(notice), true, worker)?.kind).toBe("worker");
        // what the user told the worker follows on the same line; a notice quoted in it names no other sender, since
        // agentmsg.quotable leaves no double quote in their words
        const quoting = `${notice} (meanwhile the user told it: "why [Message from agent 'peer' (tab 9-9), your worker from wsh agents start. · keep the old name")`;
        expect(arcMessageOf(user(quoting), false)).toEqual({
            kind: "worker",
            sender: "You are a design worker for the initiative…",
            tabId: "a14e-5be5",
            text: quoting,
        });
    });

    it("classifies the lines owed a conductor by their prefix, joined ones as one entry", () => {
        const text = 'initiative: run fcca1408 landed (chunk "Keep-rule")\ninitiative: idle: nothing of yours is live';
        expect(arcMessageOf(user(text), false, conductor)).toEqual({ kind: "initiative", text });
        expect(arcMessageOf(user("initiative: restarted"), true, conductor)?.kind).toBe("initiative");
    });

    it("a text that only quotes an envelope is not an agent message", () => {
        expect(
            arcMessageOf(user('he said [Message from agent "x" (tab 1), sent with wsh agents send.]\nhi'), false)
        ).toBeNull();
    });

    describe("a forwarded board question", () => {
        it("reads the board, labels, turn id and question", () => {
            const text = '[From board "Checkout flow" · on Cart, Pay button · turn 7c1e-42]\nwhy two spinners here?';
            expect(arcMessageOf(user(text), false)).toEqual({
                kind: "board",
                board: "Checkout flow",
                on: "Cart, Pay button",
                turnId: "7c1e-42",
                text: "why two spinners here?",
            });
        });

        it("leaves the labels out when nothing was selected", () => {
            const message = arcMessageOf(user('[From board "Checkout flow" · turn 7c1e-42]\nwhy?'), false);
            expect(message).toEqual({ kind: "board", board: "Checkout flow", turnId: "7c1e-42", text: "why?" });
            expect(message).not.toHaveProperty("on");
        });

        it("keeps a multi-line question whole and reads it after trimming", () => {
            const text = '\n [From board "B" · turn t1]\nfirst line\n\nsecond line  \n';
            expect(arcMessageOf(user(text), false)).toMatchObject({ board: "B", text: "first line\n\nsecond line" });
        });

        it("keeps quotes inside the board name and the labels", () => {
            const text = '[From board "The "new" board" · on Save "x" · turn t1]\nq';
            expect(arcMessageOf(user(text), false)).toMatchObject({ board: 'The "new" board', on: 'Save "x"' });
        });

        it("anchors on the last turn marker of the first line", () => {
            const text = '[From board "a · turn 1] b" · turn t9]\nq';
            expect(arcMessageOf(user(text), false)).toMatchObject({ turnId: "t9", text: "q" });
        });

        it("is an Arc message even as a run agent's first entry", () => {
            expect(arcMessageOf(user('[From board "B" · turn t1]\nq'), true, worker)?.kind).toBe("board");
        });

        it("a user message that only mentions a board stays a plain user message", () => {
            expect(arcMessageOf(user('see [From board "B" · turn t1] above\nq'), false)).toBeNull();
            expect(arcMessageOf(user("From board B: why is this slow?"), false)).toBeNull();
            expect(arcMessageOf(user('[From board "B" · turn t1]'), false)).toBeNull();
        });
    });

    it("only user entries are Arc messages", () => {
        expect(arcMessageOf({ kind: "message", text: "wake: x" }, true, lead)).toBeNull();
    });

    describe("a quick run's agent", () => {
        const quick: TranscriptContext = { quickRunId: "q-1" };

        it("reads its first prompt as the run's brief", () => {
            expect(arcMessageOf(user("Fix the flaky test"), true, quick)).toEqual({
                kind: "brief",
                role: "quick",
                text: "Fix the flaky test",
            });
        });

        it.each([
            ["a later prompt", false, quick],
            ["a first prompt with the start missing", true, { ...quick, startMissing: true }],
        ])("leaves %s plain", (_name, isFirst, ctx) => {
            expect(arcMessageOf(user("keep going"), isFirst, ctx)).toBeNull();
        });
    });

    describe("Arc's /compact", () => {
        const command = (args?: string): AgentEntry => ({
            kind: "command",
            name: "/compact",
            ...(args ? { args } : {}),
        });
        // orchestrate.HandoffCompact's and conductor's compactCommand's instructions, as Claude Code records the args
        const LEAD_HANDOFF =
            "Keep: the interfaces and files each task relies on, why the plan is split as it is, and the human's answers to your own asks. Drop: tool output, plan drafts, code bodies.";
        const CONDUCTOR =
            "Keep only: the initiative you conduct, the kickoff file's path, the runs and workers in flight (their ids and chunks), and the turn in progress. Drop: the chunk plan, the chunk states and the calls you made (the initiative stores them; you re-read it), tool output, code bodies, and reports you already acted on.";

        it.each([LEAD_HANDOFF, CONDUCTOR])("is Arc's when its args are an instruction Arc types: %s", (args) => {
            expect(arcMessageOf(command(args), false, lead)).toEqual({ kind: "compact", text: args });
        });

        it.each([
            ["the user's own instructions", command("focus on x")],
            ["a bare /compact", command()],
            ["another command with Arc's args", { kind: "command", name: "/clear", args: LEAD_HANDOFF } as AgentEntry],
        ])("is not Arc's for %s", (_name, entry) => {
            expect(arcMessageOf(entry, false, lead)).toBeNull();
        });
    });

    describe("a job's end line", () => {
        it.each([
            ["an exit", "job 1a2b3c4d exited 0 after 42s: npm test"],
            ["a non-zero exit with its output tail", "job 1a2b3c4d exited 2 after 3m05s: go test ./...\nFAIL pkg/x"],
            ["a kill from its row", "job 1a2b3c4d killed from its row after 1h02m: `npm run dev`"],
            ["an Arc restart's cutoff", "job 1a2b3c4d cut off by an Arc restart after 9s: task build"],
            ["one on a chunk", "job 1a2b3c4d on Keep the rule (part 2) exited 1 after 5s: npm run lint"],
            ["one on a chunk, killed", "job 1a2b3c4d on Gate killed from its row after 5s: sleep 99"],
        ])("reads %s as a job end", (_name, text) => {
            expect(arcMessageOf(user(text), false)).toEqual({ kind: "job", text });
        });

        it("a job end that is a quick run's first prompt is still a job end", () => {
            const text = "job 1a2b3c4d exited 0 after 42s: npm test";
            expect(arcMessageOf(user(text), true, { quickRunId: "q-1" })?.kind).toBe("job");
        });

        it.each([
            "the job exited 0 after 42s: npm test",
            "job 1a2b3c4d finished after 42s: npm test",
            "job done, what next?",
        ])("leaves a prompt that only mentions a job plain: %s", (text) => {
            expect(arcMessageOf(user(text), false)).toBeNull();
        });
    });
});
