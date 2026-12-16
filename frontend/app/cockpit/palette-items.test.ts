// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/app/view/jarvis/openref", () => ({ openAddress: vi.fn(), openNewNote: vi.fn(), openTarget: vi.fn() }));
vi.mock("@/app/cockpit/cockpit-actions", () => ({ launchAgentOrToast: vi.fn() }));
vi.mock("@/app/view/agents/askanswer", () => ({ answerAgentAsk: vi.fn() }));
vi.mock("@/app/view/agents/channelactions", () => ({ sendChannelMessage: vi.fn() }));
vi.mock("@/app/view/jarvis/initiativeworkaction", () => ({ workOnInitiative: vi.fn() }));
vi.mock("@/app/view/agents/sessionsfind", () => ({ openSessionHit: vi.fn() }));
vi.mock("@/app/view/agents/workflowscanstart", () => ({ startWorkflowScan: vi.fn() }));

import { launchAgentOrToast } from "@/app/cockpit/cockpit-actions";
import { globalStore } from "@/app/store/jotaiStore";
import type { Binding } from "@/app/store/keybindings/types";
import type { AgentsViewModel } from "@/app/view/agents/agents";
import type { AgentVM } from "@/app/view/agents/agentsviewmodel";
import { answerAgentAsk } from "@/app/view/agents/askanswer";
import { docReviewAtom } from "@/app/view/agents/docreview";
import { harnessesAtom } from "@/app/view/agents/harnessstore";
import { naFlagsAtom } from "@/app/view/agents/naflagsstore";
import { runInfoOf } from "@/app/view/agents/runlineage";
import { openSessionHit } from "@/app/view/agents/sessionsfind";
import type { AgentStanding } from "@/app/view/agents/statuswords";
import { THEMES } from "@/app/view/agents/themes";
import { themeOverridesAtom, themePresetAtom } from "@/app/view/agents/themestore";
import { startWorkflowScan } from "@/app/view/agents/workflowscanstart";
import { buildBriefIndex } from "@/app/view/jarvis/briefpalette";
import { workOnInitiative } from "@/app/view/jarvis/initiativeworkaction";
import { newRunPrefillAtom } from "@/app/view/jarvis/newruncontrol";
import { openAddress, openNewNote, openTarget } from "@/app/view/jarvis/openref";
import { atom } from "jotai";
import {
    agentRows,
    answerRows,
    brainstormRows,
    briefRows,
    channelRows,
    commandRows,
    footerLines,
    launchRows,
    launchTarget,
    needsPaletteRows,
    newNoteRow,
    noteRows,
    notesFor,
    notesInAll,
    runRows,
    runsReadError,
    sessionRows,
    sessionSearchRows,
    startRows,
    themeRows,
    type PaletteDeps,
} from "./palette-items";
import { needsGroups, needsRows, type NeedsRow } from "./palette-needs";
import { NEW_NOTE_KEY } from "./palette-notes";
import type { PaletteItem } from "./palette-rows";
import { initialNav, type NavState } from "./palette-scope";

function fakeModel() {
    return {
        newProjectOpenAtom: atom(false),
        newRunOpenAtom: atom(false),
        newAgentOpenAtom: atom(false),
        newInitiativeOpenAtom: atom(false),
        surfaceAtom: atom("agent"),
        openTerminal: vi.fn(),
    } as unknown as AgentsViewModel;
}

let deps: PaletteDeps & { close: ReturnType<typeof vi.fn>; setNav: ReturnType<typeof vi.fn> };
let setSel: ReturnType<typeof vi.fn>;
let setPaletteError: ReturnType<typeof vi.fn>;

beforeEach(() => {
    vi.clearAllMocks();
    setSel = vi.fn();
    setPaletteError = vi.fn();
    deps = { model: fakeModel(), close: vi.fn(), setNav: vi.fn(), setSel, setPaletteError };
});

// the state setNav was handed, applied to a starting nav
function navAfter(from: NavState): NavState {
    const arg = deps.setNav.mock.calls.at(-1)![0];
    return typeof arg === "function" ? arg(from) : arg;
}

const nav = (over: Partial<NavState> = {}): NavState => ({ ...initialNav("agent"), ...over });
const agent = (over: Partial<AgentVM>) =>
    ({ id: "a1", name: "juno", state: "idle", blockId: "b1", ...over }) as AgentVM;
const channel = (oid: string, projectpath: string, name = "") => ({ oid, projectpath, name }) as Channel;
const projects = { waveterm: { path: "C:/src/waveterm" } } as Record<string, ProjectKeywords>;

