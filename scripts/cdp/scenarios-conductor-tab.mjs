// conductor-tab: a handed-off conductor's Conductor tab (Task 6 of docs/superpowers/plans/2026-12-07-conductor-tab.md).
// Boards Main, StatusStale and StatusNone. Built on the `conductors` cockpit fixture as conductor-pane loads it: the
// roster through setRoster, the efforts through devmock's devMockEffortsAtom, the runs and dags into the object store
// and the run index (the timeline reads every loaded run). That fixture holds effort summaries only, so cond-work's full
// Effort, its status, notes and events included, is built here and seeded into effortDetailAtom (the tab's refetch of
// a fixture oid fails, and a failed refetch keeps the cached entry). The seen mark is set 100 minutes back, so two
// landings, the live run's start, the call with its why and the answered ask are fresh; teardown puts it back.
//
// Steps: main, waits, stale, none, open-work, chunk-link, unblock (its writes answered in the page), hub, zoom, paused,
// stop (its write answered in the page), happened, other-day, checkin, done, finished, strip.

import { SCENARIOS as COCKPIT_FIXTURES } from "../cockpit-fixtures/scenarios.mjs";
import { agentPage, focusAgent, pinDefaultView, restoreDefaultView, restoreRoster, setRoster } from "./agent-page-fixtures.mjs";
import { answerAuto, dayTime, failRpc, recordMutates, releaseRpc, REPLY_LIB, takeAuto, takeMutates, timeText, UNCUT_LIB } from "./scenarios-shared.mjs";

const NAME = "conductor-tab";
const SHOT = (n, what) => `cdp-shots/${NAME}-${n}-${what}.png`;
const WAIT_MS = 10_000;
// longer than a card's entrance, a tab's entrance and a view swap
const SETTLE_MS = 700;
const VIEWPORT = { width: 1600, height: 1000, deviceScaleFactor: 1, mobile: false };
const PANE_PX = 600;
const WIDTH_KEY = "agent.workspace.width";
const CURSOR_KEY = "jarvis.briefing.lastseen";
const MIN = 60_000;
const SEEN_AGO = 100 * MIN;
const COND = "cond-work";
const FOCUS = "user-agent";
const WORKER = "cond-work-agent";
const LIVE_LEAD = "cond-work-lead";
const LIVE_TITLE = "Pause gate on run and worker starts";
const LANDED_TITLES = ["Conductor session per initiative", "Autonomy states on the effort", "Pause and resume commands"];
const WORKER_CHUNK = "Read the lane merge flake logs";
const PARKED_CHUNK = "Run the tests no check has run yet";
const PARKED_FOR = "Needs a person: the tests poll the live collector, which the kickoff rules out.";
const ANSWER = "Run them against the recorded collector.";
const REFUSED = "the store is busy";
const NEXT = "Fix the lane merge flake first.";
const ASK_CHUNK = "Lane merge flake";
const BRANCH = "arc/conductor-mode";
const OLD_WORKER = "c0d0b102-old-worker";
const ASKED = "Take the lane lock in the merge, or retry it?";
const ANSWERED = "Take the lane lock: a retry hides the race.";
const WHY = "it reads them while the gate run builds.";
const ACTIVITY = "Reading the lane merge logs";
const HEADLINE = "Close. Passes the gate tests; merges after the gate run and the flake logs.";
const RISK = "The lane merge flake can fail the final verify: it is not fixed yet.";
const SUMMARY = "Every chunk landed on arc/conductor-mode. The branch is ready to merge.";
const NO_STATUS = "No status yet. The conductor writes one once its first chunk starts, and rewrites it at every wake.";
// the channel the fixture's runs are loaded under, apart from any real one
const RUN_CHANNEL = "c0d0b103-conductor-tab-runs";
// more fresh feed entries than the tab shows
const MANY_CALLS = 14;
const FEED_MAX = 12;
// 1-based chunk numbers, as the chunks below are listed
const N = { live: 4, worker: 5, parked: 6, ask: 7 };

function fixture(now) {
    const f = COCKPIT_FIXTURES.conductors(now);
    const summary = f.efforts.find((e) => e.autonomy.conductor === `tab:${COND}`);
    const leadRun = (title) => f.runs.find((r) => r.title === title && r.mode === "orchestrator");
    const autonomous = new Set(f.runs.filter((r) => r.autonomous).map((r) => r.oid));
    return {
        ...f,
        dags: f.dags.map((d) => (autonomous.has(d.runid) ? { ...d, autonomous: true } : d)),
        summary,
        effortId: summary.oref.slice("effort:".length),
        live: leadRun(LIVE_TITLE),
        landed: LANDED_TITLES.map(leadRun),
    };
}

const runRef = (r) => ({ kind: "run", oref: `run:${r.oid}`, ts: r.createdts });
const note = (ts, text) => ({ ts, text, author: "agent" });
const chunk = (label, status, over = {}) => ({ label, status, updatedts: Date.now(), ...over });
const parkedAt = (now) => now - 30 * MIN;
const wakeAt = (now) => now + 25 * MIN;

function effortOf(f, now, { chunks, events, autonomy }) {
    return {
        otype: "effort",
        oid: f.effortId,
        version: 1,
        meta: {},
        title: f.summary.title,
        project: "waveterm",
        status: "active",
        chunks,
        events,
        autonomy: { harness: "claude", landing: "branch", handoffts: now - 240 * MIN, conductor: `tab:${COND}`, branch: BRANCH, ...autonomy },
        createdts: now - 300 * MIN,
        updatedts: now,
    };
}

// board Main: three landed chunks, the live run's, the worker's, a parked one, the answered worker's and one pending
function mainChunks(f, now) {
    return [
        ...f.landed.map((r, i) => chunk(LANDED_TITLES[i], "done", { workrefs: [runRef(r)] })),
        chunk(LIVE_TITLE, "active", { workrefs: [runRef(f.live)], wakets: wakeAt(now) }),
        chunk(WORKER_CHUNK, "active", {
            workrefs: [{ kind: "agent", oref: `agent:${WORKER}`, ts: now - 8 * MIN }],
            notes: [note(now - 7 * MIN, `Put the flake logs to a worker. Why: ${WHY}`)],
        }),
        chunk(PARKED_CHUNK, "blocked", {
            notes: [note(parkedAt(now), `marked blocked · ${PARKED_FOR}`)],
        }),
        // a note before the seen mark: its row opens, and the feed has no call for it
        chunk(ASK_CHUNK, "pending", { notes: [note(now - 110 * MIN, "Put the flake to a worker before its run.")] }),
        chunk("Conductor guide in the docs", "pending"),
    ];
}

