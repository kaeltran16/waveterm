// Run scenarios: cost, autonomous runs, a run waiting on its design session.
// Also the run helpers that the dag, final and plan-review modules share.
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { pinDefaultView, restoreDefaultView } from "./agent-page-fixtures.mjs";
import { SURFACE_LABEL } from "./attach.mjs";
import {
    ATTN_TICK_SETTLE_MS,
    BS_HANDOFF_ANSWERED,
    BS_PANE,
    BS_POLL_WAIT_MS,
    BS_SPEC,
    BS_SWITCH,
    CANVAS_TABS_WAIT_MS,
    FINAL_SHOTS_UICTX,
    HUB_PANE_SEL,
    LOOK_LIB,
    MODELS_VIEWPORT,
    NEW_RUN,
    NEW_RUN_FIELD,
    NEW_RUN_GOAL,
    NEW_RUN_LIST,
    OBS_WIDE,
    PALETTE_INPUT,
    PALETTE_STATE,
    PEEKS_ESC,
    PROFILE_MODAL,
    RAIL_VISIBLE_KEY,
    RUN_SHEET_POLISH_TASKS,
    TREE_RAIL_FIXTURE,
    UI_ROUTE,
    arrangeSheetDagRun,
    bsPublishStatus,
    bsReveal,
    bsShowPane,
    channelRuns,
    clickByText,
    closeProfile,
    flatText,
    fstWriteRun,
    hubRunView,
    lookEval,
    openAddressExpr,
    openPalette,
    openProfileOn,
    paletteKey,
    paletteStateWhen,
    polishNap,
    polishReload,
    polishWaitFor,
    restoreLocalStorage,
    setInputExpr,
    teardownFixtureRun,
    waitForDispatch,
    waitForProjectInConfig,
    waveService,
} from "./scenarios-shared.mjs";

// --- the run view's live-pass fixes (docs/superpowers/specs/2026-11-06-run-view-review-fixes-design.md) --------
// Shared by the F-numbered steps in the scenarios below, each run at the size its finding broke at.
export const RV_WIDE = { width: 1600, height: 950, deviceScaleFactor: 1, mobile: false };
export const RV_MODAL = `document.querySelector("[data-dag-modal-kind]")`;
export const RV_OPEN_DAG = `document.querySelector('${HUB_PANE_SEL} [data-workspace-run-open-dag]')`;
const RV_CLOSE = `[...(${RV_MODAL}?.querySelectorAll("button") ?? [])].find((b) => b.textContent.trim() === "Close · Esc")`;
// a card's fact without the separator the card draws before it
export const rvFact = (nodeExpr) =>
    `(${nodeExpr}?.querySelector("[data-dag-node-fact]")?.textContent ?? "").replace(/\\s+/g, " ").replace(/^\\s*·\\s*/, "").trim()`;

// opens the run's tab in Hub's pane, then its DAG from the tab's head; true once the graph shows a card
export async function rvOpenDag(h, runId) {
    if ((await h.activeSurfaceLabel()) !== SURFACE_LABEL.jarvis) await h.goto("jarvis");
    await h.ev(openAddressExpr(`run:${runId}`));
    const tab = await polishWaitFor(h, `!!${RV_OPEN_DAG}`, 15000);
    if (tab) await h.ev(`${RV_OPEN_DAG}.click()`);
    return tab && (await polishWaitFor(h, `!!${RV_MODAL}?.querySelector("[data-dag-node]")`, 10000));
}

export async function rvCloseDag(h) {
    await h.ev(`${RV_CLOSE}?.click()`);
    return polishWaitFor(h, `!${RV_MODAL}`, 3000);
}

// Page-only: the run's dag in the page takes `fields` (its own top-level fields, such as status or final) and
// `tasks` (fields per task id; an id it lacks is added) at `ahead` versions past
// the one it holds (one by default), and the dag status RPC answers that version with `digest` (fields per task row, added likewise):
// the merge gate's held state and a task's actions are digest fields no RPC writes; `next`, when given, replaces the
// digest's next step. undoPageDag puts the RPC back
// and reloads the stored dag, whose own version brings the real digest back. WOS drops a pushed update whose
// version is not newer, so a large `ahead` keeps the page copy until undoPageDag for a scenario whose run is live
// and still writing its dag.
export const injectPageDag = (h, runId, { tasks = {}, digest = {}, next, fields = {}, ahead = 1 }) =>
    lookEval(h, `
        const { RpcApi } = await mod("app/store/wshclientapi.ts");
        const WOS = await mod("app/store/wos.ts");
        const runId = ${JSON.stringify(runId)};
        const ref = WOS.makeORef("dag", WOS.getObjectValue(WOS.makeORef("run", runId))?.dagoref);
        const dag = WOS.getObjectValue(ref);
        if (!dag) return "no dag in the page";
        const merge = (rows, key, patch) =>
            [...rows, ...Object.keys(patch).filter((id) => !rows.some((r) => r[key] === id)).map((id) => ({ [key]: id }))]
                .map((r) => (patch[r[key]] ? { ...r, ...patch[r[key]] } : r));
        const version = dag.version + ${JSON.stringify(ahead)};
        const saved = (window.__pageDag ??= { orig: RpcApi.DagStatusCommand });
        RpcApi.DagStatusCommand = async (client, data, opts) => {
            const rtn = await saved.orig.call(RpcApi, client, data, opts);
            if (data?.runid !== runId || rtn?.digest == null) return rtn;
            const tasks = merge(rtn.digest.tasks ?? [], "taskid", ${JSON.stringify(digest)});
            return { ...rtn, digest: { ...rtn.digest, dagversion: version, tasks${next ? `, next: ${JSON.stringify(next)}` : ""} } };
        };
        WOS.setObjectValue({ ...dag, ...${JSON.stringify(fields)}, version, tasks: merge(dag.tasks ?? [], "id", ${JSON.stringify(tasks)}) });
        return "ok";`);
export const undoPageDag = (h, runId) =>
    lookEval(h, `
        const { RpcApi } = await mod("app/store/wshclientapi.ts");
        const WOS = await mod("app/store/wos.ts");
        if (window.__pageDag) RpcApi.DagStatusCommand = window.__pageDag.orig;
        delete window.__pageDag;
        await WOS.reloadWaveObject(WOS.makeORef("dag", WOS.getObjectValue(WOS.makeORef("run", ${JSON.stringify(runId)}))?.dagoref));
        return "ok";`);

