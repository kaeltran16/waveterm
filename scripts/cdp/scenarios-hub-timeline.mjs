// hub-timeline: Hub's Initiative tab, its head and Timeline (Task 8 of
// docs/superpowers/plans/2026-12-04-conductor-dashboard.md; spec 2026-12-04-conductor-dashboard-design.md). Boards
// HubPane, HubPaused, InitTimeline.
//
// Hub on the `hub` briefing fixture, with the `conductors` cockpit fixture's roster and runs (as conductor-pane loads
// them) and one held run added beside its retry. That fixture holds effort summaries only, so the two initiatives'
// full Effort details, notes and events included, are built here and seeded into effortDetailAtom (the tab's refetch
// of a fixture oid fails, and a failed refetch keeps the cached entry). The seen mark (briefingCursorAtom) is set an
// hour back, so what moved since is fresh; teardown puts the user's mark back.
//
// The fixture's dags are not in wavesrv, so DagStatus for its two live runs is answered in the page: the final stage's
// verifier is held by the CPU gate. Teardown drops the answer and the digests it gave.
//
// Steps: timeline (board HubPane), chunk-done (each chunk-done event's line counts the chunks done), held-stage, ask-and-why, nothing-fresh, paused (board HubPaused), unblock-answer (the
// parked card's field, its writes answered in the page), paused-yesterday (the band and the entry name the day), alone-600 (board InitTimeline), open-run, chunk-link,
// open-ended-worker and worker-finished (Open agent on the old worker, whose tab is gone, from its timeline entry and from
// the "Worker finished" card in the conductor's transcript: the archive is answered in the page with its session alone).

import { SCENARIOS as COCKPIT_FIXTURES } from "../cockpit-fixtures/scenarios.mjs";
import { agentPage, restoreRoster, setRoster } from "./agent-page-fixtures.mjs";
import { leaveHub, openHub } from "./scenarios-hub-shared.mjs";
import { dayTime, failRpc, recordMutates, releaseRpc, REPLY_LIB, takeMutates, timeText, UNCUT_LIB } from "./scenarios-shared.mjs";
import { clearTranscript, ROOT, showTranscript, user } from "./transcript-fixture.mjs";

const NAME = "hub-timeline";
const SHOT = (n, what) => `cdp-shots/${NAME}-${n}-${what}.png`;
const WAIT_MS = 10_000;
// longer than a card's entrance and a view swap
const SETTLE_MS = 700;
const PANE_PX = 600;
const WIDTH_KEY = "hub.workspace.width";
const CURSOR_KEY = "jarvis.briefing.lastseen";
const HUB_PANE = "hub";
const MIN = 60_000;
const SEEN_AGO = 60 * MIN;
const COND = "cond-work";
const PAUSED_COND = "cond-paused";
const WORKER = "cond-work-agent";
const LIVE_TITLE = "Pause gate on run and worker starts";
const LANDED_TITLES = ["Conductor session per initiative", "Autonomy states on the effort", "Pause and resume commands"];
const WORKER_CHUNK = "Read the lane merge flake logs";
const PAUSED_RUN_TITLE = "Lane merge flake";
const PARKED = ["Check-in card copy", "Retry budget for the lane merge"];
const PARKED_FOR = "Needs your call before it goes on.";
// PARKED[0]'s place in the plan
const PARKED_N = 4;
const ANSWER = "Say what it added, then ask.";
const REFUSED = "the store is busy";
const HELD_OID = "c0d0b001-1a2b-4c3d-8e4f-5a6b7c8d9e00";
const BRANCH = "arc/conductor-mode";
const OLD_WORKER = "c0d0b002-old-worker";
// the old worker's Claude session, which its worker-started event recorded
const OLD_SESSION = "c0d0b007-old-worker-session";
const OLD_SESSION_KEY = `claude:${OLD_SESSION}`;
const OLD_WORKER_NAME = "Reproduce the lane merge flake";
const FLAKE_FOUND = "The flake is a lock race in the lane merge.";
// agentmsg.go's line to the conductor when its worker finishes a turn
const WORKER_NOTICE = `[Message from agent "${OLD_WORKER_NAME}" (tab ${OLD_WORKER}), your worker from wsh agents start. Not typed by the user.] It finished the turn you gave it; read its answer with wsh agents read ${OLD_WORKER}`;
const TRANSCRIPT_PX = 736;
// the old worker asked at its turn end and the conductor answered it; the worker's call carries a why
const ASKED = "Take the lane lock in the merge, or retry it?";
const ANSWERED = "Take the lane lock: a retry hides the race.";
const WHY = "it reads them while the gate run builds.";
// a run the conductor started that no chunk names: the timeline reads every loaded run, not the chunks' workrefs
const LOOSE_OID = "c0d0b004-1a2b-4c3d-8e4f-5a6b7c8d9e00";
// a live run no chunk names: only the timeline itself loads its digest
const UNNAMED_OID = "c0d0b005-1a2b-4c3d-8e4f-5a6b7c8d9e00";
const UNNAMED_DAG_OID = "c0d0b006-1a2b-4c3d-8e4f-5a6b7c8d9e00";
const UNNAMED_TITLE = "Measure the gate's refusals";
const HELD_STAGE = "Waiting for CPU";
const RUNNING_STAGE = "Verifying · verifier reviewing";
// the channel the fixture's runs are loaded under, apart from any real one
const RUN_CHANNEL = "c0d0b003-hub-timeline-runs";

