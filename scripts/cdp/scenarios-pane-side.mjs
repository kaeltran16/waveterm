// Scenario `pane-side`: the marked keyboard side on the three hosts of the workspace pane (Task 3 of
// docs/superpowers/plans/2026-12-10-hotkey-pane-keymap.md; spec 2026-12-10-hotkey-rethink-design.md, "Which side has
// the keys"). The side holding the keyboard is marked by what it draws: on the pane, its shown tab's highlight takes the
// accent (data-workspace-tab-indicator="keyed"); on the transcript, its cursor tick, which the pane side hides. Each
// host's row names the side (data-keyboard-side): the Agent surface's Rendered row, the Cockpit zoom's body and Hub's
// index-and-pane row. ← and → move the side as h and l do.
//
// The roster is a fixture of two claude agents backed by real tabs with no controller: A idle, whose reply cites a
// temp file (a transcript link that opens a File tab), and B working, so it sits on the Cockpit grid for the zoom. A
// deferred orchestrator run gives Hub's index a row for Enter. Clicks are CDP mouse events, so the sides see a real
// pointerdown; keys are keydown events dispatched from page JS, since CDP key events often never reach the WebView.
//
// Task 4's steps press the keys that read the side: h and l on each host, Esc on the Run graph, the zoom's Changes tab
// Shift+N (B works in a temp repo whose one edit its transcript makes), and a digit with A's permission prompt docked
// beside its Brainstorm tab (a brainstorm.json the roster attaches in that step). PgDn, PgUp, Home and End scroll the
// zoom's Changes tab (B's transcript also writes a new 85-line file), A's File tab on its cited file's editor, and a
// markdown File tab's preview, which scrolls as a note's reading view does.

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
    agentPage,
    assistantText,
    closeTabs,
    editCall,
    makeTab,
    pinDefaultView,
    restoreDefaultView,
    restoreRoster,
    setRoster,
    toolResult,
    toolUse,
    userText,
    writeTranscript,
} from "./agent-page-fixtures.mjs";
import { bsFastPoll } from "./scenarios-brainstorm.mjs";
import {
    BS_Q4,
    MODELS_VIEWPORT,
    RUN_SHEET_POLISH_TASKS,
    bsFile,
    bsParts,
    git,
    polishNap,
    polishWaitFor,
    teardownFixtureRun,
} from "./scenarios-shared.mjs";

const NAME = "pane-side";
const SHOT = (n, what) => `cdp-shots/${NAME}-${n}-${what}.png`;
const WAIT_MS = 10_000;
// past the pane's macro reveal and the tab highlight's colour change, so a read after it sees the settled sides
const SETTLE_MS = 700;
// Hub's index rows j walks before giving up on reaching the fixture run's
const MAX_J = 40;
const DOCS_TAB = { kind: "docs", selected: null };
// a code file taller than the File tab, so its editor has pages to scroll
const CITED = "pane.go";
const CITED_LINES = 200;
// a markdown file, which the File tab shows in preview: the scrolling Markdown a note's reading view draws too
const CITED_MD = "notes.md";
const MD_PARAS = 60;
// B's repo: one committed file its transcript then edits, so its Changes tab has one hunk to step to, and a new file
// its transcript writes, taller than the tab
const EDITED = "lag.txt";
const NEW_FILE = "stats.txt";
const NEW_LINES = 85;
// the run graph's task the steps open Focus on (RUN_SHEET_POLISH_TASKS)
const FOCUS_TASK = "t-2";
const graphTab = (runId) => ({ kind: "run", runId, view: "graph", graph: { mode: "focus", focus: FOCUS_TASK, trail: [] } });
// A's brainstorm, asking with four answers
const BS_TOPIC = "pane-side";
const ASKING = bsFile({ canvas: null, parts: bsParts({ intent: "yours", thresholds: "asked" }), question: BS_Q4 });
const PERMISSION = { file_path: "pkg/a.go", old_string: "var x = 1", new_string: "var x = 2" };

// each host's row: the element carrying data-keyboard-side, scoped so the off-screen Agent surface never answers
const HOST = {
    agent: `document.querySelector("[data-cockpit-surface-wrap] [data-keyboard-side]")`,
    zoom: `document.querySelector("[data-cockpit-zoom-center]")?.parentElement`,
    hub: `document.querySelector('[data-jarvis-region="brief"] [data-keyboard-side]')`,
};

