// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0
//
// The Brief: the queue-first Jarvis surface that replaces the Subjects · Stage · rail composition.
// One column over the briefing snapshot: the Behind you line, then the bounded regions (initiatives, runs), under a
// header whose fleet line comes off the live agent roster and whose chip opens what is waiting on you.
//
// Two rules shape every region. Absence is a written sentence, never a heading over an empty frame:
// a region renders rows or it says what is not there, and the `empty` flag on Region makes that
// structural rather than a habit. And every count printed is the number of rows rendered beneath it,
// with whatever the projection's caps hid stated separately as "+N more" — so no line here can claim
// more work than the surface is showing.
//
// Beside the index sits Hub's workspace pane (HUB_PANE), the one right side: History is its rest tab, and every row
// opens its tab there in a click (briefrows.ts, through openref.ts). A region's overflow and its folded stale runs
// open in place. The palette extends the app's own.
//
// One presentation rule runs through the whole file and decides every border below: a bordered chip is
// the control recipe, a borderless one is a label. Dressing something inert as a control and camouflaging
// a real control among labels are the same lie, so neither happens here.
//
// This file is the wiring: the projection, the cursor and the composition. The regions draw themselves
// (briefwaiting, briefinitiatives, briefruns, briefbehind) from briefprimitives, under brieftoolbar; the
// writes and queue actions are briefmutations and briefqueueactions, and j/k is briefnav.

import { openFileInCode } from "@/app/cockpit/openfilestore";
import { computeEntrances, initialEntranceState, MOTION, paneReveal } from "@/app/element/motiontokens";
import { Skeleton } from "@/app/element/skeleton";
import { useDimensionsWithCallbackRef } from "@/app/hook/useDimensions";
import { atoms } from "@/app/store/global-atoms";
import { globalStore } from "@/app/store/jotaiStore";
import { buildJarvisBindings } from "@/app/store/keybindings/bindings";
import { useSurfaceListNav, type ListNavController } from "@/app/store/keybindings/listnav";
import { useKeybindings } from "@/app/store/keybindings/store";
import { RpcApi } from "@/app/store/wshclientapi";
import { TabRpcClient } from "@/app/store/wshrpcutil";
import type { AgentsViewModel } from "@/app/view/agents/agents";
import { loadAttention } from "@/app/view/agents/attentionstore";
import { channelsAtom, loadChannels } from "@/app/view/agents/channelsstore";
import { needsYouAtomFor, runIndexAtom, standingsAtomFor } from "@/app/view/agents/cockpitsessionstore";
import { conductorsAtom } from "@/app/view/agents/conductorstore";
import { openAsk } from "@/app/view/agents/openask";
import { useKeyboardSide } from "@/app/view/agents/panehost";
import { projectListAtom, projectsAtom } from "@/app/view/agents/projectsstore";
import type { AgentStanding } from "@/app/view/agents/statuswords";
import { HUB_PANE, MIN_TRANSCRIPT_PX, paneShape, paneWidth, tabKey } from "@/app/view/agents/workspacemodel";
import { paneHoldsKeys, takeSide, WorkspacePane } from "@/app/view/agents/workspacepane";
import {
    closeWorkspaceTab,
    hubWorkspaceWidthAtom,
    setWorkspaceExpanded,
    workspaceAtom,
} from "@/app/view/agents/workspacestore";
import { DagModal } from "@/app/view/orchestrate/dagmodal";
import { setDagModalAgentsContext } from "@/app/view/orchestrate/dagmodalstate";
import { cn, fireAndForget } from "@/util/util";
import { atom, useAtom, useAtomValue, type PrimitiveAtom } from "jotai";
import { TriangleAlert, X } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { BehindLine, briefTrayOpenAtom } from "./briefbehind";
import { behindLine, type BehindLineModel } from "./briefbehindline";
import { useBehindDwell } from "./briefdwell";
import { briefFleet } from "./brieffleet";
import { BRIEFING_FIXTURES } from "./briefingfixtures";
import {
    ackableRuns,
    buildAttentionQueue,
    effectiveCursor,
    projectBriefing,
    SEVEN_DAYS_MS,
    withoutSettledChunks,
    type ActiveWorkRow,
} from "./briefingmodel";
import {
    briefingCursorAtom,
    briefingFixtureAtom,
    briefingStateAtom,
    briefRestoreConsumedAtom,
    loadBriefing,
    refreshBriefing,
    stateRpcTimeoutMs,
} from "./briefingstore";
import { initiativeGroups } from "./briefinitiativegroups";
import { InitiativesRegion } from "./briefinitiatives";
import {
    effortOps,
    initiativeLineId,
    moveToProjectItems,
    mutationRunner,
    revealChanges,
    type EffortWrites,
    type MutationDeps,
} from "./briefmutations";
import { briefListNav, historyRows, resolveBriefCursor, trayRows } from "./briefnav";
import { REGIONS, showInitiativeMenu, type RegionId } from "./briefprimitives";
import { BriefProfileModal } from "./briefprofileview";
import { ackAll, actOnQueue, openQueueRow, startAutonomy, type QueueActionDeps } from "./briefqueueactions";
import { briefRestorePlan } from "./briefrestore";
import {
    ackKey,
    filterLines,
    initiativeLine,
    initiativeMatcher,
    initiativeProjects,
    keepsProject,
    kindLabels,
    lineKindCounts,
    projectCountLabels,
    runIdOf,
    runKindLegs,
    withoutSettledRows,
    workProjectCount,
    type BriefLine,
    type LineTarget,
    type RunKindFilter,
} from "./briefrows";
import { groupUnderConductors, liveRunKindCounts, runsThatNeedYou, sessionLine, sessionWindow } from "./briefrunrows";
import { RunsRegion } from "./briefruns";
import { endedRunReadsAtom, runHoldersAtom, runReadsAtom } from "./briefrunstore";
import { REGION_LABEL } from "./briefstyle";
import { BriefToastView } from "./brieftoast";
import { BriefToolbar } from "./brieftoolbar";
import { briefUndo, effortKey, pendingDeleteKeysAtom, settleChunk, settledChunksAtom } from "./briefundo";
import { WaitingTrayView } from "./briefwaiting";
import type { TrayItem } from "./briefwaitingtray";
import { mergeEffort } from "./effortmerge";
import { buildEffortCard, type EffortCardModel } from "./effortmodel";
import {
    actOnAutonomy,
    addChunkAt,
    archivedEffortsAtom,
    deleteEffort,
    loadArchivedEfforts,
    moveChunk,
    moveChunkToStage,
    removeChunks,
    renameChunk,
    setChunkStage,
    setChunkStatus,
    setEffortProject,
    setEffortStatus,
    unarchiveEffort,
} from "./effortstore";
import { freshKeys } from "./freshrows";
import { type PeekFocus } from "./graphfocus";
import { GraphPeek } from "./graphpeek";
import { hubHistoryAtom } from "./hubhistorytab";
import { waitsByCardAtom } from "./initiativewaitsstore";
import { initiativeResume, type InitiativeResume } from "./initiativework";
import { briefLaunchCommand, workOnInitiative } from "./initiativeworkaction";
import {
    briefCollapsedConductorsAtom,
    briefEffortIndexAtom,
    briefGraphRecordAtom,
    briefProfileAtom,
    closeGraphPeek,
    graphPeekOpenAtom,
    hubInitiativeEditAtom,
    openHubTab,
    seedHubHistory,
    setHubNarrow,
    showHubHistory,
    type InitiativeEdit,
} from "./jarvisstore";
import { persistedSubjectAtom } from "./jarvissubjectstore";
import { JiraCheckDialog } from "./jiracheckdialog";
import { fixLand } from "./landfix";
import { openOrPeek, openOrPeekAddress, openTarget } from "./openref";
import { LAND_TIMEOUT_MS } from "./petactrun";
import { dismissPetBubble } from "./petstore";
import { AVATAR_SURFACE_REACH_PX } from "./petview";
import { loadTaskList, taskListAtom } from "./tasksstore";