function fixture(now) {
    const f = COCKPIT_FIXTURES.conductors(now);
    const summaryOf = (cond) => f.efforts.find((e) => e.autonomy.conductor === `tab:${cond}`);
    const leadRun = (title) => f.runs.find((r) => r.title === title && r.mode === "orchestrator");
    const live = leadRun(LIVE_TITLE);
    const held = {
        ...live,
        oid: HELD_OID,
        id: HELD_OID,
        dagoref: undefined,
        phases: [],
        status: "done",
        land: { state: "held", reason: `Held at submit: the engine refused the run's spec path. Retried as ${live.oid.slice(0, 8)}.` },
        createdts: now - 55 * MIN,
        completedts: now - 42 * MIN,
    };
    const loose = {
        ...held,
        oid: LOOSE_OID,
        id: LOOSE_OID,
        title: "Spike the pause gate's lock",
        status: "failed",
        land: undefined,
        createdts: now - 150 * MIN,
        completedts: now - 140 * MIN,
    };
    const unnamed = {
        ...live,
        oid: UNNAMED_OID,
        id: UNNAMED_OID,
        title: UNNAMED_TITLE,
        dagoref: UNNAMED_DAG_OID,
        effortref: undefined,
        phases: [],
        createdts: now - 20 * MIN,
    };
    const unnamedDag = { ...f.dags.find((d) => d.oid === live.dagoref), oid: UNNAMED_DAG_OID, id: UNNAMED_DAG_OID, runid: UNNAMED_OID };
    return {
        ...f,
        runs: [...f.runs, held, loose, unnamed],
        dags: [...f.dags, unnamedDag],
        unnamedDag,
        work: summaryOf(COND),
        paused: summaryOf(PAUSED_COND),
        live,
        held,
        landed: LANDED_TITLES.map(leadRun),
        pausedRun: leadRun(PAUSED_RUN_TITLE),
    };
}

const oidOf = (summary) => summary.oref.slice("effort:".length);
const runRef = (r) => ({ kind: "run", oref: `run:${r.oid}`, ts: r.createdts });
const note = (ts, text) => ({ ts, text, author: "agent" });
const chunk = (label, status, over = {}) => ({ label, status, updatedts: Date.now(), ...over });

function effortOf(summary, now, { chunks, events, autonomy }) {
    return {
        otype: "effort",
        oid: oidOf(summary),
        version: 1,
        meta: {},
        title: summary.title,
        project: "waveterm",
        status: "active",
        chunks,
        events,
        autonomy: { harness: "claude", landing: "branch", handoffts: now - 240 * MIN, branch: BRANCH, ...summary.autonomy, ...autonomy },
        createdts: now - 300 * MIN,
        updatedts: now,
    };
}

// board HubPane: three landed chunks, the held run's chunk retried as the live run, the worker's chunk, two pending
function working(f, now) {
    const retried = `Retried the pause gate as ${f.live.oid.slice(0, 8)}: the spec path is fixed.`;
    const chunks = [
        ...f.landed.map((r, i) =>
            chunk(LANDED_TITLES[i], "done", { workrefs: [runRef(r)], notes: [note(r.completedts - MIN, "Spec approved; the build run started.")] })
        ),
        chunk(LIVE_TITLE, "active", {
            workrefs: [runRef(f.held), runRef(f.live)],
            notes: [note(now - 41 * MIN, retried)],
        }),
        chunk(WORKER_CHUNK, "active", {
            workrefs: [{ kind: "agent", oref: `agent:${WORKER}`, ts: now - 8 * MIN }],
            notes: [note(now - 7 * MIN, `Put the flake logs to a worker. Why: ${WHY}`)],
        }),
        chunk("Lane merge flake", "pending"),
        chunk("Conductor guide in the docs", "pending"),
    ];
    const events = [
        ...f.landed.map((r, i) => ({ ts: r.completedts, kind: "chunk-done", label: LANDED_TITLES[i] })),
        { ts: now - 100 * MIN, kind: "worker-started", label: "Lane merge flake", text: `${OLD_WORKER} ${OLD_WORKER_NAME}`, session: OLD_SESSION },
        { ts: now - 90 * MIN, kind: "worker-ended", label: "Lane merge flake", text: `${OLD_WORKER} done · ${ASKED}` },
        { ts: now - 88 * MIN, kind: "worker-answered", label: "Lane merge flake", text: `${OLD_WORKER} ${ANSWERED}` },
        { ts: now - 80 * MIN, kind: "worker-ended", label: "Lane merge flake", text: `${OLD_WORKER} done · ${FLAKE_FOUND}` },
        { ts: now - 8 * MIN, kind: "worker-started", label: WORKER_CHUNK, text: `${WORKER} ${WORKER_CHUNK}` },
    ];
    return effortOf(f.work, now, { chunks, events, autonomy: { state: "auto", baseline: 7 } });
}

// when each of PARKED was parked
const parkedAt = (now) => [now - 30 * MIN, now - 25 * MIN];

// board HubPaused: paused by you, two chunks parked, the paused entry on the feed
function paused(f, now) {
    const parked = parkedAt(now);
    const chunks = [
        chunk("Reproduce the flake", "done"),
        chunk("Attention cards in Hub", "done"),
        chunk(PAUSED_RUN_TITLE, "active", { workrefs: [runRef(f.pausedRun)] }),
        ...PARKED.map((label, i) =>
            chunk(label, "blocked", { notes: [note(parked[i], `marked blocked · ${PARKED_FOR}`)] })
        ),
        chunk("Docs for the attention cards", "pending"),
    ];
    const events = [
        ...PARKED.map((label, i) => ({ ts: parked[i], kind: "chunk-status", label })),
        { ts: now - 18 * MIN, kind: "auto-paused" },
    ];
    return effortOf(f.paused, now, { chunks, events, autonomy: { state: "paused", pausedfrom: "auto", pausedts: now - 18 * MIN, baseline: 6 } });
}

