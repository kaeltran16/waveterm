// Agent review scenario `agent-queued`: messages waiting on a working agent, drawn at the foot of the Rendered
// transcript. The roster is one fixture claude agent Q, backed by a real tab with no controller and no arc mod, working
// on a Bash call. A box message sent mid-turn is typed into the terminal, so it waits in Claude Code's own queue: the
// scenario drives that queue by appending queue-operation records to Q's transcript. The same agent then checks the box's
// Esc and, in the Cockpit zoom, that a send hands the keyboard back; its sends are answered locally, none reaching a
// backend. Focus emulation is on throughout, since the Queued line and the zoom's hint follow focus. Teardown publishes
// a Stop, restores the roster, closes the tab and removes the temp dir.

import { appendFileSync, mkdtempSync, rmSync } from "node:fs";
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
    toolResult,
    toolUse,
    userText,
    writeTranscript,
} from "./agent-page-fixtures.mjs";
import { polishWaitFor } from "./scenarios-shared.mjs";

const NAME = "agent-queued";
const MODEL_ID = "claude-opus-5-5";
const WAIT_MS = 10_000;
// how long the frame sampler keeps watching after the last change it waits for
const SAMPLE_SETTLE_MS = 600;
const SHOT = (n, what) => `cdp-shots/${NAME}-${n}-${what}.png`;
const iso = (ms) => new Date(ms).toISOString();

const SURF = `document.querySelector("[data-cockpit-surface-wrap]")`;
const RV = `${SURF}?.querySelector("[data-rendered-view]")`;
const flatJs = `const flat = (el) => (el?.textContent ?? "").replace(/\\s+/g, " ").trim();`;
// a command row's name and args are spans with no text between them
const chipJs = `const chipText = (c) => [...(c?.querySelector("span")?.children ?? [])].map((s) => s.textContent.trim()).join(" ");`;

const PROMPT = "Move the slash panel's keys ahead of the mention keys, then run the agents tests.";
const REPLY = "I'll move the slash panel's keys first, then run the agents tests.";
const TEST_CMD = "npx vitest run frontend/app/view/agents/";
const M1 = "Only touch renderedcomposer.tsx, leave agentcomposer.tsx alone.";
const M2 = "and keep the Esc order as it is";
const CMD = { text: "/review the slash panel", name: "/review", args: "the slash panel" };
const LINE_TAIL = "· Esc to stop and send now";
const ANSWER = "Take the second file";
const STEER = "Run the slash panel tests only.";
const WORKING_PLACEHOLDER = "Steer the agent; it reads this before its next step";

// Claude Code's queue records, and the attachment it writes for a message taken mid-turn
const queueOp = (operation, ts, extra = {}) => JSON.stringify({ type: "queue-operation", operation, timestamp: iso(ts), sessionId: "arc-verify-agent-session", ...extra });
const queuedAttachment = (prompt, ts) =>
    JSON.stringify({
        type: "attachment",
        timestamp: iso(ts),
        sessionId: "arc-verify-agent-session",
        attachment: { type: "queued_command", prompt, commandMode: "prompt", timestamp: iso(ts) },
    });

// what the foot, the line and the box show, read in one pass
const FOOT = `(() => {
    ${flatJs}
    ${chipJs}
    const rv = ${RV};
    if (!rv) return null;
    const foot = rv.querySelector("[data-queued-foot]");
    const items = [...(foot?.querySelectorAll("[data-queued-item]") ?? [])];
    const lines = [...rv.querySelectorAll("[data-queued-line]")];
    // as drawn: the key is named only while the box holds the keyboard
    const drawn = (el) => el.innerText.replace(/\\s+/g, " ").trim();
    const working = rv.querySelector("[data-working-line]");
    const lastItem = items[items.length - 1];
    return {
        items: items.map((el) => {
            const chip = el.querySelector("[data-command-chip]");
            return { command: chip != null, text: chip ? chipText(chip) : flat(el.firstElementChild) };
        }),
        lines: lines.map(drawn),
        lineInLast: lines.length === 1 && lastItem != null && lastItem.contains(lines[0]),
        footAboveWorking: foot != null && working != null && (foot.compareDocumentPosition(working) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0,
        timeline: [...rv.querySelectorAll("[data-rendered-feed] [data-user-bubble]")].map(flat),
        placeholder: rv.querySelector("[data-rendered-composer] textarea")?.placeholder ?? null,
    };
})()`;

