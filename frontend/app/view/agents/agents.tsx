// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

import type { BlockNodeModel } from "@/app/block/blocktypes";
import { globalStore } from "@/app/store/jotaiStore";
import type { TabModel } from "@/app/store/tab-model";
import * as WOS from "@/app/store/wos";
import { atom, type Atom, type PrimitiveAtom } from "jotai";
import { sentAskIdsAtom } from "./agentaskstore";
import { getStartErrorAtom } from "./agentcontrollerstore";
import {
    cycleId,
    liveWindowAgents,
    mergePendingLaunches,
    nextAskAfterAnswer,
    nextUnansweredQuestion,
    providerPlanUsage,
    rateLimitHarness,
    toggleSelection,
    withPrompt,
    withRunDone,
    withStartError,
    type AgentVM,
    type PendingLaunch,
    type PendingTabMeta,
} from "./agentsviewmodel";
import { buildAgentTree, treeFocusOrder, type AgentTreeRow } from "./agenttreemodel";
import { answerAgentAsk } from "./askanswer";
import { withBrainstorm } from "./brainstormmodel";
import { brainstormsAtom, brainstormWaitOf } from "./brainstormstore";
import { claudeApiKeyActiveAtom } from "./claudeapikeystore";
import { promptedAtom } from "./cockpitsessionstore";
import { CockpitSurface } from "./cockpitsurface";
import { conductorsAtom } from "./conductorstore";
import { cockpitRosterAtom, loadDevMockRoster } from "./devmock";
import { diffScopeAtom } from "./diffscopeatom";
import type { SessionStatusFilter } from "./sessionsarchivestore";
import type { SessionsFind, SessionsFound } from "./sessionsfind";
import { liveTerminalsAtom } from "./liveagents";
import { mergeRateLimitWindows, savedRateLimitsAtom } from "./ratelimitstore";
import type { Lineage } from "./runlineage";
import {
    endedWorkerAtomFor,
    finalStageAtomFor,
    lineageAtomFor,
    treeFoldsAtom,
    type EndedWorker,
    type FocusedFinalStage,
} from "./runlineagestore";
import { usageBucketsAtom, usageHeldWindowAtom } from "./usagestore";
import { aggregateBuckets, windowStartDay, type HarnessFilter } from "./usagestats";
import { landOn } from "@/app/view/jarvis/returnsurface";

export type SurfaceKey =
    | "cockpit"
    | "jarvis"
    | "agent"
    | "sessions"
    | "files"
    | "usage"
    | "code"
    | "setup"
    | "settings"
    | "boards";

// Ordered to match the NavRail (navrail.tsx ITEMS) so Ctrl+1..8 line up with what the user sees. All 8
// entries are chorded — there is no unchorded remainder.
export const SURFACE_ORDER: SurfaceKey[] = ["cockpit", "jarvis", "agent", "code", "files", "sessions", "boards", "usage"];

export class AgentsViewModel implements ViewModel {
    viewType: string;
    blockId: string;
    nodeModel: BlockNodeModel;
    tabModel: TabModel;
    viewIcon = atom<string>("robot");
    viewName = atom<string>("Agents");
    noPadding = atom(true);
    agentsAtom: Atom<AgentVM[]>; // base roster overlaid with pending launches
    lineageAtom: Atom<Lineage>; // which agents lead an orchestrator run and which work its tasks
    treeRowsAtom: Atom<AgentTreeRow[]>; // the Agent surface's tree, as it renders
    focusOrderAtom: Atom<string[]>; // the ids the focus keys step through, in the tree's order, terminals last
    endedWorkerAtom: Atom<EndedWorker | undefined>; // the done task's worker in focus, read from its transcript
    finalStageAtom: Atom<FocusedFinalStage | undefined>; // the final stage in focus by its own id, before a verifier session stands for it
    baseRosterAtom: Atom<AgentVM[]>; // un-overlaid roster (dev mock or live) — read by the prune effect
    // Background terminals launched via New Agent: kept separate from the agent roster (own tree group
    // + focus pane). Always live (reads the workspace session sidebar), independent of the dev mock roster.
    terminalsAtom: Atom<AgentVM[]> = liveTerminalsAtom;
    pendingLaunchesAtom = atom<PendingLaunch[]>([]) as PrimitiveAtom<PendingLaunch[]>;

