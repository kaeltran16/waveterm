// conductor-report: a finished initiative's report in place of the report card (Task 5 of
// docs/superpowers/plans/2026-12-08-conductor-report.md; boards Main and HG-Questions). Built on the `conductors`
// cockpit fixture as conductor-tab is: the roster through setRoster, the efforts through devmock's devMockEffortsAtom,
// the runs and dags into the object store. Two of its initiatives get full Efforts with report data, seeded into
// effortDetailAtom: cond-work's done on main (board Main), cond-paused's in review on a branch (board HG-Questions).
// Their change maps are seeded into the report store's atom, and EffortChangeMapCommand and EffortMergeCommand are
// stubbed by assignment; teardown puts both back. The maps name this checkout and real commits in it, so the Diff
// surface the openers land on reads a real range.
//
// Steps: 1-5 main, 6-9 branch, 10 hub, 11 initiative tab, 12 main with no commits recorded, 13 a branch stopped before
// anything was built, 14 a branch stopped with two chunks open, 15 Continue from the footer.

import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { SCENARIOS as COCKPIT_FIXTURES } from "../cockpit-fixtures/scenarios.mjs";
import { agentPage, focusAgent, pinDefaultView, restoreDefaultView, restoreRoster, setRoster } from "./agent-page-fixtures.mjs";
import { answerAuto, releaseRpc, REPLY_LIB, takeAuto } from "./scenarios-shared.mjs";

const NAME = "conductor-report";
const SHOT = (n, what) => `cdp-shots/${NAME}-${n}-${what}.png`;
const WAIT_MS = 10_000;
// longer than a pane's reveal, a tab's entrance and a view swap
const SETTLE_MS = 700;
const VIEWPORT = { width: 1600, height: 1080, deviceScaleFactor: 1, mobile: false };
const PANE_PX = 600;
const WIDTH_KEY = "agent.workspace.width";
const MIN = 60_000;
const MAIN_COND = "cond-work";
const BRANCH_COND = "cond-paused";
const FOCUS = "user-agent";
const LIVE_LEAD = "cond-work-lead";
const LIVE_TITLE = "Pause gate on run and worker starts";
const LANDED_TITLES = ["Conductor session per initiative", "Autonomy states on the effort", "Pause and resume commands"];
const WORKER = "cond-work-agent";
const BRANCH = "wave/init-dc4f8b66";
const REPO = process.cwd();
const REPORT_PATH = join(REPO, "docs", "superpowers", "plans", "2026-12-08-conductor-report.md");
const MAIN_SUMMARY = "Open-issues sections 1 and 2 are clear.";
const BRANCH_SUMMARY = "Verify and Final wall time dropped, with no production code.";
const HELD_REASON = "main has uncommitted changes";
const NEXT = "Cut the vitest slice too.";
const REFUSED = "EC-AUTO-BUSY: the initiative's branch is being merged; try again once it ends";
const MAP_FAILURE = "git diff main...wave/init-dc4f8b66: exit status 128";
const NO_RANGE_TITLE = "No commits recorded for this landing";
const QUESTIONS = [
    "Did it do what I asked?",
    "What landed?",
    "What did it decide alone?",
    "What could break?",
    "What did it take?",
    "What's left?",
];
const AGENT_PANE = "[data-workspace-pane]";
// the chunk a decided call's #n ref names
const CALL_CHUNK = 2;

const git = (...args) => execFileSync("git", ["-C", REPO, ...args], { encoding: "utf8" }).trim();

function fixture(now) {
    const f = COCKPIT_FIXTURES.conductors(now);
    const byConductor = (id) => f.efforts.find((e) => e.autonomy.conductor === `tab:${id}`);
    const leadRun = (title) => f.runs.find((r) => r.title === title && r.mode === "orchestrator");
    const autonomous = new Set(f.runs.filter((r) => r.autonomous).map((r) => r.oid));
    const main = byConductor(MAIN_COND);
    const branch = byConductor(BRANCH_COND);
    return {
        ...f,
        dags: f.dags.map((d) => (autonomous.has(d.runid) ? { ...d, autonomous: true } : d)),
        // the summaries agree with the details' states
        efforts: f.efforts.map((e) =>
            e === main
                ? { ...e, autonomy: { ...e.autonomy, state: "done", landing: "main" } }
                : e === branch
                  ? { ...e, autonomy: { ...e.autonomy, state: "review", branch: BRANCH } }
                  : e
        ),
        main: { summary: main, id: main.oref.slice("effort:".length) },
        branch: { summary: branch, id: branch.oref.slice("effort:".length) },
        live: leadRun(LIVE_TITLE),
        landed: LANDED_TITLES.map(leadRun),
        sha: {
            head: git("rev-parse", "HEAD"),
            base: git("rev-parse", "HEAD~3"),
            commit: git("rev-parse", "--short=9", "HEAD~1"),
            merge: git("rev-parse", "HEAD~2"),
        },
    };
}

const runRef = (r) => ({ kind: "run", oref: `run:${r.oid}`, ts: r.createdts });
const chunk = (label, status, over = {}) => ({ label, status, updatedts: Date.now(), ...over });

function effortOf(f, now, which, { title, chunks, events, autonomy }) {
    return {
        otype: "effort",
        oid: f[which].id,
        version: 1,
        meta: {},
        title,
        project: "waveterm",
        status: "active",
        chunks,
        events,
        autonomy: { harness: "claude", conductor: `tab:${which === "main" ? MAIN_COND : BRANCH_COND}`, ...autonomy },
        createdts: now - 30 * 60 * MIN,
        updatedts: now,
    };
}

