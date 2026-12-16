import { readFileSync } from "node:fs";
import { URL } from "node:url";
import { describe, expect, it } from "vitest";
import { layoutTranscript } from "../../../frontend/app/view/agents/transcriptlayout";
import { projectTranscript } from "../../../frontend/app/view/agents/transcriptprojection";
import {
    addLines,
    arcLabel,
    chatLayout,
    chatTab,
    composerFor,
    headerStateLabel,
    liveElapsed,
    MAX_LINES,
    permissionAsk,
    replyTree,
    stepRow,
    webHref,
} from "./static/chatmodel.js";

const KINDS = new URL("../../../cmd/remotepreview/testdata/transcript-kinds.jsonl", import.meta.url);

const MIN = 60 * 1000;
const NOW = 1_800_000_000_000;
const agent = (state, over = {}) => ({
    tab: "tab-1",
    name: "phone-chat",
    project: "waveterm",
    runtime: "claude",
    state,
    since: NOW - 4 * MIN,
    line: "Wants to run: ssh deploy@siem-236",
    ...over,
});
const PERMISSION = { id: "p1", kind: "command", tool: "Bash", text: "git push" };
const editDetail = {
    kind: "edit",
    files: [
        { path: "a.go", badge: "M", adds: 12, dels: 2, lines: [] },
        { path: "b.go", badge: "A", adds: 6, dels: 0, lines: [] },
    ],
};

const text = (value) => ({ type: "text", value });
const para = (...children) => ({ type: "paragraph", children });
// a reply's blocks, or the inline nodes of its one paragraph
const blocks = (md) => replyTree(md).children;
const inline = (md) => blocks(md)[0].children;

describe("replyTree", () => {
    it("keeps a paragraph's line breaks and splits paragraphs on a blank line", () => {
        expect(blocks("one\ntwo\n\nthree")).toEqual([para(text("one\ntwo")), para(text("three"))]);
    });

    it("reads a fenced block with its language, as before", () => {
        expect(blocks("Run this:\n```bash\ngo test ./pkg/x\n```\nThen commit.")).toEqual([
            para(text("Run this:")),
            { type: "code", lang: "bash", meta: null, value: "go test ./pkg/x" },
            para(text("Then commit.")),
        ]);
        expect(blocks("```\nplain\n```")).toEqual([{ type: "code", lang: null, meta: null, value: "plain" }]);
    });

    it("runs an unclosed fence to the end as code", () => {
        expect(blocks("Start:\n```js\nconst a = 1;\nconst b = 2;")).toEqual([
            para(text("Start:")),
            { type: "code", lang: "js", meta: null, value: "const a = 1;\nconst b = 2;" },
        ]);
    });

    it("reads bold, italic, inline code and struck text", () => {
        expect(inline("**Deny** it, *then* run `go vet` ~~twice~~")).toEqual([
            { type: "strong", children: [text("Deny")] },
            text(" it, "),
            { type: "emphasis", children: [text("then")] },
            text(" run "),
            { type: "inlineCode", value: "go vet" },
            text(" "),
            { type: "delete", children: [text("twice")] },
        ]);
    });

    it("reads headings, a quote and a rule", () => {
        expect(blocks("## Plan\n\n> careful\n\n---")).toMatchObject([
            { type: "heading", depth: 2, children: [text("Plan")] },
            { type: "blockquote", children: [para(text("careful"))] },
            { type: "thematicBreak" },
        ]);
    });

    it("reads bulleted and numbered lists, one nested in the other, and task boxes", () => {
        const [list] = blocks("- one\n  1. first\n  2. second\n- [x] done");
        expect(list).toMatchObject({ type: "list", ordered: false });
        const [one, done] = list.children;
        expect(one.children[0]).toEqual(para(text("one")));
        expect(one.children[1]).toMatchObject({ type: "list", ordered: true, start: 1 });
        expect(one.children[1].children.map((li) => li.children[0])).toEqual([
            para(text("first")),
            para(text("second")),
        ]);
        expect(done).toMatchObject({ type: "listItem", checked: true, children: [para(text("done"))] });
        expect(blocks("3. third")[0]).toMatchObject({ type: "list", ordered: true, start: 3 });
    });

    it("reads a pipe table with its alignment", () => {
        expect(blocks("| a | b |\n|:-|-:|\n| `c` | d |")).toEqual([
            {
                type: "table",
                align: ["left", "right"],
                children: [
                    {
                        type: "tableRow",
                        children: [
                            { type: "tableCell", children: [text("a")] },
                            { type: "tableCell", children: [text("b")] },
                        ],
                    },
                    {
                        type: "tableRow",
                        children: [
                            { type: "tableCell", children: [{ type: "inlineCode", value: "c" }] },
                            { type: "tableCell", children: [text("d")] },
                        ],
                    },
                ],
            },
        ]);
    });

    it("links only http(s) addresses; any other link is its text", () => {
        expect(inline("[docs](https://ex.com/a) and www.ex.com")).toEqual([
            { type: "link", url: "https://ex.com/a", children: [text("docs")] },
            text(" and "),
            { type: "link", url: "http://www.ex.com/", children: [text("www.ex.com")] },
        ]);
        expect(inline("[x](javascript:alert(1)) [y](pkg/x.go) [z](data:text/html,hi)")).toEqual([text("x y z")]);
    });

    it("webHref passes only http and https", () => {
        expect(webHref("https://ex.com")).toBe("https://ex.com/");
        expect(webHref("HTTP://ex.com/a?b")).toBe("http://ex.com/a?b");
        expect(webHref("javascript:alert(1)")).toBeNull();
        expect(webHref("mailto:a@b.c")).toBeNull();
        expect(webHref("/relative")).toBeNull();
    });

    it("gives markup back as the exact text it was, and an image as its alt text", () => {
        const reply = "<img src=x onerror=alert(1)>";
        expect(blocks(reply)).toEqual([para(text(reply))]);
        expect(inline("a <b>bold</b> ![logo](https://ex.com/l.png)")).toEqual([text("a <b>bold</b> logo")]);
    });

    it("draws ==...== as a highlight, across inline marks", () => {
        expect(inline("Read ==this **now**==, then go.")).toEqual([
            text("Read "),
            { type: "highlight", children: [text("this "), { type: "strong", children: [text("now")] }] },
            text(", then go."),
        ]);
        expect(blocks("- ==one==")[0].children[0].children[0].children).toEqual([
            { type: "highlight", children: [text("one")] },
        ]);
    });

    it("leaves == as written where it marks nothing", () => {
        expect(inline("if x == y and z == w")).toEqual([text("if x == y and z == w")]);
        expect(inline("==open only")).toEqual([text("==open only")]);
        expect(inline("a ==== b")).toEqual([text("a ==== b")]);
        expect(inline("`a == b` ==c==")).toEqual([
            { type: "inlineCode", value: "a == b" },
            text(" "),
            { type: "highlight", children: [text("c")] },
        ]);
        expect(blocks("```\n==x==\n```")[0].value).toBe("==x==");
    });

    it("gives nothing for an empty reply", () => {
        expect(blocks("")).toEqual([]);
        expect(blocks(undefined)).toEqual([]);
    });
});

