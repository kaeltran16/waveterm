// hub-pane: Hub's workspace pane (Task 5 of docs/superpowers/plans/2026-12-04-conductor-dashboard.md; spec
// 2026-12-04-conductor-dashboard-design.md). Boards HubRest, HubRun, HubNarrow.
//
// A real channel with a deferred orchestrator run and its DAG (so the run's row is on Hub and its Settings view has
// a dag), a second channel with no run (its launcher), and a record seeded into the page's caches: no RPC makes a
// record, and the router only checks the list holds it.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { lookEval, MODELS_VIEWPORT, RUN_SHEET_POLISH_TASKS, teardownFixtureRun } from "./scenarios-shared.mjs";

const NARROW_VIEWPORT = { ...MODELS_VIEWPORT, width: 960 };
const RECORD_ID = "verify-hub-pane-record";
const RECORD_DETAIL = {
    id: RECORD_ID,
    ticket: "",
    objective: "verify hub-pane: a record opened as a tab",
    acceptance: [],
    confidence: "",
    status: "active",
    created: 0,
    updated: 0,
    state: "",
    blockers: [],
    refs: [],
    notes: "",
    decisions: [],
};

// the pane as drawn: its shape, its tabs in order and the shown one, read off the DOM and the store
const PANE_LIB = `
    const { globalStore } = await mod("app/store/jotaiStore.ts");
    const { workspaceAtom } = await mod("app/view/agents/workspacestore.ts");
    const pane = () => document.querySelector("[data-workspace-pane]");
    const tabs = () => [...(pane()?.querySelectorAll("[data-workspace-tab]") ?? [])];
    const tabEl = (key) => pane()?.querySelector('[data-workspace-tab="' + key + '"]');
    const shown = () => tabs().find((t) => t.querySelector('[role="tab"]')?.getAttribute("aria-selected") === "true")?.dataset.workspaceTab ?? null;
    const store = () => globalStore.get(workspaceAtom("hub"));
    const read = () => ({
        shape: pane()?.dataset.workspacePane ?? null,
        tabs: tabs().map((t) => t.dataset.workspaceTab),
        shown: shown(),
        active: store().active,
        stripTabs: [...(pane()?.querySelectorAll("[data-workspace-strip-tab]") ?? [])].map((t) => t.dataset.workspaceStripTab),
        surface: document.querySelector('[data-jarvis-region="brief"]') != null,
    });
    const press = async (key) => {
        document.body.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, cancelable: true, key }));
        await nap(400);
    };
`;

const openAddress = (h, address) =>
    lookEval(h, `
        await until(() => typeof window.__openAddress === "function", 5000);
        return await window.__openAddress(${JSON.stringify(address)});
    `);

async function restStep(h) {
    const got = await lookEval(h, `${PANE_LIB}
        await until(() => tabEl("history") != null, 8000);
        await until(() => document.querySelector("[data-jarvis-behind-line]") != null, 8000);
        await nap(600);
        const history = document.querySelector('[data-jarvis-behind="history"]');
        return {
            ...read(),
            close: tabEl("history")?.querySelector("[data-workspace-tab-close]") != null,
            body: pane()?.querySelector('[data-workspace-history] [aria-label="Behind you"]') != null,
            pressed: history?.getAttribute("aria-pressed"),
        };
    `);
    await h.shot("cdp-shots/hub-pane-1-rest.png");
    return {
        step: "rest: History is the pane's only tab, shown, with no close; Behind you's History reads pressed (HubRest)",
        ok:
            got.shape === "open" &&
            got.tabs.join() === "history" &&
            got.shown === "history" &&
            !got.close &&
            got.body &&
            got.pressed === "true",
        detail: JSON.stringify(got),
    };
}

async function runSettingsStep(h, ctx) {
    const key = `run:${ctx.runId}`;
    const got = await lookEval(h, `${PANE_LIB}
        const row = () => [...document.querySelectorAll('[data-jarvis-brief-row="session"]')]
            .find((r) => r.querySelector('[data-run-oid="${ctx.runId}"]') != null || flat(r).includes("verify hub-pane"));
        await until(() => row() != null, 10000);
        row()?.click();
        const opened = await until(() => tabEl(${JSON.stringify(key)}) != null && shown() === ${JSON.stringify(key)}, 8000);
        await nap(500);
        const settings = [...(pane()?.querySelectorAll('[aria-label="Run views"] [role="tab"]') ?? [])].find((b) => flat(b) === "Settings");
        settings?.click();
        const view = await until(() => pane()?.querySelector("[data-workspace-run-settings]") != null, 6000);
        await nap(400);
        // a second open of the same run, from the palette's address, activates its tab rather than adding one
        await window.__openAddress(${JSON.stringify(key)});
        await nap(400);
        return {
            ...read(),
            rowFound: row() != null,
            opened,
            view,
            runTabs: tabs().filter((t) => t.dataset.workspaceTab === ${JSON.stringify(key)}).length,
        };
    `);
    await h.shot("cdp-shots/hub-pane-2-run-settings.png");
    return {
        step: "run-settings: a run row opens its tab in Hub's pane and its Settings view shows; a second open keeps one tab (HubRun)",
        ok:
            got.rowFound &&
            got.opened &&
            got.view &&
            got.runTabs === 1 &&
            got.tabs[0] === "history" &&
            got.active === key &&
            got.surface,
        detail: JSON.stringify(got),
    };
}

