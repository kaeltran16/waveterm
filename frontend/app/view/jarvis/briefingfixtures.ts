// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0
//
// DEV-only briefing fixtures: five load states a human and the CDP verify:ui harness can render
// without a backend. The `load` states are real WorkState shapes — the projection and the view must not
// special-case them — and the timestamps hang off a fixed `now` so the shots are deterministic. Compiled
// out of production builds (only reachable through the briefingFixtureAtom seam, which import.meta.env.DEV
// gates).
import type { AgentAskQuestion, AgentVM } from "@/app/view/agents/agentsviewmodel";
import { chunkKey, missingLegs } from "./briefingmodel";
import type { BriefingLoadState } from "./briefingstore";

export type BriefingFixtureName =
    | "normal"
    | "attention"
    | "empty"
    | "partial"
    | "failed"
    | "act"
    | "review"
    | "initiatives"
    | "keyless-one"
    | "keyless-two"
    | "autonomy"
    | "hub"
    | "hub-stopped";
export interface BriefingFixture {
    load: BriefingLoadState;
    agents: AgentVM[];
    // the waiting-on-you queue reads the needs-you list, not the snapshot, so a fixture has to
    // seed it separately or the queue is invisible in every fixture state.
    attention: AttentionItem[];
}

const DAY = 24 * 60 * 60 * 1000;
const NOW = Date.now();

// effort leg fixtures: shared by the briefing projection tests and the dev/CDP fixture states
// (non-UUID oids are fine here — these never flow through ParseORef server-side)
export const EFFORT_FIXTURES: EffortSummary[] = [
    {
        oref: "effort:scenario-gate",
        title: "Scenario gate clearance",
        status: "active",
        done: 2,
        total: 8,
        activechunk: "Phase 3",
        updatedts: NOW - DAY,
        chunks: [
            { label: "Phase 1", status: "done" },
            { label: "Phase 2", status: "done" },
            { label: "Phase 3", status: "active" },
            { label: "Phase 4", status: "deferred" },
            { label: "Phase 5", status: "blocked" },
            { label: "Phase 6", status: "skipped" },
            { label: "Phase 7", status: "pending" },
            { label: "Phase 8", status: "pending" },
        ],
    },
    {
        oref: "effort:reflux",
        title: "Reflux state-layer migration",
        status: "active",
        done: 0,
        total: 14,
        activechunk: "jotai store extraction",
        updatedts: NOW - 2 * DAY,
        chunks: Array.from({ length: 14 }, (_, i) => ({
            label: `slice ${i + 1}`,
            status: i === 0 ? "active" : "pending",
        })),
    },
];

const agents: AgentVM[] = [
    {
        id: "tab-direct",
        name: "loom",
        task: "polish the composer",
        state: "working",
        agent: "claude",
        project: "waveterm",
        activeMs: 4 * 60_000,
    },
];

const normalState: WorkState = {
    projects: [
        {
            project: "waveterm",
            active: [
                {
                    project: "waveterm",
                    kind: "run",
                    title: "Ship the landing briefing",
                    detail: "status: executing",
                    ts: NOW - 2 * DAY,
                    navtarget: "run:r-briefing-1",
                    workerorefs: ["tab:tab-run"],
                },
                {
                    project: "waveterm",
                    kind: "run",
                    title: "Port the usage charts",
                    detail: "status: blocked",
                    ts: NOW - 3 * DAY,
                    navtarget: "run:r-briefing-2",
                },
                {
                    project: "",
                    kind: "blocker",
                    title: "Unify the vault scope model",
                    detail: "needs decision on collection scoping",
                    ts: NOW - DAY,
                    navtarget: "task:d-briefing-1",
                },
            ],
            shipped: [
                {
                    project: "waveterm",
                    runoid: "r-briefing-shipped",
                    goal: "Memory recentralization",
                    summary: "vault is the single source of truth",
                    completedts: NOW - DAY,
                },
            ],
            events: [],
            delta: [
                {
                    ts: NOW - 2 * DAY,
                    kind: "run-created",
                    project: "waveterm",
                    title: "Ship the landing briefing",
                    detail: "status: executing",
                    navtarget: "run:r-briefing-1",
                },
                {
                    ts: NOW - DAY,
                    kind: "run-done",
                    project: "waveterm",
                    title: "Memory recentralization",
                    detail: "vault is the single source of truth",
                    navtarget: "run:r-briefing-shipped",
                },
                { ts: NOW - 3 * DAY, kind: "decision", title: "chose sqlite over a second store" },
            ],
        },
    ],
    sources: { runs: true, sessions: true, dossiers: true, efforts: true, attention: "volatile" },
    efforts: EFFORT_FIXTURES,
};

const attentionState: WorkState = {
    projects: [
        {
            project: "waveterm",
            active: [
                ...(normalState.projects[0].active ?? []),
                {
                    project: "waveterm",
                    kind: "attention",
                    title: "the ask bridge",
                    detail: "Review: check the diff",
                    ts: NOW - DAY,
                    navtarget: "run:r-briefing-1",
                },
            ],
            shipped: normalState.projects[0].shipped,
            events: [],
            delta: [
                ...(normalState.projects[0].delta ?? []),
                {
                    ts: NOW - DAY,
                    kind: "attention",
                    title: "the ask bridge",
                    detail: "Review: check the diff",
                    navtarget: "run:r-briefing-1",
                },
            ],
        },
    ],
    sources: { runs: true, sessions: true, dossiers: true, efforts: true, attention: "volatile" },
    efforts: EFFORT_FIXTURES,
};

// the runs and efforts legs failed: the server degrades each to empty and says so in sources
const partialState: WorkState = {
    projects: normalState.projects.map((p) => ({
        ...p,
        active: (p.active ?? []).filter((a) => a.kind !== "run"),
        shipped: [],
    })),
    sources: { runs: false, sessions: true, dossiers: true, efforts: false, attention: "volatile" },
};

const emptyState: WorkState = {
    projects: [],
    sources: { runs: true, sessions: true, dossiers: true, efforts: true, attention: "volatile" },
};

const loaded = (state: WorkState, cursor = NOW - 7 * DAY): BriefingLoadState => ({
    snapshot: {
        state,
        queryStartedAt: NOW,
        actualCursor: cursor,
        complete: missingLegs(state.sources).length === 0,
    },
    loading: false,
    error: null,
});

// one of each shape the queue can take: a held land with a run to land on, an escalation, and a
// dag-blocked row carrying the error tone. The attribution, why-line and citations are written the way
// pkg/jarvis/attention.go composes them for these shapes — a fixture whose why-line no server would
// emit would verify a row the app cannot actually produce.
const attentionItems: AttentionItem[] = [
    {
        kind: "run-land-held",
        key: "run-land-held:r-briefing-1",
        channelid: "ch-briefing",
        channelname: "waveterm",
        runid: "r-briefing-1",
        source: "the ask bridge",
        text: "The run's branch was not merged back: the merge conflicts with main in pkg/agentask/encode.go",
        reason: "the merge conflicts with main in pkg/agentask/encode.go",
        action: "Review",
        phaseidx: 0,
        waitingsince: NOW - DAY,
        effortoid: "scenario-gate",
        chunklabel: "Phase 3",
        why: "The work is on wave/r-briefing-1. Clear the reason, then run `wsh runs land r-briefing-1`.",
    },
    {
        kind: "escalation",
        key: "esc:m-1",
        channelid: "ch-briefing",
        channelname: "waveterm",
        runid: "r-briefing-1",
        source: "frontend-e2e",
        text: "Confirm the CDP port override before I keep going.",
        action: "Decide",
        phaseidx: 0,
        waitingsince: NOW - 2 * 60 * 1000,
        effortoid: "scenario-gate",
        chunklabel: "Phase 3",
        why: "Jarvis escalated this instead of answering it; frontend-e2e is paused until it is decided.",
    },
    {
        kind: "dag-blocked",
        key: "dag-blocked:g-1",
        channelid: "ch-briefing",
        channelname: "waveterm",
        runid: "r-briefing-2",
        source: "usage charts",
        text: "3 consecutive failures — decide retry/skip.",
        action: "Review",
        phaseidx: 0,
        waitingsince: NOW - DAY,
        why: "5 of 9 tasks done. The group stays stopped until you retry or skip.",
    },
];

