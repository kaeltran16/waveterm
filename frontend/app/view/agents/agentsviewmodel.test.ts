import { describe, expect, it } from "vitest";
import {
    agentRunDone,
    agentStateLabel,
    agentVMFromInput,
    answerHint,
    applyAgentOrder,
    ASK_STALE_GRACE_MS,
    askingCount,
    askSentKey,
    buildAskAnswers,
    canSubmitAsk,
    conversationText,
    cycleId,
    deriveTerminalVMs,
    displayAgeMs,
    filterAgents,
    followGlides,
    formatAge,
    formatAgeShort,
    formatAgo,
    formatReset,
    formatTokens,
    glideStep,
    groupAgents,
    hasAnswerableAsk,
    isAskStale,
    isNearBottom,
    isQuiet,
    isRecentlyIdle,
    liveWindowAgents,
    matchesProjectFilter,
    mergeOrder,
    mergePendingLaunches,
    moveCursor,
    nextAskAfterAnswer,
    nextAskId,
    nextUnansweredQuestion,
    pendingToVM,
    projectOf,
    projectsFromAgents,
    providerPlanUsage,
    recentActions,
    sortAgents,
    STICK_THRESHOLD_PX,
    streamableTranscriptAgents,
    stuckAfterScroll,
    summarizeActions,
    toggleSelection,
    usageLevel,
    withAsk,
    withRunDone,
    withStartError,
    type AgentActionEntry,
    type AgentAskQuestion,
    type AgentEntry,
    type AgentVM,
    type LiveAgentInput,
    type PendingLaunch,
} from "./agentsviewmodel";

const mk = (id: string, state: AgentVM["state"], extra: Partial<AgentVM> = {}): AgentVM => ({
    id,
    name: id,
    task: "",
    state,
    ...extra,
});

describe("liveWindowAgents", () => {
    it("keeps active (asking/working) agents and drops idle ones (an idle agent's usage is a frozen snapshot)", () => {
        const agents = [mk("a", "asking"), mk("b", "working"), mk("c", "idle")];
        expect(liveWindowAgents(agents).map((a) => a.id)).toEqual(["a", "b"]);
    });
});

describe("sortAgents", () => {
    it("orders asking before working before idle", () => {
        const out = sortAgents([mk("a", "idle"), mk("b", "working"), mk("c", "asking")]);
        expect(out.map((a) => a.id)).toEqual(["c", "b", "a"]);
    });
    it("within asking, longest-blocked first", () => {
        const out = sortAgents([mk("a", "asking", { blockedMs: 60_000 }), mk("b", "asking", { blockedMs: 240_000 })]);
        expect(out.map((a) => a.id)).toEqual(["b", "a"]);
    });
    it("does not mutate the input array", () => {
        const input = [mk("a", "idle"), mk("b", "asking")];
        sortAgents(input);
        expect(input.map((a) => a.id)).toEqual(["a", "b"]);
    });
});

describe("isNearBottom", () => {
    it("true at the exact bottom", () => {
        expect(isNearBottom({ scrollTop: 800, scrollHeight: 1000, clientHeight: 200 })).toBe(true);
    });
    it("false when scrolled up beyond the threshold", () => {
        expect(isNearBottom({ scrollTop: 500, scrollHeight: 1000, clientHeight: 200 })).toBe(false);
    });
    it("true within the threshold of the bottom", () => {
        // distance = 1000 - 790 - 200 = 10 < 24
        expect(isNearBottom({ scrollTop: 790, scrollHeight: 1000, clientHeight: 200 })).toBe(true);
    });
    it("false exactly at the threshold distance (check is strict <)", () => {
        // distance = 1000 - 776 - 200 = 24, not < 24
        expect(isNearBottom({ scrollTop: 776, scrollHeight: 1000, clientHeight: 200 })).toBe(false);
    });
    it("respects an explicit threshold override", () => {
        // distance = 100; near at threshold 200, not near at threshold 50
        expect(isNearBottom({ scrollTop: 700, scrollHeight: 1000, clientHeight: 200 }, 200)).toBe(true);
        expect(isNearBottom({ scrollTop: 700, scrollHeight: 1000, clientHeight: 200 }, 50)).toBe(false);
    });
    it("exposes the default threshold used by the narration card", () => {
        expect(STICK_THRESHOLD_PX).toBe(24);
    });
});

describe("stuckAfterScroll", () => {
    // observed: the pin's own scroll event read after a row grew 26px released the tail, so a streaming feed stopped
    // following until the reader clicked Latest
    const s = (stuck: boolean, near: boolean, wentUp: boolean, resized = false, moved = true) => ({
        stuck,
        near,
        wentUp,
        resized,
        moved,
    });
    it("a stuck region scrolled down but left short of the bottom stays stuck", () => {
        expect(stuckAfterScroll(s(true, false, false))).toBe(true);
    });
    it("a scroll up past the threshold releases it", () => {
        expect(stuckAfterScroll(s(true, false, true))).toBe(false);
    });
    // observed: a new turn folding the one above moved scrollTop up by scroll anchoring, which read as the reader's
    it("a scroll up that came with the feed resizing is layout, and keeps it stuck", () => {
        expect(stuckAfterScroll(s(true, false, true, true))).toBe(true);
    });
    it("a released region sticks again only near the bottom", () => {
        expect(stuckAfterScroll(s(false, false, false))).toBe(false);
        expect(stuckAfterScroll(s(false, false, false, true))).toBe(false);
        expect(stuckAfterScroll(s(false, true, false))).toBe(true);
    });
    // observed: a remounted transcript revealed its restored cursor row at the end, released, and the mount pin's own
    // scroll event, which moved nothing, re-stuck it and dropped the cursor back to following
    it("a scroll event that moved nothing and resized nothing keeps a released region released", () => {
        expect(stuckAfterScroll(s(false, true, false, false, false))).toBe(false);
        expect(stuckAfterScroll(s(true, true, false, false, false))).toBe(true);
    });
    it("near the bottom it stays stuck even after a small scroll up", () => {
        expect(stuckAfterScroll(s(true, true, true))).toBe(true);
    });
});

describe("followGlides", () => {
    it("glides a gap within one viewport", () => {
        expect(followGlides(120, 600)).toBe(true);
        expect(followGlides(600, 600)).toBe(true);
    });
    it("jumps a gap longer than the viewport, and has nothing to glide at the bottom", () => {
        expect(followGlides(601, 600)).toBe(false);
        expect(followGlides(0, 600)).toBe(false);
    });
});

describe("glideStep", () => {
    const FRAME_60 = 1000 / 60;
    // the gap after each frame of a feed growing by `grow` px a frame, followed by glideStep
    const follow = (gap: number, frames: number, dt: number, grow = 0) => {
        const gaps: number[] = [];
        for (let i = 0; i < frames; i++) {
            gap += grow;
            gap -= glideStep(gap, dt);
            gaps.push(gap);
        }
        return gaps;
    };
    it("glides rather than jumps: one frame closes part of the gap", () => {
        const moved = glideStep(600, FRAME_60);
        expect(moved).toBeGreaterThan(0);
        expect(moved).toBeLessThan(300);
    });
    it("lands a one-viewport gap within 400 ms at 60 Hz, never past the end", () => {
        const gaps = follow(600, Math.ceil(400 / FRAME_60), FRAME_60);
        expect(gaps.at(-1)).toBe(0);
        expect(Math.min(...gaps)).toBe(0);
    });
    it("closes a gap of a pixel or less at once", () => {
        expect(glideStep(0.6, FRAME_60)).toBe(0.6);
    });
    it("moves the same over the same time at 120 Hz as at 60 Hz", () => {
        const at60 = follow(400, 6, FRAME_60).at(-1);
        const at120 = follow(400, 12, FRAME_60 / 2).at(-1);
        expect(Math.abs(at60 - at120)).toBeLessThan(2);
    });
    // observed: a row easing open at the tail re-pinned every frame, and the native smooth scroll each pin restarted
    // never got going, so the tail fell 300-600 px out of view until the growth stopped
    it("keeps up with a feed that grows every frame", () => {
        const gaps = follow(0, 60, FRAME_60, 20);
        expect(Math.max(...gaps)).toBeLessThan(100);
    });
});


