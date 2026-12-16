import { globalStore } from "@/app/store/jotaiStore";
import { describe, expect, it, vi } from "vitest";
import type { AgentVM } from "./agentsviewmodel";
import type { BrainstormFile, BuilderCheckView } from "./brainstormmodel";
import { brainstormAnswersAtom, brainstormsAtom, type BrainstormState } from "./brainstormstore";
import { AUTONOMY_KICKOFF } from "./kickoffmodel";
import {
    answersLabel,
    BASH_PLACEHOLDER,
    boxButton,
    boxEscape,
    brainstormRoute,
    canRender,
    composerBox,
    contextRing,
    DEFAULT_VIEW_MODE,
    defaultViewModeAtom,
    effectiveViewMode,
    isPickerCommand,
    pickerFlipAtom,
    pickerRefusal,
    sendRoutedLine,
    shouldUnflip,
    shouldUnflipAtBoundary,
    toggleViewMode,
    transcriptLook,
    viewModeAtom,
} from "./renderedmode";

const agentPrompt = vi.fn(async (..._: unknown[]) => {});
vi.mock("@/app/store/wshclientapi", () => ({
    RpcApi: { AgentPromptCommand: (...a: unknown[]) => agentPrompt(...a) },
}));
vi.mock("@/app/store/wshrpcutil", () => ({ TabRpcClient: {} }));

const agent = (over: Partial<AgentVM> = {}): AgentVM => ({
    id: "tab-1",
    name: "loom",
    task: "",
    state: "idle",
    agent: "claude",
    blockId: "b-1",
    ...over,
});

const LIVE = { ended: false, stage: false };

describe("canRender", () => {
    it("is true for a claude agent with a live block", () => {
        expect(canRender(agent(), LIVE)).toBe(true);
    });
    it("is true for a live pi agent with a block", () => {
        expect(canRender(agent({ agent: "pi" }), LIVE)).toBe(true);
    });
    it("is false for a booting pi row, which has not reported its harness", () => {
        expect(canRender(agent({ agent: "pi", booting: true, state: "working" }), LIVE)).toBe(false);
    });
    it("keeps a booting claude row renderable", () => {
        expect(canRender(agent({ booting: true, state: "working" }), LIVE)).toBe(true);
    });
    it("is false for the runtimes the rendered view does not drive", () => {
        for (const rt of ["codex"]) {
            expect(canRender(agent({ agent: rt }), LIVE)).toBe(false);
        }
    });
    it("is false for a plain terminal and for an agent with no block", () => {
        expect(canRender(agent({ kind: "terminal" }), LIVE)).toBe(false);
        expect(canRender(agent({ blockId: undefined }), LIVE)).toBe(false);
    });
    it("is false for an ended worker and a final-stage row", () => {
        for (const rt of ["claude", "pi"]) {
            expect(canRender(agent({ agent: rt }), { ended: true, stage: false })).toBe(false);
            expect(canRender(agent({ agent: rt }), { ended: false, stage: true })).toBe(false);
        }
    });
});

describe("transcriptLook", () => {
    it.each([
        ["a Rendered live agent", "tab-1", true, true],
        ["a live agent in its terminal", "tab-1", false, false],
        ["a done task's worker", "ended:r1:t-4", false, true],
        ["an ended plan reviewer", "ended:r1:review:rv1", false, true],
        ["an ended verifier", "ended:r1:verifier:v1", false, true],
        ["the Final stage row", "final:r1", false, true],
    ])("%s: %s", (_what, id, rendered, want) => {
        expect(transcriptLook(id, rendered)).toBe(want);
    });
});