// "act": the shapes the Brief has to help you act on. Blockers of different ages with what each needs (one
// whose newer note says it cleared), quiet initiatives behind the fold, blocked runs a month old, a run
// attached to an initiative, a multi-paragraph goal, a report-markdown summary on a cwd path, and rows past
// every region's cap for the filter to reach.
const HOUR = 60 * 60 * 1000;
const actEffort = (
    oid: string,
    title: string,
    idle: number,
    chunks: EffortChunkSummary[],
    project = "waveterm"
): EffortSummary => ({
    oref: "effort:" + oid,
    title,
    project,
    status: "active",
    done: chunks.filter((c) => c.status === "done").length,
    total: chunks.length,
    updatedts: NOW - idle,
    chunks,
});
const ACT_EFFORTS: EffortSummary[] = [
    actEffort("act-rules", "Anomaly-to-rule pipeline", 3 * HOUR, [
        { label: "G9 draft the rule", status: "done" },
        {
            label: "G10 validate the G4 label",
            status: "blocked",
            blocked: { since: NOW - 22 * DAY, needs: "needs: the G4 label from the data team" },
        },
        {
            label: "S6 per-tenant soak",
            status: "blocked",
            blocked: {
                since: NOW - 14 * DAY,
                needs: "needs: a clean DEV soak",
                latest: { ts: NOW - 3 * DAY, text: "the empty-buffer blocker is gone on DEV" },
            },
        },
    ]),
    actEffort("act-cutover", "Pipeline cutover", 2 * DAY, [
        {
            label: "P2 cut traffic over",
            status: "blocked",
            blocked: { since: NOW - 2 * DAY, needs: "needs: an SRE window" },
        },
    ]),
    ...Array.from({ length: 4 }, (_, i) =>
        actEffort(`act-busy-${i}`, `Busy initiative ${i + 1}`, (i + 1) * HOUR, [{ label: "next", status: "active" }])
    ),
    actEffort("act-quiet-1", "Concurrent runs contract", 12 * DAY, [{ label: "C1", status: "pending" }]),
    actEffort("act-quiet-2", "Fold-hidden hypothesis tracker", 19 * DAY, [{ label: "H1", status: "pending" }]),
];
const ACT_GOAL =
    "Clean up the cockpit's run list so a cancelled run reads plainly.\n\nRead the run store first, then the view; keep the change small.";
const actState: WorkState = {
    projects: [
        {
            project: "C:\\Users\\dev\\IdeaProjects\\waveterm",
            active: Array.from({ length: 3 }, (_, i) => ({
                project: "C:\\Users\\dev\\IdeaProjects\\waveterm",
                kind: "run",
                title: `e2e quick run ${i + 1}`,
                detail: "status: blocked",
                ts: NOW - 27 * DAY,
                navtarget: `run:r-act-stale-${i}`,
                mode: "quick",
            })),
            shipped: [
                {
                    project: "C:\\Users\\dev\\IdeaProjects\\portfolio-redesign",
                    runoid: "r-act-shipped",
                    // past a tooltip's length, so the row's title must come from the report's H1 (brief-act 41)
                    goal: "Redesign the portfolio's hero so a visitor reads who it is for in one glance. Rebuild the layout in the hero component, keep the copy to two lines, check it at phone and desktop widths, and leave the rest of the page as it is.",
                    summary: "# Run report: Portfolio hero\n\n## Tasks\n- t-1: **rebuilt** the hero in `hero.tsx`",
                    completedts: NOW - 5 * HOUR,
                    hasreport: true,
                    effortoid: "act-rules",
                    chunklabel: "G9 draft the rule",
                    mode: "orchestrator",
                },
            ],
            events: [],
            delta: [
                {
                    ts: NOW - HOUR,
                    kind: "run-created",
                    project: "C:\\Users\\dev\\IdeaProjects\\waveterm",
                    title: "Unblock the G10 label check",
                    detail: "status: executing",
                    navtarget: "run:r-act-attached",
                    effortoid: "act-rules",
                },
                {
                    ts: NOW - 2 * HOUR,
                    kind: "effort-note",
                    project: "waveterm",
                    title: "Anomaly-to-rule pipeline",
                    detail: "G9 draft the rule · Drafted the rule. Next is the label.",
                    navtarget: "effort:act-rules",
                },
                {
                    ts: NOW - 3 * HOUR,
                    kind: "run-created",
                    project: "C:\\Users\\dev\\IdeaProjects\\waveterm",
                    title: ACT_GOAL,
                    detail: "status: cancelled",
                    navtarget: "run:r-act-cancelled",
                },
                ...Array.from({ length: 5 }, (_, i) => ({
                    ts: NOW - (2 + i) * DAY,
                    kind: "decision",
                    title: `filler decision ${i + 1}`,
                })),
                { ts: NOW - 6 * DAY - HOUR, kind: "decision", title: "dag-motion easing settled" },
            ],
        },
    ],
    sources: { runs: true, sessions: true, dossiers: true, efforts: true, attention: "volatile" },
    efforts: ACT_EFFORTS,
};
// a worker whose parent's tab closed: its answer waits here (pkg/jarvis/attention.go, brief-act 48)
const actAttention: AttentionItem[] = [
    {
        kind: "worker-orphan",
        key: "worker-orphan:t-act-orphan",
        oref: "tab:t-act-orphan",
        source: "fix login redirect",
        text: "Parent ended · Fixed the login redirect; the callback now keeps the return path.",
        action: "Acknowledge",
        phaseidx: 0,
        waitingsince: NOW - 2 * HOUR,
    },
];

// "review": the 11-05 code review's Waiting and Behind you findings (brief-act steps 12 on). A run-unverified
// pair and a held land read by their own kind words; the held land offers Retry land and Dismiss; an ask
// with no channel offers nothing. Behind you: six decisions in the "" project, which the server lists first,
// all older than a run and an initiative from today, and that initiative's 40 notes, which fold to one row.
const MIN = 60_000;
const REVIEW_PROJECT = "C:\\Users\\dev\\IdeaProjects\\waveterm";
const REVIEW_EFFORT = "review-notes";
const reviewRun = (kind: string, runid: string, source: string, text: string, reason?: string): AttentionItem => ({
    kind,
    key: `${kind}:${runid}`,
    channelid: "ch-review",
    channelname: "waveterm",
    runid,
    source,
    text,
    reason,
    action: "Review",
    phaseidx: 0,
    waitingsince: NOW - 2 * HOUR,
});
const REVIEW_ASKER: AgentVM = {
    id: "tab-review-asker",
    name: "review asker",
    task: "pick the first tenant",
    state: "asking",
    agent: "claude",
    project: "waveterm",
    blockedMs: 5 * MIN,
};
// a direct agent's ask: no channel, its tab in the oref, and the server's fallback word as the source (F2)
const REVIEW_AGENT_ASK_TEXT = "Can I rename the tenant table?";
const reviewAgentAsk: AttentionItem = {
    kind: "ask",
    key: "ask:review-agent",
    source: "agent",
    text: REVIEW_AGENT_ASK_TEXT,
    action: "Answer",
    phaseidx: 0,
    waitingsince: NOW - 30 * MIN,
    oref: "tab:" + REVIEW_ASKER.id,
};
const reviewAttention: AttentionItem[] = [
    reviewRun("run-unverified", "r-review-u1", "review unverified one", "The run landed but its Verify never ran."),
    reviewRun("run-unverified", "r-review-u2", "review unverified two", "The run landed but its Verify never ran."),
    reviewRun(
        "run-land-held",
        "r-review-held",
        "review held land",
        "The run's branch was not merged back: the merge conflicts with main in pkg/x.go",
        "the merge conflicts with main in pkg/x.go"
    ),
    {
        kind: "ask",
        key: "ask:review-standalone",
        source: "review standalone ask",
        text: "Which tenant goes first?",
        action: "Answer",
        phaseidx: 0,
        waitingsince: NOW - HOUR,
    },
    reviewAgentAsk,
];
// Runs: twelve orchestrator runs a week quiet beside two live quick runs, so the kind chips and the head's
// "N live" can disagree (F15), and an asking direct agent whose Answer goes to the agent (F6)
const reviewRuns = (n: number, tag: string, mode: string, age: number): ActiveWorkItem[] =>
    Array.from({ length: n }, (_, i) => ({
        project: REVIEW_PROJECT,
        kind: "run",
        title: `Review ${tag} ${mode} run ${i + 1}`,
        detail: "status: executing",
        ts: NOW - age - i * MIN,
        navtarget: `run:r-review-${tag}-${i + 1}`,
        mode,
    }));
