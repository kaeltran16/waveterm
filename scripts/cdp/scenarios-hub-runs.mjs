// hub-runs: Runs at full width with time in state and the chunk link (boards RunsPolished and
// RunsPolishedStaleOpen of the Hub polish plan, docs/superpowers/plans/2026-12-03-hub-polish.md), on the "hub"
// fixture with its Run objects seeded into the page.
import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { addInitTreeRun, dropNamedProject, INIT_FOLDER, makeNamedProject } from "./named-project-fixture.mjs";
import {
    arrangeStoppedRun,
    cancelStoppedRun,
    leaveHub,
    leaveStoppedHub,
    openHub,
    readAnswerLanding,
    RUN_STOPPED_WORKER,
    scrollToRegion,
    showStoppedHub,
} from "./scenarios-hub-shared.mjs";
import { hubRest, HUB_RUN, lookEval, releaseRpc, setInputExpr } from "./scenarios-shared.mjs";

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

// in the page: puts a run, and the dag of one whose plan is in, in the object cache
const SEED_LIB = `
    const WOS = await mod("app/store/wos.ts");
    const seedObj = (otype, oid, over) =>
        WOS.updateWaveObject({ updatetype: "update", otype, oid, obj: { otype, oid, id: oid, version: 1, meta: {}, ...over } });
    const seedDag = (runId, dag) => {
        seedObj("dag", "g-" + runId, { runid: runId, tasks: [], ...dag });
        return "g-" + runId;
    };
`;

