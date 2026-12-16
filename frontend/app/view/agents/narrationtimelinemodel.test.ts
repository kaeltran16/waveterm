import { describe, expect, it } from "vitest";
import {
    entryFades,
    foldOpen,
    foldSettledAtMount,
    foldSettles,
    isJsonDocument,
    layoutInputs,
    noticeTones,
    statusTone,
} from "./narrationtimelinemodel";
import type { TimelineMark } from "./permissionmodel";
import type { SubagentVM } from "./session-models/sessionviewmodel";
import type { TranscriptContext } from "./transcriptcontext";

const sub = (toolUseId: string, state: string): SubagentVM => ({ toolUseId, state }) as unknown as SubagentVM;
const mark = (afterEntry: number, text = "yes: ls"): TimelineMark => ({ afterEntry, text }) as TimelineMark;
const lead: TranscriptContext = { role: { kind: "lead", runId: "r1" }, agentId: "a1" };

describe("layoutInputs", () => {
    const base = layoutInputs(lead, [mark(3)], [sub("t1", "working")]);

    it("keeps its key for a host's fresh ctx, marks and subagents holding the same values", () => {
        const fresh = layoutInputs(
            { ...lead, role: { kind: "lead", runId: "r1" }, channelId: "c9", agentId: "a2" },
            [mark(3, "no: rm")],
            [sub("t1", "working"), sub("t2", "done")]
        );
        expect(fresh.key).toBe(base.key);
    });

    // each input the layout reads must lay the feed out again: a cut transcript's oldest prompt once kept Arc's brief
    // label because startMissing never reached the layout
    it.each<[string, Parameters<typeof layoutInputs>]>([
        ["the role", [{ role: { kind: "worker", leadRunId: "r1", taskId: "t" } }, [mark(3)], [sub("t1", "working")]]],
        [
            "the conductor binding",
            [{ ...lead, conductorOf: { effortId: "e", title: "T" } }, [mark(3)], [sub("t1", "working")]],
        ],
        ["the start going missing", [{ ...lead, startMissing: true }, [mark(3)], [sub("t1", "working")]]],
        ["a quick run", [{ ...lead, quickRunId: "q1" }, [mark(3)], [sub("t1", "working")]]],
        ["a mark moving", [lead, [mark(4)], [sub("t1", "working")]]],
        ["a subagent finishing", [lead, [mark(3)], [sub("t1", "done")]]],
    ])("changes its key on %s", (_, args) => {
        expect(layoutInputs(...args).key).not.toBe(base.key);
    });

    it("hands the layout the ctx fields it reads and only the running subagents", () => {
        const { opts } = layoutInputs({ ...lead, startMissing: true }, undefined, [
            sub("t1", "working"),
            sub("t2", "done"),
        ]);
        expect(opts.ctx).toEqual({
            role: lead.role,
            conductorOf: undefined,
            startMissing: true,
            quickRunId: undefined,
        });
        expect([...opts.runningSubagents!]).toEqual(["t1"]);
    });
});

describe("turn fold", () => {
    it.each([
        ["a turn mounting finished starts folded", { live: false, finishing: false }, true],
        ["a live turn is not settled", { live: true, finishing: false }, false],
        ["a turn that just finished under the feed draws open for a render", { live: false, finishing: true }, false],
    ])("%s", (_, turn, settled) => {
        expect(foldSettledAtMount(turn)).toBe(settled);
    });

    it.each([
        ["a settled finished turn is folded", { unfold: false, live: false, settled: true, toggled: false }, false],
        ["the reader's toggle opens it", { unfold: false, live: false, settled: true, toggled: true }, true],
        ["a find opens it", { unfold: true, live: false, settled: true, toggled: false }, true],
        ["a turn not yet settled draws open", { unfold: false, live: false, settled: false, toggled: false }, true],
        // an interrupted turn settles for a moment before its interruption lands; its tool calls must stay unfolded
        ["a live turn stays open once settled", { unfold: false, live: true, settled: true, toggled: false }, true],
    ])("%s", (_, turn, open) => {
        expect(foldOpen(turn)).toBe(open);
    });

    it.each([
        ["a live turn does not settle", { live: true, following: true }, false],
        ["a finished turn settles while the reader follows", { live: false, following: true }, true],
        // W3-9: the step the reader opened up the transcript closed under them and the view jumped
        ["a finished turn holds while the reader is up the transcript", { live: false, following: false }, false],
        ["a host with no reader state settles it at once", { live: false }, true],
    ])("%s", (_, turn, settles) => {
        expect(foldSettles(turn)).toBe(settles);
    });
});

describe("entryFades", () => {
    it("fades nothing on the feed's first render", () => {
        const pass = entryFades().pass(false);
        expect(pass.entering("m1")).toBe(false);
    });

    it("fades a row arriving after mount once, not when a turn redraws it", () => {
        const fades = entryFades();
        fades.pass(false).commit();
        const arrival = fades.pass(true);
        expect(arrival.entering("s4")).toBe(true);
        arrival.commit();
        // the turn finishing takes the stretch into its fold: the same row, drawn again
        expect(fades.pass(true).entering("s4")).toBe(false);
    });

    it("records nothing from a render React discards", () => {
        const fades = entryFades();
        fades.pass(true).entering("m2");
        expect(fades.pass(true).entering("m2")).toBe(true);
    });
});

describe("notification tones", () => {
    it.each([
        ["failed", "text-error"],
        ["completed", "text-success"],
        [undefined, "text-success"],
        ["stopped", "text-warning"],
        ["killed", "text-warning"],
        ["running", "text-warning"],
    ])("a task %s reads %s", (status, tone) => {
        expect(statusTone(status)).toBe(tone);
    });

    it.each([
        ["a running notice keeps its icon muted", "running", "running", { word: "text-warning" }],
        ["a completed one stays muted", "completed", "completed", {}],
        ["a free-text one stays muted", undefined, undefined, {}],
        ["a failure tones its icon and word", "failed", "failed", { icon: "text-error", word: "text-error" }],
        ["a stop tones its icon and word", "stopped", "stopped", { icon: "text-warning", word: "text-warning" }],
        ["a failure the summary already says tones only its icon", "failed", undefined, { icon: "text-error" }],
    ])("%s", (_, status, word, tones) => {
        expect(noticeTones(status, word)).toEqual({ icon: undefined, word: undefined, ...tones });
    });
});

describe("isJsonDocument", () => {
    it.each([
        ['{"goal": "ship it"}', true],
        ["[1, 2, 3]", true],
        ["[WIP] fix the fold", false],
        ["{ not json", false],
        ["plain prose", false],
    ])("%s reads as code: %s", (text, code) => {
        expect(isJsonDocument(text)).toBe(code);
    });
});