describe("themeRows", () => {
    it("marks the current theme, and applying one keeps the per-role overrides, as Settings does", () => {
        const rows = themeRows(THEMES[0].id, deps);
        expect(rows[0]).toMatchObject({
            key: `theme:${THEMES[0].id}`,
            kind: "theme",
            title: THEMES[0].name,
            meta: "current",
            verb: "Apply",
            echo: "Already the theme",
        });
        const other = rows[1];
        expect(other.meta).toBeUndefined();
        expect(other.echo).toBe(`Switches the theme to ${THEMES[1].name}, keeping your color overrides`);
        globalStore.set(themeOverridesAtom, { accent: "x" } as any);
        other.run();
        expect(globalStore.get(themePresetAtom)).toBe(THEMES[1].id);
        expect(globalStore.get(themeOverridesAtom)).toEqual({ accent: "x" });
        expect(deps.close).toHaveBeenCalled();
    });
});

describe("commandRows", () => {
    const bind = (over: Partial<Binding> & Pick<Binding, "id" | "label">): Binding => ({
        keys: "",
        group: "Global",
        layer: "global",
        run: vi.fn(),
        ...over,
    });

    it("splits the surfaces into Go to rows and the rest into commands, leaving Start's bindings out", () => {
        const gotoRun = vi.fn();
        const bindings = [
            bind({ id: "goto:usage", keys: "g u", label: "Usage", group: "Go to", run: gotoRun }),
            bind({ id: "toggle-rail", keys: "Ctrl:b", label: "Toggle rail", group: "View" }),
            bind({ id: "new-agent", keys: "Ctrl:n", label: "New agent" }),
        ];
        const { gotoItems, commandItems } = commandRows(bindings, "agent", 12, deps);
        expect(gotoItems).toHaveLength(1);
        expect(gotoItems[0]).toMatchObject({
            key: "goto:usage",
            kind: "surface",
            title: "Usage",
            chord: "g u",
            verb: "Go to",
            echo: "Goes to Usage",
        });
        gotoItems[0].run();
        expect(gotoRun).toHaveBeenCalled();
        expect(deps.close).toHaveBeenCalled();

        expect(commandItems.map((c) => c.key)).toEqual([
            "toggle-rail",
            "cmd:new-project",
            "cmd:theme",
            "cmd:resume-brainstorm",
        ]);
        expect(commandItems[0]).toMatchObject({
            kind: "command",
            group: "View",
            search: "Toggle rail View",
            verb: "Run",
            echo: "Runs “Toggle rail”",
            meta: undefined,
        });
    });

    it("lets the theme row drill into the picker, its meta counting the themes", () => {
        const { commandItems } = commandRows([], "agent", 12, deps);
        const theme = commandItems.find((c) => c.key === "cmd:theme")!;
        expect(theme).toMatchObject({ meta: "12 themes ›", verb: "Pick", echo: "Opens the theme picker" });
        theme.run();
        expect(navAfter(nav()).drill).toBe("theme");
        expect(deps.close).not.toHaveBeenCalled();
    });

    it("lets Resume brainstorm drill into its picker", () => {
        const { commandItems } = commandRows([], "agent", 12, deps);
        const resume = commandItems.find((c) => c.key === "cmd:resume-brainstorm")!;
        expect(resume).toMatchObject({ meta: "every project ›", verb: "Pick", echo: "Opens the brainstorm picker" });
        resume.run();
        expect(navAfter(nav()).drill).toBe("brainstorm");
    });

    it("opens New project from its extra row", () => {
        const { commandItems } = commandRows([], "agent", 1, deps);
        commandItems.find((c) => c.key === "cmd:new-project")!.run();
        expect(globalStore.get(deps.model.newProjectOpenAtom)).toBe(true);
    });
});

describe("startRows", () => {
    it("takes a Global binding's chord and opens its window after closing", () => {
        const rows = startRows(
            [{ id: "new-agent", keys: "Ctrl:n", group: "Global", label: "New agent", layer: "global", run: () => {} }],
            null,
            {},
            deps
        );
        expect(rows.map((r) => r.key)).toEqual(["start:run", "start:agent", "start:initiative"]);
        expect(rows[1]).toMatchObject({
            kind: "start",
            title: "New agent…",
            chord: "Ctrl:n",
            verb: "Open",
            echo: "Opens the New agent window",
        });
        expect(rows[0].chord).toBeUndefined();
        expect(rows[0].meta).toBe("goal or plan, workers, models");
        rows[1].run();
        expect(deps.close).toHaveBeenCalled();
        expect(globalStore.get(deps.model.newAgentOpenAtom)).toBe(true);
    });

    it("starts a workflow scan in the home project, closing once it lands", async () => {
        vi.mocked(startWorkflowScan).mockResolvedValue({} as Run);
        const rows = startRows([], channel("c1", "C:/src/waveterm"), projects, deps);
        const scan = rows.find((r) => r.key === "start:scan")!;
        expect(scan).toMatchObject({
            kind: "start",
            title: "Scan workflow",
            meta: "#waveterm",
            verb: "Start",
            echo: "Starts a scan, opens Usage › Workflow",
        });
        scan.run();
        expect(startWorkflowScan).toHaveBeenCalledWith(deps.model, "c1");
        await vi.waitFor(() => expect(deps.close).toHaveBeenCalled());
    });

    it("keeps the palette open on a failed scan start and says why", async () => {
        vi.mocked(startWorkflowScan).mockRejectedValue(new Error("a scan is already running"));
        const rows = startRows([], channel("c1", "C:/src/waveterm"), projects, deps);
        const scan = rows.find((r) => r.key === "start:scan")!;
        scan.run();
        await vi.waitFor(() =>
            expect(setPaletteError).toHaveBeenLastCalledWith("Scan failed: a scan is already running")
        );
        expect(deps.close).not.toHaveBeenCalled();
    });

    it("has no scan row without a home project", () => {
        expect(startRows([], null, {}, deps).map((r) => r.key)).not.toContain("start:scan");
    });
});