// counts, every frame, the bubbles showing each text, foot and timeline together, so a frame that shows one twice or
// not at all is caught between two polls
const startSampler = (h, texts) =>
    h.ev(`(() => {
        ${flatJs}
        const texts = ${JSON.stringify(texts)};
        const s = { min: Object.fromEntries(texts.map((t) => [t, Infinity])), max: Object.fromEntries(texts.map((t) => [t, 0])), frames: 0, on: true };
        window.__queuedSampler = s;
        const tick = () => {
            if (!s.on) return;
            const rv = ${RV};
            const shown = [...(rv?.querySelectorAll("[data-user-bubble], [data-queued-item]") ?? [])].map((el) => flat(el.firstElementChild));
            for (const t of texts) {
                const n = shown.filter((x) => x === t).length;
                s.min[t] = Math.min(s.min[t], n);
                s.max[t] = Math.max(s.max[t], n);
            }
            s.frames++;
            requestAnimationFrame(tick);
        };
        requestAnimationFrame(tick);
        return true;
    })()`);
const stopSampler = (h) =>
    h.ev(`(() => { const s = window.__queuedSampler; if (!s) return null; s.on = false; delete window.__queuedSampler; return { min: s.min, max: s.max, frames: s.frames }; })()`);

// an agent:status as the hook publishes it, with a ts later than every earlier one, or the server drops it as stale
async function publishStatus(h, ctx, blockId, fields) {
    const ts = Math.max(Date.now(), (ctx.lastTs ?? 0) + 1);
    ctx.lastTs = ts;
    const oref = `block:${blockId}`;
    await h.rpc("eventpublish", { event: "agent:status", scopes: [oref], data: { oref, agent: "claude", ts, ...fields } });
}

const BOX = `${RV}?.querySelector("[data-rendered-composer] textarea")`;
const BOX_VALUE = `(${BOX}?.value ?? null)`;
// sets the box's text as typing would
const typeBox = (h, text) =>
    h.ev(`(() => {
        const ta = ${BOX};
        if (!ta) return false;
        ta.focus();
        Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value").set.call(ta, ${JSON.stringify(text)});
        ta.dispatchEvent(new Event("input", { bubbles: true }));
        return true;
    })()`);

// a key in the box, dispatched on it: CDP key events need page focus the WebView often lacks
const pressBox = (h, key) => pressOn(h, BOX, key);

// a key on an element it focuses first, as the keyboard would reach it there
const pressOn = (h, el, key, { code = key, shiftKey = false } = {}) =>
    h.ev(`(() => {
        const t = ${el};
        if (!t) return false;
        t.focus();
        t.dispatchEvent(new KeyboardEvent("keydown", { key: ${JSON.stringify(key)}, code: ${JSON.stringify(code)}, shiftKey: ${shiftKey}, bubbles: true, cancelable: true }));
        return true;
    })()`);

const COCKPIT = `document.querySelector("[data-cockpit-surface]")`;
const ZOOM_BOX = `document.querySelector("[data-cockpit-zoom-center] [data-rendered-composer] textarea")`;
// which of the box, the surfaces and the zoom's box holds the keyboard
const FOCUS = `(() => {
    const a = document.activeElement;
    if (a == null) return null;
    if (a === ${BOX}) return "box";
    if (a === ${ZOOM_BOX}) return "zoom box";
    if (a.hasAttribute("data-cockpit-surface-wrap")) return "agent surface";
    if (a.hasAttribute("data-cockpit-surface")) return "cockpit";
    return a.tagName;
})()`;
const ESC = "\x1b";
const ZOOM_HINT = `document.querySelector("[data-cockpit-zoom-hint]")`;
// how long a key's send, if it made one, is given to leave before none is taken to mean none was made
const SEND_SETTLE_MS = 400;

