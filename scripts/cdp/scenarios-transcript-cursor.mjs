// Scenario `transcript-cursor` (Hotkey rethink, chunk 4): j/k and ↓/↑ walk the Rendered transcript's entries, Enter acts
// on the cursor entry (a tool call's body, a subagent's interior, a message's file link), Shift+G resumes following,
// the cursor is per agent and kept across a tree switch, it is not drawn while the box holds the keyboard, and the
// Cockpit zoom walks the same transcript with Shift+Enter opening it on the Agent surface. PgUp, PgDn, Home and End
// page the transcript, the zoom's, a subagent's view and a finished worker's transcript (a roster row with an ended
// worker's id, added for its step), and a cursor step under the pinned prompt bar lands below it. The roster is a
// working claude agent A (a real tab with no controller, so nothing runs) whose transcript holds enough finished turns
// to scroll, then a live turn with a message citing a temp file, a Bash call, a finished foreground subagent, a message
// taller than the view and a Grep;
// a second agent B with a short transcript; and an agent C whose transcript is empty, so its Rendered view draws no stop. Keys
// are dispatched as keydown events from page JS: CDP key events need page focus the WebView often lacks. Teardown
// restores the roster and the default view, closes the tabs and removes the temp dir.

import { appendFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
    agentPage,
    assistantText,
    closeTabs,
    focusAgent,
    makeTab,
    pinDefaultView,
    restoreDefaultView,
    restoreRoster,
    setRoster,
    toolResult,
    toolUse,
    userText,
    writeSubagent,
    writeSubagentMeta,
    writeTranscript,
} from "./agent-page-fixtures.mjs";
import { polishNap, polishWaitFor } from "./scenarios-shared.mjs";

const NAME = "transcript-cursor";
const MODEL_ID = "claude-opus-5-5";
const WAIT_MS = 10_000;
// the subagent list's first read polls every 2 s
const LIST_WAIT_MS = 20_000;
const KEY_GAP_MS = 120;
// finished turns before the live one: enough that the transcript scrolls at the verify viewport
const FILLER_TURNS = 14;
const FILE_LINES = 12;
const FILE_LINE = 3;
const SEC = 1_000;
const SHOT = (n, what) => `cdp-shots/${NAME}-${n}-${what}.png`;
const iso = (ms) => new Date(ms).toISOString();

const SURF = `document.querySelector("[data-cockpit-surface-wrap]")`;
const ZOOM = (id) => `document.querySelector('[data-cockpit-zoom=${JSON.stringify(id)}]')`;
const COCKPIT = `document.querySelector("[data-cockpit-surface]")`;
const PANE = `document.querySelector('aside[aria-label="Workspace"]')`;
const SUB_VIEW = `${SURF}?.querySelector("[data-subagent-view]")`;

// a message taller than the view, so paging must reach its middle; its first part's words find its stop
const TALL_MARK = "The long answer, part";
const TALL_PARTS = 48;
const tallText = (what) =>
    Array.from({ length: TALL_PARTS }, (_, i) => `${TALL_MARK} ${i + 1}: ${what} keeps its place while the reader pages through it.`).join("\n\n");
// a finished worker's transcript: enough turns to scroll
const ENDED_TURNS = 24;
// past the pinned bar's reveal, so its box is read settled
const BAR_SETTLE_MS = 400;

const BASH_ID = "toolu_cursor_bash";
const BASH_TITLE = "Count the stop actions";
const GREP_ID = "toolu_cursor_grep";
const SUB = {
    agentId: "fxcursorsub",
    toolUseId: "toolu_cursor_sub",
    type: "Explore",
    description: "Find the cursor's callers",
    prompt: "Find every caller of the transcript cursor.",
};

const KEY = {
    j: { key: "j", code: "KeyJ" },
    k: { key: "k", code: "KeyK" },
    down: { key: "ArrowDown", code: "ArrowDown" },
    up: { key: "ArrowUp", code: "ArrowUp" },
    left: { key: "ArrowLeft", code: "ArrowLeft" },
    right: { key: "ArrowRight", code: "ArrowRight" },
    enter: { key: "Enter", code: "Enter" },
    shiftEnter: { key: "Enter", code: "Enter", shiftKey: true },
    shiftG: { key: "G", code: "KeyG", shiftKey: true },
    pgUp: { key: "PageUp", code: "PageUp" },
    pgDn: { key: "PageDown", code: "PageDown" },
    home: { key: "Home", code: "Home" },
    end: { key: "End", code: "End" },
    i: { key: "i", code: "KeyI" },
    esc: { key: "Escape", code: "Escape" },
    ctrlTab: { key: "Tab", code: "Tab", ctrlKey: true },
    ctrlShiftTab: { key: "Tab", code: "Tab", ctrlKey: true, shiftKey: true },
    one: { key: "1", code: "Digit1" },
};

// the transcript cursor's stop for the docked ask card (transcriptcursormodel.ts' ASK_STOP)
const ASK_STOP = "ask";
// B's docked question in the zoom: two answers, the first picked by its digit
const ZOOM_QUESTION = {
    question: "Which layout should the zoom use?",
    header: "Layout",
    multiSelect: false,
    options: [
        { label: "Rail", description: "the tabs in a rail" },
        { label: "Strip", description: "the tabs in a strip" },
    ],
};

// a stop's kind from its key prefix (narrationtimeline.tsx, steprows.tsx): a step row linked to a subagent, or a
// subagent's finish notice, is a subagent row
const KIND_OF = `const kindOf = (s) => {
    const k = s.dataset.transcriptStop ?? "";
    if (s.hasAttribute("data-subagent") || k.startsWith("n")) return "subagent";
    if (/^(sh|s|i|c)\\d/.test(k)) return "tool";
    if (k.startsWith("m")) return "message";
    if (k.startsWith("u")) return "user";
    if (k.startsWith("a")) return "arc";
    if (k.startsWith("f")) return "fold";
    return k;
};`;