describe("agentRows", () => {
    it("titles an agent with its task, and an asking one answers at its question", () => {
        const [idle, asking] = agentRows(
            [
                agent({ id: "a1", task: "fix the build", project: "waveterm" }),
                agent({ id: "a2", name: "vela", state: "asking", ask: { questions: [{ question: "Which?" }] } as any }),
            ],
            { a1: "idle", a2: "asking" },
            deps
        );
        expect(idle).toMatchObject({
            key: "agent:a1",
            kind: "agent",
            search: "juno fix the build waveterm",
            title: "juno — fix the build",
            sub: undefined,
            status: { label: "idle", tone: "muted" },
            verb: "Open",
            echo: "Opens juno’s terminal",
        });
        expect(asking).toMatchObject({
            title: "vela",
            sub: "Which?",
            status: { label: "asking", tone: "asking" },
            verb: "Answer",
            echo: "Opens vela’s terminal at its question",
        });
        asking.run();
        expect(deps.model.openTerminal).toHaveBeenCalledWith("a2");
        expect(deps.close).toHaveBeenCalled();
    });

    it.each<[AgentStanding, string, string]>([
        ["working", "working", "working"],
        ["your-turn", "your turn", "asking"],
        ["watching", "watching", "muted"],
    ])("reads an agent's standing, not its raw state: %s", (standing, label, tone) => {
        expect(agentRows([agent({ state: "idle" })], { a1: standing }, deps)[0].status).toEqual({ label, tone });
    });
});

describe("runRows", () => {
    const run = (over: Partial<Run>) => ({ id: "r1", goal: "ship it", status: "done", ...over }) as Run;

    it("names each run's project and reads its word", () => {
        const rows = runRows(
            [
                {
                    channelId: "c1",
                    run: run({
                        status: "executing",
                        phases: [{ state: "done" }, { state: "running" }] as any,
                    }),
                },
                { channelId: "gone", run: run({ id: "r2", goal: "", status: "blocked" }) },
            ],
            [channel("c1", "C:/src/waveterm")],
            projects,
            {},
            deps
        );
        expect(rows[0]).toMatchObject({
            key: "run:r1",
            kind: "run",
            title: "ship it",
            status: { label: "running", tone: "working" },
            meta: "#waveterm",
            verb: "Open",
            echo: "Opens the run in Hub",
        });
        expect(rows[1]).toMatchObject({ title: "(untitled run)", status: { label: "blocked", tone: "asking" } });
        expect(rows[1].meta).toBeUndefined();
        rows[0].run();
        expect(vi.mocked(openTarget).mock.calls[0][1]).toEqual({ kind: "run", runId: "r1" });
        expect(deps.close).toHaveBeenCalled();
    });

    const held = { state: "held", reason: "x" } as RunLand;
    const failed = { status: "blocked", tasks: [], final: { state: "failed" } } as unknown as TaskGroup;
    const executing = { status: "executing", mode: "orchestrator", dagoref: "d1" };
    it.each<[string, Partial<Run>, TaskGroup | undefined, { label: string; tone: string }]>([
        ["a finished run", {}, undefined, { label: "done", tone: "muted" }],
        ["a run whose land is held", { land: held }, undefined, { label: "land held", tone: "asking" }],
        ["a lead with no plan in", { ...executing, dagoref: "" }, undefined, { label: "planning", tone: "working" }],
        ["a failed final stage, once its dag has loaded", executing, failed, { label: "final failed", tone: "asking" }],
        ["the same before its dag has loaded", executing, undefined, { label: "running", tone: "working" }],
    ])("reads the word of %s", (_, over, dag, status) => {
        const r = run(over);
        const infos = dag != null ? { r1: runInfoOf("r1", r, dag, undefined, "") } : {};
        expect(runRows([{ channelId: "c1", run: r }], [], {}, infos, deps)[0].status).toEqual(status);
    });

    it("names a run by its plan's title, and still finds it by its goal", () => {
        const [r] = runRows([{ channelId: "c1", run: run({ title: "Plan the port" }) }], [], {}, {}, deps);
        expect(r).toMatchObject({ title: "Plan the port", search: "Plan the port ship it" });
    });

    // local-time stamps, so the expected clock does not depend on the machine's zone
    describe("when the run was created", () => {
        const NOW = new Date(2026, 11, 16, 12, 0).getTime();
        beforeEach(() => {
            vi.useFakeTimers();
            vi.setSystemTime(NOW);
        });
        afterEach(() => {
            vi.useRealTimers();
        });
        it.each([
            [
                "today: the clock alone, then the project",
                new Date(2026, 11, 16, 9, 30).getTime(),
                "c1",
                "09:30 · #waveterm",
            ],
            [
                "another day: the date too, then the project",
                new Date(2026, 11, 14, 9, 30).getTime(),
                "c1",
                "Dec 14 09:30 · #waveterm",
            ],
            ["no project label: the time alone", new Date(2026, 11, 14, 9, 30).getTime(), "gone", "Dec 14 09:30"],
        ])("shows %s", (_name, createdts, channelId, want) => {
            const [row] = runRows(
                [{ channelId, run: run({ createdts }) }],
                [channel("c1", "C:/src/waveterm")],
                projects,
                {},
                deps
            );
            expect(row.meta).toBe(want);
            expect(row.search).toBe("ship it");
        });
    });
});

