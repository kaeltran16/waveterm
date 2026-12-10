// Scenario `pane-side`: the marked keyboard side on the three hosts of the workspace pane (Task 3 of
// docs/superpowers/plans/2026-12-10-hotkey-pane-keymap.md; spec 2026-12-10-hotkey-rethink-design.md, "Which side has
// the keys"). A 2px accent bar (data-side-marker) tops the side holding the keyboard, and each host's row names it
// (data-keyboard-side): the Agent surface's Rendered row, the Cockpit zoom's body and Hub's index-and-pane row.
//
// The roster is a fixture of two claude agents backed by real tabs with no controller: A idle, whose reply cites a
// temp file (a transcript link that opens a File tab), and B working, so it sits on the Cockpit grid for the zoom. A
// deferred orchestrator run gives Hub's index a row for Enter. Clicks are CDP mouse events, so the sides see a real
// pointerdown; keys are keydown events dispatched from page JS, since CDP key events often never reach the WebView.

import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
    agentPage,
    assistantText,
    closeTabs,
    makeTab,
    pinDefaultView,
    restoreDefaultView,
    restoreRoster,
    setRoster,
    userText,
    writeTranscript,
} from "./agent-page-fixtures.mjs";
import { MODELS_VIEWPORT, RUN_SHEET_POLISH_TASKS, polishNap, polishWaitFor, teardownFixtureRun } from "./scenarios-shared.mjs";

const NAME = "pane-side";
const SHOT = (n, what) => `cdp-shots/${NAME}-${n}-${what}.png`;
const WAIT_MS = 10_000;
// past the pane's macro reveal and the marker's micro fade, so a read after it sees the settled sides
const SETTLE_MS = 700;
// Hub's index rows j walks before giving up on reaching the fixture run's
const MAX_J = 40;
const DOCS_TAB = { kind: "docs", selected: null };
const CITED = "notes.md";

// each host's row: the element carrying data-keyboard-side, scoped so the off-screen Agent surface never answers
const HOST = {
    agent: `document.querySelector("[data-cockpit-surface-wrap] [data-keyboard-side]")`,
    zoom: `document.querySelector("[data-cockpit-zoom-center]")?.parentElement`,
    hub: `document.querySelector('[data-jarvis-region="brief"] [data-keyboard-side]')`,
};

// the row's side and every marker drawn in it, with where each sits: the side it tops and its painted opacity
const sidesOf = (h, host) =>
    agentPage(
        h,
        `const row = ${HOST[host]};
        if (row == null) return null;
        const pane = row.querySelector('aside[aria-label="Workspace"]');
        return {
            side: row.dataset.keyboardSide ?? null,
            shape: pane?.dataset.workspacePane ?? null,
            markers: [...row.querySelectorAll("[data-side-marker]")].map((m) => {
                const r = m.getBoundingClientRect();
                const top = m.parentElement.getBoundingClientRect().top;
                return {
                    side: m.dataset.sideMarker,
                    inPane: pane?.contains(m) ?? false,
                    height: Math.round(r.height),
                    width: Math.round(r.width),
                    atTop: Math.abs(r.top - top) < 1,
                    opacity: Number(getComputedStyle(m).opacity),
                };
            }),
        };`
    );

// exactly one marker, settled, along the top of the side named
const markedOn = (s, side) =>
    s != null &&
    s.side === side &&
    s.markers.length === 1 &&
    s.markers[0].side === side &&
    s.markers[0].inPane === (side === "pane") &&
    s.markers[0].height === 2 &&
    s.markers[0].width > 0 &&
    s.markers[0].atTop &&
    s.markers[0].opacity === 1;

const unmarked = (s, side) => s != null && s.side === side && s.markers.length === 0;

// the centre of the box the page expression names, or a point in it at fractions of its width and height
const pointIn = (h, expr, fx = 0.5, fy = 0.5) =>
    h.ev(`(() => {
        const r = (${expr})?.getBoundingClientRect();
        return r && r.width > 0 ? { x: r.x + r.width * ${fx}, y: r.y + r.height * ${fy} } : null;
    })()`);