// what reaches Q's block from here on, read off the tab's rpc calls: typed into the pty or sent as a prompt
const watchSends = (h) =>
    h.ev(`(() => {
        const c = window.TabRpcClient;
        window.__queuedRpc ??= c.wshRpcCall;
        window.__queuedSent = [];
        c.wshRpcCall = function (cmd, data, opts) {
            if (cmd === "controllerinput") window.__queuedSent.push({ cmd, block: data.blockid, text: atob(data.inputdata64) });
            if (cmd === "agentprompt") {
                window.__queuedSent.push({ cmd, block: data.blockid, text: data.text });
                return Promise.resolve();
            }
            if (cmd === "answeragent") {
                window.__queuedSent.push({ cmd, block: data.oref.split(":")[1], text: JSON.stringify(data.answers) });
                return Promise.resolve();
            }
            return window.__queuedRpc.call(this, cmd, data, opts);
        };
        return true;
    })()`);
// the terminal reporting a focus change (ESC [I, ESC [O) goes through controllerinput too, and is not a send
const sentTo = (block) =>
    `(window.__queuedSent ?? []).filter((s) => s.block === ${JSON.stringify(block)} && !/^\\x1b\\[[IO]$/.test(s.text))`;
const unwatchSends = (h) =>
    h.ev(`(() => {
        if (window.__queuedRpc) window.TabRpcClient.wshRpcCall = window.__queuedRpc;
        delete window.__queuedRpc;
        delete window.__queuedSent;
        return true;
    })()`);