describe("isPickerCommand", () => {
    it("is true for a claude picker command and a bare /model, for claude and an unnamed harness", () => {
        for (const harness of ["claude", undefined]) {
            expect(isPickerCommand("/config", harness)).toBe(true);
            expect(isPickerCommand("/model", harness)).toBe(true);
            expect(isPickerCommand("  /config", harness)).toBe(true);
            expect(isPickerCommand("  /model  ", harness)).toBe(true);
            expect(isPickerCommand("/mcp enable x", harness)).toBe(true);
        }
    });
    it("is false for claude's bare commands the Session tab answers", () => {
        for (const cmd of ["/context", "/usage", "/cost", "/status", "/mcp", " /mcp "]) {
            expect(isPickerCommand(cmd, "claude")).toBe(false);
        }
    });
    it("is false for claude's /model with an alias, other commands and plain text", () => {
        expect(isPickerCommand("/model opus", "claude")).toBe(false);
        expect(isPickerCommand("/compact", "claude")).toBe(false);
        expect(isPickerCommand("/review x", "claude")).toBe(false);
        expect(isPickerCommand("fix the config", "claude")).toBe(false);
        expect(isPickerCommand("/configure", "claude")).toBe(false);
        // pi's picker, not claude's
        expect(isPickerCommand("/tree", "claude")).toBe(false);
    });
    it("is true for pi's always-picker commands, with or without arguments", () => {
        for (const name of [
            "settings",
            "scoped-models",
            "resume",
            "fork",
            "tree",
            "trust",
            "logout",
            "import",
            "bug",
        ]) {
            expect(isPickerCommand(`/${name}`, "pi")).toBe(true);
            expect(isPickerCommand(` /${name} some arg `, "pi")).toBe(true);
        }
    });
    it("is true for pi's bare /model, /thinking and /login, false with an argument", () => {
        for (const name of ["model", "thinking", "login"]) {
            expect(isPickerCommand(`/${name}`, "pi")).toBe(true);
            expect(isPickerCommand(`  /${name}  `, "pi")).toBe(true);
        }
        expect(isPickerCommand("/model anthropic/claude-opus-5-5", "pi")).toBe(false);
        expect(isPickerCommand("/thinking high", "pi")).toBe(false);
        expect(isPickerCommand("/login anthropic", "pi")).toBe(false);
    });
    it("is false for pi's non-picker built-ins, claude's pickers pi lacks and plain text", () => {
        for (const name of [
            "export",
            "share",
            "copy",
            "name",
            "session",
            "changelog",
            "hotkeys",
            "clone",
            "new",
            "compact",
            "reload",
            "quit",
        ]) {
            expect(isPickerCommand(`/${name}`, "pi")).toBe(false);
        }
        expect(isPickerCommand("/config", "pi")).toBe(false);
        expect(isPickerCommand("open the settings", "pi")).toBe(false);
        expect(isPickerCommand("/settingsx", "pi")).toBe(false);
    });
});

describe("effectiveViewMode", () => {
    it("is terminal while a picker flip is set", () => {
        expect(effectiveViewMode("rendered", 5)).toBe("terminal");
    });
    it("is the chosen mode with no flip", () => {
        expect(effectiveViewMode("rendered", null)).toBe("rendered");
        expect(effectiveViewMode("terminal", null)).toBe("terminal");
    });
});

describe("shouldUnflip", () => {
    it("unflips on a prompt-boundary hook after the flip only", () => {
        expect(shouldUnflip(100, { hook: "Stop", ts: 99 })).toBe(false);
        expect(shouldUnflip(100, { hook: "Stop", ts: 101 })).toBe(true);
        expect(shouldUnflip(100, { hook: "UserPromptSubmit", ts: 101 })).toBe(true);
        expect(shouldUnflip(100, { hook: "SessionStart", ts: 101 })).toBe(true);
    });
    it("stays flipped on hooks that fire while a picker is open", () => {
        expect(shouldUnflip(100, { hook: "Notification", ts: 101 })).toBe(false);
        expect(shouldUnflip(100, { hook: "PostToolUse", ts: 101 })).toBe(false);
    });
    it("is false with no flip or no hook yet", () => {
        expect(shouldUnflip(null, { hook: "Stop", ts: 101 })).toBe(false);
        expect(shouldUnflip(100, null)).toBe(false);
    });
});