    // orchestration state lifted off the surface's useStates (spec §4); surfaces read/write via globalStore
    surfaceAtom = atom<SurfaceKey>("cockpit");
    nowAtom = atom(Date.now());
    // coarse (~15s) structural clock: CockpitSurface subscribes to this REACTIVELY for idle-grace
    // partition / transcript-stream teardown / usage-window rollover, so those survive a quiescent
    // fleet without re-subscribing the surface to the 1s nowAtom (which would re-render the whole grid).
    structuralNowAtom = atom(Date.now());
    cursorIdAtom = atom<string | undefined>(undefined) as PrimitiveAtom<string | undefined>;
    // the Cockpit grid's card order; the Agent surface's tree follows the roster instead
    orderAtom = atom<string[]>([]) as PrimitiveAtom<string[]>;
    answerSelAtom = atom<Record<string, Record<number, Set<number>>>>({}) as PrimitiveAtom<
        Record<string, Record<number, Set<number>>>
    >;
    // free-text answers, keyed like answerSelAtom: agentId -> (questionIndex -> text). Mutually
    // exclusive with a selection for the same question (see setAnswerText).
    answerTextAtom = atom<Record<string, Record<number, string>>>({}) as PrimitiveAtom<
        Record<string, Record<number, string>>
    >;
    answerTabAtom = atom<Record<string, number>>({}) as PrimitiveAtom<Record<string, number>>;
    // The submit lock lives in agentaskstore with the ask events that release it (the agent's clear, or
    // the server putting an unanswered ask back); re-exported here so callers reach it through the model.
    get sentIdsAtom() {
        return sentAskIdsAtom;
    }
    focusIdAtom = atom<string | undefined>(undefined) as PrimitiveAtom<string | undefined>;
    // The Diff surface's subject: which repository, and which range within it. One stored value
    // rather than three source variables and a ternary chain, so a control can actually set it. It
    // lives in its own module (the git stores read and write it and must not import this view model);
    // re-exported here so callers that reach it through the model keep working.
    get diffScopeAtom() {
        return diffScopeAtom;
    }
    focusReplyAtom = atom(false);
    // Sessions surface: status filter chip (All / Live / Needs you / Done). Default "all".
    sessionsStatusFilterAtom = atom<SessionStatusFilter>("all");
    // Sessions surface: selected left-list entry. "all" = merged feed; "run:<id>" = an orchestrator run;
    // else "${runtime}:${id}".
    sessionsSelAtom = atom<string>("all");
    // Sessions surface: the member of the selected run in view, "lead" or a task id.
    sessionsMemberAtom = atom<string>("lead");
    // Sessions surface: a session reads as its transcript or its short list of lifecycle events.
    sessionsViewAtom = atom<"transcript" | "activity">("transcript");
    // Sessions surface: the list's search query; opening a hit seeds it
    sessionsQueryAtom = atom<string>("");
    // Sessions surface: the find bar of the session opened from a hit; null = none
    sessionsFindAtom = atom<SessionsFind | null>(null) as PrimitiveAtom<SessionsFind | null>;
    // Sessions surface: the session a hit opened in a run member, kept after its find bar closes; null = none
    sessionsFoundAtom = atom<SessionsFound | null>(null) as PrimitiveAtom<SessionsFound | null>;
    // Usage surface: harness filter chip (All / Claude Code / Codex / Pi). Lives here rather
    // than surface-local state so it survives the surface unmounting on nav-rail switch.
    usageHarnessFilterAtom = atom<HarnessFilter>("all");
    // Usage surface: the harness-filtered derivation over the store's raw buckets. Reads
    // Date.now() at compute time, so it stays fresh when any bucket/filter dependency changes.
    usageStatsAtom = atom((get) => {
        const now = Date.now();
        const fromDay = windowStartDay(get(usageHeldWindowAtom), now);
        // a pi provider's quota row selects pi's history: buckets are per harness
        const harness = rateLimitHarness(get(this.usageHarnessFilterAtom));
        return aggregateBuckets(get(usageBucketsAtom), now, harness, fromDay);
    });
    // App bar plan-usage meters: one 5-hour/weekly reading per provider, on the coarse clock so a window
    // still rolls over in a quiescent fleet. Idle agents' frozen readings fall through to the saved one.
    planUsageAtom = atom((get) =>
        mergeRateLimitWindows(
            providerPlanUsage(liveWindowAgents(get(this.agentsAtom))),
            get(savedRateLimitsAtom),
            get(this.structuralNowAtom),
            get(claudeApiKeyActiveAtom)
        )
    );