describe("chatLayout", () => {
    const lines = readFileSync(KINDS, "utf8").trim().split("\n");
    const RUNNING = new Set(["toolu_k_bg"]);

    // the options are what renderedview.tsx passes the desk's timeline for the same agent
    it.each([
        ["a working lead", agent("working", { lead: true }), { active: true, ctx: { role: { kind: "lead" } } }],
        ["a lead needing input", agent("input", { lead: true }), { active: true, ctx: { role: { kind: "lead" } } }],
        ["an idle agent", agent("idle"), { active: false, ctx: {} }],
        ["an asking agent", agent("asking"), { active: false, ctx: {} }],
        [
            "an idle conductor",
            agent("idle", { initiative: { id: "e1", title: "Deploys" } }),
            { active: false, ctx: { conductorOf: { effortId: "e1", title: "Deploys" } } },
        ],
    ])("lays out the same items as the desk for %s", (_name, a, opts) => {
        const { items } = chatLayout(a, lines);
        expect(items.map((i) => i.kind)).toContain("turn");
        expect(items).toEqual(
            layoutTranscript(projectTranscript(lines), { thoughts: true, runningSubagents: RUNNING, ...opts })
        );
    });

    it("leaves out the call its permission card shows", () => {
        const call = (id, command) =>
            JSON.stringify({
                type: "assistant",
                message: { content: [{ type: "tool_use", id, name: "Bash", input: { command } }] },
            });
        const commands = (a) =>
            chatLayout(a, [call("a", "git add ."), call("b", "git push")]).items.flatMap((t) =>
                t.items.flatMap((i) => i.steps.map((s) => s.action.command))
            );
        expect(commands(agent("permission", { permission: PERMISSION }))).toEqual(["git add ."]);
        expect(commands(agent("permission"))).toEqual(["git add .", "git push"]);
    });

    it("keeps each entry's key when older lines fall out of the window, so what is open stays open", () => {
        const whole = chatLayout(agent("working"), lines).keys;
        const tail = chatLayout(agent("working"), lines.slice(-20)).keys;
        expect(new Set(whole).size).toBe(whole.length);
        expect(tail.length).toBeGreaterThan(5);
        expect(tail).toEqual(whole.slice(-tail.length));
    });

    it("draws a lead's oldest prompt as its own once the transcript's start is cut", () => {
        const oldest = (cut) => chatLayout(agent("working", { lead: true }), lines, cut).items[0].kind;
        expect(oldest(false)).toBe("arc");
        expect(oldest(true)).toBe("user");
    });
});