describe("askingCount", () => {
    it("counts only asking agents", () => {
        expect(askingCount([mk("a", "asking"), mk("b", "working"), mk("c", "asking")])).toBe(2);
    });
    it("is zero when none are asking", () => {
        expect(askingCount([mk("a", "idle"), mk("b", "working")])).toBe(0);
    });
});

describe("groupAgents", () => {
    it("splits into asking/working/idle, each sorted", () => {
        const s = groupAgents([
            mk("a", "idle"),
            mk("b", "asking", { blockedMs: 1_000 }),
            mk("c", "working"),
            mk("d", "asking", { blockedMs: 9_000 }),
        ]);
        expect(s.asking.map((a) => a.id)).toEqual(["d", "b"]);
        expect(s.working.map((a) => a.id)).toEqual(["c"]);
        expect(s.idle.map((a) => a.id)).toEqual(["a"]);
    });
});

describe("formatAge", () => {
    it("under a minute is 'just now'", () => {
        expect(formatAge(5_000)).toBe("just now");
        expect(formatAge(undefined)).toBe("just now");
    });
    it("minutes then hours", () => {
        expect(formatAge(240_000)).toBe("4m");
        expect(formatAge(7_200_000)).toBe("2h");
    });
    it("rolls over to days past 24h rather than counting hours forever", () => {
        // a record last touched 8 days ago read as "192h"
        expect(formatAge(86_400_000)).toBe("1d");
        expect(formatAge(8 * 86_400_000)).toBe("8d");
    });
    it("keeps hours right up to the boundary", () => {
        expect(formatAge(23 * 3_600_000)).toBe("23h");
    });
});

describe("formatAgeShort", () => {
    it("reads under a minute as '<1m' and otherwise as formatAge", () => {
        expect(formatAgeShort(5_000)).toBe("<1m");
        expect(formatAgeShort(undefined)).toBe("<1m");
        expect(formatAgeShort(240_000)).toBe("4m");
    });
});

describe("displayAgeMs", () => {
    it("reads blockedMs for an asking agent — the bug was rendering activeMs, which is undefined there", () => {
        // withAsk clears activeMs and sets blockedMs, so an activeMs reader showed "just now" forever
        const a = mk("a", "asking", { blockedMs: 25 * 60_000, activeMs: undefined });
        expect(displayAgeMs(a)).toBe(25 * 60_000);
        expect(formatAge(displayAgeMs(a))).toBe("25m");
    });
    it("reads activeMs for a working agent", () => {
        expect(displayAgeMs(mk("a", "working", { activeMs: 240_000 }))).toBe(240_000);
    });
    it("derives an idle agent's age from idleSince, which is a stamp rather than a duration", () => {
        const a = mk("a", "idle", { idleSince: 1_000_000 - 7_200_000 });
        expect(formatAge(displayAgeMs(a, 1_000_000))).toBe("2h");
    });
    it("falls back to no age for idle when the caller has no clock", () => {
        expect(displayAgeMs(mk("a", "idle", { idleSince: 1 }))).toBeUndefined();
    });
    it("stays undefined when the state's own field is absent, rather than borrowing another state's", () => {
        expect(displayAgeMs(mk("a", "asking", { activeMs: 999_000 }))).toBeUndefined();
    });
});

describe("agentVMFromInput", () => {
    const NOW = 1_000_000;

    it("carries a worker's parent tab and stopped flag", () => {
        const vm = agentVMFromInput(
            { id: "tab-w", name: "x", status: "idle", parentTabId: "tab-p", stopped: true },
            NOW
        );
        expect(vm).toMatchObject({ parentTabId: "tab-p", stopped: true });
    });

    it("reads the initiative a worker was started for off its oref", () => {
        const of = (initiativeORef?: string) =>
            agentVMFromInput({ id: "tab-w", name: "x", status: "idle", initiativeORef }, NOW).initiativeId;
        expect([of("effort:e1"), of()]).toEqual(["e1", undefined]);
    });

    it("carries the reported model provider", () => {
        const vm = agentVMFromInput({ id: "t", name: "x", status: "idle", agent: "pi", provider: "anthropic" }, NOW);
        expect(vm.provider).toBe("anthropic");
    });

    it("reads the linked initiative's id off its oref", () => {
        const vm = agentVMFromInput({ id: "tab-9", name: "x", status: "idle", effortORef: "effort:e1" }, NOW);
        expect(vm.effortId).toBe("e1");
        expect(agentVMFromInput({ id: "tab-9", name: "x", status: "idle" }, NOW).effortId).toBeUndefined();
    });

    it("maps a working row: status->working, model label, activeMs from ts", () => {
        const input: LiveAgentInput = {
            id: "tab-1",
            name: "waveterm",
            status: "working",
            detail: "go test ./pkg/wconfig/…",
            model: "claude-sonnet-4-6",
            ts: NOW - 120_000,
            transcriptPath: "/p/t.jsonl",
        };
        expect(agentVMFromInput(input, NOW)).toEqual({
            id: "tab-1",
            name: "waveterm",
            task: "",
            state: "working",
            model: "sonnet",
            activity: "go test ./pkg/wconfig/…",
            activeMs: 120_000,
            transcriptPath: "/p/t.jsonl",
        });
    });

    it("maps a waiting row to working, not asking (asking comes only from agent:ask via withAsk)", () => {
        const input: LiveAgentInput = {
            id: "tab-2",
            name: "loom",
            status: "waiting",
            model: "claude-opus-4-8",
            ts: NOW - 240_000,
        };
        const vm = agentVMFromInput(input, NOW);
        expect(vm.state).toBe("working");
        expect(vm.activeMs).toBe(240_000);
        expect(vm.blockedMs).toBeUndefined();
        expect(vm.model).toBe("opus");
    });

    it("carries the agent identity through to the vm (drives projector selection)", () => {
        const vm = agentVMFromInput({ id: "tab-c", name: "siem", status: "working", agent: "codex", ts: NOW }, NOW);
        expect(vm.agent).toBe("codex");
    });

    it("maps anything else to idle, with no age field, and tolerates a missing ts", () => {
        const vm = agentVMFromInput(
            { id: "tab-3", name: "obsidian", status: "idle", detail: "stopped without asking" },
            NOW
        );
        expect(vm.state).toBe("idle");
        expect(vm.activeMs).toBeUndefined();
        expect(vm.blockedMs).toBeUndefined();
        expect(vm.activity).toBe("stopped without asking");
        expect(vm.model).toBe("");
        expect(vm.idleSince).toBeUndefined();
    });

    it("stamps idleSince from ts for an idle row", () => {
        const vm = agentVMFromInput({ id: "tab-3", name: "obsidian", status: "idle", ts: NOW - 30_000 }, NOW);
        expect(vm.idleSince).toBe(NOW - 30_000);
    });

    it("carries the terminal blockId", () => {
        const vm = agentVMFromInput({ id: "tab-1", name: "x", status: "working", blockId: "uuid-1" }, NOW);
        expect(vm.blockId).toBe("uuid-1");
    });

    it("carries the launch project name through to the vm (so grouping uses it, not the lossy transcript-path derivation)", () => {
        const vm = agentVMFromInput(
            { id: "tab-w", name: "waveterm", status: "working", project: "waveterm", ts: NOW },
            NOW
        );
        expect(vm.project).toBe("waveterm");
    });

    it("marks a waiting or idle row as at its prompt, and a working one not", () => {
        expect(agentVMFromInput({ id: "t", name: "a", status: "waiting", ts: 1000 }, 2000).atPrompt).toBe(true);
        expect(agentVMFromInput({ id: "t", name: "a", status: "idle", ts: 1000 }, 2000).atPrompt).toBe(true);
        expect(agentVMFromInput({ id: "t", name: "a", status: "working", ts: 1000 }, 2000).atPrompt).toBeUndefined();
    });
});

