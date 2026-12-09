// the pi side of @@ tags: what pi's editor and input hooks add around the shared mention core, which
// claude/arc-mod/hooks/mention-core.test.ts covers
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { isTaggableInput, registerMentions, tagAtCursor } from "./waveterm-mention";

const ROSTER = JSON.stringify([
    { tabid: "a1b2c3d4-0000", name: "reviewer", harness: "claude", state: "idle", title: "review the diff" },
]);

function fakePi(stdout = ROSTER) {
    const handlers = new Map<string, (event: any, ctx?: any) => any>();
    const pi = {
        on: (name: string, fn: (event: any, ctx?: any) => any) => handlers.set(name, fn),
        exec: vi.fn(async () => ({ stdout, stderr: "", code: 0, killed: false })),
        sendMessage: vi.fn(),
    };
    return { pi, handlers };
}

beforeEach(() => {
    process.env.WAVETERM_BLOCKID = "block";
    process.env.WAVETERM_JWT = "jwt";
});
afterEach(() => {
    delete process.env.WAVETERM_BLOCKID;
    delete process.env.WAVETERM_JWT;
});

describe("tagAtCursor", () => {
    it.each([
        { name: "a bare trigger", lines: ["hi @@"], line: 0, col: 5, want: { token: "@@", start: 3 } },
        { name: "a partial name", lines: ["ask @@rev now"], line: 0, col: 9, want: { token: "@@rev", start: 4 } },
        {
            name: "a later line counts the earlier ones",
            lines: ["ab", "@@x"],
            line: 1,
            col: 3,
            want: { token: "@@x", start: 3 },
        },
        { name: "a file mention", lines: ["@src"], line: 0, col: 4, want: null },
        { name: "a word before the trigger", lines: ["a@@b"], line: 0, col: 4, want: null },
        { name: "a diff hunk's @@@", lines: ["@@@"], line: 0, col: 3, want: null },
    ])("$name", ({ lines, line, col, want }) => {
        expect(tagAtCursor(lines, line, col)).toEqual(want);
    });
});

describe("isTaggableInput", () => {
    it.each([
        { name: "typed prose", source: "interactive", text: "ask @@reviewer", want: true },
        { name: "rpc input", source: "rpc", text: "ask @@reviewer", want: false },
        { name: "an extension's message", source: "extension", text: "ask @@reviewer", want: false },
        { name: "a slash command", source: "interactive", text: "/skill:x @@reviewer", want: false },
        {
            name: "another agent's message",
            source: "interactive",
            text: '[Message from agent "a" (tab t), sent with wsh agents send.]\n@@reviewer',
            want: false,
        },
    ])("$name", ({ source, text, want }) => {
        expect(isTaggableInput(source, text)).toBe(want);
    });
});

describe("registerMentions", () => {
    it("registers nothing outside an Arc block", () => {
        delete process.env.WAVETERM_JWT;
        const { pi, handlers } = fakePi();
        registerMentions(pi, "wsh");
        expect(handlers.size).toBe(0);
    });

    it("attaches the context to the run an idle tagged prompt starts, leaving the prompt as typed", async () => {
        const { pi, handlers } = fakePi();
        registerMentions(pi, "wsh");
        expect(await handlers.get("input")!({ source: "interactive", text: "ask @@reviewer for a review" })).toEqual({
            action: "continue",
        });
        const started = handlers.get("before_agent_start")!({
            messageType: "user",
            prompt: "ask @@reviewer for a review",
        });
        expect(started.message).toMatchObject({ customType: "arc-mention", display: false });
        expect(started.message.content).toContain("wsh agents send a1b2c3d4-0000");
        expect(handlers.get("before_agent_start")!({ messageType: "user", prompt: "next" })).toBeUndefined();
        expect(pi.sendMessage).not.toHaveBeenCalled();
    });

    it("queues the context ahead of a prompt typed while a turn runs", async () => {
        const { pi, handlers } = fakePi();
        registerMentions(pi, "wsh");
        await handlers.get("input")!({ source: "interactive", text: "tell @@reviewer", streamingBehavior: "followUp" });
        expect(pi.sendMessage).toHaveBeenCalledWith(expect.objectContaining({ customType: "arc-mention" }), {
            deliverAs: "followUp",
        });
        expect(handlers.get("before_agent_start")!({ messageType: "user", prompt: "x" })).toBeUndefined();
    });

    it("lends no context from a prompt that started no run to the next one", async () => {
        const { pi, handlers } = fakePi();
        registerMentions(pi, "wsh");
        await handlers.get("input")!({ source: "interactive", text: "ask @@reviewer" });
        await handlers.get("input")!({ source: "interactive", text: "plain prompt" });
        expect(handlers.get("before_agent_start")!({ messageType: "user", prompt: "plain prompt" })).toBeUndefined();
        expect(pi.exec).toHaveBeenCalledTimes(1);
    });

    it("says in the context when the roster cannot be read", async () => {
        const { pi, handlers } = fakePi();
        pi.exec.mockResolvedValueOnce({ stdout: "", stderr: "no jwt", code: 1, killed: false });
        registerMentions(pi, "wsh");
        await handlers.get("input")!({ source: "interactive", text: "ask @@reviewer" });
        expect(handlers.get("before_agent_start")!({ messageType: "user" }).message.content).toContain(
            "wsh exited 1: no jwt"
        );
    });

    describe("typeahead", () => {
        function provider(pi: any, handlers: Map<string, any>) {
            const current = { getSuggestions: vi.fn(async () => null), applyCompletion: vi.fn() };
            let wrap: any;
            handlers.get("session_start")!(
                {},
                { mode: "tui", ui: { addAutocompleteProvider: (f: any) => (wrap = f), notify: vi.fn() } }
            );
            return { p: wrap(current), current };
        }

        it("lists the agents for an @@ token, fetching once per tag", async () => {
            const { pi, handlers } = fakePi();
            registerMentions(pi, "wsh");
            const { p, current } = provider(pi, handlers);
            const opts = { signal: new AbortController().signal };
            await p.getSuggestions(["@@"], 0, 2, opts);
            const got = await p.getSuggestions(["@@rev"], 0, 5, opts);
            expect(got).toEqual({
                prefix: "@@rev",
                items: [
                    { value: "@@reviewer", label: "@@reviewer", description: "a1b2c3d4 claude idle · review the diff" },
                ],
            });
            expect(pi.exec).toHaveBeenCalledTimes(1);
            expect(current.getSuggestions).not.toHaveBeenCalled();
        });

        it("leaves anything else to pi's own completion", async () => {
            const { pi, handlers } = fakePi();
            registerMentions(pi, "wsh");
            const { p, current } = provider(pi, handlers);
            await p.getSuggestions(["@src"], 0, 4, { signal: new AbortController().signal });
            expect(current.getSuggestions).toHaveBeenCalled();
            expect(pi.exec).not.toHaveBeenCalled();
        });
    });
});