describe("addLines", () => {
    const some = (n) => Array(n).fill("{}");

    it("is cut once the window drops its oldest line", () => {
        const full = addLines(addLines(null, { lines: some(1) }), { lines: some(MAX_LINES - 1) });
        expect(full.cut).toBe(false);
        const over = addLines(full, { lines: ["{1}"] });
        expect(over.cut).toBe(true);
        expect(over.lines).toEqual([...some(MAX_LINES - 1), "{1}"]);
    });

    it("stays cut after a cut backlog, until a reconnect's backlog replaces it", () => {
        const cut = addLines(addLines(null, { lines: some(2), cut: true }), { lines: some(1) });
        expect(cut).toEqual({ lines: some(3), cut: true });
        expect(addLines(null, { lines: some(2) })).toEqual({ lines: some(2), cut: false });
    });
});

describe("stepRow", () => {
    const row = (action, status = "ok", spawn) =>
        stepRow({ index: 0, status, action: { kind: "action", target: "", ...action } }, spawn);
    const bash = (exit, output, over) => ({
        verb: "ran",
        target: "Run the tests",
        command: "go test",
        detail: { kind: "bash", command: "go test", output, exit },
        ...over,
    });

    it.each([
        ["a command, to its output", bash(0, "ok"), "ok", { command: "go test", output: "ok", error: undefined }],
        [
            "a failed one",
            bash(2, "Exit code 2\nFAIL"),
            "fail",
            { command: "go test", output: "Exit code 2\nFAIL", error: undefined },
        ],
        [
            "one that never ran, to why",
            bash(null, "", { error: "Refused by Arc" }),
            "blocked",
            { command: "go test", output: "", error: "Refused by Arc" },
        ],
    ])("opens %s", (_name, action, status, command) => {
        expect(row(action, status).body).toEqual({ kind: "command", ...command });
    });

    it.each([
        ["an edit", { verb: "edited", target: "a.go", detail: editDetail }, "ok"],
        ["a read", { verb: "read", target: "a.go", detail: { kind: "read", snippet: "secret" } }, "ok"],
        ["a failed read", { verb: "read", target: "a.go", error: "secret" }, "fail"],
        [
            "a search",
            { verb: "grep", target: "x", detail: { kind: "grep", matches: [{ loc: "a.go:1", code: "secret" }] } },
            "ok",
        ],
        ["a running command", { verb: "ran", target: "go test", command: "go test" }, "running"],
    ])("keeps %s one line that holds no file content", (_name, action, status) => {
        const r = row(action, status);
        expect(r.body).toBeNull();
        expect(JSON.stringify(r)).not.toContain("secret");
    });

    it("counts an edit's changed lines", () => {
        expect(row({ verb: "edited", target: "a.go", detail: editDetail })).toMatchObject({ adds: 18, dels: 2 });
    });

    it.each([
        ["its exit code", bash(2, "FAIL", { durationMs: 3000 }), "fail", { kind: "fail", text: "exit 2" }],
        ["failed with no code", { verb: "read", target: "a.go" }, "fail", { kind: "fail", text: "failed" }],
        ["the word for a call that did not finish", bash(null, ""), "declined", { kind: "declined", text: "declined" }],
        ["how long it took", bash(0, "", { durationMs: 12_000 }), "ok", { kind: "time", text: "12.0s" }],
        ["nothing for a quick one", bash(0, "", { durationMs: 900 }), "ok", null],
        ["when a running one started", { verb: "ran", startedTs: NOW }, "running", { kind: "running", since: NOW }],
    ])("ends a step with %s", (_name, action, status, fact) => {
        expect(row(action, status).fact).toEqual(fact);
    });

    describe("a subagent", () => {
        const action = { verb: "spawned", target: "Find the streams", durationMs: 42_000 };
        const spawn = {
            subagentType: "Explore",
            prompt: "\nList every stream.\nNames only.",
            done: true,
            failed: false,
            background: false,
        };

        it.each([
            ["done", "ok", {}, "done"],
            ["failed in the background, its launch ok", "ok", { background: true, failed: true }, "failed"],
            ["running", "running", { done: false }, "running"],
            ["stopped", "stopped", { done: false }, "stopped"],
        ])("opens to what it was asked and that it is %s", (_name, status, over, outcome) => {
            const r = row(action, status, { ...spawn, ...over });
            expect(r).toMatchObject({ title: "Explore", mono: "Find the streams" });
            expect(r.body).toEqual({ kind: "subagent", line: "List every stream.", outcome });
        });

        it("opens to its target when the transcript holds no more, as pi's does", () => {
            const r = row(action, "ok");
            expect(r.title).toBe("Spawned Find the streams");
            expect(r.body).toEqual({ kind: "subagent", line: "Find the streams", outcome: "done" });
        });
    });
});