async function clickAt(h, at) {
    if (at == null) throw new Error("nothing to click");
    await h.cdp("Input.dispatchMouseEvent", { type: "mouseMoved", x: at.x, y: at.y });
    await h.cdp("Input.dispatchMouseEvent", { type: "mousePressed", x: at.x, y: at.y, button: "left", clickCount: 1 });
    await h.cdp("Input.dispatchMouseEvent", { type: "mouseReleased", x: at.x, y: at.y, button: "left", clickCount: 1 });
    await polishNap(SETTLE_MS);
}

const click = async (h, expr, fx, fy) => clickAt(h, await pointIn(h, expr, fx, fy));

// a blank stretch of the pane: its tab strip's far end, past the tabs and short of the strip's own buttons
const paneBlank = (row) => `${row}?.querySelector('aside[aria-label="Workspace"] [role="tablist"]')`;
const PANE_BLANK_X = 0.97;

async function press(h, key) {
    await agentPage(
        h,
        `(document.activeElement ?? document.body).dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, cancelable: true, key: ${JSON.stringify(key)} }));
        return true;`
    );
    await polishNap(SETTLE_MS);
}

const store = (h, body) =>
    agentPage(
        h,
        `const W = await mod("app/view/agents/workspacestore.ts");
        const ws = (id) => globalStore.get(W.workspaceAtom(id));
        const tabKey = (t) => (t.kind === "run" ? "run:" + t.runId : t.kind === "file" ? "file:" + t.path : t.kind);
        const clear = (id) => { for (const t of [...ws(id).tabs]) W.closeWorkspaceTab(id, tabKey(t)); };
        ${body}`
    );

const focusAgent = (h, id) =>
    agentPage(
        h,
        `const model = agentsModel();
        globalStore.set(model.focusIdAtom, ${JSON.stringify(id)});
        globalStore.set(model.surfaceAtom, "agent");
        return true;`
    );

const waitFor = (h, expr) => polishWaitFor(h, expr, WAIT_MS);

const rosterAgent = (id, blockId, name, transcriptPath, over) => ({
    id,
    name,
    project: "fx-pane-side",
    task: "pane side fixture",
    state: "idle",
    agent: "claude",
    model: "claude-opus-5-5",
    blockId,
    transcriptPath,
    ...over,
});

async function arrange(h) {
    const tag = Date.now().toString(36);
    const ctx = { tabIds: [], dir: mkdtempSync(join(tmpdir(), "verify-pane-side-")), cwd: mkdtempSync(join(tmpdir(), "verify-pane-side-run-")) };
    // a throw past this point still returns ctx, so teardown removes whatever was already made
    try {
        await h.cdp("Emulation.setDeviceMetricsOverride", MODELS_VIEWPORT);
        const wslist = await h.rpc("workspacelist", null);
        const ch = await h.rpc("createchannel", { name: "verify-pane-side", projectpath: ctx.cwd });
        ctx.channelId = ch.oid;
        const created = await h.rpc("createrun", {
            channelid: ctx.channelId,
            workspaceid: wslist[0].workspacedata.oid,
            goal: "verify pane-side: do nothing, make no file changes, stop immediately",
            runtime: "claude",
            mode: "orchestrator",
            deferstart: true,
        });
        ctx.runId = created.run.id;
        await h.rpc("dagsubmit", { channelid: ctx.channelId, runid: ctx.runId, title: "verify pane-side", parallelism: 1, tasks: RUN_SHEET_POLISH_TASKS });
        // the Brief reads a boot-primed snapshot, and the pane's tabs live in memory: a reload starts both fresh
        await h.reload();
        const cited = join(ctx.dir, CITED).replace(/\\/g, "/");
        writeFileSync(cited, "# pane side\n\nThe cited file.\n");
        const path = (n, reply) => writeTranscript(join(ctx.dir, "transcripts"), `pane-side-${n}-${tag}`, [userText(`Where are the ${n} notes?`), assistantText(reply)]);
        await h.goto("agent");
        await pinDefaultView(h, "rendered");
        const a = await makeTab(h, ctx, { label: `pane-side-a-${tag}`, blockMeta: { view: "term", controller: null } });
        const b = await makeTab(h, ctx, { label: `pane-side-b-${tag}`, blockMeta: { view: "term", controller: null } });
        Object.assign(ctx, { aId: a.tabId, bId: b.tabId });
        await setRoster(h, [
            rosterAgent(a.tabId, a.blockId, `pane-side-a-${tag}`, path("a", `They live in \`${cited}:1\`.`)),
            // working, so it starts on the Cockpit grid rather than in its Idle line
            rosterAgent(b.tabId, b.blockId, `pane-side-b-${tag}`, path("b", "Nothing to cite."), { state: "working", activeMs: 60_000 }),
        ]);
        await focusAgent(h, ctx.bId);
        if (!(await waitFor(h, `document.querySelector("[data-cockpit-surface-wrap] [data-rendered-composer]") != null`))) {
            throw new Error("agent B never showed the Rendered view");
        }
    } catch (err) {
        ctx.arrangeError = String(err?.message ?? err);
    }
    return ctx;
}