describe("agentVMFromInput status mapping", () => {
    it("maps backend 'waiting' (a Notification nudge) to working, not asking", () => {
        const vm = agentVMFromInput({ id: "t1", name: "a", status: "waiting", ts: 1000 }, 5000);
        expect(vm.state).toBe("working");
        expect(vm.activeMs).toBe(4000);
        expect(vm.blockedMs).toBeUndefined();
    });
    it("maps backend 'asking' (a pending AskUserQuestion) straight to asking, with blockedMs (not idleSince)", () => {
        const vm = agentVMFromInput({ id: "t1", name: "a", status: "asking", ts: 1000 }, 5000);
        expect(vm.state).toBe("asking");
        expect(vm.blockedMs).toBe(4000);
        expect(vm.activeMs).toBeUndefined();
        expect(vm.idleSince).toBeUndefined();
    });
    it("maps 'working' to working and 'idle' to idle", () => {
        expect(agentVMFromInput({ id: "t", name: "a", status: "working", ts: 1000 }, 2000).state).toBe("working");
        expect(agentVMFromInput({ id: "t", name: "a", status: "idle", ts: 1000 }, 2000).state).toBe("idle");
    });
});

describe("withAsk", () => {
    const NOW = 1_000_000;
    const baseWorking = (): AgentVM => ({
        id: "tab-1",
        name: "waveterm",
        task: "",
        state: "working",
        activity: "go test ./…",
        activeMs: 5_000,
    });

    it("flips a working agent to asking, clears activeMs, sets blockedMs from ts, maps questions", () => {
        const ask: AgentAskData = {
            oref: "block:abc",
            askid: "ask-1",
            questions: [
                {
                    question: "Guard the nil case?",
                    header: "Safety",
                    multiselect: false,
                    options: [{ label: "Yes" }, { label: "No", description: "risky" }],
                },
            ],
            ts: NOW - 60_000,
        };
        const vm = withAsk(baseWorking(), ask, NOW);
        expect(vm.state).toBe("asking");
        expect(vm.blockedMs).toBe(60_000);
        expect(vm.activeMs).toBeUndefined();
        expect(vm.ask?.askId).toBe("ask-1");
        expect(vm.ask?.questions).toHaveLength(1);
        expect(vm.ask?.questions[0].question).toBe("Guard the nil case?");
        expect(vm.ask?.questions[0].header).toBe("Safety");
        // multiselect (lowercase Go json tag) maps to multiSelect (camelCase)
        expect(vm.ask?.questions[0].multiSelect).toBe(false);
        expect(vm.ask?.questions[0].options).toEqual([
            { label: "Yes", description: undefined },
            { label: "No", description: "risky" },
        ]);
    });

    it("carries an empty questions array when questions is absent", () => {
        const ask: AgentAskData = { oref: "block:abc", askid: "ask-2", ts: NOW - 10_000 };
        const vm = withAsk(baseWorking(), ask, NOW);
        expect(vm.state).toBe("asking");
        expect(vm.ask?.questions).toEqual([]);
    });

    it("returns the vm unchanged when ask is null or cleared", () => {
        expect(withAsk(baseWorking(), null, NOW)).toEqual(baseWorking());
        const cleared: AgentAskData = { oref: "block:abc", askid: "ask-1", cleared: true };
        expect(withAsk(baseWorking(), cleared, NOW)).toEqual(baseWorking());
    });

    it("carries why an ask came back onto the card", () => {
        const vm = withAsk(
            { id: "t1", name: "loom", task: "", state: "working" } as AgentVM,
            {
                oref: "block:b1",
                askid: "a1",
                questions: [],
                ts: 1_000,
                note: "answer was sent but never confirmed",
            } as AgentAskData,
            2_000
        );
        expect(vm.ask?.note).toBe("answer was sent but never confirmed");
    });
});

describe("buildAskAnswers", () => {
    const q = (multiSelect = false): AgentAskQuestion => ({
        question: "q",
        multiSelect,
        options: [{ label: "a" }, { label: "b" }, { label: "c" }],
    });

    it("emits one answer item per question, indexes sorted ascending", () => {
        const questions = [q(false), q(true)];
        const selections = { 0: new Set([1]), 1: new Set([2, 0]) };
        expect(buildAskAnswers(questions, selections)).toEqual([{ selectedindexes: [1] }, { selectedindexes: [0, 2] }]);
    });

    it("emits empty indexes for an unanswered question", () => {
        expect(buildAskAnswers([q()], {})).toEqual([{ selectedindexes: [] }]);
    });

    it("emits text over selection when a question has free text", () => {
        const questions = [q(), q()];
        const selections = { 0: new Set([1]) };
        const texts = { 1: "  custom answer " };
        expect(buildAskAnswers(questions, selections, texts)).toEqual([
            { selectedindexes: [1] },
            { text: "custom answer" }, // trimmed
        ]);
    });
});

describe("canSubmitAsk", () => {
    const q = (): AgentAskQuestion => ({ question: "q", options: [{ label: "a" }] });

    it("true only when every question has at least one selection", () => {
        expect(canSubmitAsk([q(), q()], { 0: new Set([0]), 1: new Set([0]) })).toBe(true);
        expect(canSubmitAsk([q(), q()], { 0: new Set([0]) })).toBe(false);
        expect(canSubmitAsk([], {})).toBe(false);
    });

    it("accepts a text-only answer and rejects a blank question", () => {
        const questions = [q(), q()];
        expect(canSubmitAsk(questions, { 0: new Set([0]) }, { 1: "typed" })).toBe(true);
        expect(canSubmitAsk(questions, { 0: new Set([0]) }, { 1: "   " })).toBe(false);
    });
});

describe("hasAnswerableAsk", () => {
    it("true when the ask carries at least one question", () => {
        expect(
            hasAnswerableAsk(mk("a", "asking", { ask: { questions: [{ question: "q", options: [{ label: "a" }] }] } }))
        ).toBe(true);
    });
    it("false for an asking agent with no structured ask (plain-text question)", () => {
        expect(hasAnswerableAsk(mk("a", "asking"))).toBe(false);
    });
    it("false when the ask exists but has zero questions", () => {
        expect(hasAnswerableAsk(mk("a", "asking", { ask: { questions: [] } }))).toBe(false);
    });
    it("false for working and idle agents", () => {
        expect(hasAnswerableAsk(mk("a", "working"))).toBe(false);
        expect(hasAnswerableAsk(mk("a", "idle"))).toBe(false);
    });
});

describe("askSentKey", () => {
    it("returns the ask's askId as the answered-ask identity", () => {
        const a = mk("agent-1", "asking", {
            ask: { questions: [{ question: "Q?" }], askId: "ask-1", oref: "block:abc" },
        });
        expect(askSentKey(a)).toBe("ask-1");
    });
    it("distinguishes two successive asks from the same agent (same id, new askId)", () => {
        const ask1 = mk("agent-1", "asking", { ask: { questions: [], askId: "ask-1", oref: "block:abc" } });
        const ask2 = mk("agent-1", "asking", { ask: { questions: [], askId: "ask-2", oref: "block:abc" } });
        expect(askSentKey(ask1)).not.toBe(askSentKey(ask2));
    });
    it("is NOT the block oref (oref is reused across asks)", () => {
        const a = mk("agent-1", "asking", { ask: { questions: [], askId: "ask-1", oref: "block:abc" } });
        expect(askSentKey(a)).not.toBe("block:abc");
    });
    it("is undefined when the agent has no ask", () => {
        expect(askSentKey(mk("agent-1", "working"))).toBeUndefined();
    });
});

describe("isQuiet", () => {
    it("true past the threshold, false within it or when activity is unknown", () => {
        expect(isQuiet(1_000, 1_000 + 46_000)).toBe(true);
        expect(isQuiet(1_000, 1_000 + 10_000)).toBe(false);
        expect(isQuiet(undefined, 99_999)).toBe(false);
    });
});