// the work-state keys the server writes beside a project's path: the same project by name, a run worktree and
// "(none)" (F1). None holds work, so the regions read as before.
const noWork = (project: string) => ({ project, active: [], shipped: [], events: [], delta: [] });
const reviewState: WorkState = {
    projects: [
        {
            project: "",
            active: [],
            shipped: [],
            events: [],
            delta: Array.from({ length: 6 }, (_, i) => ({
                ts: NOW - (20 + i) * MIN,
                kind: "decision",
                title: `review decision ${i + 1}`,
            })),
        },
        {
            project: REVIEW_PROJECT,
            active: [...reviewRuns(12, "stale", "orchestrator", 10 * DAY), ...reviewRuns(2, "live", "quick", 20 * MIN)],
            shipped: [
                {
                    project: REVIEW_PROJECT,
                    runoid: "r-review-shipped",
                    goal: "Review shipped run",
                    summary: "shipped for the review fixture",
                    completedts: NOW - 3 * HOUR,
                    mode: "quick",
                },
                // more shipped runs for the run sheet to step through as History lists them (F16)
                ...Array.from({ length: 4 }, (_, i) => ({
                    project: REVIEW_PROJECT,
                    runoid: `r-review-shipped-${i + 1}`,
                    goal: `Review shipped run ${i + 1}`,
                    summary: "shipped for the review fixture",
                    completedts: NOW - (4 + i) * HOUR,
                    mode: "quick",
                })),
            ],
            events: [],
            delta: [
                {
                    ts: NOW - 10 * MIN,
                    kind: "run-created",
                    project: REVIEW_PROJECT,
                    title: "Review run from today",
                    detail: "status: executing",
                    navtarget: "run:r-review-today",
                },
                ...Array.from({ length: 40 }, (_, i) => ({
                    ts: NOW - 2 * MIN - i * 5000,
                    kind: "effort-note",
                    project: "waveterm",
                    title: "Review notes initiative",
                    detail: `N1 the note chunk · note ${40 - i} on the chunk.`,
                    navtarget: "effort:" + REVIEW_EFFORT,
                })),
            ],
        },
        noWork("waveterm"),
        noWork("C:\\Users\\dev\\AppData\\Local\\arc-wt\\5638249e-t-1"),
        noWork("(none)"),
    ],
    sources: { runs: true, sessions: true, dossiers: true, efforts: true, attention: "volatile" },
    efforts: [
        actEffort(REVIEW_EFFORT, "Review notes initiative", 2 * MIN, [
            { label: "N1 the note chunk", status: "active" },
        ]),
    ],
};

// "initiatives": ten initiatives over two projects in activity order A to J, H and I holding blocked chunks; with the
// review queue and three shipped runs, a filter has counts to narrow in Waiting, Initiatives and Shipped (F16).
const WINDOW_INITIATIVES = "ABCDEFGHIJ".split("").map((c) => `Window initiative ${c}`);
const initiativesState: WorkState = {
    projects: [
        {
            project: REVIEW_PROJECT,
            active: [],
            shipped: Array.from({ length: 3 }, (_, i) => ({
                project: REVIEW_PROJECT,
                runoid: `r-window-shipped-${i + 1}`,
                goal: `Window shipped run ${i + 1}`,
                summary: "shipped for the initiatives fixture",
                completedts: NOW - (i + 1) * HOUR,
                mode: i === 0 ? "orchestrator" : "quick",
            })),
            events: [],
            delta: [],
        },
    ],
    sources: { runs: true, sessions: true, dossiers: true, efforts: true, attention: "volatile" },
    efforts: WINDOW_INITIATIVES.map((title, i) =>
        actEffort(
            `window-${i + 1}`,
            title,
            (i + 1) * HOUR,
            i === 7 || i === 8
                ? [{ label: "W blocked", status: "blocked", blocked: { since: NOW - DAY, needs: "needs: a review" } }]
                : [{ label: "W next", status: "active" }],
            i % 2 === 0 ? "waveterm" : "portfolio"
        )
    ),
};

// "keyless-one" / "keyless-two": run items with no navtarget, whose rows have no id of their own. The second adds a
// newer keyless run above the first, so a row key that leaned on the other keyless rows would change (F11).
export const KEYLESS_RUN_GOAL = "Keyless run: started before its run id was known";
const keylessRun = (title: string, ts: number): ActiveWorkItem => ({
    project: "waveterm",
    kind: "run",
    title,
    detail: "status: executing",
    ts,
});
const keylessState = (items: ActiveWorkItem[]): WorkState => ({
    projects: [{ project: "waveterm", active: items, shipped: [], events: [], delta: [] }],
    sources: { runs: true, sessions: true, dossiers: true, efforts: true, attention: "volatile" },
});
const keylessFirst = keylessRun(KEYLESS_RUN_GOAL, NOW - 2 * HOUR);

// "autonomy": initiatives the conductor drives, in each state Hub draws (board Main of the autonomous
// initiatives plan). Waiting holds the five initiative cards and a chunk the conductor parked; Initiatives
// holds an auto row with the conductor's latest move, one whose start the CPU gate refused, two whose conductor's tab
// was closed (one waiting on a run, one on nothing), a paused row with a run finishing, and an ordinary row that
// offers Run autonomously.
export const AUTONOMY_FIXTURE = {
    auto: "Conductor mode",
    gated: "Ingest lag replay",
    closed: "Nightly eval sweep",
    asleep: "Nightly label drift",
    paused: "Cockpit polish follow-ups",
    checkin: "Detector rules",
    review: "Consumer lag alerts",
    held: "Detector calibration",
    done: "Boards follow-ups",
    stopped: "Alert digest by mail",
    ordinary: "Arc: no-transcript exited board follow-ups",
    parked: "DEV smoke of the packaged app",
    latest: "started Pause gate on run and worker starts",
    checkinOid: "auto-checkin",
    gatedOid: "auto-gated",
    closedOid: "auto-closed",
    closedRun: "Score the sweep against the holdout",
    pausedRun: "Even out the tile spacing",
    stoppedOid: "auto-stopped",
};
const autoEffort = (
    oid: string,
    title: string,
    idle: number,
    chunks: EffortChunkSummary[],
    autonomy?: EffortAutonomy,
    lastnote?: EffortLastNote
): EffortSummary => ({ ...actEffort(oid, title, idle, chunks), autonomy, lastnote });
const chunksOf = (done: number, rest: number, extra: EffortChunkSummary[] = []): EffortChunkSummary[] => [
    ...Array.from({ length: done }, (_, i) => ({ label: `landed ${i + 1}`, status: "done" })),
    ...extra,
    ...Array.from({ length: rest }, (_, i) => ({ label: `next ${i + 1}`, status: "pending" })),
];
const AUTO_REPORT = "C:\\Users\\dev\\vault\\efforts\\auto-review-report.md";

// The auto initiative's opened plan (board InitE3-Both): a chunk the kickoff did, runs done and live, a fork's
// chunk, two the conductor added after hand-off, and the parked one. Its Hub summary is derived from it below.
const HANDOFF = NOW - 3 * HOUR;
export const AUTO_PLAN_FIXTURE = {
    oid: "auto-live",
    buildingRun: "run:8e1f5a20-live",
    reviewingRun: "run:77a0c3d1-live",
    added: ["Initiative-level attention cards", "Lane merge flake in Final"],
    kickoff: "Kickoff: done line, non-goals, landing",
    fork: "Kickoff hand-off in the pane",
};
const planChunk = (label: string, status: string, stage: string, more: Partial<EffortChunk> = {}): EffortChunk => ({
    label,
    status,
    stage,
    updatedts: NOW - HOUR,
    ...more,
});
const PARKED_NEEDS = "needs a person: install on the DEV box";
const AUTO_LIVE_CHUNKS: EffortChunk[] = [
    planChunk(AUTO_PLAN_FIXTURE.kickoff, "done", "Start"),
    planChunk("Approvals on New initiative", "done", "Start", {
        workrefs: [{ kind: "run", oref: "run:2a90e7b4-done", ts: HANDOFF + 10 * MIN }],
    }),
    planChunk(AUTO_PLAN_FIXTURE.fork, "done", "Start", { owner: "fork" }),
    planChunk("Event push into the conductor", "done", "The conductor", {
        workrefs: [{ kind: "run", oref: "run:3c41aa07-done", ts: HANDOFF + 40 * MIN }],
    }),
    planChunk("Restart a stopped conductor", "active", "The conductor", {
        workrefs: [{ kind: "run", oref: AUTO_PLAN_FIXTURE.buildingRun, ts: NOW - 20 * MIN }],
    }),
    planChunk("Pause gate on run and worker starts", "active", "The conductor", {
        workrefs: [{ kind: "run", oref: AUTO_PLAN_FIXTURE.reviewingRun, ts: NOW - 2 * MIN }],
    }),
    planChunk(AUTO_PLAN_FIXTURE.added[0], "pending", "The conductor"),
    planChunk(AUTO_PLAN_FIXTURE.added[1], "pending", "Finish"),
    planChunk("Initiative branch sync before each chunk", "pending", "Finish"),
    planChunk("Final Merge through the land", "pending", "Finish"),
    planChunk("Doubling check-in", "pending", "Finish"),
    planChunk(AUTONOMY_FIXTURE.parked, "blocked", "Finish", {
        notes: [{ ts: NOW - 22 * MIN, text: `marked blocked · ${PARKED_NEEDS}` }],
    }),
];
// what the Hub summary carries of a planned chunk
const summaryChunk = (c: EffortChunk): EffortChunkSummary => ({
    label: c.label,
    status: c.status,
    stage: c.stage,
    owner: c.owner,
    workrefs: c.workrefs,
    ...(c.status === "blocked" ? { blocked: { since: NOW - 22 * MIN, needs: PARKED_NEEDS } } : {}),
});

