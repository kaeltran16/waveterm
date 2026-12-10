// Scenario `cockpit-polish`: the Cockpit polish's boards (docs/superpowers/plans/2026-12-01-cockpit-polish.md) on
// cockpit-thumbs' fixture, whose arrange and teardown it reuses. It adds only what a board needs and the fixture
// lacks: for `states`, a failed run under the NAS session, and under Next steps a live run with a long title and a
// long session name; both go again at the step's end.
//
// Steps: main (the Main board: runtime glyph, project after the name, the ask box, footers as title, stage and count,
// the grip on the selected tile only, Idle chips, the Hub button), states (the States board: failed and live run tones,
// the longest name and run title truncating with chip and age kept, a narrowed tile dropping its project and its
// footer's title and count, leaving the stage whole, the hover edge and grip), selection (the Selection board: the
// selected tile's tinted header and listed runs, and moving the selection folding the previous footer back), motion
// (the Motion board: the scan line and the breath across driver ticks on the working and asking tiles only, a tile
// turning asks breathing from no glow, no infinite CSS animation in a tile, a dismissed tile gone and the ring at a new
// stop within Ambient's timings, and under reduced motion, from the OS query and from the window:reducedmotion setting
// alone, no loop and an instant ring, the setting also landing a modal's fade at once), fill (a tile whose last turn is
// short drawing rows from earlier turns up to its transcript area's top, at its seed and made taller), cheatsheet (the
// shortcut cheatsheet grouped by the dispatcher's layers, listing a binding from each hotkey-rethink chunk).

import { agentPage } from "./agent-page-fixtures.mjs";
import {
    CHANNEL,
    cockpitThumbs,
    GRID,
    layoutStore,
    R,
    S,
    setCursor,
    tx,
    VIEW_NARROW,
    VIEW_WIDE,
    waitBoard,
} from "./scenarios-cockpit-thumbs.mjs";

const NAME = "cockpit-polish";
const SHOT = (n, what) => `cdp-shots/${NAME}-${n}-${what}.png`;
// the header width under which the project drops (the container query in cockpitthumbnail.tsx)
const PROJECT_MIN_PX = 260;
// past a hover's restyle
const HOVER_MS = 200;

// the runs the States board needs and the fixture lacks
const FAILED = { id: "e81f02aa-1a2b-4c3d-8e4f-5a6b7c8d9e11", title: "Parser config validation", by: "nas" };
const LIVE = {
    id: "f7c3d1b4-1a2b-4c3d-8e4f-5a6b7c8d9e12",
    title: "Feature tables in ClickHouse, the tenant-day backfill and the ingest lag alarms",
    by: "next",
};
const LONG_NAME = "Workspace pane: Run tab and Final, and the comment threads on the Diff surface";

// the dispatcher's layers, top first, which the cheatsheet's groups follow
const CHEATSHEET_LAYERS = ["overlay", "pane", "view", "surface", "global"];
// a binding from each hotkey-rethink chunk: the pane keymap, the transcript cursor, the Terminal/Rendered flip, the
// Rendered posture
const CHEATSHEET_IDS = ["pane:to-pane", "transcript:newest", "agent:view-chord", "agent:insert"];

// motion: a full scan sweep (1.8s), for the frame evidence
const SCAN_SAMPLE_MS = 1_800;
// a breath's first frames, to see it start from no glow
const BREATH_START_MS = 250;
const BREATH_START_MAX = 0.15;
// Ambient's exit (120ms) and slide (150ms) with a frame or two of slack; the old moments took 280ms and 360ms. Both
// count from the frame the change first paints, so a slow commit under load is not charged to the motion
const DISMISS_MAX_MS = 200;
const RING_MAX_MS = 250;
const MOTION_WAIT_MS = 5_000;
// under reduced motion a change lands in the commit's own frames: a skipped motion value is written in motion's next
// frame batch, which may run after this page's rAF callback. Counted in frames, since under load a frame outlasts any
// ms budget
const INSTANT_FRAMES = 2;
const ASK = { questions: [{ header: "Order", question: "Land the parser first?", options: [{ label: "Yes" }, { label: "No" }] }] };

// every rAF frame for ms: each tile's scan bar translateX and breath opacity, keyed by tile id, plus every infinite CSS
// animation whose target sits in a tile, by the tile it sits in
const sampleLoops = (h, ms) =>
    h.ev(`(async () => {
        const frames = [];
        const start = performance.now();
        while (performance.now() - start < ${ms}) {
            await new Promise((r) => requestAnimationFrame(r));
            const f = { t: Math.round(performance.now() - start) };
            for (const t of document.querySelectorAll("[data-cockpit-thumb]")) {
                const scan = t.querySelector("[data-thumb-scan]");
                const breathe = t.querySelector("[data-thumb-breathe]");
                f[t.dataset.cockpitThumb] = {
                    state: t.dataset.thumbState,
                    scan: scan ? new DOMMatrix(getComputedStyle(scan).transform).m41 : null,
                    scanW: scan ? scan.getBoundingClientRect().width : null,
                    breathe: breathe ? Number(getComputedStyle(breathe).opacity) : null,
                    loops: t.querySelectorAll(".scan-line, .pulse-breathe").length,
                };
            }
            frames.push(f);
        }
        const infinite = document.getAnimations().filter((a) =>
            a.effect?.target?.closest?.("[data-cockpit-thumb]") != null && a.effect.getTiming().iterations === Infinity
        ).map((a) => ({ tile: a.effect.target.closest("[data-cockpit-thumb]").dataset.cockpitThumb, name: a.animationName ?? a.constructor.name }));
        return { frames, infinite };
    })()`);

const distinct = (xs) => new Set(xs.filter((x) => x != null).map((x) => x.toFixed(2))).size;
const series = (s, id, key) => s.frames.map((f) => f[id]?.[key] ?? null);

