// hub-runs: Runs at full width with time in state and the chunk link (boards RunsPolished and
// RunsPolishedStaleOpen of the Hub polish plan, docs/superpowers/plans/2026-12-03-hub-polish.md), on the "hub"
// fixture with its Run objects seeded into the page.
import { randomUUID } from "node:crypto";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { addInitTreeRun, dropNamedProject, INIT_FOLDER, makeNamedProject } from "./named-project-fixture.mjs";
import { leaveHub, openHub, scrollToRegion } from "./scenarios-hub-shared.mjs";
import { lookEval, setInputExpr } from "./scenarios-shared.mjs";

const MIN_WIDTH = 1384;
const MIN_DIRECT_AGENTS = 3;
const OLD_QUICK_RUNS = 2;
// three orchestrator runs and four direct agents; the two week-old quick runs are behind the fold
const LIVE_ROWS = 7;
// a finished run whose summary opens with a bare label, as a lead's plain report does
const LABELLED_RUN = "Summarise the labelled report";
const LABELLED_SUMMARY = "Tasks:\n- t-1: per-host counters\n- t-2: stats page";
const LABELLED_LINE = "t-1: per-host counters";
const AGENT_TASKS = ["nest workers under their lead", "polish the composer", "probe", "pick the first tenant"];

// A row's meta and chunk link read the live Run, which no backend holds for a fixture oid. The page's object cache
// takes them before the Hub first asks; the reload drops a failed load an earlier Hub in this page left behind.
async function seedRuns(h) {
    await h.reload();
    await lookEval(h, `
        const WOS = await mod("app/store/wos.ts");
        const fxm = await mod("app/view/jarvis/briefingfixtures.ts");
        const linked = fxm.HUB_FIXTURE.linkedRun;
        const items = fxm.BRIEFING_FIXTURES.hub.load.snapshot.state.projects.flatMap((p) => p.active ?? []);
        for (const a of items.filter((a) => a.kind === "run")) {
            const oid = a.navtarget.slice("run:".length);
            const obj = {
                otype: "run", oid, id: oid, version: 1, meta: {}, phases: [],
                goal: a.title, mode: a.mode, runtime: "claude", projectpath: a.project,
                status: a.detail.slice("status: ".length), createdts: a.ts, statusts: a.statusts,
                effortref: oid === linked.oid ? { effortoid: linked.effortOid, chunklabel: linked.chunk } : undefined,
            };
            WOS.updateWaveObject({ updatetype: "update", otype: "run", oid, obj });
        }
    `);
}

// the Runs region as drawn: its box against the column's, its rows top to bottom and where the fold sits among them
const RUNS_LIB = `
    const region = () => document.querySelector('[data-jarvis-brief-region="sessions"]');
    const rows = () => [...(region()?.querySelectorAll('[data-jarvis-brief-row="session"]') ?? [])];
    const fold = () => region()?.querySelector("[data-jarvis-brief-stale]");
    const colour = (cls, prop) => {
        const probe = document.createElement("span");
        probe.className = cls;
        document.body.append(probe);
        const c = getComputedStyle(probe)[prop];
        probe.remove();
        return c;
    };
    const tones = {
        amber: [colour("text-asking", "color"), colour("bg-asking", "backgroundColor")],
        blue: [colour("text-accent-soft", "color"), colour("bg-accent", "backgroundColor")],
    };
    const read = (row) => {
        const [dot, text, acts] = row.children;
        const state = row.lastElementChild;
        const title = text.children[0].children[1];
        const link = row.querySelector("[data-jarvis-run-chunk]");
        const painted = [getComputedStyle(state).color, getComputedStyle(dot).backgroundColor];
        return {
            title: flat(title),
            tip: title.title,
            meta: flat(text.children[1].children[0]),
            link: link == null ? null : { text: flat(link), tip: link.title, arrow: link.querySelector("svg") != null },
            acts: [...acts.querySelectorAll("button")].map(flat),
            state: flat(state),
            tone: Object.keys(tones).find((k) => tones[k].join() === painted.join()) ?? painted.join(),
            stateLast: state.getBoundingClientRect().left >= acts.getBoundingClientRect().right,
            top: Math.round(row.getBoundingClientRect().top),
        };
    };
`;