// --- run-cost: the API-equivalent estimate of a run's tokens on the run surfaces ------------------------
// The run tab's head, the DAG header, the run peek and the details rail's Task section each price the same usage rows
// (docs/superpowers/specs/2026-10-08-usage-attribution-design.md). The rows are seeded as the run's sealed
// evidence, which RunUsageCommand returns as it stands. A deferred run has no lead, so the rail is reached
// through t-1's dispatched worker.
const RUN_COST_TASK = "t-1";
// At the bundled prices (usagepricing.ts) opus-5-5 is $4 in, $20 out, $0.20 cache read and $5 cache write per
// million tokens; sonnet-5 is $2, $10, $0.20 and $2.50. The lead row prices to $3.10, the worker's to $1.20 and
// the reviewer's to $0.50.
const RUN_COST_USAGE = [
    { role: "lead", model: "claude-opus-5-5", input: 200_000, output: 50_000, cacheread: 4_000_000, cachewrite: 100_000, cachewrite1h: 0, msgs: 40 },
    { role: "worker", taskid: RUN_COST_TASK, model: "claude-sonnet-5-5", input: 100_000, output: 40_000, cacheread: 2_000_000, cachewrite: 80_000, cachewrite1h: 0, msgs: 30 },
    { role: "reviewer", taskid: RUN_COST_TASK, model: "claude-opus-5-5", input: 50_000, output: 10_000, cacheread: 500_000, cachewrite: 0, cachewrite1h: 0, msgs: 8 },
];
const RUN_COST_RUN_USD = "$4.80";
const RUN_COST_TASK_USD = "$1.70";
const RUN_COST_SPEND = new RegExp(`^[\\d.]+[kM]? tok · ≈ \\${RUN_COST_RUN_USD}$`);
// the run tab head's spend line (workspaceruntabmodel.ts spendLine)
const RUN_COST_HEAD = new RegExp(`^Spent ~\\${RUN_COST_RUN_USD} · Tokens [\\d.]+[kM]?`);
const RUN_COST_HEAD_SEL = `${HUB_PANE_SEL} [data-workspace-run-spend]`;
const RUN_COST_WAIT_MS = 20_000;
const RUN_COST_RAIL = `document.querySelector('aside[aria-label="Agent details"]')`;
const RUN_COST_LIB = `
    const text = (el) => (el?.textContent || "").replace(/\\s+/g, " ").trim();
    const until = async (ok, ms = ${RUN_COST_WAIT_MS}) => {
        for (let waited = 0; waited < ms && !ok(); waited += 250) {
            await new Promise((r) => setTimeout(r, 250));
        }
        return !!ok();
    };
`;

// Writes the rows as the run's evidence and reads them back, again if a write of the engine's landed over them:
// it writes a live run, and one that read the run before this write puts its own copy back.
async function seedRunUsage(h, ctx, usage) {
    const oref = `run:${ctx.runId}`;
    const kept = (run) => JSON.stringify(run?.evidence?.usage ?? null) === JSON.stringify(usage);
    let stored = await waveService(h, "object", "GetObject", [oref]);
    for (let i = 0; i < 3 && !kept(stored); i++) {
        const evidence = { capturedts: Date.now(), hash: "", addtotal: 0, deltotal: 0, runtimems: 0, durationms: 0, usage };
        await waveService(h, "object", "UpdateObject", [{ ...stored, otype: "run", evidence }, false], FINAL_SHOTS_UICTX);
        stored = await waveService(h, "object", "GetObject", [oref]);
    }
    if (!kept(stored)) {
        throw new Error(`the run did not keep its seeded usage: stored ${JSON.stringify(stored?.evidence?.usage ?? null)}`);
    }
}