const putObjects = (h, objs) =>
    agentPage(
        h,
        `for (const o of ${JSON.stringify(objs)}) WOS.updateWaveObject({ updatetype: "update", otype: o.otype, oid: o.oid, obj: o });
        return true;`
    );

const seedDetail = (h, efforts) =>
    agentPage(
        h,
        `const E = await mod("app/view/jarvis/effortstore.ts");
        const next = new Map(globalStore.get(E.effortDetailAtom));
        for (const e of ${JSON.stringify(efforts)}) next.set("effort:" + e.oid, e);
        globalStore.set(E.effortDetailAtom, next);
        return true;`
    );

// the timeline reads every loaded run, as the Cockpit loads them by channel; a refresh replaces only the channels it
// fetched, so the fixture's survives it
const seedRuns = (h, runs) =>
    agentPage(
        h,
        `const C = await mod("app/view/agents/cockpitsessionstore.ts");
        globalStore.set(C.cockpitRunsAtom, (prev) => ({
            byChannel: { ...prev.byChannel, ${JSON.stringify(RUN_CHANNEL)}: ${JSON.stringify(runs)} },
            fetchedAt: { ...prev.fetchedAt, ${JSON.stringify(RUN_CHANNEL)}: Date.now() },
            loadedAt: prev.loadedAt ?? Date.now(),
        }));
        return true;`
    );

// answers DagStatus for the fixture's live runs in the page; every other run's goes to wavesrv
const serveDigests = (h, f, final) =>
    agentPage(
        h,
        `const { RpcApi } = await mod("app/store/wshclientapi.ts");
        const ids = ${JSON.stringify([f.live.oid, UNNAMED_OID])};
        const digest = { dagversion: 1, health: "healthy", counts: { done: 2, total: 2 }, next: { kind: "final-wait" }, tasks: [], final: ${JSON.stringify(final)} };
        delete RpcApi.DagStatusCommand;
        const real = RpcApi.DagStatusCommand.bind(RpcApi);
        RpcApi.DagStatusCommand = (client, data, opts) => (ids.includes(data.runid) ? Promise.resolve({ digest }) : real(client, data, opts));
        return true;`
    );

const setCursor = (h, ts) =>
    agentPage(
        h,
        `const B = await mod("app/view/jarvis/briefingstore.ts");
        globalStore.set(B.briefingCursorAtom, ${ts});
        return true;`
    );

const clearStartErrors = (h, f) =>
    agentPage(
        h,
        `const K = await mod("app/view/agents/agentcontrollerstore.ts");
        for (const b of ${JSON.stringify((f?.agents ?? []).map((a) => a.blockId))}) globalStore.set(K.getStartErrorAtom(b), undefined);
        return true;`
    );

const openTab = (h, effortId) =>
    agentPage(
        h,
        `const W = await mod("app/view/agents/workspacestore.ts");
        W.openWorkspaceTab(${JSON.stringify(HUB_PANE)}, { kind: "initiative", effortId: ${JSON.stringify(effortId)} });
        return true;`
    );

const tabOf = (h, effortId) =>
    agentPage(
        h,
        `const W = await mod("app/view/agents/workspacestore.ts");
        const s = globalStore.get(W.workspaceAtom(${JSON.stringify(HUB_PANE)}));
        return { active: s.active, tab: s.tabs.find((t) => t.kind === "initiative" && t.effortId === ${JSON.stringify(effortId)}) ?? null };`
    );

// the tab as it draws: head, band, parked cards, pinned lines, the switch and the feed in order
const READ = `(() => {
    const flat = (el) => (el?.textContent ?? "").replace(/\\s+/g, " ").trim();
    const body = document.querySelector("[data-hub-initiative-view]");
    if (body == null) return null;
    const feed = body.querySelector("[data-hub-timeline]");
    const rect = body.getBoundingClientRect();
    const overflow = [...body.querySelectorAll("*")].some((el) => el.getBoundingClientRect().right > rect.right + 1);
    return {
        oid: body.dataset.hubInitiative,
        view: body.dataset.hubInitiativeView,
        width: Math.round(rect.width),
        overflow,
        badge: flat(body.querySelector("[data-workspace-initiative-badge]")),
        progress: flat(body.querySelector("[data-workspace-initiative-progress]")),
        band: body.querySelector("[data-jarvis-autonomy-band]")?.dataset.jarvisAutonomyBand ?? null,
        controls: [...body.querySelectorAll("[data-jarvis-autonomy-control]")].map((c) => c.dataset.jarvisAutonomyControl),
        parked: [...body.querySelectorAll("[data-hub-initiative-parked]")].map((c) => ({
            n: Number(c.dataset.hubInitiativeParked), text: flat(c), unblock: c.querySelector("[data-hub-initiative-unblock]") != null,
        })),
        pins: [...body.querySelectorAll("[data-hub-timeline-pin]")].map((p) => ({ kind: p.dataset.hubTimelinePin, text: flat(p) })),
        switch: [...body.querySelectorAll("[data-hub-initiative-switch]")].map((s) => ({
            view: s.dataset.hubInitiativeSwitch, selected: s.getAttribute("aria-selected") === "true", text: flat(s),
        })),
        newLabel: flat(body.querySelector("[data-hub-initiative-new]")) || null,
        feed: feed == null ? null : [...feed.children].filter((c) => c.dataset.hubTimelineEntry != null).map((c) => ({
            kind: c.dataset.hubTimelineEntry,
            isNew: c.dataset.hubTimelineNew != null,
            divider: c.querySelector("[data-hub-timeline-divider]") != null,
            state: c.querySelector("[data-hub-timeline-card]")?.dataset.hubTimelineState ?? null,
            chunk: c.querySelector("[data-hub-timeline-chunk]")?.dataset.hubTimelineChunk ?? null,
            why: flat(c.querySelector("[data-hub-timeline-why]")) || null,
            answer: flat(c.querySelector("[data-hub-timeline-answer]")) || null,
            text: flat(c),
        })),
    };
})()`;