// a roster session's fields replaced, or (over null) put back as they were
const patchAgent = (h, id, over) =>
    agentPage(
        h,
        `const D = await mod("app/view/agents/devmock.ts");
        const id = ${JSON.stringify(id)};
        window.__cockpitPolishAgents ??= {};
        const over = ${JSON.stringify(over)};
        if (over != null) window.__cockpitPolishAgents[id] = globalStore.get(D.devMockAgentsAtom).find((a) => a.id === id);
        const was = window.__cockpitPolishAgents[id];
        globalStore.set(D.devMockAgentsAtom, (prev) => prev.map((a) => (a.id === id ? (over != null ? { ...a, ...over } : was) : a)));
        return true;`
    );

// the session dismissed in the page, then each frame until its tile leaves the DOM. goneMs counts from the first frame
// its exit shows (opacity under 1), or its removal if no frame caught it; commitMs is the time before that frame
const timeDismiss = (h, id) =>
    agentPage(
        h,
        `const C = await mod("app/view/agents/cockpitsessionstore.ts");
        const sel = '[data-cockpit-thumb="${id}"]';
        const start = performance.now();
        let shown = null;
        C.dismissSession(${JSON.stringify(id)});
        while (performance.now() - start < ${MOTION_WAIT_MS}) {
            await new Promise((r) => requestAnimationFrame(r));
            const el = document.querySelector(sel);
            if (el != null && shown == null && Number(getComputedStyle(el).opacity) < 1) shown = performance.now();
            if (el == null) {
                const now = performance.now();
                return { goneMs: Math.round(now - (shown ?? now)), commitMs: Math.round((shown ?? now) - start) };
            }
        }
        return null;`
    );

// window:reducedmotion set page-side over the loaded config, or (on false) the config as it was put back
const setReducedMotionSetting = (h, on) =>
    agentPage(
        h,
        `const { atoms } = await mod("app/store/global-atoms.ts");
        if (${JSON.stringify(on)}) {
            window.__cockpitPolishCfg ??= globalStore.get(atoms.fullConfigAtom);
            const cfg = window.__cockpitPolishCfg;
            globalStore.set(atoms.fullConfigAtom, { ...cfg, settings: { ...cfg.settings, "window:reducedmotion": true } });
        } else if (window.__cockpitPolishCfg !== undefined) {
            globalStore.set(atoms.fullConfigAtom, window.__cockpitPolishCfg);
            delete window.__cockpitPolishCfg;
        }
        return globalStore.get(atoms.prefersReducedMotionAtom);`
    );

// the cheatsheet opened in the page, each frame read until its backdrop and panel are fully shown, then closed and
// each frame read until it is gone. Frames count from the first one the modal is in the DOM; midway is whether any
// frame caught the backdrop part-faded
const timeModalFade = (h) =>
    agentPage(
        h,
        `const M = await mod("app/cockpit/shortcuts-cheatsheet.tsx");
        const panel = () => document.querySelector("[data-cheatsheet-group]")?.closest('[role="dialog"]');
        const shown = (el) => {
            const cs = getComputedStyle(el);
            return Number(cs.opacity) === 1 && (cs.transform === "none" || new DOMMatrix(cs.transform).isIdentity);
        };
        const frame = () => new Promise((r) => requestAnimationFrame(r));
        const start = performance.now();
        let frames = null;
        let landFrames = null;
        let midway = false;
        globalStore.set(M.cheatsheetOpenAtom, true);
        try {
            while (performance.now() - start < ${MOTION_WAIT_MS}) {
                await frame();
                const p = panel();
                if (p == null) continue;
                frames = (frames ?? -1) + 1;
                const op = Number(getComputedStyle(p.parentElement).opacity);
                midway ||= op > 0 && op < 1;
                if (shown(p) && shown(p.parentElement)) {
                    landFrames = frames;
                    break;
                }
            }
        } finally {
            globalStore.set(M.cheatsheetOpenAtom, false);
        }
        let goneFrames = null;
        for (let n = 0; performance.now() - start < 2 * ${MOTION_WAIT_MS}; n++) {
            await frame();
            if (panel() == null) {
                goneFrames = n;
                break;
            }
        }
        return { landFrames, goneFrames, midway };`
    );

// the cheatsheet opened (or closed) in the page; open, its group headings in order and the binding ids its rows list
const cheatsheet = (h, open) =>
    agentPage(
        h,
        `const M = await mod("app/cockpit/shortcuts-cheatsheet.tsx");
        globalStore.set(M.cheatsheetOpenAtom, ${JSON.stringify(open)});
        if (!${JSON.stringify(open)}) return null;
        const start = performance.now();
        while (document.querySelector("[data-cheatsheet-group]") == null && performance.now() - start < ${MOTION_WAIT_MS}) {
            await new Promise((r) => requestAnimationFrame(r));
        }
        return {
            groups: [...document.querySelectorAll("[data-cheatsheet-group]")].map((g) => g.dataset.cheatsheetGroup),
            ids: [...document.querySelectorAll("[data-cheatsheet-binding]")].map((r) => r.dataset.cheatsheetBinding),
        };`
    );

// the cursor set in the page, then each frame until the ring sits on the tile's face. ms and frames count from the
// first frame the ring is mounted in that tile (the commit's); commitMs is the time before that frame
const timeRing = (h, id) =>
    agentPage(
        h,
        `const sel = '[data-cockpit-thumb="${id}"]';
        const near = (a, b) => Math.abs(a - b) <= 1.5;
        const start = performance.now();
        let mounted = null;
        let frames = 0;
        globalStore.set(agentsModel().cursorIdAtom, ${JSON.stringify(id)});
        while (performance.now() - start < ${MOTION_WAIT_MS}) {
            await new Promise((r) => requestAnimationFrame(r));
            const tile = document.querySelector(sel);
            const ringEl = tile?.querySelector("[data-cockpit-ring]");
            if (ringEl == null) continue;
            if (mounted == null) {
                mounted = performance.now();
            } else {
                frames++;
            }
            const ring = ringEl.getBoundingClientRect();
            const face = tile.firstElementChild?.getBoundingClientRect();
            // the ring sits inside the face's 1px border
            if (ring && face && near(ring.left, face.left + 1) && near(ring.top, face.top + 1) &&
                near(ring.right, face.right - 1) && near(ring.bottom, face.bottom - 1)) {
                return { ms: Math.round(performance.now() - mounted), frames, commitMs: Math.round(mounted - start) };
            }
        }
        return null;`
    );