function mainEvents(f, now) {
    return [
        ...f.landed.map((r, i) => ({ ts: r.completedts, kind: "chunk-done", label: LANDED_TITLES[i] })),
        { ts: parkedAt(now), kind: "chunk-status", label: PARKED_CHUNK },
        { ts: now - 99 * MIN, kind: "worker-started", label: ASK_CHUNK, text: `${OLD_WORKER} Reproduce the lane merge flake` },
        { ts: now - 92 * MIN, kind: "worker-ended", label: ASK_CHUNK, text: `${OLD_WORKER} done · ${ASKED}` },
        { ts: now - 88 * MIN, kind: "worker-answered", label: ASK_CHUNK, text: `${OLD_WORKER} ${ANSWERED}` },
        { ts: now - 8 * MIN, kind: "worker-started", label: WORKER_CHUNK, text: `${WORKER} ${WORKER_CHUNK}` },
    ];
}

const standing = (ts) => ({ headline: HEADLINE, points: [{ label: "Gate", text: "3 of 5 tasks merged." }], risk: RISK, ts });

const main = (f, now) =>
    effortOf(f, now, { chunks: mainChunks(f, now), events: mainEvents(f, now), autonomy: { state: "auto", baseline: 7, standing: standing(now - 4 * MIN) } });

// board StatusStale: the same, its status written before the landings, the run start and the worker start
const stale = (f, now) =>
    effortOf(f, now, { chunks: mainChunks(f, now), events: mainEvents(f, now), autonomy: { state: "auto", baseline: 7, standing: standing(now - 180 * MIN) } });

// board StatusNone: right after handoff, seven chunks to go and nothing live
const none = (f, now) =>
    effortOf(f, now, {
        chunks: Array.from({ length: 7 }, (_, i) => chunk(`Chunk ${i + 1} of the plan`, "pending")),
        events: [],
        autonomy: { state: "auto", baseline: 7, handoffts: now - 2 * MIN },
    });

// more fresh calls than the feed shows
function many(f, now) {
    const e = main(f, now);
    const notes = Array.from({ length: MANY_CALLS }, (_, i) => note(now - (20 + i) * MIN, `Checked the gate run's stage ${i + 1}.`));
    return { ...e, chunks: e.chunks.map((c) => (c.label === LIVE_TITLE ? { ...c, notes } : c)) };
}

const paused = (f, now) =>
    effortOf(f, now, {
        chunks: mainChunks(f, now),
        events: mainEvents(f, now),
        autonomy: { state: "paused", pausedfrom: "auto", pausedts: now - 18 * MIN, baseline: 7, standing: standing(now - 4 * MIN) },
    });

const checkin = (f, now) =>
    effortOf(f, now, {
        chunks: mainChunks(f, now),
        events: mainEvents(f, now),
        autonomy: { state: "checkin", checkints: now - 3 * MIN, baseline: 2, standing: standing(now - 4 * MIN) },
    });

function done(f, now) {
    const chunks = mainChunks(f, now).map((c) => ({ ...c, status: "done", wakets: undefined }));
    return effortOf(f, now, {
        chunks,
        events: mainEvents(f, now),
        autonomy: { state: "done", baseline: 7, summary: SUMMARY, standing: standing(now - 4 * MIN) },
    });
}

const putObjects = (h, objs) =>
    agentPage(
        h,
        `for (const o of ${JSON.stringify(objs)}) WOS.updateWaveObject({ updatetype: "update", otype: o.otype, oid: o.oid, obj: o });
        return true;`
    );

