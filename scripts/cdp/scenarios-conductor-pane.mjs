// conductor-pane: the Initiative tab's overview (Task 4 of docs/superpowers/plans/2026-12-04-conductor-pane.md; spec
// 2026-12-04-conductor-pane-design.md). Built on the `conductors` cockpit fixture as conductor-tree loads it: the
// roster through setRoster, the efforts through devmock's devMockEffortsAtom, the runs and dags into the object store.
// That fixture holds effort summaries only, so the overview's full Effort details are built here and seeded into
// effortDetailAtom (the tab's refetch of a fixture oid fails, and a failed refetch keeps the cached entry). The live
// run's question is a dev attention item made yours through its escalation track.
//
// Steps: overview (board Overview: cond-work's pane with a File tab joined, an ask card, three groups, a run line and
// an agent line), pick-run, pick-landed, pick-zoom, then board States: paused, done, long; then closed (the line on
// another agent's pane while the conductor is closed, with its Reopen) and review (Continue on the final review card of
// an initiative that filed no report data), their writes answered in the page.

import { join } from "node:path";
import { SCENARIOS as COCKPIT_FIXTURES } from "../cockpit-fixtures/scenarios.mjs";
import { agentPage, focusAgent, pinDefaultView, restoreDefaultView, restoreRoster, setRoster } from "./agent-page-fixtures.mjs";
import { answerAuto, releaseRpc, REPLY_LIB, takeAuto } from "./scenarios-shared.mjs";

const NAME = "conductor-pane";
const SHOT = (n, what) => `cdp-shots/${NAME}-${n}-${what}.png`;
const WAIT_MS = 10_000;
// longer than a card's entrance, a fold's reveal and a tab's entrance
const SETTLE_MS = 700;
const VIEWPORT = { width: 1600, height: 950, deviceScaleFactor: 1, mobile: false };
const PANE_PX = 600;
const WIDTH_KEY = "agent.workspace.width";
const COND = "cond-work";
const FOCUS = "user-agent";
const STARTED = "cond-work-agent";
const LIVE_LEAD = "cond-work-lead";
const LIVE_TITLE = "Pause gate on run and worker starts";
const LANDED_TITLES = ["Conductor session per initiative", "Autonomy states on the effort", "Pause and resume commands"];
const BRANCH = "arc/conductor-mode";
const QUESTION = "Hold queued tasks while paused, or drop them?";
const DEV_ITEMS_KEY = "wave:dev-attention-items";
const WAIT_KEY = `${NAME}:live-ask`;
const MIN = 60_000;
// the joined File tab and the report the done state links: files in this checkout
const FILE_PATH = join(process.cwd(), "docs", "superpowers", "plans", "2026-12-04-conductor-pane.md");
const REPORT_PATH = join(process.cwd(), "docs", "superpowers", "specs", "2026-12-04-conductor-pane-design.md");
const SUMMARY = "Every chunk landed on arc/conductor-mode. The branch is ready to merge.";
const LONG = { total: 64, done: 41, next: 22, shown: 5 };

function fixture(now) {
    const f = COCKPIT_FIXTURES.conductors(now);
    const summary = f.efforts.find((e) => e.autonomy.conductor === `tab:${COND}`);
    const leadRun = (title) => f.runs.find((r) => r.title === title && r.mode === "orchestrator");
    // the engine marks an autonomous run's dag so, and runAutonomous reads the dag first: unmarked, the conductor's
    // live lead would keep a Cockpit tile it never has
    const autonomous = new Set(f.runs.filter((r) => r.autonomous).map((r) => r.oid));
    return {
        ...f,
        dags: f.dags.map((d) => (autonomous.has(d.runid) ? { ...d, autonomous: true } : d)),
        summary,
        effortId: summary.oref.slice("effort:".length),
        live: leadRun(LIVE_TITLE),
        landed: LANDED_TITLES.map(leadRun),
        channel: leadRun(LIVE_TITLE).channeloid,
    };
}

const runRef = (r) => ({ kind: "run", oref: `run:${r.oid}`, ts: r.createdts });
const note = (ts, text) => ({ ts, text, author: "agent" });
const chunk = (label, status, over = {}) => ({ label, status, updatedts: Date.now(), ...over });