export const runCost = {
    name: "run-cost",
    surface: "jarvis",
    async arrange(h) {
        await h.cdp("Emulation.setDeviceMetricsOverride", OBS_WIDE);
        const prevRail = await h.ev(`localStorage.getItem(${JSON.stringify(RAIL_VISIBLE_KEY)})`);
        const ctx = await arrangeSheetDagRun(h, "run-cost", RUN_SHEET_POLISH_TASKS);
        ctx.prevRail = prevRail;
        if (ctx.arrangeError != null) return ctx;
        try {
            // the dispatching tick holds the run for as long as the spawn takes and would land over a seed made under it
            await waitForDispatch(h, ctx, RUN_COST_TASK);
            if (!ctx.dispatched) throw new Error(`${RUN_COST_TASK} did not dispatch in ${ctx.dispatchMs}ms`);
            const group = (await h.rpc("dagstatus", { channelid: ctx.channelId, runid: ctx.runId })).group;
            ctx.workerRunId = group?.tasks?.find((t) => t.id === RUN_COST_TASK)?.runid;
            await seedRunUsage(h, ctx, RUN_COST_USAGE);
            // a write the worker's first events started can outlast the seed's own read-back
            await new Promise((r) => setTimeout(r, ATTN_TICK_SETTLE_MS));
            await seedRunUsage(h, ctx, RUN_COST_USAGE);
            // the rail is off by default and persisted; and a run's usage loads when a surface showing it mounts,
            // then once a minute, so the page is reloaded and the run reopened to read the seed
            await h.ev(`localStorage.setItem(${JSON.stringify(RAIL_VISIBLE_KEY)}, "true")`);
            await h.ev("location.reload()");
            await h.ev(`(async () => {
                for (let i = 0; i < 60 && !document.querySelector("nav button"); i++) {
                    await new Promise((r) => setTimeout(r, 500));
                }
            })()`);
            // the rail under test shows in the Terminal view; the Rendered view has the workspace pane in its place; pinned after the reload, which would drop the pin's saved value
            await pinDefaultView(h, "terminal");
            await h.goto("jarvis");
            ctx.opened = await h.ev(`(async () => {
                for (let i = 0; i < 20 && typeof window.__openAddress !== "function"; i++) {
                    await new Promise((r) => setTimeout(r, 250));
                }
                if (typeof window.__openAddress !== "function") return { ok: false, why: "no __openAddress hook" };
                return window.__openAddress(${JSON.stringify(`run:${ctx.runId}`)});
            })()`);
            ctx.usageShown = await h.ev(`(async () => {
                ${RUN_COST_LIB}
                return until(() => text(document.querySelector('${RUN_COST_HEAD_SEL}')).includes("Spent"));
            })()`);
        } catch (e) {
            ctx.arrangeError = String(e?.message ?? e);
        }
        return ctx;
    },
    async assert(h, ctx) {
        const steps = [];
        const rec = (step, ok, detail) => steps.push({ step, ok, detail });
        rec(
            "0. the run's tab opened in Hub's pane, t-1 dispatched, and its head shows the seeded usage",
            ctx.arrangeError == null && ctx.opened?.ok === true && ctx.dispatched === true && ctx.usageShown === true,
            ctx.arrangeError ??
                JSON.stringify({ runId: ctx.runId, worker: ctx.workerRunId, opened: ctx.opened, dispatchMs: ctx.dispatchMs, usageShown: ctx.usageShown })
        );
        if (ctx.arrangeError != null) return steps;

        const head = await h.ev(`(() => {
            ${RUN_COST_LIB}
            return text(document.querySelector('${RUN_COST_HEAD_SEL}'));
        })()`);
        rec(
            `1. the run tab's head reads "Spent ~${RUN_COST_RUN_USD} · Tokens <n>", every seeded row priced`,
            RUN_COST_HEAD.test(head),
            JSON.stringify(head)
        );
        await h.shot("cdp-shots/run-cost-sheet.png");

        const header = await h.ev(`(async () => {
            ${RUN_COST_LIB}
            const open = document.querySelector('${HUB_PANE_SEL} [data-workspace-run-open-dag]');
            if (!open) return { opened: false };
            open.click();
            const line = () => document.querySelector("[data-dag-modal-kind] [data-dag-progress]")?.parentElement ?? null;
            const shown = await until(() => text(line()).includes("≈"));
            return { opened: !!document.querySelector("[data-dag-modal-kind]"), shown, line: text(line()) };
        })()`);
        rec(
            `2. the DAG header's usage text ends "· ≈ ${RUN_COST_RUN_USD}"`,
            header.opened === true && (header.line ?? "").endsWith(`· ≈ ${RUN_COST_RUN_USD}`),
            JSON.stringify(header)
        );
        await h.shot("cdp-shots/run-cost-dag-header.png");
        const modalClosed = await h.ev(`(async () => {
            ${RUN_COST_LIB}
            const close = [...(document.querySelector("[data-dag-modal-kind]")?.querySelectorAll("button") ?? [])].find(
                (b) => text(b).startsWith("Close")
            );
            close?.click();
            return until(() => !document.querySelector("[data-dag-modal-kind]"), 5000);
        })()`);

        const peek = await h.ev(`(async () => {
            ${RUN_COST_LIB}
            if (!(await until(() => typeof window.__peekAddress === "function", 5000))) return { hook: false };
            const result = await window.__peekAddress(${JSON.stringify(`run:${ctx.runId}`)});
            const body = () =>
                document.querySelector('[data-pet-peek-item="run"][data-pet-peek-status="ready"] [data-pet-peek-body]');
            const meta = () => [...(body()?.querySelectorAll("span") ?? [])].map(text).find((t) => / tok · ≈ /.test(t));
            const shown = await until(() => meta() != null);
            return { hook: true, result, shown, meta: meta() ?? null };
        })()`);
        rec(
            `3. the run peek's meta holds "tok · ≈ ${RUN_COST_RUN_USD}"`,
            modalClosed === true && peek.hook === true && RUN_COST_SPEND.test(peek.meta ?? ""),
            JSON.stringify({ modalClosed, ...peek })
        );
        await h.shot("cdp-shots/run-cost-peek.png");
        const peekClosed = await h.ev(`(async () => {
            ${RUN_COST_LIB}
            document.querySelector('[data-pet-peek] button[aria-label="Close Jarvis panel"]')?.click();
            return until(() => !document.querySelector("[data-pet-peek]"), 5000);
        })()`);

        await h.goto("agent");
        // the task's row is titled by its label; the rail is the worker's once its Task section prices the task
        const taskLabel = RUN_SHEET_POLISH_TASKS.find((t) => t.id === RUN_COST_TASK).label;
        const rail = await h.ev(`(async () => {
            ${RUN_COST_LIB}
            const rail = () => ${RUN_COST_RAIL};
            const cost = () => text(rail()?.querySelector("[data-run-cost]"));
            const rows = () =>
                [...(document.querySelector("[data-agent-tree]")?.querySelectorAll("div") ?? [])]
                    .filter((d) => d.children.length === 0 && text(d) === ${JSON.stringify(taskLabel)})
                    .map((d) => d.closest(".cursor-pointer"))
                    .filter((row) => row != null && text(row).includes(${JSON.stringify(RUN_COST_TASK)}));
            if (!(await until(() => rows().length > 0))) return { rows: 0 };
            // another run's ${RUN_COST_TASK} would carry the same label, so a row counts once its rail prices this task
            let selected = false;
            for (const row of rows()) {
                row.click();
                selected = await until(() => cost().includes(${JSON.stringify(RUN_COST_TASK_USD)}), 5000);
                if (selected) break;
            }
            const fact = (label) => {
                const name = [...(rail()?.querySelectorAll("span") ?? [])].find(
                    (s) => s.children.length === 0 && text(s) === label
                );
                return name ? text(name.nextElementSibling) : null;
            };
            return {
                rows: rows().length,
                selected,
                headings: [...(rail()?.querySelectorAll("h3") ?? [])].map(text),
                tokens: fact("Tokens"),
                cost: cost(),
            };
        })()`);
        rec(
            `4. the worker's Task section has a Tokens row with no estimate and a Cost row of ≈ ${RUN_COST_TASK_USD} API-equiv`,
            peekClosed === true &&
                rail.selected === true &&
                rail.headings.includes("Task") &&
                / tok · \d+% cached/.test(rail.tokens ?? "") &&
                !(rail.tokens ?? "").includes("≈") &&
                rail.cost === `≈ ${RUN_COST_TASK_USD} API-equiv`,
            JSON.stringify({ peekClosed, ...rail })
        );
        await h.shot("cdp-shots/run-cost-rail.png");
        return steps;
    },
    async teardown(h, ctx) {
        await teardownFixtureRun(h, ctx, "run-cost", {
            what: "restore the rail's visibility and the default view",
            fn: async () => {
                await h.ev(restoreLocalStorage(RAIL_VISIBLE_KEY, ctx.prevRail));
                await restoreDefaultView(h);
            },
        });
    },
};
export const DAG_PEEK_MODAL = `document.querySelector("[data-dag-modal-kind]")`;
export const dagPeekTaskSel = (id) => `[data-dag-task-peek="${id}"]`;
export const DAG_PEEK_FINAL_SEL = "[data-dag-final-peek]";
export const dagPeekCard = (sel) => `${DAG_PEEK_MODAL}?.querySelector(${JSON.stringify(sel)})`;
export const dagPeekClickNode = (id) => `${DAG_PEEK_MODAL}?.querySelector('[data-dag-node="${id}"]')?.click()`;
export const DAG_PEEK_RAIL = `${DAG_PEEK_MODAL}?.querySelector("[data-timeline-rail]")`;
// the rail's history has loaded: a run:event published before that is overwritten by the load
export const DAG_PEEK_RAIL_LIVE = `(${DAG_PEEK_RAIL}?.textContent ?? "").includes("● live")`;
export async function dagPeekOpen(h, sel, nodeId) {
    if (!(await h.ev(`!!${dagPeekCard(sel)}`))) await h.ev(dagPeekClickNode(nodeId));
    return polishWaitFor(h, `!!${dagPeekCard(sel)}`, 4000);
}

export async function dagPeekPublish(h, ctx, events) {
    const now = Date.now();
    for (const [i, [kind, detail, ago]] of events.entries()) {
        const event = {
            id: `dag-peek-${kind}-${i}-${now}`,
            runid: ctx.runId,
            channelid: ctx.channelId,
            ts: now - ago,
            kind,
            detail: JSON.stringify(detail),
        };
        await h.rpc("eventpublish", {
            event: "run:event",
            scopes: [`run:${ctx.runId}`],
            data: { channelid: ctx.channelId, runid: ctx.runId, event },
        });
    }
}

export const FS_VIEWER = `document.querySelector("[data-final-shots-viewer]")`;
export const fstHolds = (fn) => {
    try {
        return fn() === true;
    } catch {
        return false;
    }
};
export const fstSame = (a, b) => JSON.stringify(a) === JSON.stringify(b);
export function fstGitInit(cwd) {
    const git = (...args) => execFileSync("git", args, { cwd, stdio: "pipe" });
    git("init", "-q");
    git("config", "user.name", "verify");
    git("config", "user.email", "verify@example.invalid");
    git("config", "commit.gpgsign", "false");
    // the engine's trees live under the project only in the legacy layout, used when there is no user cache dir
    writeFileSync(join(cwd, ".gitignore"), ".waveterm/\n");
    writeFileSync(join(cwd, "README.md"), "final-stage fixture\n");
    git("add", ".");
    git("commit", "-q", "-m", "final-stage fixture");
}