async function polishedStep(h) {
    const got = await lookEval(h, `${RUNS_LIB}
        await until(() => region()?.querySelector("[data-jarvis-run-chunk]") != null, 5000);
        await nap(600);
        const line = document.querySelector("[data-jarvis-behind-line]");
        const head = region()?.querySelector("button[aria-pressed]")?.getBoundingClientRect();
        const kinds = region()?.querySelector("[data-jarvis-run-kind]");
        const box = kinds?.getBoundingClientRect();
        return {
            chips: [...(kinds?.querySelectorAll("button") ?? [])].map((b) => [...b.childNodes].map((n) => n.textContent).join(" ").trim()),
            chipsOnHead: head != null && box != null && box.left >= head.right && box.top < head.bottom && box.bottom > head.top,
            chipTops: [...new Set([...(kinds?.querySelectorAll("button") ?? [])].map((b) => Math.round(b.getBoundingClientRect().top)))],
            width: Math.round(region()?.getBoundingClientRect().width ?? 0),
            column: Math.round(line?.getBoundingClientRect().width ?? 0),
            room: document.querySelector("[data-jarvis-brief-scroll]")?.clientWidth ?? 0,
            rows: rows().map(read),
        };
    `);
    await scrollToRegion(h, "sessions");
    await h.shot("cdp-shots/hub-runs-2-polished.png");
    const fx = await lookEval(h, `return (await mod("app/view/jarvis/briefingfixtures.ts")).HUB_FIXTURE;`);
    const row = (title) => got.rows.find((r) => r.title === title);
    const linked = row("Behind you line and History");
    const blocked = row("Port the usage charts to the new store");
    const composer = row(AGENT_TASKS[1]);
    return {
        step: "RunsPolished",
        ok:
            got.width === got.column &&
            got.room - got.width < 60 &&
            got.chipsOnHead &&
            // one line: the head's rule gives up the width, never the chips
            got.chipTops.length === 1 &&
            got.chips.join() === "all,orchestrator 3,quick 0" &&
            got.rows.length === LIVE_ROWS &&
            got.rows.filter((r) => r.link != null).length === 1 &&
            linked?.link?.text === fx.linkedRun.chunk &&
            linked.link.tip === fx.auto &&
            linked.link.arrow &&
            /^lead · waveterm · 2[56]m$/.test(linked.meta) &&
            linked.state === "running" &&
            linked.tone === "blue" &&
            // created a day ago, blocked two hours ago
            blocked?.meta === "lead · waveterm · 2h" &&
            blocked.state === "blocked" &&
            blocked.tone === "amber" &&
            blocked.acts.join() === "Stop,Open" &&
            AGENT_TASKS.every((t) => row(t) != null) &&
            composer.tip === "loom · " + AGENT_TASKS[1] &&
            row("probe")?.tip === "probe" &&
            got.rows.every((r) => r.stateLast),
        detail: JSON.stringify(got),
    };
}