// board Main: everything landed on main, one chunk deferred
function mainEffort(f, now) {
    const worked = [
        ...f.landed.map((r, i) => ({ label: LANDED_TITLES[i], ref: runRef(r), mins: 30 - 7 * i })),
        { label: LIVE_TITLE, ref: runRef(f.live), mins: 27 },
        { label: "Read the lane merge flake logs", ref: { kind: "agent", oref: `agent:${WORKER}`, ts: now - 50 * MIN }, mins: 9 },
    ];
    const finished = now - 5 * MIN;
    const chunks = [
        ...worked.map((w) => chunk(w.label, "done", { workrefs: [{ ...w.ref, ts: finished - w.mins * MIN }] })),
        chunk("Non-git lock costs", "deferred"),
    ];
    const events = worked.map((w) => ({ ts: finished, kind: "chunk-done", label: w.label }));
    return effortOf(f, now, "main", {
        title: "Arc backlog: open-issues actionable and blocked rows",
        chunks,
        events,
        autonomy: {
            state: "done",
            landing: "main",
            handoffts: finished - 47 * MIN,
            summary: MAIN_SUMMARY,
            report: REPORT_PATH,
            reportdata: {
                ts: finished,
                done: [
                    { text: "Cockpit leftovers removed, railSeenAtom settled", refs: ["#1", "#2"] },
                    { text: "Code image view zooms", refs: ["#3"] },
                    { text: "dag lock no longer waits on git", reading: "all git work under it", refs: ["#4"] },
                    { text: "Stale pointers fixed", refs: ["#5"] },
                ],
                calls: [
                    { text: "Unblocked the tauri bump", why: "its fix shipped 11-28", refs: [`#${CALL_CHUNK}`] },
                    { text: "Folded #2 into #1's run", why: "same files", refs: [`run:${f.live.oid}`] },
                    { text: "Measured the lock before changing it", refs: ["#4"] },
                ],
                guards: [
                    { clause: "Moving git out of the lock loses an outcome", guard: "Progress applied only on a matching RunID", status: "ok", refs: ["#4"] },
                    { clause: "Removing dead code stops the pet's finished event", guard: "The background-agents poll kept, with tests", status: "ok", refs: ["#1"] },
                    { clause: "The bump crashes the app", guard: "60 reloads with IPC and http checked", status: "ok", refs: ["#5"] },
                ],
                chunks: [
                    { n: 1, name: "Cockpit leftovers", refs: [f.sha.commit] },
                    { n: 4, name: "dag lock" },
                ],
                left: [{ text: "The lock changes reach your installed Arc at the next tauri:build", warn: true }],
            },
        },
    });
}

// board HG-Questions: in review on a branch, two chunks deferred, spend and metrics filed, one guard caught
function branchEffort(f, now, over = {}) {
    const names = ["Measure", "Runners", "Evidence", "Go slice", "vitest slice", "CDP slice", "Re-measure", "Merge", "Canvas poller", "Kickoff scenarios"];
    const chunks = names.map((n, i) => chunk(n, i < 8 ? "done" : "deferred"));
    const finished = now - 2 * MIN;
    return effortOf(f, now, "branch", {
        title: "Cut test and CDP scenario wall time",
        chunks,
        events: [],
        autonomy: {
            state: "review",
            landing: "branch",
            branch: BRANCH,
            handoffts: finished - 19 * 60 * MIN,
            summary: BRANCH_SUMMARY,
            report: REPORT_PATH,
            reportdata: {
                ts: finished,
                done: [
                    { text: "Go, vitest and CDP audited, patches landed", refs: ["#4", "#5", "#6"] },
                    { text: "Every slice reviewed and merged on the branch", refs: ["#8"] },
                    { text: "Re-measured against the 12-07 baseline", refs: ["#7"] },
                    { text: "Within $200" },
                ],
                metrics: [
                    { label: "Final", before: 5610, after: 4505, unit: "s", refs: ["#7"] },
                    { label: "vitest", before: 60.2, after: 47.9, unit: "s", refs: ["#7"] },
                ],
                calls: [
                    { text: "Stayed on the CDP harness", why: "you asked about Playwright" },
                    { text: "Retried s1 through WMI", why: "the session killed it" },
                    { text: "Reverted a cut the re-measure caught", refs: [f.sha.commit] },
                ],
                guards: [
                    { clause: "A cut removes the only check for some behaviour", guard: "diff-comments step 6 regressed and was reverted", status: "caught", refs: [f.sha.commit] },
                    { clause: "A UI surface is left with no scenario step", guard: "Every surface keeps a step", status: "ok" },
                    { clause: "Wall time does not measurably drop", guard: "Final −20%, vitest −20%", status: "ok", refs: ["#7"] },
                ],
                spend: { usd: 177.47, budget: 200 },
                jobs: 23,
                chunks: [
                    { n: 6, name: "CDP", usd: 80.96 },
                    { n: 4, name: "Go", usd: 57.34 },
                    { n: 5, name: "vitest", usd: 16.81 },
                    { n: 1, name: "Measure", usd: 10.89 },
                ],
            },
            ...over,
        },
    });
}

const group = (name, code, test, add, del, top, paths) => ({ name, code, test, add, del, top, paths });

const mainMap = (f) => ({
    cwd: REPO,
    base: f.sha.base,
    head: f.sha.head,
    form: "tips",
    commits: 6,
    files: 51,
    add: 980,
    del: 1636,
    groups: [
        group("frontend/", 20, 9, 148, 777,
            [{ name: "app/view/agents", files: 24 }, { name: "app/view/jarvis", files: 2 }, { name: "app/store", files: 1 }],
            ["frontend/app/view/agents/conductortab.tsx", "frontend/app/view/agents/workspaceoverview.tsx"]),
        group("pkg/", 11, 3, 320, 191,
            [{ name: "orchestrate", files: 9 }, { name: "wshrpc/wshserver", files: 2 }, { name: "wshrpc", files: 1 }],
            ["pkg/orchestrate/landinitiative.go"]),
        group("src-tauri/", 2, 0, 441, 617, [{ name: "Cargo.lock", files: 1 }, { name: "Cargo.toml", files: 1 }],
            ["src-tauri/Cargo.lock", "src-tauri/Cargo.toml"]),
        group("docs/", 2, 0, 14, 31, [{ name: "open-issues.md", files: 1 }, { name: "deferred.md", files: 1 }],
            ["docs/open-issues.md", "docs/deferred.md"]),
        group("scripts/", 0, 2, 40, 3, [{ name: "cdp", files: 2 }], ["scripts/cdp/scenarios.mjs"]),
        group("(root)", 2, 0, 17, 17, [{ name: "package.json", files: 1 }, { name: "Taskfile.yml", files: 1 }],
            ["package.json", "Taskfile.yml"]),
    ],
});