describe("shouldUnflipAtBoundary", () => {
    it("unflips on a prompt boundary after the flip only", () => {
        expect(shouldUnflipAtBoundary(100, 99)).toBe(false);
        expect(shouldUnflipAtBoundary(100, 100)).toBe(false);
        expect(shouldUnflipAtBoundary(100, 101)).toBe(true);
    });
    it("is false with no flip or no boundary yet", () => {
        expect(shouldUnflipAtBoundary(null, 101)).toBe(false);
        expect(shouldUnflipAtBoundary(100, null)).toBe(false);
    });
});

const ASK = {
    questions: [{ header: "Scope", question: "Which scope?", multiSelect: false, options: [{ label: "a" }] }],
} as AgentVM["ask"];

describe("composerBox", () => {
    it("is idle for an agent with a transcript, new for one without, and offers Send", () => {
        const idle = composerBox(agent(), true);
        expect(idle).toMatchObject({ kind: "idle", askBlocks: false, live: false });
        expect(idle.placeholder).toContain("loom");
        const fresh = composerBox(agent(), false);
        expect(fresh.kind).toBe("new");
        expect(fresh.placeholder).toContain("loom");
        expect(fresh.placeholder).not.toBe(idle.placeholder);
        expect(boxButton(idle, false)).toBe("send");
        expect(boxButton(idle, true)).toBe("send");
    });
    // W1-14: the box kept the goal's words after the tree and header took the plan's title
    it.each([true, false])("names a run's lead by the title it is given (transcript: %s)", (hasTranscript) => {
        const box = composerBox(agent(), hasTranscript, false, null, 0, "Category totals by month");
        expect(box.placeholder).toContain("Category totals by month");
        expect(box.placeholder).not.toContain("loom");
    });
    // W3-26: a name that is a whole first prompt wrapped the placeholder onto a line the one-line box cut in half
    it.each([
        [
            "a long name is cut",
            "Category totals by month and merchant",
            true,
            "Reply to Category totals by month and mer…,",
        ],
        [
            "a long name is cut before the first prompt",
            "Category totals by month and merchant",
            false,
            "Message Category totals by month and mer…,",
        ],
        [
            "a cut leaves no space before the …",
            "Category totals by month and on merchant",
            true,
            "Reply to Category totals by month and on…,",
        ],
        [
            "a name at the limit is whole",
            "Category totals by month and mer",
            true,
            "Reply to Category totals by month and mer,",
        ],
    ])("%s", (_what, name, hasTranscript, start) => {
        const box = composerBox(agent(), hasTranscript, false, null, 0, name);
        expect(box.placeholder.startsWith(start)).toBe(true);
    });
    it.each<[string, Partial<AgentVM>]>([
        ["working", { state: "working" }],
        ["at a permission prompt inside a turn", { state: "asking", midTurn: true }],
    ])("while %s, an empty box offers Stop and a filled one Send (steer)", (_, over) => {
        const box = composerBox(agent(over), true);
        expect(box).toMatchObject({ kind: "working", askBlocks: false, live: true });
        expect(box.placeholder).not.toBe(composerBox(agent(), true).placeholder);
        expect(boxButton(box, false)).toBe("stop");
        expect(boxButton(box, true)).toBe("send");
    });
    it("while an answerable ask is shown, a line answers it, nothing holds Send and the empty box offers Stop", () => {
        const box = composerBox(agent({ state: "asking", ask: ASK }), true);
        expect(box).toMatchObject({ askAnswer: true, askBlocks: false, notice: null, live: true });
        expect(box.answers).toContain("Claude");
        expect(boxButton(box, false)).toBe("stop");
        expect(boxButton(box, true)).toBe("send");
    });
    it("a line typed while a batch is shown answers the active question, by its header", () => {
        const batch = {
            questions: [ASK!.questions[0], { ...ASK!.questions[0], header: "Depth" }],
        } as AgentVM["ask"];
        const a = agent({ state: "asking", ask: batch });
        expect(composerBox(a, true, false, null, 1).answers).toContain("Depth");
        expect(composerBox(a, true, false, null, 0).answers).toContain("Scope");
    });
    it("a line typed while the ask is shown answers it, not the brainstorm", () => {
        const box = composerBox(agent({ state: "asking", ask: ASK }), true, false, { kind: "builder" });
        expect(box.route).toBeNull();
    });
    it("in bash mode an ask holds Run, and the notice names the agent's harness", () => {
        const claude = composerBox(agent({ state: "asking", ask: ASK }), true, true);
        const pi = composerBox(agent({ state: "asking", ask: ASK, agent: "pi" }), true, true).notice;
        expect(claude).toMatchObject({ askAnswer: false, askBlocks: true });
        expect(claude.notice).toContain("Claude");
        expect(pi).toContain("Pi");
        expect(pi).not.toContain("Claude");
        expect(composerBox(agent(), true, true).notice).toBeNull();
    });
    it("an asking state with no answerable question is a normal box", () => {
        expect(composerBox(agent({ state: "asking" }), true)).toMatchObject({ askAnswer: false, askBlocks: false });
    });
    it("in bash mode shows the bash placeholder in every state and keeps the rest", () => {
        const cases: [Partial<AgentVM>, boolean][] = [
            [{}, true],
            [{}, false],
            [{ state: "working" }, true],
        ];
        for (const [over, hasTranscript] of cases) {
            const prompt = composerBox(agent(over), hasTranscript);
            const bash = composerBox(agent(over), hasTranscript, true);
            expect(bash).toEqual({ ...prompt, placeholder: BASH_PLACEHOLDER, sendLabel: "Run" });
        }
    });
    it("without bash mode, the placeholder is unchanged", () => {
        expect(composerBox(agent(), true, false)).toEqual(composerBox(agent(), true));
    });
    it("labels Send Run in bash mode, idle or working", () => {
        expect(composerBox(agent(), true, true).sendLabel).toBe("Run");
        expect(composerBox(agent({ state: "working" }), true, true).sendLabel).toBe("Run");
    });
    it("labels Send Steer while working and Send otherwise outside bash mode", () => {
        expect(composerBox(agent({ state: "working" }), true).sendLabel).toBe("Steer");
        expect(composerBox(agent(), true).sendLabel).toBe("Send");
        expect(composerBox(agent(), false).sendLabel).toBe("Send");
    });
});