// --- autonomous-runs: the Approvals setting on each of its boards (docs/orchestrator-guide.md, Autonomous runs)
// One project with one orchestrator run held by deferstart. Its lead is a seeded tab, linked as the lead by a tab oref
// on the running phase, whose block runs a stdin sink: the server's switch finds the lead's Plan review question
// there deterministically, and the answer it types lands somewhere harmless. The fixture roster names that tab as the
// lead asking Plan review, which is how the Settings view and the palette learn of the question; no live agent runs.
const AUTONOMOUS_PROJECT = "verify-autonomous-runs";
export const AUTONOMOUS_LEAD_ASK = {
    header: "Plan review",
    question: "The plan review failed twice. Proceed with the plan as it stands?",
    options: [{ label: "Accept all and proceed" }, { label: "Request changes" }],
};
const AUTONOMOUS_PROFILE_NOTE =
    "The lead takes the option it would recommend at each of those points and records why in its report. If the final stage still fails after the last round, the land stays held for you.";
export const AUTONOMOUS_RESOLVED =
    "The lead is carrying the plan review's findings into the tasks and going on. It answers everything from here on; each call it makes goes in its report.";
export const AUTONOMOUS_BACK_TO_ASK = "The lead asks you again from its next decision. Calls it already made stand.";
// typing the ON answer takes 60ms a rune, so the question leaves the registry well inside this
export const AUTONOMOUS_ANSWER_WAIT_MS = 20_000;
// the run tab's Settings view in Hub's pane
const RUN_SETTINGS = `document.querySelector('${HUB_PANE_SEL} [data-workspace-run-settings]')`;
const SETTINGS_APPROVALS = `${RUN_SETTINGS}?.querySelector('[role="group"][aria-label="Approvals"]')`;
const flatOf = (elExpr) => `((${elExpr})?.textContent ?? '').replace(/\\s+/g, ' ').trim()`;

// the Approvals row of the open profile: what is pressed, its source cell and the note under the control
const PROFILE_APPROVALS = `(() => {
    const group = ${PROFILE_MODAL}?.querySelector('[role="group"][aria-label="Approvals"]');
    const row = group?.closest('.grid');
    if (!row) return null;
    const flat = (el) => (el?.textContent ?? '').replace(/\\s+/g, ' ').trim();
    return {
        pressed: [...group.querySelectorAll('button[aria-pressed="true"]')].map(flat),
        source: flat(row.lastElementChild),
        reset: !!row.querySelector('button[aria-label="Reset approvals to global"]'),
        note: flat(group.nextElementSibling),
    };
})()`;

// the Settings view's Approvals: the dial, the line under it (its cross-fade's settled face), the saved line and the
// resolved note
const SETTINGS_STATE = `(() => {
    const s = ${RUN_SETTINGS};
    if (!s) return null;
    const flat = (el) => (el?.textContent ?? '').replace(/\\s+/g, ' ').trim();
    const group = s.querySelector('[role="group"][aria-label="Approvals"]');
    return {
        pressed: [...(group?.querySelectorAll('button[aria-pressed="true"]') ?? [])].map(flat),
        line: flat([...(group?.closest('section')?.querySelectorAll('[data-crossfade]') ?? [])].at(-1)),
        saved: flat(s.querySelector('[data-run-settings-status="saved"]')),
        error: flat(s.querySelector('[data-run-settings-status="error"]')),
        resolved: flat(s.querySelector('[data-jarvis-brief-sheet-resolved]')),
    };
})()`;

// the lead's own pending question, as the server holds it
export async function autonomousLeadAsk(h, ctx) {
    return (await h.rpc("runasks", { channelid: ctx.channelId, runid: ctx.runId }))?.asks?.[0] ?? null;
}

export async function raiseLeadAsk(h, ctx) {
    await h.rpc("ask", { oref: `block:${ctx.leadBlockId}`, questions: [AUTONOMOUS_LEAD_ASK] });
    ctx.askRaised = true;
}

// the fixture lead's face: asking Plan review, or working once its question is answered
export const patchFixtureLead = (h, ctx, asking) =>
    h.ev(
        `window.__cockpitRosterFixture?.patch(${JSON.stringify(ctx.leadTabId)}, ${
            asking
                ? JSON.stringify({ state: "asking", ask: { questions: [AUTONOMOUS_LEAD_ASK], oref: `block:${ctx.leadBlockId}` } })
                : "{ state: 'working', ask: undefined }"
        })`
    );

// The lead's tab, in the page's own workspace. Its block runs a node process that reads and drops stdin: a shell
// would run the typed answer, and the picker's arrow keys would recall its history first.
export async function seedAutonomousLead(h, ctx) {
    const bootTab = String(await h.ev("window.TabRpcClient.routeId")).replace(/^tab:/, "");
    const wslist = await h.rpc("workspacelist", null);
    const ws = wslist.find((w) => (w.workspacedata?.tabids ?? []).includes(bootTab)) ?? wslist[0];
    ctx.workspaceId = ws.workspacedata.oid;
    ctx.leadTabId = await waveService(h, "workspace", "CreateTab", [ctx.workspaceId, "verify-autonomous-lead", false]);
    const tab = await waveService(h, "object", "GetObject", [`tab:${ctx.leadTabId}`]);
    ctx.leadBlockId = tab?.blockids?.[0];
    if (!ctx.leadBlockId) throw new Error("the lead's tab has no block");
    const sink = join(ctx.cwd, "lead-sink.mjs");
    writeFileSync(sink, "process.stdin.resume();\n");
    // the cwd is ~, not the temp dir, which the process would keep locked past teardown
    await h.rpc("setmeta", {
        oref: `block:${ctx.leadBlockId}`,
        meta: { view: "term", controller: "cmd", cmd: `node '${sink}'`, "cmd:cwd": "~" },
    });
    await h.rpc("controllerresync", { tabid: ctx.leadTabId, blockid: ctx.leadBlockId, forcerestart: true });
    // readLeadState takes the lead from the first tab oref on the run's phases
    await fstWriteRun(h, ctx.runId, (run) => ({
        ...run,
        phases: run.phases.map((p, i) => (i === 0 ? { ...p, workerorefs: [`tab:${ctx.leadTabId}`] } : p)),
    }));
    mkdirSync(new URL(".", TREE_RAIL_FIXTURE), { recursive: true });
    writeFileSync(
        TREE_RAIL_FIXTURE,
        JSON.stringify(
            [
                {
                    id: ctx.leadTabId,
                    name: "autonomous lead",
                    project: AUTONOMOUS_PROJECT,
                    task: "verify autonomous-runs",
                    state: "asking",
                    agent: "claude",
                    model: "opus",
                    blockedMs: 60_000,
                    runId: ctx.runId,
                    blockId: ctx.leadBlockId,
                    ask: { questions: [AUTONOMOUS_LEAD_ASK], oref: `block:${ctx.leadBlockId}` },
                },
            ],
            null,
            2
        )
    );
    ctx.wroteFixture = true;
}