// the row's side and its marks: whether the pane's shown tab is lit, and the transcript's cursor tick ("shown",
// "hidden", or "none" with no cursor drawn, as on Hub)
const sidesOf = (h, host) =>
    agentPage(
        h,
        `const row = ${HOST[host]};
        if (row == null) return null;
        const pane = row.querySelector('aside[aria-label="Workspace"]');
        const cursor = [...row.querySelectorAll("[data-transcript-cursor]")].find((c) => !pane?.contains(c));
        const tickOf = (el) => (el == null ? "none" : getComputedStyle(el, "::before").content !== "none" ? "shown" : "hidden");
        // a step row draws its tick on its head line, its first child
        const tick = cursor?.matches("[data-step]") ? tickOf(cursor.firstElementChild) : tickOf(cursor);
        return {
            side: row.dataset.keyboardSide ?? null,
            shape: pane?.dataset.workspacePane ?? null,
            keyed: pane?.querySelector("[data-workspace-tab-indicator]")?.dataset.workspaceTabIndicator === "keyed",
            tick,
        };`
    );

// the side named holds the keyboard and only it is marked: the pane lit and no tick, or the tick (when drawn) and the
// pane unlit
const markedOn = (s, side) =>
    s != null && s.side === side && (side === "pane" ? s.keyed && s.tick !== "shown" : !s.keyed && s.tick !== "hidden");

const unmarked = (s, side) => s != null && s.side === side && !s.keyed;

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

// from focus elsewhere: the host's container (the Agent surface's wrap, the Cockpit's surface) or, on Hub, the body
async function press(h, key, { from, shift = false } = {}) {
    await agentPage(
        h,
        `const from = ${JSON.stringify(from ?? null)};
        if (from === "body") document.activeElement?.blur?.();
        else if (from != null) document.querySelector(from)?.focus({ preventScroll: true });
        (document.activeElement ?? document.body).dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, cancelable: true, key: ${JSON.stringify(key)}, shiftKey: ${shift} }));
        return true;`
    );
    await polishNap(SETTLE_MS);
}

// the hosts' focusable containers, which hold no field: a key pressed from one reaches the keymap
const FROM = { agent: "[data-cockpit-surface-wrap]", zoom: "[data-cockpit-surface]", hub: "body" };

const store = (h, body) =>
    agentPage(
        h,
        `const W = await mod("app/view/agents/workspacestore.ts");
        const ws = (id) => globalStore.get(W.workspaceAtom(id));
        const tabKey = (t) => (t.kind === "run" ? "run:" + t.runId : t.kind === "file" ? "file:" + t.path : t.kind);
        const clear = (id) => { for (const t of [...ws(id).tabs]) W.closeWorkspaceTab(id, tabKey(t)); };
        ${body}`
    );