const AUTONOMY_EFFORTS: EffortSummary[] = [
    autoEffort(
        AUTO_PLAN_FIXTURE.oid,
        AUTONOMY_FIXTURE.auto,
        2 * MIN,
        AUTO_LIVE_CHUNKS.map(summaryChunk),
        {
            state: "auto",
            baseline: 12,
            landing: "branch",
            branch: "wave/init-7c2e91ab",
            handoffts: HANDOFF,
            conductor: "tab:fixture-conductor",
        },
        { ts: NOW - 2 * MIN, text: AUTONOMY_FIXTURE.latest }
    ),
    // older than the check-in, which the auto-plan scenario needs among its project's four newest
    autoEffort(
        AUTONOMY_FIXTURE.gatedOid,
        AUTONOMY_FIXTURE.gated,
        11 * MIN,
        chunksOf(2, 4),
        {
            state: "auto",
            baseline: 6,
            landing: "main",
            handoffts: HANDOFF,
            conductor: "tab:fixture-gated",
            gatewait: { resource: "cpu", project: REVIEW_PROJECT, role: "worker", ts: NOW - 11 * MIN },
        },
        { ts: NOW - 13 * MIN, text: "sized the replay worker" }
    ),
    // its run is on no chunk, and one chunk has a wake
    autoEffort(
        AUTONOMY_FIXTURE.closedOid,
        AUTONOMY_FIXTURE.closed,
        13 * MIN,
        chunksOf(2, 2, [
            { label: "read the next sweep", status: "pending", wakets: new Date(2099, 0, 5, 9, 0).getTime() },
        ]),
        {
            state: "auto",
            baseline: 5,
            landing: "main",
            handoffts: HANDOFF,
            workspace: "fixture-ws",
            session: "fixture-session",
        },
        { ts: NOW - 14 * MIN, text: "started the scoring run" }
    ),
    autoEffort(
        "auto-paused",
        AUTONOMY_FIXTURE.paused,
        5 * MIN,
        chunksOf(1, 3, [
            {
                label: "tile spacing",
                status: "active",
                workrefs: [{ kind: "run", oref: "run:77a00000-paused", ts: NOW - 30 * MIN }],
            },
        ]),
        { state: "paused", pausedfrom: "auto", pausedts: NOW - 40 * MIN },
        { ts: NOW - 45 * MIN, text: "started run 77a0 on tile spacing" }
    ),
    autoEffort("auto-plain", AUTONOMY_FIXTURE.ordinary, 8 * MIN, [{ label: "relaunch kept tab", status: "active" }]),
    autoEffort(
        AUTONOMY_FIXTURE.checkinOid,
        AUTONOMY_FIXTURE.checkin,
        10 * MIN,
        chunksOf(4, 8),
        { state: "checkin", baseline: 6, checkints: NOW - 4 * MIN, handoffts: HANDOFF, landing: "main" },
        { ts: NOW - 6 * MIN, text: "added lane merge flake blocks Final on the branch" }
    ),
    autoEffort(
        "auto-review",
        AUTONOMY_FIXTURE.review,
        12 * MIN,
        chunksOf(9, 0),
        {
            state: "review",
            landing: "branch",
            branch: "wave/init-4c1e09ab",
            report: AUTO_REPORT,
            summary: "All 9 chunks landed on the branch. Final passed.",
        },
        { ts: NOW - 12 * MIN, text: "wrote the final report" }
    ),
    autoEffort(
        "auto-held",
        AUTONOMY_FIXTURE.held,
        HOUR,
        chunksOf(6, 0),
        {
            state: "review",
            landing: "branch",
            merge: { state: "held", reason: "Verify failed on the merged result" },
            report: AUTO_REPORT,
        },
        { ts: NOW - HOUR, text: "wrote the final report" }
    ),
    autoEffort(
        "auto-done",
        AUTONOMY_FIXTURE.done,
        3 * HOUR,
        chunksOf(5, 0),
        { state: "done", landing: "main", summary: "done line moved once", report: AUTO_REPORT },
        { ts: NOW - 3 * HOUR, text: "wrote the final report" }
    ),
    // its conductor's tab was closed, and Arc opens a new one for the next event
    autoEffort(
        "auto-asleep",
        AUTONOMY_FIXTURE.asleep,
        6 * HOUR,
        chunksOf(1, 3),
        { state: "auto", baseline: 4, landing: "main", handoffts: HANDOFF, workspace: "ws-fixture" },
        { ts: NOW - 6 * HOUR, text: "nothing to do until tomorrow" }
    ),
    // stopped at its check-in before anything was built
    autoEffort(
        AUTONOMY_FIXTURE.stoppedOid,
        AUTONOMY_FIXTURE.stopped,
        4 * HOUR,
        chunksOf(0, 5),
        {
            state: "review",
            landing: "branch",
            branch: "wave/init-9b3d20fe",
            report: AUTO_REPORT,
            summary: "Nothing built before the stop.",
            stoppedts: NOW - 5 * HOUR,
            nocommits: true,
            reportdata: {
                ts: NOW - 4 * HOUR,
                done: ["The digest goes out daily", "Each team gets its own", "A missed send pages"].map((text) => ({
                    text,
                    reading: "not met: stopped before it was built",
                })),
            },
        },
        { ts: NOW - 4 * HOUR, text: "wrote the final report" }
    ),
];
const autoCard = (kind: string, oid: string, ago: number, text: string, why: string, reason: string) => ({
    kind,
    key: `${kind}:${oid}`,
    effortoid: oid,
    // the server sends the initiative's title as the source (pkg/jarvis attentioninitiative.go)
    source: AUTONOMY_EFFORTS.find((e) => e.oref === "effort:" + oid)?.title ?? "",
    text,
    why,
    reason,
    action: "",
    phaseidx: 0,
    waitingsince: NOW - ago,
});
const autonomyAttention: AttentionItem[] = [
    autoCard(
        "initiative-checkin",
        AUTONOMY_FIXTURE.checkinOid,
        4 * MIN,
        "grew from 6 to 12 chunks. Keep going?",
        "4 landed · 2 live · 6 taken in since kickoff · newest: lane merge flake blocks Final on the branch",
        "nothing new starts"
    ),
    autoCard(
        "initiative-review",
        "auto-review",
        12 * MIN,
        "finished. Review the branch and merge.",
        "wave/init-4c1e09ab · 9 chunks landed · +2,184 −612 in 47 files · 3 went to follow-ups",
        "synced with main 12m ago"
    ),
    autoCard(
        "initiative-held",
        "auto-held",
        HOUR,
        "merge held: Verify failed on the merged result",
        "go test ./pkg/detector: 2 failing (TestOwnCutAutoencoder, TestQuietEntityAgg) · main untouched",
        "branch kept as it was"
    ),
    autoCard(
        "initiative-done",
        "auto-done",
        3 * HOUR,
        "finished, 5 chunks on main",
        'done line moved once: "drag keeps layout" dropped, a run showed it was never broken',
        "lands on main"
    ),
    autoCard(
        "initiative-review",
        AUTONOMY_FIXTURE.stoppedOid,
        4 * HOUR,
        "stopped, 0 of 3 done clauses met. Nothing to merge.",
        "wave/init-9b3d20fe · 0 chunks landed · +0 −0 in 0 files · 0 went to follow-ups",
        "synced with main 5h ago"
    ),
];
// the runs the closed and the paused initiative wait for. A row and a band read the loaded runs, which no briefing
// fixture fills, so the scenarios put these among them
const waitedRun = (id: string, title: string, effortOid: string): Run =>
    ({
        oid: id,
        id,
        version: 1,
        goal: title,
        title,
        status: "executing",
        mode: "orchestrator",
        projectpath: REVIEW_PROJECT,
        phases: [],
        createdts: NOW - 20 * MIN,
        conductoreffort: effortOid,
    }) as Run;