describe("boxEscape", () => {
    // a live turn only interrupts; idle, Esc only hands the keyboard back to the host surface
    it.each<[string, Partial<AgentVM>, boolean, boolean]>([
        ["idle", {}, true, false],
        ["new", {}, false, false],
        ["working", { state: "working" }, true, true],
        ["held on a question", { state: "asking", ask: ASK }, true, true],
    ])("for an agent %s, interrupts: %s", (_, over, hasTranscript, interrupts) => {
        const interrupt = vi.fn();
        const leave = vi.fn();
        boxEscape(composerBox(agent(over), hasTranscript), interrupt, leave)();
        expect(interrupt).toHaveBeenCalledTimes(interrupts ? 1 : 0);
        expect(leave).toHaveBeenCalledTimes(interrupts ? 0 : 1);
    });
});

describe("pickerRefusal", () => {
    it.each<[string, Partial<AgentVM>, string, boolean]>([
        ["a claude picker mid-turn", { state: "working" }, "/model", true],
        ["a pi picker mid-turn", { state: "working", agent: "pi" }, "/resume", true],
        ["a claude picker at the prompt", {}, "/model", false],
        ["a steer mid-turn", { state: "working" }, "keep going", false],
        ["a non-picker command mid-turn", { state: "working" }, "/compact", false],
    ])("%s is refused: %s", (_, over, text, refused) => {
        const a = agent(over);
        expect(pickerRefusal(composerBox(a, true), text, a.agent) != null).toBe(refused);
    });
});