// the full Effort for cond-work's initiative in one autonomy state; over replaces chunks or autonomy fields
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

// board Overview: three landed chunks, the live run's chunk, the started agent's chunk, two pending
function workingChunks(f, now) {
    const landed = f.landed.map((r, i) =>
        chunk(LANDED_TITLES[i], "done", { workrefs: [runRef(r)], notes: [note(r.completedts, "Landed on the branch.")] })
    );
    return [
        ...landed,
        chunk(LIVE_TITLE, "active", { workrefs: [runRef(f.live)], notes: [note(now - 30 * MIN, "Started as a run.")] }),
        chunk("Read the lane merge flake logs", "active", {
            workrefs: [{ kind: "agent", oref: `agent:${STARTED}`, ts: now - 8 * MIN }],
            notes: [note(now - 8 * MIN, "Put to a worker agent.")],
        }),
        chunk("Lane merge flake", "pending"),
        chunk("Conductor guide in the docs", "pending"),
    ];
}

const doneEvents = (f) => f.landed.map((r, i) => ({ ts: r.completedts, kind: "chunk-done", label: LANDED_TITLES[i] }));

function working(f, now) {
    return effortOf(f, now, { chunks: workingChunks(f, now), events: doneEvents(f), autonomy: { state: "auto", baseline: 7 } });
}

function paused(f, now) {
    return effortOf(f, now, {
        chunks: workingChunks(f, now),
        events: doneEvents(f),
        autonomy: { state: "paused", pausedfrom: "auto", pausedts: now - 18 * MIN, baseline: 7 },
    });
}

function done(f, now) {
    const chunks = workingChunks(f, now).map((c) => ({ ...c, status: "done" }));
    const events = chunks.map((c, i) => ({ ts: now - (60 - i * 5) * MIN, kind: "chunk-done", label: c.label }));
    return effortOf(f, now, { chunks, events, autonomy: { state: "done", baseline: 7, summary: SUMMARY, report: REPORT_PATH } });
}