describe("isRecentlyIdle", () => {
    const NOW = 1_000_000;

    it("true for an idle agent within the grace window", () => {
        expect(isRecentlyIdle(mk("a", "idle", { idleSince: NOW - 60_000 }), NOW)).toBe(true);
    });
    it("false once past the grace window", () => {
        expect(isRecentlyIdle(mk("a", "idle", { idleSince: NOW - 360_000 }), NOW)).toBe(false);
    });
    it("false for non-idle agents regardless of idleSince", () => {
        expect(isRecentlyIdle(mk("a", "working", { idleSince: NOW }), NOW)).toBe(false);
        expect(isRecentlyIdle(mk("a", "asking", { idleSince: NOW }), NOW)).toBe(false);
    });
    it("false when idleSince is missing", () => {
        expect(isRecentlyIdle(mk("a", "idle"), NOW)).toBe(false);
    });
    it("honors a custom grace window (boundary exclusive)", () => {
        expect(isRecentlyIdle(mk("a", "idle", { idleSince: NOW - 1_000 }), NOW, 1_000)).toBe(false);
        expect(isRecentlyIdle(mk("a", "idle", { idleSince: NOW - 999 }), NOW, 1_000)).toBe(true);
    });
});

describe("streamableTranscriptAgents", () => {
    const NOW = 1_000_000;

    const PAST_GRACE = NOW - 360_000;
    const none = { shellTasks: {}, subagents: {}, tiled: new Set<string>() };
    const ids = (agents: AgentVM[], opts: Parameters<typeof streamableTranscriptAgents>[2] = none) =>
        streamableTranscriptAgents(agents, NOW, opts).map((a) => a.id);

    it("streams asking, working and recently idle agents in roster order", () => {
        const agents = [
            mk("recent", "idle", { transcriptPath: "/r.jsonl", idleSince: NOW - 30_000 }),
            mk("asking", "asking", { transcriptPath: "/a.jsonl" }),
            mk("working", "working", { transcriptPath: "/w.jsonl" }),
        ];
        expect(ids(agents)).toEqual(["recent", "asking", "working"]);
    });
    it("streams the focused idle agent", () => {
        const agents = [mk("old", "idle", { transcriptPath: "/o.jsonl", idleSince: PAST_GRACE })];
        expect(ids(agents, { ...none, focusId: "old" })).toEqual(["old"]);
    });
    it("skips a focused terminal", () => {
        const agents = [mk("t", "idle", { kind: "terminal", transcriptPath: "/t.jsonl" })];
        expect(ids(agents, { ...none, focusId: "t" })).toEqual([]);
    });
    it("keeps a standing-by agent past grace", () => {
        const agents = [
            mk("shell", "idle", { transcriptPath: "/s.jsonl", idleSince: PAST_GRACE }),
            mk("sub", "idle", { transcriptPath: "/b.jsonl", idleSince: PAST_GRACE }),
        ];
        const opts = {
            ...none,
            shellTasks: { shell: [{ id: "t1", kind: "shell" as const, description: "server" }] },
            subagents: { sub: [{ id: "s1", type: "general", state: "working" as const, background: true }] },
        };
        expect(ids(agents, opts)).toEqual(["shell", "sub"]);
    });
    it("keeps an agent with a Cockpit tile past grace", () => {
        const agents = [
            mk("tile", "idle", { transcriptPath: "/t.jsonl", idleSince: PAST_GRACE }),
            mk("line", "idle", { transcriptPath: "/l.jsonl", idleSince: PAST_GRACE }),
        ];
        expect(ids(agents, { ...none, tiled: new Set(["tile"]) })).toEqual(["tile"]);
    });
    it("drops an idle agent past grace that is not focused", () => {
        const agents = [
            mk("old", "idle", { transcriptPath: "/o.jsonl", idleSince: PAST_GRACE }),
            mk("other", "working", { transcriptPath: "/w.jsonl" }),
        ];
        expect(ids(agents, { ...none, focusId: "other" })).toEqual(["other"]);
    });
    it("skips agents with no transcript", () => {
        const agents = [mk("working", "working"), mk("focused", "idle")];
        expect(ids(agents, { ...none, focusId: "focused" })).toEqual([]);
    });
});

describe("isAskStale", () => {
    it("stale when a materially newer working status shows the agent resumed", () => {
        expect(isAskStale(1_000, 5_000, "working")).toBe(true);
    });
    it("not stale on a sub-second working update: the pi status reporter's message_end + tool_execution_start RPCs race the ask mirror RPC, so a same-instant newer status must not kill a just-rendered card", () => {
        expect(isAskStale(1_000, 1_500, "working")).toBe(false);
    });
    it("not stale on a newer idle status: the pi prose bridge raises its ask at agent_settled, the same moment the status reporter emits settle-idle, so a same-tick idle must not kill the card", () => {
        expect(isAskStale(1_000, 1_010, "idle")).toBe(false);
        expect(isAskStale(1_000, 2_000, "idle")).toBe(false);
        expect(isAskStale(1_000, 5_000, "idle")).toBe(false);
    });
    it("needs more than the grace: exactly ASK_STALE_GRACE_MS newer is not stale", () => {
        expect(isAskStale(1_000, 1_000 + ASK_STALE_GRACE_MS, "working")).toBe(false);
        expect(isAskStale(1_000, 1_000 + ASK_STALE_GRACE_MS + 1, "working")).toBe(true);
    });
    it("not stale while waiting, when status is not newer, or when a ts is missing", () => {
        expect(isAskStale(1_000, 2_000, "waiting")).toBe(false);
        expect(isAskStale(1_000, 1_000, "working")).toBe(false);
        expect(isAskStale(1_000, 500, "working")).toBe(false);
        expect(isAskStale(undefined, 2_000, "working")).toBe(false);
        expect(isAskStale(1_000, undefined, "working")).toBe(false);
    });
});

describe("mergeOrder", () => {
    it("seeds from ids when prev is empty", () => {
        expect(mergeOrder([], ["a", "b"])).toEqual(["a", "b"]);
    });
    it("keeps existing slots even when ids reorders them (the anchor)", () => {
        // 'a' jumped to the front of ids (e.g. it started asking) — it must NOT move slot
        expect(mergeOrder(["a", "b", "c"], ["b", "a", "c"])).toEqual(["a", "b", "c"]);
    });
    it("appends genuinely-new ids after the kept ones", () => {
        expect(mergeOrder(["a", "b"], ["a", "b", "c"])).toEqual(["a", "b", "c"]);
    });
    it("drops ids no longer present", () => {
        expect(mergeOrder(["a", "b", "c"], ["a", "c"])).toEqual(["a", "c"]);
    });
    it("is a no-op when the set is unchanged", () => {
        expect(mergeOrder(["a", "b"], ["a", "b"])).toEqual(["a", "b"]);
    });
});

describe("applyAgentOrder", () => {
    it("renders current agents even when stored order is empty or stale", () => {
        const active = [mk("a", "working"), mk("b", "asking")];

        expect(applyAgentOrder([], active).map((a) => a.id)).toEqual(["a", "b"]);
        expect(applyAgentOrder(["missing"], active).map((a) => a.id)).toEqual(["a", "b"]);
    });

    it("preserves stored order for ids that still exist", () => {
        const active = [mk("a", "working"), mk("b", "asking"), mk("c", "working")];

        expect(applyAgentOrder(["b"], active).map((a) => a.id)).toEqual(["b", "a", "c"]);
    });
});

describe("nextAskId", () => {
    it("returns the first when current is undefined", () => {
        expect(nextAskId(["x", "y", "z"], undefined)).toBe("x");
    });
    it("advances to the id after current", () => {
        expect(nextAskId(["x", "y", "z"], "x")).toBe("y");
    });
    it("wraps from the last back to the first", () => {
        expect(nextAskId(["x", "y", "z"], "z")).toBe("x");
    });
    it("returns the first when current is no longer present", () => {
        expect(nextAskId(["x", "y", "z"], "gone")).toBe("x");
    });
    it("returns undefined for an empty list", () => {
        expect(nextAskId([], "x")).toBeUndefined();
    });
    it("wraps to itself for a single ask (last one stays put on submit — T2)", () => {
        expect(nextAskId(["only"], "only")).toBe("only");
    });
});