export const AUTONOMY_RUNS = {
    closed: waitedRun("auto-closed-run", AUTONOMY_FIXTURE.closedRun, AUTONOMY_FIXTURE.closedOid),
    paused: waitedRun("auto-paused-run", AUTONOMY_FIXTURE.pausedRun, "auto-paused"),
};
// the live runs on the auto initiative's chunks, as Runs lists them
const autoRun = (oref: string, title: string, status: string): ActiveWorkItem => ({
    project: REVIEW_PROJECT,
    kind: "run",
    title,
    detail: "status: " + status,
    ts: NOW - 20 * MIN,
    navtarget: oref,
    mode: "orchestrator",
});
const autonomyState: WorkState = {
    projects: [
        {
            project: REVIEW_PROJECT,
            active: [
                autoRun(AUTO_PLAN_FIXTURE.buildingRun, "Restart a stopped conductor", "executing"),
                autoRun(AUTO_PLAN_FIXTURE.reviewingRun, "Pause gate on run and worker starts", "awaiting-review"),
            ],
            shipped: [],
            events: [],
            delta: [],
        },
    ],
    sources: { runs: true, sessions: true, dossiers: true, efforts: true, attention: "volatile" },
    efforts: AUTONOMY_EFFORTS,
};

// The opened plans of the autonomy fixture's initiatives. A fixture oid never reaches EffortGetCommand, so the
// auto-plan scenario seeds the effort detail cache with these. The auto initiative's plan is AUTO_LIVE_CHUNKS; the
// others are their summaries' chunks, and a check-in's chunks past its baseline were added after hand-off.
function autonomyPlan(s: EffortSummary): Effort {
    const a = s.autonomy;
    const live = s.oref === "effort:" + AUTO_PLAN_FIXTURE.oid;
    const chunks: EffortChunk[] = live
        ? AUTO_LIVE_CHUNKS
        : (s.chunks ?? []).map((c) => ({ ...c, stage: c.stage ?? "", updatedts: NOW - HOUR }));
    const late = new Set(
        live ? AUTO_PLAN_FIXTURE.added : chunks.slice(a?.baseline ?? chunks.length).map((c) => c.label)
    );
    const events: EffortEvent[] = chunks.flatMap((c, i) => [
        { ts: late.has(c.label) ? HANDOFF + (62 + i) * MIN : HANDOFF - 30 * MIN, kind: "chunk-added", label: c.label },
        ...(c.label === AUTO_PLAN_FIXTURE.kickoff
            ? [{ ts: HANDOFF - 5 * MIN, kind: "chunk-done", label: c.label }]
            : []),
    ]);
    return {
        oid: s.oref.replace(/^effort:/, ""),
        version: 1,
        title: s.title,
        project: s.project,
        status: s.status,
        chunks,
        events,
        autonomy: a,
        createdts: HANDOFF - HOUR,
        updatedts: NOW,
        meta: {},
    } as Effort;
}
export const AUTONOMY_PLANS: Effort[] = AUTONOMY_EFFORTS.filter((e) => e.autonomy != null).map(autonomyPlan);

// "hub": the Hub polish boards' data (docs/superpowers/plans/2026-12-03-hub-polish.md). Nine projects, one busy
// (seven initiatives moved in 7 days, five quiet) and the rest in the shapes the boards draw: a moved and a quiet one,
// every conductor state, and four projects with nothing in a week. The cursor sits halfway through today and the
// shipped runs hang off the calendar day, so "today", "since you looked" and "earlier days" hold whatever the hour.
export const HUB_FIXTURE = {
    busyProject: "waveterm",
    opalProject: "opal",
    quietProjects: ["dotfiles", "vndev", "siem-parsers", "sandbox"],
    auto: "Hub polish: one column and the Waiting tray",
    autoOid: "hub-polish",
    ticketInTitle: "ARC-204 Keep the Jira link on the row",
    blocked: "Run time in state",
    openAgent: "Agent tree nesting",
    // paused by hand (the effort's status), apart from the one whose conductor is paused
    handPaused: "Remote phone page polish",
    conductorPaused: "Pause gate follow-ups",
    deferred: "Codex harness support",
    // the executing run the auto initiative's unstaged chunk names; the link itself is the run object's effortref
    linkedRun: { oid: "r-hub-exec", effortOid: "hub-polish", chunk: "Behind you line" },
    blockedRuns: { unlisted: "r-hub-blocked-1", listed: "r-hub-blocked-2" },
    unverifiedRuns: ["r-hub-sh-2", "r-hub-sh-3", "r-hub-sh-day1", "r-hub-sh-day2"],
    pathTitleRoot: "C:\\Users\\dev\\IdeaProjects\\waveterm",
    pathTitleRest: ".superpowers\\design\\hub-polish",
};
const hubPath = (project: string) => `C:\\Users\\dev\\IdeaProjects\\${project}`;
const HUB_DAY_START = new Date(NOW).setHours(0, 0, 0, 0);
const HUB_CURSOR = HUB_DAY_START + Math.floor((NOW - HUB_DAY_START) / 2);
const afterCursor = (share: number) => Math.floor(HUB_CURSOR + (NOW - HUB_CURSOR) * share);
const beforeCursor = (share: number) => Math.floor(HUB_DAY_START + (HUB_CURSOR - HUB_DAY_START) * share);
const noonDaysAgo = (days: number) => HUB_DAY_START - days * DAY + 12 * HOUR;

const hubEffort = (
    oid: string,
    title: string,
    project: string,
    idle: number,
    chunks: EffortChunkSummary[],
    more: Partial<EffortSummary> = {}
): EffortSummary => ({
    ...actEffort(oid, title, idle, chunks, project),
    activechunk: (chunks.find((c) => c.status === "active") ?? chunks.find((c) => c.status === "deferred"))?.label,
    ...more,
});
const hubChunks = (done: number, active: string | null, pending: number): EffortChunkSummary[] => [
    ...Array.from({ length: done }, (_, i) => ({ label: `landed ${i + 1}`, status: "done" })),
    ...(active != null ? [{ label: active, status: "active" }] : []),
    ...Array.from({ length: pending }, (_, i) => ({ label: `next ${i + 1}`, status: "pending" })),
];
const hubConductor = (state: string, more: Partial<EffortAutonomy> = {}): EffortAutonomy => ({
    state,
    landing: "branch",
    handoffts: NOW - 2 * DAY,
    ...more,
});
const hubNote = (ago: number, text: string): EffortLastNote => ({ ts: NOW - ago, text });
const HUB_REPORT = "C:\\Users\\dev\\vault\\efforts\\harbor-gates-report.md";