const branchMap = (f) => ({
    cwd: REPO,
    base: "main",
    head: f.sha.head,
    form: "mergebase",
    commits: 41,
    files: 180,
    add: 3211,
    del: 2759,
    groups: [
        group("pkg/", 1, 86, 1334, 1308,
            [{ name: "orchestrate", files: 29 }, { name: "wshrpc", files: 9 }, { name: "wavevault", files: 7 }, { name: "gitinfo", files: 5 }, { name: "+ 18 more", files: 0 }],
            ["pkg/orchestrate/orchestrate_test.go"]),
        group("scripts/", 1, 55, 898, 473, [{ name: "cdp", files: 52 }, { name: "bench", files: 2 }, { name: "verify.mjs", files: 1 }],
            ["scripts/cdp/scenarios.mjs", "scripts/verify.mjs"]),
        group("frontend/", 1, 34, 975, 977, [{ name: "app/view", files: 27 }, { name: "app/cockpit", files: 5 }, { name: "app/store", files: 3 }],
            ["frontend/app/view/agents/conductortab.tsx"]),
        group("(root)", 1, 1, 4, 1, [{ name: "vitest.config.ts", files: 1 }, { name: "vitest.config.test.ts", files: 1 }],
            ["vitest.config.ts"]),
    ],
});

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

// each map under the key its effort's autonomy reads it with, as a finished load leaves it
const seedMap = (h, effort, map) =>
    agentPage(
        h,
        `const S = await mod("app/view/agents/conductorreportstore.ts");
        const effort = ${JSON.stringify(effort)};
        const next = new Map(globalStore.get(S.changeMapAtom));
        next.set("effort:" + effort.oid, { key: S.changeMapKey(effort.autonomy), state: { kind: "ok", map: ${JSON.stringify(map)} } });
        globalStore.set(S.changeMapAtom, next);
        return true;`
    );

// The change map answers from window.__crMaps unless __crMapMode is "pending" or "reject"; a merge stays pending
// unless __crMergeLand is set, when it stores that land on the effort as the server does, which pushes it.
const installStubs = (h, maps) =>
    agentPage(
        h,
        `const { RpcApi } = await mod("app/store/wshclientapi.ts");
        const E = await mod("app/view/jarvis/effortstore.ts");
        window.__crHeld ??= { map: RpcApi.EffortChangeMapCommand, merge: RpcApi.EffortMergeCommand };
        window.__crMaps = ${JSON.stringify(maps)};
        window.__crMapMode = "ok";
        window.__crMapCalls = [];
        window.__crMergeCalls = [];
        window.__crMergeLand = null;
        RpcApi.EffortChangeMapCommand = (_c, data) => {
            window.__crMapCalls.push(data.effortoid);
            if (window.__crMapMode === "pending") return new Promise(() => {});
            if (window.__crMapMode === "reject") return Promise.reject(new Error(${JSON.stringify(MAP_FAILURE)}));
            const m = window.__crMaps[data.effortoid];
            return m ? Promise.resolve(m) : Promise.reject(new Error("no fixture map for " + data.effortoid));
        };
        RpcApi.EffortMergeCommand = (_c, data, opts) => {
            window.__crMergeCalls.push({ effortoid: data.effortoid, timeout: opts?.timeout ?? null });
            const land = window.__crMergeLand;
            if (land == null) return new Promise(() => {});
            const oref = "effort:" + data.effortoid;
            const cur = globalStore.get(E.effortDetailAtom).get(oref);
            const next = new Map(globalStore.get(E.effortDetailAtom));
            next.set(oref, { ...cur, autonomy: { ...cur.autonomy, merge: land, ...(land.state === "landed" ? { state: "done" } : {}) } });
            globalStore.set(E.effortDetailAtom, next);
            return Promise.resolve(land);
        };
        return true;`
    );

const clearStartErrors = (h, f) =>
    agentPage(
        h,
        `const K = await mod("app/view/agents/agentcontrollerstore.ts");
        for (const b of ${JSON.stringify((f?.agents ?? []).map((a) => a.blockId))}) globalStore.set(K.getStartErrorAtom(b), undefined);
        return true;`
    );

// the report as the pane draws it
const READ = `(() => {
    const flat = (el) => (el?.textContent ?? "").replace(/\\s+/g, " ").trim();
    const pane = document.querySelector(${JSON.stringify(AGENT_PANE)});
    const r = pane?.querySelector("[data-conductor-report]");
    if (r == null) return null;
    const footer = pane.querySelector("[data-report-footer]");
    const map = r.querySelector("[data-report-map]");
    return {
        inConductorTab: r.closest("[data-conductor-tab]") != null,
        inInitiativeTab: r.closest("[data-workspace-initiative]") != null,
        badge: r.querySelector("[data-report-badge]")?.dataset.reportBadge ?? null,
        summary: flat(r.querySelector("[data-report-summary]")),
        meta: flat(r.querySelector("[data-report-meta]")),
        file: r.querySelector("[data-report-file]") != null,
        questions: [...r.querySelectorAll("[data-report-question]")].map((q) => ({
            key: q.dataset.reportQuestion,
            text: flat(q.querySelector("button > span")),
            open: q.querySelector(":scope > button").getAttribute("aria-expanded") === "true",
            answer: flat(q.querySelector("[data-report-answer]")),
            tone: q.querySelector("[data-report-answer]")?.dataset.reportAnswer ?? null,
            sub: flat(q.querySelector("[data-report-sub]")),
            lines: [...q.querySelectorAll("[data-report-line]")].map((l) => ({ tone: l.dataset.reportLine, text: flat(l) })),
        })),
        guards: [...r.querySelectorAll("[data-report-guard]")].map((g) => g.dataset.reportGuard),
        map: map == null ? null : {
            kind: map.dataset.reportMap,
            diff: map.querySelector("[data-report-map-diff]")?.disabled === false,
            diffTitle: map.querySelector("[data-report-map-diff]")?.title ?? null,
            message: flat(map.querySelector("[data-report-map-message]")) || null,
            groups: [...map.querySelectorAll("[data-report-group]")].map((g) => ({
                name: g.dataset.reportGroup,
                open: g.querySelector("button").getAttribute("aria-expanded") === "true",
                top: [...(g.querySelector("[data-report-group-top]")?.children ?? [])].map(flat),
                diff: g.querySelector("[data-report-group-diff]") != null,
            })),
            dim: [...map.querySelectorAll("[data-report-bar][data-report-dim]")].map((s) => s.dataset.reportBar),
        },
        footer: footer == null ? null : {
            landing: flat(footer.querySelector("[data-report-landing]")),
            landed: footer.querySelector("[data-report-landed]") != null,
            merge: footer.querySelector("[data-report-merge]") != null,
            mergePrimary: footer.querySelector("[data-report-merge]")?.dataset.primary != null,
            mergeEnabled: footer.querySelector("[data-report-merge]")?.disabled === false,
            openDiff: footer.querySelector("[data-report-open-diff]")?.disabled === false,
            openDiffTitle: footer.querySelector("[data-report-open-diff]")?.title ?? null,
        },
        merges: [...pane.querySelectorAll("button")].filter((b) => flat(b) === "Merge").length,
        reviewCard: pane.querySelector('[data-overview-card="review"]') != null,
        reportCard: pane.querySelector("[data-overview-report]") != null,
        beforeChunks: (() => {
            const chunks = pane.querySelector('[aria-label="Chunks"]');
            return chunks != null && (r.compareDocumentPosition(chunks) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0;
        })(),
    };
})()`;