const zoomOn = (h, id) =>
    agentPage(
        h,
        `const { cockpitZoomAtom } = await mod("app/view/agents/cockpitsessionstore.ts");
        globalStore.set(agentsModel().surfaceAtom, "cockpit");
        await until(() => document.querySelector("[data-cockpit-stop]") != null, ${WAIT_MS});
        globalStore.set(cockpitZoomAtom, ${JSON.stringify(id)});
        return true;`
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
        writeFileSync(cited, ["package pane", ...Array.from({ length: CITED_LINES - 1 }, (_, i) => `// pane line ${i + 2}`)].join("\n") + "\n");
        ctx.cited = cited;
        ctx.citedMd = join(ctx.dir, CITED_MD).replace(/\\/g, "/");
        writeFileSync(ctx.citedMd, ["# pane side", ...Array.from({ length: MD_PARAS }, (_, i) => `Paragraph ${i + 1} of the notes.`)].join("\n\n") + "\n");
        const path = (n, reply, extra = []) =>
            writeTranscript(join(ctx.dir, "transcripts"), `pane-side-${n}-${tag}`, [userText(`Where are the ${n} notes?`), assistantText(reply), ...extra]);
        ctx.repo = join(ctx.dir, "repo");
        mkdirSync(ctx.repo);
        git(ctx.repo, "init", "-q", "--initial-branch=main");
        writeFileSync(join(ctx.repo, EDITED), "lag 5m\n");
        git(ctx.repo, "add", ".");
        git(ctx.repo, "commit", "-q", "-m", "seed");
        writeFileSync(join(ctx.repo, EDITED), "lag 15m\n");
        const newText = Array.from({ length: NEW_LINES }, (_, i) => `stats line ${i + 1}`).join("\n") + "\n";
        writeFileSync(join(ctx.repo, NEW_FILE), newText);
        const bEdit = [
            ...editCall("toolu_paneside", join(ctx.repo, EDITED), "lag 5m\n", "lag 15m\n", { cwd: ctx.repo }),
            toolUse("toolu_paneside_new", "Write", { file_path: join(ctx.repo, NEW_FILE), content: newText }, { cwd: ctx.repo }),
            toolResult("toolu_paneside_new", "ok", { cwd: ctx.repo }),
        ];
        await h.goto("agent");
        await pinDefaultView(h, "rendered");
        const a = await makeTab(h, ctx, { label: `pane-side-a-${tag}`, blockMeta: { view: "term", controller: null } });
        // the rail reads the block's cwd before the transcript's
        const b = await makeTab(h, ctx, { label: `pane-side-b-${tag}`, blockMeta: { view: "term", controller: null, "cmd:cwd": ctx.repo } });
        Object.assign(ctx, { aId: a.tabId, bId: b.tabId, aBlockId: a.blockId });
        ctx.roster = [
            rosterAgent(a.tabId, a.blockId, `pane-side-a-${tag}`, path("a", `They live in \`${cited}:1\`.`)),
            // working, so it starts on the Cockpit grid rather than in its Idle line
            rosterAgent(b.tabId, b.blockId, `pane-side-b-${tag}`, path("b", "Raised the lag threshold.", bEdit), { state: "working", activeMs: 60_000 }),
        ];
        await setRoster(h, ctx.roster);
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

    await step("Agent: the transcript is marked on arrival; a click in the pane moves it to the pane, a click in the transcript moves it back", async () => {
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

    await step("Agent: a transcript link that opens a tab moves the mark to the pane; collapsing the pane, then closing its last tab, return it to the transcript", async () => {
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

    await step("Agent: no lit tab with the pane collapsed or absent; an expanded pane is marked", async () => {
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

    await step("Agent: i from the pane side puts the caret in the box and the mark on the transcript", async () => {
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

    await step("Cockpit zoom: a click in the pane moves the mark there and a click in the transcript moves it back", async () => {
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

    await step("Hub: a click in the pane marks the pane; Enter on an index row opens its tab and the mark stays on the index", async () => {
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

    const zoomPane = `${HOST.zoom}?.querySelector('aside[aria-label="Workspace"]')`;
    const hubPane = `${HOST.hub}?.querySelector('aside[aria-label="Workspace"]')`;
    // the Run graph's drawn mode in a host's pane
    const graphMode = (pane) => h.ev(`${pane}?.querySelector("[data-workspace-run-graph]")?.dataset.graphMode ?? null`);

    await step("h/l move the marked side on the Agent surface, in the Cockpit zoom and on Hub; ← → do on the Agent surface", async () => {
        // Hub's pane holds the run's tab from the step before, B's the docs tab; A gets one back
        await store(h, `W.pushWorkspaceTab(${A}, ${JSON.stringify(DOCS_TAB)}); W.setKeyboardSide(null); return true;`);
        await focusAgent(h, ctx.aId);
        await paneShows("open");
        await press(h, "l", { from: FROM.agent });
        const agentL = await sidesOf(h, "agent");
        await h.shot(SHOT(7, "agent-l"));
        await press(h, "h", { from: FROM.agent });
        const agentH = await sidesOf(h, "agent");
        await press(h, "ArrowRight", { from: FROM.agent });
        const agentRight = await sidesOf(h, "agent");
        await press(h, "ArrowLeft", { from: FROM.agent });
        const agentLeft = await sidesOf(h, "agent");
        await zoomOn(h, ctx.bId);
        if (!(await waitFor(h, `${zoomPane}?.dataset.workspacePane === "open"`))) throw new Error("the zoom never drew B's pane");
        await polishNap(SETTLE_MS);
        await press(h, "l", { from: FROM.zoom });
        const zoomL = await sidesOf(h, "zoom");
        await h.shot(SHOT(7, "zoom-l"));
        await press(h, "h", { from: FROM.zoom });
        const zoomH = await sidesOf(h, "zoom");
        await zoomOn(h, null);
        await h.goto("jarvis");
        if (!(await waitFor(h, `${hubPane}?.dataset.workspacePane === "open"`))) throw new Error("Hub never drew its pane");
        await polishNap(SETTLE_MS);
        await press(h, "l", { from: FROM.hub });
        const hubL = await sidesOf(h, "hub");
        await h.shot(SHOT(7, "hub-l"));
        await press(h, "h", { from: FROM.hub });
        const hubH = await sidesOf(h, "hub");
        const ok =
            markedOn(agentL, "pane") &&
            markedOn(agentH, "left") &&
            markedOn(agentRight, "pane") &&
            markedOn(agentLeft, "left") &&
            markedOn(zoomL, "pane") &&
            markedOn(zoomH, "left") &&
            markedOn(hubL, "pane") &&
            markedOn(hubH, "left");
        return [ok, { agentL, agentH, agentRight, agentLeft, zoomL, zoomH, hubL, hubH }];
    });

    await step("Esc on the pane side: the Run graph goes from Focus to Lanes, the next Esc returns the keyboard to the transcript (Agent) and to the index (Hub)", async () => {
        const RUN = JSON.stringify(graphTab(ctx.runId));
        // a user open: the tab shows and the keyboard goes to A's pane
        await focusAgent(h, ctx.aId);
        await store(h, `W.openWorkspaceTab(${A}, ${RUN}); return true;`);
        await paneShows("open");
        const agentFocus = await graphMode(agentPane);
        await press(h, "Escape", { from: FROM.agent });
        const agentLanes = { mode: await graphMode(agentPane), sides: await sidesOf(h, "agent") };
        await h.shot(SHOT(8, "agent-lanes"));
        await press(h, "Escape", { from: FROM.agent });
        const agentBack = { surface: await store(h, `return globalStore.get(agentsModel().surfaceAtom);`), sides: await sidesOf(h, "agent") };
        await h.shot(SHOT(8, "agent-transcript"));
        await h.goto("jarvis");
        // Hub's pane already holds the run's tab, on Tasks: it shows again on the graph in Focus
        await store(
            h,
            `const J = await mod("app/view/jarvis/jarvisstore.ts");
            const tab = ${RUN};
            J.openHubTab(tab);
            W.updateWorkspaceTab("hub", tabKey(tab), { view: tab.view, graph: tab.graph });
            return true;`
        );
        await waitFor(h, `${hubPane}?.querySelector("[data-workspace-run-graph]")?.dataset.graphMode === "focus"`);
        await polishNap(SETTLE_MS);
        await press(h, "l", { from: FROM.hub });
        await press(h, "Escape", { from: FROM.hub });
        const hubLanes = { mode: await graphMode(hubPane), sides: await sidesOf(h, "hub") };
        await press(h, "Escape", { from: FROM.hub });
        const hubBack = { surface: await store(h, `return globalStore.get(agentsModel().surfaceAtom);`), sides: await sidesOf(h, "hub") };
        await h.shot(SHOT(8, "hub-index"));
        const ok =
            agentFocus === "focus" &&
            agentLanes.mode === "lanes" &&
            markedOn(agentLanes.sides, "pane") &&
            agentBack.surface === "agent" &&
            markedOn(agentBack.sides, "left") &&
            hubLanes.mode === "lanes" &&
            markedOn(hubLanes.sides, "pane") &&
            hubBack.surface === "jarvis" &&
            markedOn(hubBack.sides, "left");
        return [ok, { agentFocus, agentLanes, agentBack, hubLanes, hubBack }];
    });

    await step("Cockpit zoom: Shift+N steps the Changes tab's hunk with the keyboard on the pane, and does nothing on the transcript side", async () => {
        const at = () => store(h, `const S = await mod("app/view/agents/workspacechangesstore.ts"); return globalStore.get(S.changesAtAtom(${B}));`);
        await zoomOn(h, ctx.bId);
        // a user open: the keyboard goes to the zoom's pane
        await store(h, `W.openWorkspaceTab(${B}, { kind: "changes", selected: null }); return true;`);
        const counter = `${zoomPane}?.querySelector("[data-workspace-changes] [data-changes-counter]")`;
        if (!(await polishWaitFor(h, `(${counter}?.textContent ?? "").trim() !== ""`, 30_000))) throw new Error("the zoom's Changes tab never counted B's hunk");
        await polishNap(SETTLE_MS);
        const before = await at();
        const onPane = await sidesOf(h, "zoom");
        await press(h, "N", { from: FROM.zoom, shift: true });
        const stepped = await at();
        await h.shot(SHOT(9, "zoom-changes-pane"));
        await press(h, "h", { from: FROM.zoom });
        const onLeft = await sidesOf(h, "zoom");
        await press(h, "N", { from: FROM.zoom, shift: true });
        const held = await at();
        await h.shot(SHOT(9, "zoom-changes-left"));
        const ok = markedOn(onPane, "pane") && before === 0 && stepped === 1 && markedOn(onLeft, "left") && held === 1;
        return [ok, { before, stepped, held, onPane, onLeft }];
    });

    // the shown tab's scroller in a pane: its offset, largest offset and height, and whether the last element lastSel
    // names under it ends in view
    const scrollOf = (pane, sel, lastSel) =>
        h.ev(`(() => {
            const sc = ${pane}?.querySelector(${JSON.stringify(sel)});
            if (sc == null) return null;
            const box = sc.getBoundingClientRect();
            const r = [...sc.querySelectorAll(${JSON.stringify(lastSel)})].at(-1)?.getBoundingClientRect();
            const shown = r != null && r.bottom > box.top && r.bottom <= box.bottom + 1;
            return { top: Math.round(sc.scrollTop), max: sc.scrollHeight - sc.clientHeight, view: sc.clientHeight, shown };
        })()`);
    const scrollUntil = async (read, test) => {
        const end = Date.now() + WAIT_MS;
        let last = await read();
        while (!(last != null && test(last)) && Date.now() < end) {
            await polishNap(100);
            last = await read();
        }
        return { ok: last != null && test(last), ...last };
    };

    await step("Cockpit zoom: with the keyboard on the pane, PgDn and PgUp scroll the Changes tab a page, End reads the new 85-line file to its end, Home goes back to its top", async () => {
        const read = () => scrollOf(zoomPane, "[data-workspace-changes-scroll]", `[data-changes-file$=${JSON.stringify(NEW_FILE)}]`);
        await press(h, "l", { from: FROM.zoom });
        const onPane = await sidesOf(h, "zoom");
        // the step into the new file opens it
        await press(h, "N", { from: FROM.zoom, shift: true });
        const open = await waitFor(h, `[...(${zoomPane}?.querySelectorAll("[data-changes-file][data-changes-open]") ?? [])].some((f) => f.dataset.changesFile.endsWith(${JSON.stringify(NEW_FILE)}))`);
        await press(h, "Home", { from: FROM.zoom });
        const top = await scrollUntil(read, (s) => s.max > s.view && s.top === 0);
        await press(h, "PageDown", { from: FROM.zoom });
        const down = await scrollUntil(read, (s) => s.top > s.view / 2 && s.top <= s.view);
        await press(h, "PageUp", { from: FROM.zoom });
        const up = await scrollUntil(read, (s) => s.top === 0);
        await press(h, "End", { from: FROM.zoom });
        const end = await scrollUntil(read, (s) => s.top >= s.max - 2 && s.shown);
        await h.shot(SHOT(10, "zoom-changes-end"));
        await press(h, "h", { from: FROM.zoom });
        const ok = markedOn(onPane, "pane") && open && top.ok && down.ok && up.ok && end.ok;
        return [ok, { onPane, open, top, down: down.top, up: up.top, end }];
    });

    await step("Agent: with the keyboard on the pane, PgDn and PgUp scroll a File tab's editor a page, End shows its last line, Home its first", async () => {
        // the editor's whole line numbers inside its box
        const read = () =>
            h.ev(`(() => {
                const ed = ${agentPane}?.querySelector("[data-code-peek] .monaco-editor");
                if (ed == null) return null;
                const box = ed.getBoundingClientRect();
                const nums = [...ed.querySelectorAll(".line-numbers")]
                    .filter((n) => { const r = n.getBoundingClientRect(); return r.height > 0 && r.top >= box.top - 1 && r.bottom <= box.bottom + 1; })
                    .map((n) => Number(n.textContent))
                    .filter((n) => n > 0);
                return nums.length === 0 ? null : { first: Math.min(...nums), last: Math.max(...nums) };
            })()`);
        await zoomOn(h, null);
        await focusAgent(h, ctx.aId);
        // a user open: the tab shows and the keyboard goes to A's pane
        const FILE = JSON.stringify({ kind: "file", path: ctx.cited, line: 1 });
        await store(h, `W.openWorkspaceTab(${A}, ${FILE}); return true;`);
        await paneShows("open");
        const start = await scrollUntil(read, (s) => s.first === 1);
        const onPane = await sidesOf(h, "agent");
        await press(h, "PageDown", { from: FROM.agent });
        const down = await scrollUntil(read, (s) => s.first > start.last / 2);
        await press(h, "End", { from: FROM.agent });
        // the file's closing newline is a last, empty line
        const end = await scrollUntil(read, (s) => s.last >= CITED_LINES);
        await h.shot(SHOT(10, "agent-file-end"));
        await press(h, "PageUp", { from: FROM.agent });
        const up = await scrollUntil(read, (s) => s.first < end.first && s.last < end.last);
        await press(h, "Home", { from: FROM.agent });
        const home = await scrollUntil(read, (s) => s.first === 1);
        await store(h, `W.closeWorkspaceTab(${A}, ${JSON.stringify(`file:${ctx.cited}`)}); W.setKeyboardSide(null); return true;`);
        const ok = start.ok && markedOn(onPane, "pane") && down.ok && end.ok && up.ok && home.ok;
        return [ok, { start, onPane, down, end, up, home }];
    });

    await step("Agent: with the keyboard on the pane, PgDn, End and Home scroll a markdown File tab's preview, the Markdown a note's reading view draws", async () => {
        // overlayscrollbars' stylesheet is not loaded, so its host is what scrolls
        const read = () => scrollOf(agentPane, "[data-code-peek] [data-overlayscrollbars]", "p");
        const FILE = JSON.stringify({ kind: "file", path: ctx.citedMd, line: null });
        await store(h, `W.openWorkspaceTab(${A}, ${FILE}); return true;`);
        await paneShows("open");
        const start = await scrollUntil(read, (s) => s.max > s.view && s.top === 0);
        const onPane = await sidesOf(h, "agent");
        await press(h, "PageDown", { from: FROM.agent });
        const down = await scrollUntil(read, (s) => s.top > s.view / 2 && s.top <= s.view);
        await press(h, "End", { from: FROM.agent });
        const end = await scrollUntil(read, (s) => s.top >= s.max - 2);
        await h.shot(SHOT(10, "agent-markdown-end"));
        await press(h, "Home", { from: FROM.agent });
        const home = await scrollUntil(read, (s) => s.top === 0);
        await store(h, `W.closeWorkspaceTab(${A}, ${JSON.stringify(`file:${ctx.citedMd}`)}); W.setKeyboardSide(null); return true;`);
        const ok = start.ok && markedOn(onPane, "pane") && down.ok && end.ok && home.ok;
        return [ok, { start, onPane, down: down.top, end, home: home.top }];
    });

    await step("Hub: the Run tab's graph takes Esc back to Lanes on the pane side", async () => {
        await zoomOn(h, null);
        await h.goto("jarvis");
        await store(
            h,
            `W.updateWorkspaceTab("hub", ${JSON.stringify(`run:${ctx.runId}`)}, { graph: ${JSON.stringify(graphTab(ctx.runId).graph)} });
            return true;`
        );
        await waitFor(h, `${hubPane}?.querySelector("[data-workspace-run-graph]")?.dataset.graphMode === "focus"`);
        await polishNap(SETTLE_MS);
        const focus = await graphMode(hubPane);
        await press(h, "l", { from: FROM.hub });
        const onPane = await sidesOf(h, "hub");
        await press(h, "Escape", { from: FROM.hub });
        const lanes = await graphMode(hubPane);
        const after = await sidesOf(h, "hub");
        await h.shot(SHOT(10, "hub-graph-lanes"));
        const ok = focus === "focus" && markedOn(onPane, "pane") && lanes === "lanes" && markedOn(after, "pane");
        return [ok, { focus, onPane, lanes, after }];
    });

    await step("the docked permission prompt answers a digit only from the transcript side; on the pane side the digit picks the Brainstorm tab's answer", async () => {
        // A's brainstorm, attached as the roster's poller does, asking with four answers
        ctx.bsFile = join(ctx.dir, "bs", ".superpowers", "brainstorm", BS_TOPIC, "brainstorm.json");
        mkdirSync(join(ctx.bsFile, ".."), { recursive: true });
        writeFileSync(ctx.bsFile, JSON.stringify(ASKING, null, 2));
        await setRoster(h, ctx.roster.map((r) => (r.id === ctx.aId ? { ...r, brainstormFile: ctx.bsFile } : r)));
        await bsFastPoll(h, true);
        ctx.fastPoll = true;
        const read = await agentPage(
            h,
            `const P = await mod("app/view/agents/brainstormpoller.ts");
            const S = await mod("app/view/agents/brainstormstore.ts");
            const model = agentsModel();
            const roster = [...globalStore.get(model.agentsAtom), ...globalStore.get(model.terminalsAtom)];
            const { attach } = P.reconcileBrainstorms(globalStore.get(S.brainstormsAtom), roster);
            for (const a of attach) if (a.agentId === ${A}) S.attachBrainstorm(a.agentId, a, Date.now());
            return until(() => S.getBrainstorm(${A})?.file?.question != null, 15000);`
        );
        if (!read) throw new Error("A's brainstorm.json was never read");
        await focusAgent(h, ctx.aId);
        await store(h, `W.openWorkspaceTab(${A}, { kind: "brainstorm" }); return true;`);
        await paneShows("open");
        await h.rpc("agentpermission", {
            oref: `block:${ctx.aBlockId}`,
            toolname: "Edit",
            toolinput: JSON.stringify(PERMISSION),
            toolkey: "fx-pane-side-edit",
            hassuggestions: true,
        });
        const band = `document.querySelector("[data-cockpit-surface-wrap] [data-agent-center] [data-permission-band]")`;
        if (!(await waitFor(h, `${band} != null`))) throw new Error("the permission prompt never docked");
        const answer = `${agentPane}?.querySelector('[data-brainstorm-pane] [data-brainstorm-option="0"]')`;
        if (!(await waitFor(h, `${answer} != null`))) throw new Error("the Brainstorm tab never drew its answers");
        const error = `${band}?.querySelector("[data-permission-error]") != null`;
        const onPane = await sidesOf(h, "agent");
        await press(h, "1", { from: FROM.agent });
        const paneDigit = await h.ev(`({ answer: document.activeElement === ${answer}, error: ${error} })`);
        await h.shot(SHOT(11, "digit-pane"));
        await press(h, "h");
        const onLeft = await sidesOf(h, "agent");
        await press(h, "1", { from: FROM.agent });
        const leftDigit = await h.ev(`({ answer: document.activeElement === ${answer}, error: ${error} })`);
        await h.shot(SHOT(11, "digit-transcript"));
        const ok =
            markedOn(onPane, "pane") &&
            paneDigit.answer &&
            !paneDigit.error &&
            markedOn(onLeft, "left") &&
            !leftDigit.answer &&
            (await waitFor(h, error));
        return [ok, { onPane, paneDigit, onLeft, leftDigit }];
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
    if (ctx.aBlockId != null) {
        await step("drop A's permission prompt", () =>
            agentPage(
                h,
                `const P = await mod("app/view/agents/permissionstore.ts");
                globalStore.set(P.getAgentPermissionsAtom(${JSON.stringify(`block:${ctx.aBlockId}`)}), []);
                return true;`
            )
        );
    }
    if (ctx.fastPoll) {
        await step("stop the fast poll and detach A's brainstorm", async () => {
            await bsFastPoll(h, false);
            await agentPage(h, `(await mod("app/view/agents/brainstormstore.ts")).detachBrainstorm(${JSON.stringify(ctx.aId)}); return true;`);
        });
    }
    await step("restore the roster", () => restoreRoster(h));
    await step("close the tabs", () => closeTabs(h, ctx));
    await step("restore the default view", () => restoreDefaultView(h));
    await step("restore the viewport", () => h.cdp("Emulation.setDeviceMetricsOverride", MODELS_VIEWPORT));
    // cancels the run, deletes the channel, reloads and removes ctx.cwd
    await teardownFixtureRun(h, ctx, NAME);
    rmSync(ctx.dir, { recursive: true, force: true });
}

export const paneSide = { name: NAME, surface: "agent", arrange, assert, teardown };
