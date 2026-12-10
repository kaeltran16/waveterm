// Agent review scenario `agent-arrival`: however the Agent surface comes to show an agent (a surface switch, j/k,
// Ctrl+Tab, the router, a view flip), the keyboard lands in one place for the view it shows: the surface wrapper (the
// transcript) for Rendered, the agent's xterm for Terminal. The roster is one claude agent R shown Rendered, backed by
// a real tab with no controller and a written transcript, and one claude agent T shown Terminal, backed by a real tab
// with no controller, so both terminals mount and nothing runs. The last step adds a claude agent N shown Terminal with
// no block, so it has no xterm for i to enter; the step before it adds an ended worker E, whose center draws no box. Keys are dispatched as keydown events on the focused
// element from page JS: CDP key events need page focus the WebView often lacks. Teardown restores the roster, closes
// the tabs and removes the temp dir.

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
    agentPage,
    assistantText,
    closeTabs,
    focusAgent,
    makeTab,
    restoreRoster,
    setRoster,
    userText,
    writeTranscript,
} from "./agent-page-fixtures.mjs";
import { polishWaitFor } from "./scenarios-shared.mjs";

const NAME = "agent-arrival";
const MODEL_ID = "claude-opus-5-5";
const WAIT_MS = 10_000;
// how long a landed focus must hold, so a later effect taking it back is caught
const HOLD_MS = 400;
const SHOT = (n, what) => `cdp-shots/${NAME}-${n}-${what}.png`;
const iso = (ms) => new Date(ms).toISOString();

const SURF = `document.querySelector("[data-cockpit-surface-wrap]")`;
const BOX = `${SURF}?.querySelector("[data-rendered-composer] textarea")`;
const XTERM = (id) => `${SURF}?.querySelector('[data-agent-terminal="${id}"] .xterm-helper-textarea')`;

const PROMPT = "Land the keyboard in one place whatever route reaches the agent.";
const REPLY = "I'll make arrival one rule over every route.";

const KEY = {
    j: { key: "j", code: "KeyJ" },
    k: { key: "k", code: "KeyK" },
    right: { key: "ArrowRight", code: "ArrowRight" },
    left: { key: "ArrowLeft", code: "ArrowLeft" },
    v: { key: "v", code: "KeyV" },
    g: { key: "g", code: "KeyG" },
    a: { key: "a", code: "KeyA" },
    h: { key: "h", code: "KeyH" },
    ctrlG: { key: "g", code: "KeyG", ctrlKey: true },
    ctrlTab: { key: "Tab", code: "Tab", ctrlKey: true },
    ctrlShiftTab: { key: "Tab", code: "Tab", ctrlKey: true, shiftKey: true },
    ctrlShiftB: { key: "B", code: "KeyB", ctrlKey: true, shiftKey: true },
    i: { key: "i", code: "KeyI" },
};

// the footer's chips as [glyph, label]
const CHIPS = `[...(document.querySelector("[data-footer-chips]")?.children ?? [])].map((c) => [
        (c.children[0]?.textContent ?? "").trim(),
        (c.textContent ?? "").replace(c.children[0]?.textContent ?? "", "").trim(),
    ])`;

// where the keyboard is: "wrap", "box", "xterm:<agent id>", or the active element's tag; with the focused agent and
// the surface shown
const where = (h) =>
    agentPage(
        h,
        `const model = agentsModel();
        const a = document.activeElement;
        const wrap = ${SURF};
        const at =
            a === wrap ? "wrap"
            : a?.matches?.("[data-rendered-composer] textarea") ? "box"
            : a?.classList?.contains("xterm-helper-textarea") ? "xterm:" + (a.closest("[data-agent-terminal]")?.dataset.agentTerminal ?? "?")
            : (a?.tagName ?? "none").toLowerCase();
        return { at, focusId: globalStore.get(model.focusIdAtom), surface: globalStore.get(model.surfaceAtom) };`
    );

// waits for the keyboard to reach want, then checks it holds there
async function landed(h, want) {
    const end = Date.now() + WAIT_MS;
    let last = await where(h);
    while (last.at !== want && Date.now() < end) {
        await new Promise((r) => setTimeout(r, 100));
        last = await where(h);
    }
    if (last.at !== want) {
        return { ok: false, ...last };
    }
    await new Promise((r) => setTimeout(r, HOLD_MS));
    const held = await where(h);
    return { ok: held.at === want, ...held };
}