describe("runsReadError", () => {
    const channels = [channel("c1", "C:/src/waveterm"), channel("c2", "C:/src/sota"), channel("c3", "C:/src/atlas")];
    const held = (channelId: string) => ({ channelId, run: { id: "r" } as Run });
    const MISSING = "Couldn’t read the runs of #waveterm, so they are not listed.";
    const OLD = "Couldn’t refresh the runs of #sota, so the ones listed may be out of date.";
    it.each([
        ["no project failed", [], [held("c2")], undefined],
        ["a failed project with no earlier runs", ["c1"], [held("c2")], MISSING],
        ["a failed project that keeps its earlier runs", ["c2"], [held("c2")], OLD],
        ["one of each", ["c1", "c2"], [held("c2")], `${MISSING} ${OLD}`],
        [
            "several with none listed",
            ["c1", "c3"],
            [],
            "Couldn’t read the runs of #waveterm and #atlas, so they are not listed.",
        ],
        ["a channel that is gone", ["c9"], [], undefined],
    ])("names %s", (_name, failed, runs, want) => {
        expect(
            runsReadError(failed, runs, channels, {
                ...projects,
                sota: { path: "C:/src/sota" },
                atlas: { path: "C:/src/atlas" },
            })
        ).toBe(want);
    });
});