async function launcherStep(h, ctx) {
    const key = `launcher:${ctx.emptyChannelId}`;
    await h.goto("cockpit");
    const opened = await openAddress(h, `channel:${ctx.emptyChannelId}`);
    const got = await lookEval(h, `${PANE_LIB}
        await until(() => pane()?.querySelector('[data-workspace-launcher="${ctx.emptyChannelId}"]') != null, 8000);
        await nap(500);
        return {
            ...read(),
            launcher: pane()?.querySelector('[data-workspace-launcher="${ctx.emptyChannelId}"] [data-jarvis-launch-goal]') != null,
        };
    `);
    await h.shot("cdp-shots/hub-pane-3-launcher.png");
    return {
        step: "launcher: a project with no run opens its launcher tab in place of the run's and lands on Hub",
        ok:
            opened?.ok === true &&
            got.surface &&
            got.tabs.join() === ["history", key].join() &&
            got.active === key &&
            got.shown === key &&
            got.launcher,
        detail: JSON.stringify({ opened, got }),
    };
}

async function recordStep(h) {
    const key = `record:${RECORD_ID}`;
    await lookEval(h, `
        const { globalStore } = await mod("app/store/jotaiStore.ts");
        const { taskListAtom } = await mod("app/view/jarvis/tasksstore.ts");
        const { recordDetailAtom } = await mod("app/view/jarvis/jarvissubjectstore.ts");
        const { heldRecordLoads } = await mod("app/view/jarvis/briefpeekview.tsx");
        heldRecordLoads.add(${JSON.stringify(RECORD_ID)});
        globalStore.set(taskListAtom, [...(globalStore.get(taskListAtom) ?? []), { id: ${JSON.stringify(RECORD_ID)} }]);
        globalStore.set(recordDetailAtom, { ...globalStore.get(recordDetailAtom), [${JSON.stringify(RECORD_ID)}]: ${JSON.stringify(RECORD_DETAIL)} });
    `);
    await h.goto("cockpit");
    const opened = await openAddress(h, `task:${RECORD_ID}`);
    const got = await lookEval(h, `${PANE_LIB}
        await until(() => pane()?.querySelector('[data-jarvis-peek-record="${RECORD_ID}"]') != null, 8000);
        await nap(500);
        return { ...read(), record: pane()?.querySelector('[data-jarvis-peek-record="${RECORD_ID}"]') != null };
    `);
    await h.shot("cdp-shots/hub-pane-4-record.png");
    return {
        step: "record: a record address opens its tab in place of the launcher's and lands on Hub",
        ok:
            opened?.ok === true &&
            got.surface &&
            got.tabs.join() === ["history", key].join() &&
            got.active === key &&
            got.shown === key &&
            got.record,
        detail: JSON.stringify({ opened, got }),
    };
}

async function narrowStep(h, ctx) {
    await h.cdp("Emulation.setDeviceMetricsOverride", NARROW_VIEWPORT);
    const strip = await lookEval(h, `${PANE_LIB}
        await until(() => pane()?.dataset.workspacePane === "strip", 5000);
        await nap(600);
        return { window: window.innerWidth, ...read() };
    `);
    await h.shot("cdp-shots/hub-pane-5-narrow-strip.png");
    const expanded = await lookEval(h, `${PANE_LIB}
        const row = [...document.querySelectorAll('[data-jarvis-brief-row="session"]')].find((r) => flat(r).includes("verify hub-pane"));
        row?.click();
        await until(() => pane()?.dataset.workspacePane === "expanded", 5000);
        await nap(600);
        const r = pane()?.getBoundingClientRect();
        const scroll = document.querySelector("[data-jarvis-brief-scroll]");
        return { ...read(), left: Math.round(r?.left ?? -1), indexHidden: scroll != null && getComputedStyle(scroll).visibility === "hidden" };
    `);
    await h.shot("cdp-shots/hub-pane-6-narrow-expanded.png");
    return {
        step: "narrow: at 960px the pane is its strip with an icon per tab; opening a row expands it over the index (HubNarrow)",
        ok:
            strip.window === NARROW_VIEWPORT.width &&
            strip.shape === "strip" &&
            strip.stripTabs.join() === ["history", `record:${RECORD_ID}`].join() &&
            expanded.shape === "expanded" &&
            expanded.active === `run:${ctx.runId}` &&
            expanded.indexHidden,
        detail: JSON.stringify({ strip, expanded }),
    };
}

