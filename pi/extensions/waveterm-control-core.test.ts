import { describe, expect, it } from "vitest";
import type { Control, Item, PiState, Step } from "./waveterm-control-core";
import {
    compactionEnded,
    controlItem,
    holdAutoCompact,
    newControl,
    nextStep,
    runStarted,
    startExpired,
    takeLines,
} from "./waveterm-control-core";

const IDLE: PiState = { idle: true, streaming: false };
const STREAMING: PiState = { idle: false, streaming: true };
// between turns, compacting or summarizing a branch: pi may refuse a prompt
const BETWEEN: PiState = { idle: false, streaming: false };

function controlOf(...held: Item[]): Control {
    const c = newControl();
    c.held.push(...held);
    return c;
}

// every step pi can take now
function drain(c: Control, pi: PiState): Step[] {
    const steps: Step[] = [];
    for (let s = nextStep(c, pi); s !== null; s = nextStep(c, pi)) {
        steps.push(s);
    }
    return steps;
}

describe("controlItem", () => {
    it.each([
        ["a prompt", `{"text":"wake up"}`, { text: "wake up", midTurn: false }],
        ["a mid-turn prompt", `{"text":"also this","midturn":true}`, { text: "also this", midTurn: true }],
        ["a compaction over its typed form", `{"text":"/compact keep it","compact":"keep it"}`, { compact: "keep it" }],
        ["a Session tab snapshot request", `{"measure":true}`, null],
        ["an MCP toggle", `{"mcpserver":"github","mcpenable":true}`, null],
        ["an empty text", `{"text":""}`, null],
        ["a broken line", `{"text":`, null],
    ])("reads %s", (_name, line, want) => {
        expect(controlItem(line)).toEqual(want);
    });
});

it("takeLines keeps a split line for the next chunk", () => {
    expect(takeLines(`{"text":"a"}\n{"te`)).toEqual({ lines: [`{"text":"a"}`], rest: `{"te` });
});

describe("nextStep", () => {
    it("starts one run from idle and holds the next until it starts", () => {
        const c = controlOf({ text: "one", midTurn: false }, { text: "two", midTurn: false });
        expect(drain(c, IDLE)).toEqual([{ prompt: "one", deliverAs: "followUp", starts: true }]);
        expect(drain(c, IDLE)).toEqual([]);
        runStarted(c);
        expect(drain(c, STREAMING)).toEqual([{ prompt: "two", deliverAs: "followUp", starts: false }]);
    });

    it("hands a running turn every prompt at once, mid-turn ones as steers", () => {
        const c = controlOf({ text: "join", midTurn: true }, { text: "after", midTurn: false });
        expect(drain(c, STREAMING)).toEqual([
            { prompt: "join", deliverAs: "steer", starts: false },
            { prompt: "after", deliverAs: "followUp", starts: false },
        ]);
    });

    it("holds a prompt between turns, where a compaction would refuse it", () => {
        const c = controlOf({ text: "wake", midTurn: false });
        expect(drain(c, BETWEEN)).toEqual([]);
        expect(c.held).toEqual([{ text: "wake", midTurn: false }]);
    });

    it("runs a compaction only at idle and holds what follows until it ends", () => {
        const c = controlOf({ compact: "keep the plan" }, { text: "wake", midTurn: true });
        expect(drain(c, STREAMING)).toEqual([]);
        expect(drain(c, IDLE)).toEqual([{ compact: "keep the plan" }]);
        expect(drain(c, IDLE)).toEqual([]);
        compactionEnded(c);
        expect(drain(c, IDLE)).toEqual([{ prompt: "wake", deliverAs: "steer", starts: true }]);
    });
});

// the invariant the stream exists for: nothing Arc sends is dropped or handed to pi twice, whatever pi is doing
it("hands every item over once, in arrival order, across busy, compacting and idle", () => {
    const sent: Item[] = [
        { text: "a", midTurn: false },
        { compact: "c" },
        { text: "b", midTurn: true },
        { text: "d", midTurn: false },
    ];
    const c = controlOf(...sent);
    const handed: string[] = [];
    const take = (pi: PiState) => {
        for (const s of drain(c, pi)) {
            handed.push("compact" in s ? `compact:${s.compact}` : s.prompt);
        }
    };
    take(BETWEEN);
    take(IDLE);
    take(IDLE);
    runStarted(c);
    take(STREAMING);
    take(BETWEEN);
    take(IDLE);
    take(IDLE);
    compactionEnded(c);
    take(IDLE);
    runStarted(c);
    take(STREAMING);
    take(IDLE);
    expect(handed).toEqual(["a", "compact:c", "b", "d"]);
    expect(c.held).toEqual([]);
});

describe("startExpired", () => {
    const commands = [
        { name: "judge", source: "extension" },
        { name: "skill:review", source: "skill" },
        { name: "tpl", source: "prompt" },
    ];
    it.each([
        ["a plain prompt", "wake up", true],
        ["an extension command", "/judge", false],
        ["an extension command with arguments", "/judge the last plan", false],
        ["a skill command", "/skill:review now", true],
        ["a prompt template", "/tpl", true],
        ["an unknown slash word", "/nope", true],
    ])("reads %s whose run never started as refused: %s", (_name, prompt, want) => {
        const c = { ...newControl(), starting: true };
        expect(startExpired(c, prompt, commands)).toBe(want);
        expect(c.starting).toBe(false);
    });
});

describe("holdAutoCompact", () => {
    it.each([
        ["nothing held", newControl(), 1],
        ["a compaction held", controlOf({ compact: "handoff" }), 1],
        ["a compaction running", { ...newControl(), compacting: true }, 0],
    ])("with %s holds one compaction at most", (_name, c, want) => {
        holdAutoCompact(c);
        expect(c.held.filter((item) => "compact" in item)).toHaveLength(want);
    });
});