// the Run actions of ctx's run, with the toggle row selected
async function openRunToggle(h, ctx, title) {
    if (!(await openPalette(h))) return { opened: false };
    await h.ev(setInputExpr(PALETTE_INPUT, "r:"));
    await paletteStateWhen(h, (s) => s.token === "Runs", 2000);
    await h.ev(setInputExpr(PALETTE_INPUT, ctx.stamp));
    await paletteStateWhen(h, (s) => (s.selected ?? "").includes(ctx.stamp) && s.chip, 8000);
    await h.ev(paletteKey("ArrowRight"));
    let state = await paletteStateWhen(h, (s) => s.drill != null && s.groups.some((g) => g.rows.some((r) => r.startsWith(title))), 8000);
    for (let i = 0; i < 20 && state != null && !(state.selected ?? "").startsWith(title); i++) {
        await h.ev(paletteKey("ArrowDown"));
        state = await h.ev(PALETTE_STATE);
    }
    return { opened: true, state };
}

export const autonomousRuns = {
    name: "autonomous-runs",
    surface: "jarvis",
    async arrange(h) {
        const cwd = mkdtempSync(join(tmpdir(), "verify-autonomous-runs-"));
        const stamp = `autoruns${Date.now() % 100000}`;
        const ctx = { cwd, stamp };
        // a throw past this point still returns ctx, so teardown removes whatever was already made
        try {
            await h.rpc("createproject", { name: AUTONOMOUS_PROJECT, path: cwd });
            ctx.project = AUTONOMOUS_PROJECT;
            await waitForProjectInConfig(h, AUTONOMOUS_PROJECT);
            const wslist = await h.rpc("workspacelist", null);
            const ch = await h.rpc("createchannel", { name: AUTONOMOUS_PROJECT, projectpath: cwd });
            ctx.channelId = ch.oid;
            // made before the profile turns autonomous, so the run starts on Ask me
            const created = await h.rpc("createrun", {
                channelid: ctx.channelId,
                workspaceid: wslist[0].workspacedata.oid,
                goal: `verify ${stamp}: do nothing, make no file changes, stop immediately`,
                runtime: "claude",
                mode: "orchestrator",
                // no width, so the run is stored at 0 until submit: the Approvals saves below must leave it there
                deferstart: true,
            });
            ctx.runId = created.run.id;
            ctx.landPath = created.run.landpath;
            await seedAutonomousLead(h, ctx);
            // the fixture roster and the channel list are both read at boot
            await polishReload(h);
        } catch (e) {
            ctx.arrangeError = String(e?.message ?? e);
        }
        return ctx;
    },
    async assert(h, ctx) {
        const steps = [];
        const rec = (step, ok, detail) => steps.push({ step, ok, detail });
        if (ctx.arrangeError != null) {
            rec("0. a project, its channel, a planning run and its seeded lead were made", false, ctx.arrangeError);
            return steps;
        }
        await h.cdp("Emulation.setDeviceMetricsOverride", MODELS_VIEWPORT);
        await h.goto("jarvis");

        // --- profile (Main board)
        const opened = await openProfileOn(h, AUTONOMOUS_PROJECT);
        await h.ev(clickByText(`${PROFILE_MODAL}?.querySelector('[role="group"][aria-label="Approvals"]')`, "button", "Autonomous"));
        await polishNap(200);
        await h.ev(clickByText(`${PROFILE_MODAL}?.querySelector('footer')`, "button", "Save profile"));
        const savedClosed = await polishWaitFor(h, `!${PROFILE_MODAL}`, 5000);
        const override = (await h.rpc("getjarvisprofile", { channelid: ctx.channelId }))?.override ?? {};
        ctx.profileSaved = override.autonomous === true;
        const reopened = await openProfileOn(h, AUTONOMOUS_PROJECT);
        const projectRow = await h.ev(PROFILE_APPROVALS);
        await h.shot("cdp-shots/autonomous-runs-1-profile.png");
        await h.ev(`${PROFILE_MODAL}?.querySelector('button[aria-label="Reset approvals to global"]')?.click()`);
        await polishNap(300);
        const resetRow = await h.ev(PROFILE_APPROVALS);
        // Cancel, not Save: the new-run step reads the saved Autonomous
        await closeProfile(h);
        rec(
            "profile 1. picking Autonomous and saving stores it on the project, and the row reads Project with Reset and the autonomous note",
            opened &&
                savedClosed &&
                ctx.profileSaved &&
                reopened &&
                projectRow?.pressed.join(",") === "Autonomous" &&
                projectRow.source.startsWith("Project") &&
                projectRow.reset === true &&
                projectRow.note === AUTONOMOUS_PROFILE_NOTE,
            JSON.stringify({ opened, savedClosed, override, reopened, row: projectRow })
        );
        rec(
            "profile 2. Reset puts the row back on Global",
            resetRow?.source === "Global" && resetRow.reset === false,
            JSON.stringify(resetRow)
        );

        // --- new-run (NewRun board)
        await h.ev(`document.querySelector('[data-new-run]')?.click()`);
        const windowOpen = await polishWaitFor(h, `!!${NEW_RUN}`, 5000);
        await h.ev(`${NEW_RUN_FIELD}?.click()`);
        await polishWaitFor(h, `!!${NEW_RUN_LIST}`, 3000);
        await h.ev(setInputExpr(`${NEW_RUN}?.querySelector('input[aria-label="Search projects"]')`, AUTONOMOUS_PROJECT));
        await polishNap(300);
        await h.ev(`${NEW_RUN_LIST}?.querySelector('[data-project-option="${AUTONOMOUS_PROJECT}"]')?.click()`);
        await polishNap(300);
        await h.ev(
            `[...(${NEW_RUN}?.querySelectorAll('button[aria-pressed]') ?? [])].find((b) => b.firstElementChild?.textContent.trim() === 'orchestrator')?.click()`
        );
        await polishNap(200);
        await h.ev(clickByText(`${NEW_RUN}?.querySelector('[role="group"][aria-label="Start from"]')`, "button", "Goal"));
        await h.ev(`(() => {
            const el = ${NEW_RUN_GOAL};
            if (!el) return false;
            Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value').set.call(el, ${JSON.stringify(`verify ${ctx.stamp}: do nothing`)});
            el.dispatchEvent(new Event('input', { bubbles: true }));
            return true;
        })()`);
        const NEW_RUN_APPROVALS = `${NEW_RUN}?.querySelector('[role="group"][aria-label="Approvals"]')`;
        await polishWaitFor(h, `${NEW_RUN_APPROVALS}?.querySelector('button[aria-pressed="true"]')?.textContent.trim() === 'Autonomous'`, 5000);
        const NEW_RUN_FOOTER = `${NEW_RUN}?.querySelector('[data-new-run-footer] > span')`;
        await polishWaitFor(h, `${flatOf(NEW_RUN_FOOTER)}.endsWith(' · autonomous')`, 3000);
        const orch = await h.ev(`(() => {
            const group = ${NEW_RUN_APPROVALS};
            const models = [...(${NEW_RUN}?.querySelectorAll('span') ?? [])].find((s) => s.textContent.trim() === 'Models')?.parentElement;
            return {
                pressed: [...(group?.querySelectorAll('button[aria-pressed="true"]') ?? [])].map((b) => b.textContent.trim()),
                underModels: models != null && group != null && !!models.nextElementSibling?.contains(group),
                footer: ${flatOf(NEW_RUN_FOOTER)},
            };
        })()`);
        await h.shot("cdp-shots/autonomous-runs-2-new-run.png");
        rec(
            "new-run 1. on orchestrator the Approvals field sits under Models with the profile's Autonomous selected, and the footer ends · autonomous",
            windowOpen && orch.pressed.join(",") === "Autonomous" && orch.underModels && orch.footer.endsWith(" · autonomous"),
            JSON.stringify({ windowOpen, ...orch })
        );
        await h.ev(
            `[...(${NEW_RUN}?.querySelectorAll('button[aria-pressed]') ?? [])].find((b) => b.firstElementChild?.textContent.trim() === 'quick')?.click()`
        );
        const gone = await polishWaitFor(h, `!${NEW_RUN_APPROVALS}`, 3000);
        const quickFooter = await h.ev(flatOf(NEW_RUN_FOOTER));
        rec(
            "new-run 2. on quick the Approvals field is gone, and so is the footer's autonomous",
            gone && quickFooter.startsWith("quick") && !quickFooter.endsWith(" · autonomous"),
            JSON.stringify({ gone, footer: quickFooter })
        );
        await h.ev(`${NEW_RUN}?.querySelector('[data-new-run-cancel]')?.click()`);
        await polishWaitFor(h, `!${NEW_RUN}`, 3000);

        // --- run-settings (RunSheet board, now the run tab's Settings view)
        await raiseLeadAsk(h, ctx);
        const askBefore = await autonomousLeadAsk(h, ctx);
        const tabOpen = await h.ev(`(async () => {
            for (let i = 0; i < 20 && typeof window.__openAddress !== "function"; i++) {
                await new Promise((r) => setTimeout(r, 250));
            }
            return window.__openAddress(${JSON.stringify(`run:${ctx.runId}`)});
        })()`);
        await polishWaitFor(h, `!!document.querySelector('${HUB_PANE_SEL} [data-workspace-run]')`, 8000);
        await h.ev(hubRunView("Settings"));
        await polishWaitFor(h, `!!${SETTINGS_APPROVALS}`, 8000);
        await h.ev(clickByText(SETTINGS_APPROVALS, "button", "Autonomous"));
        await polishNap(400);
        const warned = await h.ev(SETTINGS_STATE);
        rec(
            "run-settings 1. picking Autonomous while the lead waits on Plan review warns that saving hands it back",
            askBefore?.questions?.[0]?.header === "Plan review" &&
                warned?.pressed.join(",") === "Autonomous" &&
                warned.line === "Saving hands the waiting Plan review back to the lead, and it answers everything from then on.",
            JSON.stringify({ opened: tabOpen, ask: askBefore?.questions?.[0]?.header ?? null, ...warned })
        );

        await h.ev(clickByText(RUN_SETTINGS, "button", "Save settings"));
        await polishWaitFor(h, `${flatOf(`${RUN_SETTINGS}?.querySelector('[data-run-settings-status="saved"]')`)} === 'Saved. The run is autonomous from now on.'`, 8000);
        const on = await h.ev(SETTINGS_STATE);
        rec(
            "run-settings 2. Save: the saved line and the Plan review note that the lead decided",
            on?.saved === "Saved. The run is autonomous from now on." &&
                on.resolved.startsWith("Plan review: the lead decided") &&
                on.resolved.endsWith(AUTONOMOUS_RESOLVED),
            JSON.stringify(on)
        );
        // the answer is typed in the background, and the server takes the question out of its registry as it starts
        let askAfter = askBefore;
        for (const until = Date.now() + AUTONOMOUS_ANSWER_WAIT_MS; askAfter != null && Date.now() < until; ) {
            await polishNap(500);
            askAfter = await autonomousLeadAsk(h, ctx);
        }
        const runOn = (await channelRuns(h, ctx.channelId)).find((r) => r.id === ctx.runId);
        rec(
            "run-settings 3. the lead's Plan review is answered, and the run is stored autonomous with its width still 0",
            askBefore != null && askAfter == null && runOn?.autonomous === true && (runOn?.parallelism ?? 0) === 0,
            JSON.stringify({
                pending: askAfter?.questions?.[0]?.header ?? null,
                autonomous: runOn?.autonomous ?? null,
                parallelism: runOn?.parallelism ?? null,
            })
        );
        // the lead has its answer, so it is working again
        await patchFixtureLead(h, ctx, false);
        await polishNap(300);
        await h.shot("cdp-shots/autonomous-runs-3-run-settings.png");

        await h.ev(clickByText(SETTINGS_APPROVALS, "button", "Ask me"));
        await polishNap(400);
        const backToAsk = await h.ev(SETTINGS_STATE);
        await h.ev(clickByText(RUN_SETTINGS, "button", "Save settings"));
        await polishWaitFor(h, `${flatOf(`${RUN_SETTINGS}?.querySelector('[data-run-settings-status="saved"]')`)} === 'Saved. The lead asks you from its next decision.'`, 8000);
        const off = await h.ev(SETTINGS_STATE);
        rec(
            "run-settings 4. picking Ask me says the lead asks again and hides the saved line, and Save reads asks you",
            backToAsk?.pressed.join(",") === "Ask me" &&
                backToAsk.line === AUTONOMOUS_BACK_TO_ASK &&
                backToAsk.saved === "" &&
                off?.saved === "Saved. The lead asks you from its next decision.",
            JSON.stringify({ backToAsk, off })
        );

        // --- palette (RunActions board): the lead asks Plan review again, now that it asks the human
        await raiseLeadAsk(h, ctx);
        await patchFixtureLead(h, ctx, true);
        const offToggle = await openRunToggle(h, ctx, "Go autonomous");
        const offState = offToggle.state;
        await h.shot("cdp-shots/autonomous-runs-4-palette.png");
        const steer = offState?.groups.find((g) => g.label === "Steer");
        rec(
            "palette 1. the Steer group's toggle reads Go autonomous, asks you, Enter Go, and the off echo",
            offToggle.opened &&
                (steer?.rows ?? []).some((r) => r.startsWith("Go autonomous")) &&
                (offState.selected ?? "").startsWith("Go autonomousasks you") &&
                (offState.selected ?? "").includes("Go ⏎") &&
                offState.text.includes("The lead answers everything from now on, starting with the Plan review it is waiting on."),
            JSON.stringify({ opened: offToggle.opened, selected: offState?.selected, steer, footer: offState?.text.slice(-200) })
        );

        await h.ev(paletteKey("Enter"));
        let runAuto = null;
        let runWidth = null;
        for (let i = 0; i < 20 && runAuto !== true; i++) {
            await polishNap(250);
            const r = (await channelRuns(h, ctx.channelId)).find((r) => r.id === ctx.runId);
            runAuto = r?.autonomous ?? null;
            runWidth = r?.parallelism ?? 0;
        }
        const onToggle = await openRunToggle(h, ctx, "Ask me again");
        const onState = onToggle.state;
        await h.shot("cdp-shots/autonomous-runs-5-palette-on.png");
        rec(
            "palette 2. Enter turns the run autonomous with its width still 0, and its actions then read Ask me again, autonomous, Enter Ask me, and the on echo",
            runAuto === true &&
                runWidth === 0 &&
                onToggle.opened &&
                (onState?.selected ?? "").startsWith("Ask me againautonomous") &&
                (onState.selected ?? "").includes("Ask me ⏎") &&
                onState.text.includes(AUTONOMOUS_BACK_TO_ASK),
            JSON.stringify({ autonomous: runAuto, parallelism: runWidth, selected: onState?.selected, footer: onState?.text.slice(-200) })
        );
        await h.ev(PEEKS_ESC);
        return steps;
    },
    async teardown(h, ctx) {
        const undo = [
            ["close the palette", () => h.ev(PEEKS_ESC)],
            ["clear the lead's question", () => ctx.askRaised && h.rpc("agentaskclear", `block:${ctx.leadBlockId}`)],
        ];
        for (const [what, fn] of undo) {
            try {
                await fn();
            } catch (e) {
                console.error(`autonomous-runs teardown: ${what} failed: ${e?.message ?? e}`);
            }
        }
        // the lead's tab is a worker oref on the run, so this deletes its block and the tab with it; the channel
        // holds the profile override
        await teardownFixtureRun(h, ctx, "autonomous-runs", {
            what: "delete the project",
            fn: () => (ctx.project ? h.rpc("deleteproject", { name: ctx.project }) : null),
        });
    },
};