const HUB_EFFORTS: EffortSummary[] = [
    // waveterm, moved in the week
    hubEffort(
        HUB_FIXTURE.autoOid,
        HUB_FIXTURE.auto,
        "waveterm",
        2 * MIN,
        [
            { label: "landed 1", status: "done" },
            { label: "landed 2", status: "done" },
            {
                label: HUB_FIXTURE.linkedRun.chunk,
                status: "active",
                workrefs: [{ kind: "run", oref: "run:" + HUB_FIXTURE.linkedRun.oid, ts: NOW - 40 * MIN }],
            },
            { label: "Waiting tray under the chip", status: "pending" },
            {
                label: "Install on the DEV box",
                status: "blocked",
                blocked: {
                    since: NOW - 6 * HOUR,
                    needs: "needs a person: install on the DEV box",
                    latest: { ts: NOW - 2 * HOUR, text: "the installer needs the signing key; asked in chat" },
                },
            },
        ],
        {
            ticket: "ARC-212",
            autonomy: hubConductor("auto", {
                baseline: 4,
                branch: "wave/init-hub-polish",
                conductor: "tab:hub-conductor",
            }),
            lastnote: hubNote(2 * MIN, "started Behind you line on run r-hub-exec"),
        }
    ),
    hubEffort("hub-jira-link", HUB_FIXTURE.ticketInTitle, "waveterm", 3 * HOUR, hubChunks(1, "Link chip", 2), {
        ticket: "ARC-204",
    }),
    hubEffort(
        "hub-time-in-state",
        HUB_FIXTURE.blocked,
        "waveterm",
        5 * HOUR,
        [
            { label: "landed 1", status: "done" },
            {
                label: "Backfill statusts on old runs",
                status: "blocked",
                blocked: { since: NOW - 3 * DAY, needs: "needs: a decision on runs stored before the field" },
            },
            { label: "next 1", status: "pending" },
        ],
        { ticket: "ARC-198", lastnote: hubNote(5 * HOUR, "the old runs fall back to their creation time") }
    ),
    hubEffort(
        "hub-tree",
        HUB_FIXTURE.openAgent,
        "waveterm",
        20 * HOUR,
        hubChunks(2, "Nest workers under their lead", 2)
    ),
    hubEffort(
        "hub-pause-gate",
        HUB_FIXTURE.conductorPaused,
        "waveterm",
        6 * HOUR,
        hubChunks(2, "Gate on run starts", 1),
        {
            autonomy: hubConductor("paused", { pausedfrom: "auto", pausedts: NOW - 5 * HOUR }),
            lastnote: hubNote(6 * HOUR, "paused by you"),
        }
    ),
    hubEffort("hub-phone-page", HUB_FIXTURE.handPaused, "waveterm", 2 * DAY, hubChunks(2, "Relationship rows", 4), {
        status: "paused",
    }),
    hubEffort(
        "hub-usage-attr",
        "Usage by work attribution",
        "waveterm",
        4 * DAY,
        hubChunks(3, "Link a run to its chunk", 1),
        {
            ticket: "ARC-170",
        }
    ),
    // waveterm, quiet
    hubEffort("hub-pty-probe", "Mod live pty probe", "waveterm", 9 * DAY, hubChunks(1, null, 3)),
    hubEffort("hub-memory", "Memory recentralization", "waveterm", 14 * DAY, hubChunks(4, null, 2), {
        ticket: "ARC-171",
    }),
    hubEffort(
        "hub-codex",
        HUB_FIXTURE.deferred,
        "waveterm",
        20 * DAY,
        [
            { label: "landed 1", status: "done" },
            { label: "Spike the adapter", status: "deferred" },
            { label: "next 1", status: "pending" },
        ],
        { ticket: "ARC-150" }
    ),
    hubEffort("hub-worktree-audit", "Worktree cleanup audit", "waveterm", 26 * DAY, hubChunks(0, null, 3)),
    hubEffort("hub-vault-links", "Vault link checker", "waveterm", 31 * DAY, hubChunks(2, null, 1)),
    // opal: one moved, one quiet
    hubEffort("hub-opal-backoff", "Opal ingest backoff", "opal", 2 * DAY, hubChunks(1, "Jitter the retry", 2)),
    hubEffort("hub-opal-docs", "Opal schema docs", "opal", 15 * DAY, hubChunks(0, null, 2)),
    // a conductor in each remaining state
    hubEffort("hub-atlas-kickoff", "Atlas rules engine", "atlas", 30 * MIN, hubChunks(0, null, 1), {
        autonomy: hubConductor("kickoff", { handoffts: undefined }),
    }),
    hubEffort("hub-atlas-checkin", "Atlas label sync", "atlas", HOUR, hubChunks(4, "Reconcile labels", 7), {
        autonomy: hubConductor("checkin", { baseline: 6, checkints: NOW - 50 * MIN }),
        lastnote: hubNote(HOUR, "added the reconcile pass after the label audit"),
    }),
    hubEffort("hub-harbor-review", "Harbor deploy gates", "harbor", 2 * HOUR, hubChunks(7, null, 0), {
        autonomy: hubConductor("review", {
            branch: "wave/init-harbor-gates",
            report: HUB_REPORT,
            summary: "All 7 chunks landed on the branch. Final passed.",
        }),
        lastnote: hubNote(2 * HOUR, "wrote the final report"),
    }),
    hubEffort("hub-harbor-usage", "Harbor quota guard", "harbor", 5 * HOUR, hubChunks(2, "Guard the burst path", 2), {
        autonomy: hubConductor("usage", { usageresetts: NOW + 2 * HOUR }),
    }),
    hubEffort("hub-lumen-done", "Lumen billing export", "lumen", 3 * HOUR, hubChunks(5, null, 0), {
        autonomy: hubConductor("done", { landing: "main", summary: "exports land nightly", report: HUB_REPORT }),
        lastnote: hubNote(3 * HOUR, "wrote the final report"),
    }),
    hubEffort("hub-lumen-stopped", "Lumen retry audit", "lumen", DAY, hubChunks(1, "Audit the retry table", 2), {
        autonomy: hubConductor("stopped"),
    }),
    // projects with nothing in a week
    hubEffort("hub-dotfiles", "Shell profile split", "dotfiles", 12 * DAY, hubChunks(1, null, 2)),
    hubEffort("hub-vndev", "Detector GPU batch sizing", "vndev", 18 * DAY, hubChunks(0, null, 3)),
    hubEffort("hub-siem", "Parser pipeline review", "siem-parsers", 22 * DAY, hubChunks(2, null, 1)),
    hubEffort("hub-sandbox", "Spike: sqlite wal", "sandbox", 30 * DAY, hubChunks(0, null, 1)),
];

// what archivedEffortsAtom holds once the archived list loads: across projects and with none
export const HUB_ARCHIVED: EffortSummary[] = [
    ["hub-arch-vault", "Memory vault migration", "waveterm", 9 * DAY],
    ["hub-arch-jira", "Jira sync spike", "waveterm", 16 * DAY],
    ["hub-arch-opal", "Opal v1 launch", "opal", 40 * DAY],
    ["hub-arch-shell", "Shell profile cleanup", "dotfiles", 60 * DAY],
    ["hub-arch-scratch", "Scratch experiments", "", 25 * DAY],
    ["hub-arch-inbox", "Old inbox triage", "", 80 * DAY],
    // a fourth with no project, past the three a collapsed group shows
    ["hub-arch-notes", "Loose notes import", "", 90 * DAY],
    ["hub-arch-keys", "Key rotation reminder", "", 120 * DAY],
].map(([oid, title, project, idle]) => ({
    ...actEffort(oid as string, title as string, idle as number, hubChunks(3, null, 0), project as string),
    status: "archived",
}));

const hubRun = (
    project: string,
    oid: string,
    title: string,
    status: string,
    mode: string,
    ago: number,
    // how long it has been in its status, which is the time its row shows
    inState: number
): ActiveWorkItem => ({
    project: hubPath(project),
    kind: "run",
    title,
    detail: "status: " + status,
    ts: NOW - ago,
    statusts: NOW - inState,
    navtarget: "run:" + oid,
    mode,
});
const hubShipped = (
    project: string,
    runoid: string,
    goal: string,
    mode: string,
    completedts: number,
    more: Partial<ShippedItem> = {}
): ShippedItem => ({
    project: hubPath(project),
    runoid,
    goal,
    summary: `${goal}: shipped for the hub fixture`,
    completedts,
    mode,
    ...more,
});
const HUB_SHIPPED: ShippedItem[] = [
    hubShipped("waveterm", "r-hub-sh-1", "Trim the tree row", "quick", beforeCursor(0.3)),
    hubShipped("waveterm", "r-hub-sh-2", "Open tree links in the workspace pane", "orchestrator", beforeCursor(0.7), {
        effortoid: "hub-tree",
        chunklabel: "Nest workers under their lead",
        hasreport: true,
    }),
    hubShipped("waveterm", "r-hub-sh-3", "Review the hub design notes", "orchestrator", afterCursor(0.25)),
    hubShipped("opal", "r-hub-sh-4", "Add the jitter to the retry loop", "quick", afterCursor(0.55)),
    hubShipped("waveterm", "r-hub-sh-5", "Stamp the run's state time", "orchestrator", afterCursor(0.85), {
        effortoid: HUB_FIXTURE.autoOid,
        chunklabel: "landed 2",
    }),
    hubShipped("waveterm", "r-hub-sh-day1", "Cockpit thumbs flake", "quick", noonDaysAgo(1)),
    hubShipped("opal", "r-hub-sh-day1b", "Schema docs pass", "quick", noonDaysAgo(1) + HOUR),
    hubShipped("waveterm", "r-hub-sh-day2", "Usage by work table", "orchestrator", noonDaysAgo(2)),
    hubShipped("waveterm", "r-hub-sh-day2b", "Tab rename guard", "quick", noonDaysAgo(2) + HOUR),
    hubShipped("waveterm", "r-hub-sh-day3", "Vault sync retry", "quick", noonDaysAgo(3)),
    hubShipped("opal", "r-hub-sh-day4", "Batch the ingest writes", "orchestrator", noonDaysAgo(4)),
    hubShipped("waveterm", "r-hub-sh-day5", "Palette sections", "quick", noonDaysAgo(5)),
    hubShipped("waveterm", "r-hub-sh-day5b", "Palette recents", "quick", noonDaysAgo(5) + HOUR),
    hubShipped("waveterm", "r-hub-sh-day6", "Keybinding table", "quick", noonDaysAgo(6)),
];
// the delta's completion of each run shipped since the cursor, as the server sends it beside the shipped row
const hubRunsDone = (project: string): TimelineEvent[] =>
    HUB_SHIPPED.filter((s) => s.project === hubPath(project) && s.completedts >= HUB_CURSOR).map((s) => ({
        ts: s.completedts,
        kind: "run-done",
        project: s.project,
        title: s.goal,
        detail: s.summary,
        navtarget: "run:" + s.runoid,
        effortoid: s.effortoid,
    }));