    // New Project / New Agent / New run modal + command-palette visibility (gated overlays rendered from the cockpit root).
    newProjectOpenAtom = atom(false);
    newAgentOpenAtom = atom(false);
    // the project the next New agent dialog starts on (a board's Start an agent), cleared when it closes
    newAgentProjectAtom = atom<string | null>(null) as PrimitiveAtom<string | null>;
    newRunOpenAtom = atom(false);
    newInitiativeOpenAtom = atom(false);
    // the project whose Overview modal is open (projectoverview.tsx), opened from the project switcher
    projectOverviewAtom = atom<string | null>(null) as PrimitiveAtom<string | null>;
    paletteOpenAtom = atom(false);
    // the query the next open starts with, consumed by that open (Code's Ctrl+Shift+O seeds "@")
    paletteSeedAtom = atom<string | null>(null) as PrimitiveAtom<string | null>;

    // the project scope, one source bound to the app-bar switcher
    projectFilterAtom = atom<string>("all"); // "all" | <projectName>

    constructor({ blockId, nodeModel, tabModel }: ViewModelInitType) {
        this.blockId = blockId;
        this.nodeModel = nodeModel;
        this.tabModel = tabModel;
        this.viewType = "agents";
        // DEV-only: runtime mock roster from public/cockpit-fixtures/active.json (see
        // devmock.ts + scripts/gen-cockpit-fixtures.mjs). import.meta.env.DEV is build-time -> prod uses live.
        if (import.meta.env.DEV) {
            void loadDevMockRoster();
        }
        this.baseRosterAtom = cockpitRosterAtom;
        const base = this.baseRosterAtom;
        const pendingAtom = this.pendingLaunchesAtom;
        // Booting launches overlay the roster until the reporter registers them (supersede by tabId), an
        // agent the needs-you list has at a prompt of its own reads as asking, and so does one whose brainstorm file
        // holds an open question, and one whose quick run is done reads as finished.
        this.agentsAtom = atom((get) => {
            const now = Date.now();
            const brainstorms = get(brainstormsAtom);
            const conductors = get(conductorsAtom);
            const runOf = (id: string) => get(WOS.getWaveObjectAtom<Run>(WOS.makeORef("run", id)));
            const pending = get(pendingAtom);
            const prompted = get(promptedAtom);
            const tabMeta: PendingTabMeta = {};
            for (const p of pending) {
                const meta = get(WOS.getWaveObjectAtom<Tab>(WOS.makeORef("tab", p.tabId)))?.meta;
                tabMeta[p.tabId] = { label: meta?.["session:label"], pinned: meta?.["session:pinned"] === true };
            }
            return mergePendingLaunches(get(base), pending, now, tabMeta).map((agent) => {
                const started = agent.blockId ? withStartError(agent, get(getStartErrorAtom(agent.blockId))) : agent;
                return withRunDone(
                    withBrainstorm(
                        withPrompt(started, prompted.get(agent.id) ?? null, now),
                        brainstormWaitOf(brainstorms[agent.id], started, conductors[agent.id]?.autonomy?.state),
                        now
                    ),
                    agent.runId ? runOf(agent.runId) : undefined
                );
            });
        });
        this.lineageAtom = lineageAtomFor(this.agentsAtom);
        this.treeRowsAtom = atom((get) =>
            buildAgentTree(
                get(this.agentsAtom),
                get(this.lineageAtom),
                get(treeFoldsAtom),
                get(this.focusIdAtom),
                get(conductorsAtom)
            )
        );
        this.focusOrderAtom = atom((get) => treeFocusOrder(get(this.treeRowsAtom), get(this.terminalsAtom)));
        this.endedWorkerAtom = endedWorkerAtomFor(this.focusIdAtom, this.lineageAtom);
        this.finalStageAtom = finalStageAtomFor(this.focusIdAtom, this.lineageAtom);
    }