describe("needsPaletteRows", () => {
    const item = (over: Partial<AttentionItem>) =>
        ({ source: "", text: "", action: "", phaseidx: 0, waitingsince: 0, ...over }) as AttentionItem;
    const ask = { questions: [{ question: "Which one?\nmore", options: [{ label: "A" }, { label: "B" }] }] };
    const grouped = () =>
        needsGroups(
            needsRows(
                [
                    item({ kind: "ask", key: "ask:block:b1", channelname: "waveterm" }),
                    item({ kind: "dag-blocked", key: "dag-blocked:d1", text: "Blocked", channelid: "c1", runid: "r1" }),
                ],
                [agent({ state: "asking", task: "fix", ask } as any)]
            )
        );

    it("words an ask and a blocked dag, in group order", () => {
        const { inScope } = needsPaletteRows(grouped(), deps);
        expect(inScope.map((r) => r.key)).toEqual(["needs:ask:block:b1", "needs:dag-blocked:d1"]);
        expect(inScope[0]).toMatchObject({
            kind: "needs",
            title: "juno — fix",
            sub: "Which one?",
            meta: "#waveterm",
            search: "juno — fix Which one? #waveterm",
            status: { label: "asking", tone: "asking" },
            verb: "Open",
            echo: "Opens juno’s terminal at its question",
        });
        expect(inScope[1]).toMatchObject({
            title: "Blocked",
            status: { label: "blocked", tone: "asking" },
            echo: "Opens the run’s task graph",
        });
        inScope[1].run();
        expect(vi.mocked(openTarget).mock.calls[0][1]).toEqual({ kind: "dag", dagId: "d1" });
        expect(deps.close).toHaveBeenCalled();
    });

    it("in All, an ask with options answers by going to the scope with it selected", () => {
        const { inScope, inAll } = needsPaletteRows(grouped(), deps);
        expect(inAll[0]).toMatchObject({
            verb: "Answer",
            echo: "Shows juno’s options here, so you answer without leaving",
            alt: { echo: "Opens juno’s terminal at the question instead" },
        });
        expect(inAll[1]).toBe(inScope[1]);
        inAll[0].run();
        expect(navAfter(nav()).scope).toBe("needs");
        expect(setSel).toHaveBeenCalledWith(0);
        inAll[0].alt!.run();
        expect(deps.model.openTerminal).toHaveBeenCalledWith("a1");
    });

    it("opens a workflow scan through the router by its oref", () => {
        const [row] = needsPaletteRows(
            needsGroups(
                needsRows(
                    [
                        item({
                            kind: "workflow-scan",
                            key: "workflow-scan:r9",
                            oref: "workflowscan:r9",
                            text: "Workflow scan waits on your picks",
                            source: "Workflow scan",
                            channelid: "c1",
                            channelname: "waveterm",
                            runid: "r9",
                        }),
                    ],
                    []
                )
            ),
            deps
        ).inScope;
        expect(row).toMatchObject({
            status: { label: "workflow scan", tone: "asking" },
            verb: "Open",
            echo: "Opens Usage › Workflow",
        });
        row.run();
        expect(vi.mocked(openTarget).mock.calls[0][1]).toEqual({ kind: "workflowscan", runId: "r9" });
        expect(deps.close).toHaveBeenCalled();
    });

    it.each<[Partial<AttentionItem>, string, string]>([
        [{ kind: "agent-permission", oref: "tab:a1" }, "asking", "Opens juno’s terminal at its prompt"],
        [{ kind: "agent-trust", oref: "tab:new" }, "asking", "Opens its agent"],
        [{ kind: "brainstorm", oref: "brainstorm:lag" }, "asking", "Opens its brainstorm"],
        [{ kind: "chunk-blocked", effortoid: "e1", chunklabel: "Tray" }, "blocked", "Opens the initiative"],
    ])("words a wait that names no run: %o", (over, label, echo) => {
        const it_ = item({ key: "k", text: "what waits", source: "whose", ...over });
        const [row] = needsPaletteRows(needsGroups(needsRows([it_], [agent({ state: "asking" })])), deps).inScope;
        expect(row).toMatchObject({ status: { label, tone: "asking" }, echo, verb: "Open" });
        // whose it is and what waits, whichever comes first
        expect(row.search).toContain("what waits");
        row.run();
        expect(deps.close).toHaveBeenCalled();
    });

    it("opens a review with its dialog", () => {
        const review = {
            item: item({ kind: "ask", key: "ask:block:b1" }),
            group: "reviews",
            agent: agent({ id: "a1", state: "asking" }),
            review: true,
            options: [],
        } as NeedsRow;
        const [row] = needsPaletteRows([{ group: "reviews", rows: [review] }], deps).inScope;
        expect(row).toMatchObject({ verb: "Review", echo: "Opens juno’s review", status: { label: "review" } });
        row.run();
        expect(deps.model.openTerminal).toHaveBeenCalledWith("a1");
        expect(globalStore.get(docReviewAtom)).toBe("a1");
        expect(deps.close).toHaveBeenCalled();
    });

    it("keeps the palette open on an item that names nowhere", () => {
        const g = needsGroups(needsRows([item({ kind: "run-land-held", key: "k" })], []));
        const [row] = needsPaletteRows(g, deps).inScope;
        expect(row).toMatchObject({ echo: "Nothing to open from here", status: { label: "land held" } });
        row.run();
        expect(deps.close).not.toHaveBeenCalled();
    });

    it("words an orphaned worker's answer as orphaned", () => {
        const g = needsGroups(needsRows([item({ kind: "worker-orphan", key: "worker-orphan:t9" })], []));
        expect(needsPaletteRows(g, deps).inScope[0].status).toEqual({ label: "orphaned", tone: "asking" });
    });
});

describe("answerRows", () => {
    const row = (options: string[]) =>
        ({ item: { key: "ask:block:b1" }, agent: agent({ id: "a1" }), options, review: false }) as unknown as NeedsRow;

    it("lists nothing without a selected ask", () => {
        expect(answerRows(undefined, deps)).toEqual([]);
    });

    it("numbers each option and answers through the cockpit's send", () => {
        vi.mocked(answerAgentAsk).mockReturnValue(true);
        const rows = answerRows(row(["Yes", "No"]), deps);
        expect(rows[1]).toMatchObject({
            key: "answer:ask:block:b1:2",
            kind: "answer",
            title: "No",
            digit: 2,
            verb: "Answer",
            echo: "Answers juno: “No”",
        });
        rows[1].run();
        expect(answerAgentAsk).toHaveBeenCalled();
        expect(deps.model.openTerminal).not.toHaveBeenCalled();
        expect(deps.close).toHaveBeenCalled();
    });

    it("opens the agent at its question when the answer cannot be sent", () => {
        vi.mocked(answerAgentAsk).mockReturnValue(false);
        answerRows(row(["Yes"]), deps)[0].run();
        expect(deps.model.openTerminal).toHaveBeenCalledWith("a1");
    });
});