const read = (h) => h.ev(READ);
const waitRead = (h, test) => agentPage(h, `return until(() => { const o = ${READ}; return o != null && (${test})(o); }, ${WAIT_MS});`);
const settle = (h) => agentPage(h, `await nap(${SETTLE_MS}); return true;`);
const click = (h, sel) =>
    agentPage(h, `const el = document.querySelector(${JSON.stringify(sel)}); el?.scrollIntoView({ block: "center" }); el?.click(); return el != null;`);
const q = (key) => `${AGENT_PANE} [data-report-question="${key}"]`;
// opens a question row unless it is open
const openQuestion = (h, key) =>
    agentPage(
        h,
        `const b = document.querySelector(${JSON.stringify(`${q(key)} > button`)});
        if (b == null) return false;
        if (b.getAttribute("aria-expanded") !== "true") b.click();
        b.scrollIntoView({ block: "start" });
        await nap(${SETTLE_MS});
        return true;`
    );

// the conductor focused on the Agent surface with the tab in front
const showTab = (h, cond, key) =>
    agentPage(
        h,
        `const W = await mod("app/view/agents/workspacestore.ts");
        const model = agentsModel();
        globalStore.set(model.surfaceAtom, "agent");
        globalStore.set(model.focusIdAtom, ${JSON.stringify(cond)});
        W.setWorkspaceCollapsed(${JSON.stringify(cond)}, false);
        // a conductor's two tabs are seeded once it is focused
        const has = () => globalStore.get(W.workspaceAtom(${JSON.stringify(cond)})).tabs.some((t) => t.kind + ":" + t.effortId === ${JSON.stringify(key)});
        await until(has, ${WAIT_MS});
        W.activateWorkspaceTab(${JSON.stringify(cond)}, ${JSON.stringify(key)});
        return has();`
    );

const ws = (h, cond) =>
    agentPage(
        h,
        `const W = await mod("app/view/agents/workspacestore.ts");
        const s = globalStore.get(W.workspaceAtom(${JSON.stringify(cond)}));
        return { keys: s.tabs.map((t) => t.kind === "initiative" ? "initiative:" + t.effortId + ":" + t.open : t.kind === "file" ? "file:" + t.path : t.kind + ":" + (t.effortId ?? "")), active: s.active };`
    );

// where an opener landed: the surface, the focus, and the Diff surface's scope with its compare state
const where = (h) =>
    agentPage(
        h,
        `const model = agentsModel();
        const C = await mod("app/view/agents/comparestore.ts");
        const s = globalStore.get(model.diffScopeAtom);
        return { surface: globalStore.get(model.surfaceAtom), focus: globalStore.get(model.focusIdAtom),
            origin: s?.repo.origin ?? null, range: s?.range ?? null, refs: globalStore.get(C.compareRefsAtom),
            file: globalStore.get(C.compareSelectedFileAtom) };`
    );
const waitWhere = (h, test) =>
    agentPage(
        h,
        `const model = agentsModel();
        const C = await mod("app/view/agents/comparestore.ts");
        return until(() => {
            const s = globalStore.get(model.diffScopeAtom);
            return (${test})({ surface: globalStore.get(model.surfaceAtom), focus: globalStore.get(model.focusIdAtom), range: s?.range ?? null,
                origin: s?.repo.origin ?? null, refs: globalStore.get(C.compareRefsAtom), file: globalStore.get(C.compareSelectedFileAtom) });
        }, ${WAIT_MS});`
    );
const onRange = (w, map) =>
    w.surface === "files" &&
    w.origin?.kind === "project" &&
    w.origin.path === map.cwd &&
    w.range?.kind === "compare" &&
    w.range.base === map.base &&
    w.range.head === map.head &&
    w.range.form === map.form;

const leaveHub = (h, f) =>
    agentPage(
        h,
        `const W = await mod("app/view/agents/workspacestore.ts");
        const J = await mod("app/view/jarvis/jarvissubjectstore.ts");
        W.closeWorkspaceTab("hub", ${JSON.stringify(`initiative:${f.branch.id}`)});
        if ("__crSubjectPrev" in window) globalStore.set(J.persistedSubjectAtom, window.__crSubjectPrev);
        return true;`
    );

const tabKeys = (f, which) => [`conductor:${f[which].id}`, `initiative:${f[which].id}`];