describe("liveElapsed", () => {
    it("counts a running call from its start, and at least a second when the phone's clock is behind", () => {
        expect(liveElapsed(NOW, NOW + 48_000)).toBe("48s");
        expect(liveElapsed(NOW, NOW + 130_000)).toBe("2m 10s");
        expect(liveElapsed(NOW, NOW - 5_000)).toBe("1s");
    });
});

describe("arcLabel", () => {
    it.each([
        [{ kind: "brief", role: "quick", text: "Fix the flaky test" }, "Run brief from Arc"],
        [{ kind: "compact", text: "Keep: the interfaces." }, "Arc · /compact"],
        [{ kind: "job", text: "job 1a2b3c4d exited 0 after 42s: npm test" }, "Job ended"],
    ])("labels Arc's %o as its own kind", (message, label) => {
        expect(arcLabel(message)).toBe(label);
    });
});

describe("permissionAsk", () => {
    it.each([
        ["command", "Wants to run a command"],
        ["edit", "Wants to edit a file"],
        ["plan", "Wants its plan approved"],
        ["tool", "Wants to use a tool"],
    ])("says what a %s asks for", (kind, ask) => {
        expect(permissionAsk({ ...PERMISSION, kind })).toBe(ask);
    });
});

describe("composerFor", () => {
    it("messages an idle agent", () => {
        expect(composerFor(agent("idle"))).toEqual({
            label: "Message phone-chat",
            placeholder: "Message phone-chat",
            disabled: false,
            stop: false,
            permission: false,
        });
    });

    it("adds to a working agent's turn, with Stop", () => {
        expect(composerFor(agent("working"))).toEqual({
            label: "Add to this turn",
            placeholder: "Add to this turn",
            disabled: false,
            stop: true,
            permission: false,
        });
    });

    it("denies with a reason during a permission wait", () => {
        expect(composerFor(agent("permission", { permission: PERMISSION }))).toEqual({
            label: "Deny and tell phone-chat why",
            placeholder: "Deny and say what to do instead",
            disabled: false,
            stop: false,
            permission: true,
        });
    });

    it("sends a prompt the phone cannot answer to the desk with the box disabled", () => {
        expect(composerFor(agent("permission"))).toEqual({
            label: "Message phone-chat",
            placeholder: "Message phone-chat",
            disabled: true,
            note: "Needs approval · answer it at the desk",
            stop: false,
            permission: false,
        });
    });

    it("sends needs input to the desk with the box disabled", () => {
        expect(composerFor(agent("input"))).toEqual({
            label: "Message phone-chat",
            placeholder: "Message phone-chat",
            disabled: true,
            note: "Needs input · answer it at the desk",
            stop: false,
            permission: false,
        });
    });

    it("sends a question to the list with the box disabled", () => {
        expect(composerFor(agent("asking"))).toEqual({
            label: "Message phone-chat",
            placeholder: "Message phone-chat",
            disabled: true,
            note: "Asking you · answer it on the list",
            stop: false,
            permission: false,
        });
    });
});

describe("state labels", () => {
    const cases = [
        ["working", NOW - 1 * MIN, "working 1m"],
        ["idle", NOW - 6 * MIN, "idle · replied 6m ago"],
        ["permission", NOW - 4 * MIN, "needs approval · 4m"],
        ["input", NOW - 4 * MIN, "needs input · 4m"],
        ["asking", NOW - 3 * MIN, "asking you · 3m"],
    ];
    it.each(cases)("labels %s", (state, since, header) => {
        expect(headerStateLabel(agent(state, { since }), NOW)).toBe(header);
    });

    it("leaves the age out when since is unknown", () => {
        expect(headerStateLabel(agent("idle", { since: 0 }), NOW)).toBe("idle");
    });
});

describe("chatTab", () => {
    it("reads the tab from an agent hash", () => {
        expect(chatTab("#agent/tab-1")).toBe("tab-1");
        expect(chatTab("#agent/a%2Fb")).toBe("a/b");
    });

    it("is null for anything else", () => {
        expect(chatTab("")).toBeNull();
        expect(chatTab("#agent/")).toBeNull();
        expect(chatTab("#other/tab-1")).toBeNull();
    });
});