// a narrow board's layout for six in which slot 2 takes one of four columns
const NARROW_ONE_COL = { 0: [0, 0, 2, 1], 1: [2, 0, 2, 1], 2: [0, 1, 1, 1], 3: [1, 1, 3, 1], 4: [0, 2, 2, 1], 5: [2, 2, 2, 1] };
// a wide layout for six in which slot 0 (Detector) takes its column's full height
const WIDE_DET_TALL = { 0: [0, 0, 1, 4], 1: [1, 0, 1, 2], 2: [2, 0, 1, 2], 3: [1, 2, 1, 2], 4: [2, 2, 1, 1], 5: [2, 3, 1, 1] };
// past the tile's settle (150ms) and the quiet a resize waits before its transcript is re-cut (150ms)
const REFIT_WAIT_MS = 500;
const asLayout = (rects) => Object.fromEntries(Object.entries(rects).map(([slot, [x, y, w, h]]) => [slot, { x, y, w, h }]));

// each tile's face as it paints: what the header, footer, ask box and grip show, and the colors they take, with the
// theme tokens they are compared against resolved the same way
const READ_FACE = `(() => {
    const flat = (el) => (el?.textContent ?? "").replace(/\\s+/g, " ").trim();
    const cs = (el) => (el ? getComputedStyle(el) : null);
    const token = (name) => {
        const s = document.createElement("span");
        s.style.color = "var(--color-" + name + ")";
        document.body.appendChild(s);
        const c = getComputedStyle(s).color;
        s.remove();
        return c;
    };
    const shown = (el) => el != null && cs(el).display !== "none" && el.getBoundingClientRect().width > 0;
    const truncated = (el) => el != null && el.scrollWidth > el.clientWidth;
    // wholly inside the box, not clipped by it
    const inside = (el, box) => {
        if (el == null) return false;
        const r = el.getBoundingClientRect();
        const b = box.getBoundingClientRect();
        return r.width > 0 && r.left >= b.left - 0.5 && r.right <= b.right + 0.5;
    };
    const tiles = [...document.querySelectorAll("[data-cockpit-thumb]")].map((t) => {
        const face = t.firstElementChild;
        const header = t.querySelector("[data-tile-header]");
        const glyph = header?.querySelector("[data-runtime-glyph]");
        const name = header?.querySelector("[data-thumb-name]");
        const project = header?.querySelector("[data-thumb-project]");
        const chip = header?.querySelector("[data-state-chip]");
        const age = header?.querySelector("[data-thumb-age]");
        const footer = t.querySelector("[data-thumb-footer]");
        const lines = [...(footer?.querySelectorAll("[data-run-line]") ?? [])];
        const first = lines[0];
        const title = first?.firstElementChild;
        const stages = [...(first?.querySelectorAll("[data-run-line-text]") ?? [])];
        const count = first?.querySelector("[data-run-count]");
        const ask = t.querySelector("[data-thumb-ask]");
        const grip = t.querySelector("[data-tile-grip]");
        return {
            id: t.dataset.cockpitThumb,
            selected: t.querySelector("[data-cockpit-ring]") != null,
            edge: cs(face).borderTopColor,
            headerW: header?.clientWidth ?? 0,
            headerBg: cs(header)?.backgroundColor ?? null,
            glyph: glyph ? { text: flat(glyph), color: cs(glyph).color, first: header.firstElementChild === glyph } : null,
            name: name ? { text: flat(name), truncated: truncated(name) } : null,
            project: project
                ? { text: flat(project), shown: shown(project), afterName: name?.nextElementSibling === project,
                    mono: /mono/i.test(cs(project).fontFamily), size: cs(project).fontSize, color: cs(project).color }
                : null,
            chipKept: inside(chip, header) && !truncated(chip),
            ageKept: inside(age, header) && /^\\d/.test(flat(age)),
            footer: flat(footer),
            preview: footer?.hasAttribute("data-thumb-preview") ?? false,
            lines: lines.map((l) => {
                const texts = [...l.querySelectorAll("[data-run-line-text]")];
                const text = texts[texts.length - 1];
                return { id: l.dataset.runLine, tone: l.dataset.runTone, title: flat(l.firstElementChild), text: flat(text),
                    color: cs(text)?.color ?? null, count: flat(l.querySelector("[data-run-count]")) || null };
            }),
            more: flat(footer?.querySelector("[data-thumb-more-runs]")) || null,
            titleTruncated: truncated(title),
            stageKept: stages.length > 0 && inside(stages[stages.length - 1], footer),
            lineFits: first != null && first.scrollWidth <= first.clientWidth,
            titleShown: shown(title),
            stageWhole: stages.length > 0 && !truncated(stages[stages.length - 1]),
            count: count
                ? { text: flat(count), mono: /mono/i.test(cs(count).fontFamily),
                    right: Math.abs(count.getBoundingClientRect().right - (footer.getBoundingClientRect().right - parseFloat(cs(footer).paddingRight))) <= 1,
                    kept: inside(count, footer), shown: shown(count) }
                : null,
            ask: ask
                ? { text: [...ask.children].map(flat), bg: cs(ask).backgroundColor, border: cs(ask).borderTopColor }
                : null,
            grip: grip ? Number(cs(grip).opacity) : null,
            gripColor: grip ? cs(grip).color : null,
        };
    });
    const idle = [...document.querySelectorAll("[data-idle-name]")].map((b) => ({
        id: b.dataset.idleName,
        h: Math.round(b.getBoundingClientRect().height),
        border: cs(b).borderTopColor,
        bg: cs(b).backgroundColor,
        radius: cs(b).borderTopLeftRadius,
        glyph: flat(b.querySelector("[data-runtime-glyph]")),
        glyphColor: cs(b.querySelector("[data-runtime-glyph]"))?.color ?? null,
    }));
    const hub = document.querySelector("[data-cockpit-hub-link]");
    const hubCs = cs(hub);
    const tokens = Object.fromEntries(
        ["rt-claude", "muted", "ink-mid", "askingbg", "accentbg", "edge-strong", "edge-mid", "border", "surface", "error", "warning"]
            .map((n) => [n, token(n)])
    );
    return {
        tiles,
        idle,
        hub: hub
            ? { h: Math.round(hub.getBoundingClientRect().height), border: hubCs.borderTopColor, radius: hubCs.borderTopLeftRadius,
                padX: hubCs.paddingLeft + " " + hubCs.paddingRight, icon: hub.lastElementChild?.getAttribute("class") ?? "",
                text: flat(hub) }
            : null,
        tokens,
    };
})()`;