// the old worker's session as the archive lists it once the worker ended
const oldSession = (f, now) => ({
    id: OLD_SESSION,
    runtime: "claude",
    projectpath: "C:/arc-verify-hub-timeline",
    projectname: "waveterm",
    branch: BRANCH,
    task: OLD_WORKER_NAME,
    model: "claude-opus-4-1",
    tokenstotal: 0,
    lastactivets: now - 80 * MIN,
    resumecommand: "",
    transcriptpath: "",
    status: "done",
    startedts: now - 100 * MIN,
    durationms: 20 * MIN,
    events: [],
    conductoreffort: oidOf(f.work),
    conductorworker: true,
});

// Sessions' archive answered in the page with the old worker's session alone, and emptied so the open loads it; Hub
// shown and Sessions selecting nothing. Teardown puts the archive, the selection and the answer back.
const serveArchive = (h, session) =>
    agentPage(
        h,
        `const { RpcApi } = await mod("app/store/wshclientapi.ts");
        const S = await mod("app/view/agents/sessionsarchivestore.ts");
        const model = agentsModel();
        if (!("__hubTimelineSessionsPrev" in window)) window.__hubTimelineSessionsPrev = {
            archive: globalStore.get(S.sessionsArchiveAtom),
            sel: globalStore.get(model.sessionsSelAtom),
            member: globalStore.get(model.sessionsMemberAtom),
        };
        RpcApi.GetSessionsActivityCommand = () => Promise.resolve({ sessions: [${JSON.stringify(session)}] });
        globalStore.set(S.sessionsArchiveAtom, null);
        globalStore.set(model.sessionsSelAtom, "all");
        globalStore.set(model.surfaceAtom, "jarvis");
        return true;`
    );

// whether the open landed on Sessions with the old worker's session drawn in its detail
const landedOnSession = (h) =>
    agentPage(
        h,
        `const model = agentsModel();
        const drawn = () => document.querySelector(${JSON.stringify(`[data-session-key="${OLD_SESSION_KEY}"]`)}) != null;
        const ok = await until(() => globalStore.get(model.surfaceAtom) === "sessions" && drawn(), ${WAIT_MS});
        return { ok, surface: globalStore.get(model.surfaceAtom), sel: globalStore.get(model.sessionsSelAtom), drawn: drawn() };`
    );

const read = (h) => h.ev(READ);
const waitRead = (h, test) => agentPage(h, `return until(() => { const o = ${READ}; return o != null && (${test})(o); }, ${WAIT_MS});`);