const BS_FILE: BrainstormFile = {
    v: 1,
    title: "Consumer lag alerts",
    spec: "docs/specs/lag.md",
    canvas: "lag",
    question: null,
    working: null,
    parts: [{ id: "page", title: "What on-call sees", state: "yours", body: "b" }],
    history: [],
    done: true,
    check: null,
    run: null,
};
const Q5 = { n: 5, text: "What does the banner say?", part: "page" };
const BUILDER_Q = "Should a page hold the autoscaler?";
const CHECKED = { yours: [], calls: [], answered: [] };
const GUESS = [{ id: "page", title: "What on-call sees", state: "guess" as const, body: "b" }];
const NO_CHECK: BuilderCheckView = { kind: "none" };
const bs = (file: BrainstormFile | null, over: Partial<BrainstormState> = {}): BrainstormState =>
    ({
        topic: "lag",
        path: "/p/bs.json",
        cwd: "/p",
        file,
        sent: null,
        picks: {},
        removed: false,
        ...over,
    }) as BrainstormState;
const routed = (file: BrainstormFile, over: Partial<BrainstormState> = {}, check: BuilderCheckView = NO_CHECK) =>
    brainstormRoute(bs(file, over), check);
const NORMAL_IDLE = composerBox(agent(), true);

describe("brainstormRoute and the box's words", () => {
    it("a talk question open: the box answers question N, labelled only once filled", () => {
        const box = composerBox(agent(), true, false, routed({ ...BS_FILE, done: false, question: Q5 }));
        expect(box.placeholder).toBe("Answer question 5 in your own words, or push back");
        expect(answersLabel(box, false)).toBeNull();
        expect(answersLabel(box, true)).toBe("Answers question 5");
        expect(box.hint).toBeNull();
    });
    it("the judge weighing the question still routes the box to it", () => {
        const judging: BrainstormFile = {
            ...BS_FILE,
            done: false,
            working: "The judge is weighing 2 approaches.",
            question: { ...Q5, approaches: [{ name: "A", description: "", facts: [] }] },
        };
        expect(routed(judging, { judging: true })).toEqual({ kind: "talk", n: 5 });
    });
    it("background work on a judged question, with no judge weighing, routes the box nowhere", () => {
        const working: BrainstormFile = {
            ...BS_FILE,
            done: false,
            working: "Measuring option 2's cost.",
            question: { ...Q5, approaches: [{ name: "A", description: "", facts: [] }] },
        };
        expect(routed(working)).toBeNull();
    });
    it("a builder question open: the box answers the builder's question", () => {
        const f = { ...BS_FILE, check: { ...CHECKED, yours: [{ q: BUILDER_Q }] } };
        const box = composerBox(agent(), true, false, routed(f));
        expect(box.placeholder).toBe("Answer the builder's question in your own words, or push back");
        expect(answersLabel(box, true)).toBe("Answers the builder's question");
    });
    it("a talk question open over a builder question routes to the talk question", () => {
        const f = { ...BS_FILE, done: false, question: Q5, check: { ...CHECKED, yours: [{ q: BUILDER_Q }] } };
        expect(routed(f)).toEqual({ kind: "talk", n: 5 });
    });
    it("no question and the line box open with no guess waiting: the normal placeholder and the hint", () => {
        const box = composerBox(agent(), true, false, routed(BS_FILE));
        expect(box.placeholder).toBe(NORMAL_IDLE.placeholder);
        expect(box.hint).toBe("No question open · your line reaches the brainstorm as pushback or a question back");
        expect(answersLabel(box, true)).toBeNull();
        expect(box.route).toEqual({ kind: "line", hint: true });
    });
    it("a guess waiting to confirm in the talk phase: still a pushback line, with no hint", () => {
        const box = composerBox(agent(), true, false, routed({ ...BS_FILE, parts: GUESS }));
        expect(box.route).toEqual({ kind: "line", hint: false });
        expect(box.hint).toBeNull();
        expect(box.placeholder).toBe(NORMAL_IDLE.placeholder);
    });
    it("after the builder check (keep talking) a reopened guess keeps the hint", () => {
        expect(routed({ ...BS_FILE, parts: GUESS, check: CHECKED })).toEqual({ kind: "line", hint: true });
    });
    it("the pane working: no route, so the working agent's box is the normal steer box", () => {
        const writing = routed({ ...BS_FILE, working: "Writing the banner part." });
        expect(writing).toBeNull();
        const box = composerBox(agent({ state: "working" }), true, false, writing);
        expect(box).toEqual(composerBox(agent({ state: "working" }), true));
        expect(box.placeholder).toBe("Steer the agent; it reads this before its next step");
        expect(boxButton(box, false)).toBe("stop");
    });
    it("a line sent and not yet taken reads as the pane working: no route", () => {
        const sent = { at: 1, modifiedMs: 1, kind: "answer" as const };
        expect(routed({ ...BS_FILE, done: false, question: Q5 }, { sent })).toBeNull();
    });
    it("a builder check pending locks the line box: no route", () => {
        expect(routed(BS_FILE, {}, { kind: "pending", stage: "reading", text: "reading" })).toBeNull();
    });
    it("a run started, a removed brainstorm, no file or no brainstorm: no route, the normal box", () => {
        expect(routed({ ...BS_FILE, check: CHECKED, run: "r1" })).toBeNull();
        expect(brainstormRoute(bs(BS_FILE, { removed: true }), NO_CHECK)).toBeNull();
        expect(brainstormRoute(bs(null), NO_CHECK)).toBeNull();
        expect(brainstormRoute(null, NO_CHECK)).toBeNull();
        expect(composerBox(agent(), true, false, null)).toEqual(NORMAL_IDLE);
    });
    it("a kickoff routes the box until the hand off moves its initiative on, then the conductor's box is the normal one", () => {
        const kickoff = bs({
            ...BS_FILE,
            kickoff: { effort: "e-1", done: "D", notdoing: "N", failedif: "F", landing: "branch" },
        });
        expect(brainstormRoute(kickoff, NO_CHECK, AUTONOMY_KICKOFF)).toEqual({ kind: "line", hint: true });
        expect(brainstormRoute(kickoff, NO_CHECK, undefined)).toEqual({ kind: "line", hint: true });
        expect(brainstormRoute(kickoff, NO_CHECK, "auto")).toBeNull();
    });
    it("bash mode drops the route: the bash box, unrouted", () => {
        const box = composerBox(agent(), true, true, routed({ ...BS_FILE, done: false, question: Q5 }));
        expect(box).toEqual(composerBox(agent(), true, true));
    });
});