// --- run-sheet-designing: a run waiting on its design session (docs/superpowers/specs/2026-10-27-lead-plans-from-approved-design-design.md)
// Real Design first runs, each with the session the server starts for it. The sessions are made roster agents by a
// published status, as the brainstorm scenarios make theirs. Approve and Build this… run the real attach, which starts
// a lead; the pane's prompts go to a recorder that sends nothing. The run sheet's Designing face that steps 1-3 read
// went with the sheet (2026-12-04 conductor dashboard), so the run itself says it left Designing.
const RSD_PROJECT = "verify-run-sheet-designing";
const RSD_GOAL = "verify run-sheet-designing: ask nothing, make no changes, stop";
const RSD_TOPIC = "verify-run-sheet-designing";
// Design first spawns the session before CreateRun returns, and the route may resolve against a cold catalog
const RSD_CREATE_RPC = { timeout: 120_000 };
// the attach starts the lead before it replies
const RSD_ATTACH_WAIT_MS = 120_000;
const RSD_STATE = "__runSheetDesigning";
const RSD_INSTALL = `
    const { RpcApi } = await mod("app/store/wshclientapi.ts");
    const s = (window.${RSD_STATE} ??= { prompts: [] });
    if (!Object.prototype.hasOwnProperty.call(RpcApi, "AgentPromptCommand")) {
        RpcApi.AgentPromptCommand = (client, data) => {
            s.prompts.push({ block: data?.blockid, text: data?.text });
            return Promise.resolve();
        };
    }
    return true;
`;
// the own property shadows the class's method, so deleting it puts the app's back
const RSD_RESTORE = `
    const { RpcApi } = await mod("app/store/wshclientapi.ts");
    if (Object.prototype.hasOwnProperty.call(RpcApi, "AgentPromptCommand")) delete RpcApi.AgentPromptCommand;
    delete window.${RSD_STATE};
    return true;
`;
const RSD_PROMPTS = `(window.${RSD_STATE}?.prompts ?? [])`;
const RSD_BOARD = "Main.dc.html";
// the session's own row, since the other sessions' rows can carry a canvas tag too
const rsdCanvasTag = (tabId) =>
    `[...(document.querySelector('[data-tree-agent="${tabId}"]')?.querySelectorAll("button[aria-pressed]") ?? [])].find((b) => (b.textContent || "").trim().startsWith("canvas"))`;