describe("brainstormRows", () => {
    afterEach(() => vi.useRealTimers());

    const b = {
        topic: "teams",
        path: "C:/src/waveterm/.superpowers/brainstorm/teams/brainstorm.json",
        title: "Agent teams",
        modifiedMs: 0,
        project: "waveterm",
        projectPath: "C:/src/waveterm",
    };

    it("resumes in its project with the default runtime and its remembered flags; ctrl+enter dismisses", () => {
        vi.useFakeTimers();
        vi.setSystemTime(2 * 86_400_000);
        globalStore.set(harnessesAtom, [{ runtime: "claude", installed: true, runworkercapable: true } as HarnessInfo]);
        globalStore.set(naFlagsAtom, { claude: { "skip-permissions": true } });
        const onDismiss = vi.fn();
        const [row] = brainstormRows([b], onDismiss, deps);
        expect(row).toMatchObject({
            key: `brainstorm:${b.path}`,
            kind: "brainstorm",
            search: "Agent teams waveterm",
            title: "Agent teams",
            meta: "2d · #waveterm",
            verb: "Resume",
            echo: "Starts an agent in #waveterm on “Agent teams”",
        });
        row.run();
        expect(vi.mocked(launchAgentOrToast).mock.calls[0][1]).toEqual({
            runtime: "claude",
            startupCommand: "claude --dangerously-skip-permissions",
            task: `Resume the brainstorm in ${b.path} with arc:brainstorm.`,
            brainstormFile: b.path,
            projectPath: "C:/src/waveterm",
            projectName: "waveterm",
        });
        expect(deps.close).toHaveBeenCalled();
        row.alt!.run();
        expect(onDismiss).toHaveBeenCalledWith(b);
    });
});

describe("sessionRows", () => {
    afterEach(() => vi.useRealTimers());

    const session = (over: Partial<SessionActivity>) =>
        ({
            id: "s1",
            runtime: "claude",
            task: "refactor",
            projectname: "waveterm",
            projectpath: "C:/src/waveterm",
            branch: "main",
            lastactivets: 0,
            resumecommand: "claude --resume s1",
            ...over,
        }) as SessionActivity;

    it("lists only resumable sessions and resumes one in a new tab", () => {
        vi.useFakeTimers();
        vi.setSystemTime(10 * 3_600_000);
        const s = (over: Partial<SessionActivity>) =>
            ({
                id: "s1",
                runtime: "claude",
                task: "refactor",
                projectname: "waveterm",
                projectpath: "C:/src/waveterm",
                branch: "main",
                lastactivets: 8 * 3_600_000,
                resumecommand: "claude --resume s1",
                ...over,
            }) as SessionActivity;
        const rows = sessionRows([s({}), s({ id: "s2", resumecommand: "" })], deps);
        expect(rows).toHaveLength(1);
        expect(rows[0]).toMatchObject({
            key: "session:claude:s1",
            kind: "session",
            search: "refactor waveterm main",
            title: "refactor",
            meta: "claude · 2h",
            verb: "Resume",
            echo: "Resumes “refactor” in a new claude tab",
        });
        rows[0].run();
        expect(vi.mocked(launchAgentOrToast).mock.calls[0][1]).toMatchObject({
            runtime: "claude",
            startupCommand: "claude --resume s1",
            projectName: "waveterm",
        });
        expect(deps.close).toHaveBeenCalled();
    });

    it("sessionRows leaves out a session with a resumeblocker", () => {
        const rows = sessionRows(
            [
                session({ id: "s1" }),
                session({ id: "s2", resumeblocker: "its working directory C:/gone no longer exists" }),
            ],
            deps
        );
        expect(rows.map((r) => r.key)).toEqual(["session:claude:s1"]);
    });

    it("sessionRows resumes with the session's label", () => {
        const [row] = sessionRows([session({ task: "  refactor the export  " })], deps);
        row.run();
        expect(vi.mocked(launchAgentOrToast).mock.calls[0][1]).toStrictEqual({
            runtime: "claude",
            startupCommand: "claude --resume s1",
            task: "",
            projectPath: "C:/src/waveterm",
            projectName: "waveterm",
            label: "refactor the export",
        });
    });
});

describe("sessionSearchRows", () => {
    afterEach(() => vi.useRealTimers());

    const hit = (text: string): SessionHit => ({ kind: "turn", speaker: "user", ord: 0, text, marks: [[0, 4]] });
    const result = (over: Partial<SessionActivity>, hits: SessionHit[]): SessionSearchResult => ({
        session: {
            id: "s1",
            runtime: "codex",
            task: "fix the export",
            projectname: "waveterm",
            lastactivets: 8 * 3_600_000,
            ...over,
        } as SessionActivity,
        hits,
        turnhits: hits.length,
        eventhits: 0,
    });

    it("sessionSearchRows lists an unresumable ended session", () => {
        vi.useFakeTimers();
        vi.setSystemTime(10 * 3_600_000);
        const r = result({ resumecommand: "", status: "done" }, [hit("time out")]);
        const rows = sessionSearchRows([r], "time out", ["time", "out"], deps);
        expect(rows).toHaveLength(1);
        expect(rows[0]).toMatchObject({
            key: "session:codex:s1",
            kind: "session",
            title: "fix the export",
            meta: "codex · 2h",
            verb: "Open",
        });
        rows[0].run();
        expect(openSessionHit).toHaveBeenCalledWith(deps.model, r, "time out", ["time", "out"]);
        expect(deps.close).toHaveBeenCalled();
    });

    it("sessionSearchRows puts the first snippet in sub", () => {
        const rows = sessionSearchRows(
            [result({}, [hit("…the stage times out on…"), hit("second")]), result({ id: "s2", task: "" }, [])],
            "times",
            ["times"],
            deps
        );
        expect(rows.map((r) => [r.title, r.sub])).toEqual([
            ["fix the export", "…the stage times out on…"],
            ["(untitled session)", undefined],
        ]);
    });
});