describe("sendRoutedLine", () => {
    const AGENT = agent({ id: "routed-agent", blockId: "blk-9" });
    const PATH = "/p/routed/brainstorm.json";
    const io = () => {
        const sent: [string, string][] = [];
        return {
            sent,
            prompt: async (blockId: string, text: string) => {
                sent.push([blockId, text]);
            },
            stopJudge: async () => {},
        };
    };
    const put = (file: BrainstormFile) =>
        globalStore.set(brainstormsAtom, { ...globalStore.get(brainstormsAtom), [AGENT.id]: bs(file, { path: PATH }) });
    const records = () => globalStore.get(brainstormAnswersAtom)[PATH] ?? [];

    it("a typed answer to question 5 sends the pane's answer line and records origin transcript", async () => {
        put({ ...BS_FILE, done: false, question: Q5 });
        const fake = io();
        await sendRoutedLine(AGENT, { kind: "talk", n: 5 }, "Its place\nin the queue", fake, 4000);
        expect(fake.sent).toEqual([["blk-9", "Its place in the queue"]]);
        expect(records().at(-1)).toEqual({
            line: "Its place in the queue",
            question: 5,
            builder: null,
            answer: "Its place in the queue",
            origin: "transcript",
            at: 4000,
        });
    });
    it("a builder answer goes as the pane's builder answer line", async () => {
        put({ ...BS_FILE, check: { ...CHECKED, yours: [{ q: BUILDER_Q }] } });
        const fake = io();
        await sendRoutedLine(AGENT, { kind: "builder" }, "Only report.", fake, 5000);
        expect(fake.sent).toEqual([["blk-9", "brainstorm: builder answer: Only report."]]);
        expect(records().at(-1)).toMatchObject({ builder: BUILDER_Q, origin: "transcript" });
    });
    it("a pushback line goes as typed and records no answer", async () => {
        put(BS_FILE);
        const before = records().length;
        const fake = io();
        await sendRoutedLine(AGENT, { kind: "line", hint: true }, "Why daily?", fake, 6000);
        expect(fake.sent).toEqual([["blk-9", "Why daily?"]]);
        expect(records()).toHaveLength(before);
    });
    // after the person's Stop the engine drops a mod's prompts until they type, so a line sent over the mod's
    // stream cleared the box and never reached the agent
    it("goes as the person's own typed prompt, not over the mod's stream", async () => {
        put({ ...BS_FILE, done: false, question: Q5 });
        agentPrompt.mockClear();
        await sendRoutedLine(AGENT, { kind: "talk", n: 5 }, "Keep it", undefined, 7000);
        expect(agentPrompt.mock.calls).toEqual([[{}, { blockid: "blk-9", text: "Keep it", person: true }]]);
    });
});