// the canvas pane of a terminal session, or the workspace canvas tab of a rendered one
const RSD_CANVAS = `document.querySelector("[data-canvas-pane], [data-canvas-tab]")`;
const RSD_BUILD_BTN = `[...(${RSD_CANVAS}?.querySelectorAll("button") ?? [])].find((b) => (b.textContent || "").trim() === "Build this…")`;
// the tab Hub's pane shows
const RSD_HUB_TAB = `(async () => { ${LOOK_LIB}
    const { globalStore } = await mod("app/store/jotaiStore.ts");
    const { workspaceAtom } = await mod("app/view/agents/workspacestore.ts");
    return globalStore.get(workspaceAtom("hub")).active;
})()`;

const rsdRun = async (h, ctx, runId) => (await channelRuns(h, ctx.channelId)).find((r) => r.id === runId) ?? null;

// a Design first run and the session it waits on: the session's block, its tab, and the run's workspace
async function rsdCreate(h, ctx, workspaceId, kind) {
    const created = await h.rpc(
        "createrun",
        { channelid: ctx.channelId, workspaceid: workspaceId, goal: RSD_GOAL, runtime: "claude", mode: "orchestrator", designfirst: kind },
        RSD_CREATE_RPC
    );
    const runId = created?.run?.id;
    if (!runId) throw new Error(`createrun (${kind}) returned no run`);
    const blockId = (await rsdRun(h, ctx, runId))?.design?.blockid;
    if (!blockId) throw new Error(`the ${kind} run waits on no design session`);
    const block = await waveService(h, "object", "GetObject", [`block:${blockId}`]);
    const tabId = String(block?.parentoref ?? "").replace(/^tab:/, "");
    if (!tabId) throw new Error(`the ${kind} session's block ${blockId} has no tab`);
    await bsPublishStatus(h, { blockId, cwd: ctx.cwd });
    return { runId, blockId, tabId, workspaceId };
}