// module scope, not useState: a j/k cursor that reset on every glance at another surface would be worse
// than none.
// Cast per this repo's convention: under the pinned jotai, atom<T | undefined>(undefined) infers a
// read-only Atom, and the setter is only callable once it is a PrimitiveAtom.
const briefCursorAtom = atom<string | undefined>(undefined) as PrimitiveAtom<string | undefined>;

// Which regions the user has opened past their window. Module scope for the same reason as the cursor:
// the Brief unmounts on every surface switch, and a region that silently re-collapsed while you were
// reading a record would be worse than one that never opened.
const briefExpandedAtom = atom<Partial<Record<RegionId, boolean>>>({});

// Whether Runs shows its runs older than seven days. Module scope for the same reason as the two above.
const briefStaleOpenAtom = atom(false);

// which kind of run Runs shows; module scope for the same reason
const briefRunKindAtom = atom<RunKindFilter>("all") as PrimitiveAtom<RunKindFilter>;
// which project Initiatives shows, null for every one; module scope for the same reason
const briefInitiativeProjectAtom = atom<string | null>(null) as PrimitiveAtom<string | null>;
// the project groups open past their cap, and whether the quiet projects are unfolded; module scope for the same reason
const briefOpenGroupsAtom = atom<Set<string>>(new Set<string>());
const briefFoldedOpenAtom = atom(false);

// stable empties, so a region with no rows does not churn the memos that read it
const NO_HISTORY: BehindLineModel["history"] = { since: [], earlierToday: [], days: [] };
const NO_STANDINGS: Record<string, AgentStanding> = {};

// the effortstore writes the mutation layer goes through, and the RPCs Waiting's in-place buttons send
const EFFORT_WRITES: EffortWrites = {
    setEffortStatus,
    actOnAutonomy,
    setEffortProject,
    unarchiveEffort,
    deleteEffort,
    setChunkStatus,
    renameChunk,
    moveChunk,
    moveChunkToStage,
    removeChunks,
    setChunkStage,
    addChunkAt,
};
const QUEUE_RPC: QueueActionDeps["rpc"] = {
    dagAction: (data) => RpcApi.DagActionCommand(TabRpcClient, data),
    // an unverified run's row leaves at the click, and a refused write brings it back. Dismissing a held land is the
    // same command, but its row waits for the server.
    ackRun: async (data) => {
        if (data.land) {
            return RpcApi.AckRunCommand(TabRpcClient, data);
        }
        settleChunk(ackKey(data.runid), true);
        try {
            await RpcApi.AckRunCommand(TabRpcClient, data);
        } catch (e) {
            settleChunk(ackKey(data.runid), false);
            throw e;
        }
    },
    // the list drops a chunk's row, or takes it back, at its next read: at once rather than at the next poll
    setChunkStatus: async (...args) => {
        await setChunkStatus(...args);
        fireAndForget(loadAttention);
    },
    setMeta: (data) => RpcApi.SetMetaCommand(TabRpcClient, data),
    landRun: (data) => RpcApi.LandRunCommand(TabRpcClient, data, { timeout: LAND_TIMEOUT_MS }),
    // the workspace lets an answer start a new conductor when the last one's tab was closed
    effortAuto: (data) =>
        RpcApi.EffortAutoCommand(
            TabRpcClient,
            { workspaceid: globalStore.get(atoms.workspaceId), ...data },
            { timeout: stateRpcTimeoutMs }
        ),
    effortMerge: (data) => mergeEffort(data.effortoid),
};

// the runs some rows name, the same array while they name the same ones: an atom is made per list, and the rows are
// rebuilt on every roster change
function useRunIds(rows: { oref: string | null }[]): string[] {
    const ids = [...new Set(rows.flatMap((r) => runIdOf(r.oref) || []))];
    return useMemo(() => ids, [ids.join()]);
}
const NO_ROWS: { oref: string }[] = [];

// The regions scroll as one column, so a cursor moved off-screen has to be brought back.
function scrollToCursor() {
    document.querySelector('[data-jarvis-brief-cursor="true"]')?.scrollIntoView({ block: "nearest" });
}
// a reveal's panes grow over the macro duration, so what it landed on is not in place before this
const REVEAL_SETTLED_MS = MOTION.durMacro * 1000 + 60;
const SETTLED_FRAMES = 5;
// a column that never comes to rest still gets its scroll
const SETTLE_CAP_MS = 2000;

// under load the panes are still growing past the macro duration, so this waits for the cursor's row and the
// column's height to hold still. The row's place is read in the column's content, so the user's scrolling does not count
function scrollToCursorOnceSettled() {
    const deadline = performance.now() + SETTLE_CAP_MS;
    let last = "";
    let still = 0;
    const frame = () => {
        const column = document.querySelector("[data-jarvis-brief-scroll]");
        const row = document.querySelector('[data-jarvis-brief-cursor="true"]');
        const now =
            column != null && row != null
                ? `${Math.round(row.getBoundingClientRect().top + column.scrollTop)}:${column.scrollHeight}`
                : "";
        still = now !== "" && now === last ? still + 1 : 0;
        last = now;
        if (still >= SETTLED_FRAMES || performance.now() >= deadline) {
            scrollToCursor();
            return;
        }
        requestAnimationFrame(frame);
    };
    requestAnimationFrame(frame);
}