export default function (_kit) {
    return [
        {
            name: NAME,
            surface: "agent",
            async arrange(h) {
                const tag = Date.now().toString(36);
                const ctx = { tabIds: [], dir: mkdtempSync(join(tmpdir(), "verify-agent-queued-")) };
                // a throw past this point still returns ctx, so teardown removes whatever was already made
                try {
                    const t0 = Date.now();
                    ctx.path = writeTranscript(ctx.dir, `queued-q-${tag}`, [
                        userText(PROMPT, { ts: iso(t0 - 120_000) }),
                        assistantText(REPLY, { ts: iso(t0 - 110_000) }),
                        toolUse("toolu_q_test", "Bash", { command: TEST_CMD }, { ts: iso(t0 - 72_000) }),
                    ]);
                    // a page without OS focus matches no :focus and fires no focus events
                    await h.cdp("Emulation.setFocusEmulationEnabled", { enabled: true });
                    ctx.focusEmulated = true;
                    await h.goto("agent");
                    const q = await makeTab(h, ctx, { label: `queued-q-${tag}`, blockMeta: { view: "term", controller: null } });
                    Object.assign(ctx, { qId: q.tabId, qBlock: q.blockId });
                    ctx.roster = [
                        {
                            id: q.tabId,
                            name: `queued-q-${tag}`,
                            project: "fx-queued",
                            task: "queued fixture",
                            state: "working",
                            agent: "claude",
                            model: MODEL_ID,
                            blockId: q.blockId,
                            transcriptPath: ctx.path,
                        },
                    ];
                    await setRoster(h, ctx.roster);
                    await publishStatus(h, ctx, q.blockId, { state: "working", hook: "PreToolUse", model: MODEL_ID });
                    await focusAgent(h, q.tabId);
                    if (!(await polishWaitFor(h, `${SURF}?.querySelector("[data-view-toggle]") != null`, WAIT_MS))) {
                        throw new Error("the view toggle never showed for agent Q");
                    }
                    await h.ev(`(() => {
                        const b = ${SURF}?.querySelector("button[data-view-toggle]");
                        if (b && b.getAttribute("aria-pressed") !== "true") b.click();
                        return true;
                    })()`);
                    if (!(await polishWaitFor(h, `(${RV}?.textContent ?? "").includes(${JSON.stringify(REPLY)}) && ${RV}?.querySelector("[data-working-line]") != null`, WAIT_MS))) {
                        throw new Error("Q's Rendered view never showed its transcript and working line");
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
                const waitFoot = async (cond) => {
                    const met = await polishWaitFor(h, `(() => { const f = ${FOOT}; return f != null && (${cond}); })()`, WAIT_MS);
                    return { met, foot: await h.ev(FOOT) };
                };
                const append = (lines) => appendFileSync(ctx.path, lines.join("\n") + "\n");
                const waitBox = (want) => polishWaitFor(h, `${BOX_VALUE} === ${JSON.stringify(want)}`, WAIT_MS);

                await step("queued: one message — its bubble with Queued, naming no key from the transcript, above the working line", async () => {
                    await h.ev(`${SURF}?.focus()`);
                    append([queueOp("enqueue", Date.now(), { content: M1 })]);
                    const { met, foot } = await waitFoot(`f.items.length === 1 && f.lines.length === 1`);
                    await h.shot(SHOT(1, "one-queued"));
                    const ok =
                        met &&
                        foot.items[0].text === M1 &&
                        !foot.items[0].command &&
                        foot.lines[0] === "Queued" &&
                        foot.lineInLast &&
                        foot.footAboveWorking &&
                        foot.placeholder === WORKING_PLACEHOLDER;
                    return [ok, foot];
                });

                await step("queued: with the caret in the box the line says Esc to stop and send now; back on the transcript it names no key", async () => {
                    await h.ev(`${BOX}?.focus()`);
                    const inBox = await waitFoot(`f.lines[0] === ${JSON.stringify(`Queued ${LINE_TAIL}`)}`);
                    await h.shot(SHOT(1, "one-queued-box"));
                    await h.ev(`${SURF}?.focus()`);
                    const out = await waitFoot(`f.lines[0] === "Queued"`);
                    return [inBox.met && out.met, { inBox: inBox.foot?.lines, out: out.foot?.lines }];
                });

                await step("queued: two messages — a second bubble under the first, one line 2 queued under the last", async () => {
                    append([queueOp("enqueue", Date.now(), { content: M2 })]);
                    const { met, foot } = await waitFoot(`f.items.length === 2 && f.lines.length === 1 && f.lineInLast`);
                    await h.shot(SHOT(2, "two-queued"));
                    const ok =
                        met &&
                        foot.items.map((i) => i.text).join("|") === [M1, M2].join("|") &&
                        foot.lines[0] === "2 queued" &&
                        foot.footAboveWorking;
                    return [ok, foot];
                });

                await step("queued: a slash command — its command row with the line under it", async () => {
                    append([queueOp("enqueue", Date.now(), { content: CMD.text })]);
                    const { met, foot } = await waitFoot(`f.items.length === 3 && f.lines.length === 1 && f.lineInLast`);
                    await h.shot(SHOT(3, "command-queued"));
                    const last = foot.items[2];
                    const ok = met && last.command && last.text === `${CMD.name} ${CMD.args}` && foot.lines[0] === "3 queued";
                    return [ok, foot];
                });

                await step("queued: absorbed at the next step — both bubbles move into the transcript, never drawn twice in a frame, and the command stays queued", async () => {
                    await startSampler(h, [M1, M2]);
                    const now = Date.now();
                    append([
                        toolResult("toolu_q_test", "Test Files  41 passed (41)", { ts: iso(now) }),
                        queueOp("remove", now + 1, { content: M1, reason: "absorbed_mid_turn" }),
                        queueOp("remove", now + 1, { content: M2, reason: "absorbed_mid_turn" }),
                        queuedAttachment(M1, now + 1),
                        queuedAttachment(M2, now + 1),
                        toolUse("toolu_q_lint", "Bash", { command: "npx eslint frontend/app/view/agents/" }, { ts: iso(now + 2) }),
                    ]);
                    const { met, foot } = await waitFoot(
                        `f.items.length === 1 && f.timeline.includes(${JSON.stringify(M1)}) && f.timeline.includes(${JSON.stringify(M2)})`
                    );
                    await new Promise((r) => setTimeout(r, SAMPLE_SETTLE_MS));
                    const frames = await stopSampler(h);
                    await h.shot(SHOT(4, "absorbed"));
                    const order = foot.timeline.indexOf(M1) < foot.timeline.indexOf(M2);
                    // the foot only lags its record by a render, so a frame between the two may show neither; it never shows two
                    const never2 = [M1, M2].every((t) => frames?.max[t] === 1);
                    const ok = met && order && never2 && foot.items[0].command && foot.lines[0] === "Queued";
                    return [ok, { foot, frames, order }];
                });

                await step("queued: with nothing queued, ↑ recalls the newest typed prompt and ↓ empties the box", async () => {
                    append([queueOp("popAll", Date.now()), userText(M2, { ts: iso(Date.now() + 1_000) })]);
                    const cleared = await waitFoot(`f.items.length === 0 && f.lines.length === 0`);
                    await typeBox(h, "");
                    await pressBox(h, "ArrowUp");
                    const recalled = await waitBox(M2);
                    await h.shot(SHOT(5, "recalled"));
                    await pressBox(h, "ArrowDown");
                    const emptied = await waitBox("");
                    const ok = cleared.met && recalled && emptied;
                    return [ok, { foot: cleared.foot, recalled, emptied, box: await h.ev(BOX_VALUE) }];
                });

                // Q's turn, in the roster and the status the box reads it from; met once the given box shows it
                const setQ = async (state, box) => {
                    ctx.roster = ctx.roster.map((r) => ({ ...r, state }));
                    await setRoster(h, ctx.roster);
                    const hook = state === "working" ? { hook: "PreToolUse", model: MODEL_ID } : { hook: "Stop" };
                    await publishStatus(h, ctx, ctx.qBlock, { state, ...hook });
                    const working = `(${box}?.placeholder === ${JSON.stringify(WORKING_PLACEHOLDER)})`;
                    return polishWaitFor(h, state === "working" ? working : `${box} != null && !${working}`, WAIT_MS);
                };
                const focus = () => h.ev(FOCUS);
                const settledSends = async () => {
                    await new Promise((r) => setTimeout(r, SEND_SETTLE_MS));
                    return h.ev(sentTo(ctx.qBlock));
                };

                await step("i enters the box from the transcript", async () => {
                    await h.ev(`${SURF}?.focus()`);
                    const from = await focus();
                    await pressOn(h, SURF, "i", { code: "KeyI" });
                    const to = await focus();
                    await h.shot(SHOT(6, "i-enters-box"));
                    return [from === "agent surface" && to === "box" && (await h.ev(BOX_VALUE)) === "", { from, to }];
                });

                await step("a click in the box enters it", async () => {
                    await h.ev(`${SURF}?.focus()`);
                    const from = await focus();
                    // a real click: the focus it leaves is the point, and a scripted focus() would choose it instead
                    const at = await h.ev(`(() => {
                        const b = ${BOX}?.getBoundingClientRect();
                        return b == null ? null : { x: b.left + b.width / 2, y: b.top + b.height / 2 };
                    })()`);
                    if (at == null) return [false, "no box in Q's rendered view"];
                    for (const type of ["mousePressed", "mouseReleased"]) {
                        await h.cdp("Input.dispatchMouseEvent", { type, x: at.x, y: at.y, button: "left", clickCount: 1 });
                    }
                    const to = await focus();
                    await h.shot(SHOT(7, "click-enters-box"));
                    return [from === "agent surface" && to === "box", { from, to }];
                });

                await step("Esc in the idle box returns to the transcript", async () => {
                    const idle = await setQ("idle", BOX);
                    await watchSends(h);
                    await pressBox(h, "Escape");
                    const sent = await settledSends();
                    const to = await focus();
                    await h.shot(SHOT(8, "esc-idle-leaves"));
                    return [idle && to === "agent surface" && sent.length === 0, { idle, to, sent }];
                });

                await step("Esc in the box while working interrupts", async () => {
                    const working = await setQ("working", BOX);
                    await watchSends(h);
                    await pressBox(h, "Escape");
                    const interrupted = await polishWaitFor(h, `${sentTo(ctx.qBlock)}.some((s) => s.cmd === "controllerinput" && s.text === ${JSON.stringify(ESC)})`, WAIT_MS);
                    const to = await focus();
                    await h.shot(SHOT(9, "esc-working-interrupts"));
                    return [working && interrupted && to === "box", { working, interrupted, to, sent: await h.ev(sentTo(ctx.qBlock)) }];
                });

                await step("Shift+Esc leaves the box while working without interrupting", async () => {
                    await watchSends(h);
                    await pressOn(h, BOX, "Escape", { shiftKey: true });
                    const sent = await settledSends();
                    const to = await focus();
                    await h.shot(SHOT(10, "shift-esc-leaves"));
                    return [to === "agent surface" && sent.length === 0, { to, sent }];
                });

                await step("a draft without the keyboard draws a quieter border than the focused box", async () => {
                    const border = () => h.ev(`getComputedStyle(${BOX}.closest("[data-composer-box]")).borderTopColor`);
                    await h.ev(`${SURF}?.focus()`);
                    const empty = await border();
                    await typeBox(h, STEER);
                    const typed = await waitBox(STEER);
                    const focused = await border();
                    await h.ev(`${SURF}?.focus()`);
                    const from = await focus();
                    const draft = await border();
                    await h.shot(SHOT(15, "draft-border"));
                    await typeBox(h, "");
                    const emptied = await waitBox("");
                    const ok = typed && from === "agent surface" && draft !== focused && draft !== empty && emptied;
                    return [ok, { typed, from, empty, focused, draft, emptied }];
                });

                await step("a long agent name keeps the box's placeholder on one line", async () => {
                    const { name } = ctx.roster[0];
                    // a resumed session is named by its whole first prompt; twice over outruns the widest box
                    const long = `${PROMPT} ${PROMPT}`;
                    ctx.roster = ctx.roster.map((r) => ({ ...r, name: long }));
                    const idle = await setQ("idle", BOX);
                    const named = await polishWaitFor(h, `(${BOX}?.placeholder ?? "").startsWith(${JSON.stringify(`Reply to ${PROMPT.slice(0, 20)}`)})`, WAIT_MS);
                    const seen = await h.ev(`(() => {
                        const ta = ${BOX};
                        const cs = getComputedStyle(ta);
                        const oneLine = parseFloat(cs.lineHeight) + parseFloat(cs.paddingTop) + parseFloat(cs.paddingBottom);
                        return { placeholder: ta.placeholder, scrollHeight: ta.scrollHeight, oneLine };
                    })()`);
                    await h.shot(SHOT(16, "long-name"));
                    ctx.roster = ctx.roster.map((r) => ({ ...r, name }));
                    const restored = await setQ("working", BOX);
                    const ok = idle && named && Math.abs(seen.scrollHeight - seen.oneLine) < 1 && restored;
                    return [ok, { idle, named, restored, ...seen }];
                });

                await step("Cockpit zoom: i enters the zoom's box, Esc idle returns to the Cockpit container, Shift+Esc leaves while working without interrupting", async () => {
                    await h.goto("cockpit");
                    await agentPage(h, `globalStore.set((await mod("app/view/agents/cockpitsessionstore.ts")).cockpitZoomAtom, ${JSON.stringify(ctx.qId)}); return true;`);
                    const zoomed = await polishWaitFor(h, `${ZOOM_BOX} != null`, WAIT_MS);
                    const zoomedOn = () => agentPage(h, `return globalStore.get((await mod("app/view/agents/cockpitsessionstore.ts")).cockpitZoomAtom);`);

                    await h.ev(`${COCKPIT}?.focus()`);
                    await pressOn(h, COCKPIT, "i", { code: "KeyI" });
                    const entered = await focus();
                    await h.shot(SHOT(11, "zoom-i-enters-box"));

                    const idle = await setQ("idle", ZOOM_BOX);
                    await watchSends(h);
                    await pressOn(h, ZOOM_BOX, "Escape");
                    const idleSent = await settledSends();
                    const idleLeft = await focus();
                    const idleZoom = await zoomedOn();
                    await h.shot(SHOT(11, "zoom-esc-idle-leaves"));

                    const working = await setQ("working", ZOOM_BOX);
                    await watchSends(h);
                    await pressOn(h, ZOOM_BOX, "Escape", { shiftKey: true });
                    const workingSent = await settledSends();
                    const workingLeft = await focus();
                    const workingZoom = await zoomedOn();
                    await h.shot(SHOT(11, "zoom-shift-esc-leaves"));

                    const ok =
                        zoomed &&
                        entered === "zoom box" &&
                        idle &&
                        idleLeft === "cockpit" &&
                        idleSent.length === 0 &&
                        idleZoom === ctx.qId &&
                        working &&
                        workingLeft === "cockpit" &&
                        workingSent.length === 0 &&
                        workingZoom === ctx.qId;
                    return [ok, { zoomed, entered, idle, idleLeft, idleSent, idleZoom, working, workingLeft, workingSent, workingZoom }];
                });

                const zoomedOn = () => agentPage(h, `return globalStore.get((await mod("app/view/agents/cockpitsessionstore.ts")).cockpitZoomAtom);`);
                const zoomIn = async () => {
                    await agentPage(h, `globalStore.set((await mod("app/view/agents/cockpitsessionstore.ts")).cockpitZoomAtom, ${JSON.stringify(ctx.qId)}); return true;`);
                    const zoomed = await polishWaitFor(h, `${ZOOM_BOX} != null`, WAIT_MS);
                    await h.ev(`${COCKPIT}?.focus()`);
                    return zoomed;
                };
                const hint = (shown) => polishWaitFor(h, `(${ZOOM_HINT} != null) === ${shown}`, WAIT_MS);

                await step("Cockpit zoom: the header's Esc hint is absent while the caret is in the box", async () => {
                    const zoomed = await zoomIn();
                    const before = await hint(true);
                    await pressOn(h, COCKPIT, "i", { code: "KeyI" });
                    const entered = await focus();
                    const inBox = await hint(false);
                    await h.shot(SHOT(12, "zoom-box-no-hint"));
                    await pressOn(h, ZOOM_BOX, "Escape", { shiftKey: true });
                    const after = await hint(true);
                    return [zoomed && before && entered === "zoom box" && inBox && after, { zoomed, before, entered, inBox, after }];
                });

                // sends text from the zoom's box, then presses Esc wherever the send left the keyboard
                const sendThenEsc = async (text, cmd, shot) => {
                    await watchSends(h);
                    await pressOn(h, COCKPIT, "i", { code: "KeyI" });
                    const typed = await h.ev(`(() => {
                        const ta = ${ZOOM_BOX};
                        if (!ta || document.activeElement !== ta) return false;
                        Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value").set.call(ta, ${JSON.stringify(text)});
                        ta.dispatchEvent(new Event("input", { bubbles: true }));
                        return true;
                    })()`);
                    await pressOn(h, ZOOM_BOX, "Enter");
                    const sentIt = await polishWaitFor(h, `${sentTo(ctx.qBlock)}.some((s) => s.cmd === ${JSON.stringify(cmd)})`, WAIT_MS);
                    const left = await focus();
                    const hinted = await hint(true);
                    await h.shot(SHOT(shot, "zoom-sent"));
                    await pressOn(h, "document.activeElement", "Escape");
                    const returned = await polishWaitFor(h, `${ZOOM_BOX} == null`, WAIT_MS);
                    const sent = await settledSends();
                    const zoom = await zoomedOn();
                    await h.shot(SHOT(shot, "zoom-esc-after-send"));
                    const interrupted = sent.some((s) => s.text === ESC);
                    const ok = typed && sentIt && left === "cockpit" && hinted && returned && zoom == null && !interrupted;
                    return [ok, { typed, sentIt, left, hinted, returned, zoom, sent }];
                };

                await step("Cockpit zoom: a message sent mid-turn hands the keyboard back, and Esc returns to the board", async () => {
                    const zoomed = await zoomIn();
                    const working = await setQ("working", ZOOM_BOX);
                    const [ok, detail] = await sendThenEsc(STEER, "agentprompt", 13);
                    return [zoomed && working && ok, { zoomed, working, ...detail }];
                });

                await step("Cockpit zoom: a question answered from the box hands the keyboard back, and Esc returns to the board with the turn running on", async () => {
                    const ask = {
                        askId: `ask-${ctx.qId}`,
                        oref: `block:${ctx.qBlock}`,
                        questions: [{ header: "File", question: "Which file?", multiSelect: false, options: [{ label: "composer" }, { label: "view" }] }],
                    };
                    ctx.roster = ctx.roster.map((r) => ({ ...r, state: "asking", ask }));
                    await setRoster(h, ctx.roster);
                    const zoomed = await zoomIn();
                    const asking = await polishWaitFor(h, `(${ZOOM_BOX}?.placeholder ?? "").startsWith("Answer ")`, WAIT_MS);
                    const [ok, detail] = await sendThenEsc(ANSWER, "answeragent", 14);
                    return [zoomed && asking && ok, { zoomed, asking, ...detail }];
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
                await step("stop watching sends", () => unwatchSends(h));
                if (ctx.focusEmulated) {
                    await step("turn focus emulation off", () => h.cdp("Emulation.setFocusEmulationEnabled", { enabled: false }));
                }
                await step("drop the zoom", () =>
                    agentPage(h, `globalStore.set((await mod("app/view/agents/cockpitsessionstore.ts")).cockpitZoomAtom, null); return true;`)
                );
                if (ctx.qBlock != null) {
                    await step("publish a Stop", () => publishStatus(h, ctx, ctx.qBlock, { state: "idle", hook: "Stop" }));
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