// the visible transcript under root: its stops in order, the drawn cursor and whether it is inside the scroll region's
// viewport, the scroll offset and the Latest pill; with the agent's stored key and the published nav's agent
const PROBE = (root, agentId) => `${KIND_OF}
    const C = await mod("app/view/agents/transcriptcursorstore.ts");
    const root = ${root};
    const key = globalStore.get(C.transcriptCursorAtom(${JSON.stringify(agentId)}));
    const nav = globalStore.get(C.transcriptNavAtom)?.agentId ?? null;
    const sc = [...(root?.querySelectorAll("[data-rendered-scroll]") ?? [])].find((e) => e.checkVisibility()) ?? null;
    if (sc == null) return { scroller: false, keys: [], cursor: null, at: -1, drawn: 0, key, nav };
    const stops = [...sc.querySelectorAll("[data-transcript-stop]")];
    const keys = stops.map((s) => s.dataset.transcriptStop);
    const drawn = [...sc.querySelectorAll("[data-transcript-cursor]")];
    const cur = drawn[0] ?? null;
    const box = sc.getBoundingClientRect();
    const r = cur?.getBoundingClientRect();
    const inView = r != null && (r.height <= box.height + 1
        ? r.top >= box.top - 1 && r.bottom <= box.bottom + 1
        : r.top < box.bottom && r.bottom > box.top);
    return {
        scroller: true,
        keys,
        kinds: stops.map(kindOf),
        cursor: cur?.dataset.transcriptStop ?? null,
        at: cur == null ? -1 : stops.indexOf(cur),
        kind: cur == null ? null : kindOf(cur),
        drawn: drawn.length,
        inView,
        scrollTop: Math.round(sc.scrollTop),
        pill: root.querySelector("[data-latest-pill]") != null,
        key,
        nav,
    };`;

const probe = (h, root, agentId) => agentPage(h, PROBE(root, agentId));

// waits for the probe to pass test(probe, v); test runs in the page from its source, so it reads Node values only
// through v
const probeUntil = (h, root, agentId, test, v = {}, ms = WAIT_MS) =>
    agentPage(
        h,
        `const read = async () => { ${PROBE(root, agentId)} };
        const test = ${test};
        const v = ${JSON.stringify(v)};
        let last = await read();
        const end = Date.now() + ${ms};
        while (!test(last, v) && Date.now() < end) {
            await nap(50);
            last = await read();
        }
        return { ok: test(last, v), ...last };`
    );

// keys on a non-editable host (the surface wrapper, or the Cockpit surface), focused first, so the transcript holds
// the keyboard
const pressOn = (h, host, keys) =>
    agentPage(
        h,
        `const el = ${host};
        if (el == null) return false;
        for (const k of ${JSON.stringify(keys)}) {
            el.focus();
            el.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...k }));
            await nap(${KEY_GAP_MS});
        }
        return true;`
    );

// a key on the focused element, as typing it would send
const pressFocused = (h, k) =>
    h.ev(`(() => {
        const t = document.activeElement ?? document.body;
        t.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...${JSON.stringify(k)} }));
        return true;
    })()`);

const where = (h) =>
    agentPage(
        h,
        `const model = agentsModel();
        const a = document.activeElement;
        const at = a === ${SURF} ? "wrap" : a?.matches?.("[data-rendered-composer] textarea") ? "box" : (a?.tagName ?? "none").toLowerCase();
        return { at, focusId: globalStore.get(model.focusIdAtom), surface: globalStore.get(model.surfaceAtom) };`
    );

const whereUntil = async (h, test) => {
    const end = Date.now() + WAIT_MS;
    let last = await where(h);
    while (!test(last) && Date.now() < end) {
        await polishNap(100);
        last = await where(h);
    }
    return { ok: test(last), ...last };
};

const focusOrder = (h) => agentPage(h, `return globalStore.get(agentsModel().focusOrderAtom);`);

// the key of a pair (forward, back) that steps from one id to its neighbour in order, or null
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

const setZoom = (h, id) =>
    agentPage(
        h,
        `globalStore.set((await mod("app/view/agents/cockpitsessionstore.ts")).cockpitZoomAtom, ${JSON.stringify(id)});
        return true;`
    );

// the visible scroller sel names: its offset, largest offset and height; with mark, the box of the stop holding that
// text against the view, and whether it covers the whole view (its middle on screen)
const SCROLL = (sel, mark) => `(() => {
    const sc = [...document.querySelectorAll(${JSON.stringify(sel)})].find((e) => e.checkVisibility());
    if (sc == null) return null;
    const box = sc.getBoundingClientRect();
    const pad = parseFloat(getComputedStyle(sc).scrollPaddingTop) || 0;
    const stop = ${JSON.stringify(mark ?? null)} == null ? null
        : [...sc.querySelectorAll("[data-transcript-stop]")].find((s) => (s.textContent ?? "").includes(${JSON.stringify(mark ?? "")})) ?? null;
    const r = stop?.getBoundingClientRect();
    return {
        top: Math.round(sc.scrollTop),
        max: sc.scrollHeight - sc.clientHeight,
        view: sc.clientHeight,
        covers: r != null && r.top < box.top + pad && r.bottom > box.bottom,
        pill: sc.parentElement?.querySelector("[data-latest-pill]") != null,
    };
})()`;

// waits for the scroller sel to pass test(s, v), read in the page from its source
const scrollUntil = (h, sel, test, v = {}, mark) =>
    agentPage(
        h,
        `const read = () => ${SCROLL(sel, mark)};
        const test = ${test};
        const v = ${JSON.stringify(v)};
        let last = read();
        const end = Date.now() + ${WAIT_MS};
        while (!(last != null && test(last, v)) && Date.now() < end) {
            await nap(50);
            last = read();
        }
        return { ok: last != null && test(last, v), ...last };`
    );