// A row's word, meta and chunk link read the live Run and its dag, which no backend holds for a fixture oid. The page's
// object cache takes them before the Hub first asks; the reload drops a failed load an earlier Hub in this page left
// behind.
async function seedRuns(h) {
    await h.reload();
    await lookEval(h, `${SEED_LIB}
        const fxm = await mod("app/view/jarvis/briefingfixtures.ts");
        const linked = fxm.HUB_FIXTURE.linkedRun;
        const items = fxm.BRIEFING_FIXTURES.hub.load.snapshot.state.projects.flatMap((p) => p.active ?? []);
        for (const a of items.filter((a) => a.kind === "run")) {
            const oid = a.navtarget.slice("run:".length);
            const status = a.detail.slice("status: ".length);
            seedObj("run", oid, {
                phases: [], goal: a.title, mode: a.mode, runtime: "claude", projectpath: a.project,
                status, createdts: a.ts, statusts: a.statusts,
                dagoref: a.mode === "orchestrator" ? seedDag(oid, { status: status === "blocked" ? "blocked" : "running" }) : "",
                effortref: oid === linked.oid ? { effortoid: linked.effortOid, chunklabel: linked.chunk } : undefined,
            });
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
            stateWhole: state.scrollWidth <= state.clientWidth,
            wayBack: [...row.querySelectorAll("[data-way-back]")].map((b) => b.dataset.wayBack),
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
            blocked.acts.join() === "Cancel,Open" &&
            // the other one is in the needs-you list
            row("Opal backoff rerun")?.state === "blocked · waits on you" &&
            composer.state === "working" &&
            row(AGENT_TASKS[3])?.state === "asking" &&
            got.rows.every((r) => r.stateWhole) &&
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

const WORDS = {
    planning: "Plan the tenant split",
    wrapping: "Trim the importer's retries",
    held: "Move the parser to its own package",
    unverified: "Split the schema from the loader",
    unloaded: "A run whose object has not loaded",
};

// the hub fixture with five more runs: one with no plan in, one whose final stage ended and whose lead has not completed
// it, two that ended with their land held, and one no object stands for. The snapshot calls the first two executing.
// The second held one's only item of yours is a check nobody made, which holds no run: the live list has it, Hub's rows
// do not, and the row names the run's one owner, as the tree does
const DEV_ITEMS_KEY = "wave:dev-attention-items";
const UNVERIFIED_KEY = "run-unverified:r-words-unverified";
async function wordsStep(h) {
    const look = (what) => lookEval(h, `${RUNS_LIB}
        const row = (title) => rows().find((r) => flat(r).includes(title));
        const words = ${JSON.stringify(WORDS)};
        ${what}
        return Object.fromEntries(Object.entries(words).map(([k, title]) => {
            const r = row(title);
            return [k, r == null ? null : (({ state, acts, tone, stateWhole }) => ({ state, acts, tone, stateWhole }))(read(r))];
        }));
    `);
    let got, cancelled;
    try {
        await lookEval(h, `${SEED_LIB}
            const { globalStore } = await mod("app/store/jotaiStore.ts");
            const { briefingFixtureAtom } = await mod("app/view/jarvis/briefingstore.ts");
            const { BRIEFING_FIXTURES } = await mod("app/view/jarvis/briefingfixtures.ts");
            const words = ${JSON.stringify(WORDS)};
            const hub = BRIEFING_FIXTURES.hub;
            const snap = hub.load.snapshot;
            const [first, ...rest] = snap.state.projects;
            const now = snap.queryStartedAt;
            const items = Object.entries(words).map(([k, title], i) => ({
                project: first.project, kind: "run", title, detail: "status: " + (k === "held" || k === "unverified" ? "done" : "executing"),
                ts: now - (i + 1) * 60_000, statusts: now - 60_000, navtarget: "run:r-words-" + k, mode: "orchestrator",
            }));
            const run = (k, over) => seedObj("run", "r-words-" + k, {
                phases: [], goal: words[k], mode: "orchestrator", runtime: "claude", projectpath: first.project,
                status: "executing", createdts: now, statusts: now, ...over,
            });
            run("planning", {});
            run("wrapping", { dagoref: seedDag("r-words-wrapping", { status: "done", final: { state: "passed", round: 1 } }) });
            run("held", { status: "done", dagoref: seedDag("r-words-held", { status: "done" }), land: { state: "held", reason: "the merge conflicts with main" } });
            run("unverified", { status: "done", dagoref: seedDag("r-words-unverified", { status: "done" }), land: { state: "held", reason: "the merge conflicts with main" } });
            const held = {
                kind: "run-land-held", key: "run-land-held:r-words-held", channelid: "ch-hub", runid: "r-words-held",
                source: words.held, text: "The run's branch was not merged back: the merge conflicts with main",
                action: "Review", phaseidx: 0, waitingsince: now,
            };
            BRIEFING_FIXTURES.hubWords = {
                ...hub,
                load: { ...hub.load, snapshot: { ...snap, state: { ...snap.state, projects: [{ ...first, active: [...items, ...first.active] }, ...rest] } } },
                attention: [held, ...hub.attention],
            };
            globalStore.set(briefingFixtureAtom, "hubWords");
            localStorage.setItem(${JSON.stringify(DEV_ITEMS_KEY)}, JSON.stringify([{
                kind: "run-unverified", key: ${JSON.stringify(UNVERIFIED_KEY)}, runid: "r-words-unverified", source: words.unverified,
                text: "Nobody checked what the run made", action: "Review", phaseidx: 0, waitingsince: now,
            }]));
            await (await mod("app/view/agents/attentionstore.ts")).loadAttention();
            // already yours: a run the shell does not list has no conductor to read, so its wait would stay pending
            const C = await mod("app/view/agents/cockpitsessionstore.ts");
            const t = Date.now();
            globalStore.set(C.escalationStateAtom, (prev) => ({ ...prev, [${JSON.stringify(UNVERIFIED_KEY)}]: {
                openedAt: t, watchedMs: 0, lastTs: t, yours: true, why: "none", state: null, conductorName: null, goneSince: null,
            } }));
        `);
        got = await look(`await until(() => [words.held, words.unverified].every((t) => /waits on you/.test(flat(row(t)?.lastElementChild))), 5000); await nap(500);`);
        await scrollToRegion(h, "sessions");
        await h.shot("cdp-shots/hub-runs-3b-words.png");
        await lookEval(h, `${SEED_LIB}
            const held = WOS.getObjectValue(WOS.makeORef("run", "r-words-planning"));
            // the store drops an update that is not a newer version
            seedObj("run", "r-words-planning", { ...held, version: held.version + 1, status: "cancelled" });
        `);
        cancelled = (await look(`await until(() => flat(row(words.planning)?.lastElementChild) === "cancelled", 3000); await nap(500);`)).planning;
        await h.shot("cdp-shots/hub-runs-3c-cancelled.png");
    } finally {
        await lookEval(h, `
            const { globalStore } = await mod("app/store/jotaiStore.ts");
            globalStore.set((await mod("app/view/jarvis/briefingstore.ts")).briefingFixtureAtom, "hub");
            delete (await mod("app/view/jarvis/briefingfixtures.ts")).BRIEFING_FIXTURES.hubWords;
            localStorage.removeItem(${JSON.stringify(DEV_ITEMS_KEY)});
            await (await mod("app/view/agents/attentionstore.ts")).loadAttention();
            const C = await mod("app/view/agents/cockpitsessionstore.ts");
            globalStore.set(C.escalationStateAtom, (prev) => {
                const { [${JSON.stringify(UNVERIFIED_KEY)}]: _, ...rest } = prev;
                return rest;
            });
            await nap(500);
        `);
    }
    const reads = (r, state, acts, tone) => r?.state === state && r.acts.join() === acts && r.tone === tone && r.stateWhole;
    return {
        step: "a run with no plan in reads planning, one whose final stage ended lead wrapping up, one that could not land keeps its row and reads land held with whose it is, also when its only wait of yours holds no run, one not loaded says nothing, and a cancelled one reads cancelled with no Cancel",
        ok:
            reads(got.planning, "planning", "Cancel,Open", "blue") &&
            reads(got.wrapping, "lead wrapping up", "Cancel,Open", "blue") &&
            reads(got.held, "land held · waits on you", "Open", "amber") &&
            reads(got.unverified, "land held · waits on you", "Open", "amber") &&
            got.unloaded?.state === "" &&
            got.unloaded.acts.join() === "Open" &&
            cancelled?.state === "cancelled" &&
            cancelled.acts.join() === "Open",
        detail: JSON.stringify({ got, cancelled }),
    };
}

const REFUSED = "run is already being resumed";
const REVIEW_TITLE = "The plan review failed twice. Proceed as the lead proposes?";

async function stoppedSteps(h, ctx) {
    const fx = await showStoppedHub(h, ctx);
    await scrollToRegion(h, "sessions");
    const got = await lookEval(h, `${RUNS_LIB}
        const fx = ${JSON.stringify(fx)};
        const rowOf = (title) => rows().find((r) => flat(r).includes(title));
        await until(() => rowOf(fx.workerGone.title)?.querySelector("[data-way-back]") != null, 5000);
        await nap(300);
        const full = (title) => (rowOf(title) == null ? null : read(rowOf(title)));
        return { lead: full(fx.leadDown.title), worker: full(fx.workerGone.title), back: full(fx.leadBack.title) };
    `);
    await h.shot("cdp-shots/hub-runs-4-stopped.png");
    const { lead, worker, back } = got;
    return [
        {
            step: "stopped runs",
            ok:
                lead?.state === "lead exited · waits on you" &&
                lead.stateWhole &&
                lead.tone === "amber" &&
                lead.wayBack.join() === "relaunch-lead" &&
                lead.acts.join() === "Relaunch lead,Cancel,Open" &&
                worker?.state === `${RUN_STOPPED_WORKER} · waits on you` &&
                worker.stateWhole &&
                worker.tone === "amber" &&
                worker.wayBack.join() === "resume" &&
                worker.acts.join() === "Resume,Cancel,Open",
            detail: JSON.stringify({ lead, worker }),
        },
        {
            step: "restarting lead",
            ok:
                back?.state === "lead exited · restarting" &&
                back.stateWhole &&
                back.tone !== "amber" &&
                back.acts.join() === "Cancel,Open",
            detail: JSON.stringify(back),
        },
    ];
}

// the command is held and refused by hand: nothing here may start an agent
async function resumeStep(h, ctx) {
    const row = `document.querySelector('[data-jarvis-brief-region="sessions"] [data-run-way-back="${ctx.stoppedRunId}"]')`;
    const held = await lookEval(h, `
        const { RpcApi } = await mod("app/store/wshclientapi.ts");
        (window.__heldRpc ??= {}).AdvanceRunCommand ??= RpcApi.AdvanceRunCommand;
        window.__resumeCalls = [];
        RpcApi.AdvanceRunCommand = (_, data) => {
            window.__resumeCalls.push(data);
            return new Promise((_, reject) => (window.__refuseResume = () => reject(new Error(${JSON.stringify(REFUSED)}))));
        };
        const b = () => ${row}?.querySelector('[data-way-back="resume"]');
        b()?.click();
        b()?.click();
        await nap(400);
        return {
            calls: window.__resumeCalls,
            label: flat(b()),
            busy: b()?.getAttribute("aria-busy"),
            disabled: b()?.disabled,
            tab: ${HUB_RUN} != null,
        };
    `);
    await h.shot("cdp-shots/hub-runs-5-resuming.png");
    const refused = await lookEval(h, `
        window.__refuseResume?.();
        await until(() => ${row}?.querySelector("[data-way-back-error]") != null, 3000);
        await nap(400);
        const b = ${row}?.querySelector('[data-way-back="resume"]');
        return { error: flat(${row}?.querySelector("[data-way-back-error]")), label: flat(b), disabled: b?.disabled };
    `);
    await h.shot("cdp-shots/hub-runs-6-refused.png");
    await releaseRpc(h, "AdvanceRunCommand");
    return {
        step: "Resume sends once and shows a refusal",
        ok:
            held.calls.length === 1 &&
            held.calls[0].runid === ctx.stoppedRunId &&
            held.calls[0].action === "resume" &&
            held.calls[0].phaseidx === 0 &&
            held.label === "Resuming…" &&
            held.busy === "true" &&
            held.disabled === true &&
            !held.tab &&
            refused.error === REFUSED &&
            refused.label === "Resume" &&
            refused.disabled === false,
        detail: JSON.stringify({ held, refused }),
    };
}

const clickRow = (h, title, name) =>
    lookEval(h, `${RUNS_LIB}
        const row = rows().find((r) => flat(r).includes(${JSON.stringify(title)}));
        const b = button(row, /^${name}$/);
        b?.click();
        return b != null;
    `);

async function noSessionStep(h, fx) {
    const clicked = await clickRow(h, fx.workerGone.title, "Open");
    const got = await lookEval(h, `
        const tab = await until(() => ${HUB_RUN} != null, 8000);
        await nap(700);
        return {
            tab,
            title: flat(${HUB_RUN}).includes(${JSON.stringify(fx.workerGone.title)}),
            notice: flat(document.body).includes("No live session to open."),
        };
    `);
    await h.shot("cdp-shots/hub-runs-7-no-session.png");
    await hubRest(h);
    return { step: "open with no session", ok: clicked && got.tab && got.title && !got.notice, detail: JSON.stringify({ clicked, ...got }) };
}

async function answerReviewStep(h, fx) {
    const clicked = await clickRow(h, fx.review.title, "Answer");
    const got = await readAnswerLanding(h, fx.review.title);
    await h.shot("cdp-shots/hub-runs-8-plan-review.png");
    await lookEval(h, `
        const { globalStore } = await mod("app/store/jotaiStore.ts");
        globalStore.set((await mod("app/view/agents/docreview.ts")).docReviewAtom, null);
        await nap(500);
    `);
    return {
        step: "answer a plan review",
        ok: clicked && got.review.includes(REVIEW_TITLE) && got.onHub && !got.runTab,
        detail: JSON.stringify({ clicked, ...got }),
    };
}

async function answerQuestionStep(h, fx) {
    const clicked = await clickRow(h, fx.question.title, "Answer");
    const got = await readAnswerLanding(h, fx.question.title);
    await h.shot("cdp-shots/hub-runs-9-question.png");
    return {
        step: "answer a question",
        ok: clicked && !got.onHub && got.header && fx.askOptions.every((o) => got.options.some((t) => t.includes(o))),
        detail: JSON.stringify({ clicked, ...got }),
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
        await h.shot("cdp-shots/hub-runs-10-history-labelled.png");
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
    await h.shot("cdp-shots/hub-runs-11-init-tree.png");
    const FILTER = `document.querySelector("[data-jarvis-brief-filter]")`;
    await h.ev(setInputExpr(FILTER, project.name));
    const filtered = await read();
    await h.shot("cdp-shots/hub-runs-12-init-tree-filtered.png");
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
        return { cwd: mkdtempSync(join(tmpdir(), "verify-hub-runs-")) };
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
        steps.push(await wordsStep(h));
        await arrangeStoppedRun(h, ctx, "hub-runs");
        const fx = await lookEval(h, `return (await mod("app/view/jarvis/briefingfixtures.ts")).HUB_STOPPED;`);
        steps.push(...(await stoppedSteps(h, ctx)));
        steps.push(await resumeStep(h, ctx));
        steps.push(await noSessionStep(h, fx));
        steps.push(await answerReviewStep(h, fx));
        steps.push(await answerQuestionStep(h, fx));
        // the last Answer left the Hub
        await leaveStoppedHub(h, ctx);
        ctx.asker = null;
        await openHub(h);
        steps.push(await labelledSummaryStep(h));
        steps.push(await initTreeStep(h, ctx));
        return steps;
    },
    async teardown(h, ctx) {
        const step = async (what, fn) => {
            try {
                await fn();
            } catch (e) {
                console.error(`hub-runs teardown: ${what} failed: ${e?.message ?? e}`);
            }
        };
        await step("release Resume", () => releaseRpc(h, "AdvanceRunCommand"));
        await step("leave the stopped fixture", () => leaveStoppedHub(h, ctx));
        await step("leave the hub fixture", () => leaveHub(h));
        await step("cancel the run", () => cancelStoppedRun(h, ctx));
        if (ctx.channelId) await step("delete the channel", () => h.rpc("deletechannel", { channelid: ctx.channelId }));
        await step("remove the temp dir", () => rmSync(ctx.cwd, { recursive: true, force: true }));
        if (ctx.project) await step("drop the named project", () => dropNamedProject(h, ctx.project));
    },
};

export const HUB_RUNS_SCENARIOS = [hubRuns];