async function staleOpenStep(h) {
    const got = await lookEval(h, `${RUNS_LIB}
        const look = () => ({
            fold: flat(fold()),
            expanded: fold()?.getAttribute("aria-expanded"),
            top: Math.round(fold()?.getBoundingClientRect().top ?? 0),
            rows: rows().map(read),
        });
        const closed = look();
        fold()?.click();
        await until(() => rows().length > closed.rows.length, 3000);
        await nap(600);
        fold()?.scrollIntoView({ block: "center" });
        await nap(300);
        return { closed, open: look() };
    `);
    await h.shot("cdp-shots/hub-runs-3-stale-open.png");
    const after = await lookEval(h, `${RUNS_LIB}
        fold()?.click();
        await until(() => rows().length === ${LIVE_ROWS}, 3000);
        return { fold: flat(fold()), rows: rows().length };
    `);
    const { closed, open } = got;
    const above = open.rows.filter((r) => r.top < open.top);
    const below = open.rows.filter((r) => r.top > open.top);
    return {
        step: "RunsPolishedStaleOpen",
        ok:
            closed.fold === `+${OLD_QUICK_RUNS} runs older than 7 days` &&
            closed.expanded === "false" &&
            closed.rows.length === LIVE_ROWS &&
            open.fold === `Hide ${OLD_QUICK_RUNS} runs older than 7 days` &&
            open.expanded === "true" &&
            above.length === LIVE_ROWS &&
            below.map((r) => r.title).sort().join() === "e2e quick run 1,e2e quick run 2" &&
            // time in state: they were created 9d and 12d ago
            below.map((r) => r.meta).sort().join() === "claude · waveterm · 11d,claude · waveterm · 8d" &&
            after.rows === LIVE_ROWS &&
            after.fold === closed.fold,
        detail: JSON.stringify({ closed: { ...closed, rows: closed.rows.length }, open, after }),
    };
}

// the hub fixture with one more shipped run, put back after: briefingfixtures.ts holds the rows other scenarios count
async function labelledSummaryStep(h) {
    const show = (seed) => lookEval(h, `
        const { globalStore } = await mod("app/store/jotaiStore.ts");
        const { briefingFixtureAtom } = await mod("app/view/jarvis/briefingstore.ts");
        const { BRIEFING_FIXTURES } = await mod("app/view/jarvis/briefingfixtures.ts");
        const fix = BRIEFING_FIXTURES.hub;
        const snap = fix.load.snapshot;
        const [first, ...rest] = snap.state.projects;
        const run = {
            project: first.project, runoid: "r-hub-sh-labelled", goal: ${JSON.stringify(LABELLED_RUN)}, mode: "orchestrator",
            summary: ${JSON.stringify(LABELLED_SUMMARY)}, completedts: snap.queryStartedAt - 1000, hasreport: true,
        };
        const kept = (first.shipped ?? []).filter((s) => s.runoid !== run.runoid);
        const projects = [{ ...first, shipped: ${seed} ? [run, ...kept] : kept }, ...rest];
        globalStore.set(briefingFixtureAtom, null);
        BRIEFING_FIXTURES.hub = { ...fix, load: { ...fix.load, snapshot: { ...snap, state: { ...snap.state, projects } } } };
        globalStore.set(briefingFixtureAtom, "hub");
        await nap(600);
    `);
    const read = () => lookEval(h, `
        const row = () => [...document.querySelectorAll("[data-jarvis-history] [data-jarvis-brief-row]")].find((r) => flat(r).includes(${JSON.stringify(LABELLED_RUN)}));
        if (document.querySelector("[data-jarvis-history]") == null) document.querySelector('[data-jarvis-behind="history"]')?.click();
        await until(() => row() != null, 5000);
        row()?.scrollIntoView({ block: "center" });
        await nap(300);
        return { row: row() != null, lines: [...(row()?.children[1]?.children ?? [])].map(flat) };
    `);
    let got;
    try {
        await show(true);
        got = await read();
        await h.shot("cdp-shots/hub-runs-4-history-labelled.png");
    } finally {
        await show(false);
    }
    return {
        step: "History reads a finished run's first line of prose under its title, not the label its summary opens with",
        ok: got.row && got.lines[0] === LABELLED_RUN && got.lines[1] === LABELLED_LINE,
        detail: JSON.stringify(got),
    };
}

const LIVE_GOAL = "Port the importer on the initiative branch";
const DONE_GOAL = "Ship the exporter on the initiative branch";