describe("nextAskAfterAnswer", () => {
    const ask = (id: string, project: string, since: number) =>
        ({ id, name: id, task: "", state: "asking", project, blockedSince: since }) as unknown as AgentVM;

    it("moves to the next ask in the project the grid is scoped to, skipping one elsewhere", () => {
        const agents = [ask("a", "P", 1), ask("b", "Q", 2), ask("c", "P", 3)];
        expect(nextAskAfterAnswer(agents, "P", "a")).toBe("c");
        expect(nextAskAfterAnswer(agents, "all", "a")).toBe("b");
    });
});

describe("usageLevel", () => {
    it("bands by threshold (boundaries inclusive toward ok/warn)", () => {
        expect(usageLevel(0)).toBe("ok");
        expect(usageLevel(60)).toBe("ok");
        expect(usageLevel(60.1)).toBe("warn");
        expect(usageLevel(85)).toBe("warn");
        expect(usageLevel(85.1)).toBe("hot");
        expect(usageLevel(100)).toBe("hot");
    });
});

describe("formatTokens", () => {
    it("formats by magnitude", () => {
        expect(formatTokens(512)).toBe("512");
        expect(formatTokens(38_000)).toBe("38k");
        expect(formatTokens(142_000)).toBe("142k");
        expect(formatTokens(2_100_000)).toBe("2.1M");
        expect(formatTokens(1_000_000)).toBe("1.0M");
    });
});

describe("formatReset", () => {
    const NOW = 1_000_000_000_000; // ms
    const inMins = (m: number) => Math.floor(NOW / 1000) + m * 60;

    it("'now' at or past the reset", () => {
        expect(formatReset(Math.floor(NOW / 1000), NOW)).toBe("now");
        expect(formatReset(Math.floor(NOW / 1000) - 60, NOW)).toBe("now");
    });
    it("minutes under an hour", () => {
        expect(formatReset(inMins(44), NOW)).toBe("44m");
    });
    it("hours and minutes past an hour", () => {
        expect(formatReset(inMins(131), NOW)).toBe("2h 11m");
        expect(formatReset(inMins(23 * 60 + 59), NOW)).toBe("23h 59m");
    });
    it("days and hours from a day out", () => {
        expect(formatReset(inMins(24 * 60), NOW)).toBe("1d 0h");
        expect(formatReset(inMins(85 * 60 + 57), NOW)).toBe("3d 13h");
    });
});

describe("providerPlanUsage", () => {
    const claude = mk("c", "working", { agent: "claude", usage: { fivehourpct: 42, weekpct: 78 } });
    const codex = mk("x", "working", { agent: "codex", usage: { fivehourpct: 17, weekpct: 57 } });

    it("returns one row per provider, claude before codex", () => {
        const rows = providerPlanUsage([codex, claude]);
        expect(rows.map((r) => r.provider)).toEqual(["claude", "codex"]);
        expect(rows[0].usage.fivehourpct).toBe(42);
        expect(rows[1].usage.weekpct).toBe(57);
    });

    it("returns a row per same-provider agent (no dedup), preserving input order", () => {
        const other = mk("c2", "idle", { agent: "claude", usage: { fivehourpct: 5, weekpct: 5 } });
        const rows = providerPlanUsage([claude, other]);
        expect(rows.map((r) => r.agentId)).toEqual(["c", "c2"]);
        expect(rows[0].usage.fivehourpct).toBe(42);
    });

    it("excludes agents with no rate-limit data (context-only or none)", () => {
        const ctxOnly = mk("k", "working", { agent: "codex", usage: { contextpct: 80 } });
        const bare = mk("b", "working", { agent: "claude" });
        expect(providerPlanUsage([ctxOnly, bare])).toEqual([]);
    });

    it("defaults a missing provider label to claude", () => {
        const rows = providerPlanUsage([mk("u", "working", { usage: { weekpct: 30 } })]);
        expect(rows[0].provider).toBe("claude");
    });

    // pi reports the windows of whichever upstream account served it, so two pi sessions on two plans
    // must not share one "pi" window
    it("keys a pi row by its reported provider, and only pi's", () => {
        const usage = { fivehourpct: 10 };
        const rows = providerPlanUsage([
            mk("p1", "working", { agent: "pi", provider: "anthropic", usage }),
            mk("p2", "working", { agent: "pi", provider: "openai-codex", usage }),
            mk("p3", "working", { agent: "pi", usage }),
            mk("c", "working", { agent: "claude", provider: "anthropic", usage }),
        ]);
        expect(rows.map((r) => [r.agentId, r.provider])).toEqual([
            ["c", "claude"],
            ["p1", "pi:anthropic"],
            ["p2", "pi:openai-codex"],
            ["p3", "pi"],
        ]);
    });

    it("sorts other providers after codex", () => {
        const claude = mk("c", "working", { agent: "claude", usage: { fivehourpct: 10, weekpct: 10 } });
        const codex = mk("x", "working", { agent: "codex", usage: { fivehourpct: 10, weekpct: 10 } });
        const pi = mk("p", "working", { agent: "pi", usage: { fivehourpct: 10, weekpct: 10 } });
        const rows = providerPlanUsage([pi, claude, codex]);
        expect(rows.map((r) => r.provider)).toEqual(["claude", "codex", "pi"]);
    });
});

describe("providerPlanUsage (no dedup)", () => {
    const mk = (id: string, agent: string, five: number): AgentVM => ({
        id,
        name: id,
        task: "",
        state: "working",
        agent,
        usage: { fivehourpct: five },
    });
    it("returns a row per agent with rate data (does not collapse same-provider agents)", () => {
        const rows = providerPlanUsage([mk("a", "claude", 10), mk("b", "claude", 20), mk("c", "codex", 30)]);
        expect(rows.map((r) => r.agentId)).toEqual(["a", "b", "c"]);
        expect(rows.map((r) => r.provider)).toEqual(["claude", "claude", "codex"]);
    });
    it("skips agents without rate data and sorts claude before codex", () => {
        const noRate: AgentVM = { id: "z", name: "z", task: "", state: "idle", agent: "claude" };
        const rows = providerPlanUsage([mk("c", "codex", 30), noRate, mk("a", "claude", 10)]);
        expect(rows.map((r) => r.agentId)).toEqual(["a", "c"]);
    });
});

describe("recentActions", () => {
    const entries: AgentEntry[] = [
        { kind: "action", verb: "read", target: "a" },
        { kind: "message", text: "m" },
        { kind: "action", verb: "edited", target: "b" },
        { kind: "action", verb: "ran", target: "test", outcome: "ok" },
    ];
    it("returns only actions, oldest-first, capped to max", () => {
        expect(recentActions(entries, 2)).toEqual([
            { kind: "action", verb: "edited", target: "b" },
            { kind: "action", verb: "ran", target: "test", outcome: "ok" },
        ]);
    });
    it("returns all actions when max exceeds the count", () => {
        expect(recentActions(entries, 10)).toHaveLength(3);
    });
    it("returns an empty array when there are no actions", () => {
        expect(recentActions([{ kind: "message", text: "x" }], 3)).toEqual([]);
    });
});

describe("moveCursor", () => {
    const ids = ["a", "b", "c"];
    it("moves by one and clamps at both ends (no wrap)", () => {
        expect(moveCursor(ids, "a", 1)).toBe("b");
        expect(moveCursor(ids, "b", -1)).toBe("a");
        expect(moveCursor(ids, "c", 1)).toBe("c");
        expect(moveCursor(ids, "a", -1)).toBe("a");
    });
    it("starts at the first id when current is absent or unknown", () => {
        expect(moveCursor(ids, undefined, 1)).toBe("a");
        expect(moveCursor(ids, "zzz", -1)).toBe("a");
        expect(moveCursor(ids, "zzz", 2)).toBe("a");
        expect(moveCursor(ids, undefined, 2)).toBe("a");
    });
    it("is undefined for an empty list", () => {
        expect(moveCursor([], "a", 1)).toBeUndefined();
    });
});