async function surfaceIs(h, surface) {
    const end = Date.now() + WAIT_MS;
    let last = await where(h);
    while (last.surface !== surface && Date.now() < end) {
        await new Promise((r) => setTimeout(r, 100));
        last = await where(h);
    }
    return last;
}

// a key on the focused element, as typing it would send
const press = (h, init) =>
    h.ev(`(() => {
        const t = document.activeElement ?? document.body;
        t.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...${JSON.stringify(init)} }));
        return true;
    })()`);

const pressAll = async (h, keys) => {
    for (const k of keys) {
        await press(h, k);
        await new Promise((r) => setTimeout(r, 120));
    }
};

const focusEl = (h, expr) => h.ev(`(() => { const el = ${expr}; el?.focus(); return el != null && document.activeElement === el; })()`);

// the order the given step keys walk: the tree's rows for j/k, the focus order for Ctrl+Tab
const TREE_ORDER = `[...document.querySelectorAll("[data-agent-tree] [data-tree-agent], [data-agent-tree] [data-tree-terminal]")]
    .map((el) => el.dataset.treeAgent ?? el.dataset.treeTerminal)`;
const focusOrder = (h) => agentPage(h, `return globalStore.get(agentsModel().focusOrderAtom);`);

// the key of a pair (forward, back) that steps from one id to its neighbour in order; Ctrl+Tab wraps at the ends,
// j/k stop there
function stepKey(order, from, to, [fwd, back], wraps) {
    const i = order.indexOf(from);
    if (i < 0 || order.indexOf(to) < 0) {
        return null;
    }
    const at = (j) => (wraps ? order[(j + order.length) % order.length] : order[j]);
    if (at(i + 1) === to) {
        return fwd;
    }
    return at(i - 1) === to ? back : null;
}

const setView = (h, id, mode) =>
    agentPage(
        h,
        `const R = await mod("app/view/agents/renderedmode.ts");
        globalStore.set(R.viewModeAtom(${JSON.stringify(id)}), ${JSON.stringify(mode)});
        return true;`
    );

// an agent focused the way a test sets one up: the focus moved by the store, then the keyboard parked on want
async function arriveAt(h, id, want) {
    await agentPage(h, `globalStore.set(agentsModel().focusIdAtom, ${JSON.stringify(id)}); return true;`);
    return landed(h, want);
}