const seedDetail = (h, effort) =>
    agentPage(
        h,
        `const E = await mod("app/view/jarvis/effortstore.ts");
        const next = new Map(globalStore.get(E.effortDetailAtom));
        next.set(${JSON.stringify(`effort:${effort.oid}`)}, ${JSON.stringify(effort)});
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

const setCursor = (h, ts) =>
    agentPage(
        h,
        `const B = await mod("app/view/jarvis/briefingstore.ts");
        globalStore.set(B.briefingCursorAtom, ${ts});
        return true;`
    );

// the conductor between wakes, its worker at work; over replaces either's fields
const roster = (h, f, over = {}) =>
    setRoster(
        h,
        f.agents.map((a) =>
            a.id === COND
                ? { ...a, state: "idle", idleSince: Date.now() - 3 * MIN, ...over[COND] }
                : a.id === WORKER
                  ? { ...a, activity: ACTIVITY, ...over[WORKER] }
                  : a
        )
    );

const clearStartErrors = (h, f) =>
    agentPage(
        h,
        `const K = await mod("app/view/agents/agentcontrollerstore.ts");
        for (const b of ${JSON.stringify((f?.agents ?? []).map((a) => a.blockId))}) globalStore.set(K.getStartErrorAtom(b), undefined);
        return true;`
    );

// the tab as it draws, in a container (the Agent surface's pane, or the Cockpit zoom)
const READ = (scope) => `(() => {
    const flat = (el) => (el?.textContent ?? "").replace(/\\s+/g, " ").trim();
    const pane = document.querySelector(${JSON.stringify(scope)});
    if (pane == null) return null;
    const tabs = [...pane.querySelectorAll("[data-workspace-tab]")].map((el) => ({
        key: el.dataset.workspaceTab,
        active: el.querySelector('[role="tab"]')?.getAttribute("aria-selected") === "true",
        close: el.querySelector("[data-workspace-tab-close]") != null,
        waiting: el.querySelector("[data-workspace-tab-waiting]") != null,
    }));
    const body = pane.querySelector("[data-conductor-tab]");
    if (body == null) return { tabs, body: null };
    const section = (name) => body.querySelector('[data-conductor-section="' + name + '"]');
    const standing = body.querySelector("[data-conductor-standing]");
    const headline = body.querySelector("[data-conductor-headline]");
    return {
        tabs,
        body: {
            line: { tone: body.querySelector("[data-conductor-line]")?.dataset.conductorLine ?? null, text: flat(body.querySelector("[data-conductor-line-text]")),
                time: flat(body.querySelector("[data-conductor-line-time]")) || null, badge: flat(body.querySelector("[data-conductor-badge]")) || null },
            standing: standing?.dataset.conductorStanding ?? null,
            age: flat(body.querySelector("[data-conductor-age]")) || null,
            headline: flat(headline) || null,
            dim: (headline?.getAttribute("class") ?? "").includes("text-ink-mid"),
            points: [...body.querySelectorAll("[data-conductor-point]")].map((p) => ({ kind: p.dataset.conductorPoint, dim: (p.getAttribute("class") ?? "").includes("text-ink-mid") })),
            staleNote: flat(body.querySelector("[data-conductor-stale]")) || null,
            staleFirst: body.querySelector("[data-conductor-stale]")?.compareDocumentPosition(headline ?? body) === Node.DOCUMENT_POSITION_FOLLOWING,
            noStatus: flat(body.querySelector("[data-conductor-no-status]")) || null,
            segments: body.querySelectorAll("[data-conductor-footer] [data-chunk-segments] > span").length,
            progress: flat(body.querySelector("[data-conductor-progress]")),
            live: flat(body.querySelector("[data-conductor-live]")),
            branch: flat(body.querySelector("[data-conductor-branch]")) || null,
            report: body.querySelector("[data-overview-report]") ? flat(body.querySelector("[data-overview-report]")) : null,
            sections: [...body.querySelectorAll("[data-conductor-section]")].map((s) => s.dataset.conductorSection),
            cards: [...(section("waits")?.querySelectorAll("[data-overview-card]") ?? [])].map((c) => ({ kind: c.dataset.overviewCard, acts: [...c.querySelectorAll("[data-overview-card-act]")].map((b) => b.dataset.overviewCardAct).join(","), text: flat(c) })),
            work: [...body.querySelectorAll("[data-conductor-work]")].map((w) => ({ kind: w.dataset.conductorWork, bar: w.querySelector("[data-conductor-work-bar]") != null, text: flat(w) })),
            feed: [...body.querySelectorAll("[data-conductor-feed]")].map((r) => ({ kind: r.dataset.conductorFeed, why: flat(r.querySelector("[data-conductor-why]")) || null,
                chunk: r.querySelector("[data-conductor-chunk]")?.dataset.conductorChunk ?? null, text: flat(r) })),
            newCount: flat(body.querySelector("[data-conductor-new]")) || null,
            more: flat(body.querySelector("[data-conductor-more]")) || null,
            foot: flat(body.querySelector("[data-conductor-hub]")?.parentElement),
        },
    };
})()`;

const AGENT_PANE = "[data-workspace-pane]";
const ZOOM = "[data-cockpit-zoom]";
const read = (h, scope = AGENT_PANE) => h.ev(READ(scope));
const waitRead = (h, test, scope = AGENT_PANE) =>
    agentPage(h, `return until(() => { const o = ${READ(scope)}; return o != null && (${test})(o); }, ${WAIT_MS});`);
const click = (h, sel) => agentPage(h, `const el = document.querySelector(${JSON.stringify(sel)}); el?.click(); return el != null;`);
const settle = (h) => agentPage(h, `await nap(${SETTLE_MS}); return true;`);

const ws = (h) =>
    agentPage(
        h,
        `const W = await mod("app/view/agents/workspacestore.ts");
        const s = globalStore.get(W.workspaceAtom(${JSON.stringify(COND)}));
        return { keys: s.tabs.map((t) => t.kind === "initiative" ? "initiative:" + t.effortId + ":" + t.open : t.kind === "conductor" ? "conductor:" + t.effortId : t.kind), active: s.active };`
    );

// cond-work focused on the Agent surface with its Conductor tab in front
const showCond = (h, f) =>
    agentPage(
        h,
        `const W = await mod("app/view/agents/workspacestore.ts");
        const model = agentsModel();
        globalStore.set(model.surfaceAtom, "agent");
        globalStore.set(model.focusIdAtom, ${JSON.stringify(COND)});
        W.setWorkspaceCollapsed(${JSON.stringify(COND)}, false);
        W.activateWorkspaceTab(${JSON.stringify(COND)}, ${JSON.stringify(`conductor:${f.effortId}`)});
        return true;`
    );

const waitWhere = (h, test) =>
    agentPage(
        h,
        `const W = await mod("app/view/agents/workspacestore.ts");
        const model = agentsModel();
        return until(() => (${test})({ focus: globalStore.get(model.focusIdAtom), surface: globalStore.get(model.surfaceAtom),
            hub: globalStore.get(W.workspaceAtom("hub")).active }), ${WAIT_MS});`
    );

// Hub's pane holds what Open in Hub opened; the subject it persisted goes back
const leaveHub = (h, f) =>
    agentPage(
        h,
        `const W = await mod("app/view/agents/workspacestore.ts");
        const J = await mod("app/view/jarvis/jarvissubjectstore.ts");
        W.closeWorkspaceTab("hub", ${JSON.stringify(`initiative:${f.effortId}`)});
        if ("__condTabSubjectPrev" in window) globalStore.set(J.persistedSubjectAtom, window.__condTabSubjectPrev);
        return true;`
    );

const keyOf = (f, kind) => `${kind}:${f.effortId}`;

export const CONDUCTOR_TAB_SCENARIOS = [
    {
        name: NAME,
        surface: "agent",
        async arrange(h) {
            const ctx = {};
            try {
                await h.cdp("Emulation.setDeviceMetricsOverride", VIEWPORT);
                await h.goto("agent");
                const now = Date.now();
                const f = fixture(now);
                ctx.f = f;
                ctx.now = now;
                await agentPage(
                    h,
                    `const D = await mod("app/view/agents/devmock.ts");
                    const W = await mod("app/view/agents/workspacestore.ts");
                    const B = await mod("app/view/jarvis/briefingstore.ts");
                    const J = await mod("app/view/jarvis/jarvissubjectstore.ts");
                    if (!("__condTabPrev" in window)) window.__condTabPrev = {
                        efforts: globalStore.get(D.devMockEffortsAtom),
                        width: { atom: globalStore.get(W.workspaceWidthAtom), stored: localStorage.getItem(${JSON.stringify(WIDTH_KEY)}) },
                        cursor: { atom: globalStore.get(B.briefingCursorAtom), stored: localStorage.getItem(${JSON.stringify(CURSOR_KEY)}) },
                    };
                    if (!("__condTabSubjectPrev" in window)) window.__condTabSubjectPrev = globalStore.get(J.persistedSubjectAtom);
                    globalStore.set(W.workspaceWidthAtom, ${PANE_PX});
                    globalStore.set(B.briefingCursorAtom, ${now - SEEN_AGO});
                    return true;`
                );
                await pinDefaultView(h, "rendered");
                // dags before runs, and both before the roster, so the lineage reads them from the first frame
                await putObjects(h, [...f.dags, ...f.runs]);
                await seedRuns(h, f.runs);
                await agentPage(
                    h,
                    `const D = await mod("app/view/agents/devmock.ts");
                    globalStore.set(D.devMockEffortsAtom, ${JSON.stringify(f.efforts)});
                    return true;`
                );
                await seedDetail(h, main(f, now));
                await focusAgent(h, FOCUS);
                await roster(h, f);
                // wavesrv refuses a fixture block's controller start; its start error would tone a row
                await agentPage(h, `await nap(1500); return true;`);
                await clearStartErrors(h, f);
                // a fresh first focus: an earlier scenario in this page may have seeded cond-work's pane
                await agentPage(
                    h,
                    `const W = await mod("app/view/agents/workspacestore.ts");
                    const cond = ${JSON.stringify(COND)};
                    for (const k of ${JSON.stringify([keyOf(f, "conductor"), keyOf(f, "initiative")])}) W.closeWorkspaceTab(cond, k);
                    W.forgetFinishedRows([cond]);
                    globalStore.set(agentsModel().focusIdAtom, cond);
                    return true;`
                );
                if (!(await waitRead(h, `(o) => o.body?.feed.length > 0 && o.body.work.length === 2`))) {
                    throw new Error(`cond-work's pane never drew the Conductor tab: ${JSON.stringify(await read(h))}`);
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
            const { f, now } = ctx;
            const conductorKey = keyOf(f, "conductor");
            const initiativeKey = keyOf(f, "initiative");

            await step("main: the Conductor tab first and active with the amber dot, the Initiative tab second, neither closable; the watching line with its wake and badge, a fresh status with its risk, the bar and counts, the parked card with its time, a run row with its bar, an agent row with its activity, and a feed with a call's why, an ask's answer, a run start and a run landing", async () => {
                await settle(h);
                const o = await read(h);
                await h.shot(SHOT(1, "main"));
                const b = o?.body;
                const [c, i] = o?.tabs ?? [];
                const call = b?.feed.find((r) => r.kind === "call" && r.why != null);
                const ask = b?.feed.find((r) => r.kind === "ask");
                const runs = b?.feed.filter((r) => r.kind === "run").map((r) => r.text) ?? [];
                const ok =
                    c?.key === conductorKey &&
                    c.active &&
                    c.waiting &&
                    !c.close &&
                    i?.key === initiativeKey &&
                    !i.close &&
                    !i.waiting &&
                    b.line.tone === "watching" &&
                    b.line.text === `Watching run ${N.live} and worker ${N.worker}` &&
                    b.line.time === `wakes ${timeText(wakeAt(now))}` &&
                    b.line.badge === "auto" &&
                    b.standing === "status" &&
                    b.staleNote === null &&
                    b.headline === HEADLINE &&
                    !b.dim &&
                    /^updated \d+m ago$/.test(b.age ?? "") &&
                    b.points.map((p) => p.kind).join(",") === "point,risk" &&
                    b.segments === 8 &&
                    b.progress === "3 of 8 chunks done" &&
                    b.branch === BRANCH &&
                    b.sections.join(",") === "waits,working,feed" &&
                    b.cards.length === 1 &&
                    b.cards[0].kind === "parked" &&
                    b.cards[0].text.includes(`since ${timeText(parkedAt(now))}`) &&
                    b.work.map((w) => w.kind).join(",") === "agent,run" &&
                    b.work.find((w) => w.kind === "run").bar &&
                    b.work.find((w) => w.kind === "run").text.includes(`#${N.live}`) &&
                    b.work.find((w) => w.kind === "agent").text.includes(ACTIVITY) &&
                    call?.why === WHY &&
                    ask?.why === `Conductor: ${ANSWERED}` &&
                    ask.text.includes(ASKED) &&
                    runs.some((t) => t.includes("started:")) &&
                    runs.some((t) => t.includes("landed chunk")) &&
                    !b.feed.some((r) => r.text.includes("plan approved")) &&
                    b.foot.includes("The plan is on the Initiative tab.") &&
                    b.foot.includes("Open in Hub");
                return [ok, o];
            });

            await step("waits: with a start refused for CPU, the idle conductor's line reads 'Waiting for CPU' with its time, the badge still auto; in its turn the line is its activity again", async () => {
                const e = main(f, now);
                const gatewait = { resource: "cpu", project: "waveterm", role: "worker", ts: now - 6 * MIN };
                await seedDetail(h, { ...e, autonomy: { ...e.autonomy, gatewait } });
                const drawn = await waitRead(h, `(o) => o.body?.line.text === "Waiting for CPU"`);
                await settle(h);
                const o = await read(h);
                await h.shot(SHOT(2, "waits"));
                await roster(h, f, { [COND]: { state: "working", activity: "Reading the gate run", activeMs: 2 * MIN } });
                // a new roster restarts the fixture block's controller, whose start error reads the conductor as idle
                await agentPage(h, `await nap(1500); return true;`);
                await clearStartErrors(h, f);
                const acting = await waitRead(h, `(o) => o.body?.line.tone === "working" && o.body.line.text === "Reading the gate run"`);
                await roster(h, f);
                await agentPage(h, `await nap(1500); return true;`);
                await clearStartErrors(h, f);
                const line = o?.body?.line;
                const ok = drawn && line.tone === "idle" && /^since \d\d:\d\d$/.test(line.time ?? "") && line.badge === "auto" && acting;
                return [ok, { drawn, line, acting }];
            });

            await step("stale: a status older than its newest events dims its headline and points and shows its note first, naming the ticked chunks as chunks done and the parked and answered chunks by number; the parked card stays, so the dot stays amber", async () => {
                await seedDetail(h, stale(f, now));
                const drawn = await waitRead(h, `(o) => o.body?.staleNote != null`);
                await settle(h);
                const o = await read(h);
                await h.shot(SHOT(2, "stale"));
                const b = o?.body;
                const ok =
                    drawn &&
                    b.staleNote.startsWith("Written before ") &&
                    b.staleNote.endsWith("Newer events are under Since you looked.") &&
                    b.staleNote.includes(`${LANDED_TITLES.length} chunks done`) &&
                    b.staleNote.includes(`chunk ${N.parked} parked`) &&
                    b.staleNote.includes(`chunk ${N.ask} was answered`) &&
                    !b.staleNote.includes("done line") &&
                    b.staleFirst &&
                    b.dim &&
                    b.points.every((p) => p.dim) &&
                    /^updated \d+h ago$/.test(b.age ?? "") &&
                    b.cards.length === 1 &&
                    o.tabs[0].waiting;
                return [ok, { drawn, o }];
            });

            await step("none: right after handoff, no status and nothing live: the placeholder, 'nothing working yet', no dot and no empty sections", async () => {
                await seedRuns(h, []);
                await roster(h, f, { [COND]: { state: "working", activity: "Sizing the first chunk", activeMs: 2 * MIN }, [WORKER]: { parentTabId: undefined } });
                await seedDetail(h, none(f, now));
                // a new roster restarts the fixture block's controller, whose start error reads the conductor as idle
                await agentPage(h, `await nap(1500); return true;`);
                await clearStartErrors(h, f);
                const drawn = await waitRead(h, `(o) => o.body?.standing === "none" && o.body.work.length === 0 && o.body.line.tone === "working"`);
                await settle(h);
                const o = await read(h);
                await h.shot(SHOT(3, "none"));
                const b = o?.body;
                const ok =
                    drawn &&
                    b.noStatus === NO_STATUS &&
                    b.headline === null &&
                    b.live === "nothing working yet" &&
                    b.progress === "0 of 7 chunks done" &&
                    b.segments === 7 &&
                    b.sections.length === 0 &&
                    b.line.tone === "working" &&
                    b.line.text === "Sizing the first chunk" &&
                    !o.tabs.some((t) => t.waiting);
                await seedRuns(h, f.runs);
                await roster(h, f);
                await seedDetail(h, main(f, now));
                await waitRead(h, `(o) => o.body?.work.length === 2`);
                return [ok, { drawn, o }];
            });

            await step("open-work: the run row focuses its lead's row, and the agent row its worker's row", async () => {
                await click(h, `${AGENT_PANE} [data-conductor-work="run"]`);
                const lead = await waitWhere(h, `(w) => w.focus === ${JSON.stringify(LIVE_LEAD)} && w.surface === "agent"`);
                await settle(h);
                await h.shot(SHOT(4, "open-work-run"));
                await showCond(h, f);
                await waitRead(h, `(o) => o.body?.work.length === 2`);
                await click(h, `${AGENT_PANE} [data-conductor-work="agent"]`);
                const worker = await waitWhere(h, `(w) => w.focus === ${JSON.stringify(WORKER)} && w.surface === "agent"`);
                await settle(h);
                await h.shot(SHOT(4, "open-work-agent"));
                await showCond(h, f);
                await waitRead(h, `(o) => o.body?.work.length === 2`);
                return [lead && worker, { lead, worker }];
            });

            await step("chunk-link: #n on a feed entry, and the parked card's Open its notes, land on the Initiative tab with that chunk open", async () => {
                const openRow = (n) => `document.querySelector('${AGENT_PANE} [data-workspace-initiative-chunk="${n}"] button[aria-expanded="true"]') != null`;
                await click(h, `${AGENT_PANE} [data-conductor-feed="ask"] [data-conductor-chunk]`);
                const fromFeed = await agentPage(h, `return until(() => ${openRow(N.ask)}, ${WAIT_MS});`);
                await settle(h);
                const feedWs = await ws(h);
                await h.shot(SHOT(5, "chunk-link-feed"));
                await showCond(h, f);
                await waitRead(h, `(o) => o.body?.cards.length === 1`);
                await click(h, `${AGENT_PANE} [data-overview-card="parked"] [data-overview-card-link]`);
                const fromCard = await agentPage(h, `return until(() => ${openRow(N.parked)}, ${WAIT_MS});`);
                await settle(h);
                const cardWs = await ws(h);
                await h.shot(SHOT(5, "chunk-link-parked"));
                await showCond(h, f);
                const ok =
                    fromFeed &&
                    feedWs.active === initiativeKey &&
                    feedWs.keys.includes(`${initiativeKey}:${N.ask}`) &&
                    fromCard &&
                    cardWs.active === initiativeKey &&
                    cardWs.keys.includes(`${initiativeKey}:${N.parked}`);
                return [ok, { fromFeed, feedWs, fromCard, cardWs }];
            });

            await step("unblock: the parked card's Unblock opens an answer field under what the chunk needs; a refused send says why and keeps the text, here and on the Initiative tab's card; the next one writes it as the note, the card leaves, and the toast's Undo parks the chunk again for the same reason", async () => {
                const lib = `${REPLY_LIB} const card = () => document.querySelector('${AGENT_PANE} [data-overview-card="parked"]');
                    const needs = () => [...(card()?.querySelectorAll("div") ?? [])].find((el) => el.childElementCount === 0 && flat(el).includes(${JSON.stringify(PARKED_FOR)}));
                    const look = () => readReply(card(), needs());`;
                await waitRead(h, `(o) => o.body?.cards.length === 1`);
                await failRpc(h, "EffortMutateCommand", REFUSED);
                const opened = await agentPage(
                    h,
                    `${lib} card().querySelector('[data-overview-card-act="unblock"]').click();
                    await until(() => look().focused, ${WAIT_MS});
                    await nap(${SETTLE_MS});
                    return { ...look(), notes: card().querySelector("[data-overview-card-link]") != null };`
                );
                await h.shot(SHOT(11, "unblock-open"));
                const refused = await agentPage(
                    h,
                    `${lib} typeReply(card(), ${JSON.stringify(ANSWER)}); await nap(50); pressReply(card(), "Enter");
                    await until(() => look().error !== "", ${WAIT_MS});
                    await nap(${SETTLE_MS});
                    return look();`
                );
                await h.shot(SHOT(11, "unblock-refused"));
                await agentPage(
                    h,
                    `const W = await mod("app/view/agents/workspacestore.ts");
                    W.activateWorkspaceTab(${JSON.stringify(COND)}, ${JSON.stringify(initiativeKey)});
                    return true;`
                );
                const initiative = await agentPage(
                    h,
                    `${lib} await until(() => document.querySelector("${AGENT_PANE} [data-workspace-initiative]") != null && look().open, ${WAIT_MS});
                    await nap(${SETTLE_MS});
                    return look();`
                );
                await h.shot(SHOT(11, "unblock-initiative"));
                await showCond(h, f);
                await recordMutates(h);
                const left = await agentPage(
                    h,
                    `${lib} await until(() => document.querySelector("${AGENT_PANE} [data-conductor-tab]") != null && look().open, ${WAIT_MS});
                    card().querySelector("[data-reply-send]").click();
                    return until(() => card() == null, ${WAIT_MS});`
                );
                const sent = await takeMutates(h);
                await h.shot(SHOT(11, "unblock-sent"));
                const back = await agentPage(
                    h,
                    `${lib} const undo = () => [...document.querySelectorAll("[data-notification-toast-action]")].find((b) => flat(b) === "Undo");
                    await until(() => undo() != null, ${WAIT_MS});
                    undo()?.click();
                    return until(() => card() != null && !look().open, ${WAIT_MS});`
                );
                const undone = await takeMutates(h);
                await releaseRpc(h, "EffortMutateCommand");
                await seedDetail(h, main(f, now));
                const op = (status, note) => [{ op: "setChunkStatus", chunk: PARKED_CHUNK, status, note }];
                const kept = (r) => r.text === ANSWER && r.error === REFUSED && r.needsAbove && r.inside;
                const ok =
                    opened.focused &&
                    opened.needsAbove &&
                    opened.inside &&
                    opened.notes &&
                    opened.send === "Unblock" &&
                    kept(refused) &&
                    refused.focused &&
                    kept(initiative) &&
                    left &&
                    JSON.stringify(sent) === JSON.stringify(op("pending", ANSWER)) &&
                    back &&
                    JSON.stringify(undone) === JSON.stringify(op("blocked", PARKED_FOR));
                return [ok, { opened, refused, initiative, left, sent, back, undone }];
            });

            await step("hub: Open in Hub, and 'N more in Hub' with more than 12 fresh entries, open the initiative in Hub", async () => {
                await waitRead(h, `(o) => o.body != null`);
                await click(h, `${AGENT_PANE} [data-conductor-hub]`);
                const foot = await waitWhere(h, `(w) => w.surface === "jarvis" && w.hub === ${JSON.stringify(initiativeKey)}`);
                await settle(h);
                await h.shot(SHOT(6, "hub-open"));
                await leaveHub(h, f);
                // swapped while the Agent surface is off-screen on Hub: the feed settles to the model's rows, not the old
                // ones kept as stalled exits
                await seedDetail(h, many(f, now));
                await showCond(h, f);
                const drawn = await waitRead(h, `(o) => o.body?.more != null && o.body.feed.length === ${FEED_MAX}`);
                const o = await read(h);
                await h.shot(SHOT(6, "hub-more"));
                await click(h, `${AGENT_PANE} [data-conductor-more]`);
                const more = await waitWhere(h, `(w) => w.surface === "jarvis" && w.hub === ${JSON.stringify(initiativeKey)}`);
                await settle(h);
                await leaveHub(h, f);
                await seedDetail(h, main(f, now));
                await showCond(h, f);
                const ok = foot && drawn && o.body.feed.length === FEED_MAX && /^\d+ more in Hub$/.test(o.body.more) && more;
                return [ok, { foot, drawn, more, feed: o?.body?.feed.length, label: o?.body?.more }];
            });

            await step("zoom: the Cockpit zoom shows the Conductor tab active and the Initiative tab second", async () => {
                await agentPage(
                    h,
                    `const C = await mod("app/view/agents/cockpitsessionstore.ts");
                    const W = await mod("app/view/agents/workspacestore.ts");
                    W.activateWorkspaceTab(${JSON.stringify(COND)}, ${JSON.stringify(initiativeKey)});
                    globalStore.set(agentsModel().surfaceAtom, "cockpit");
                    await nap(${SETTLE_MS});
                    globalStore.set(C.cockpitZoomAtom, ${JSON.stringify(COND)});
                    return true;`
                );
                const drawn = await waitRead(h, `(o) => o.body?.work.length === 2`, ZOOM);
                await settle(h);
                const o = await read(h, ZOOM);
                await h.shot(SHOT(7, "zoom"));
                await agentPage(
                    h,
                    `const C = await mod("app/view/agents/cockpitsessionstore.ts");
                    globalStore.set(C.cockpitZoomAtom, null);
                    return true;`
                );
                await showCond(h, f);
                const [c, i] = o?.tabs ?? [];
                const ok = drawn && c?.key === conductorKey && c.active && !c.close && i?.key === initiativeKey && !i.close;
                return [ok, { drawn, tabs: o?.tabs }];
            });

            await step("paused: the overview's paused card under Waits on you with its Stop and Resume, and the 'paused' badge", async () => {
                await seedDetail(h, paused(f, now));
                const drawn = await waitRead(h, `(o) => o.body?.cards[0]?.kind === "paused"`);
                await settle(h);
                const o = await read(h);
                await h.shot(SHOT(8, "paused"));
                const ok =
                    drawn &&
                    o.body.line.badge === "paused" &&
                    o.body.cards[0].acts === "stop,resume" &&
                    o.body.cards.some((c) => c.kind === "parked") &&
                    o.tabs[0].waiting;
                return [ok, { drawn, o }];
            });

            await step("stop: the paused card's Stop, pressed twice, sends one stop with the workspace, and the card leaves for the 'stopped' badge", async () => {
                await answerAuto(h);
                const stop = `${AGENT_PANE} [data-overview-card="paused"] [data-overview-card-act="stop"]`;
                await click(h, stop);
                await click(h, stop);
                const drawn = await waitRead(h, `(o) => o.body?.line.badge === "stopped" && !o.body.cards.some((c) => c.kind === "paused")`);
                await settle(h);
                const o = await read(h);
                await h.shot(SHOT(8, "stop"));
                const sent = await takeAuto(h);
                await releaseRpc(h, "EffortAutoCommand");
                const ok = drawn && JSON.stringify(sent) === JSON.stringify([{ effortoid: f.effortId, action: "stop", inWorkspace: true }]);
                return [ok, { drawn, sent, line: o?.body?.line, cards: o?.body?.cards }];
            });

            await step("happened: a stop, a continue and a check-in that cleared after the status are named in its note, the continue with what to do next, and Hub's Timeline words all three", async () => {
                const e = main(f, now);
                await seedDetail(h, {
                    ...e,
                    chunks: e.chunks.map((c) => ({ ...c, workrefs: [] })),
                    events: [
                        { ts: now - 6 * MIN, kind: "checkin-answered", text: "cleared" },
                        { ts: now - 5 * MIN, kind: "auto-stopped" },
                        { ts: now - 4 * MIN, kind: "auto-continued", text: NEXT },
                    ],
                    autonomy: { ...e.autonomy, standing: standing(now - 7 * MIN) },
                });
                const note = `Written before a check-in cleared, a stop and a continue (“${NEXT}”).`;
                const drawn = await waitRead(h, `(o) => o.body?.staleNote === ${JSON.stringify(note)}`);
                await settle(h);
                const o = await read(h);
                await h.shot(SHOT(8, "happened"));
                await click(h, `${AGENT_PANE} [data-conductor-hub]`);
                await waitWhere(h, `(w) => w.surface === "jarvis" && w.hub === ${JSON.stringify(initiativeKey)}`);
                const entries = await agentPage(
                    h,
                    `const read = () => [...document.querySelectorAll("[data-hub-timeline-entry]")].map((el) => ({ kind: el.dataset.hubTimelineEntry, text: flat(el) }));
                    await until(() => read().some((r) => r.kind === "continued"), ${WAIT_MS});
                    await nap(${SETTLE_MS});
                    return read();`
                );
                await h.shot(SHOT(8, "happened-hub"));
                await leaveHub(h, f);
                await showCond(h, f);
                const at = (kind) => entries.find((r) => r.kind === kind)?.text ?? "";
                const ok =
                    drawn &&
                    at("continued").includes(`Next: ${NEXT}`) &&
                    at("stopped").includes("Stopped") &&
                    at("checkin").includes("The check-in cleared by itself");
                return [ok, { drawn, note: o?.body?.staleNote, entries }];
            });

            await step("other-day: a wake four days away reads 'wakes Dec 19 03:00' on the state line and on the Initiative tab, whole; paused yesterday, the card and a feed entry of yesterday name the day, the entry's time whole", async () => {
                const wake = dayTime(4, 3, 0);
                const pausedAt = dayTime(-1, 9, 31);
                const calledAt = dayTime(-1, 9, 20);
                const e = paused(f, now);
                const chunks = e.chunks.map((c) =>
                    c.status === "pending" ? { ...c, status: "deferred", notes: [], wakets: wake } : { ...c, wakets: undefined }
                );
                await setCursor(h, dayTime(-2, 12, 0));
                await seedDetail(h, {
                    ...e,
                    events: [],
                    chunks: chunks.map((c) => (c.label === LIVE_TITLE ? { ...c, notes: [note(calledAt, "Started the gate run.")] } : c)),
                    autonomy: { ...e.autonomy, pausedts: pausedAt, handoffts: dayTime(-2, 12, 0) },
                });
                const drawn = await waitRead(h, `(o) => o.body?.feed.some((r) => r.text.includes("Started the gate run."))`);
                await settle(h);
                const got = await agentPage(
                    h,
                    `${UNCUT_LIB}
                    const pane = document.querySelector(${JSON.stringify(AGENT_PANE)});
                    const line = pane.querySelector("[data-conductor-line-time]");
                    const cell = [...pane.querySelectorAll("[data-conductor-feed]")].find((r) => flat(r).includes("Started the gate run."))?.firstElementChild;
                    cell?.scrollIntoView({ block: "center" });
                    return { line: flat(line), lineWhole: uncut(line), card: flat(pane.querySelector('[data-overview-card="paused"]')), entry: flat(cell), entryWhole: uncut(cell),
                        today: [...pane.querySelectorAll("[data-conductor-feed]")].map((r) => flat(r.firstElementChild)) };`
                );
                await h.shot(SHOT(8, "other-day"));
                await agentPage(
                    h,
                    `const W = await mod("app/view/agents/workspacestore.ts");
                    W.activateWorkspaceTab(${JSON.stringify(COND)}, ${JSON.stringify(initiativeKey)});
                    return true;`
                );
                await settle(h);
                const aside = await agentPage(
                    h,
                    `${UNCUT_LIB}
                    const el = document.querySelector('${AGENT_PANE} [data-workspace-initiative-chunk="${N.ask}"] [data-overview-aside]');
                    el?.scrollIntoView({ block: "center" });
                    return { text: flat(el), whole: uncut(el) };`
                );
                await h.shot(SHOT(8, "other-day-initiative"));
                await setCursor(h, now - SEEN_AGO);
                await showCond(h, f);
                const ok =
                    drawn &&
                    got.line === `wakes ${timeText(wake)}` &&
                    got.lineWhole &&
                    got.card.includes(timeText(pausedAt)) &&
                    got.entry === timeText(calledAt) &&
                    got.entryWhole &&
                    aside.text === `wakes ${timeText(wake)}` &&
                    aside.whole;
                return [ok, { drawn, ...got, aside }];
            });

            await step("checkin: the check-in card answers in place with What it added, Stop and Keep going", async () => {
                await seedDetail(h, checkin(f, now));
                const drawn = await waitRead(h, `(o) => o.body?.cards.some((c) => c.kind === "checkin")`);
                await settle(h);
                const o = await read(h);
                await h.shot(SHOT(8, "checkin"));
                const card = o?.body.cards.find((c) => c.kind === "checkin");
                const ok = drawn && card?.acts === "added,stop,keepgoing" && o.tabs[0].waiting;
                return [ok, { drawn, o }];
            });

            await step("done: the report card under Where it stands and the 'done' badge", async () => {
                await seedDetail(h, done(f, now));
                const drawn = await waitRead(h, `(o) => o.body?.report != null`);
                await settle(h);
                const o = await read(h);
                await h.shot(SHOT(9, "done"));
                const ok = drawn && o.body.line.badge === "done" && o.body.report.includes(SUMMARY) && o.body.cards.length === 0 && !o.tabs[0].waiting;
                await seedDetail(h, main(f, now));
                return [ok, { drawn, o }];
            });

            await step("finished: every chunk done while the conductor is still in auto, nothing live: the footer reads all chunks done", async () => {
                const e = main(f, now);
                await seedDetail(h, { ...e, chunks: e.chunks.map((c) => ({ ...c, status: "done", workrefs: [], wakets: undefined })) });
                const drawn = await waitRead(h, `(o) => o.body?.progress === "8 of 8 chunks done"`);
                await settle(h);
                const o = await read(h);
                await h.shot(SHOT(9, "finished"));
                await seedDetail(h, main(f, now));
                const ok = drawn && o.body.line.badge === "auto" && o.body.live === "all chunks done";
                return [ok, { drawn, badge: o?.body?.line.badge, progress: o?.body?.progress, live: o?.body?.live }];
            });

            await step("strip: the collapsed strip's waiting count includes the parked card", async () => {
                await waitRead(h, `(o) => o.body?.cards.length === 1`);
                await agentPage(
                    h,
                    `const W = await mod("app/view/agents/workspacestore.ts");
                    W.setWorkspaceCollapsed(${JSON.stringify(COND)}, true);
                    return true;`
                );
                const needs = await agentPage(
                    h,
                    `await until(() => document.querySelector("[data-workspace-strip-needs]") != null, ${WAIT_MS});
                    await nap(${SETTLE_MS});
                    return { needs: flat(document.querySelector("[data-workspace-strip-needs]")), title: document.querySelector("[data-workspace-strip]")?.title ?? null };`
                );
                await h.shot(SHOT(10, "strip"));
                await agentPage(
                    h,
                    `const W = await mod("app/view/agents/workspacestore.ts");
                    W.setWorkspaceCollapsed(${JSON.stringify(COND)}, false);
                    return true;`
                );
                return [needs?.needs === "1" && (needs.title ?? "").includes("1 waiting on you"), needs];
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
            if (f != null) {
                await step("leave Hub", () => leaveHub(h, f));
                await step("clear the fixture state", () =>
                    agentPage(
                        h,
                        `const D = await mod("app/view/agents/devmock.ts");
                        const W = await mod("app/view/agents/workspacestore.ts");
                        const E = await mod("app/view/jarvis/effortstore.ts");
                        const B = await mod("app/view/jarvis/briefingstore.ts");
                        const C = await mod("app/view/agents/cockpitsessionstore.ts");
                        globalStore.set(C.cockpitZoomAtom, null);
                        globalStore.set(C.cockpitRunsAtom, (prev) => {
                            const { [${JSON.stringify(RUN_CHANNEL)}]: _r, ...byChannel } = prev.byChannel;
                            const { [${JSON.stringify(RUN_CHANNEL)}]: _f, ...fetchedAt } = prev.fetchedAt;
                            return { ...prev, byChannel, fetchedAt };
                        });
                        for (const k of ${JSON.stringify([keyOf(f, "conductor"), keyOf(f, "initiative")])}) W.closeWorkspaceTab(${JSON.stringify(COND)}, k);
                        W.forgetFinishedRows([${JSON.stringify(COND)}]);
                        const cache = new Map(globalStore.get(E.effortDetailAtom));
                        cache.delete(${JSON.stringify(`effort:${f.effortId}`)});
                        globalStore.set(E.effortDetailAtom, cache);
                        const restore = (atom, key, p) => {
                            globalStore.set(atom, p.atom);
                            if (p.stored == null) localStorage.removeItem(key); else localStorage.setItem(key, p.stored);
                        };
                        if ("__condTabPrev" in window) {
                            const p = window.__condTabPrev;
                            globalStore.set(D.devMockEffortsAtom, p.efforts);
                            restore(W.workspaceWidthAtom, ${JSON.stringify(WIDTH_KEY)}, p.width);
                            restore(B.briefingCursorAtom, ${JSON.stringify(CURSOR_KEY)}, p.cursor);
                            delete window.__condTabPrev;
                        }
                        delete window.__condTabSubjectPrev;
                        for (const o of ${JSON.stringify([...f.runs, ...f.dags].map((o) => [o.otype, o.oid]))}) {
                            WOS.updateWaveObject({ updatetype: "delete", otype: o[0], oid: o[1] });
                        }
                        return true;`
                    )
                );
                await step("clear start errors", () => clearStartErrors(h, f));
            }
            await step("release the effort writes", () => releaseRpc(h, "EffortMutateCommand"));
            await step("release the initiative's actions", () => releaseRpc(h, "EffortAutoCommand"));
            await step("focus the user's agent", () => focusAgent(h, FOCUS));
            await step("restore the roster", () => restoreRoster(h));
            await step("restore the default view", () => restoreDefaultView(h));
            await step("clear the viewport", () => h.cdp("Emulation.clearDeviceMetricsOverride", {}));
            await step("go home", () => h.goto("cockpit"));
        },
    },
];