describe("cycleId", () => {
    it("wraps forward past the end and starts at 0 when current is unknown", () => {
        expect(cycleId(["a", "b", "c"], "c", 1)).toBe("a");
        expect(cycleId(["a", "b", "c"], undefined, 1)).toBe("a");
        expect(cycleId(["a", "b", "c"], "a", 1)).toBe("b");
    });
    it("wraps backward and returns undefined for empty", () => {
        expect(cycleId(["a", "b", "c"], "a", -1)).toBe("c");
        expect(cycleId([], "a", 1)).toBeUndefined();
    });
    it("starts at the first id backward too when current is unknown", () => {
        expect(cycleId(["a", "b", "c"], "gone", -1)).toBe("a");
        expect(cycleId(["a", "b", "c"], undefined, -1)).toBe("a");
    });
});

describe("summarizeActions", () => {
    const actions: AgentActionEntry[] = [
        { kind: "action", verb: "read", target: "a" },
        { kind: "action", verb: "grep", target: "b" },
        { kind: "action", verb: "read", target: "c" },
        { kind: "action", verb: "read", target: "d" },
        { kind: "action", verb: "edit", target: "e" },
    ];

    it("counts verbs ordered by count desc then first appearance", () => {
        const s = summarizeActions(actions);
        expect(s.total).toBe(5);
        expect(s.byVerb).toEqual([
            { verb: "read", count: 3 },
            { verb: "grep", count: 1 },
            { verb: "edit", count: 1 },
        ]);
    });

    it("aggregates outcome as ok when nothing failed", () => {
        expect(summarizeActions(actions).outcome).toBe("ok");
    });

    it("aggregates outcome as fail when any action failed", () => {
        const withFail: AgentActionEntry[] = [
            { kind: "action", verb: "read", target: "a", outcome: "ok" },
            { kind: "action", verb: "edit", target: "b", outcome: "fail" },
        ];
        expect(summarizeActions(withFail).outcome).toBe("fail");
    });

    it("counts failed actions", () => {
        expect(summarizeActions(actions).failed).toBe(0);
        const mixed: AgentActionEntry[] = [
            { kind: "action", verb: "ran", target: "a", outcome: "fail" },
            { kind: "action", verb: "read", target: "b", outcome: "ok" },
            { kind: "action", verb: "ran", target: "c", outcome: "fail" },
        ];
        expect(summarizeActions(mixed).failed).toBe(2);
        const allFailed: AgentActionEntry[] = [
            { kind: "action", verb: "ran", target: "a", outcome: "fail" },
            { kind: "action", verb: "ran", target: "b", outcome: "fail" },
        ];
        expect(summarizeActions(allFailed).failed).toBe(2);
    });
});

describe("toggleSelection", () => {
    it("single-select replaces the prior choice for that question", () => {
        const out = toggleSelection({ 0: new Set([1]) }, 0, 2, false);
        expect([...out[0]]).toEqual([2]);
    });
    it("multi-select adds then removes on repeat", () => {
        const added = toggleSelection({}, 0, 1, true);
        expect([...added[0]]).toEqual([1]);
        const removed = toggleSelection(added, 0, 1, true);
        expect([...removed[0]]).toEqual([]);
    });
    it("does not mutate the previous selections", () => {
        const prev = { 0: new Set([1]) };
        toggleSelection(prev, 0, 2, false);
        expect([...prev[0]]).toEqual([1]);
    });
    it("keeps selections for other questions intact", () => {
        const out = toggleSelection({ 0: new Set([1]), 1: new Set([3]) }, 0, 2, false);
        expect([...out[1]]).toEqual([3]);
    });
});

describe("pendingToVM", () => {
    it("maps a pending launch to a booting working VM with age from now-ts", () => {
        const p: PendingLaunch = {
            tabId: "t1",
            blockId: "b1",
            name: "payments-api",
            project: "payments-api",
            ts: 1000,
        };
        expect(pendingToVM(p, 5000)).toMatchObject({
            id: "t1",
            name: "payments-api",
            task: "",
            state: "working",
            project: "payments-api",
            blockId: "b1",
            activeMs: 4000,
        });
    });

    it("marks booting", () => {
        const p: PendingLaunch = { tabId: "t1", blockId: "b1", name: "n", project: "p", ts: 0 };
        expect(pendingToVM(p, 1).booting).toBe(true);
    });

    it("pendingToVM carries the runtime", () => {
        const p: PendingLaunch = { tabId: "t1", blockId: "b1", name: "n", project: "p", ts: 0, runtime: "pi" };
        expect(pendingToVM(p, 0).agent).toBe("pi");
    });
});

describe("withStartError", () => {
    it("withStartError folds to idle with the error", () => {
        const booting = pendingToVM({ tabId: "t1", blockId: "b1", name: "n", project: "p", ts: 0 }, 0);
        const out = withStartError(booting, "remote connections are not supported");
        expect(out).toMatchObject({ id: "t1", state: "idle", startError: "remote connections are not supported" });
        expect(out.booting).toBe(false);
    });

    it("withStartError leaves an agent without error untouched", () => {
        const agent = mk("t1", "working");
        expect(withStartError(agent, undefined)).toBe(agent);
    });
});

describe("mergePendingLaunches", () => {
    const base: AgentVM[] = [{ id: "a", name: "loom", task: "", state: "working" }];

    it("appends a pending launch not present in the base roster", () => {
        const pending: PendingLaunch[] = [
            { tabId: "t1", blockId: "b1", name: "payments-api", project: "payments-api", ts: 0 },
        ];
        const out = mergePendingLaunches(base, pending, 1000);
        expect(out.map((a) => a.id)).toEqual(["a", "t1"]);
        expect(out[1].state).toBe("working");
    });

    it("drops a pending launch once its tabId exists in the base roster (supersede)", () => {
        const real: AgentVM[] = [{ id: "t1", name: "payments-api", task: "", state: "working" }];
        const pending: PendingLaunch[] = [
            { tabId: "t1", blockId: "b1", name: "payments-api", project: "payments-api", ts: 0 },
        ];
        const out = mergePendingLaunches(real, pending, 1000);
        expect(out).toHaveLength(1);
        expect(out[0].id).toBe("t1");
    });

    it("returns the base unchanged when there are no pending launches", () => {
        expect(mergePendingLaunches(base, [], 1000)).toHaveLength(1);
    });

    it("mergePendingLaunches overlays label and pinned", () => {
        const pending: PendingLaunch[] = [
            { tabId: "t1", blockId: "b1", name: "payments-api", project: "payments-api", ts: 0 },
            { tabId: "t2", blockId: "b2", name: "loom", project: "loom", ts: 0 },
        ];
        const out = mergePendingLaunches(base, pending, 1000, { t1: { label: "fix auth", pinned: true } });
        expect(out[1]).toMatchObject({ id: "t1", name: "fix auth", pinned: true, booting: true });
        expect(out[2].name).toBe("loom");
        expect(out[2].pinned).toBeFalsy();
    });

    it("mergePendingLaunches keeps the launch name for an empty label", () => {
        const pending: PendingLaunch[] = [
            { tabId: "t1", blockId: "b1", name: "payments-api", project: "payments-api", ts: 0 },
        ];
        const out = mergePendingLaunches(base, pending, 1000, { t1: { label: "", pinned: false } });
        expect(out[1].name).toBe("payments-api");
        expect(out[1].pinned).toBeFalsy();
    });
});