async function keysStep(h, ctx) {
    await h.cdp("Emulation.setDeviceMetricsOverride", MODELS_VIEWPORT);
    const got = await lookEval(h, `${PANE_LIB}
        const { setWorkspaceExpanded } = await mod("app/view/agents/workspacestore.ts");
        setWorkspaceExpanded("hub", false);
        await until(() => pane()?.dataset.workspacePane === "open", 5000);
        document.activeElement?.blur?.();
        await nap(400);
        const before = read();
        await press("]");
        const next = read();
        await press("[");
        const prev = read();
        const closing = read().shown;
        await press("x");
        // the closed tab animates out of the row before it leaves the DOM
        await until(() => tabEl(closing) == null, 3000);
        const closed = read();
        return { before, next, prev, closed };
    `);
    await h.shot("cdp-shots/hub-pane-7-keys.png");
    const run = `run:${ctx.runId}`;
    return {
        step: "keys: ] steps to History, [ back to the run, x closes the run to History, all in Hub's pane",
        ok:
            got.before.tabs.join() === ["history", run].join() &&
            got.before.active === run &&
            got.next.active === "history" &&
            got.prev.active === run &&
            got.closed.tabs.join() === "history" &&
            got.closed.active === "history" &&
            got.closed.surface,
        detail: JSON.stringify(got),
    };
}

// the keyboard side is held in one atom: "hub" while Hub's pane has the keyboard, null while the index has it
async function sideStep(h) {
    const got = await lookEval(h, `${PANE_LIB}
        const { keyboardSideAtom } = await mod("app/view/agents/workspacestore.ts");
        const side = () => globalStore.get(keyboardSideAtom);
        await until(() => pane()?.dataset.workspacePane === "open", 5000);
        document.activeElement?.blur?.();
        await nap(400);
        const before = { ...read(), side: side() };
        await press("l");
        const onPane = { ...read(), side: side() };
        await press("h");
        const onIndex = { ...read(), side: side() };
        return { before, onPane, onIndex };
    `);
    await h.shot("cdp-shots/hub-pane-8-side.png");
    return {
        step: "h/l: l puts the keyboard on Hub's pane and h back on the index",
        ok:
            got.before.shape === "open" &&
            got.before.side === null &&
            got.onPane.side === "hub" &&
            got.onIndex.side === null &&
            got.onIndex.shape === "open" &&
            got.onIndex.surface,
        detail: JSON.stringify(got),
    };
}

const hubPane = {
    name: "hub-pane",
    surface: "jarvis",
    async arrange(h) {
        const cwd = mkdtempSync(join(tmpdir(), "verify-hub-pane-"));
        const emptyCwd = mkdtempSync(join(tmpdir(), "verify-hub-pane-empty-"));
        const ctx = { cwd, emptyCwd };
        try {
            const wslist = await h.rpc("workspacelist", null);
            const ch = await h.rpc("createchannel", { name: "verify-hub-pane", projectpath: cwd });
            ctx.channelId = ch.oid;
            const created = await h.rpc("createrun", {
                channelid: ctx.channelId,
                workspaceid: wslist[0].workspacedata.oid,
                goal: "verify hub-pane: do nothing, make no file changes, stop immediately",
                runtime: "claude",
                mode: "orchestrator",
                deferstart: true,
            });
            ctx.runId = created.run.id;
            await h.rpc("dagsubmit", {
                channelid: ctx.channelId,
                runid: ctx.runId,
                title: "verify hub-pane",
                parallelism: 1,
                tasks: RUN_SHEET_POLISH_TASKS,
            });
            const empty = await h.rpc("createchannel", { name: "verify-hub-pane-empty", projectpath: emptyCwd });
            ctx.emptyChannelId = empty.oid;
            // the Brief reads a boot-primed snapshot, and the pane's tabs live in memory: a reload starts both fresh
            await h.cdp("Emulation.setDeviceMetricsOverride", MODELS_VIEWPORT);
            await h.reload();
        } catch (e) {
            ctx.arrangeError = String(e?.message ?? e);
        }
        return ctx;
    },
    async assert(h, ctx) {
        if (ctx.arrangeError != null) {
            return [{ step: "arrange", ok: false, detail: ctx.arrangeError }];
        }
        const steps = [];
        steps.push(await restStep(h));
        steps.push(await runSettingsStep(h, ctx));
        steps.push(await launcherStep(h, ctx));
        steps.push(await recordStep(h));
        steps.push(await narrowStep(h, ctx));
        steps.push(await keysStep(h, ctx));
        steps.push(await sideStep(h));
        return steps;
    },
    async teardown(h, ctx) {
        await h.cdp("Emulation.setDeviceMetricsOverride", MODELS_VIEWPORT).catch(() => {});
        if (ctx.emptyChannelId) {
            await h.rpc("deletechannel", { channelid: ctx.emptyChannelId }).catch((e) => console.error(`hub-pane teardown: ${e}`));
        }
        await teardownFixtureRun(h, ctx, "hub-pane");
        rmSync(ctx.emptyCwd, { recursive: true, force: true });
    },
};

export const HUB_PANE_SCENARIOS = [hubPane];