describe("channelRows", () => {
    it("marks the active project and switches to another", () => {
        const a = channel("c1", "C:/src/waveterm");
        const b = channel("c2", "C:/src/other");
        const rows = channelRows(
            [
                { name: "waveterm", path: "C:/src/waveterm", channel: a },
                { name: "other", path: "C:/src/other", channel: b },
                { name: "unloaded", path: "C:/src/x" },
            ],
            a,
            deps
        );
        expect(rows.map((r) => r.key)).toEqual(["channel:c1", "channel:c2"]);
        expect(rows[0]).toMatchObject({ title: "#waveterm", meta: "current", echo: "Already the active project" });
        expect(rows[1]).toMatchObject({
            kind: "channel",
            search: "#other C:/src/other",
            meta: "other",
            verb: "Switch",
            echo: "Switches to #other",
        });
        rows[1].run();
        expect(vi.mocked(openTarget).mock.calls[0][1]).toEqual({ kind: "channel", channelId: "c2" });
    });
});

describe("briefRows", () => {
    const effort = (over: Partial<EffortSummary>) =>
        ({
            oref: "effort:e1",
            title: "Palette",
            status: "active",
            total: 4,
            done: 1,
            updatedts: 0,
            ...over,
        }) as EffortSummary;
    const record = { id: "t1", objective: "A record", status: "open", ticket: "", updated: 0 } as SpaceSummary;

    it("opens a record by its task address, and an initiative by its oref, with work-on as alt", () => {
        const live = effort({});
        const rows = briefRows(buildBriefIndex({ records: [record], efforts: [live] }), "", [live], deps);
        const rec = rows.find((r) => r.key === "record:t1")!;
        const ini = rows.find((r) => r.key === "effort:effort:e1")!;
        expect(rec).toMatchObject({
            kind: "record",
            title: "A record",
            meta: "open",
            archived: false,
            verb: "Open",
            echo: "Opens the record",
            alt: undefined,
        });
        expect(ini).toMatchObject({
            kind: "effort",
            meta: "active · 1/4",
            echo: "Opens the initiative",
            alt: { echo: "Works on it in a new agent, or goes to the one open on it" },
        });
        rec.run();
        expect(vi.mocked(openAddress).mock.calls[0][1]).toBe("task:t1");
        ini.run();
        expect(vi.mocked(openAddress).mock.calls[1][1]).toBe("effort:e1");
        ini.alt!.run();
        expect(workOnInitiative).toHaveBeenCalledWith(deps.model, live);
        expect(deps.close).toHaveBeenCalledTimes(3);
    });

    it("offers no work-on for an archived initiative", () => {
        const done = effort({ status: "archived" });
        const [row] = briefRows(buildBriefIndex({ efforts: [done] }), "", [done], deps);
        expect(row).toMatchObject({ archived: true, alt: undefined });
    });
});

describe("notes", () => {
    const note = (id: string, title: string) => ({ id, title, day: "2026-10-08" }) as UserNote;

    it("opens a note in the agent's pane on Enter, and to edit on Ctrl+Enter, closing the palette", () => {
        const [row] = noteRows([note("n1", "Build steps")], deps);
        expect(row).toMatchObject({
            key: "note:n1",
            kind: "note",
            title: "Build steps",
            verb: "Open",
            echo: "Opens “Build steps” beside the agent",
            alt: { echo: "Opens it to edit" },
        });
        expect(row.meta).toBeTruthy();
        row.run();
        expect(deps.close).toHaveBeenCalledTimes(1);
        expect(openTarget).toHaveBeenLastCalledWith(deps.model, { kind: "note", noteId: "n1" });
        row.alt!.run();
        expect(deps.close).toHaveBeenCalledTimes(2);
        expect(openTarget).toHaveBeenLastCalledWith(deps.model, { kind: "note", noteId: "n1", edit: true });
    });

    it("in All, shows the note in the Notes scope at its index there", () => {
        const rows = noteRows([note("n1", "alpha"), note("n2", "beta")], deps);
        const start = nav({ query: "beta" });
        const inAll = notesInAll(rows, start, deps);
        expect(inAll[1]).toMatchObject({
            key: "note:n2",
            verb: "Show",
            echo: "Shows the note in Notes",
            alt: undefined,
        });
        inAll[1].run();
        expect(navAfter(start).scope).toBe("notes");
        expect(setSel).toHaveBeenCalledWith(notesFor(rows, "beta").findIndex((r) => r.key === "note:n2"));
    });

    it("keeps the server order until text is typed", () => {
        const rows = noteRows([note("n1", "zeta"), note("n2", "alpha")], deps);
        expect(notesFor(rows, " ").map((r) => r.key)).toEqual(["note:n1", "note:n2"]);
    });

    it("opens a new note titled with the typed text, and closes", () => {
        expect(newNoteRow("", deps)).toMatchObject({
            key: NEW_NOTE_KEY,
            verb: "Write",
            echo: "Writes a new note beside the agent",
        });
        vi.mocked(openNewNote).mockReturnValue({ ok: true });
        const row = newNoteRow(" todo ", deps);
        expect(row.echo).toBe("Writes a new note titled “todo” beside the agent");
        row.run();
        expect(openNewNote).toHaveBeenCalledWith(deps.model, " todo ");
        expect(deps.close).toHaveBeenCalled();
    });

    it("keeps the palette open on a refused new note and says why", () => {
        vi.mocked(openNewNote).mockReturnValue({ ok: false, reason: "unavailable", message: "no pane here" });
        newNoteRow("todo", deps).run();
        expect(setPaletteError).toHaveBeenLastCalledWith("no pane here");
        expect(deps.close).not.toHaveBeenCalled();
    });
});