describe("deriveTerminalVMs", () => {
    type Row = { tabId: string; label: string; termBlockOref?: string; isAgentsTab?: boolean; agent?: string };
    const none = () => false;

    it("maps a plain terminal session (term block, no agent status) to a terminal VM", () => {
        const rows: Row[] = [{ tabId: "t1", label: "SIEM", termBlockOref: "block:b1" }];
        const out = deriveTerminalVMs(rows, none);
        expect(out).toHaveLength(1);
        expect(out[0]).toMatchObject({
            id: "t1",
            name: "SIEM",
            blockId: "b1",
            kind: "terminal",
            agent: "terminal",
            state: "idle",
        });
    });

    it("skips rows that have an agent status (those are real agents)", () => {
        const rows: Row[] = [{ tabId: "t1", label: "loom", termBlockOref: "block:b1" }];
        const out = deriveTerminalVMs(rows, (oref) => oref === "block:b1");
        expect(out).toHaveLength(0);
    });

    it("skips the Agents tab and rows with no term block", () => {
        const rows: Row[] = [
            { tabId: "agents", label: "Agents", termBlockOref: "block:ba", isAgentsTab: true },
            { tabId: "t2", label: "no-term" },
        ];
        expect(deriveTerminalVMs(rows, none)).toHaveLength(0);
    });

    it("skips agent-runtime sessions whose reporter hasn't fired yet (session:agent set, no status)", () => {
        const rows: Row[] = [{ tabId: "t1", label: "waveterm", termBlockOref: "block:b1", agent: "claude" }];
        expect(deriveTerminalVMs(rows, none)).toHaveLength(0);
    });

    it("still maps a real terminal session (no session:agent) to a terminal VM", () => {
        const rows: Row[] = [{ tabId: "t1", label: "waveterm", termBlockOref: "block:b1", agent: undefined }];
        expect(deriveTerminalVMs(rows, none)).toHaveLength(1);
    });

    it("numbers same-named terminals in list order, leaving the first and unique names bare", () => {
        const rows: Row[] = [
            { tabId: "t1", label: "waveterm", termBlockOref: "block:b1" },
            { tabId: "t2", label: "SIEM", termBlockOref: "block:b2" },
            { tabId: "t3", label: "waveterm", termBlockOref: "block:b3" },
            { tabId: "a1", label: "waveterm", termBlockOref: "block:ba", agent: "claude" },
            { tabId: "t4", label: "waveterm", termBlockOref: "block:b4" },
        ];
        expect(deriveTerminalVMs(rows, none).map((t) => t.name)).toEqual([
            "waveterm",
            "SIEM",
            "waveterm 2",
            "waveterm 3",
        ]);
    });

    it("tags a terminal with the registered project at its cwd, else its launch-time project", () => {
        const projects = { waveterm: { path: "C:\\Code\\WaveTerm\\" } };
        const rows = [
            { tabId: "t1", label: "a", termBlockOref: "block:b1", cwd: "c:/code/waveterm/pkg", projectLabel: "x" },
            { tabId: "t2", label: "b", termBlockOref: "block:b2", cwd: "C:/elsewhere", projectLabel: "siem" },
            { tabId: "t3", label: "c", termBlockOref: "block:b3", cwd: "C:/elsewhere" },
        ];
        expect(deriveTerminalVMs(rows, none, projects).map((t) => t.project)).toEqual(["waveterm", "siem", undefined]);
    });
});

describe("answerHint", () => {
    const q = (multiSelect = false, options = 2): AgentAskQuestion => ({
        question: "Q?",
        options: Array.from({ length: options }, (_, i) => ({ label: `o${i}` })),
        multiSelect,
    });
    const one = new Set([0]);
    // a digit marks and Enter sends, so the hint must name the Enter; a click on a single-select option still sends
    type Row = [string, AgentAskQuestion[], Record<number, Set<number>>, Record<number, string>, boolean, number, string];
    it.each<Row>([
        ["no questions", [], {}, {}, true, 0, ""],
        [
            "one question, nothing marked",
            [q()],
            {},
            {},
            true,
            0,
            "Press 1–2 to mark, then Enter to send, or click to answer",
        ],
        [
            "one question, more than nine options names 9",
            [q(false, 12)],
            {},
            {},
            true,
            0,
            "Press 1–9 to mark, then Enter to send, or click to answer",
        ],
        [
            "one question, one option names 1",
            [q(false, 1)],
            {},
            {},
            true,
            0,
            "Press 1 to mark, then Enter to send, or click to answer",
        ],
        ["one question, not numbered", [q()], {}, {}, false, 0, "Click to answer"],
        ["one multi-select, nothing marked", [q(true)], {}, {}, true, 0, "Press 1–2 to mark, then Enter to send"],
        ["one multi-select, not numbered", [q(true)], {}, {}, false, 0, "Click to mark, then Enter to send"],
        ["one question, an option marked", [q()], { 0: one }, {}, true, 0, "press Enter to send"],
        ["one question, an own answer typed", [q()], {}, { 0: "my own answer" }, true, 0, "press Enter to send"],
        [
            "one question, whitespace is no answer",
            [q()],
            {},
            { 0: "   " },
            true,
            0,
            "Press 1–2 to mark, then Enter to send, or click to answer",
        ],
        ["several, none answered, active open", [q(), q(false, 3)], {}, {}, true, 1, "0/2 answered · press 1–3 to mark"],
        ["several, none answered, not numbered", [q(), q()], {}, {}, false, 0, "0/2 answered · click to mark"],
        [
            "several, part answered, active open: a digit marks, Enter does not send yet",
            [q(), q(), q()],
            { 0: one },
            {},
            true,
            1,
            "1/3 answered · press 1–2 to mark",
        ],
        [
            "several, part answered, active open is the last open one: Enter sends",
            [q(), q()],
            { 0: one },
            {},
            true,
            1,
            "1/2 answered · press 1–2 to mark, then Enter to send",
        ],
        [
            "several, part answered, active answered: Enter goes on, it does not send",
            [q(), q(), q()],
            { 0: one },
            {},
            true,
            0,
            "1/3 answered · Enter goes to the next open question",
        ],
        [
            "several, part answered by typed text, active answered",
            [q(), q()],
            {},
            { 0: "my own answer" },
            true,
            0,
            "1/2 answered · Enter goes to the next open question",
        ],
        [
            "several, a multi-select marked and active, another open",
            [q(), q(true)],
            { 1: one },
            {},
            true,
            1,
            "1/2 answered · Enter goes to the next open question",
        ],
        ["several, all answered", [q(), q()], { 0: one, 1: one }, {}, true, 0, "2/2 answered · press Enter to send"],
        [
            "several, all answered mixing a mark and text",
            [q(), q()],
            { 0: one },
            { 1: "typed" },
            true,
            1,
            "2/2 answered · press Enter to send",
        ],
    ])("%s", (_name, questions, selections, texts, numbered, active, hint) => {
        expect(answerHint(questions, selections, numbered, texts, active)).toBe(hint);
    });
});

describe("nextUnansweredQuestion", () => {
    const qs = [
        { question: "a", options: [{ label: "x" }] },
        { question: "b", options: [{ label: "y" }] },
    ] as AgentAskQuestion[];
    it("moves to the next question with neither a selection nor typed text", () => {
        expect(nextUnansweredQuestion(qs, {}, {}, 0)).toBe(1);
    });
    it("is -1 once every other question is answered, by a selection or by typed text", () => {
        expect(nextUnansweredQuestion(qs, { 1: new Set([0]) }, {}, 0)).toBe(-1);
        expect(nextUnansweredQuestion(qs, {}, { 1: "my own answer" }, 0)).toBe(-1);
        expect(nextUnansweredQuestion(qs, {}, { 1: "   " }, 0)).toBe(1);
    });
});

describe("conversationText", () => {
    it("joins message and user prose with blank lines, dropping tool actions", () => {
        const entries: AgentEntry[] = [
            { kind: "user", text: "add a test" },
            { kind: "action", verb: "Read", target: "file.ts", outcome: "ok" },
            { kind: "message", text: "done — added it" },
        ];
        expect(conversationText(entries)).toBe("add a test\n\ndone — added it");
    });

    it("returns an empty string when there is no prose", () => {
        expect(conversationText([{ kind: "action", verb: "Bash", target: "ls" }])).toBe("");
    });
});

