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
});