export const runSheetDesigning = {
    name: "run-sheet-designing",
    surface: "jarvis",
    async arrange(h) {
        const cwd = mkdtempSync(join(tmpdir(), "verify-run-sheet-designing-"));
        const ctx = { cwd, spec: join(cwd, ...BS_SPEC.split("/")) };
        // a throw past this point still returns ctx, so teardown removes whatever was already made
        try {
            mkdirSync(dirname(ctx.spec), { recursive: true });
            writeFileSync(ctx.spec, "# Consumer lag alerts\n\nverify run-sheet-designing: the approved spec.\n");
            // an orchestrator's lead works in an engine tree, cut from the project's history
            fstGitInit(cwd);
            await h.rpc("createproject", { name: RSD_PROJECT, path: cwd });
            ctx.project = RSD_PROJECT;
            await waitForProjectInConfig(h, RSD_PROJECT);
            const ch = await h.rpc("createchannel", { name: RSD_PROJECT, projectpath: cwd });
            ctx.channelId = ch.oid;
            const workspaceId = (await h.rpc("workspacelist", null))[0].workspacedata.oid;
            ctx.brainstorm = await rsdCreate(h, ctx, workspaceId, "brainstorm");
            ctx.build = await rsdCreate(h, ctx, workspaceId, "canvas");
            await polishReload(h);
            ctx.installed = await lookEval(h, RSD_INSTALL);
        } catch (e) {
            ctx.arrangeError = String(e?.message ?? e);
        }
        return ctx;
    },
    async assert(h, ctx) {
        const steps = [];
        const rec = (step, ok, detail) => steps.push({ step, ok, detail: typeof detail === "string" ? detail : JSON.stringify(detail) });
        if (ctx.arrangeError != null || ctx.installed !== true) {
            rec("0. the project, two Design first runs, their sessions and the prompt recorder were made", false, ctx.arrangeError ?? "no recorder");
            return steps;
        }
        await h.cdp("Emulation.setDeviceMetricsOverride", MODELS_VIEWPORT);
        const { brainstorm, build } = ctx;

        // the session's brainstorm, approvable and naming the spec, shown in its pane on the Agent surface
        const file = join(ctx.cwd, ".superpowers", "brainstorm", RSD_TOPIC, "brainstorm.json");
        mkdirSync(dirname(file), { recursive: true });
        const { canvas: _board, ...approvable } = BS_HANDOFF_ANSWERED;
        writeFileSync(file, JSON.stringify(approvable, null, 2));
        const session = { blockId: brainstorm.blockId, cwd: ctx.cwd };
        let paneError = null;
        try {
            await bsPublishStatus(h, session);
            await bsReveal(h, session, RSD_TOPIC);
            await h.goto("agent");
            await h.ev(`window.__openAddress(${JSON.stringify(`agent:${brainstorm.tabId}`)})`);
            // a rendered session opens it as a workspace tab; a terminal one draws a switcher to it
            if (!(await polishWaitFor(h, `!!${BS_PANE} || !!${BS_SWITCH}`, BS_POLL_WAIT_MS))) throw new Error("the reveal drew no brainstorm pane or switcher");
            if (!(await bsShowPane(h))) throw new Error("the Brainstorm segment drew no pane");
        } catch (e) {
            paneError = String(e?.message ?? e);
        }
        const approve = `${BS_PANE}?.querySelector("[data-brainstorm-approve]")`;
        const enabled = paneError == null && (await polishWaitFor(h, `${approve}?.disabled === false`, BS_POLL_WAIT_MS));
        if (enabled) await h.ev(`${approve}.click()`);
        const runLine = `brainstorm: run ${brainstorm.runId}`;
        const told = enabled && (await polishWaitFor(h, `${RSD_PROMPTS}.some((p) => p.text === ${JSON.stringify(runLine)})`, RSD_ATTACH_WAIT_MS));
        const launcher = await h.ev(`!!${NEW_RUN}`);
        const paneSays = await h.ev(flatText(`${BS_PANE}?.querySelector("[data-brainstorm-approve-bar]")`)).catch(() => "");
        await h.shot("cdp-shots/run-sheet-designing-4-approved.png");
        const prompts = await h.ev(RSD_PROMPTS);
        const after = await rsdRun(h, ctx, brainstorm.runId);
        rec(
            "4. Approve in the brainstorm session's pane attaches: no New run window opens, the run leaves Designing, and the pane sends brainstorm: run <id>",
            told &&
                !launcher &&
                JSON.stringify(prompts) ===
                    JSON.stringify([
                        { block: brainstorm.blockId, text: "brainstorm: approved" },
                        { block: brainstorm.blockId, text: runLine },
                    ]) &&
                after?.design == null &&
                after?.designsession === brainstorm.blockId &&
                after?.spec === ctx.spec,
            {
                paneError,
                enabled,
                told,
                launcher,
                prompts,
                paneSays: paneSays.slice(0, 200),
                run: after && { status: after.status, design: after.design, designsession: after.designsession, spec: after.spec },
            }
        );

        // the second mock-up session's board, shown in its canvas pane on the Agent surface; Build this… hands the
        // board to the run, and the run's tab opens in Hub's pane without a hand-made open
        const boardDir = join(ctx.cwd, ".superpowers", "design", RSD_TOPIC, "project");
        const board = join(boardDir, RSD_BOARD);
        mkdirSync(boardDir, { recursive: true });
        writeFileSync(join(boardDir, "canvas.json"), JSON.stringify({ boards: { [RSD_BOARD]: { w: 1440 } }, order: [RSD_BOARD] }));
        writeFileSync(board, "<!doctype html><title>verify run-sheet-designing</title><p>verify run-sheet-designing: the mock-up</p>");
        let canvasError = null;
        try {
            await bsPublishStatus(h, { blockId: build.blockId, cwd: ctx.cwd });
            await h.rpc("uireveal", { address: `canvas:${RSD_TOPIC}`, callerblockid: build.blockId, callercwd: ctx.cwd }, UI_ROUTE);
            await h.goto("agent");
            await h.ev(`window.__openAddress(${JSON.stringify(`agent:${build.tabId}`)})`);
            const tag = rsdCanvasTag(build.tabId);
            if (!(await polishWaitFor(h, `!!${tag}`, BS_POLL_WAIT_MS))) throw new Error("the reveal drew no canvas tag on the session's row");
            await h.ev(`${tag}.click()`);
            if (!(await polishWaitFor(h, `!!${RSD_BUILD_BTN}`, CANVAS_TABS_WAIT_MS))) throw new Error("the canvas drew no Build this…");
        } catch (e) {
            canvasError = String(e?.message ?? e);
        }
        const before = await h.ev(RSD_HUB_TAB).catch(() => null);
        if (canvasError == null) await h.ev(`${RSD_BUILD_BTN}.click()`);
        // the attach starts the lead before it replies, and only its reply opens the run
        const opened =
            canvasError == null &&
            (await polishWaitFor(h, `(async () => (await ${RSD_HUB_TAB}) === ${JSON.stringify(`run:${build.runId}`)})()`, RSD_ATTACH_WAIT_MS));
        const surface5 = await h.activeSurfaceLabel();
        const launcher5 = await h.ev(`!!${NEW_RUN}`);
        await h.shot("cdp-shots/run-sheet-designing-5-build-this.png");
        const built = await rsdRun(h, ctx, build.runId);
        rec(
            "5. Build this… in the mock-up session's canvas pane attaches: no New run window opens, the run leaves Designing with the board as its prototype, and its tab opens in Hub's pane",
            opened &&
                surface5 === SURFACE_LABEL.jarvis &&
                !launcher5 &&
                built?.design == null &&
                built?.designsession === build.blockId &&
                built?.prototype === board,
            {
                canvasError,
                before,
                opened,
                surface: surface5,
                launcher: launcher5,
                board,
                run: built && { status: built.status, design: built.design, designsession: built.designsession, prototype: built.prototype },
            }
        );
        return steps;
    },
    async teardown(h, ctx) {
        const step = async (what, fn) => {
            try {
                await fn();
            } catch (e) {
                console.error(`run-sheet-designing teardown: ${what} failed: ${e?.message ?? e}`);
            }
        };
        await step("close the New run window", () => h.ev(`${NEW_RUN} ? (${PEEKS_ESC}, true) : false`));
        await step("restore AgentPromptCommand", () => lookEval(h, RSD_RESTORE));
        // a cancel leaves a design session's tab alone, and the lead's is one of the run's workers
        ctx.runId = ctx.brainstorm?.runId;
        await teardownFixtureRun(h, ctx, "run-sheet-designing", {
            what: "cancel the canvas run, close the session tabs and delete the project",
            fn: async () => {
                // Build this… started this run's lead
                if (ctx.build) await step("cancel the built run", () => h.rpc("cancelrun", { channelid: ctx.channelId, runid: ctx.build.runId }));
                for (const s of [ctx.brainstorm, ctx.build]) {
                    if (s) await step(`close session tab ${s.tabId}`, () => waveService(h, "workspace", "CloseTab", [s.workspaceId, s.tabId, false]));
                }
                if (ctx.project) await step("delete the project", () => h.rpc("deleteproject", { name: ctx.project }));
            },
        });
    },
};