// a 64-chunk plan: 41 done, the live run's chunk, 22 pending
function long(f, now) {
    const chunks = Array.from({ length: LONG.total }, (_, i) => {
        const n = i + 1;
        if (n <= LONG.done) return chunk(`Replay case ${n}`, "done");
        if (n === LONG.done + 1) return chunk(`Replay case ${n}`, "active", { workrefs: [runRef(f.live)] });
        return chunk(`Replay case ${n}`, "pending");
    });
    return effortOf(f, now, { chunks, events: [], autonomy: { state: "auto", baseline: LONG.total } });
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

// the live run's question: a dev attention item, made yours at once (on = false clears it)
const setAsk = (h, f, on) =>
    agentPage(
        h,
        `const C = await mod("app/view/agents/cockpitsessionstore.ts");
        const A = await mod("app/view/agents/attentionstore.ts");
        const model = agentsModel();
        const key = ${JSON.stringify(WAIT_KEY)};
        localStorage.setItem(${JSON.stringify(DEV_ITEMS_KEY)}, JSON.stringify(${JSON.stringify(on)} ? [{ key, kind: "ask",
            channelid: ${JSON.stringify(f.channel)}, runid: ${JSON.stringify(f.live.oid)}, source: ${JSON.stringify(LIVE_TITLE)},
            text: ${JSON.stringify(QUESTION)}, action: "Answer", phaseidx: 0, waitingsince: Date.now() - 3 * ${MIN} }] : []));
        await A.loadAttention();
        C.stepCockpit(model);
        if (${JSON.stringify(on)}) {
            globalStore.set(C.escalationStateAtom, (prev) => ({ ...prev, [key]: { ...prev[key], yours: true, why: "turn" } }));
            C.stepCockpit(model);
        } else {
            globalStore.set(C.escalationStateAtom, (prev) => Object.fromEntries(Object.entries(prev).filter(([k]) => k !== key)));
        }
        await nap(300);
        return globalStore.get(C.runWaitAtom(${JSON.stringify(f.live.oid)}))?.owner ?? null;`
    );

const clearStartErrors = (h, f) =>
    agentPage(
        h,
        `const K = await mod("app/view/agents/agentcontrollerstore.ts");
        for (const b of ${JSON.stringify((f?.agents ?? []).map((a) => a.blockId))}) globalStore.set(K.getStartErrorAtom(b), undefined);
        return true;`
    );

// the overview in a container (the Agent surface's pane, or the Cockpit zoom), as it draws
const READ = (scope) => `(() => {
    const flat = (el) => (el?.textContent ?? "").replace(/\\s+/g, " ").trim();
    const body = document.querySelector(${JSON.stringify(scope)} + " [data-workspace-initiative]");
    if (body == null) return null;
    const groups = [...body.querySelectorAll("[data-overview-group]")].map((g) => ({
        name: g.dataset.overviewGroup,
        rows: [...g.querySelectorAll("[data-workspace-initiative-chunk]")].map((r) => ({
            n: Number(r.dataset.workspaceInitiativeChunk),
            marker: r.dataset.overviewMarker,
            chevron: r.querySelector("[data-overview-landed]") != null,
        })),
        more: flat(g.querySelector("[data-overview-more]")) || null,
        fold: g.querySelector("[data-overview-done-fold]")?.getAttribute("aria-expanded") ?? null,
        head: flat(g.querySelector("[data-overview-done-fold]") ?? g.firstElementChild),
    }));
    const lines = [...body.querySelectorAll("[data-overview-work]")].map((w) => ({ kind: w.dataset.overviewWork, asks: w.dataset.overviewAsks != null, text: flat(w) }));
    const amber = (el) => (el.getAttribute("class") ?? "").includes("bg-askingbg");
    return {
        badge: flat(body.querySelector("[data-workspace-initiative-badge]")),
        progress: flat(body.querySelector("[data-workspace-initiative-progress]")),
        live: flat(body.querySelector("[data-overview-live]")) || null,
        branch: flat(body.querySelector("[data-overview-branch]")) || null,
        segments: body.querySelectorAll("[data-chunk-segments] > span").length,
        plain: body.querySelector("[data-overview-plain-bar]") != null,
        cards: [...body.querySelectorAll("[data-overview-card]")].map((c) => ({ kind: c.dataset.overviewCard, amber: amber(c), acts: [...c.querySelectorAll("[data-overview-card-act]")].map((b) => b.dataset.overviewCardAct).join(","), text: flat(c) })),
        report: body.querySelector("[data-overview-report]") ? flat(body.querySelector("[data-overview-report]")) : null,
        groups,
        lines,
        foot: flat(body.querySelector("[data-workspace-initiative-hub]")?.parentElement),
    };
})()`;

const AGENT_PANE = "[data-workspace-pane]";
const ZOOM = "[data-cockpit-zoom]";
const read = (h, scope = AGENT_PANE) => h.ev(READ(scope));
const waitRead = (h, test, scope = AGENT_PANE) =>
    agentPage(h, `return until(() => { const o = ${READ(scope)}; return o != null && (${test})(o); }, ${WAIT_MS});`);
const click = (h, sel) => agentPage(h, `const el = document.querySelector(${JSON.stringify(sel)}); el?.click(); return el != null;`);

const ws = (h) =>
    agentPage(
        h,
        `const W = await mod("app/view/agents/workspacestore.ts");
        const s = globalStore.get(W.workspaceAtom(${JSON.stringify(COND)}));
        return { tabs: s.tabs.map((t) => t.kind === "file" ? "file:" + t.path : t.kind), active: s.active };`
    );

// the initiative's tab in front of another agent's pane
const showOn = (h, f, id) =>
    agentPage(
        h,
        `const W = await mod("app/view/agents/workspacestore.ts");
        const model = agentsModel();
        globalStore.set(model.focusIdAtom, ${JSON.stringify(id)});
        globalStore.set(model.surfaceAtom, "agent");
        await nap(${SETTLE_MS});
        W.openWorkspaceTab(${JSON.stringify(id)}, { kind: "initiative", effortId: ${JSON.stringify(f.effortId)} });
        return true;`
    );

// cond-work focused on the Agent surface with its Initiative tab in front. Its first focus seeds the Conductor tab in
// front, so the Initiative tab opens once that has landed
const showCond = (h, f) =>
    agentPage(
        h,
        `const W = await mod("app/view/agents/workspacestore.ts");
        const model = agentsModel();
        globalStore.set(model.focusIdAtom, ${JSON.stringify(COND)});
        globalStore.set(model.surfaceAtom, "agent");
        await until(() => globalStore.get(W.workspaceAtom(${JSON.stringify(COND)})).tabs.some((t) => t.kind === "conductor"), ${WAIT_MS});
        W.openWorkspaceTab(${JSON.stringify(COND)}, { kind: "initiative", effortId: ${JSON.stringify(f.effortId)} });
        return true;`
    );

const where = (h) =>
    agentPage(
        h,
        `const C = await mod("app/view/agents/cockpitsessionstore.ts");
        const S = await mod("app/view/agents/runlineagestore.ts");
        const model = agentsModel();
        const f = globalStore.get(S.treeFoldsAtom);
        return { focus: globalStore.get(model.focusIdAtom), surface: globalStore.get(model.surfaceAtom),
            zoom: globalStore.get(C.cockpitZoomAtom), landedOpen: f.landedOpen.has(${JSON.stringify(COND)}),
            condCollapsed: f.collapsed.has(${JSON.stringify(COND)}) };`
    );

const waitWhere = (h, test) =>
    agentPage(
        h,
        `const model = agentsModel();
        return until(() => (${test})({ focus: globalStore.get(model.focusIdAtom), surface: globalStore.get(model.surfaceAtom) }), ${WAIT_MS});`
    );

const groupNames = (o) => (o?.groups ?? []).map((g) => g.name);
const rowsIn = (o, name) => o?.groups.find((g) => g.name === name)?.rows ?? [];

export const CONDUCTOR_PANE_SCENARIOS = [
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
                    const S = await mod("app/view/agents/runlineagestore.ts");
                    const W = await mod("app/view/agents/workspacestore.ts");
                    if (!("__condPaneEffortsPrev" in window)) window.__condPaneEffortsPrev = globalStore.get(D.devMockEffortsAtom);
                    if (!("__condPaneFoldsPrev" in window)) window.__condPaneFoldsPrev = globalStore.get(S.treeFoldsAtom);
                    if (!("__condPaneWidthPrev" in window)) window.__condPaneWidthPrev = { atom: globalStore.get(W.workspaceWidthAtom), stored: localStorage.getItem(${JSON.stringify(WIDTH_KEY)}) };
                    globalStore.set(W.workspaceWidthAtom, ${PANE_PX});
                    return true;`
                );
                await pinDefaultView(h, "rendered");
                // dags before runs, and both before the roster, so the lineage reads them from the first frame
                await putObjects(h, [...f.dags, ...f.runs]);
                await agentPage(
                    h,
                    `const D = await mod("app/view/agents/devmock.ts");
                    globalStore.set(D.devMockEffortsAtom, ${JSON.stringify(f.efforts)});
                    return true;`
                );
                await seedDetail(h, working(f, now));
                await focusAgent(h, FOCUS);
                await setRoster(h, f.agents);
                await focusAgent(h, FOCUS);
                // wavesrv refuses a fixture block's controller start; its start error would tone a row
                await agentPage(h, `await nap(1500); return true;`);
                await clearStartErrors(h, f);
                ctx.owner = await setAsk(h, f, true);
                await agentPage(
                    h,
                    `const W = await mod("app/view/agents/workspacestore.ts");
                    W.openWorkspaceTab(${JSON.stringify(COND)}, { kind: "file", path: ${JSON.stringify(FILE_PATH)}, line: null });
                    return true;`
                );
                await showCond(h, f);
                if (!(await waitRead(h, `(o) => o.groups.length === 3`))) {
                    throw new Error(`cond-work's pane never drew the overview: ${JSON.stringify(await read(h))}`);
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

            await step("overview: cond-work's pane holds a joined File tab, an amber ask card for the live run, In progress / Next / Done, an amber run line and a working agent line, and the read-only foot", async () => {
                await agentPage(h, `await nap(${SETTLE_MS}); return true;`);
                const o = await read(h);
                const tabs = await ws(h);
                await h.shot(SHOT(1, "overview"));
                const ask = o?.cards.find((c) => c.kind === "ask");
                const run = o?.lines.find((l) => l.kind === "run");
                const agent = o?.lines.find((l) => l.kind === "agent");
                const ok =
                    ctx.owner === "you" &&
                    tabs.tabs.includes(`file:${FILE_PATH}`) &&
                    tabs.tabs.includes("initiative") &&
                    o.progress === "3 of 7 chunks done" &&
                    o.live === "1 run and 1 agent working" &&
                    o.branch === BRANCH &&
                    o.segments === 7 &&
                    o.cards.length === 1 &&
                    ask?.amber === true &&
                    ask.text.includes(QUESTION) &&
                    ask.text.includes(LIVE_TITLE) &&
                    groupNames(o).join(",") === "In progress,Next,Done" &&
                    rowsIn(o, "In progress").map((r) => `${r.n}:${r.marker}`).join(",") === "4:amber,5:dot" &&
                    rowsIn(o, "Next").every((r) => r.marker === "ring") &&
                    rowsIn(o, "Done").every((r) => r.marker === "check" && r.chevron) &&
                    run?.asks === true &&
                    agent?.asks === false &&
                    agent.text.includes("Agent · Working") &&
                    o.foot.includes("Read-only. Ask the agent to change it.") &&
                    o.foot.includes("Open in Hub");
                return [ok, { owner: ctx.owner, tabs, o }];
            });

            await step("pick-run: a run line focuses its lead's row on the Agent surface", async () => {
                await click(h, `${AGENT_PANE} [data-overview-work="run"]`);
                const landed = await waitWhere(h, `(w) => w.focus === ${JSON.stringify(LIVE_LEAD)} && w.surface === "agent"`);
                await agentPage(h, `await nap(${SETTLE_MS}); return true;`);
                const w = await where(h);
                const row = await h.ev(`document.querySelector('[data-agent-tree] [data-tree-agent="${LIVE_LEAD}"]') != null`);
                await h.shot(SHOT(2, "pick-run"));
                await showCond(h, f);
                return [landed && row && !w.condCollapsed, { landed, row, w }];
            });

            await step("pick-landed: a done chunk's chevron opens the conductor's landed fold and focuses its lead", async () => {
                await agentPage(
                    h,
                    `const S = await mod("app/view/agents/runlineagestore.ts");
                    globalStore.set(S.treeFoldsAtom, (f) => { const landedOpen = new Set(f.landedOpen); landedOpen.delete(${JSON.stringify(COND)}); return { ...f, landedOpen }; });
                    return true;`
                );
                await waitRead(h, `(o) => o.groups.length === 3`);
                const before = await where(h);
                const lead = "cond-work-landed-3";
                await click(h, `${AGENT_PANE} [data-workspace-initiative-chunk="3"] [data-overview-landed]`);
                const landed = await waitWhere(h, `(w) => w.focus === ${JSON.stringify(lead)} && w.surface === "agent"`);
                await agentPage(h, `await nap(${SETTLE_MS}); return true;`);
                const w = await where(h);
                const row = await h.ev(`document.querySelector('[data-agent-tree] [data-tree-agent="${lead}"]') != null`);
                await h.shot(SHOT(3, "pick-landed"));
                await showCond(h, f);
                return [!before.landedOpen && landed && w.landedOpen && row, { before, landed, w, row }];
            });

            await step("pick-zoom: on the Cockpit zoom, a work line whose run has no tile lands on the Agent surface", async () => {
                await agentPage(
                    h,
                    `const C = await mod("app/view/agents/cockpitsessionstore.ts");
                    const W = await mod("app/view/agents/workspacestore.ts");
                    const model = agentsModel();
                    globalStore.set(model.surfaceAtom, "cockpit");
                    await nap(${SETTLE_MS});
                    globalStore.set(C.cockpitZoomAtom, ${JSON.stringify(COND)});
                    await nap(${SETTLE_MS});
                    W.openWorkspaceTab(${JSON.stringify(COND)}, { kind: "initiative", effortId: ${JSON.stringify(f.effortId)} });
                    return true;`
                );
                const drawn = await waitRead(h, `(o) => o.lines.some((l) => l.kind === "run")`, ZOOM);
                await agentPage(h, `await nap(${SETTLE_MS}); return true;`);
                await h.shot(SHOT(4, "pick-zoom-before"));
                await click(h, `${ZOOM} [data-overview-work="run"]`);
                const landed = await waitWhere(h, `(w) => w.focus === ${JSON.stringify(LIVE_LEAD)} && w.surface === "agent"`);
                const w = await where(h);
                await h.shot(SHOT(4, "pick-zoom"));
                await agentPage(
                    h,
                    `const C = await mod("app/view/agents/cockpitsessionstore.ts");
                    globalStore.set(C.cockpitZoomAtom, null);
                    return true;`
                );
                await showCond(h, f);
                return [drawn && landed, { drawn, landed, w }];
            });

            await step("paused: the paused card leads with its time, its Stop and its Resume, and the live run keeps its line; paused in the kickoff it has no Stop", async () => {
                await setAsk(h, f, false);
                await seedDetail(h, paused(f, now));
                const drawn = await waitRead(h, `(o) => o.cards[0]?.kind === "paused"`);
                await agentPage(h, `await nap(${SETTLE_MS}); return true;`);
                const o = await read(h);
                await h.shot(SHOT(5, "paused"));
                const card = o?.cards[0];
                const e = paused(f, now);
                await seedDetail(h, { ...e, autonomy: { ...e.autonomy, pausedfrom: "kickoff" } });
                const kickoff = await waitRead(h, `(o) => o.cards[0]?.kind === "paused" && o.cards[0].acts === "resume"`);
                const ok =
                    drawn &&
                    card.amber &&
                    card.acts === "stop,resume" &&
                    kickoff &&
                    o.lines.some((l) => l.kind === "run" && !l.asks) &&
                    groupNames(o).join(",") === "In progress,Next,Done";
                return [ok, { drawn, kickoff, o }];
            });

            await step("done: the badge reads done, the report card sits above the chunks, every chunk is in Done, and its link opens the report as a File tab", async () => {
                await seedDetail(h, done(f, now));
                const drawn = await waitRead(h, `(o) => o.report != null`);
                await agentPage(h, `await nap(${SETTLE_MS}); return true;`);
                const o = await read(h);
                await h.shot(SHOT(6, "done"));
                await click(h, `${AGENT_PANE} [data-overview-report] [data-overview-card-link]`);
                await agentPage(h, `await nap(${SETTLE_MS}); return true;`);
                const tabs = await ws(h);
                await agentPage(
                    h,
                    `const W = await mod("app/view/agents/workspacestore.ts");
                    W.closeWorkspaceTab(${JSON.stringify(COND)}, ${JSON.stringify(`file:${REPORT_PATH}`)});
                    return true;`
                );
                await showCond(h, f);
                const ok =
                    drawn &&
                    o.badge === "done" &&
                    o.report.includes(SUMMARY) &&
                    o.cards.length === 0 &&
                    groupNames(o).join(",") === "Done" &&
                    rowsIn(o, "Done").length === 7 &&
                    rowsIn(o, "Done").every((r) => r.marker === "check") &&
                    tabs.active === `file:${REPORT_PATH}`;
                return [ok, { drawn, o, tabs }];
            });

            await step("long: 64 chunks draw one plain bar, Next shows 5 rows and '17 more', Done folds to its count; both open in place", async () => {
                await seedDetail(h, long(f, now));
                const drawn = await waitRead(h, `(o) => o.plain`);
                await agentPage(h, `await nap(${SETTLE_MS}); return true;`);
                const folded = await read(h);
                await h.shot(SHOT(7, "long"));
                await click(h, `${AGENT_PANE} [data-overview-more]`);
                await click(h, `${AGENT_PANE} [data-overview-done-fold]`);
                await agentPage(h, `await nap(${SETTLE_MS}); return true;`);
                const opened = await read(h);
                await h.shot(SHOT(7, "long-opened"));
                const next = (o) => o?.groups.find((g) => g.name === "Next");
                const doneG = (o) => o?.groups.find((g) => g.name === "Done");
                const ok =
                    drawn &&
                    folded.segments === 0 &&
                    folded.progress === `${LONG.done} of ${LONG.total} chunks done` &&
                    next(folded).rows.length === LONG.shown &&
                    next(folded).more === `${LONG.next - LONG.shown} more` &&
                    doneG(folded).fold === "false" &&
                    doneG(folded).rows.length === 0 &&
                    doneG(folded).head.includes(String(LONG.done)) &&
                    next(opened).rows.length === LONG.next &&
                    next(opened).more === null &&
                    doneG(opened).fold === "true" &&
                    doneG(opened).rows.length === LONG.done;
                return [ok, { drawn, folded: { ...folded, groups: folded?.groups.map((g) => ({ ...g, rows: g.rows.length })) }, opened: { groups: opened?.groups.map((g) => ({ ...g, rows: g.rows.length })) } }];
            });

            await step("closed: with the conductor closed, its initiative's tab on another agent's pane has one line under the header naming the worker it waits for, with Reopen; Reopen sends one reopen and lands on the conductor's row, and the line is gone", async () => {
                // the worker keeps its initiative once its parent's tab is gone
                await setRoster(h, f.agents.map((a) => (a.id === STARTED ? { ...a, initiativeId: f.effortId } : a)));
                await agentPage(h, `await nap(1500); return true;`);
                await clearStartErrors(h, f);
                const e = working(f, now);
                await seedDetail(h, { ...e, autonomy: { ...e.autonomy, conductor: undefined, workspace: "fixture-ws", session: "fixture-session" } });
                await showOn(h, f, FOCUS);
                const line = `document.querySelector("${AGENT_PANE} [data-closed-conductor]")`;
                const drawn = await agentPage(h, `return until(() => flat(${line}?.querySelector("[data-closed-conductor-text]")).includes("worker"), ${WAIT_MS});`);
                await agentPage(h, `await nap(${SETTLE_MS}); return true;`);
                const read1 = await agentPage(
                    h,
                    `const el = ${line};
                    const head = document.querySelector("${AGENT_PANE} [data-chunk-segments]");
                    const group = document.querySelector("${AGENT_PANE} [data-overview-group]");
                    return { text: flat(el?.querySelector("[data-closed-conductor-text]")), reopen: el?.querySelector("[data-jarvis-autonomy-reopen]") != null,
                        placed: el != null && head.getBoundingClientRect().bottom <= el.getBoundingClientRect().top && el.getBoundingClientRect().bottom <= group.getBoundingClientRect().top };`
                );
                await h.shot(SHOT(8, "closed"));
                // with no session kept there is nothing to reopen
                await seedDetail(h, { ...e, autonomy: { ...e.autonomy, conductor: undefined, workspace: "fixture-ws" } });
                const noSession = await agentPage(h, `return until(() => ${line} != null && ${line}.querySelector("[data-jarvis-autonomy-reopen]") == null, ${WAIT_MS});`);
                await seedDetail(h, { ...e, autonomy: { ...e.autonomy, conductor: undefined, workspace: "fixture-ws", session: "fixture-session" } });
                await agentPage(h, `return until(() => ${line}?.querySelector("[data-jarvis-autonomy-reopen]") != null, ${WAIT_MS});`);
                await answerAuto(h, { reopenAs: COND });
                await click(h, `${AGENT_PANE} [data-jarvis-autonomy-reopen]`);
                await click(h, `${AGENT_PANE} [data-jarvis-autonomy-reopen]`);
                const landed = await waitWhere(h, `(w) => w.focus === ${JSON.stringify(COND)} && w.surface === "agent"`);
                const sent = await takeAuto(h);
                await releaseRpc(h, "EffortAutoCommand");
                await agentPage(h, `await nap(${SETTLE_MS}); return true;`);
                await h.shot(SHOT(8, "reopened"));
                await showOn(h, f, FOCUS);
                const gone = await agentPage(h, `return until(() => document.querySelector("${AGENT_PANE} [data-workspace-initiative]") != null && ${line} == null, ${WAIT_MS});`);
                await showCond(h, f);
                const ok =
                    drawn &&
                    read1.text.startsWith("Waiting, conductor tab closed: worker “") &&
                    read1.reopen &&
                    read1.placed &&
                    noSession &&
                    landed &&
                    gone &&
                    JSON.stringify(sent) === JSON.stringify([{ effortoid: f.effortId, action: "reopen", inWorkspace: true }]);
                return [ok, { drawn, read1, noSession, landed, gone, sent }];
            });

            await step("review: with no report data, the final review card has Continue beside Merge; sent empty it asks for nothing next, and the card leaves with the initiative back in auto", async () => {
                const e = done(f, now);
                await seedDetail(h, { ...e, autonomy: { ...e.autonomy, state: "review", stoppedts: now - 10 * MIN } });
                const drawn = await waitRead(h, `(o) => o.cards[0]?.kind === "review"`);
                const acts = (await read(h))?.cards[0]?.acts;
                await answerAuto(h);
                const lib = `${REPLY_LIB} const card = () => document.querySelector('${AGENT_PANE} [data-overview-card="review"]');`;
                const opened = await agentPage(
                    h,
                    `${lib} card().querySelector('[data-overview-card-act="continue"]').click();
                    await until(() => readReply(card()).focused, ${WAIT_MS});
                    await nap(${SETTLE_MS});
                    return readReply(card());`
                );
                await h.shot(SHOT(9, "review-continue"));
                await agentPage(h, `${lib} pressReply(card(), "Enter"); return true;`);
                const left = await waitRead(h, `(o) => o.cards.length === 0 && o.report == null`);
                const o = await read(h);
                await h.shot(SHOT(9, "review-continued"));
                const sent = await takeAuto(h);
                await releaseRpc(h, "EffortAutoCommand");
                const ok =
                    drawn &&
                    acts === "continue,merge" &&
                    opened.focused &&
                    opened.inside &&
                    left &&
                    o.badge !== "done" &&
                    JSON.stringify(sent) === JSON.stringify([{ effortoid: f.effortId, action: "continue", inWorkspace: true }]);
                return [ok, { drawn, acts, opened, left, badge: o?.badge, sent }];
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
                await step("clear the live run's ask", () => setAsk(h, f, false));
                await step("clear the fixture state", () =>
                    agentPage(
                        h,
                        `const D = await mod("app/view/agents/devmock.ts");
                        const S = await mod("app/view/agents/runlineagestore.ts");
                        const W = await mod("app/view/agents/workspacestore.ts");
                        const E = await mod("app/view/jarvis/effortstore.ts");
                        const C = await mod("app/view/agents/cockpitsessionstore.ts");
                        globalStore.set(C.cockpitZoomAtom, null);
                        W.closeWorkspaceTab(${JSON.stringify(FOCUS)}, ${JSON.stringify(`initiative:${f.effortId}`)});
                        W.closeWorkspaceTab(${JSON.stringify(COND)}, ${JSON.stringify(`file:${FILE_PATH}`)});
                        W.closeWorkspaceTab(${JSON.stringify(COND)}, ${JSON.stringify(`file:${REPORT_PATH}`)});
                        const cache = new Map(globalStore.get(E.effortDetailAtom));
                        cache.delete(${JSON.stringify(`effort:${f.effortId}`)});
                        globalStore.set(E.effortDetailAtom, cache);
                        if ("__condPaneEffortsPrev" in window) {
                            globalStore.set(D.devMockEffortsAtom, window.__condPaneEffortsPrev);
                            delete window.__condPaneEffortsPrev;
                        }
                        if ("__condPaneFoldsPrev" in window) {
                            globalStore.set(S.treeFoldsAtom, window.__condPaneFoldsPrev);
                            delete window.__condPaneFoldsPrev;
                        }
                        if ("__condPaneWidthPrev" in window) {
                            const p = window.__condPaneWidthPrev;
                            globalStore.set(W.workspaceWidthAtom, p.atom);
                            if (p.stored == null) localStorage.removeItem(${JSON.stringify(WIDTH_KEY)}); else localStorage.setItem(${JSON.stringify(WIDTH_KEY)}, p.stored);
                            delete window.__condPaneWidthPrev;
                        }
                        for (const o of ${JSON.stringify([...f.runs, ...f.dags].map((o) => [o.otype, o.oid]))}) {
                            WOS.updateWaveObject({ updatetype: "delete", otype: o[0], oid: o[1] });
                        }
                        return true;`
                    )
                );
                await step("clear start errors", () => clearStartErrors(h, f));
            }
            await step("release the initiative's actions", () => releaseRpc(h, "EffortAutoCommand"));
            await step("focus the user's agent", () => focusAgent(h, FOCUS));
            await step("restore the roster", () => restoreRoster(h));
            await step("restore the default view", () => restoreDefaultView(h));
            await step("clear the viewport", () => h.cdp("Emulation.clearDeviceMetricsOverride", {}));
            await step("go home", () => h.goto("cockpit"));
        },
    },
];