export const HUB_TIMELINE_SCENARIOS = [
    {
        name: NAME,
        surface: "jarvis",
        async arrange(h) {
            const ctx = {};
            try {
                const now = Date.now();
                const f = fixture(now);
                ctx.f = f;
                ctx.now = now;
                await openHub(h);
                await agentPage(
                    h,
                    `const W = await mod("app/view/agents/workspacestore.ts");
                    const B = await mod("app/view/jarvis/briefingstore.ts");
                    if (!("__hubTimelinePrev" in window)) window.__hubTimelinePrev = {
                        width: { atom: globalStore.get(W.hubWorkspaceWidthAtom), stored: localStorage.getItem(${JSON.stringify(WIDTH_KEY)}) },
                        cursor: { atom: globalStore.get(B.briefingCursorAtom), stored: localStorage.getItem(${JSON.stringify(CURSOR_KEY)}) },
                    };
                    globalStore.set(W.hubWorkspaceWidthAtom, ${PANE_PX});
                    globalStore.set(B.briefingCursorAtom, ${now - SEEN_AGO});
                    return true;`
                );
                await serveDigests(h, f, { state: "verifying", round: 1, held: "cpu" });
                // dags before runs, and both before the roster, so the lineage reads them from the first frame
                await putObjects(h, [...f.dags, ...f.runs]);
                await seedRuns(h, f.runs);
                await setRoster(h, f.agents);
                await seedDetail(h, [working(f, now), paused(f, now)]);
                // wavesrv refuses a fixture block's controller start; its start error would tone a row
                await agentPage(h, `await nap(1500); return true;`);
                await clearStartErrors(h, f);
                await openTab(h, oidOf(f.work));
                if (!(await waitRead(h, `(o) => o.oid === ${JSON.stringify(oidOf(f.work))} && (o.feed?.length ?? 0) > 0`))) {
                    throw new Error(`Hub's pane never drew the initiative's Timeline: ${JSON.stringify(await read(h))}`);
                }
            } catch (e) {
                ctx.arrangeError = String(e?.message ?? e);
            }
            return ctx;
        },
        async assert(h, ctx) {
            const steps = [];
            const rec = (step, ok, detail) => steps.push({ step, ok, detail: typeof detail === "string" ? detail : JSON.stringify(detail) });
            if (ctx.arrangeError != null) {
                rec(`${NAME}: arrange`, false, ctx.arrangeError);
                return steps;
            }
            const step = async (name, fn) => {
                try {
                    const [ok, detail] = await fn();
                    rec(name, ok, detail);
                } catch (err) {
                    rec(name, false, `threw: ${err?.message ?? err}`);
                }
            };
            const { f } = ctx;
            const workId = oidOf(f.work);
            const pausedId = oidOf(f.paused);

            await step(`${NAME}: timeline`, async () => {
                await agentPage(h, `await nap(${SETTLE_MS}); return true;`);
                const o = await read(h);
                await h.shot(SHOT(1, "timeline"));
                const feed = o?.feed ?? [];
                const held = feed.findIndex((e) => e.kind === "run" && e.state === "land held");
                const retry = held > 0 ? feed[held - 1] : null;
                const divider = feed.findIndex((e) => e.divider);
                const fresh = feed.filter((e) => e.isNew).length;
                const loose = feed.some((e) => e.kind === "run" && e.state === "failed" && e.text.includes(LOOSE_OID.slice(0, 8)));
                const ok =
                    o?.view === "timeline" &&
                    o.badge !== "" &&
                    o.band === "auto" &&
                    o.pins.some((p) => p.kind === "run" && p.text.includes(LIVE_TITLE)) &&
                    o.pins.some((p) => p.kind === "agent" && p.text.includes(WORKER_CHUNK)) &&
                    held > 0 &&
                    loose &&
                    retry?.kind === "call" &&
                    retry.text.includes("Retried the pause gate") &&
                    divider > 0 &&
                    // fresh above the divider, seen below it, and the switch counts the fresh ones
                    feed.slice(0, divider).every((e) => e.isNew) &&
                    feed.slice(divider).every((e) => !e.isNew) &&
                    fresh === divider &&
                    o.newLabel === `${fresh} new` &&
                    o.switch.find((s) => s.view === "timeline")?.selected === true;
                return [ok, { view: o?.view, band: o?.band, pins: o?.pins, held, loose, retry, divider, fresh, newLabel: o?.newLabel, feed: feed.map((e) => `${e.isNew ? "*" : " "}${e.kind}:${e.state ?? ""}`) }];
            });

            await step(`${NAME}: chunk-done`, async () => {
                // each seeded chunk-done event draws a plan line counting the chunks done then
                const total = working(f, ctx.now).chunks.length;
                const want = LANDED_TITLES.map((_, i) => `${i + 1} of ${total} chunks done`);
                const o = await read(h);
                const lines = (o?.feed ?? []).filter((e) => e.kind === "done-line").map((e) => e.text);
                const ok = want.every((w) => lines.filter((t) => t.includes(w)).length === 1) && lines.length === want.length && !lines.some((t) => t.includes("Done line"));
                return [ok, { want, lines }];
            });

            await step(`${NAME}: held-stage`, async () => {
                // the pinned lines of both live runs read the held stage from their digests, the chunk's run's loaded by
                // the overview and the unnamed one's by the timeline; once the verifier runs, the unnamed one's dag
                // moves, its digest is read again, and its line is the stage's
                const pinOf = (o, title) => o?.pins.find((p) => p.kind === "run" && p.text.includes(title))?.text ?? null;
                const reads = (title, state) => `o.pins.some((p) => p.kind === "run" && p.text.includes(${JSON.stringify(title)}) && new RegExp(${JSON.stringify(`${state}\\S+$`)}).test(p.text))`;
                const drew = await waitRead(h, `(o) => ${reads(LIVE_TITLE, HELD_STAGE)} && ${reads(UNNAMED_TITLE, HELD_STAGE)}`);
                const o = await read(h);
                await h.shot(SHOT(5, "held-stage"));
                await serveDigests(h, f, { state: "verifying", round: 1, verifierrunid: "verifier-run" });
                await putObjects(h, [{ ...f.unnamedDag, version: f.unnamedDag.version + 1 }]);
                const ran = await waitRead(h, `(o) => ${reads(UNNAMED_TITLE, RUNNING_STAGE)}`);
                const after = await read(h);
                return [drew && ran, { drew, ran, live: pinOf(o, LIVE_TITLE), unnamed: pinOf(o, UNNAMED_TITLE), after: pinOf(after, UNNAMED_TITLE) }];
            });

            await step(`${NAME}: ask-and-why`, async () => {
                // the answered turn end reads as one ask card holding the question and the answer, and is not drawn
                // again as a worker end; the call's why sits under its decision
                await agentPage(h, `document.querySelector("[data-hub-initiative-view] [data-hub-timeline-entry=ask]")?.scrollIntoView({ block: "center" }); await nap(${SETTLE_MS}); return true;`);
                const o = await read(h);
                await h.shot(SHOT(4, "ask-and-why"));
                const feed = o?.feed ?? [];
                const asks = feed.filter((e) => e.kind === "ask");
                const ask = asks[0];
                const call = feed.find((e) => e.kind === "call" && e.why != null);
                const askedEnd = feed.some((e) => e.kind === "worker" && e.text.includes(ASKED));
                const ok =
                    asks.length === 1 &&
                    ask.state === "answered" &&
                    ask.text.includes(ASKED) &&
                    ask.answer === `Conductor: ${ANSWERED}` &&
                    !askedEnd &&
                    call?.why === WHY &&
                    call.text.includes("Put the flake logs to a worker.") &&
                    !call.text.includes("Why:");
                return [ok, { asks, call, askedEnd }];
            });

            await step(`${NAME}: nothing-fresh`, async () => {
                // the mark past every entry: nothing is fresh, so no divider, no new marks and no count
                await setCursor(h, Date.now());
                const quiet = await waitRead(h, `(o) => (o.feed?.length ?? 0) > 0 && o.newLabel == null && o.feed.every((e) => !e.isNew && !e.divider)`);
                const o = await read(h);
                const marks = await h.ev(`document.querySelectorAll("[data-hub-initiative-view] [data-hub-timeline-divider], [data-hub-initiative-view] [data-hub-timeline-new], [data-hub-initiative-view] [data-hub-initiative-new]").length`);
                await setCursor(h, ctx.now - SEEN_AGO);
                const back = await waitRead(h, `(o) => o.newLabel != null`);
                const ok = quiet && marks === 0 && back;
                return [ok, { quiet, marks, back, newLabel: o?.newLabel, feed: (o?.feed ?? []).map((e) => `${e.isNew ? "*" : " "}${e.divider ? "|" : ""}${e.kind}`) }];
            });

            await step(`${NAME}: paused`, async () => {
                await openTab(h, pausedId);
                const drew = await waitRead(h, `(o) => o.oid === ${JSON.stringify(pausedId)} && o.band === "paused"`);
                await agentPage(h, `await nap(${SETTLE_MS}); return true;`);
                const o = await read(h);
                await h.shot(SHOT(2, "paused"));
                const ok =
                    drew &&
                    o.controls.includes("resume") &&
                    !o.controls.includes("pause") &&
                    o.parked.length === 2 &&
                    o.parked.every((c) => c.unblock) &&
                    PARKED.every((label) => o.parked.some((c) => c.text.includes(label))) &&
                    (o.feed ?? []).some((e) => e.kind === "paused" && e.text.includes("Resume is in the band"));
                return [ok, { drew, controls: o?.controls, parked: o?.parked, feed: (o?.feed ?? []).map((e) => e.kind) }];
            });

            await step(`${NAME}: unblock-answer`, async () => {
                // the parked card's Unblock opens an answer field under what the chunk needs. Esc writes nothing; a
                // refused send says why beside the kept text; the next one writes the answer as the note of the change
                // to pending and the card leaves; its Undo parks the chunk again with the same reason
                const card = `document.querySelector('[data-hub-initiative-view] [data-hub-initiative-parked="${PARKED_N}"]')`;
                const lib = `${REPLY_LIB} const card = () => ${card}; const look = () => readReply(card(), card()?.querySelector("[data-chunk-unblock-needs]"));`;
                const open = `card().querySelector("[data-hub-initiative-unblock]").click(); await until(() => look().focused, ${WAIT_MS}); await nap(${SETTLE_MS});`;
                await recordMutates(h);
                const opened = await agentPage(h, `${lib} ${open} return look();`);
                await h.shot(SHOT(6, "unblock-open"));
                const cancelled = await agentPage(
                    h,
                    `${lib} typeReply(card(), "never mind"); pressReply(card(), "Escape");
                    const gone = await until(() => !look().open, ${WAIT_MS});
                    return gone && card().querySelector("[data-hub-initiative-unblock]") != null;`
                );
                const unwritten = await takeMutates(h);
                await failRpc(h, "EffortMutateCommand", REFUSED);
                const refused = await agentPage(
                    h,
                    `${lib} ${open} typeReply(card(), ${JSON.stringify(ANSWER)}); await nap(50); pressReply(card(), "Enter");
                    await until(() => look().error !== "", ${WAIT_MS});
                    await nap(${SETTLE_MS});
                    return look();`
                );
                await h.shot(SHOT(6, "unblock-refused"));
                await recordMutates(h);
                // Shift+Enter breaks the line, so it sends nothing
                await agentPage(h, `${lib} pressReply(card(), "Enter", true); await nap(200); return true;`);
                const broken = await takeMutates(h);
                const left = await agentPage(h, `${lib} pressReply(card(), "Enter"); return until(() => card() == null, ${WAIT_MS});`);
                const sent = await takeMutates(h);
                await h.shot(SHOT(6, "unblock-sent"));
                const back = await agentPage(
                    h,
                    `const undo = () => document.querySelector("[data-jarvis-toast-undo]");
                    await until(() => undo() != null, ${WAIT_MS});
                    undo()?.click();
                    return until(() => ${card} != null, ${WAIT_MS});`
                );
                const undone = await takeMutates(h);
                await releaseRpc(h, "EffortMutateCommand");
                await seedDetail(h, [paused(f, ctx.now)]);
                const op = (status, note) => [{ op: "setChunkStatus", chunk: PARKED[0], status, note }];
                const ok =
                    opened.focused &&
                    opened.needs === PARKED_FOR &&
                    opened.needsAbove &&
                    opened.inside &&
                    opened.send === "Unblock" &&
                    cancelled &&
                    unwritten.length === 0 &&
                    refused.error === REFUSED &&
                    refused.text === ANSWER &&
                    refused.focused &&
                    refused.inside &&
                    broken.length === 0 &&
                    left &&
                    JSON.stringify(sent) === JSON.stringify(op("pending", ANSWER)) &&
                    back &&
                    JSON.stringify(undone) === JSON.stringify(op("blocked", PARKED_FOR));
                return [ok, { opened, cancelled, unwritten, refused, broken, left, sent, back, undone }];
            });

            await step(`${NAME}: paused-yesterday`, async () => {
                const at = dayTime(-1, 9, 31);
                const e = paused(f, ctx.now);
                await seedDetail(h, [
                    {
                        ...e,
                        events: [...e.events.filter((ev) => ev.kind !== "auto-paused"), { ts: at, kind: "auto-paused" }],
                        autonomy: { ...e.autonomy, pausedts: at, handoffts: dayTime(-1, 8, 0) },
                    },
                ]);
                await agentPage(h, `await nap(${SETTLE_MS}); return true;`);
                const got = await agentPage(
                    h,
                    `${UNCUT_LIB}
                    const body = document.querySelector("[data-hub-initiative-view]");
                    const entry = body.querySelector('[data-hub-timeline-entry="paused"]');
                    entry?.scrollIntoView({ block: "center" });
                    const cell = entry?.querySelector("span[title]");
                    const parked = [...body.querySelectorAll('[data-hub-timeline-entry="parked"] span[title]')].map(flat);
                    const right = body.getBoundingClientRect().right;
                    return {
                        band: flat(body.querySelector("[data-jarvis-autonomy-band-text]")?.nextElementSibling),
                        entry: flat(cell),
                        uncut: uncut(cell),
                        parked,
                        overflow: [...body.querySelectorAll("*")].some((el) => el.getBoundingClientRect().right > right + 1),
                    };`
                );
                await h.shot(SHOT(5, "paused-yesterday"));
                await seedDetail(h, [e]);
                const want = timeText(at);
                // the feed is newest first
                const wantParked = parkedAt(ctx.now).reverse().map(timeText);
                const ok =
                    got.band === want &&
                    got.entry === want &&
                    got.uncut &&
                    JSON.stringify(got.parked) === JSON.stringify(wantParked) &&
                    !got.overflow;
                return [ok, { want, wantParked, ...got }];
            });

            await step(`${NAME}: alone-600`, async () => {
                await openTab(h, workId);
                const drew = await waitRead(h, `(o) => o.oid === ${JSON.stringify(workId)}`);
                await agentPage(h, `await nap(${SETTLE_MS}); return true;`);
                const o = await read(h);
                await h.shot(SHOT(3, "alone-600"));
                // the pane at its stored 600px, its border and resize edge aside, and nothing wider than the tab
                const ok = drew && Math.abs(o.width - PANE_PX) <= 4 && !o.overflow;
                return [ok, { drew, width: o?.width, overflow: o?.overflow }];
            });

            await step(`${NAME}: open-run`, async () => {
                const clicked = await agentPage(
                    h,
                    `const card = document.querySelector("[data-hub-initiative-view] [data-hub-timeline-card=run][data-hub-timeline-state='land held']");
                    const open = card?.querySelector("[data-hub-timeline-open=run]");
                    open?.click();
                    return open != null;`
                );
                const active = await agentPage(
                    h,
                    `const W = await mod("app/view/agents/workspacestore.ts");
                    await until(() => globalStore.get(W.workspaceAtom(${JSON.stringify(HUB_PANE)})).active === ${JSON.stringify(`run:${HELD_OID}`)}, ${WAIT_MS});
                    const s = globalStore.get(W.workspaceAtom(${JSON.stringify(HUB_PANE)}));
                    return { active: s.active, tab: s.tabs.find((t) => t.kind === "run" && t.runId === ${JSON.stringify(HELD_OID)}) ?? null };`
                );
                const ok = clicked && active.active === `run:${HELD_OID}` && active.tab != null;
                return [ok, { clicked, ...active }];
            });

            await step(`${NAME}: chunk-link`, async () => {
                await openTab(h, workId);
                await waitRead(h, `(o) => o.oid === ${JSON.stringify(workId)} && o.view === "timeline"`);
                const clicked = await agentPage(
                    h,
                    `const link = document.querySelector("[data-hub-initiative-view] [data-hub-timeline] [data-hub-timeline-chunk]");
                    link?.click();
                    return link?.dataset.hubTimelineChunk ?? null;`
                );
                const changed = await waitRead(h, `(o) => o.view === "plan"`);
                const t = await tabOf(h, workId);
                const ok = clicked != null && changed && t.tab?.view === "plan" && t.tab.open === Number(clicked);
                return [ok, { clicked, changed, tab: t.tab }];
            });

            await step(`${NAME}: open-ended-worker`, async () => {
                // the old worker's tab is gone: its entry's Open agent lands on Sessions at the session its
                // worker-started event recorded, loading the archive first
                await agentPage(
                    h,
                    `const W = await mod("app/view/agents/workspacestore.ts");
                    W.updateWorkspaceTab(${JSON.stringify(HUB_PANE)}, ${JSON.stringify(`initiative:${workId}`)}, { view: "timeline" });
                    return true;`
                );
                const drew = await waitRead(h, `(o) => o.oid === ${JSON.stringify(workId)} && o.view === "timeline"`);
                await serveArchive(h, oldSession(f, ctx.now));
                const clicked = await agentPage(
                    h,
                    `const card = [...document.querySelectorAll("[data-hub-initiative-view] [data-hub-timeline-entry=worker]")]
                        .find((c) => flat(c).includes(${JSON.stringify(FLAKE_FOUND)}));
                    const open = card?.querySelector("[data-hub-timeline-open=agent]");
                    open?.click();
                    return open != null;`
                );
                const landed = await landedOnSession(h);
                await h.shot(SHOT(7, "open-ended-worker"));
                return [drew && clicked && landed.ok && landed.sel === OLD_SESSION_KEY, { drew, clicked, ...landed }];
            });

            await step(`${NAME}: worker-finished`, async () => {
                // the same from the "Worker finished" card in the conductor's transcript, which knows the initiative
                // through the conductor's binding
                await serveArchive(h, oldSession(f, ctx.now));
                await showTranscript(h, {
                    entries: [user(WORKER_NOTICE, ctx.now - 80 * MIN)],
                    width: TRANSCRIPT_PX,
                    ctx: { conductorOf: { effortId: workId, title: f.work.title } },
                });
                const clicked = await h.ev(`(() => {
                    const open = document.querySelector(${JSON.stringify(`${ROOT} [data-arc-message="worker"] button`)});
                    open?.click();
                    return open != null;
                })()`);
                const landed = await landedOnSession(h);
                await h.shot(SHOT(8, "worker-finished"));
                await clearTranscript(h);
                return [clicked && landed.ok && landed.sel === OLD_SESSION_KEY, { clicked, ...landed }];
            });
            return steps;
        },
        async teardown(h, ctx) {
            const step = async (what, fn) => {
                try {
                    await fn();
                } catch (e) {
                    console.error(`${NAME} teardown: ${what} failed: ${e?.message ?? e}`);
                }
            };
            const f = ctx.f;
            await step("clear the fixture state", () =>
                agentPage(
                    h,
                    `const W = await mod("app/view/agents/workspacestore.ts");
                    const B = await mod("app/view/jarvis/briefingstore.ts");
                    const E = await mod("app/view/jarvis/effortstore.ts");
                    const ids = ${JSON.stringify(f != null ? [oidOf(f.work), oidOf(f.paused)] : [])};
                    for (const id of ids) W.closeWorkspaceTab(${JSON.stringify(HUB_PANE)}, "initiative:" + id);
                    W.closeWorkspaceTab(${JSON.stringify(HUB_PANE)}, ${JSON.stringify(`run:${HELD_OID}`)});
                    const C = await mod("app/view/agents/cockpitsessionstore.ts");
                    globalStore.set(C.cockpitRunsAtom, (prev) => {
                        const { [${JSON.stringify(RUN_CHANNEL)}]: _r, ...byChannel } = prev.byChannel;
                        const { [${JSON.stringify(RUN_CHANNEL)}]: _f, ...fetchedAt } = prev.fetchedAt;
                        return { ...prev, byChannel, fetchedAt };
                    });
                    const { RpcApi } = await mod("app/store/wshclientapi.ts");
                    delete RpcApi.DagStatusCommand;
                    const L = await mod("app/view/agents/runlineagestore.ts");
                    globalStore.set(L.runDigestsAtom, (prev) => {
                        const next = { ...prev };
                        for (const id of ${JSON.stringify(f != null ? [f.live.oid, UNNAMED_OID] : [])}) delete next[id];
                        return next;
                    });
                    const cache = new Map(globalStore.get(E.effortDetailAtom));
                    for (const id of ids) cache.delete("effort:" + id);
                    globalStore.set(E.effortDetailAtom, cache);
                    const restore = (atom, key, p) => {
                        globalStore.set(atom, p.atom);
                        if (p.stored == null) localStorage.removeItem(key); else localStorage.setItem(key, p.stored);
                    };
                    if ("__hubTimelinePrev" in window) {
                        const p = window.__hubTimelinePrev;
                        restore(W.hubWorkspaceWidthAtom, ${JSON.stringify(WIDTH_KEY)}, p.width);
                        restore(B.briefingCursorAtom, ${JSON.stringify(CURSOR_KEY)}, p.cursor);
                        delete window.__hubTimelinePrev;
                    }
                    for (const o of ${JSON.stringify(f != null ? [...f.runs, ...f.dags].map((o) => [o.otype, o.oid]) : [])}) {
                        WOS.updateWaveObject({ updatetype: "delete", otype: o[0], oid: o[1] });
                    }
                    return true;`
                )
            );
            await step("put Sessions back", () =>
                agentPage(
                    h,
                    `const { RpcApi } = await mod("app/store/wshclientapi.ts");
                    const S = await mod("app/view/agents/sessionsarchivestore.ts");
                    delete RpcApi.GetSessionsActivityCommand;
                    if ("__hubTimelineSessionsPrev" in window) {
                        const p = window.__hubTimelineSessionsPrev;
                        const model = agentsModel();
                        globalStore.set(S.sessionsArchiveAtom, p.archive);
                        globalStore.set(model.sessionsSelAtom, p.sel);
                        globalStore.set(model.sessionsMemberAtom, p.member);
                        globalStore.set(model.surfaceAtom, "jarvis");
                        delete window.__hubTimelineSessionsPrev;
                    }
                    return true;`
                )
            );
            await step("close the transcript", () => clearTranscript(h));
            await step("release the effort writes", () => releaseRpc(h, "EffortMutateCommand"));
            await step("restore the roster", () => restoreRoster(h));
            await step("clear start errors", () => clearStartErrors(h, f));
            await step("leave the hub fixture", () => leaveHub(h));
        },
    },
];