    // openTerminal routes to the Agent surface (spec §6): focus the agent and switch surface. The Agent surface
    // renders the focused agent's live terminal; the controller starts on render.
    openTerminal(agentId: string) {
        globalStore.set(this.focusIdAtom, agentId);
        landOn(this.surfaceAtom, "agent");
    }

    // Ctrl+Tab / Ctrl+Shift+Tab: the next or previous row of the tree, wrapping at the ends
    cycleFocus(delta: 1 | -1) {
        const next = cycleId(globalStore.get(this.focusOrderAtom), globalStore.get(this.focusIdAtom), delta);
        if (next != null) {
            globalStore.set(this.focusIdAtom, next);
        }
    }

    // Shared by the cockpit grid and the Agent surface: sends the answer held in the model's answer atoms.
    submitAnswer(agentId: string) {
        const sel = globalStore.get(this.answerSelAtom)[agentId] ?? {};
        const txt = globalStore.get(this.answerTextAtom)[agentId] ?? {};
        if (!answerAgentAsk(this, agentId, sel, txt)) {
            return;
        }
        // advance triage to the next asking agent so answering keeps moving without a separate `n` press
        // (T2). The just-answered agent is still in `asking` (state flips later), so the next ask cycles past
        // it; a lone remaining ask wraps to itself and the cursor stays put.
        const next = nextAskAfterAnswer(
            globalStore.get(this.agentsAtom),
            globalStore.get(this.projectFilterAtom),
            agentId
        );
        if (next != null) {
            globalStore.set(this.cursorIdAtom, next);
        }
    }

    // Toggle an option for one question, honoring single/multi-select, and clear that question's free
    // text (mutually exclusive). Single source of truth for the cockpit grid, Channels ask rows, and the
    // keyboard number keys so all three write selection state identically.
    toggleAnswer(agentId: string, qi: number, oi: number) {
        const agent = globalStore.get(this.agentsAtom).find((a) => a.id === agentId);
        const multi = agent?.ask?.questions?.[qi]?.multiSelect ?? false;
        const prev = globalStore.get(this.answerSelAtom);
        globalStore.set(this.answerSelAtom, { ...prev, [agentId]: toggleSelection(prev[agentId] ?? {}, qi, oi, multi) });
        this.setAnswerText(agentId, qi, ""); // selecting an option clears this question's free text (exclusive)
    }

    // A typed answer to question qi from outside the ask card (the Rendered message box): it fills the question's field,
    // then moves to the next unanswered question or sends, as Enter in the card's own field does
    answerAskText(agentId: string, qi: number, text: string) {
        this.setAnswerText(agentId, qi, text);
        const agent = globalStore.get(this.agentsAtom).find((a) => a.id === agentId);
        const next = nextUnansweredQuestion(
            agent?.ask?.questions ?? [],
            globalStore.get(this.answerSelAtom)[agentId] ?? {},
            globalStore.get(this.answerTextAtom)[agentId] ?? {},
            qi
        );
        if (next === -1) {
            this.submitAnswer(agentId);
        } else {
            globalStore.set(this.answerTabAtom, (prev) => ({ ...prev, [agentId]: next }));
        }
    }

    // Set the free text for one question. Typing (non-empty) clears any selected option for that
    // question so the answer is never ambiguous; buildAskAnswers then emits { text }. Called with ""
    // by the option-toggle sites to clear text when a selection is made (the reverse exclusion).
    setAnswerText(agentId: string, qi: number, value: string) {
        const prev = globalStore.get(this.answerTextAtom);
        const forAgent = { ...(prev[agentId] ?? {}), [qi]: value };
        globalStore.set(this.answerTextAtom, { ...prev, [agentId]: forAgent });
        if (value.trim() !== "") {
            const sel = globalStore.get(this.answerSelAtom);
            const forSel = { ...(sel[agentId] ?? {}) };
            if (forSel[qi]?.size) {
                forSel[qi] = new Set<number>();
                globalStore.set(this.answerSelAtom, { ...sel, [agentId]: forSel });
            }
        }
    }

    get viewComponent(): ViewComponent {
        return CockpitSurface;
    }
}