// PgUp a page from the end, Home to the top, PgDn a page from it, End back to the end, on the scroller sel from host
async function pageWalk(h, host, sel) {
    const until = (test, v) => scrollUntil(h, sel, test, v);
    const start = await until((s) => s.max > s.view && s.top >= s.max - 2);
    await pressOn(h, host, [KEY.pgUp]);
    const up = await until((s, v) => v.top - s.top > s.view / 2 && v.top - s.top <= s.view, { top: start.top });
    await pressOn(h, host, [KEY.home]);
    const home = await until((s) => s.top === 0);
    await pressOn(h, host, [KEY.pgDn]);
    const down = await until((s) => s.top > s.view / 2 && s.top <= s.view);
    await pressOn(h, host, [KEY.end]);
    const end = await until((s) => s.top >= s.max - 2);
    const ok = start.ok && up.ok && home.ok && down.ok && end.ok;
    return { ok, view: start.view, max: start.max, tops: [start.top, up.top, home.top, down.top, end.top] };
}

// the pinned prompt bar's bottom (null while it is not drawn) and the top of the cursor's row, in the root's transcript;
// tall: the row is taller than the view, so a step up onto it shows its end, never its top
const BAR = (root) => `(() => {
    const root = ${root};
    const sc = [...(root?.querySelectorAll("[data-rendered-scroll]") ?? [])].find((e) => e.checkVisibility());
    const bar = root?.querySelector("[data-pinned-prompt]")?.getBoundingClientRect();
    const cur = sc?.querySelector("[data-transcript-cursor]")?.getBoundingClientRect();
    return {
        bar: bar != null && bar.height > 0 ? Math.round(bar.bottom) : null,
        row: cur == null ? null : Math.round(cur.top),
        tall: cur != null && sc != null && cur.height > sc.clientHeight,
    };
})()`;

const stepHead = (root, key) => `${root}?.querySelector('[data-transcript-stop=${JSON.stringify(key)}] [data-step-head]')`;
const expanded = (h, root, key) => h.ev(`${stepHead(root, key)}?.getAttribute("aria-expanded") ?? null`);

// A's live turn: the user's ask, a message citing the file, a Bash call, a finished foreground subagent, a message,
// then a Grep, so the newest stop is a tool call
function liveTurn(file, t) {
    return [
        userText("Walk the transcript cursor over the live turn.", { ts: iso(t) }),
        assistantText(`The cursor's rules start in \`${file}:${FILE_LINE}\`; I count the stop actions first.`, { ts: iso(t + 2 * SEC) }),
        // not a test run: the Rendered view opens a test card's body by itself
        toolUse(BASH_ID, "Bash", { command: "rg -c data-stop-action frontend/app/view/agents", description: BASH_TITLE }, { ts: iso(t + 3 * SEC) }),
        toolResult(BASH_ID, "steprows.tsx:2\nshellrunrow.tsx:1\nmarkdownmessage.tsx:1", { ts: iso(t + 5 * SEC) }),
        toolUse(SUB.toolUseId, "Agent", { subagent_type: SUB.type, description: SUB.description, prompt: SUB.prompt }, { ts: iso(t + 6 * SEC) }),
        toolResult(SUB.toolUseId, `${SUB.description}: done.`, {
            ts: iso(t + 20 * SEC),
            toolUseResult: { status: "completed", agentId: SUB.agentId },
        }),
        assistantText("The callers are in the Rendered view and the zoom. Now the folds.", { ts: iso(t + 22 * SEC) }),
        assistantText(tallText("the transcript"), { ts: iso(t + 22.5 * SEC) }),
        toolUse(GREP_ID, "Grep", { pattern: "data-transcript-stop", path: "frontend/" }, { ts: iso(t + 23 * SEC) }),
        toolResult(GREP_ID, "frontend/app/view/agents/narrationtimeline.tsx", { ts: iso(t + 24 * SEC) }),
    ];
}

function writeFixture(dir, tag) {
    const repo = join(dir, "repo");
    mkdirSync(join(repo, "cursor"), { recursive: true });
    const filePath = join(repo, "cursor", "cursor.go");
    writeFileSync(filePath, Array.from({ length: FILE_LINES }, (_, i) => (i === 0 ? "package cursor" : `// line ${i + 1}`)).join("\n") + "\n");
    const file = filePath.replace(/\\/g, "/");
    const now = Date.now();
    const t0 = now - 60 * 60 * SEC;
    const filler = Array.from({ length: FILLER_TURNS }, (_, i) => [
        userText(`Question ${i + 1}: what does step ${i + 1} of the walk do?`, { ts: iso(t0 + i * 60 * SEC) }),
        assistantText(`Step ${i + 1} moves the cursor one entry and keeps it in view, so the reader never loses it.`, {
            ts: iso(t0 + i * 60 * SEC + 10 * SEC),
        }),
    ]).flat();
    const tLive = now - 60 * SEC;
    const aName = `cursor-a-${tag}`;
    const aPath = writeTranscript(dir, aName, [...filler, ...liveTurn(file, tLive)]);
    writeSubagent(dir, aName, SUB.agentId, [
        userText(SUB.prompt, { ts: iso(tLive + 7 * SEC) }),
        toolUse(`${SUB.toolUseId}_c0`, "Grep", { pattern: "useTranscriptCursor" }, { ts: iso(tLive + 8 * SEC) }),
        toolResult(`${SUB.toolUseId}_c0`, "renderedview.tsx", { ts: iso(tLive + 9 * SEC) }),
        // the closing reply, which a finished turn's fold leaves drawn, taller than the view
        assistantText(`${SUB.description}: done.\n\n${tallText("the subagent's view")}`, { ts: iso(tLive + 19 * SEC) }),
    ]);
    writeSubagentMeta(dir, aName, SUB.agentId, {
        agentType: SUB.type,
        description: SUB.description,
        toolUseId: SUB.toolUseId,
        requestShape: "foreground",
        finished: true,
    });
    const bPath = writeTranscript(dir, `cursor-b-${tag}`, [
        userText("Summarise the cursor change.", { ts: iso(now - 5 * 60 * SEC) }),
        assistantText("The cursor walks entries and Enter acts on them.", { ts: iso(now - 4 * 60 * SEC) }),
    ]);
    const endedPath = writeTranscript(
        dir,
        `cursor-ended-${tag}`,
        Array.from({ length: ENDED_TURNS }, (_, i) => [
            userText(`Task step ${i + 1}: wire the next part.`, { ts: iso(t0 + i * 60 * SEC) }),
            assistantText(`Step ${i + 1} is wired and its test passes.`, { ts: iso(t0 + i * 60 * SEC + 10 * SEC) }),
        ]).flat()
    );
    // C's transcript: written, but with no entry yet
    const cPath = join(dir, `cursor-c-${tag}.jsonl`);
    writeFileSync(cPath, "");
    return { file, aPath, bPath, cPath, aName, endedPath };
}