// W2-51: a run a conductor starts works in its initiative's tree, whose folder named its project in Runs and History.
// Live data, not the hub fixture: the work state is what files a run under its channel's project.
async function initTreeStep(h, ctx) {
    await leaveHub(h);
    const project = (ctx.project = {
        name: `verify-tally-${randomUUID().slice(0, 8)}`,
        cwd: mkdtempSync(join(tmpdir(), "verify-hub-runs-")),
    });
    await makeNamedProject(h, project);
    await addInitTreeRun(h, project, LIVE_GOAL);
    await addInitTreeRun(h, project, DONE_GOAL, (r) => ({
        ...r,
        status: "done",
        completedts: Date.now(),
        evidence: { summary: "The exporter ships." },
    }));
    await lookEval(h, `await (await mod("app/view/jarvis/briefingstore.ts")).loadBriefingAsync();`);
    const row = (sel, goal) => `[...document.querySelectorAll('${sel}')].find((r) => flat(r).includes(${JSON.stringify(goal)}))`;
    const RUN = row('[data-jarvis-brief-region="sessions"] [data-jarvis-brief-row="session"]', LIVE_GOAL);
    const PAST = row("[data-jarvis-history] [data-jarvis-brief-row]", DONE_GOAL);
    const read = () => lookEval(h, `
        if (document.querySelector("[data-jarvis-history]") == null) document.querySelector('[data-jarvis-behind="history"]')?.click();
        const shown = await until(() => ${RUN} != null && ${PAST} != null, 5000);
        await nap(600);
        return { shown, run: flat(${RUN}), past: flat(${PAST}) };
    `);
    const open = await read();
    await h.shot("cdp-shots/hub-runs-5-init-tree.png");
    const FILTER = `document.querySelector("[data-jarvis-brief-filter]")`;
    await h.ev(setInputExpr(FILTER, project.name));
    const filtered = await read();
    await h.shot("cdp-shots/hub-runs-6-init-tree-filtered.png");
    await h.ev(setInputExpr(FILTER, ""));
    const named = (text) => text.includes(project.name) && !text.includes(INIT_FOLDER);
    return {
        step: "a run in an initiative's tree shows its project's name in Runs and in History, and both stay when that name is typed in the filter",
        ok: open.shown && named(open.run) && named(open.past) && filtered.shown && named(filtered.run) && named(filtered.past),
        detail: JSON.stringify({ name: project.name, open, filtered }),
    };
}

export const hubRuns = {
    name: "hub-runs",
    surface: "jarvis",
    async arrange() {
        return {};
    },
    async assert(h, ctx) {
        const steps = [];
        await seedRuns(h);
        const f = await openHub(h);
        await scrollToRegion(h, "sessions");
        await h.shot("cdp-shots/hub-runs-1.png");
        const runs = {
            blocked: f.blockedRuns,
            listed: f.blockedRunListed,
            unlisted: f.blockedRunUnlisted,
            executing: f.executingOrchestrator,
            linkedChunkUnstaged: f.linkedChunkUnstaged,
            directAgents: f.directAgents,
            withTask: f.directAgentsWithTask,
            oldQuick: f.oldQuickRuns,
        };
        steps.push({
            step: "1. the Hub opens on the hub fixture at a board width and holds the runs the boards draw",
            ok:
                f.shown &&
                f.width >= MIN_WIDTH &&
                f.bar.includes("hub") &&
                runs.blocked === 2 &&
                runs.listed &&
                runs.unlisted &&
                runs.executing === 1 &&
                runs.linkedChunkUnstaged &&
                runs.directAgents >= MIN_DIRECT_AGENTS &&
                runs.withTask >= MIN_DIRECT_AGENTS &&
                runs.oldQuick === OLD_QUICK_RUNS,
            detail: JSON.stringify({ shown: f.shown, width: f.width, runs }),
        });
        steps.push(await polishedStep(h));
        steps.push(await staleOpenStep(h));
        steps.push(await labelledSummaryStep(h));
        steps.push(await initTreeStep(h, ctx));
        return steps;
    },
    async teardown(h, ctx) {
        await leaveHub(h);
        if (ctx.project) await dropNamedProject(h, ctx.project);
    },
};

export const HUB_RUNS_SCENARIOS = [hubRuns];