describe("launch", () => {
    const home = channel("c1", "C:/src/waveterm");
    const chans = [home, channel("c2", "C:/src/other", "other")];

    it("targets the home project from All, with the query as the goal", () => {
        const t = launchTarget(nav({ query: "fix it" }), chans, projects, home);
        expect(t).toMatchObject({
            projectLaunch: null,
            targetChannel: home,
            launchGoal: "fix it",
            targetLabel: "waveterm",
            launchLabel: "#waveterm",
            unmatchedProject: false,
        });
    });

    it("targets a named project from Projects, and says when the name matches none", () => {
        const picked = launchTarget(nav({ scope: "projects", query: "other do it" }), chans, projects, home);
        expect(picked).toMatchObject({ targetChannel: chans[1], launchGoal: "do it", launchLabel: "#other" });
        const none = launchTarget(nav({ scope: "projects", query: "nope do it" }), chans, projects, home);
        expect(none).toMatchObject({ targetChannel: null, launchLabel: "a project", unmatchedProject: true });
    });

    it("offers no goal outside All and Projects", () => {
        expect(launchTarget(nav({ scope: "runs", query: "x" }), chans, projects, home).launchGoal).toBe("");
    });

    it("builds the launch rows, and Quick opens New run prefilled", () => {
        const rows = launchRows("fix it", false, home, [], projects, deps);
        expect(rows[0]).toMatchObject({
            key: "launch:quick",
            kind: "launch",
            search: "",
            title: "Quick",
            verb: "Open",
        });
        expect(rows.every((r) => r.launchIcon != null && r.desc != null)).toBe(true);
        rows[0].run();
        expect(globalStore.get(newRunPrefillAtom)).toMatchObject({ projectName: "waveterm", goal: "fix it" });
        expect(globalStore.get(deps.model.newRunOpenAtom)).toBe(true);
        expect(deps.close).toHaveBeenCalled();
    });

    it("builds nothing for an empty goal or an unmatched project", () => {
        expect(launchRows(" ", false, home, [], projects, deps)).toEqual([]);
        expect(launchRows("x", true, null, [], projects, deps)).toEqual([]);
    });
});

describe("footerLines", () => {
    const item = (over: Partial<PaletteItem>): PaletteItem => ({
        key: "k",
        kind: "agent",
        search: "",
        title: "t",
        verb: "Open",
        echo: "e",
        run: () => {},
        ...over,
    });

    it("lists nothing for a plain row", () => {
        expect(footerLines(item({}), undefined, undefined, false)).toEqual([]);
    });

    it("lists the alt, the answer digits, the actions and the delete, in that order", () => {
        const answering = { agent: agent({ name: "juno" }), options: ["a", "b"] } as unknown as NeedsRow;
        const note = { id: "n1", title: "Steps", day: "" } as UserNote;
        const lines = footerLines(item({ alt: { echo: "Other", run: () => {} }, actions: 3 }), answering, note, false);
        expect(lines).toEqual([
            { k: "ctrl ⏎", text: "Other" },
            { k: "1–2", text: "Answers juno here" },
            { k: "→", text: "Its 3 actions" },
            { k: "del", text: "Deletes it, after a second del" },
        ]);
    });

    it("names a single answer by its digit, and an armed delete by the note", () => {
        const answering = { agent: agent({ name: "juno" }), options: ["a"] } as unknown as NeedsRow;
        const note = { id: "n1", title: "Steps", day: "" } as UserNote;
        expect(footerLines(item({}), answering, note, true)).toEqual([
            { k: "1", text: "Answers juno here" },
            { k: "del", text: "del again deletes “Steps”", arm: true },
        ]);
    });
});