const readFace = (h) => h.ev(READ_FACE);

// a tile's transcript area and the timeline in it: where its first row sits against the area's top, how many rows it
// draws and the shortest, and whether any is from one of Detector's earlier turns ("pass N")
const readFill = (h, id) =>
    h.ev(`(() => {
        const area = document.querySelector('[data-cockpit-thumb="${id}"] [data-thumb-transcript]');
        const timeline = area?.firstElementChild;
        if (timeline == null || timeline.hasAttribute("data-thumb-ask")) return null;
        const heights = [...timeline.children].map((c) => c.getBoundingClientRect().height).filter((x) => x > 0);
        return {
            top: timeline.getBoundingClientRect().top,
            areaTop: area.getBoundingClientRect().top,
            areaH: area.clientHeight,
            rows: timeline.children.length,
            minRowPx: Math.round(Math.min(...heights)),
            earlier: /pass \\d+/i.test(timeline.textContent),
        };
    })()`);
const tile = (f, k) => f.tiles.find((t) => t.id === S[k].id);
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

// the pointer at a point, or over a tile's transcript (clear of its header and footer)
const pointer = (h, at) => h.cdp("Input.dispatchMouseEvent", { type: "mouseMoved", x: at.x, y: at.y });
const tileCenter = (h, k) =>
    h.ev(`(() => { const r = document.querySelector('[data-cockpit-thumb="${S[k].id}"] [data-thumb-transcript]').getBoundingClientRect();
        return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
// no tile mid-transition: its rect is where it rests
const TILES_SETTLED = `[...document.querySelectorAll("[data-cockpit-thumb]")].every((t) => t.getAnimations().length === 0)`;
// over the surface's title, clear of every tile
const pointerAway = async (h) => {
    const at = await h.ev(`(() => { const r = document.querySelector("[data-cockpit-surface] h1").getBoundingClientRect();
        return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
    await pointer(h, at);
    await h.ev(`new Promise((r) => setTimeout(r, ${HOVER_MS}))`);
};

const run = (r, over, now) => ({
    otype: "run",
    oid: r.id,
    id: r.id,
    version: 1,
    goal: r.title,
    title: r.title,
    workspaceid: "",
    projectpath: "C:\\code\\waveterm",
    phases: [],
    channeloid: CHANNEL,
    createdts: now - 30_000,
    origintranscript: tx(r.by),
    ...over,
});

// the States board's extra cases in the store, or (undo) the fixture as it was
const statesCases = (h, undo) => {
    const now = Date.now();
    const runs = [run(FAILED, { status: "failed", completedts: now - 20_000 }, now), run(LIVE, { status: "planning" }, now)];
    return agentPage(
        h,
        `const C = await mod("app/view/agents/cockpitsessionstore.ts");
        const D = await mod("app/view/agents/devmock.ts");
        const undo = ${JSON.stringify(undo)};
        const runs = ${JSON.stringify(runs)};
        const added = runs.map((r) => r.id);
        if (!undo) for (const r of runs) WOS.updateWaveObject({ updatetype: "update", otype: "run", oid: r.oid, obj: r });
        globalStore.set(C.cockpitRunsAtom, (prev) => {
            const kept = (prev.byChannel[${JSON.stringify(CHANNEL)}] ?? []).filter((r) => !added.includes(r.id));
            return { ...prev, byChannel: { ...prev.byChannel, ${JSON.stringify(CHANNEL)}: undo ? kept : [...runs, ...kept] } };
        });
        if (!undo) window.__cockpitPolishName = globalStore.get(D.devMockAgentsAtom).find((a) => a.id === ${JSON.stringify(S.next.id)})?.name;
        const name = undo ? window.__cockpitPolishName : ${JSON.stringify(LONG_NAME)};
        globalStore.set(D.devMockAgentsAtom, (prev) => prev.map((a) => (a.id === ${JSON.stringify(S.next.id)} ? { ...a, name } : a)));
        return true;`
    );
};

export const cockpitPolish = {
    name: NAME,
    surface: "cockpit",
    arrange: (h) => cockpitThumbs.arrange(h),
    async assert(h, ctx) {
        const steps = [];
        const rec = (step, ok, detail) => steps.push({ step, ok, detail });
        if (ctx.arrangeError != null) {
            rec("arrange the fixture sessions, runs and waits", false, ctx.arrangeError);
            return steps;
        }

        // main: the Main board, Detector selected and the pointer clear of every tile
        await setCursor(h, S.det.id);
        await waitBoard(h, `(b) => b.thumbs.find((t) => t.id === ${JSON.stringify(S.plan.id)})?.runs.length === 1`);
        await pointerAway(h);
        const f = await readFace(h);
        await h.shot(SHOT(1, "main"));
        const tk = f.tokens;
        const det = tile(f, "det");
        const plan = tile(f, "plan");
        const kafka = tile(f, "kafka");
        const others = GRID.filter((k) => k !== "det").map((k) => tile(f, k));
        const squash = (s) => (s ?? "").replace(/\s+/g, "");
        rec(
            "main: each tile's header leads with the Claude glyph in its runtime color, then the name and the project after it in 11px mono muted; only the asking tile shows the amber ask box with its first question and '2 options · Space to answer'; a footer reads title, stage, then 'N runs' right-aligned in mono, with no parentheses or count prefix, 'No runs today' where a session has none; the selected tile alone shows its grip",
            GRID.every((k) => {
                const t = tile(f, k);
                return t?.glyph?.text === "✳" && t.glyph.first && t.glyph.color === tk["rt-claude"] &&
                    t.name?.text === S[k].name && t.project?.text === S[k].project && t.project.shown && t.project.afterName &&
                    t.project.mono && t.project.size === "11px" && t.project.color === tk.muted && t.headerW >= PROJECT_MIN_PX;
            }) &&
                same(plan?.ask?.text, ["Restart the mutation scoring now?", "2 options · Space to answer"]) &&
                plan.ask.bg === tk.askingbg &&
                plan.ask.border === plan.edge &&
                GRID.filter((k) => k !== "plan").every((k) => tile(f, k)?.ask == null) &&
                same(kafka?.lines.map((l) => [l.id, l.title, l.text, l.count]), [[R.av.id, R.av.title, "Plan to approve · conductor has it", "1 run"]]) &&
                kafka.count?.mono && kafka.count.right &&
                // the old "N runs: title (stage)" shape; a title or a clock may hold a colon of its own
                GRID.every((k) => !/[()]|\d+ runs?:/.test(tile(f, k)?.footer ?? "(")) &&
                tile(f, "nas")?.footer === "No runs today" &&
                tile(f, "next")?.footer === "No runs today" &&
                squash(plan?.footer).endsWith("1run") &&
                det?.selected === true &&
                det.grip === 1 &&
                det.gripColor === tk["ink-mid"] &&
                others.every((t) => t?.grip === 0),
            JSON.stringify({ tokens: tk, tiles: f.tiles.map((t) => ({ id: t.id, glyph: t.glyph, name: t.name, project: t.project, headerW: t.headerW, ask: t.ask, edge: t.edge, footer: t.footer, lines: t.lines, count: t.count, grip: t.grip, gripColor: t.gripColor })) })
        );
        rec(
            "main: the Idle names are 24px chips with the Claude glyph, a border-border edge, bg-surface and 6px corners; the Hub link has Reset layout's frame (24px, edge-mid border, 6px corners, 9px sides) and a trailing arrow, its text unchanged",
            f.idle.length > 0 &&
                f.idle.every((i) => i.h === 24 && i.border === tk.border && i.bg === tk.surface && i.radius === "6px" &&
                    i.glyph === "✳" && i.glyphColor === tk["rt-claude"]) &&
                f.hub?.h === 24 &&
                f.hub.border === tk["edge-mid"] &&
                f.hub.radius === "6px" &&
                f.hub.padX === "9px 9px" &&
                f.hub.icon.includes("lucide-arrow-up-right") &&
                /^Runs in Hub: ?\d+ live/.test(f.hub.text),
            JSON.stringify({ idle: f.idle, hub: f.hub })
        );

        // states: the States board's cases the fixture lacks, then a narrowed tile, then the pointer over tiles
        await statesCases(h, false);
        const casesIn = await waitBoard(
            h,
            `(b) => b.thumbs.find((t) => t.id === ${JSON.stringify(S.nas.id)})?.runs[0]?.id === ${JSON.stringify(FAILED.id)} &&
                b.thumbs.find((t) => t.id === ${JSON.stringify(S.next.id)})?.name === ${JSON.stringify(LONG_NAME)} &&
                b.thumbs.find((t) => t.id === ${JSON.stringify(S.next.id)})?.runs[0]?.id === ${JSON.stringify(LIVE.id)}`
        );
        const s = await readFace(h);
        await h.shot(SHOT(2, "states"));
        const nas = tile(s, "nas");
        const next = tile(s, "next");
        rec(
            "states: a failed run's stage reads 'Failed <time>' in the error tone and a live run's 'Planning' in the live tone; the longest name and run title truncate while the chip, age, stage and count stay whole",
            casesIn &&
                nas?.lines[0]?.tone === "failed" &&
                /^Failed \d/.test(nas.lines[0].text) &&
                nas.lines[0].color === tk.error &&
                next?.lines[0]?.tone === "live" &&
                next.lines[0].text === "Planning" &&
                next.lines[0].color === tk["ink-mid"] &&
                next.name?.text === LONG_NAME &&
                next.name.truncated &&
                next.chipKept &&
                next.ageKept &&
                next.titleTruncated &&
                next.stageKept &&
                next.count?.kept === true &&
                next.count.text === "1 run",
            JSON.stringify({ casesIn, nas: nas && { lines: nas.lines }, next: next && { name: next.name, chipKept: next.chipKept, ageKept: next.ageKept, titleTruncated: next.titleTruncated, stageKept: next.stageKept, count: next.count, lines: next.lines }, tokens: { error: tk.error, inkMid: tk["ink-mid"] } })
        );

        let narrow = null;
        try {
            await h.cdp("Emulation.setDeviceMetricsOverride", VIEW_NARROW);
            await layoutStore(h, `L.setLayout(6, true, ${JSON.stringify(asLayout(NARROW_ONE_COL))});`);
            await waitBoard(h, `(b) => b.board?.grid === "4x3" && b.thumbs.find((t) => t.slot === 2)?.rect === "0,1,1,1"`);
            await h.ev(`new Promise((r) => setTimeout(r, ${HOVER_MS}))`);
            narrow = await readFace(h);
            await h.shot(SHOT(3, "narrow"));
        } finally {
            await layoutStore(h, `L.resetLayout(6, true);`);
            await h.cdp("Emulation.setDeviceMetricsOverride", VIEW_WIDE);
        }
        const thin = narrow && tile(narrow, "ws");
        const wide = narrow && tile(narrow, "kafka");
        rec(
            "states: on a narrow board, the tile one column wide (under 260px of header) drops its project and its footer's run title and count while its name truncates and its chip and age stay, so its footer line is the stage alone and whole; the wide tile beside it keeps its project and its footer's title and count",
            thin != null &&
                thin.headerW < PROJECT_MIN_PX &&
                thin.project?.shown === false &&
                thin.name?.truncated === true &&
                thin.chipKept &&
                thin.ageKept &&
                thin.count?.shown === false &&
                thin.titleShown === false &&
                thin.lineFits &&
                thin.stageKept &&
                thin.stageWhole &&
                wide?.headerW >= PROJECT_MIN_PX &&
                wide.project?.shown === true &&
                wide.count?.kept === true &&
                wide.titleShown === true,
            JSON.stringify({ thin: thin && { headerW: thin.headerW, project: thin.project, name: thin.name, chipKept: thin.chipKept, ageKept: thin.ageKept, count: thin.count, titleShown: thin.titleShown, lineFits: thin.lineFits, stageKept: thin.stageKept, stageWhole: thin.stageWhole, lines: thin.lines }, wide: wide && { headerW: wide.headerW, project: wide.project, count: wide.count, titleShown: wide.titleShown } })
        );

        // the grid reads 3x4 at the commit, while each tile still slides from its narrow rect (the refit), so a center
        // read then can sit outside Kafka's settled box and the pointer lands on its neighbour
        const settled = await waitBoard(h, `(b) => b.board?.grid === "3x4" && ${TILES_SETTLED}`);
        const before = await readFace(h);
        await pointer(h, await tileCenter(h, "kafka"));
        await h.ev(`new Promise((r) => setTimeout(r, ${HOVER_MS}))`);
        const onWorking = await readFace(h);
        await h.shot(SHOT(4, "hover"));
        await pointer(h, await tileCenter(h, "plan"));
        await h.ev(`new Promise((r) => setTimeout(r, ${HOVER_MS}))`);
        const onAsks = await readFace(h);
        await pointerAway(h);
        const off = await readFace(h);
        rec(
            "states: hovering a Working tile turns its edge edge-strong and shows its grip, which fades again when the pointer leaves; hovering an Asks you tile keeps its amber edge",
            tile(before, "kafka")?.edge !== tk["edge-strong"] &&
                tile(before, "kafka").grip === 0 &&
                tile(onWorking, "kafka")?.edge === tk["edge-strong"] &&
                tile(onWorking, "kafka").grip === 1 &&
                tile(onWorking, "ws")?.grip === 0 &&
                tile(onAsks, "plan")?.edge === tile(before, "plan")?.edge &&
                tile(onAsks, "plan").grip === 1 &&
                tile(off, "kafka")?.grip === 0 &&
                tile(off, "plan")?.grip === 0,
            JSON.stringify({ settled, kafka: [before, onWorking, off].map((x) => [tile(x, "kafka")?.edge, tile(x, "kafka")?.grip]), plan: [before, onAsks, off].map((x) => [tile(x, "plan")?.edge, tile(x, "plan")?.grip]), edgeStrong: tk["edge-strong"] })
        );
        await statesCases(h, true);
        await waitBoard(
            h,
            `(b) => b.thumbs.find((t) => t.id === ${JSON.stringify(S.nas.id)})?.noRuns && b.thumbs.find((t) => t.id === ${JSON.stringify(S.next.id)})?.noRuns`
        );

        // selection: Detector selected, then Workspace pane, then the one-run Avro tile
        await setCursor(h, S.det.id);
        const a = await readFace(h);
        await h.shot(SHOT(5, "selection"));
        await setCursor(h, S.ws.id);
        const moved = await readFace(h);
        await h.shot(SHOT(6, "selection-moved"));
        await setCursor(h, S.kafka.id);
        const oneRun = await readFace(h);
        await setCursor(h, S.det.id);
        const lineIds = (t) => t?.lines.map((l) => [l.id, l.tone]);
        // Detector's two runs: its failed Final waits on you (amber), its other run landed (muted)
        const tones = (t) => same(t?.lines.map((l) => l.color), [tk.warning, tk.muted]);
        rec(
            "selection: the selected tile's header takes bg-accentbg and its footer lists every run one line each, the default run first, each stage in its tone, with no count; an unselected tile keeps a clear header and its one-line footer",
            tile(a, "det")?.selected === true &&
                tile(a, "det").headerBg === tk.accentbg &&
                tile(a, "det").preview &&
                same(lineIds(tile(a, "det")), [[R.ft.id, "yours"], [R.dj.id, "done"]]) &&
                tile(a, "det").lines.every((l) => l.count == null && l.title.length > 0) &&
                tones(tile(a, "det")) &&
                tile(a, "det").more == null &&
                tile(a, "ws")?.headerBg !== tk.accentbg &&
                !tile(a, "ws").preview &&
                tile(a, "ws").lines.length === 1 &&
                tile(a, "ws").lines[0].count === "2 runs",
            JSON.stringify({ det: tile(a, "det"), ws: tile(a, "ws") && { headerBg: tile(a, "ws").headerBg, lines: tile(a, "ws").lines }, accentbg: tk.accentbg })
        );
        rec(
            "selection: moving the selection to Workspace pane tints its header and lists both its runs, and folds Detector's footer back to one line with '2 runs'; a selected tile with one run keeps its one-line footer under the tinted header; the ring follows the selection",
            tile(moved, "ws")?.selected === true &&
                tile(moved, "ws").headerBg === tk.accentbg &&
                same(lineIds(tile(moved, "ws")), [[R.rf.id, "conductor"], [R.rt.id, "done"]]) &&
                tile(moved, "det")?.selected === false &&
                tile(moved, "det").headerBg !== tk.accentbg &&
                !tile(moved, "det").preview &&
                same(tile(moved, "det").lines.map((l) => [l.id, l.count]), [[R.ft.id, "2 runs"]]) &&
                tile(oneRun, "kafka")?.selected === true &&
                tile(oneRun, "kafka").headerBg === tk.accentbg &&
                !tile(oneRun, "kafka").preview &&
                same(tile(oneRun, "kafka").lines.map((l) => [l.id, l.count]), [[R.av.id, "1 run"]]),
            JSON.stringify({ ws: tile(moved, "ws") && { selected: tile(moved, "ws").selected, headerBg: tile(moved, "ws").headerBg, lines: tile(moved, "ws").lines }, det: tile(moved, "det") && { selected: tile(moved, "det").selected, headerBg: tile(moved, "det").headerBg, lines: tile(moved, "det").lines }, kafka: tile(oneRun, "kafka") && { selected: tile(oneRun, "kafka").selected, headerBg: tile(oneRun, "kafka").headerBg, lines: tile(oneRun, "kafka").lines } })
        );

        // motion: the loops over a full scan sweep, with Detector selected and the pointer clear of every tile
        await pointerAway(h);
        const loops = await sampleLoops(h, SCAN_SAMPLE_MS);
        await h.shot(SHOT(7, "motion"));
        const end = loops.frames.at(-1) ?? {};
        const ids = Object.keys(end).filter((k) => k !== "t");
        const inState = (...st) => ids.filter((id) => st.includes(end[id].state));
        const working = inState("working");
        const asking = inState("asks");
        const still = inState("turn", "watching");
        const none = (id, key) => series(loops, id, key).every((v) => v == null);
        // the frame evidence for the scan line: how often its position changes and by how much
        const scanOf = (id) => {
            const xs = series(loops, id, "scan");
            const steps = [];
            const at = [];
            for (let i = 1; i < xs.length; i++) {
                if (xs[i] != null && xs[i - 1] != null && Math.abs(xs[i] - xs[i - 1]) > 0.01) {
                    steps.push(Math.abs(xs[i] - xs[i - 1]));
                    at.push(loops.frames[i].t);
                }
            }
            const gaps = at.slice(1).map((t, i) => t - at[i]).sort((a, b) => a - b);
            return { frames: xs.length, changes: steps.length, medianChangeMs: gaps[Math.floor(gaps.length / 2)] ?? null,
                maxStepPx: Math.round(Math.max(0, ...steps)), medianStepPx: Math.round(steps.sort((a, b) => a - b)[Math.floor(steps.length / 2)] ?? 0),
                barW: Math.round(loops.frames.at(-1)?.[id]?.scanW ?? 0) };
        };
        rec(
            "motion: each Working tile's scan bar sweeps and each Asks you tile's glow changes opacity, neither on any other tile; a Your turn or Watching tile carries no loop class; the only infinite CSS animation in a tile is a Working tile's scan sweep",
            working.length > 0 &&
                asking.length > 0 &&
                still.length > 0 &&
                working.every((id) => distinct(series(loops, id, "scan")) >= 3 && none(id, "breathe")) &&
                asking.every((id) => distinct(series(loops, id, "breathe")) >= 3 && none(id, "scan")) &&
                still.every((id) => loops.frames.every((f) => f[id]?.loops === 0)) &&
                loops.infinite.every((a) => a.name === "scanSweep" && working.includes(a.tile)),
            JSON.stringify({ working, asking, still, infinite: loops.infinite,
                scan: Object.fromEntries(working.map((id) => [id, scanOf(id)])),
                breathe: Object.fromEntries(asking.map((id) => [id, distinct(series(loops, id, "breathe"))])) })
        );

        // a tile turning asks breathes from no glow, and stops when it leaves asks
        let rising = null;
        try {
            await patchAgent(h, S.next.id, { state: "asking", ask: ASK, blockedMs: 0 });
            rising = await sampleLoops(h, BREATH_START_MS);
        } finally {
            await patchAgent(h, S.next.id, null);
        }
        await waitBoard(h, `(b) => b.thumbs.find((t) => t.id === ${JSON.stringify(S.next.id)})?.state !== "asks"`);
        const after = await sampleLoops(h, BREATH_START_MS);
        const breath = rising ? series(rising, S.next.id, "breathe").filter((v) => v != null) : [];
        rec(
            "motion: Next steps turning Asks you starts its glow from no glow and builds it, and leaving asks takes the glow away",
            breath.length > 0 &&
                breath[0] <= BREATH_START_MAX &&
                breath.at(-1) > breath[0] &&
                series(after, S.next.id, "breathe").every((v) => v == null),
            JSON.stringify({ breath, after: series(after, S.next.id, "breathe") })
        );

        // a dismissal and the ring's slide, timed in the page from the frame each first paints
        const gone = await timeDismiss(h, S.next.id);
        await agentPage(
            h,
            `const C = await mod("app/view/agents/cockpitsessionstore.ts"); C.undismissSession(${JSON.stringify(S.next.id)}); return true;`
        );
        const back = await waitBoard(h, `(b) => b.thumbs.length === 6 && b.board?.grid === "3x4"`);
        await h.ev(`new Promise((r) => setTimeout(r, ${HOVER_MS}))`);
        const ring = await timeRing(h, S.ws.id);
        rec(
            `motion: a dismissed tile leaves the board within ${DISMISS_MAX_MS}ms and the ring reaches a newly selected tile within ${RING_MAX_MS}ms`,
            gone != null && gone.goneMs <= DISMISS_MAX_MS && back && ring != null && ring.ms <= RING_MAX_MS,
            JSON.stringify({ gone, back, ring })
        );

        // reduced motion, as the OS query asks it
        let reduced = null;
        let instant = null;
        try {
            await h.cdp("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "reduce" }] });
            await h.ev(`new Promise((r) => setTimeout(r, ${HOVER_MS}))`);
            reduced = await sampleLoops(h, BREATH_START_MS);
            instant = await timeRing(h, S.kafka.id);
        } finally {
            await h.cdp("Emulation.setEmulatedMedia", { features: [] });
            await setCursor(h, S.det.id);
        }
        rec(
            `motion: under reduced motion no tile carries a loop class and the ring lands on a new stop within ${INSTANT_FRAMES} frames of mounting there`,
            reduced != null &&
                reduced.frames.every((f) => ids.every((id) => f[id]?.loops === 0)) &&
                instant != null &&
                instant.frames <= INSTANT_FRAMES,
            JSON.stringify({ loops: reduced && ids.map((id) => [id, reduced.frames.at(-1)?.[id]?.loops]), instant })
        );

        // reduced motion from the window:reducedmotion setting alone, the OS query off: the loops and the ring as above,
        // and a one-shot fade (the cheatsheet modal's) landing at once on open and gone at once on close. The same
        // modal opened first without reduced motion is the control: the probe must see it fade at either end. A long
        // mount frame under load can outlast the entry fade, so the exit, measured from a settled modal, also counts
        let control = null;
        let setting = null;
        try {
            control = await timeModalFade(h);
            await setReducedMotionSetting(h, true);
            await h.ev(`new Promise((r) => setTimeout(r, ${HOVER_MS}))`);
            setting = {
                osQuery: await h.ev(`matchMedia("(prefers-reduced-motion: reduce)").matches`),
                loops: await sampleLoops(h, BREATH_START_MS),
                ring: await timeRing(h, S.kafka.id),
                fade: await timeModalFade(h),
            };
        } finally {
            await setReducedMotionSetting(h, false);
            await setCursor(h, S.det.id);
        }
        rec(
            `motion: under the window:reducedmotion setting alone no tile carries a loop class and the ring lands on a new stop within ${INSTANT_FRAMES} frames of mounting there`,
            setting != null &&
                setting.osQuery === false &&
                setting.loops.frames.every((f) => ids.every((id) => f[id]?.loops === 0)) &&
                setting.ring != null &&
                setting.ring.frames <= INSTANT_FRAMES,
            JSON.stringify(setting && { osQuery: setting.osQuery, ring: setting.ring })
        );
        rec(
            `motion: under the window:reducedmotion setting alone a modal's one-shot fade lands fully shown within ${INSTANT_FRAMES} frames of mounting and leaves within ${INSTANT_FRAMES} on close, where without reduced motion the same modal is seen mid-fade on open or takes over ${INSTANT_FRAMES} to leave`,
            control != null &&
                (control.midway || (control.goneFrames != null && control.goneFrames > INSTANT_FRAMES)) &&
                setting?.fade != null &&
                setting.fade.landFrames != null &&
                setting.fade.landFrames <= INSTANT_FRAMES &&
                setting.fade.goneFrames != null &&
                setting.fade.goneFrames <= INSTANT_FRAMES,
            JSON.stringify({ control, fade: setting?.fade })
        );

        // fill: Detector's last turn draws three rows, its earlier turns many more; at its seed and made the board's
        // full height, its transcript reaches the area's top
        const seedFill = await readFill(h, S.det.id);
        await h.shot(SHOT(8, "fill"));
        let tallFill = null;
        let tall = false;
        try {
            await layoutStore(h, `L.setLayout(6, false, ${JSON.stringify(asLayout(WIDE_DET_TALL))});`);
            tall = await waitBoard(h, `(b) => b.thumbs.find((t) => t.slot === 0)?.rect === "0,0,1,4"`);
            await h.ev(`new Promise((r) => setTimeout(r, ${REFIT_WAIT_MS}))`);
            tallFill = await readFill(h, S.det.id);
            await h.shot(SHOT(9, "fill-tall"));
        } finally {
            await layoutStore(h, `L.resetLayout(6, false);`);
        }
        const filled = (x) => x != null && x.earlier && x.top <= x.areaTop + 0.5;
        rec(
            "fill: Detector, whose last turn is short, shows rows from an earlier turn with its first row at or above the transcript area's top; made the board's full height, the area takes more rows and still fills to its top",
            tall && filled(seedFill) && filled(tallFill) && tallFill.areaH > seedFill.areaH && tallFill.rows > seedFill.rows,
            JSON.stringify({ seedFill, tall, tallFill })
        );

        // cheatsheet: grouped by the dispatcher's layers, top first, listing a binding from each hotkey-rethink chunk
        let sheet = null;
        try {
            sheet = await cheatsheet(h, true);
            await h.ev(`new Promise((r) => setTimeout(r, ${HOVER_MS}))`);
            await h.shot(SHOT(10, "cheatsheet"));
        } finally {
            await cheatsheet(h, false);
        }
        rec(
            `cheatsheet: the group headings are the layers ${CHEATSHEET_LAYERS.join(", ")} in that order, and the rows list ${CHEATSHEET_IDS.join(", ")}`,
            same(sheet?.groups, CHEATSHEET_LAYERS) && CHEATSHEET_IDS.every((id) => sheet.ids.includes(id)),
            JSON.stringify({ groups: sheet?.groups, missing: CHEATSHEET_IDS.filter((id) => !sheet?.ids.includes(id)) })
        );
        return steps;
    },
    teardown: (h, ctx) => cockpitThumbs.teardown(h, ctx),
};