const hubUnverified = (runid: string, source: string, why: string, ago: number): AttentionItem => ({
    kind: "run-unverified",
    key: "run-unverified:" + runid,
    channelid: "ch-hub",
    channelname: "waveterm",
    runid,
    source,
    text: "Finished, but 1 thing not verified.",
    action: "Acknowledge",
    phaseidx: 0,
    waitingsince: NOW - ago,
    why,
});
const hubCard = (kind: string, oid: string, text: string, why: string, ago: number): AttentionItem => ({
    kind,
    key: `${kind}:${oid}`,
    effortoid: oid,
    source: HUB_EFFORTS.find((e) => e.oref === "effort:" + oid)?.title ?? "",
    text,
    why,
    action: "",
    phaseidx: 0,
    waitingsince: NOW - ago,
});
const hubAttention: AttentionItem[] = [
    {
        kind: "ask",
        key: "ask:hub-asker",
        source: "agent",
        text: "Which tenant goes first?",
        action: "Answer",
        phaseidx: 0,
        waitingsince: NOW - 25 * MIN,
        oref: "tab:tab-hub-asker",
    },
    {
        kind: "dag-blocked",
        key: "dag-blocked:g-hub",
        channelid: "ch-hub",
        channelname: "opal",
        runid: HUB_FIXTURE.blockedRuns.listed,
        source: "Opal backoff rerun",
        text: "3 consecutive failures: decide retry/skip.",
        action: "Review",
        phaseidx: 0,
        waitingsince: NOW - 5 * HOUR,
        why: "5 of 9 tasks done. The group stays stopped until you retry or skip.",
    },
    hubUnverified(
        "r-hub-sh-2",
        "Open tree links in the workspace pane",
        "Not verified: the final stage skipped the CDP scenarios. Once read, acknowledge it with `wsh runs ack r-hub-sh-2`.",
        4 * HOUR
    ),
    hubUnverified(
        "r-hub-sh-3",
        `Review the hub design notes in ${HUB_FIXTURE.pathTitleRoot}\\${HUB_FIXTURE.pathTitleRest}`,
        "Not verified: no test covers the tray. Once read, acknowledge it with `wsh runs ack r-hub-sh-3`.",
        30 * MIN
    ),
    hubUnverified(
        "r-hub-sh-day1",
        "Cockpit thumbs flake",
        "Not verified: the run landed on a base that moved under it.",
        DAY
    ),
    hubUnverified(
        "r-hub-sh-day2",
        "Usage by work table",
        "Not verified: Verify ran on the worker's tree, not the merged result.",
        2 * DAY
    ),
    hubCard(
        "initiative-checkin",
        "hub-atlas-checkin",
        "grew from 6 to 11 chunks. Keep going?",
        "4 landed · 1 live · 5 taken in since kickoff · newest: reconcile pass",
        50 * MIN
    ),
    hubCard(
        "initiative-review",
        "hub-harbor-review",
        "finished. Review the branch and merge.",
        "wave/init-harbor-gates · 7 chunks landed · +1,204 −318 in 21 files",
        2 * HOUR
    ),
];
const HUB_AGENTS: AgentVM[] = [
    {
        id: "tab-hub-tree",
        name: "tree-nesting",
        task: "nest workers under their lead",
        state: "working",
        agent: "claude",
        project: "waveterm",
        activeMs: 12 * MIN,
        effortId: "hub-tree",
    },
    {
        id: "tab-hub-composer",
        name: "loom",
        task: "polish the composer",
        state: "working",
        agent: "claude",
        project: "waveterm",
        activeMs: 4 * MIN,
    },
    // a task that only repeats the tab name: the Runs row reads the name once
    {
        id: "tab-hub-probe",
        name: "probe",
        task: "probe",
        state: "working",
        agent: "pi",
        project: "opal",
        activeMs: 9 * MIN,
    },
    {
        id: "tab-hub-asker",
        name: "wire",
        task: "pick the first tenant",
        state: "asking",
        agent: "claude",
        project: "waveterm",
        blockedMs: 25 * MIN,
    },
];
const hubState: WorkState = {
    projects: [
        {
            project: hubPath("waveterm"),
            active: [
                hubRun(
                    "waveterm",
                    HUB_FIXTURE.blockedRuns.unlisted,
                    "Port the usage charts to the new store",
                    "blocked",
                    "orchestrator",
                    DAY,
                    2 * HOUR
                ),
                hubRun(
                    "waveterm",
                    HUB_FIXTURE.linkedRun.oid,
                    "Behind you line and History",
                    "executing",
                    "orchestrator",
                    40 * MIN,
                    25 * MIN
                ),
                hubRun("waveterm", "r-hub-quick-old-1", "e2e quick run 1", "executing", "quick", 9 * DAY, 8 * DAY),
                hubRun("waveterm", "r-hub-quick-old-2", "e2e quick run 2", "blocked", "quick", 12 * DAY, 11 * DAY),
            ],
            shipped: HUB_SHIPPED.filter((s) => s.project === hubPath("waveterm")),
            events: [],
            delta: [
                {
                    ts: afterCursor(0.1),
                    kind: "run-created",
                    project: hubPath("waveterm"),
                    title: "Behind you line and History",
                    detail: "status: executing",
                    navtarget: "run:" + HUB_FIXTURE.linkedRun.oid,
                    effortoid: HUB_FIXTURE.autoOid,
                },
                ...Array.from({ length: 3 }, (_, i) => ({
                    ts: afterCursor(0.3 + i * 0.1),
                    kind: "effort-note",
                    project: "waveterm",
                    title: HUB_FIXTURE.auto,
                    detail: `Behind you line · note ${i + 1} on the chunk.`,
                    navtarget: "effort:" + HUB_FIXTURE.autoOid,
                })),
                ...Array.from({ length: 2 }, (_, i) => ({
                    ts: afterCursor(0.6 + i * 0.1),
                    kind: "effort-note",
                    project: "waveterm",
                    title: HUB_FIXTURE.blocked,
                    detail: `Backfill statusts on old runs · note ${i + 1}.`,
                    navtarget: "effort:hub-time-in-state",
                })),
                { ts: afterCursor(0.9), kind: "decision", title: "chose a stored state time over deriving it" },
                ...hubRunsDone("waveterm"),
            ],
        },
        {
            project: hubPath("opal"),
            active: [
                hubRun(
                    "opal",
                    HUB_FIXTURE.blockedRuns.listed,
                    "Opal backoff rerun",
                    "blocked",
                    "orchestrator",
                    2 * DAY,
                    5 * HOUR
                ),
            ],
            shipped: HUB_SHIPPED.filter((s) => s.project === hubPath("opal")),
            events: [],
            delta: [
                {
                    ts: afterCursor(0.5),
                    kind: "effort-note",
                    project: "opal",
                    title: "Opal ingest backoff",
                    detail: "Jitter the retry · the first draw is uniform.",
                    navtarget: "effort:hub-opal-backoff",
                },
                ...hubRunsDone("opal"),
            ],
        },
    ],
    sources: { runs: true, sessions: true, dossiers: true, efforts: true, attention: "volatile" },
    efforts: HUB_EFFORTS,
};