export default function (_kit) {
    return [
        {
            name: NAME,
            surface: "agent",
            async arrange(h) {
                const tag = Date.now().toString(36);
                const ctx = { tabIds: [], dir: mkdtempSync(join(tmpdir(), "verify-transcript-cursor-")) };
                // a throw past this point still returns ctx, so teardown removes whatever was already made
                try {
                    Object.assign(ctx, writeFixture(ctx.dir, tag));
                    await h.goto("agent");
                    await pinDefaultView(h, "rendered");
                    const a = await makeTab(h, ctx, { label: `cursor-a-${tag}`, blockMeta: { view: "term", controller: null } });
                    const b = await makeTab(h, ctx, { label: `cursor-b-${tag}`, blockMeta: { view: "term", controller: null } });
                    const c = await makeTab(h, ctx, { label: `cursor-c-${tag}`, blockMeta: { view: "term", controller: null } });
                    Object.assign(ctx, { aId: a.tabId, bId: b.tabId, cId: c.tabId, bBlockId: b.blockId });
                    const row = (id, name, extra) => ({
                        id,
                        name,
                        project: "fx-cursor",
                        task: "transcript cursor fixture",
                        agent: "claude",
                        model: MODEL_ID,
                        ...extra,
                    });
                    // C first, so j from it has a neighbour to step to; A working, so its last turn is live and stays
                    // on the Cockpit's board
                    ctx.roster = [
                        row(c.tabId, `cursor-c-${tag}`, { state: "idle", idleSince: Date.now(), blockId: c.blockId, transcriptPath: ctx.cPath }),
                        row(a.tabId, `cursor-a-${tag}`, { state: "working", activeMs: 60_000, blockId: a.blockId, transcriptPath: ctx.aPath }),
                        row(b.tabId, `cursor-b-${tag}`, { state: "idle", idleSince: Date.now(), blockId: b.blockId, transcriptPath: ctx.bPath }),
                    ];
                    // a done task's worker, read back from its transcript; joins the roster only for its step
                    ctx.endedRow = row(`ended:fx-cursor-${tag}:t-1`, `cursor-ended-${tag}`, {
                        state: "idle",
                        idleSince: Date.now(),
                        transcriptPath: ctx.endedPath,
                    });
                    await setRoster(h, ctx.roster);
                    for (const id of [ctx.aId, ctx.bId, ctx.cId]) {
                        await setView(h, id, "rendered");
                    }
                    await focusAgent(h, ctx.aId);
                    const ready = `(() => {
                        const v = ${SURF}?.querySelector("[data-rendered-view]");
                        return v?.querySelector('[data-transcript-stop] [data-subagent-open]') != null &&
                            v.querySelector("[data-file-link]") != null &&
                            v.querySelector(${JSON.stringify(`[data-transcript-stop] [data-step-head][aria-expanded]`)}) != null;
                    })()`;
                    if (!(await polishWaitFor(h, ready, LIST_WAIT_MS))) {
                        throw new Error("A's Rendered view never drew its subagent row, file link and tool call");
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
                // a page without OS focus fires no focus events, and the cursor hides on them while a field is focused
                await h.cdp("Emulation.setFocusEmulationEnabled", { enabled: true });
                ctx.focusEmulated = true;
                const { aId, bId, cId } = ctx;
                const agentA = (test, v) => probeUntil(h, SURF, aId, test, v);
                const append = (...lines) => appendFileSync(ctx.aPath, lines.join("\n") + "\n");

                // the stop key of A's first stop of a kind whose element matches sel, from its live turn
                const stopKey = (sel) =>
                    h.ev(`(() => {
                        const sc = [...(${SURF}?.querySelectorAll("[data-rendered-scroll]") ?? [])].find((e) => e.checkVisibility());
                        const el = [...(sc?.querySelectorAll(${JSON.stringify(sel)}) ?? [])].pop();
                        return el?.closest("[data-transcript-stop]")?.dataset.transcriptStop ?? null;
                    })()`);
                // walks the cursor to want with j/k on host, one press per stop
                const walkTo = async (host, root, want) => {
                    for (let i = 0; i < 40; i++) {
                        const p = await probe(h, root, aId);
                        const to = p.keys?.indexOf(want) ?? -1;
                        if (to < 0) {
                            return { ok: false, reason: `${want} is not drawn`, p };
                        }
                        if (p.at === to) {
                            return { ok: true, p };
                        }
                        await pressOn(h, host, [p.at < 0 || p.at > to ? KEY.k : KEY.j]);
                    }
                    return { ok: false, reason: "never reached" };
                };

                await step("j/k and ↓/↑ walk entries: one stop per press over a message, a tool call and a subagent row, the cursor in view after each", async () => {
                    const start = await agentA((p) => p.cursor != null && p.at === p.keys.length - 1 && p.key == null);
                    const presses = [KEY.k, KEY.k, KEY.k, KEY.k, KEY.down, KEY.down, KEY.up, KEY.j];
                    const deltas = { k: -1, ArrowUp: -1, j: 1, ArrowDown: 1 };
                    const seen = [];
                    let prev = start;
                    let ok = start.ok;
                    for (const k of presses) {
                        await pressOn(h, SURF, [k]);
                        const want = prev.at + deltas[k.key];
                        const p = await agentA((q, v) => q.at === v.want && q.inView, { want });
                        seen.push({ key: k.key, at: p.at, want, kind: p.kind, inView: p.inView });
                        ok &&= p.ok;
                        prev = p;
                    }
                    const kinds = new Set(seen.map((s) => s.kind));
                    await h.shot(SHOT(1, "walk"));
                    ok &&= ["message", "tool", "subagent"].every((k) => kinds.has(k));
                    return [ok, { start: { at: start.at, n: start.keys?.length, kind: start.kind }, seen }];
                });

                await step("k off the newest stops auto-follow: an appended entry leaves the cursor and scroll where they were, and the Latest pill shows", async () => {
                    await pressOn(h, SURF, [KEY.k]);
                    const before = await agentA((p) => p.cursor != null && p.pill);
                    append(assistantText("A late note that lands while the reader is up the transcript."));
                    const after = await agentA((p, v) => p.keys.length > v.n, { n: before.keys.length });
                    await polishNap(300);
                    const settled = await probe(h, SURF, aId);
                    await h.shot(SHOT(2, "released"));
                    const ok =
                        before.ok &&
                        after.ok &&
                        settled.cursor === before.cursor &&
                        settled.key === before.cursor &&
                        Math.abs(settled.scrollTop - before.scrollTop) <= 2 &&
                        settled.pill;
                    return [ok, { before: { cursor: before.cursor, scrollTop: before.scrollTop, pill: before.pill }, settled: { cursor: settled.cursor, key: settled.key, scrollTop: settled.scrollTop, pill: settled.pill, n: settled.keys.length } }];
                });

                await step("Shift+G resumes following: the cursor is on the newest stop, the pill is gone, and a further appended entry takes the cursor", async () => {
                    await pressOn(h, SURF, [KEY.shiftG]);
                    const newest = await agentA((p) => p.key == null && p.at === p.keys.length - 1 && !p.pill);
                    append(assistantText("Another note, which the cursor follows."));
                    // in view too: the new entry glides in
                    const followed = await agentA((p, v) => p.keys.length > v.n && p.at === p.keys.length - 1 && p.key == null && p.inView, { n: newest.keys.length });
                    await h.shot(SHOT(3, "following"));
                    return [
                        newest.ok && followed.ok && followed.inView,
                        { newest: { at: newest.at, n: newest.keys?.length, pill: newest.pill, key: newest.key }, followed: { at: followed.at, n: followed.keys?.length, cursor: followed.cursor, inView: followed.inView } },
                    ];
                });

                const A_SCROLL = "[data-cockpit-surface-wrap] [data-rendered-scroll]";
                const TALL_FIRST = `${TALL_MARK} 1:`;

                await step("PgUp and PgDn page the transcript: each press moves a page, a message taller than the view shows its middle, nothing is drawn as the cursor, and j then lands on a stop in view", async () => {
                    await pressOn(h, SURF, [KEY.shiftG]);
                    const start = await scrollUntil(h, A_SCROLL, (s) => s.top >= s.max - 2 && !s.pill);
                    const tops = [start.top];
                    let paged = start.ok;
                    let covered = false;
                    for (let i = 0; i < 6 && !covered; i++) {
                        await pressOn(h, SURF, [KEY.pgUp]);
                        const s = await scrollUntil(h, A_SCROLL, (q, v) => v.top - q.top > q.view / 2 && v.top - q.top <= q.view, { top: tops.at(-1) }, TALL_FIRST);
                        paged &&= s.ok;
                        covered = s.covers;
                        tops.push(s.top);
                    }
                    const released = await probe(h, SURF, aId);
                    await h.shot(SHOT(3, "paged-middle"));
                    await pressOn(h, SURF, [KEY.pgDn]);
                    const down = await scrollUntil(h, A_SCROLL, (q, v) => q.top - v.top > q.view / 2 && q.top - v.top <= q.view, { top: tops.at(-1) });
                    await pressOn(h, SURF, [KEY.j]);
                    const stepped = await agentA((p) => p.cursor != null && p.inView);
                    const ok = paged && covered && released.key == null && released.drawn === 0 && released.pill && down.ok && stepped.ok;
                    return [ok, { tops, covered, released: { key: released.key, drawn: released.drawn, pill: released.pill }, down: down.top, stepped: { cursor: stepped.cursor, inView: stepped.inView } }];
                });

                await step("Home shows the top of what is loaded; End is following the newest again", async () => {
                    await pressOn(h, SURF, [KEY.home]);
                    const home = await scrollUntil(h, A_SCROLL, (s) => s.top === 0 && s.pill);
                    await h.shot(SHOT(3, "home"));
                    await pressOn(h, SURF, [KEY.end]);
                    const end = await agentA((p) => p.key == null && p.at === p.keys.length - 1 && !p.pill);
                    const bottom = await scrollUntil(h, A_SCROLL, (s) => s.top >= s.max - 2);
                    await h.shot(SHOT(3, "end"));
                    return [home.ok && end.ok && bottom.ok, { home: home.top, end: { at: end.at, n: end.keys?.length, key: end.key, pill: end.pill }, bottom: bottom.top }];
                });

                await step("in the message box PgUp and Home stay the box's: the transcript does not move", async () => {
                    await pressOn(h, SURF, [KEY.pgUp]);
                    const before = await scrollUntil(h, A_SCROLL, (s) => s.top < s.max - 2);
                    await pressOn(h, SURF, [KEY.i]);
                    const inBox = await whereUntil(h, (s) => s.at === "box");
                    await pressFocused(h, KEY.pgUp);
                    await pressFocused(h, KEY.home);
                    await polishNap(300);
                    const after = await scrollUntil(h, A_SCROLL, () => true);
                    // out of the box without Esc, which a working agent's box takes as stop
                    await h.ev(`document.activeElement?.blur?.()`);
                    await pressOn(h, SURF, [KEY.shiftG]);
                    return [before.ok && inBox.ok && after.top === before.top, { before: before.top, inBox: inBox.at, after: after.top }];
                });

                await step("the pinned prompt bar: a cursor step up the latest turn leaves its row's top in view below the bar", async () => {
                    await agentA((p) => p.key == null && p.at === p.keys.length - 1);
                    const seen = [];
                    // up past the tall message to the rows above it, which a step brings in at the top
                    for (let i = 0; i < 6; i++) {
                        await pressOn(h, SURF, [KEY.k]);
                        await polishNap(BAR_SETTLE_MS);
                        seen.push(await h.ev(BAR(SURF)));
                    }
                    await h.shot(SHOT(3, "pinned-bar"));
                    const barred = seen.filter((b) => b.bar != null && b.row != null && !b.tall);
                    await pressOn(h, SURF, [KEY.shiftG]);
                    return [barred.length >= 2 && barred.every((b) => b.row >= b.bar - 1), { seen }];
                });

                await step("Enter on a tool call: its body opens, and a second Enter closes it", async () => {
                    // the Bash row is the live turn's first expandable step that is not the subagent's
                    const bash = await h.ev(`(() => {
                        const sc = [...(${SURF}?.querySelectorAll("[data-rendered-scroll]") ?? [])].find((e) => e.checkVisibility());
                        const rows = [...(sc?.querySelectorAll("[data-step][data-transcript-stop]:not([data-subagent])") ?? [])];
                        const row = rows.find((r) => (r.textContent ?? "").includes(${JSON.stringify(BASH_TITLE)})) ?? null;
                        return row?.dataset.transcriptStop ?? null;
                    })()`);
                    ctx.bashKey = bash;
                    const at = await walkTo(SURF, SURF, bash);
                    const closed = await expanded(h, SURF, bash);
                    await pressOn(h, SURF, [KEY.enter]);
                    const opened = await polishWaitFor(h, `${stepHead(SURF, bash)}?.getAttribute("aria-expanded") === "true"`, WAIT_MS);
                    await h.shot(SHOT(4, "tool-open"));
                    await pressOn(h, SURF, [KEY.enter]);
                    const reclosed = await polishWaitFor(h, `${stepHead(SURF, bash)}?.getAttribute("aria-expanded") === "false"`, WAIT_MS);
                    await h.shot(SHOT(4, "tool-closed"));
                    return [bash != null && at.ok && closed === "false" && opened && reclosed, { bash, at: at.ok, closed, opened, reclosed }];
                });

                await step("Enter on a subagent row: the subagent interior opens; Esc returns with the cursor on the same row", async () => {
                    const sub = await stopKey(`[data-subagent="${SUB.agentId}"]`);
                    const at = await walkTo(SURF, SURF, sub);
                    await pressOn(h, SURF, [KEY.enter]);
                    const opened = await polishWaitFor(h, `${SUB_VIEW}?.getAttribute("data-subagent-view") === ${JSON.stringify(SUB.agentId)}`, WAIT_MS);
                    await h.shot(SHOT(5, "subagent-open"));
                    await pressFocused(h, KEY.esc);
                    const back = await agentA((p, v) => p.cursor === v.sub && p.inView, { sub });
                    const closed = await h.ev(`${SUB_VIEW} == null`);
                    await h.shot(SHOT(5, "subagent-back"));
                    return [sub != null && at.ok && opened && back.ok && closed, { sub, at: at.ok, opened, back: { cursor: back.cursor, key: back.key, inView: back.inView }, closed }];
                });

                await step("a subagent's view pages: PgUp a page from its end, Home to its top, PgDn a page from there, End back to its end", async () => {
                    const sub = await stopKey(`[data-subagent="${SUB.agentId}"]`);
                    const at = await walkTo(SURF, SURF, sub);
                    await pressOn(h, SURF, [KEY.enter]);
                    const opened = await polishWaitFor(h, `${SUB_VIEW}?.getAttribute("data-subagent-view") === ${JSON.stringify(SUB.agentId)}`, WAIT_MS);
                    const walk = await pageWalk(h, SURF, "[data-cockpit-surface-wrap] [data-subagent-scroll]");
                    await h.shot(SHOT(5, "subagent-paged"));
                    await pressFocused(h, KEY.esc);
                    const closed = await polishWaitFor(h, `${SUB_VIEW} == null`, WAIT_MS);
                    return [sub != null && at.ok && opened && walk.ok && closed, { sub, at: at.ok, opened, walk, closed }];
                });

                await step("Enter on a file link: the message's File tab opens beside the transcript with its code peek", async () => {
                    const msg = await stopKey(`[data-file-link]`);
                    const at = await walkTo(SURF, SURF, msg);
                    await h.ev(`getSelection().removeAllRanges()`);
                    await pressOn(h, SURF, [KEY.enter]);
                    const tabKey = `file:${ctx.file}`;
                    const card = await polishWaitFor(
                        h,
                        `${PANE}?.querySelector(${JSON.stringify(`[data-workspace-tab="${tabKey}"]`)}) != null && ${PANE}?.querySelector('[data-code-peek][data-peek-variant="tab"] .monaco-editor') != null`,
                        WAIT_MS
                    );
                    const beside = await probe(h, SURF, aId);
                    await h.shot(SHOT(6, "file-link"));
                    // closed again, so the agent switch below remounts no editor
                    await agentPage(
                        h,
                        `(await mod("app/view/agents/workspacestore.ts")).closeWorkspaceTab(${JSON.stringify(aId)}, ${JSON.stringify(tabKey)});
                        return true;`
                    );
                    const gone = await polishWaitFor(h, `${PANE}?.querySelector(${JSON.stringify(`[data-workspace-tab="${tabKey}"]`)}) == null`, WAIT_MS);
                    return [
                        msg != null && at.ok && card && beside.scroller && beside.cursor === msg && gone,
                        { msg, at: at.ok, card, transcript: beside.scroller, cursor: beside.cursor, gone },
                    ];
                });

                await step("cursor kept across agent switch: → to B and ← back, then Ctrl+Tab and back, keep A's cursor on the same stop; the keys moved the tree", async () => {
                    const want = (await probe(h, SURF, aId)).cursor;
                    const order = await focusOrder(h);
                    const arrows = stepKey(order, aId, bId, [KEY.right, KEY.left], false);
                    const back = stepKey(order, bId, aId, [KEY.right, KEY.left], false);
                    const tab = stepKey(order, aId, bId, [KEY.ctrlTab, KEY.ctrlShiftTab], true);
                    const tabBack = stepKey(order, bId, aId, [KEY.ctrlTab, KEY.ctrlShiftTab], true);
                    if (arrows == null || back == null || tab == null || tabBack == null) {
                        return [false, { reason: "A and B are not neighbours in the focus order", order }];
                    }
                    const hop = async (k, to) => {
                        await pressOn(h, SURF, [k]);
                        const w = await whereUntil(h, (s) => s.focusId === to);
                        const p = await agentA((q, v) => !v.onA || q.cursor === v.want, { onA: to === aId, want });
                        return { ok: w.ok && (to !== aId || p.ok), focusId: w.focusId, keyA: p.key, cursor: to === aId ? p.cursor : undefined };
                    };
                    const toB = await hop(arrows, bId);
                    await h.shot(SHOT(7, "agent-b"));
                    const toA = await hop(back, aId);
                    const tabB = await hop(tab, bId);
                    const tabA = await hop(tabBack, aId);
                    await h.shot(SHOT(7, "agent-a-back"));
                    const hops = [toB, toA, tabB, tabA];
                    const ok = want != null && hops.every((x) => x.ok && x.keyA === want);
                    return [ok, { want, keys: [arrows.key, back.key, "Ctrl+Tab", "Ctrl+Shift+Tab"], hops }];
                });

                // on B, which is idle: Esc in a working agent's box is not the way out
                await step("not drawn in the box: after i no stop carries a drawn cursor; Esc (idle) brings it back", async () => {
                    const agentB = (test, v) => probeUntil(h, SURF, bId, test, v);
                    await agentPage(h, `globalStore.set(agentsModel().focusIdAtom, ${JSON.stringify(bId)}); return true;`);
                    const atB = await whereUntil(h, (s) => s.focusId === bId && s.at === "wrap");
                    const before = await agentB((p) => p.drawn === 1);
                    await pressOn(h, SURF, [KEY.i]);
                    const inBox = await whereUntil(h, (s) => s.at === "box");
                    const hidden = await agentB((p) => p.drawn === 0);
                    await h.shot(SHOT(8, "box"));
                    await pressFocused(h, KEY.esc);
                    const out = await whereUntil(h, (s) => s.at === "wrap");
                    const shown = await agentB((p, v) => p.drawn === 1 && p.cursor === v.want, { want: before.cursor });
                    await h.shot(SHOT(8, "box-left"));
                    const ok = atB.ok && before.ok && inBox.ok && hidden.ok && out.ok && shown.ok;
                    return [ok, { atB: atB.ok, before: before.cursor, inBox: inBox.at, hidden: hidden.drawn, out: out.at, shown: { drawn: shown.drawn, cursor: shown.cursor } }];
                });

                await step("a finished worker's transcript pages: PgUp a page from its end, Home to its top, PgDn a page from there, End back to its end", async () => {
                    await setRoster(h, [...ctx.roster, ctx.endedRow]);
                    try {
                        await focusAgent(h, ctx.endedRow.id);
                        const shown = await polishWaitFor(h, `${SURF}?.querySelector("[data-ended-scroll]") != null`, WAIT_MS);
                        const walk = await pageWalk(h, SURF, "[data-cockpit-surface-wrap] [data-ended-scroll]");
                        await h.shot(SHOT(9, "ended-paged"));
                        return [shown && walk.ok, { shown, walk }];
                    } finally {
                        await setRoster(h, ctx.roster);
                        await focusAgent(h, aId);
                    }
                });

                await step("no stops: j on a Rendered agent with an empty transcript steps the tree", async () => {
                    const order = await focusOrder(h);
                    const next = order[order.indexOf(cId) + 1] ?? null;
                    await agentPage(h, `globalStore.set(agentsModel().focusIdAtom, ${JSON.stringify(cId)}); return true;`);
                    const atC = await whereUntil(h, (s) => s.focusId === cId);
                    const view = await probeUntil(h, SURF, cId, (p) => p.scroller === false || p.keys?.length === 0);
                    const rendered = await h.ev(`${SURF}?.querySelector("[data-rendered-view]") != null`);
                    await h.shot(SHOT(9, "no-stops"));
                    await pressOn(h, SURF, [KEY.j]);
                    const moved = await whereUntil(h, (s) => s.focusId === next);
                    return [
                        next != null && atC.ok && view.ok && view.nav !== cId && rendered && moved.ok,
                        { order, next, atC: atC.focusId, stops: view.keys?.length ?? 0, nav: view.nav, rendered, moved: moved.focusId },
                    ];
                });

                await step("zoom: j/k walk the zoom's transcript, Enter expands the cursor's tool call without leaving the Cockpit, Shift+Enter lands on the Agent surface with that session", async () => {
                    await focusAgent(h, aId);
                    await h.goto("cockpit");
                    await setZoom(h, aId);
                    const zoom = ZOOM(aId);
                    const zp = (test, v) => probeUntil(h, zoom, aId, test, v);
                    // the zoom's view publishes the nav, and draws A's stored cursor
                    const start = await zp((p, v) => p.scroller && p.nav === v.aId && p.cursor != null, { aId });
                    // k first: a cursor following on the newest stop has no stop below it
                    await pressOn(h, COCKPIT, [KEY.k]);
                    const up = await zp((p, v) => p.at === v.at - 1, { at: start.at });
                    await pressOn(h, COCKPIT, [KEY.j]);
                    const down = await zp((p, v) => p.at === v.at, { at: start.at });
                    await h.shot(SHOT(10, "zoom-walk"));
                    const at = await walkTo(COCKPIT, zoom, ctx.bashKey);
                    await pressOn(h, COCKPIT, [KEY.enter]);
                    const opened = await polishWaitFor(h, `${stepHead(zoom, ctx.bashKey)}?.getAttribute("aria-expanded") === "true"`, WAIT_MS);
                    const still = await where(h);
                    await h.shot(SHOT(10, "zoom-enter"));
                    await pressOn(h, COCKPIT, [KEY.shiftEnter]);
                    const landed = await whereUntil(h, (s) => s.surface === "agent" && s.focusId === aId);
                    await h.shot(SHOT(10, "zoom-shift-enter"));
                    const ok = start.ok && down.ok && up.ok && at.ok && opened && still.surface === "cockpit" && landed.ok;
                    return [ok, { start: start.at, down: down.at, up: up.at, at: at.ok, opened, surfaceAfterEnter: still.surface, landed }];
                });

                await step("zoom: PgUp pages the zoom's transcript from its end, Home goes to its top, PgDn a page from there, End follows the newest again", async () => {
                    await h.goto("cockpit");
                    await setZoom(h, aId);
                    const zoom = ZOOM(aId);
                    const ready = await probeUntil(h, zoom, aId, (p, v) => p.scroller && p.nav === v.aId, { aId });
                    // Shift+G first: the step before left A's cursor up the transcript
                    await pressOn(h, COCKPIT, [KEY.shiftG]);
                    const walk = await pageWalk(h, COCKPIT, `[data-cockpit-zoom=${JSON.stringify(aId)}] [data-rendered-scroll]`);
                    const following = await probeUntil(h, zoom, aId, (p) => p.key == null && !p.pill && p.at === p.keys.length - 1);
                    await h.shot(SHOT(10, "zoom-paged"));
                    return [ready.ok && walk.ok && following.ok, { ready: ready.ok, walk, following: { key: following.key, pill: following.pill, at: following.at } }];
                });

                // A stays the Agent surface's focused agent, mounted off-screen, so the keys must answer the zoomed B
                await step("zoom, docked question: with no cursor entry to act on, 1 picks the answer and Enter sends it; the session stays zoomed", async () => {
                    await h.goto("cockpit");
                    const zoom = ZOOM(bId);
                    const ask = { questions: [ZOOM_QUESTION], oref: `block:${ctx.bBlockId}`, askId: `fx-cursor-ask-${Date.now().toString(36)}` };
                    // B asks first: idle, it sits off the board, and the Cockpit drops a zoom of a session off the board
                    await agentPage(
                        h,
                        `const D = await mod("app/view/agents/devmock.ts");
                        globalStore.set(D.devMockAgentsAtom, (prev) => prev.map((a) =>
                            a.id === ${JSON.stringify(bId)} ? { ...a, state: "asking", ask: ${JSON.stringify(ask)} } : a));
                        return true;`
                    );
                    await polishWaitFor(h, `${COCKPIT}?.querySelector(${JSON.stringify(`[data-cockpit-stop="${bId}"]`)}) != null`, WAIT_MS);
                    await setZoom(h, bId);
                    const ASK = `${zoom}?.querySelector("[data-rendered-ask]")`;
                    const docked = await polishWaitFor(h, `${ASK} != null`, WAIT_MS);
                    // following, the cursor rests on the ask card, the transcript's last stop, which passes Enter down
                    const cursor = await probeUntil(h, zoom, bId, (p, v) => p.nav === v.bId && (p.cursor == null || p.cursor === v.stop), { bId, stop: ASK_STOP });
                    // the answer goes to B's pty, which it has none of, so the call is caught here
                    await agentPage(
                        h,
                        `const { RpcApi } = await mod("app/store/wshclientapi.ts");
                        window.__zoomAnswer = { orig: RpcApi.AnswerAgentCommand, calls: [] };
                        RpcApi.AnswerAgentCommand = async (_c, data) => { window.__zoomAnswer.calls.push(data); };
                        return true;`
                    );
                    let calls;
                    let picked;
                    try {
                        await pressOn(h, COCKPIT, [KEY.one]);
                        picked = await polishWaitFor(h, `${ASK}?.querySelector('[data-ask-option="0"][data-picked]') != null`, WAIT_MS);
                        await h.shot(SHOT(11, "zoom-ask-picked"));
                        await pressOn(h, COCKPIT, [KEY.enter]);
                        await polishWaitFor(h, `(window.__zoomAnswer?.calls.length ?? 0) > 0`, WAIT_MS);
                        calls = await h.ev(`window.__zoomAnswer?.calls ?? []`);
                    } finally {
                        await agentPage(
                            h,
                            `const { RpcApi } = await mod("app/store/wshclientapi.ts");
                            if (window.__zoomAnswer) RpcApi.AnswerAgentCommand = window.__zoomAnswer.orig;
                            delete window.__zoomAnswer;
                            return true;`
                        );
                    }
                    await polishNap(300);
                    const after = await agentPage(
                        h,
                        `return {
                            surface: globalStore.get(agentsModel().surfaceAtom),
                            zoomed: globalStore.get((await mod("app/view/agents/cockpitsessionstore.ts")).cockpitZoomAtom),
                        };`
                    );
                    await h.shot(SHOT(11, "zoom-ask-sent"));
                    // a picked option goes out as its index, to B's ask
                    const sent = calls[0];
                    const ok =
                        docked &&
                        cursor.ok &&
                        picked &&
                        calls.length === 1 &&
                        sent?.askid === ask.askId &&
                        JSON.stringify(sent?.answers) === JSON.stringify([{ selectedindexes: [0] }]) &&
                        after.surface === "cockpit" &&
                        after.zoomed === bId;
                    return [ok, { docked, cursor: { nav: cursor.nav, cursor: cursor.cursor }, picked, calls, after }];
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
                await step("end the zoom", () => setZoom(h, null));
                await step("close the subagent view", () =>
                    agentPage(h, `globalStore.set((await mod("app/view/agents/subagentsstore.ts")).focusSubagentAtom, null); return true;`)
                );
                await step("restore the default view", () => restoreDefaultView(h));
                await step("restore the roster", () => restoreRoster(h));
                await step("drop the focus", () => agentPage(h, `globalStore.set(agentsModel().focusIdAtom, undefined); return true;`));
                await step("close the tabs", () => closeTabs(h, ctx));
                await step("remove the temp dir", () => rmSync(ctx.dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
                await step("go home", () => h.goto("cockpit"));
            },
        },
    ];
}