export default function (_kit) {
    return [
        {
            name: NAME,
            surface: "agent",
            async arrange(h) {
                const tag = Date.now().toString(36);
                const ctx = { tabIds: [], dir: mkdtempSync(join(tmpdir(), "verify-agent-arrival-")) };
                // a throw past this point still returns ctx, so teardown removes whatever was already made
                try {
                    const t0 = Date.now();
                    ctx.path = writeTranscript(ctx.dir, `arrival-r-${tag}`, [
                        userText(PROMPT, { ts: iso(t0 - 120_000) }),
                        assistantText(REPLY, { ts: iso(t0 - 110_000) }),
                    ]);
                    await h.goto("agent");
                    const r = await makeTab(h, ctx, { label: `arrival-r-${tag}`, blockMeta: { view: "term", controller: null } });
                    const t = await makeTab(h, ctx, { label: `arrival-t-${tag}`, blockMeta: { view: "term", controller: null } });
                    Object.assign(ctx, { rId: r.tabId, tId: t.tabId });
                    const row = (tab, name, extra) => ({
                        id: tab.tabId,
                        name,
                        project: "fx-arrival",
                        task: "arrival fixture",
                        state: "idle",
                        agent: "claude",
                        model: MODEL_ID,
                        blockId: tab.blockId,
                        ...extra,
                    });
                    ctx.rows = [row(r, `arrival-r-${tag}`, { transcriptPath: ctx.path }), row(t, `arrival-t-${tag}`, {})];
                    // N joins only for the last step, so it never sits between R and T in the walks before it
                    ctx.nId = `arrival-n-${tag}`;
                    ctx.nRow = row({ tabId: ctx.nId }, ctx.nId, {});
                    // an ended worker's row: its center is the ended transcript, which draws no box
                    ctx.eId = `ended:fx-arrival-${tag}:t-1`;
                    ctx.eRow = row({ tabId: ctx.eId }, ctx.eId, { transcriptPath: ctx.path });
                    await setRoster(h, ctx.rows);
                    await setView(h, ctx.rId, "rendered");
                    await setView(h, ctx.tId, "terminal");
                    await focusAgent(h, ctx.tId);
                    if (!(await polishWaitFor(h, `${XTERM(ctx.tId)} != null`, WAIT_MS))) {
                        throw new Error("T's xterm never mounted");
                    }
                    await focusAgent(h, ctx.rId);
                    if (!(await polishWaitFor(h, `(${SURF}?.querySelector("[data-rendered-view]")?.textContent ?? "").includes(${JSON.stringify(REPLY)}) && ${BOX} != null`, WAIT_MS))) {
                        throw new Error("R's Rendered view never showed its transcript and box");
                    }
                    if (!(await polishWaitFor(h, `${XTERM(ctx.rId)} != null`, WAIT_MS))) {
                        throw new Error("R's xterm never mounted under Rendered");
                    }
                } catch (err) {
                    ctx.arrangeError = String(err?.message ?? err);
                }
                return ctx;
            },
            async assert(h, ctx) {
                const steps = [];
                const rec = (step, ok, detail) => steps.push({ step, ok, detail });
                if (ctx.arrangeError != null) {
                    rec(`${NAME}: arrange`, false, ctx.arrangeError);
                    return steps;
                }
                // one throwing step is one FAIL, not the end of the run
                const step = async (name, fn) => {
                    try {
                        const [ok, detail] = await fn();
                        rec(name, ok, typeof detail === "string" ? detail : JSON.stringify(detail));
                    } catch (err) {
                        rec(name, false, `threw: ${err?.message ?? err}`);
                    }
                };
                // a page without OS focus fires no focus events and keeps no activeElement change visible
                await h.cdp("Emulation.setFocusEmulationEnabled", { enabled: true });
                ctx.focusEmulated = true;
                const { rId, tId } = ctx;
                const inT = `xterm:${tId}`;
                const inR = `xterm:${rId}`;

                await step("surface switch: Rendered lands on the transcript", async () => {
                    const start = await arriveAt(h, rId, "wrap");
                    const boxed = await focusEl(h, BOX);
                    // Ctrl+G is the leader from inside a field, so the box keeps focus up to the switch
                    await pressAll(h, [KEY.ctrlG, KEY.h]);
                    const left = (await surfaceIs(h, "cockpit")).surface === "cockpit";
                    await pressAll(h, [KEY.g, KEY.a]);
                    const back = await landed(h, "wrap");
                    await h.shot(SHOT(1, "surface-switch"));
                    return [start.ok && boxed && left && back.ok && back.surface === "agent" && back.focusId === rId, { start, boxed, left, back }];
                });

                await step("←/→ and j/k: into Terminal lands in the xterm, into Rendered on the transcript", async () => {
                    const start = await arriveAt(h, rId, "wrap");
                    const order = await h.ev(TREE_ORDER);
                    // R's transcript takes j/k, so the tree is stepped from it with ← →; T's Terminal leaves j/k to the tree
                    const toT = stepKey(order, rId, tId, [KEY.right, KEY.left], false);
                    const toR = stepKey(order, tId, rId, [KEY.j, KEY.k], false);
                    if (toT == null || toR == null) {
                        return [false, { reason: "R and T are not neighbours in the tree", order }];
                    }
                    await press(h, toT);
                    const intoT = await landed(h, inT);
                    // j/k are typing inside the xterm, so the step back starts from the surface
                    await focusEl(h, SURF);
                    await press(h, toR);
                    const intoR = await landed(h, "wrap");
                    await h.shot(SHOT(2, "j-k"));
                    const ok = start.ok && intoT.ok && intoT.focusId === tId && intoR.ok && intoR.focusId === rId;
                    return [ok, { start, intoT, intoR, keys: [toT.key, toR.key] }];
                });

                await step("Ctrl+Tab from the xterm: Rendered on the transcript, Terminal in the xterm", async () => {
                    const order = await focusOrder(h);
                    const toR = stepKey(order, tId, rId, [KEY.ctrlTab, KEY.ctrlShiftTab], true);
                    const toT = stepKey(order, rId, tId, [KEY.ctrlTab, KEY.ctrlShiftTab], true);
                    if (toT == null || toR == null) {
                        return [false, { reason: "R and T are not neighbours in the focus order", order }];
                    }
                    // from R, so moving to T is an arrival whatever the step before left focused
                    await arriveAt(h, rId, "wrap");
                    const start = await arriveAt(h, tId, inT);
                    await press(h, toR);
                    const intoR = await landed(h, "wrap");
                    // R flipped to Terminal: from inside its xterm to T, the hidden xterm left behind must not keep focus
                    await setView(h, rId, "terminal");
                    const rTerm = await landed(h, inR);
                    await press(h, toT);
                    const intoT = await landed(h, inT);
                    await h.shot(SHOT(3, "ctrl-tab"));
                    await setView(h, rId, "rendered");
                    const ok =
                        start.ok && intoR.ok && intoR.focusId === rId && rTerm.ok && intoT.ok && intoT.focusId === tId;
                    return [ok, { start, intoR, rTerm, intoT, keys: [toR.shiftKey ? "Ctrl+Shift+Tab" : "Ctrl+Tab", toT.shiftKey ? "Ctrl+Shift+Tab" : "Ctrl+Tab"] }];
                });

                await step("router: openTarget from Hub lands Rendered on the transcript and Terminal in the xterm", async () => {
                    const open = async (id) => {
                        await h.goto("jarvis");
                        await agentPage(
                            h,
                            `await (await mod("app/view/jarvis/openref.ts")).openTarget(agentsModel(), { kind: "agent", tabId: ${JSON.stringify(id)} });
                            return true;`
                        );
                    };
                    await open(rId);
                    const intoR = await landed(h, "wrap");
                    await open(tId);
                    const intoT = await landed(h, inT);
                    await h.shot(SHOT(4, "router"));
                    const ok = intoR.ok && intoR.focusId === rId && intoR.surface === "agent" && intoT.ok && intoT.focusId === tId;
                    return [ok, { intoR, intoT }];
                });

                await step("flip: v into Terminal lands in the xterm, Ctrl+Shift+B from the xterm into Rendered lands on the transcript", async () => {
                    const start = await arriveAt(h, rId, "wrap");
                    await press(h, KEY.v);
                    const toTerminal = await landed(h, inR);
                    await press(h, KEY.ctrlShiftB);
                    const toRendered = await landed(h, "wrap");
                    const rendered = await h.ev(`${SURF}?.querySelector("[data-rendered-view]") != null`);
                    await h.shot(SHOT(5, "flip"));
                    const ok = start.ok && toTerminal.ok && toRendered.ok && rendered && toRendered.focusId === rId;
                    return [ok, { start, toTerminal, toRendered, rendered }];
                });

                await step("footer i chip follows the committed center: ←/→ and j/k with the wrapper focused; the Rendered footer names the transcript walk and ←→ agents", async () => {
                    // E joins only here, between R and T: the tree keeps the roster's order
                    await setRoster(h, [ctx.rows[0], ctx.eRow, ctx.rows[1]]);
                    await polishWaitFor(h, `${TREE_ORDER}.includes(${JSON.stringify(ctx.eId)})`, WAIT_MS);
                    const order = await h.ev(TREE_ORDER);
                    // R's transcript takes j/k; E's read-back draws no cursor, so j/k step the tree from it
                    const toE = stepKey(order, rId, ctx.eId, [KEY.right, KEY.left], false);
                    const back = stepKey(order, ctx.eId, rId, [KEY.j, KEY.k], false);
                    if (toE == null || back == null) {
                        return [false, { reason: "R and E are not neighbours in the tree", order }];
                    }
                    // the bug left the chip stale for good, so the footer is read once after the move settles
                    const settled = async () => {
                        await new Promise((r) => setTimeout(r, HOLD_MS));
                        return (await h.ev(CHIPS)).some(([g]) => g === "i");
                    };
                    const start = await arriveAt(h, rId, "wrap");
                    const chipAtR = await polishWaitFor(h, `${CHIPS}.some(([g]) => g === "i")`, WAIT_MS);
                    await press(h, toE);
                    const intoE = await landed(h, "wrap");
                    const boxAtE = await h.ev(`${BOX} != null`);
                    const chipAtE = await settled();
                    await h.shot(SHOT(6, "footer-ended"));
                    await press(h, back);
                    const intoR = await landed(h, "wrap");
                    const chipBackAtR = await settled();
                    // in Rendered ↑↓ walk the transcript and ← → the tree, so no chip says ↑↓ moves between agents
                    const rChips = await h.ev(CHIPS);
                    const has = (glyph, label) => rChips.some(([g, l]) => g === glyph && l === label);
                    const walkChips = has("↑↓", "entries") && has("←→", "agents") && !has("↑↓", "move");
                    await h.shot(SHOT(7, "footer-rendered"));
                    await setRoster(h, ctx.rows);
                    await polishWaitFor(h, `!${TREE_ORDER}.includes(${JSON.stringify(ctx.eId)})`, WAIT_MS);
                    const tToR = stepKey(await h.ev(TREE_ORDER), tId, rId, [KEY.j, KEY.k], false);
                    if (tToR == null) {
                        return [false, { reason: "T and R are not neighbours in the tree", chipAtE, chipBackAtR }];
                    }
                    // the wrapper focused from inside T's xterm: Shift+Esc leaves it with no arrival
                    const atT = await arriveAt(h, tId, inT);
                    await press(h, { key: "Escape", code: "Escape", shiftKey: true });
                    const leftT = await landed(h, "wrap");
                    await press(h, tToR);
                    const fromT = await landed(h, "wrap");
                    const chipFromT = await settled();
                    await h.shot(SHOT(8, "footer-from-terminal"));
                    const ok =
                        start.ok &&
                        chipAtR &&
                        intoE.ok &&
                        intoE.focusId === ctx.eId &&
                        !boxAtE &&
                        !chipAtE &&
                        intoR.ok &&
                        intoR.focusId === rId &&
                        chipBackAtR &&
                        walkChips &&
                        atT.ok &&
                        leftT.ok &&
                        fromT.ok &&
                        fromT.focusId === rId &&
                        chipFromT;
                    return [ok, { start, chipAtR, intoE, boxAtE, chipAtE, intoR, chipBackAtR, rChips, atT, leftT, fromT, chipFromT }];
                });

                await step("no live terminal: the footer has no i chip, and i leaves the keyboard on the transcript", async () => {
                    // R's box is drawn, so its footer shows the chip: the one N lacks is not a footer that never has it
                    const atR = await arriveAt(h, rId, "wrap");
                    const chipAtR = await polishWaitFor(h, `${CHIPS}.some(([g]) => g === "i")`, WAIT_MS);
                    await setRoster(h, [...ctx.rows, ctx.nRow]);
                    await setView(h, ctx.nId, "terminal");
                    const atN = await arriveAt(h, ctx.nId, "wrap");
                    // the footer must drop the chip on its own when the focus moves to N
                    const noChip = await polishWaitFor(h, `${CHIPS}.length > 0 && !${CHIPS}.some(([g]) => g === "i")`, WAIT_MS);
                    const xterm = await h.ev(`${SURF}?.querySelector(".xterm-helper-textarea") != null`);
                    await press(h, KEY.i);
                    const after = await landed(h, "wrap");
                    const chips = await h.ev(CHIPS);
                    await h.shot(SHOT(9, "no-terminal-footer"));
                    const ok = atR.ok && chipAtR && atN.ok && noChip && after.ok && after.focusId === ctx.nId;
                    return [ok, { atR, chipAtR, atN, noChip, xterm, after, chips }];
                });

                return steps;
            },
            async teardown(h, ctx) {
                const step = async (what, fn) => {
                    try {
                        await fn();
                    } catch (err) {
                        console.error(`${NAME} teardown: ${what} failed: ${err?.message ?? err}`);
                    }
                };
                if (ctx.focusEmulated) {
                    await step("turn focus emulation off", () => h.cdp("Emulation.setFocusEmulationEnabled", { enabled: false }));
                }
                await step("restore the roster", () => restoreRoster(h));
                await step("drop the focus", () => agentPage(h, `globalStore.set(agentsModel().focusIdAtom, undefined); return true;`));
                await step("close the tabs", () => closeTabs(h, ctx));
                await step("remove the temp dir", () => rmSync(ctx.dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
                await step("go home", () => h.goto("cockpit"));
            },
        },
    ];
}