async function assert(h, ctx) {
    const steps = [];
    const rec = (step, ok, detail) => steps.push({ step, ok, detail: typeof detail === "string" ? detail : JSON.stringify(detail) });
    if (ctx.arrangeError != null) {
        rec(`${NAME}: arrange`, false, ctx.arrangeError);
        return steps;
    }
    // one throwing step is one FAIL, not the end of the run
    const step = async (name, fn) => {
        try {
            const [ok, detail] = await fn();
            rec(name, ok, detail);
        } catch (err) {
            rec(name, false, `threw: ${err?.message ?? err}`);
        }
    };
    const A = JSON.stringify(ctx.aId);
    const B = JSON.stringify(ctx.bId);
    const agentPane = `${HOST.agent}?.querySelector('aside[aria-label="Workspace"]')`;
    const transcript = `document.querySelector("[data-cockpit-surface-wrap] [data-agent-center] [data-rendered-view]")`;
    // a change of shape tweens the pane's width, moving its buttons: a click waits for it to settle
    const paneShows = async (shape) => {
        const shown = await waitFor(h, `${agentPane}?.dataset.workspacePane === ${JSON.stringify(shape)}`);
        await polishNap(SETTLE_MS);
        return shown;
    };

    await step("Agent: the marker sits on the transcript on arrival; a click in the pane moves it to the pane, a click in the transcript moves it back", async () => {
        // the tab joins while B is shown, so nothing has given A's pane the keyboard
        await store(h, `W.pushWorkspaceTab(${A}, ${JSON.stringify(DOCS_TAB)}); return true;`);
        await focusAgent(h, ctx.aId);
        await paneShows("open");
        const arrival = await sidesOf(h, "agent");
        await click(h, paneBlank(HOST.agent), PANE_BLANK_X);
        const pane = await sidesOf(h, "agent");
        await h.shot(SHOT(1, "agent-pane"));
        // a blank stretch of the feed, above the reply and the box
        await click(h, transcript, 0.5, 0.45);
        const back = await sidesOf(h, "agent");
        await h.shot(SHOT(1, "agent-transcript"));
        return [markedOn(arrival, "left") && markedOn(pane, "pane") && markedOn(back, "left"), { arrival, pane, back }];
    });

    await step("Agent: a transcript link that opens a tab moves the marker to the pane; collapsing the pane, then closing its last tab, return it to the transcript", async () => {
        await store(h, `clear(${A}); return true;`);
        await waitFor(h, `${agentPane} == null`);
        const link = `document.querySelector("[data-cockpit-surface-wrap] [data-rendered-view] [data-file-link]")`;
        if (!(await waitFor(h, `${link} != null`))) throw new Error("the reply's file link never rendered");
        await click(h, link);
        const opened = (await paneShows("open")) && (await store(h, `return ws(${A}).tabs.map((t) => t.kind).join();`));
        const linked = await sidesOf(h, "agent");
        await h.shot(SHOT(2, "link-opens"));
        await click(h, `${agentPane}?.querySelector("[data-workspace-collapse]")`);
        await paneShows("strip");
        const collapsed = await sidesOf(h, "agent");
        await h.shot(SHOT(2, "collapsed"));
        await click(h, `${agentPane}?.querySelector("[data-workspace-strip]")`);
        await paneShows("open");
        const restored = await sidesOf(h, "agent");
        await click(h, `${agentPane}?.querySelector("[data-workspace-tab-close]")`);
        await waitFor(h, `${agentPane} == null`);
        await polishNap(SETTLE_MS);
        const closed = await sidesOf(h, "agent");
        await h.shot(SHOT(2, "closed"));
        const ok =
            opened === "file" &&
            markedOn(linked, "pane") &&
            unmarked(collapsed, "left") &&
            markedOn(restored, "pane") &&
            unmarked(closed, "left");
        return [ok, { opened, linked, collapsed, restored, closed }];
    });

    await step("Agent: no marker with the pane collapsed or absent; an expanded pane is marked", async () => {
        const absent = await sidesOf(h, "agent");
        await store(h, `W.pushWorkspaceTab(${A}, ${JSON.stringify(DOCS_TAB)}); W.setWorkspaceCollapsed(${A}, true); return true;`);
        await paneShows("strip");
        const collapsed = await sidesOf(h, "agent");
        await store(h, `W.setWorkspaceCollapsed(${A}, false); return true;`);
        await paneShows("open");
        await click(h, `${agentPane}?.querySelector("[data-workspace-expand]")`);
        await paneShows("expanded");
        const expanded = await sidesOf(h, "agent");
        await h.shot(SHOT(3, "expanded"));
        await store(h, `W.setWorkspaceExpanded(${A}, false); W.setKeyboardSide(null); return true;`);
        await paneShows("open");
        const ok = unmarked(absent, "left") && absent.shape == null && unmarked(collapsed, "left") && markedOn(expanded, "pane");
        return [ok, { absent, collapsed, expanded }];
    });

    await step("Agent: i from the pane side puts the caret in the box and the marker on the transcript", async () => {
        await click(h, paneBlank(HOST.agent), PANE_BLANK_X);
        const pane = await sidesOf(h, "agent");
        await press(h, "i");
        const caret = await h.ev(`document.activeElement?.matches("[data-cockpit-surface-wrap] [data-rendered-composer] textarea") ?? false`);
        const after = await sidesOf(h, "agent");
        await h.shot(SHOT(4, "insert"));
        // leave the box, so the next step's keys reach the surface
        await h.ev(`document.activeElement?.blur?.()`);
        return [markedOn(pane, "pane") && caret && markedOn(after, "left"), { pane, caret, after }];
    });

    await step("Cockpit zoom: a click in the pane moves the marker there and a click in the transcript moves it back", async () => {
        await store(
            h,
            `W.pushWorkspaceTab(${B}, ${JSON.stringify(DOCS_TAB)});
            const { cockpitZoomAtom } = await mod("app/view/agents/cockpitsessionstore.ts");
            globalStore.set(agentsModel().surfaceAtom, "cockpit");
            await until(() => document.querySelector("[data-cockpit-stop]") != null, ${WAIT_MS});
            globalStore.set(cockpitZoomAtom, ${B});
            return true;`
        );
        const zoomPane = `${HOST.zoom}?.querySelector('aside[aria-label="Workspace"]')`;
        if (!(await waitFor(h, `${zoomPane}?.dataset.workspacePane === "open"`))) throw new Error("the zoom never drew B's pane");
        await polishNap(SETTLE_MS);
        const zoomed = await sidesOf(h, "zoom");
        await click(h, paneBlank(HOST.zoom), PANE_BLANK_X);
        const pane = await sidesOf(h, "zoom");
        await h.shot(SHOT(5, "zoom-pane"));
        await click(h, `document.querySelector("[data-cockpit-zoom-center] [data-rendered-view]")`, 0.5, 0.45);
        const back = await sidesOf(h, "zoom");
        await h.shot(SHOT(5, "zoom-transcript"));
        return [markedOn(zoomed, "left") && markedOn(pane, "pane") && markedOn(back, "left"), { zoomed, pane, back }];
    });

    await step("Hub: a click in the pane marks the pane; Enter on an index row opens its tab and the marker stays on the index", async () => {
        await store(
            h,
            `const { cockpitZoomAtom } = await mod("app/view/agents/cockpitsessionstore.ts");
            globalStore.set(cockpitZoomAtom, null);
            return true;`
        );
        await h.goto("jarvis");
        const hubPane = `${HOST.hub}?.querySelector('aside[aria-label="Workspace"]')`;
        if (!(await waitFor(h, `${hubPane}?.dataset.workspacePane === "open"`))) throw new Error("Hub never drew its pane");
        const runRow = `[...document.querySelectorAll('[data-jarvis-brief-row="session"]')].find((r) => r.textContent.includes("verify pane-side"))`;
        if (!(await waitFor(h, `(${runRow}) != null`))) throw new Error("the fixture run's row never showed on Hub");
        await click(h, paneBlank(HOST.hub), PANE_BLANK_X);
        const pane = await sidesOf(h, "hub");
        await h.shot(SHOT(6, "hub-pane"));
        // the index's left padding: no row, but the index's side
        await click(h, `document.querySelector("[data-jarvis-brief-scroll]")`, 0.005, 0.5);
        const index = await sidesOf(h, "hub");
        const cursorOnRun = `document.querySelector('[data-jarvis-brief-cursor="true"]')?.textContent.includes("verify pane-side") ?? false`;
        for (let i = 0; i < MAX_J && !(await h.ev(cursorOnRun)); i++) {
            await agentPage(h, `document.body.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, cancelable: true, key: "j" })); await nap(80); return true;`);
        }
        const onRow = await h.ev(cursorOnRun);
        await agentPage(h, `document.body.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, cancelable: true, key: "Enter" })); return true;`);
        const runKey = JSON.stringify(`run:${ctx.runId}`);
        const opened = await waitFor(h, `${hubPane}?.querySelector('[data-workspace-tab=${runKey}] [role="tab"]')?.getAttribute("aria-selected") === "true"`);
        await polishNap(SETTLE_MS);
        const entered = await sidesOf(h, "hub");
        await h.shot(SHOT(6, "hub-enter"));
        return [markedOn(pane, "pane") && markedOn(index, "left") && onRow && opened && markedOn(entered, "left"), { pane, index, onRow, opened, entered }];
    });

    return steps;
}

async function teardown(h, ctx) {
    const step = async (what, fn) => {
        try {
            await fn();
        } catch (e) {
            console.error(`${NAME} teardown: ${what} failed: ${e?.message ?? e}`);
        }
    };
    await step("clear the panes and the side", () =>
        store(
            h,
            `for (const id of ${JSON.stringify([ctx.aId, ctx.bId, "hub"].filter(Boolean))}) clear(id);
            const { cockpitZoomAtom } = await mod("app/view/agents/cockpitsessionstore.ts");
            globalStore.set(cockpitZoomAtom, null);
            W.setKeyboardSide(null);
            return true;`
        )
    );
    await step("restore the roster", () => restoreRoster(h));
    await step("close the tabs", () => closeTabs(h, ctx));
    await step("restore the default view", () => restoreDefaultView(h));
    await step("restore the viewport", () => h.cdp("Emulation.setDeviceMetricsOverride", MODELS_VIEWPORT));
    // cancels the run, deletes the channel, reloads and removes ctx.cwd
    await teardownFixtureRun(h, ctx, NAME);
    rmSync(ctx.dir, { recursive: true, force: true });
}

export const paneSide = { name: NAME, surface: "agent", arrange, assert, teardown };