const INITIATIVE_LINE_PREFIX = initiativeLineId("effort:");

export function BriefSurface({ model }: { model: AgentsViewModel }) {
    // the briefing pipeline, unchanged from briefingview: one load per entry, a dwell-gated visit ack,
    // the memoized projection, the DEV fixture seam, and the live attention read.
    const { snapshot, loading, error } = useAtomValue(briefingStateAtom);
    const fixture = useAtomValue(briefingFixtureAtom);
    const liveAgents = useAtomValue(model.agentsAtom);
    const liveAttention = useAtomValue(needsYouAtomFor(model));
    const liveStandings = useAtomValue(standingsAtomFor(model));

    useEffect(() => {
        loadBriefing();
    }, []);

    // DEV-only: the resource-linking scenario's seams (linkingdevhooks.ts)
    useEffect(() => {
        if (import.meta.env.DEV) {
            void import("./linkingdevhooks").then((m) => m.installLinkingDevHooks(model));
        }
    }, [model]);

    // The lists the Brief's boot restore validates against. Loaded here rather than inherited: in the Brief
    // composition the Subjects column does not mount, and that column is what loads both of these today.
    useEffect(() => {
        loadTaskList();
        loadChannels();
    }, []);

    // Boot restore, Brief edition. A stored record opens its tab; a stored channel is forgotten (briefrestore.ts).
    // One-shot: this surface unmounts on every nav switch, and a restore that re-ran would re-open a tab the user had
    // closed.
    const storedSubject = useAtomValue(persistedSubjectAtom);
    const channels = useAtomValue(channelsAtom);
    const dossiers = useAtomValue(taskListAtom);
    const [restoreConsumed, consumeRestore] = useAtom(briefRestoreConsumedAtom);

    useEffect(() => {
        if (restoreConsumed) {
            return;
        }
        const plan = briefRestorePlan(storedSubject, {
            channels: channels?.map((c) => c.oid) ?? null,
            dossiers: dossiers?.map((d) => d.id) ?? null,
        });
        if (plan.action === "wait") {
            return;
        }
        consumeRestore(true);
        if (plan.action === "record") {
            openHubTab({ kind: "record", dossierId: plan.id });
            return;
        }
        globalStore.set(persistedSubjectAtom, null);
    }, [storedSubject, dossiers, channels, restoreConsumed, consumeRestore]);

    // the visit ack waits on the Behind you line being read, not loaded (briefdwell.ts)
    const setBehindEl = useBehindDwell(snapshot?.complete === true, snapshot?.queryStartedAt);

    // Hub's workspace pane: History first, its rest state. A row that would leave the index under its minimum beside
    // the pane at its width draws the pane as its strip, and an open expands it over the index
    useEffect(seedHubHistory, []);
    const hubWs = useAtomValue(workspaceAtom(HUB_PANE));
    const hubPanePx = useAtomValue(hubWorkspaceWidthAtom);
    const [rowRef, , rowRect] = useDimensionsWithCallbackRef<HTMLDivElement>();
    const rowPx = rowRect?.width ?? null;
    const narrow = rowPx != null && rowPx - paneWidth(hubPanePx, Number.POSITIVE_INFINITY) < MIN_TRANSCRIPT_PX;
    const measuredNarrow = rowPx == null ? null : narrow;
    useEffect(() => {
        setHubNarrow(measuredNarrow);
        return () => setHubNarrow(null);
    }, [measuredNarrow]);
    const hubShape = narrow && !hubWs.expanded ? "strip" : paneShape(hubWs);
    const hubSide = useKeyboardSide(model, HUB_PANE, narrow);
    const hubMarked = paneHoldsKeys(hubSide, hubShape);
    // narrow, closing a tab returns the pane to its strip
    const hubTabCount = hubWs.tabs.length;
    const lastTabCount = useRef(hubTabCount);
    useEffect(() => {
        if (narrow && hubTabCount < lastTabCount.current) {
            setWorkspaceExpanded(HUB_PANE, false);
        }
        lastTabCount.current = hubTabCount;
    }, [narrow, hubTabCount]);
    const activeHubTab = hubWs.tabs.find((t) => tabKey(t) === hubWs.active);
    const openRunId = activeHubTab?.kind === "run" ? activeHubTab.runId : undefined;
    // the initiative whose tab the pane shows: its row reads selected
    const openEffortId = activeHubTab?.kind === "initiative" ? activeHubTab.effortId : undefined;
    const selectedInitiative = openEffortId != null ? initiativeLineId("effort:" + openEffortId) : null;

    const agents = fixture != null ? BRIEFING_FIXTURES[fixture].agents : liveAgents;
    // a fixture's agents are in no roster, so each reads by its own state
    const standings = fixture != null ? NO_STANDINGS : liveStandings;
    // the plan-gate modal reads the roster out of this atom, and the Stage was its only writer
    useEffect(() => {
        setDagModalAgentsContext(model, agents);
    }, [model, agents]);
    // mark seen moves the visit cursor at once and the snapshot's on the reload, so Behind you reads the later
    // of the two. A fixture's window is its own: the visit cursor stored on this machine would empty it.
    const visitCursor = useAtomValue(briefingCursorAtom);
    const cursorTs =
        snapshot != null ? effectiveCursor(snapshot.actualCursor, fixture != null ? null : visitCursor) : 0;
    const model_ = useMemo(() => {
        if (snapshot == null) {
            return null;
        }
        return projectBriefing({
            state: snapshot.state,
            agents,
            standings,
            actualCursor: cursorTs,
            queryStartedAt: snapshot.queryStartedAt,
            sevenDaysAgo: snapshot.queryStartedAt - SEVEN_DAYS_MS,
        });
    }, [snapshot, agents, standings, cursorTs]);

    // a fixture seeds attention the same way it seeds the roster, so every fixture previews the queue.
    const attention = fixture != null ? BRIEFING_FIXTURES[fixture].attention : liveAttention;
    // the full projection, not the drawn rows: a blocked chunk on an initiative behind a fold still joins its card. A
    // chunk Unblock or Done just settled is gone from here at the click, as its Waiting row is (withoutSettledRows), so
    // the two agree before the snapshot catches up.
    const settled = useAtomValue(settledChunksAtom);
    const efforts = useMemo(
        () =>
            model_ != null && snapshot != null
                ? withoutSettledChunks(model_.efforts, settled, snapshot.queryStartedAt)
                : [],
        [model_, snapshot, settled]
    );
    // memoized because the j/k controller below is registered per identity: recomputing these every
    // render would re-register it every render.
    const queue = useMemo(
        () =>
            model_ != null
                ? withoutSettledRows(
                      buildAttentionQueue({ attention, efforts, blockers: model_.blockers, agents }),
                      settled
                  )
                : [],
        [model_, efforts, attention, agents, settled]
    );

    // Each region opens at its cap and the region's own control opens the rest in place. The caps stay
    // display-side so the overflow count is what was actually hidden from the rows above it.
    // a search reaches every fold: a match hidden behind "+N more" would read as no match
    const [query, setQuery] = useState("");
    const filtering = query.trim() !== "";
    const [expanded, setExpanded] = useAtom(briefExpandedAtom);
    const toggleRegion = useCallback(
        (id: RegionId) => setExpanded((prev) => ({ ...prev, [id]: prev[id] !== true })),
        [setExpanded]
    );
    const sessionsOpen = expanded.sessions === true;

    // archived initiatives come off the effort list, not the briefing, and show only on request
    const [showArchived, setShowArchived] = useState(false);
    const archivedSummaries = useAtomValue(archivedEffortsAtom);
    const archivedCards = useMemo(() => archivedSummaries.map(buildEffortCard), [archivedSummaries]);
    useEffect(() => {
        fireAndForget(loadArchivedEfforts);
    }, []);
    const [pickedProject, setPickedProject] = useAtom(briefInitiativeProjectAtom);
    const projectCards = useMemo(
        () => (showArchived ? [...efforts, ...archivedCards] : efforts),
        [efforts, archivedCards, showArchived]
    );
    const projectOptions = useMemo(() => initiativeProjects(projectCards), [projectCards]);
    // while filtering, each chip counts the initiatives the filter keeps of its own
    const projectLabels = useMemo(
        () => projectCountLabels(projectCards, filtering ? projectCards.filter(initiativeMatcher(query)) : null),
        [projectCards, filtering, query]
    );
    // a pick whose last initiative went away reads as every project rather than an empty region
    const project = pickedProject != null && projectOptions.includes(pickedProject) ? pickedProject : null;
    const [openGroups, setOpenGroups] = useAtom(briefOpenGroupsAtom);
    const [foldedOpen, setFoldedOpen] = useAtom(briefFoldedOpenAtom);
    // a delete waiting out its undo window is already gone as far as the reader is concerned
    const pendingDeletes = useAtomValue(pendingDeleteKeysAtom);
    const initiatives = useMemo(() => {
        const kept = (c: EffortCardModel) => !pendingDeletes.has(effortKey(c.oref));
        return {
            live: efforts.filter(kept),
            archived: archivedCards.filter(kept),
            project,
            open: openGroups,
            foldedOpen,
            now: snapshot?.queryStartedAt ?? 0,
        };
    }, [efforts, archivedCards, pendingDeletes, project, openGroups, foldedOpen, snapshot]);
    const groups = useMemo(
        () =>
            initiativeGroups({
                ...initiatives,
                archived: showArchived ? initiatives.archived : [],
                matches: initiativeMatcher(query),
            }),
        [initiatives, showArchived, query]
    );
    const drawnCards = useMemo(() => groups.groups.flatMap((g) => g.rows.map((r) => r.card)), [groups]);
    const [runKind, setRunKind] = useAtom(briefRunKindAtom);
    const projects = useAtomValue(projectsAtom);
    // what each run says of itself, read off the run: the snapshot's item is as old as the snapshot, and carries no land
    const runIds = useRunIds(model_?.activeRuns ?? NO_ROWS);
    const runReads = useAtomValue(useMemo(() => runReadsAtom(runIds), [runIds]));
    const runHolders = useAtomValue(useMemo(() => runHoldersAtom(runIds), [runIds]));
    const leads = useAtomValue(runIndexAtom).byId;
    const needsYou = useMemo(() => runsThatNeedYou(attention, (id) => leads.get(id)?.id ?? id), [attention, leads]);
    const lineOf = useCallback(
        (r: ActiveWorkRow, now: number) => {
            const runId = runIdOf(r.oref) ?? "";
            return sessionLine(r, now, runReads.get(runId), runHolders.get(runId));
        },
        [runReads, runHolders]
    );
    const sessions = useMemo(
        () =>
            model_ == null
                ? { rows: [], more: 0 }
                : sessionWindow(
                      runKindLegs(model_, runKind),
                      sessionsOpen || filtering,
                      Date.now(),
                      projects,
                      needsYou
                  ),
        [model_, sessionsOpen, runKind, filtering, projects, needsYou]
    );
    // the chips count what the head's "N live" counts; the stale fold states the rest. While filtering, each
    // counts its live lines the filter keeps, of every kind, since the chips are how you switch kind.
    const runKinds = useMemo(() => {
        const now = Date.now();
        const total = liveRunKindCounts(model_ ?? { activeRuns: [], directAgents: [] }, now, needsYou);
        if (model_ == null || !filtering) {
            return { total: total.all, labels: kindLabels(total, null) };
        }
        const live = sessionWindow(model_, true, now, projects, needsYou)
            .rows.map((r) => lineOf(r, now))
            .filter((l) => !l.stale);
        return { total: total.all, labels: kindLabels(total, lineKindCounts(filterLines(live, query))) };
    }, [model_, filtering, query, projects, needsYou, lineOf]);
    // moment 1: which rows are new to YOU. Excludes History deliberately: its own group label already says
    // which of its rows are since your last visit.
    const freshInitiatives = useMemo(
        () =>
            freshKeys(
                drawnCards.map((e) => ({ key: e.oref, ts: e.updatedts })),
                cursorTs
            ),
        [drawnCards, cursorTs]
    );
    const freshWaiting = useMemo(
        () =>
            freshKeys(
                queue.map((q) => ({ key: q.key, ts: q.ts })),
                cursorTs
            ),
        [queue, cursorTs]
    );
    const freshSessions = useMemo(
        () =>
            freshKeys(
                sessions.rows.map((r) => ({ key: r.key, ts: r.ts })),
                cursorTs
            ),
        [sessions, cursorTs]
    );

    // moment 2: only ids that arrive while the snapshot's identity is unchanged animate in. A refresh
    // reseeds silently, which is what stops a whole-snapshot swap from firing N entrances at once; the
    // live attention poll still lands a new waiting row against an unchanged key. Committed in a layout
    // effect rather than during render because the render pass can run twice (motiontokens.ts).
    const entranceIds = [
        ...queue.map((q) => q.key),
        // every effort rather than the window: opening the region is not news arriving, so the rows it
        // adds must not animate in as if they had
        ...efforts.map((e) => e.oref),
        ...sessions.rows.map((r) => r.key),
    ];
    const entranceKey = snapshot?.queryStartedAt?.toString();
    const entranceRef = useRef(initialEntranceState());
    const { animate: entering } = computeEntrances(entranceRef.current, entranceKey, entranceIds);
    const entranceIdsKey = entranceIds.join(",");
    useLayoutEffect(() => {
        entranceRef.current = computeEntrances(entranceRef.current, entranceKey, entranceIds).state;
    }, [entranceIdsKey, entranceKey]);

    // The filter and the one-region view narrow what is drawn, and the nav ids are the drawn lines' own, so
    // j/k can never land on a row the filter hid.
    const [only, setOnly] = useState<RegionId | null>(null);
    const [staleOpen, setStaleOpen] = useAtom(briefStaleOpenAtom);
    // the one earlier day History has open, by its chip's label
    const [historyDay, setHistoryDay] = useState<string | null>(null);
    const [trayOpen, setTrayOpen] = useAtom(briefTrayOpenAtom);
    // the atom outlives the surface, and coming back to the Hub should not find the tray still over it
    useEffect(() => () => setTrayOpen(false), [setTrayOpen]);
    const toggleOnly = (id: RegionId) => setOnly((cur) => (cur === id ? null : id));
    // leaving the Brief or the app inside the window still performs the delete the user did not undo;
    // beforeunload is best-effort, the RPCs are already in flight when the page goes
    useEffect(() => {
        const flush = () => void briefUndo.flushAll();
        window.addEventListener("beforeunload", flush);
        return () => {
            window.removeEventListener("beforeunload", flush);
            flush();
        };
    }, []);
    // History folds a run into its initiative by title and names a row's project
    const effortIndex = useAtomValue(briefEffortIndexAtom);
    const projectList = useAtomValue(projectListAtom);
    // a run it says started can still be going
    const startedIds = useRunIds(model_?.delta ?? NO_ROWS);
    const endedIds = useRunIds(model_?.shipped ?? NO_ROWS);
    const startedReads = useAtomValue(useMemo(() => runReadsAtom(startedIds), [startedIds]));
    const endedReads = useAtomValue(useMemo(() => endedRunReadsAtom(endedIds), [endedIds]));
    const historyReads = useMemo(() => new Map([...startedReads, ...endedReads]), [startedReads, endedReads]);
    const behind = useMemo(
        () =>
            model_ == null
                ? null
                : behindLine({
                      delta: model_.delta,
                      shipped: model_.shipped,
                      queue,
                      cursorTs,
                      now: Date.now(),
                      context: { efforts: effortIndex, projects, runs: historyReads },
                      // a fixture brings its own cursor, whatever this machine has stored
                      firstVisit: fixture == null && visitCursor == null,
                  }),
        [model_, queue, cursorTs, effortIndex, projects, historyReads, fixture, visitCursor]
    );
    const history = useMemo(
        () => historyRows(behind?.history ?? NO_HISTORY, query, historyDay),
        [behind, query, historyDay]
    );
    const tray = useMemo(() => trayRows({ queue, projects, now: Date.now() }, query), [queue, projects, query]);
    const conductors = useAtomValue(conductorsAtom);
    const collapsedConductors = useAtomValue(briefCollapsedConductorsAtom);
    const waits = useAtomValue(useMemo(() => waitsByCardAtom(model, drawnCards), [model, drawnCards]));
    const lines = useMemo(() => {
        const now = Date.now();
        const flat = filterLines(
            sessions.rows.map((r) => lineOf(r, now)),
            query
        );
        return {
            initiatives: drawnCards.map((c) => initiativeLine(c, now, waits.get(c.oref))),
            sessions: groupUnderConductors({
                lines: flat,
                agents,
                conductors,
                runConductor: Object.fromEntries((model_?.activeRuns ?? []).map((r) => [r.oid, r.conductorEffort])),
                collapsed: collapsedConductors,
                standings,
            }),
            // the head's "N live" counts runs and agents, folded or not, never a conductor row that only groups them
            liveN: flat.filter((l) => !l.stale).length,
        };
    }, [drawnCards, waits, sessions, lineOf, query, agents, conductors, model_, collapsedConductors, standings]);
    const staleCount = lines.sessions.filter((l) => l.stale).length;
    const view = useMemo(() => {
        const shows = (id: RegionId) => only == null || only === id;
        // a search reaches the folded runs too: a match hidden behind the fold would read as no match
        const sessionLines = staleOpen || filtering ? lines.sessions : lines.sessions.filter((l) => !l.stale);
        const visible: BriefLine[] = [
            ...(shows("initiatives") ? lines.initiatives : []),
            ...(shows("sessions") ? sessionLines : []),
        ];
        return { shows, sessionLines, visible };
    }, [lines, only, staleOpen, filtering]);

    const [storedCursor, setStoredCursor] = useAtom(briefCursorAtom);
    // The open Waiting tray's rows are all j/k walks. They keep a cursor of their own, so opening it does not lose
    // the place in the regions under it.
    const popoverLines = trayOpen ? tray.drawn : null;
    const [popoverCursor, setPopoverCursor] = useState<string | undefined>(undefined);
    const navIds = useMemo(() => (popoverLines ?? view.visible).map((l) => l.id), [popoverLines, view.visible]);
    const cursor = resolveBriefCursor(navIds, popoverLines != null ? popoverCursor : storedCursor);
    const setCursor = useCallback(
        (id: string) => {
            if (id.startsWith("behind:") || id.startsWith("waiting:")) {
                setPopoverCursor(id);
                return;
            }
            setStoredCursor(id);
        },
        [setStoredCursor]
    );
    // the row menu's writes report through the undo toast, as its status ops do: no plan is drawn under the row
    const mutationDeps = useMemo<MutationDeps>(() => {
        const setError = (msg: string | null) => {
            if (msg != null) {
                briefUndo.error(msg);
            }
        };
        return {
            store: EFFORT_WRITES,
            undo: briefUndo,
            run: mutationRunner(setError),
            setError,
            // a deleted initiative's tab goes with it
            closeInitiative: (lineId) =>
                closeWorkspaceTab(
                    HUB_PANE,
                    tabKey({ kind: "initiative", effortId: lineId.slice(INITIATIVE_LINE_PREFIX.length) })
                ),
        };
    }, []);
    // a click hands its event over, so Ctrl peeks the row's target instead
    const openLine = useCallback(
        (target: LineTarget, e?: React.MouseEvent) => {
            if (target == null) {
                return;
            }
            if ("queue" in target) {
                const queue = target.queue;
                fireAndForget(() =>
                    queue.kind === "channel"
                        ? openOrPeek(
                              model,
                              { kind: "channel", channelId: queue.channelId, runId: queue.runId ?? undefined },
                              e
                          )
                        : openOrPeekAddress(model, queue.oref, e)
                );
                return;
            }
            fireAndForget(() => openOrPeekAddress(model, target.oref, e));
        },
        [model]
    );
    // a chunk opens inside its initiative's tab, on Plan with the chunk open (openref.ts)
    const openChunk = useCallback(
        (effortOref: string, chunk: string) =>
            fireAndForget(() =>
                openTarget(model, { kind: "effort", effortId: effortOref.replace(/^effort:/, ""), chunk })
            ),
        [model]
    );
    // Opening an initiative's tab, from its row or from anywhere the router lands one, selects its row: whatever hides
    // it (a picked project, a fold, Show archived off, the filter, another region's only) changes at once, and the
    // cursor lands on it. Once per opened initiative, so a filter typed afterwards is the user's own; false, and
    // nothing changed, while its card has not loaded, so the reveal waits for the briefing or archived list.
    const revealInitiative = useCallback(
        (oref: string): boolean => {
            const change = revealChanges({ ...initiatives, oref, showArchived, query, only });
            if (!change.found) {
                return false;
            }
            if (change.clearProject) {
                setPickedProject(null);
            }
            if (change.openGroup != null) {
                const group = change.openGroup;
                setOpenGroups((prev) => new Set(prev).add(group));
            }
            if (change.unfoldProjects) {
                setFoldedOpen(true);
            }
            if (change.showArchived) {
                setShowArchived(true);
            }
            if (change.clearQuery) {
                setQuery("");
            }
            if (change.clearOnly) {
                setOnly(null);
            }
            setStoredCursor(initiativeLineId(oref));
            setTimeout(scrollToCursorOnceSettled, REVEAL_SETTLED_MS);
            return true;
        },
        [initiatives, showArchived, query, only, setPickedProject, setOpenGroups, setFoldedOpen, setStoredCursor]
    );
    const revealedEffort = useRef<string | undefined>(undefined);
    useEffect(() => {
        if (openEffortId === revealedEffort.current) {
            return;
        }
        if (openEffortId == null || revealInitiative("effort:" + openEffortId)) {
            revealedEffort.current = openEffortId;
        }
    }, [openEffortId, revealInitiative]);
    // an act that opens something closes the tray over it; one done in place leaves it open
    const queueDeps: QueueActionDeps = {
        rpc: QUEUE_RPC,
        undo: briefUndo,
        openLine: (target) => {
            setTrayOpen(false);
            openLine(target);
        },
        openAsk: (agentId) => {
            setTrayOpen(false);
            const asker = agents.find((a) => a.id === agentId);
            if (asker != null) {
                openAsk(model, asker);
            }
        },
        openChunk: (oref, label) => {
            setTrayOpen(false);
            openChunk(oref, label);
        },
        settle: settleChunk,
        fixLand: async (runId) => {
            await fixLand(model, runId);
            setTrayOpen(false);
        },
        openReport: (path) => {
            setTrayOpen(false);
            fireAndForget(() => openFileInCode(model, path));
        },
        launch: () => ({ workspaceid: globalStore.get(atoms.workspaceId), runtime: briefLaunchCommand().runtime }),
    };
    // Ctrl still peeks the initiative, as every other row's click does
    const openWaiting = (item: TrayItem, e?: React.MouseEvent) => {
        if (e?.ctrlKey) {
            openLine(item.line.target, e);
        } else {
            openQueueRow(queueDeps, item.queue, item.line);
        }
    };
    const cursorLine = useMemo(
        () => (popoverLines ?? view.visible).find((l) => l.id === cursor) ?? null,
        [popoverLines, view.visible, cursor]
    );
    // Enter opens the row under the cursor; a Waiting row acts as its click does
    const activateCursor = useCallback(() => {
        const target = cursorLine?.target;
        if (target == null) {
            return;
        }
        const item = tray.groups.flatMap((g) => g.items).find((i) => i.line.id === cursorLine?.id);
        if (item != null) {
            openWaiting(item);
        } else {
            openLine(target);
        }
    }, [cursorLine, tray, openWaiting, openLine]);
    // memoized because the controller is registered per identity. Typing never reaches here: list keys
    // are off in a field.
    useSurfaceListNav(
        useMemo<ListNavController>(
            () => briefListNav({ navIds, cursor, setCursor, cursorLine, activate: activateCursor }),
            [navIds, cursor, setCursor, cursorLine, activateCursor]
        )
    );
    useEffect(scrollToCursor, [cursor]);

    const fleet = briefFleet(agents);

    // The profile modal is open on a project the palette can name, so it lives in jarvisstore. The detail
    // sheet draws the surface's active subject, so what is open lives in the subject store instead.
    const [profileTarget, setProfileTarget] = useAtom(briefProfileAtom);

    // The surface's own keys: the run switcher, the record band, the composer's i/Escape, and
    // the graph peek. The Stage used to register these for a composition that no longer exists.
    const jarvisBindings = useMemo(() => buildJarvisBindings(), []);
    useKeybindings(jarvisBindings);

    // Where the graph peek opens: the record the peek's map button named. The Brief has no Stage subject
    // and no thread, so with no record named the peek opens on nothing rather than guessing one.
    const graphRecord = useAtomValue(briefGraphRecordAtom);
    const graphOpen = useAtomValue(graphPeekOpenAtom);
    const graphFocus = useMemo<PeekFocus>(() => ({ dossierId: graphRecord ?? null, runORef: null }), [graphRecord]);
    const projectCount = workProjectCount(snapshot?.state.projects?.map((p) => p.project) ?? [], projects ?? {});
    const liveN = lines.liveN;

    // History names a run's initiative from the efforts the Brief has
    useEffect(() => {
        globalStore.set(
            briefEffortIndexAtom,
            new Map(
                [...efforts, ...archivedCards].map((e) => [
                    e.oref.replace(/^effort:/, ""),
                    { oref: e.oref, title: e.title, chunkStages: e.chunkStages, ticket: e.ticket ?? "" },
                ])
            )
        );
    }, [efforts, archivedCards]);
    // Work on reads the live initiatives only: an archived one is finished, so it offers nothing to resume
    const liveCards = useMemo(() => new Map(efforts.map((e) => [e.oref, e])), [efforts]);
    const cardOf = (l: BriefLine) =>
        l.target != null && "oref" in l.target ? liveCards.get(l.target.oref) : undefined;
    const resumeOf = (l: BriefLine): InitiativeResume | undefined => {
        const c = cardOf(l);
        return c != null ? initiativeResume(c.oref.replace(/^effort:/, ""), agents) : undefined;
    };
    const showMenuFor = (l: BriefLine, ev: React.MouseEvent) => {
        const live = cardOf(l);
        const card =
            live ?? archivedCards.find((c) => l.target != null && "oref" in l.target && c.oref === l.target.oref);
        const oref = l.target != null && "oref" in l.target ? l.target.oref : "";
        const effortId = oref.replace(/^effort:/, "");
        // rename and details live on the initiative's tab, so the menu opens it and its head starts the edit
        const editInTab = (edit: InitiativeEdit["edit"]) => () => {
            setCursor(l.id);
            openHubTab({ kind: "initiative", effortId });
            globalStore.set(hubInitiativeEditAtom, { effortId, edit });
        };
        showInitiativeMenu({ oid: oref.startsWith("effort:") ? effortId : "", title: l.title }, ev, {
            openActivity: (oref) => openLine({ oref }),
            work: live != null ? () => void workOnInitiative(model, live) : undefined,
            rename: editInTab("rename"),
            details: editInTab("details"),
            status: card != null ? { value: card.status, ops: effortOps(mutationDeps, card.oref, card) } : undefined,
            move:
                card != null
                    ? moveToProjectItems(
                          mutationDeps,
                          card.oref,
                          card.project ?? "",
                          projectList.map((p) => p.name)
                      )
                    : undefined,
        });
    };
    const firstLoad = snapshot == null && loading;
    const loadFailed = snapshot == null && error != null;
    const staleSnapshot = snapshot != null && error != null;
    const missingLegs = model_?.health.missingLegs ?? [];
    // History, published for the pane's History tab, which mounts outside this render
    const runsMissing = missingLegs.includes("Runs");
    useEffect(() => {
        globalStore.set(
            hubHistoryAtom,
            behind == null
                ? null
                : {
                      behind,
                      rows: history,
                      runsMissing,
                      filtering,
                      openDay: historyDay,
                      onDay: setHistoryDay,
                      cursor: undefined,
                      onOpen: openLine,
                  }
        );
    }, [behind, history, runsMissing, filtering, historyDay, openLine]);
    useEffect(() => () => globalStore.set(hubHistoryAtom, null), []);

    // "Where we were" closes once the rows are in use, on input only: the cursor's own scrollIntoView scrolls the
    // container too, on mount and on every cursor move, and that is not the user moving on
    const dismissResume = () => dismissPetBubble("resume");

    return (
        <div data-jarvis-region="brief" className="absolute inset-0 flex flex-col bg-background">
            <BriefToolbar
                model={model}
                query={query}
                onQuery={setQuery}
                hits={view.visible.length + (popoverLines?.length ?? 0)}
                profileOpen={profileTarget != null}
                onOpenProfile={() => setProfileTarget("")}
                projectCount={projectCount}
                waiting={model_ != null ? tray.total : null}
                trayOpen={trayOpen}
                onTray={setTrayOpen}
                tray={
                    <WaitingTrayView
                        model={model}
                        rows={tray}
                        entering={entering}
                        fresh={freshWaiting}
                        cursor={cursor}
                        onOpen={openWaiting}
                        onAct={(item, act) => fireAndForget(() => actOnQueue(queueDeps, item.queue, item.line, act))}
                        onAckAll={(group) =>
                            fireAndForget(() => ackAll(queueDeps, ackableRuns(group.items.map((i) => i.queue))))
                        }
                    />
                }
                fleetLine={fleet.line}
            />
            {/* both bands push the surface down, so height belongs in the animation rather than a cut */}
            <AnimatePresence initial={false}>
                {staleSnapshot ? (
                    <motion.div
                        key="stale"
                        variants={paneReveal}
                        initial="initial"
                        animate="animate"
                        exit="exit"
                        data-jarvis-brief-band="stale"
                        className="flex flex-none items-center gap-2 overflow-hidden border-b border-edge-faint px-[22px] py-1 font-mono text-[10.5px] text-error"
                    >
                        <X size={12} aria-hidden className="flex-none" />
                        refresh failed — showing the previous snapshot
                    </motion.div>
                ) : null}
                {missingLegs.length > 0 ? (
                    <motion.div
                        key="partial"
                        variants={paneReveal}
                        initial="initial"
                        animate="animate"
                        exit="exit"
                        data-jarvis-brief-band="partial"
                        className="flex flex-none items-center gap-2 overflow-hidden border-b border-edge-faint px-[22px] py-1 font-mono text-[10.5px] text-asking"
                    >
                        <TriangleAlert size={12} aria-hidden className="flex-none" />
                        <span className="min-w-0 truncate">
                            Partial snapshot: couldn't read {missingLegs.join(", ")}. Behind you stays unread until a
                            full load.
                        </span>
                        <button
                            type="button"
                            data-jarvis-brief-partial-retry
                            onClick={refreshBriefing}
                            className="flex-none cursor-pointer text-accent-soft hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                        >
                            Retry
                        </button>
                    </motion.div>
                ) : null}
            </AnimatePresence>
            {/* @container, not a media query: a width rule here is about how much SURFACE the index has left, and the
                window is not the surface. The pane measures the same row. */}
            <div ref={rowRef} data-keyboard-side={hubSide} className="@container relative flex min-h-0 flex-1">
                {/* the index's side. Expanded, the pane covers it, and it stays laid out so its scroll and cursor hold */}
                <div
                    className={cn(
                        "flex min-h-0 min-w-0 flex-col",
                        hubShape === "expanded" ? "invisible absolute inset-0" : "relative flex-1"
                    )}
                    {...takeSide(null)}
                >
                    <div
                        data-jarvis-brief-scroll
                        // the pet sits over the bottom-right corner: the rows end with its reach of room, so any
                        // row-end control scrolls clear of it, and "Where we were" closes once the rows are in use
                        style={{ paddingBottom: AVATAR_SURFACE_REACH_PX + 20 }}
                        onWheel={dismissResume}
                        onTouchMove={dismissResume}
                        onPointerDown={dismissResume}
                        onKeyDown={dismissResume}
                        className="flex min-h-0 min-w-0 flex-1 flex-col gap-[22px] overflow-y-auto px-[22px] pt-4"
                        aria-live="polite"
                    >
                        <AnimatePresence initial={false}>
                            {loadFailed ? (
                                <motion.div
                                    key="load-error"
                                    variants={paneReveal}
                                    initial="initial"
                                    animate="animate"
                                    exit="exit"
                                    data-jarvis-brief-state="error"
                                    className="flex flex-col gap-2 overflow-hidden rounded-[10px] border border-border bg-surface px-4 py-3"
                                >
                                    <span className="text-[13px] font-semibold text-ink-hi">
                                        Couldn't load your work state.
                                    </span>
                                    <span className="text-[12px] text-secondary">{error}</span>
                                    <button
                                        type="button"
                                        onClick={refreshBriefing}
                                        className="mt-1 w-fit cursor-pointer rounded-[7px] border border-border bg-surface-raised px-2.5 py-1 text-[11px] font-semibold text-secondary hover:text-ink-hi focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                                    >
                                        Retry
                                    </button>
                                </motion.div>
                            ) : null}
                        </AnimatePresence>
                        {/* mode="wait" so the skeleton is gone before the regions arrive: the two cross-faded in
                    place would read as a double exposure of the same headings. The skeleton blocks'
                    own animate-pulse is unchanged. */}
                        <AnimatePresence mode="wait" initial={false}>
                            {firstLoad ? (
                                <motion.div
                                    key="skeleton"
                                    initial={{ opacity: 0 }}
                                    animate={{ opacity: 1 }}
                                    exit={{ opacity: 0 }}
                                    transition={{ duration: MOTION.durMicro, ease: MOTION.easeFluid }}
                                    data-jarvis-brief-state="loading"
                                    className="flex min-h-0 flex-1 flex-col gap-[22px]"
                                >
                                    {Object.entries(REGIONS).map(([id, r]) => (
                                        <div key={id} className="flex min-h-0 flex-1 flex-col gap-2">
                                            <span className={cn(REGION_LABEL, "text-feed-label")}>{r.label}</span>
                                            <Skeleton className="min-h-12 flex-1 rounded-[10px]" />
                                        </div>
                                    ))}
                                </motion.div>
                            ) : null}
                            {model_ != null ? (
                                <motion.div
                                    key="regions"
                                    initial={{ opacity: 0 }}
                                    animate={{ opacity: 1 }}
                                    exit={{ opacity: 0 }}
                                    transition={{ duration: MOTION.durMicro, ease: MOTION.easeFluid }}
                                    className="flex flex-col gap-[22px]"
                                >
                                    {behind != null && only == null ? (
                                        <BehindLine
                                            lineRef={setBehindEl}
                                            behind={behind}
                                            runsMissing={missingLegs.includes("Runs")}
                                            onOpenLatest={openLine}
                                            historyShown={hubWs.active === "history"}
                                            onHistory={showHubHistory}
                                        />
                                    ) : null}
                                    {view.shows("initiatives") ? (
                                        <InitiativesRegion
                                            groups={groups}
                                            lines={lines.initiatives}
                                            empty={efforts.length === 0 && archivedCards.length === 0}
                                            missing={missingLegs.includes("Initiatives")}
                                            only={only === "initiatives"}
                                            onOnly={() => toggleOnly("initiatives")}
                                            projects={{
                                                options: projectOptions,
                                                labels: projectLabels,
                                                picked: project,
                                                onPick: setPickedProject,
                                            }}
                                            filtering={filtering}
                                            entering={entering}
                                            fresh={freshInitiatives}
                                            cursor={cursor}
                                            selected={selectedInitiative}
                                            resumeOf={resumeOf}
                                            onWork={(l) => {
                                                const c = cardOf(l);
                                                if (c != null) {
                                                    void workOnInitiative(model, c);
                                                }
                                            }}
                                            onRunAutonomously={(l) => {
                                                const c = cardOf(l);
                                                if (c != null) {
                                                    fireAndForget(() => startAutonomy(queueDeps, c));
                                                }
                                            }}
                                            onContextMenu={showMenuFor}
                                            onOpen={(l, e) => {
                                                setCursor(l.id);
                                                openLine(l.target, e);
                                            }}
                                            onToggleGroup={(p) =>
                                                setOpenGroups((prev) => {
                                                    const next = new Set(prev);
                                                    if (!next.delete(p)) {
                                                        next.add(p);
                                                    }
                                                    return next;
                                                })
                                            }
                                            foldedOpen={foldedOpen}
                                            onToggleFolded={() => setFoldedOpen(!foldedOpen)}
                                            archived={
                                                initiatives.archived.filter((c) => keepsProject(project, c.project))
                                                    .length
                                            }
                                            showArchived={showArchived}
                                            onToggleArchived={() => setShowArchived(!showArchived)}
                                        />
                                    ) : null}
                                    {view.shows("sessions") ? (
                                        <RunsRegion
                                            model={model}
                                            lines={view.sessionLines}
                                            empty={sessions.rows.length === 0}
                                            missing={missingLegs.includes("Runs")}
                                            runKind={runKind}
                                            onRunKind={setRunKind}
                                            runCounts={runKinds.labels}
                                            runTotal={runKinds.total}
                                            liveN={liveN}
                                            only={only === "sessions"}
                                            onOnly={() => toggleOnly("sessions")}
                                            filtering={filtering}
                                            entering={entering}
                                            fresh={freshSessions}
                                            cursor={cursor}
                                            sheetOpen={openRunId != null}
                                            stageRunId={openRunId}
                                            openLine={openLine}
                                            onOpenChunk={openChunk}
                                            staleCount={staleCount}
                                            staleOpen={staleOpen}
                                            onToggleStale={() => setStaleOpen(!staleOpen)}
                                            more={sessions.more}
                                            expanded={sessionsOpen}
                                            onToggleMore={() => toggleRegion("sessions")}
                                        />
                                    ) : null}
                                </motion.div>
                            ) : null}
                        </AnimatePresence>
                    </div>
                </div>
                {hubWs.tabs.length > 0 ? (
                    <WorkspacePane
                        model={model}
                        paneKey={HUB_PANE}
                        agent={null}
                        ws={hubWs}
                        availablePx={rowPx}
                        widthAtom={hubWorkspaceWidthAtom}
                        narrow={narrow}
                        marked={hubMarked}
                    />
                ) : null}
                <BriefToastView />
            </div>
            {/* The same overlay the Stage used to mount, with the Brief's own exits: a run or a graph-selected record
                opens its tab in Hub's pane. */}
            <AnimatePresence>
                {graphOpen ? (
                    <GraphPeek
                        key="brief-graph-peek"
                        model={model}
                        focus={graphFocus}
                        canOpenRuns
                        onOpenRecord={(id) => openHubTab({ kind: "record", dossierId: id })}
                        onClose={closeGraphPeek}
                    />
                ) : null}
            </AnimatePresence>
            {/* keyed by project so an open on a named project starts there, not on the last one picked */}
            <BriefProfileModal
                key={profileTarget ?? ""}
                open={profileTarget != null}
                initialChannelId={profileTarget ?? ""}
                onClose={() => setProfileTarget(null)}
            />
            <JiraCheckDialog model={model} />
            {/* the plan-gate modal, mounted here because the Stage was the surface that hosted it */}
            <DagModal />
        </div>
    );
}