describe("conversationText command/compaction", () => {
    it("includes commands as slash lines and skips compaction", () => {
        const entries: AgentEntry[] = [
            { kind: "user", text: "hi" },
            { kind: "command", name: "/clear" },
            { kind: "command", name: "brainstorming", args: "design x", isSkill: true },
            { kind: "compaction", summary: "big summary" },
            { kind: "message", text: "done" },
        ];
        expect(conversationText(entries)).toBe("hi\n\n/clear\n\n/brainstorming design x\n\ndone");
    });
});
describe("buildAskAnswers prose", () => {
    const q = (): AgentAskQuestion => ({ question: "q", options: [{ label: "a" }, { label: "b" }] });

    it("submits the chip label as text", () => {
        expect(buildAskAnswers([q()], { 0: new Set([1]) }, {}, true)).toEqual([{ text: "b" }]);
    });

    it("lets typed text win over a chip", () => {
        expect(buildAskAnswers([q()], { 0: new Set([1]) }, { 0: "  custom  " }, true)).toEqual([{ text: "custom" }]);
    });

    it("emits empty text for an unanswered prose question", () => {
        expect(buildAskAnswers([q()], {}, {}, true)).toEqual([{ text: "" }]);
    });

    it("keeps index answers when prose is off", () => {
        expect(buildAskAnswers([q()], { 0: new Set([1]) })).toEqual([{ selectedindexes: [1] }]);
    });
});

describe("withAsk prose", () => {
    const NOW = 1_000_000;
    const baseWorking = (): AgentVM => ({
        id: "tab-1",
        name: "waveterm",
        task: "",
        state: "working",
        activity: "go test ./…",
        activeMs: 5_000,
    });

    it("maps the prose flag onto the VM ask", () => {
        const vm = withAsk(baseWorking(), { oref: "block:x", askid: "a1", prose: true, questions: [] }, NOW);
        expect(vm.ask?.prose).toBe(true);
    });

    it("leaves prose unset when the ask is not prose", () => {
        const vm = withAsk(baseWorking(), { oref: "block:x", askid: "a1", questions: [] }, NOW);
        expect(vm.ask?.prose).toBeUndefined();
    });
});

describe("formatAgo", () => {
    it("says just now under a minute and when the age is unknown", () => {
        expect(formatAgo(undefined)).toBe("just now");
        expect(formatAgo(59_000)).toBe("just now");
    });
    it("says how long ago past a minute", () => {
        expect(formatAgo(5 * 60_000)).toBe("5m ago");
        expect(formatAgo(3 * 3_600_000)).toBe("3h ago");
    });
});

describe("withRunDone / agentRunDone", () => {
    const run = (mode: string, status: string) => ({ mode, status });

    it("reads an idle worker whose quick run is done as done, distinct from a plain idle agent", () => {
        const worker = withRunDone(mk("w", "idle", { runId: "r1" }), run("quick", "done"));
        const idle = withRunDone(mk("i", "idle"), undefined);
        expect(agentRunDone(worker)).toBe(true);
        expect(agentStateLabel(worker)).toBe("done");
        expect(agentRunDone(idle)).toBe(false);
        expect(agentStateLabel(idle)).toBe("idle");
    });

    it("leaves an agent whose quick run is still going, cancelled or not loaded as it is", () => {
        const a = mk("w", "idle", { runId: "r1" });
        expect(withRunDone(a, run("quick", "executing"))).toBe(a);
        expect(withRunDone(a, run("quick", "cancelled"))).toBe(a);
        expect(withRunDone(a, undefined)).toBe(a);
    });

    it("leaves an orchestrator lead alone: its run mark says what the run came to", () => {
        const lead = mk("l", "idle", { runId: "r1" });
        expect(withRunDone(lead, run("orchestrator", "done"))).toBe(lead);
    });

    it("reads a done run's worker by its live state once it works or asks again", () => {
        expect(agentRunDone(withRunDone(mk("w", "working"), run("quick", "done")))).toBe(false);
        expect(agentRunDone(withRunDone(mk("w", "asking"), run("quick", "done")))).toBe(false);
        expect(agentStateLabel(withRunDone(mk("w", "working"), run("quick", "done")))).toBe("working");
    });

    it("lets a running shell task say standing by rather than done", () => {
        const worker = withRunDone(mk("w", "idle"), run("quick", "done"));
        expect(agentRunDone(worker, true)).toBe(false);
    });

    it("keeps the roster's sections and order: a done worker still sorts with the idle", () => {
        const worker = withRunDone(mk("w", "idle"), run("quick", "done"));
        expect(groupAgents([worker, mk("x", "working")]).idle).toEqual([worker]);
    });
});

const P = "/h/.claude/projects/C--Users-u-IdeaProjects-waveterm/x.jsonl";
const Q = "/h/.claude/projects/C--Users-u-IdeaProjects-loom/y.jsonl";

describe("projectOf", () => {
    it("prefers the explicit project field", () => {
        // a hyphenated name the lossy path-derivation could never produce (it returns only "api")
        expect(projectOf(mk("a", "working", { project: "payments-api", transcriptPath: P }))).toBe("payments-api");
    });
    it("falls back to the transcript-path derivation when project is unset", () => {
        expect(projectOf(mk("a", "working", { transcriptPath: P }))).toBe("waveterm");
    });
    it("is empty when neither is available", () => {
        expect(projectOf(mk("a", "working"))).toBe("");
    });
});

describe("projectsFromAgents", () => {
    it("groups by the explicit project field, preserving hyphenated names", () => {
        const out = projectsFromAgents([
            mk("a", "asking", { project: "payments-api" }),
            mk("b", "working", { project: "payments-api" }),
            mk("c", "idle", { project: "web-dashboard" }),
        ]);
        expect(out).toEqual([
            { name: "payments-api", agentCount: 2, askingCount: 1 },
            { name: "web-dashboard", agentCount: 1, askingCount: 0 },
        ]);
    });
    it("groups distinct projects with agent + asking counts, sorted by name", () => {
        const out = projectsFromAgents([
            mk("a", "working", { transcriptPath: P }),
            mk("b", "asking", { transcriptPath: P }),
            mk("c", "idle", { transcriptPath: Q }),
        ]);
        expect(out).toEqual([
            { name: "loom", agentCount: 1, askingCount: 0 },
            { name: "waveterm", agentCount: 2, askingCount: 1 },
        ]);
    });
    it("skips agents whose transcript path yields no project", () => {
        expect(projectsFromAgents([mk("a", "working"), mk("b", "idle", { transcriptPath: "" })])).toEqual([]);
    });
});

describe("matchesProjectFilter", () => {
    it("matches everything for 'all'", () => {
        expect(matchesProjectFilter(mk("a", "working"), "all")).toBe(true);
    });
    it("matches by derived project name", () => {
        expect(matchesProjectFilter(mk("a", "working", { transcriptPath: P }), "waveterm")).toBe(true);
        expect(matchesProjectFilter(mk("a", "working", { transcriptPath: Q }), "waveterm")).toBe(false);
    });
    it("matches by the explicit project field", () => {
        expect(matchesProjectFilter(mk("a", "working", { project: "payments-api" }), "payments-api")).toBe(true);
        expect(matchesProjectFilter(mk("a", "working", { project: "web-dashboard" }), "payments-api")).toBe(false);
    });
});

describe("filterAgents", () => {
    const agents = [
        mk("a", "working", { transcriptPath: P }),
        mk("b", "idle", { transcriptPath: P }),
        mk("c", "asking", { transcriptPath: Q }),
    ];
    it("returns all when filter=all and liveOnly=false", () => {
        expect(filterAgents(agents, "all", false).map((a) => a.id)).toEqual(["a", "b", "c"]);
    });
    it("drops idle when liveOnly", () => {
        expect(filterAgents(agents, "all", true).map((a) => a.id)).toEqual(["a", "c"]);
    });
    it("scopes by project, preserving order", () => {
        expect(filterAgents(agents, "waveterm", false).map((a) => a.id)).toEqual(["a", "b"]);
    });
    it("composes project + liveOnly", () => {
        expect(filterAgents(agents, "waveterm", true).map((a) => a.id)).toEqual(["a"]);
    });
    it("filterAgents keeps standing-by under Live only", () => {
        expect(filterAgents(agents, "all", true, new Set(["b"])).map((a) => a.id)).toEqual(["a", "b", "c"]);
    });
});