describe("contextRing", () => {
    it("draws empty, without a percent, with no reported context", () => {
        expect(contextRing(undefined)).toEqual({ pct: null, arc: 0, level: "ok" });
        expect(contextRing({ contextmax: 1_000_000 })).toEqual({ pct: null, arc: 0, level: "ok" });
    });
    it("rounds the percent and clamps the arc", () => {
        expect(contextRing({ contextpct: 6.4, contextmax: 1_000_000 })).toEqual({ pct: 6, arc: 0.064, level: "ok" });
        expect(contextRing({ contextpct: 140 })).toEqual({ pct: 140, arc: 1, level: "hot" });
    });
    it("takes the context gauge's level, so a big window re-read every turn warns", () => {
        expect(contextRing({ contextpct: 18, contextmax: 1_000_000 })?.level).toBe("warn");
    });
});

describe("toggleViewMode", () => {
    it("opens rendered, flips the mode, and a flipped agent goes back to rendered with the flip cleared", () => {
        const id = "toggle-agent";
        expect(globalStore.get(viewModeAtom(id))).toBe("rendered");
        toggleViewMode(id);
        expect(globalStore.get(viewModeAtom(id))).toBe("terminal");
        toggleViewMode(id);
        expect(globalStore.get(viewModeAtom(id))).toBe("rendered");
        globalStore.set(pickerFlipAtom(id), 50);
        toggleViewMode(id);
        expect(globalStore.get(pickerFlipAtom(id))).toBeNull();
        expect(globalStore.get(viewModeAtom(id))).toBe("rendered");
        toggleViewMode(id);
        expect(globalStore.get(viewModeAtom(id))).toBe("terminal");
    });
    it("an untoggled agent follows the Settings default; a toggled one keeps its choice", () => {
        const fresh = "default-agent";
        const toggled = "toggled-agent";
        toggleViewMode(toggled);
        expect(globalStore.get(viewModeAtom(toggled))).toBe("terminal");
        globalStore.set(defaultViewModeAtom, "terminal");
        expect(globalStore.get(viewModeAtom(fresh))).toBe("terminal");
        toggleViewMode(fresh);
        expect(globalStore.get(viewModeAtom(fresh))).toBe("rendered");
        globalStore.set(defaultViewModeAtom, "rendered");
        expect(globalStore.get(viewModeAtom(toggled))).toBe("terminal");
        globalStore.set(defaultViewModeAtom, DEFAULT_VIEW_MODE);
    });
});