export const CONDUCTOR_REPORT_SCENARIOS = [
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
                ctx.maps = { main: mainMap(f), branch: branchMap(f) };
                await agentPage(
                    h,
                    `const D = await mod("app/view/agents/devmock.ts");
                    const W = await mod("app/view/agents/workspacestore.ts");
                    const J = await mod("app/view/jarvis/jarvissubjectstore.ts");
                    if (!("__crPrev" in window)) window.__crPrev = {
                        efforts: globalStore.get(D.devMockEffortsAtom),
                        width: { atom: globalStore.get(W.workspaceWidthAtom), stored: localStorage.getItem(${JSON.stringify(WIDTH_KEY)}) },
                        scope: globalStore.get(agentsModel().diffScopeAtom),
                    };
                    if (!("__crSubjectPrev" in window)) window.__crSubjectPrev = globalStore.get(J.persistedSubjectAtom);
                    globalStore.set(W.workspaceWidthAtom, ${PANE_PX});
                    return true;`
                );
                await pinDefaultView(h, "rendered");
                await installStubs(h, { [f.main.id]: ctx.maps.main, [f.branch.id]: ctx.maps.branch });
                await putObjects(h, [...f.dags, ...f.runs]);
                await agentPage(
                    h,
                    `const D = await mod("app/view/agents/devmock.ts");
                    globalStore.set(D.devMockEffortsAtom, ${JSON.stringify(f.efforts)});
                    return true;`
                );
                const main = mainEffort(f, now);
                const branch = branchEffort(f, now);
                await seedDetail(h, main);
                await seedDetail(h, branch);
                await seedMap(h, main, ctx.maps.main);
                await seedMap(h, branch, ctx.maps.branch);
                await focusAgent(h, FOCUS);
                await setRoster(h, f.agents);
                // wavesrv refuses a fixture block's controller start; its start error would tone a row
                await agentPage(h, `await nap(1500); return true;`);
                await clearStartErrors(h, f);
                await agentPage(
                    h,
                    `const W = await mod("app/view/agents/workspacestore.ts");
                    for (const [cond, keys] of ${JSON.stringify([[MAIN_COND, tabKeys(f, "main")], [BRANCH_COND, tabKeys(f, "branch")]])}) {
                        for (const k of keys) W.closeWorkspaceTab(cond, k);
                        W.forgetFinishedRows([cond]);
                    }
                    return true;`
                );
                await showTab(h, MAIN_COND, `conductor:${f.main.id}`);
                if (!(await waitRead(h, `(o) => o.inConductorTab && o.badge === "done"`))) {
                    throw new Error(`cond-work's Conductor tab never drew the report: ${JSON.stringify(await read(h))}`);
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
            const { f, now, maps } = ctx;
            const mainCond = `conductor:${f.main.id}`;
            const showMain = () => showTab(h, MAIN_COND, mainCond);
            const showBranch = () => showTab(h, BRANCH_COND, `conductor:${f.branch.id}`);

            await step("1. main: the done report on the Conductor tab: badge done, six questions, footer 'landed on main', no Merge; its report.md link opens the report as a File tab", async () => {
                await settle(h);
                const o = await read(h);
                await h.shot(SHOT(1, "main"));
                await click(h, `${AGENT_PANE} [data-report-file]`);
                const opened = await agentPage(
                    h,
                    `const W = await mod("app/view/agents/workspacestore.ts");
                    return until(() => globalStore.get(W.workspaceAtom(${JSON.stringify(MAIN_COND)})).active === ${JSON.stringify(`file:${REPORT_PATH}`)}, ${WAIT_MS});`
                );
                await settle(h);
                await h.shot(SHOT(1, "report-file"));
                await agentPage(
                    h,
                    `const W = await mod("app/view/agents/workspacestore.ts");
                    W.closeWorkspaceTab(${JSON.stringify(MAIN_COND)}, ${JSON.stringify(`file:${REPORT_PATH}`)});
                    return true;`
                );
                await showMain();
                const ok =
                    o.inConductorTab &&
                    o.badge === "done" &&
                    o.summary === MAIN_SUMMARY &&
                    /^Finished \d\d:\d\d · 47m$/.test(o.meta) &&
                    o.questions.map((x) => x.text).join("|") === QUESTIONS.join("|") &&
                    o.questions.every((x) => !x.open) &&
                    o.footer?.landing === "landed on main · 6 commits" &&
                    o.footer.landed &&
                    !o.footer.merge &&
                    o.merges === 0 &&
                    opened;
                return [ok, { o, opened }];
            });

            await step("2. main: What could break? opens to its guards and the change map", async () => {
                await waitRead(h, `(o) => o.inConductorTab`);
                await openQuestion(h, "break");
                const o = await read(h);
                await h.shot(SHOT(2, "break"));
                const brk = o.questions.find((x) => x.key === "break");
                const ok =
                    brk.open &&
                    brk.answer === "3 of 3 guarded" &&
                    brk.tone === "ok" &&
                    brk.sub === "51 files · net −656 lines" &&
                    o.questions.filter((x) => x.open).length === 1 &&
                    o.guards.join(",") === "ok,ok,ok" &&
                    o.map?.kind === "ok" &&
                    o.map.groups.map((g) => g.name).join(",") === maps.main.groups.map((g) => g.name).join(",") &&
                    o.map.dim.length === 0 &&
                    o.map.diff &&
                    o.footer?.openDiff;
                return [ok, o];
            });

            await step("3. main: picking a folder shows its subfolders and Diff of these, the others dimmed", async () => {
                await click(h, `${AGENT_PANE} [data-report-group="pkg/"] > button`);
                await settle(h);
                const o = await read(h);
                await h.shot(SHOT(3, "folder"));
                const pkg = o.map?.groups.find((g) => g.name === "pkg/");
                const ok =
                    pkg?.open &&
                    pkg.top.join("|") === "orchestrate 9|wshrpc/wshserver 2|wshrpc 1" &&
                    pkg.diff &&
                    o.map.groups.filter((g) => g.open).length === 1 &&
                    o.map.dim.length === maps.main.groups.length - 1 &&
                    !o.map.dim.includes("pkg/");
                return [ok, o.map];
            });

            await step("4. main: Diff of these, the map's Open the diff and the footer's Open the diff switch to the Diff surface on the map's range", async () => {
                const map = maps.main;
                await click(h, `${AGENT_PANE} [data-report-group="pkg/"] [data-report-group-diff]`);
                const these = await waitWhere(h, `(w) => ${onRange.toString()}(w, ${JSON.stringify(map)}) && w.file === ${JSON.stringify(map.groups[1].paths[0])}`);
                await settle(h);
                await h.shot(SHOT(4, "diff-of-these"));
                const theseAt = await where(h);
                await showMain();
                await waitRead(h, `(o) => o.inConductorTab`);
                await openQuestion(h, "break");
                await click(h, `${AGENT_PANE} [data-report-map-diff]`);
                const mapDiff = await waitWhere(h, `(w) => ${onRange.toString()}(w, ${JSON.stringify(map)})`);
                await settle(h);
                await showMain();
                await waitRead(h, `(o) => o.footer?.openDiff`);
                await click(h, `${AGENT_PANE} [data-report-open-diff]`);
                const footDiff = await waitWhere(h, `(w) => ${onRange.toString()}(w, ${JSON.stringify(map)})`);
                await settle(h);
                await h.shot(SHOT(4, "open-the-diff"));
                await showMain();
                return [these && mapDiff && footDiff, { these, theseAt, mapDiff, footDiff }];
            });

            await step("5. main: refs under What did it decide alone? and What landed? open: #n the Initiative tab on that chunk, run:<id> its run's row, a commit the Diff surface on that commit", async () => {
                await waitRead(h, `(o) => o.inConductorTab`);
                await openQuestion(h, "decided");
                await h.shot(SHOT(5, "decided"));
                await click(h, `${q("decided")} [data-report-ref="chunk"]`);
                // a done chunk sits in the folded Done group, so the tab's own state says which chunk it opened on
                const chunkOpen = await agentPage(
                    h,
                    `return until(() => document.querySelector('${AGENT_PANE} [data-workspace-initiative]') != null, ${WAIT_MS});`
                );
                const chunkWs = await ws(h, MAIN_COND);
                await settle(h);
                await h.shot(SHOT(5, "chunk-ref"));
                await showMain();
                await waitRead(h, `(o) => o.inConductorTab`);
                await openQuestion(h, "decided");
                await click(h, `${q("decided")} [data-report-ref="run"]`);
                const run = await waitWhere(h, `(w) => w.surface === "agent" && w.focus === ${JSON.stringify(LIVE_LEAD)}`);
                await settle(h);
                await h.shot(SHOT(5, "run-ref"));
                await showMain();
                await waitRead(h, `(o) => o.inConductorTab`);
                await openQuestion(h, "landed");
                await click(h, `${q("landed")} [data-report-ref="commit"]`);
                const commit = await waitWhere(
                    h,
                    `(w) => w.surface === "files" && w.range?.kind === "compare" && w.range.base === ${JSON.stringify(`${f.sha.commit}^`)} && w.range.head === ${JSON.stringify(f.sha.commit)} && w.range.form === "tips"`
                );
                await settle(h);
                await h.shot(SHOT(5, "commit-ref"));
                const commitAt = await where(h);
                await showMain();
                const ok =
                    chunkOpen &&
                    chunkWs.active === `initiative:${f.main.id}` &&
                    chunkWs.keys.includes(`initiative:${f.main.id}:${CALL_CHUNK}`) &&
                    run &&
                    commit;
                return [ok, { chunkOpen, chunkWs, run, commit, commitAt }];
            });

            await step("6. branch: the review report with one Merge: badge review, exactly one Merge in the pane, no review wait card", async () => {
                await showBranch();
                const drawn = await waitRead(h, `(o) => o.inConductorTab && o.badge === "review"`);
                await settle(h);
                const o = await read(h);
                await h.shot(SHOT(6, "branch"));
                const answers = Object.fromEntries(o.questions.map((x) => [x.key, x.answer]));
                const ok =
                    drawn &&
                    o.summary === BRANCH_SUMMARY &&
                    o.merges === 1 &&
                    o.footer?.merge &&
                    o.footer.mergeEnabled &&
                    o.footer.mergePrimary &&
                    !o.footer.landed &&
                    o.footer.landing === `${BRANCH} → main` &&
                    o.footer.openDiff &&
                    !o.reviewCard &&
                    answers.landed === "8 of 10 chunks" &&
                    answers.took === "$177.47" &&
                    answers.left === "2 follow-ups";
                return [ok, o];
            });

            await step("7. branch: What could break? open with a folder picked", async () => {
                await openQuestion(h, "break");
                await click(h, `${AGENT_PANE} [data-report-group="scripts/"] > button`);
                await settle(h);
                const o = await read(h);
                await h.shot(SHOT(7, "branch-break"));
                const brk = o.questions.find((x) => x.key === "break");
                const scripts = o.map?.groups.find((g) => g.name === "scripts/");
                const ok =
                    brk.answer === "1 of 3 caught" &&
                    brk.tone === "warn" &&
                    brk.sub === "180 files · net +452 lines" &&
                    o.guards.join(",") === "warn,ok,ok" &&
                    scripts?.open &&
                    scripts.diff &&
                    o.map.dim.length === maps.branch.groups.length - 1 &&
                    o.map.diff &&
                    o.footer?.openDiff;
                return [ok, o];
            });

            await step("8. branch: the change map loading, then failing", async () => {
                const reload = (mode) =>
                    agentPage(
                        h,
                        `const S = await mod("app/view/agents/conductorreportstore.ts");
                        const E = await mod("app/view/jarvis/effortstore.ts");
                        const oref = ${JSON.stringify(`effort:${f.branch.id}`)};
                        window.__crMapMode = ${JSON.stringify(mode)};
                        const next = new Map(globalStore.get(S.changeMapAtom));
                        next.delete(oref);
                        globalStore.set(S.changeMapAtom, next);
                        const e = globalStore.get(E.effortDetailAtom).get(oref);
                        S.loadChangeMap(e.oid, S.changeMapKey(e.autonomy)).catch(() => {});
                        return true;`
                    );
                await reload("pending");
                const loading = await waitRead(h, `(o) => o.map?.kind === "loading"`);
                await settle(h);
                const lo = await read(h);
                await h.shot(SHOT(8, "loading"));
                await reload("reject");
                const failing = await waitRead(h, `(o) => o.map?.kind === "error"`);
                await settle(h);
                const fo = await read(h);
                await h.shot(SHOT(8, "failed"));
                await agentPage(h, `window.__crMapMode = "ok"; return true;`);
                await seedMap(h, branchEffort(f, now), maps.branch);
                const brk = (o) => o.questions.find((x) => x.key === "break");
                const ok =
                    loading &&
                    lo.map.message === "reading the change map…" &&
                    lo.map.groups.length === 0 &&
                    brk(lo).sub === "reading the change map…" &&
                    !lo.footer.openDiff &&
                    failing &&
                    fo.map.message === `change map failed: ${MAP_FAILURE}` &&
                    fo.map.groups.length === 0 &&
                    brk(fo).sub === `change map failed: ${MAP_FAILURE}`;
                return [ok, { lo, fo }];
            });

            await step("9. branch: footer Merge held, then landed: held keeps Merge with the reason; landed sets the merge commit and reads 'merged <branch> → main'", async () => {
                await waitRead(h, `(o) => o.map?.kind === "ok"`);
                await agentPage(h, `window.__crMergeLand = ${JSON.stringify({ state: "held", reason: HELD_REASON })}; window.__crMergeCalls = []; return true;`);
                await click(h, `${AGENT_PANE} [data-report-merge]`);
                const held = await waitRead(h, `(o) => o.footer?.landing.includes(${JSON.stringify(`held: ${HELD_REASON}`)}) && o.footer.mergeEnabled`);
                await settle(h);
                const ho = await read(h);
                await h.shot(SHOT(9, "held"));
                const before = await agentPage(h, `return window.__crMapCalls.length;`);
                await agentPage(h, `window.__crMergeLand = ${JSON.stringify({ state: "landed", commit: f.sha.merge })}; return true;`);
                await click(h, `${AGENT_PANE} [data-report-merge]`);
                const landed = await waitRead(h, `(o) => o.footer?.landed && !o.footer.merge`);
                // the merge commit moves the map's range, so it is read again
                const reread = await agentPage(h, `return until(() => window.__crMapCalls.length > ${before}, ${WAIT_MS});`);
                await settle(h);
                const lo = await read(h);
                await h.shot(SHOT(9, "landed"));
                const calls = await agentPage(h, `return window.__crMergeCalls;`);
                const ok =
                    held &&
                    ho.footer.merge &&
                    ho.footer.landing === `${BRANCH} → main · held: ${HELD_REASON}` &&
                    landed &&
                    lo.footer.landing === `merged ${BRANCH} → main` &&
                    lo.merges === 0 &&
                    reread &&
                    calls.length === 2 &&
                    calls.every((c) => c.effortoid === f.branch.id && c.timeout > 45 * MIN);
                return [ok, { ho: ho.footer, lo: lo.footer, reread, calls }];
            });

            await step("10. hub: the band's Merge goes through the same call", async () => {
                await seedDetail(h, branchEffort(f, now));
                await agentPage(h, `window.__crMergeLand = null; window.__crMergeCalls = []; return true;`);
                await agentPage(
                    h,
                    `const O = await mod("app/view/jarvis/openref.ts");
                    await O.openTarget(agentsModel(), { kind: "effort", effortId: ${JSON.stringify(f.branch.id)} });
                    return true;`
                );
                const band = await agentPage(h, `return until(() => document.querySelector('[data-jarvis-autonomy-control="merge"]') != null, ${WAIT_MS});`);
                await settle(h);
                await click(h, `[data-jarvis-autonomy-control="merge"]`);
                const pressed = await agentPage(h, `return until(() => window.__crMergeCalls.length > 0, ${WAIT_MS});`);
                await settle(h);
                await h.shot(SHOT(10, "hub-band"));
                const calls = await agentPage(h, `return window.__crMergeCalls;`);
                await leaveHub(h, f);
                const ok = band && pressed && calls.length === 1 && calls[0].effortoid === f.branch.id && calls[0].timeout > 45 * MIN;
                return [ok, { band, pressed, calls }];
            });

            await step("11. initiative tab: the report in the report card's place, no review wait card", async () => {
                await showTab(h, BRANCH_COND, `initiative:${f.branch.id}`);
                const drawn = await waitRead(h, `(o) => o.inInitiativeTab && o.badge === "review"`);
                await settle(h);
                const o = await read(h);
                await h.shot(SHOT(11, "initiative"));
                const ok = drawn && !o.reportCard && !o.reviewCard && o.beforeChunks && o.merges === 1 && o.footer?.merge;
                return [ok, o];
            });

            await step("12. main: a landing whose runs recorded no commits: both Open the diff buttons are disabled and say why", async () => {
                const empty = { ...maps.main, base: "", head: "", commits: 0, files: 0, add: 0, del: 0, groups: [] };
                // a remount refetches through the stub, so it answers with the same map
                await agentPage(h, `window.__crMaps[${JSON.stringify(f.main.id)}] = ${JSON.stringify(empty)}; return true;`);
                await seedMap(h, mainEffort(f, now), empty);
                await showMain();
                const drawn = await waitRead(h, `(o) => o.inConductorTab && o.footer != null && !o.footer.openDiff && o.footer.openDiffTitle === ${JSON.stringify(NO_RANGE_TITLE)}`);
                await openQuestion(h, "break");
                const o = await read(h);
                await h.shot(SHOT(12, "no-range"));
                await agentPage(h, `window.__crMaps[${JSON.stringify(f.main.id)}] = ${JSON.stringify(maps.main)}; return true;`);
                await seedMap(h, mainEffort(f, now), maps.main);
                // the title tells the loaded empty map from a loading or failed one, which disable it too
                const ok =
                    drawn &&
                    !o.footer.openDiff &&
                    o.footer.openDiffTitle === NO_RANGE_TITLE &&
                    o.map?.kind === "ok" &&
                    !o.map.diff &&
                    o.map.diffTitle === NO_RANGE_TITLE;
                return [ok, { footer: o.footer, map: o.map }];
            });

            await step("13. branch: stopped at its check-in with no clause met: Did it do what I asked? reads Stopped, 0 of 3 done clauses met in amber, no line says read as, and Merge is there but not primary", async () => {
                const stopped = branchEffort(f, now, { stoppedts: now - 10 * MIN, nocommits: true, summary: "Nothing built before the stop." });
                stopped.chunks = stopped.chunks.map((c) => ({ ...c, status: "pending" }));
                stopped.autonomy.reportdata = {
                    ts: stopped.autonomy.reportdata.ts,
                    done: ["Suites audited", "Slices merged", "Re-measured"].map((text) => ({ text, reading: "not met: stopped before it was built" })),
                };
                await seedDetail(h, stopped);
                await showBranch();
                const drawn = await waitRead(h, `(o) => o.inConductorTab && o.badge === "review" && o.summary === "Nothing built before the stop."`);
                await openQuestion(h, "asked");
                const o = await read(h);
                await h.shot(SHOT(13, "stopped"));
                await seedDetail(h, branchEffort(f, now));
                const asked = o.questions.find((x) => x.key === "asked");
                const ok =
                    drawn &&
                    asked.answer === "Stopped" &&
                    asked.tone === "warn" &&
                    asked.sub === "0 of 3 done clauses met" &&
                    asked.lines.length === 3 &&
                    asked.lines.every((l) => l.tone === "warn" && l.text.includes(": not met: ") && !l.text.includes("read as")) &&
                    o.footer.merge &&
                    !o.footer.mergePrimary;
                return [ok, { asked, footer: o.footer }];
            });

            await step("14. branch: stopped with two chunks open and two deferred: What's left? reads 2 chunks open in the plain tone, 2 follow-ups under it, and lists the open two first by name and number", async () => {
                const summary = "Stopped with the merge still to do.";
                const stopped = branchEffort(f, now, { stoppedts: now - 10 * MIN, summary });
                const open = { 6: "active", 7: "pending" };
                stopped.chunks = stopped.chunks.map((c, i) => ({ ...c, status: open[i] ?? c.status }));
                await seedDetail(h, stopped);
                await showBranch();
                const drawn = await waitRead(h, `(o) => o.inConductorTab && o.badge === "review" && o.summary === ${JSON.stringify(summary)}`);
                await openQuestion(h, "left");
                const o = await read(h);
                await h.shot(SHOT(14, "left-open"));
                await seedDetail(h, branchEffort(f, now));
                const left = o.questions.find((x) => x.key === "left");
                const lines = left.lines.map((l) => l.text.replace(/\s+/g, ""));
                const ok =
                    drawn &&
                    left.answer === "2 chunks open" &&
                    left.tone === "plain" &&
                    left.sub === "2 follow-ups" &&
                    lines.join("|") === "Re-measure#7|Merge#8|Canvaspoller#9|Kickoffscenarios#10";
                return [ok, left];
            });

            await step("15. branch: Continue in the footer of a stopped initiative's report opens the field, a refused one shows the reason and keeps the line, and the next sends it: the report leaves for the Conductor tab's status, and nothing says Stopped", async () => {
                await seedDetail(h, branchEffort(f, now, { stoppedts: now - 10 * MIN }));
                await waitRead(h, `(o) => o.inConductorTab && o.questions.some((x) => x.answer === "Stopped")`);
                await answerAuto(h, { refuse: [REFUSED] });
                const lib = `${REPLY_LIB} const foot = () => document.querySelector('${AGENT_PANE} [data-report-footer]');
                    const look = () => ({ ...readReply(foot()), continues: foot()?.querySelector("[data-report-continue]") != null });`;
                const opened = await agentPage(
                    h,
                    `${lib} foot().querySelector("[data-report-continue]").click();
                    await until(() => look().focused, ${WAIT_MS});
                    await nap(${SETTLE_MS});
                    return look();`
                );
                await h.shot(SHOT(15, "continue-open"));
                const refused = await agentPage(
                    h,
                    `${lib} typeReply(foot(), ${JSON.stringify(NEXT)}); await nap(50); pressReply(foot(), "Enter");
                    await until(() => look().error !== "", ${WAIT_MS});
                    await nap(${SETTLE_MS});
                    return look();`
                );
                await h.shot(SHOT(15, "continue-refused"));
                const left = await agentPage(
                    h,
                    `${lib} foot().querySelector("[data-reply-send]").click();
                    const pane = () => document.querySelector(${JSON.stringify(AGENT_PANE)});
                    await until(() => pane().querySelector("[data-conductor-report]") == null && pane().querySelector("[data-conductor-line]") != null, ${WAIT_MS});
                    await nap(${SETTLE_MS});
                    return { report: pane().querySelector("[data-conductor-report], [data-overview-report]") != null, badge: flat(pane().querySelector("[data-conductor-badge]")), text: flat(pane()) };`
                );
                await h.shot(SHOT(15, "continued"));
                const sent = await takeAuto(h);
                await releaseRpc(h, "EffortAutoCommand");
                await seedDetail(h, branchEffort(f, now));
                const ask = { effortoid: f.branch.id, action: "continue", next: NEXT, inWorkspace: true };
                const ok =
                    opened.focused &&
                    opened.inside &&
                    opened.send === "Continue" &&
                    !opened.continues &&
                    refused.text === NEXT &&
                    refused.error === REFUSED &&
                    refused.focused &&
                    !left.report &&
                    left.badge === "auto" &&
                    !/stopped/i.test(left.text) &&
                    JSON.stringify(sent) === JSON.stringify([ask, ask]);
                return [ok, { opened, refused, left, sent }];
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
                        const S = await mod("app/view/agents/conductorreportstore.ts");
                        const C = await mod("app/view/agents/comparestore.ts");
                        const { RpcApi } = await mod("app/store/wshclientapi.ts");
                        if (window.__crHeld) {
                            RpcApi.EffortChangeMapCommand = window.__crHeld.map;
                            RpcApi.EffortMergeCommand = window.__crHeld.merge;
                            delete window.__crHeld;
                        }
                        for (const k of ["__crMaps", "__crMapMode", "__crMapCalls", "__crMergeCalls", "__crMergeLand"]) delete window[k];
                        for (const [cond, keys] of ${JSON.stringify([[MAIN_COND, tabKeys(f, "main")], [BRANCH_COND, tabKeys(f, "branch")]])}) {
                            for (const k of keys) W.closeWorkspaceTab(cond, k);
                            W.closeWorkspaceTab(cond, ${JSON.stringify(`file:${REPORT_PATH}`)});
                            W.forgetFinishedRows([cond]);
                        }
                        const cache = new Map(globalStore.get(E.effortDetailAtom));
                        const maps = new Map(globalStore.get(S.changeMapAtom));
                        for (const oid of ${JSON.stringify([f.main.id, f.branch.id])}) {
                            cache.delete("effort:" + oid);
                            maps.delete("effort:" + oid);
                        }
                        globalStore.set(E.effortDetailAtom, cache);
                        globalStore.set(S.changeMapAtom, maps);
                        C.leaveCompare();
                        if ("__crPrev" in window) {
                            const p = window.__crPrev;
                            globalStore.set(D.devMockEffortsAtom, p.efforts);
                            globalStore.set(W.workspaceWidthAtom, p.width.atom);
                            if (p.width.stored == null) localStorage.removeItem(${JSON.stringify(WIDTH_KEY)});
                            else localStorage.setItem(${JSON.stringify(WIDTH_KEY)}, p.width.stored);
                            globalStore.set(agentsModel().diffScopeAtom, p.scope);
                            delete window.__crPrev;
                        }
                        delete window.__crSubjectPrev;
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