// "hub-stopped": the runs whose lead asks, and the ones whose lead or worker stopped (hub-runs, hub-waiting). A row
// reads its live Run, which no backend holds for these, so a scenario puts HUB_STOPPED_RUNS in the page's object cache
// and HUB_STOPPED_AGENTS on its roster.
export const HUB_STOPPED = {
    // an Ask me run's lead, down beside a task that failed
    leadDown: { oid: "r-hub-lead-down", title: "Split the ingest queue" },
    // a lead the engine is relaunching
    leadBack: { oid: "r-hub-lead-back", title: "Rotate the signing keys" },
    // a quick run whose worker exited; its tab is gone, so it has no live session
    workerGone: { oid: "r-hub-worker-gone", title: "Tidy the README badges" },
    review: { oid: "r-hub-ask-review", title: "Plan the tenant rename", agent: "tab-hub-review" },
    question: { oid: "r-hub-ask-question", title: "Merge the retry lanes", agent: "tab-hub-question" },
    planPath: "C:\\Users\\dev\\plans\\tenant-rename.md",
    askText: "Both lanes edit the README. Which wording stays?",
    askOptions: ["Keep lane A", "Keep lane B"],
};
const stoppedRun = (run: { oid: string; title: string }, over: Partial<Run>): Run =>
    ({
        otype: "run",
        oid: run.oid,
        id: run.oid,
        version: 1,
        meta: {},
        channeloid: "ch-hub",
        goal: run.title,
        mode: "orchestrator",
        runtime: "claude",
        projectpath: hubPath("waveterm"),
        status: "executing",
        sessionid: "s-" + run.oid,
        createdts: NOW - HOUR,
        statusts: NOW - HOUR,
        phases: [{ kind: "orchestrate", state: "running" }],
        ...over,
    }) as Run;
const askedRun = (run: { oid: string; title: string; agent: string }): Run =>
    stoppedRun(run, {
        phases: [{ kind: "orchestrate", state: "running", workerorefs: ["tab:" + run.agent] }],
    });
export const HUB_STOPPED_RUNS: Run[] = [
    stoppedRun(HUB_STOPPED.leadDown, {
        status: "blocked",
        dagoref: "g-hub-lead-down",
        leaddown: { ts: NOW - 6 * MIN, state: "exited" },
    }),
    stoppedRun(HUB_STOPPED.leadBack, {
        dagoref: "g-hub-lead-back",
        leaddown: { ts: NOW - MIN, state: "exited", returning: true },
    }),
    stoppedRun(HUB_STOPPED.workerGone, {
        mode: "quick",
        status: "blocked",
        phases: [{ kind: "execute", state: "failed", donets: NOW - 12 * MIN }],
    }),
    askedRun(HUB_STOPPED.review),
    askedRun(HUB_STOPPED.question),
];
const askingLead = (run: { title: string; agent: string }, question: AgentAskQuestion): AgentVM => ({
    id: run.agent,
    name: run.title,
    task: run.title,
    state: "asking",
    agent: "claude",
    project: "waveterm",
    blockedMs: 3 * MIN,
    blockId: "blk-" + run.agent,
    ask: { askId: "ask-" + run.agent, oref: "block:blk-" + run.agent, questions: [question] },
});
export const HUB_STOPPED_AGENTS: AgentVM[] = [
    askingLead(HUB_STOPPED.review, {
        header: "Plan review",
        question: HUB_STOPPED.planPath + "\n- The rename keeps the old column for one release",
        options: [{ label: "Approve" }, { label: "Request changes" }],
    }),
    askingLead(HUB_STOPPED.question, {
        header: "Wording",
        question: HUB_STOPPED.askText,
        options: HUB_STOPPED.askOptions.map((label) => ({ label })),
    }),
];
// the server's words for a stopped run and a lead's ask (pkg/jarvis/attention.go)
const stoppedItem = (
    kind: string,
    key: string,
    run: { oid: string; title: string },
    text: string,
    why: string,
    action: string,
    ago: number,
    more: Partial<AttentionItem> = {}
): AttentionItem => ({
    kind,
    key,
    channelid: "ch-hub",
    channelname: "waveterm",
    runid: run.oid,
    source: run.title,
    text,
    why,
    action,
    phaseidx: 0,
    waitingsince: NOW - ago,
    ...more,
});
const leadAsk = (run: { oid: string; title: string; agent: string }, text: string) =>
    stoppedItem(
        "ask",
        "ask:block:blk-" + run.agent,
        run,
        text,
        "The run's lead is paused until you answer.",
        "Answer",
        3 * MIN
    );
const hubStoppedAttention: AttentionItem[] = [
    stoppedItem(
        "run-stopped",
        "run-stopped:" + HUB_STOPPED.leadDown.oid,
        HUB_STOPPED.leadDown,
        "lead exited",
        "2 of 5 tasks done. Nothing new starts until a lead is back.",
        "Relaunch lead",
        6 * MIN
    ),
    stoppedItem(
        "run-stopped",
        "run-stopped:" + HUB_STOPPED.workerGone.oid,
        HUB_STOPPED.workerGone,
        "worker exited",
        "Its changes so far are still in the checkout.",
        "Resume",
        12 * MIN
    ),
    stoppedItem(
        "dag-blocked",
        "dag-blocked:g-hub-lead-down",
        HUB_STOPPED.leadDown,
        "Batch the writes failed: its process exited.",
        "2 of 5 tasks done.",
        "Review",
        5 * MIN,
        { retry: true, taskid: "t-3" }
    ),
    leadAsk(HUB_STOPPED.review, "The plan review failed twice. Proceed as the lead proposes?"),
    leadAsk(HUB_STOPPED.question, HUB_STOPPED.askText),
];
const hubStoppedState: WorkState = {
    ...hubState,
    efforts: [],
    projects: [
        {
            project: hubPath("waveterm"),
            active: HUB_STOPPED_RUNS.map((r) => ({
                ...hubRun("waveterm", r.oid, r.goal, r.status, r.mode, NOW - r.createdts, NOW - r.statusts),
                // a run's own agent is its row's, not a second row
                workerorefs: r.phases.flatMap((p) => p.workerorefs ?? []),
            })),
            shipped: [],
            events: [],
            delta: [],
        },
    ],
};

// the items the server lists for a state's blocked chunks, oldest first (blockedChunkItems in pkg/jarvis)
const blockedChunkItems = (state: WorkState): AttentionItem[] =>
    (state.efforts ?? [])
        .flatMap((e) =>
            (e.chunks ?? [])
                .filter((c) => c.status === "blocked")
                .map((c) => ({
                    kind: "chunk-blocked",
                    key: chunkKey(e.oref, c.label),
                    source: e.title,
                    text: c.label,
                    action: "Open",
                    phaseidx: 0,
                    waitingsince: c.blocked?.since || e.updatedts,
                    effortoid: e.oref.replace(/^effort:/, ""),
                    chunklabel: c.label,
                    why: c.blocked?.needs ?? "",
                }))
        )
        .sort((a, b) => a.waitingsince - b.waitingsince);
const listOf = (state: WorkState, items: AttentionItem[] = []) => [...items, ...blockedChunkItems(state)];

export const BRIEFING_FIXTURES: Record<BriefingFixtureName, BriefingFixture> = {
    normal: { load: loaded(normalState), agents, attention: listOf(normalState) },
    attention: { load: loaded(attentionState), agents, attention: listOf(attentionState, attentionItems) },
    empty: { load: loaded(emptyState), agents, attention: [] },
    partial: { load: loaded(partialState), agents, attention: [] },
    failed: { load: { snapshot: null, loading: false, error: "fixture failure" }, agents: [], attention: [] },
    act: { load: loaded(actState), agents: [], attention: listOf(actState, actAttention) },
    review: { load: loaded(reviewState), agents: [REVIEW_ASKER], attention: reviewAttention },
    initiatives: {
        load: loaded(initiativesState),
        agents: [],
        attention: listOf(initiativesState, reviewAttention),
    },
    "keyless-one": { load: loaded(keylessState([keylessFirst])), agents: [], attention: [] },
    "keyless-two": {
        load: loaded(keylessState([keylessFirst, keylessRun("Keyless run: a second one, newer", NOW - HOUR)])),
        agents: [],
        attention: [],
    },
    autonomy: { load: loaded(autonomyState), agents: [], attention: listOf(autonomyState, autonomyAttention) },
    hub: { load: loaded(hubState, HUB_CURSOR), agents: HUB_AGENTS, attention: listOf(hubState, hubAttention) },
    "hub-stopped": {
        load: loaded(hubStoppedState, HUB_CURSOR),
        agents: HUB_STOPPED_AGENTS,
        attention: hubStoppedAttention,
    },
};
