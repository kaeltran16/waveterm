// Scenario `cockpit-layout`: dragging the Cockpit's Span board tiles (docs/superpowers/plans/2026-11-27-cockpit-span-layout.md,
// Task 4). Its own page-only fixture: five Working sessions with no runs (setRoster), so the board is WIDE 5's 2x3 at
// its seed. Every drag is real pointer input (CDP Input.dispatchMouseEvent); Esc is a keydown from page JS, since CDP
// key events often never reach the WebView. Each step starts from the seed.
//
// Steps: resize (the grip shrinks slot 0 a cell), refused (an edge asks for a size the others cannot fit around),
// cancel (Esc drops a drag), move (a header drag swaps two tiles), lift (the shadow fades on release), grab (an edge
// press selects its tile and holds the drag atom; the release's click picks nothing; a failing setPointerCapture
// keeps the drag), count-cancel (a session leaving mid-drag drops it), reset (Reset layout returns the seed).

import { agentPage, restoreRoster, setRoster } from "./agent-page-fixtures.mjs";

const NAME = "cockpit-layout";
const SHOT = (n, what) => `cdp-shots/${NAME}-${n}-${what}.png`;
const WAIT_MS = 10_000;
const MIN = 60_000;
// TILE_GAP_PX in cockpitlayoutmodel.ts
const GAP_PX = 10;
// DRAG_CLICK_GUARD_MS in usetiledrag.ts
const CLICK_GUARD_MS = 300;
// pointer moves per drag, so the board sees a drag rather than a jump
const DRAG_STEPS = 8;
// how far past a cell boundary a drag goes, as a share of a cell
const PAST = 0.6;
// how long the lift is sampled after its release, past the 140 ms settle
const LIFT_SAMPLE_MS = 600;

const S = [
    { id: "clayout-a", name: "Span board drag", project: "waveterm" },
    { id: "clayout-b", name: "Parser configs", project: "universal-parser-config-generator" },
    { id: "clayout-c", name: "Avro cutover", project: "siem" },
    { id: "clayout-d", name: "Feature tables", project: "cyber-anomaly-detector" },
    { id: "clayout-e", name: "Memory hygiene", project: "waveterm" },
];
// WIDE 5's seed, each slot's [x, y, w, h]: slot 0 the left column's top two cells, 1-3 down the right, 4 under 0
const WIDE5 = { grid: "2x3", rects: ["0,0,1,2", "1,0,1,1", "1,1,1,1", "1,2,1,1", "0,2,1,1"] };

// the board as the DOM draws it, the drag atom, the selection and which layouts the store holds
const READ = `
    const L = await mod("app/view/agents/cockpitlayoutstore.ts");
    const board = document.querySelector("[data-cockpit-board]");
    const zero = (v) => v.split(",").every((d) => parseFloat(d) === 0);
    const thumbs = [...document.querySelectorAll("[data-cockpit-thumb]")].map((t) => ({
        id: t.dataset.cockpitThumb,
        slot: Number(t.dataset.tileSlot),
        rect: t.dataset.tileRect,
        lifted: t.hasAttribute("data-tile-lifted"),
        box: { l: t.offsetLeft, t: t.offsetTop, w: t.offsetWidth, h: t.offsetHeight },
        eased: !zero(getComputedStyle(t).transitionDuration),
        shadow: getComputedStyle(t.firstElementChild).boxShadow,
        selected: t.hasAttribute("data-thumb-selected"),
    }));
    const target = document.querySelector("[data-snap-target]");
    // the warning token as the browser resolves it
    const probe = document.createElement("span");
    probe.style.color = "var(--color-warning)";
    document.body.append(probe);
    const warning = getComputedStyle(probe).color;
    probe.remove();
    return {
        grid: board?.dataset.grid ?? null,
        w: board?.clientWidth ?? 0,
        h: board?.clientHeight ?? 0,
        thumbs,
        target: target ? {
            box: { l: target.offsetLeft, t: target.offsetTop, w: target.offsetWidth, h: target.offsetHeight },
            refused: target.hasAttribute("data-snap-refused"),
            chip: flat(target.querySelector("[data-snap-chip]")),
            amber: getComputedStyle(target.firstElementChild).borderTopColor === warning,
        } : null,
        cells: document.querySelectorAll("[data-snap-cell]").length,
        resetShown: document.querySelector("[data-cockpit-reset-layout]") != null,
        drag: globalStore.get(L.cockpitDragAtom),
        cursor: globalStore.get(agentsModel().cursorIdAtom) ?? null,
        layouts: Object.keys(globalStore.get(L.cockpitLayoutsAtom)),
    };`;

const read = (h) => agentPage(h, READ);
const waitRead = (h, test) =>
    agentPage(h, `const r = async () => { ${READ} }; return until(async () => (${test})(await r()), ${WAIT_MS});`);

// a slot's handles, grip and header in viewport px, and the board's cell pitch
const points = (h, slot) =>
    h.ev(`(() => {
        const t = document.querySelector('[data-cockpit-thumb][data-tile-slot="${slot}"]');
        const board = document.querySelector("[data-cockpit-board]");
        const at = (el) => { const r = el.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; };
        const [c, r] = board.dataset.grid.split("x").map(Number);
        return {
            grip: at(t.querySelector("[data-tile-grip]")),
            l: at(t.querySelector('[data-tile-edge="l"]')),
            r: at(t.querySelector('[data-tile-edge="r"]')),
            b: at(t.querySelector('[data-tile-edge="b"]')),
            header: at(t.querySelector("[data-tile-header]")),
            center: at(t),
            cw: (board.clientWidth + ${GAP_PX}) / c,
            ch: (board.clientHeight + ${GAP_PX}) / r,
        };
    })()`);

const mouse = (h, type, { x, y }) =>
    h.cdp("Input.dispatchMouseEvent", {
        type,
        x,
        y,
        button: "left",
        buttons: type === "mouseReleased" ? 0 : 1,
        clickCount: 1,
    });

// presses at `from` and moves to `to` in steps, the button held
async function dragTo(h, from, to) {
    await mouse(h, "mouseMoved", from);
    await mouse(h, "mousePressed", from);
    for (let i = 1; i <= DRAG_STEPS; i++) {
        const k = i / DRAG_STEPS;
        await mouse(h, "mouseMoved", { x: from.x + (to.x - from.x) * k, y: from.y + (to.y - from.y) * k });
    }
}

const nap = (ms) => new Promise((r) => setTimeout(r, ms));

const rects = (b) => b.thumbs.map((t) => t.rect);
const bySlot = (b, slot) => b.thumbs.find((t) => t.slot === slot);
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const near = (a, e) => Math.abs(a - e) <= 1;

// every cell of the grid under exactly one tile
function covered(b) {
    const [c, r] = (b.grid ?? "0x0").split("x").map(Number);
    const seen = Array.from({ length: c * r }, () => 0);
    for (const t of b.thumbs) {
        const [x, y, w, h] = t.rect.split(",").map(Number);
        for (let j = y; j < y + h; j++) for (let i = x; i < x + w; i++) seen[j * c + i] += i < c && j < r ? 1 : 2;
    }
    return seen.every((v) => v === 1);
}

// the helpers below also run in the page (waitRead), so each reads nothing outside itself

// a cell rectangle's box on the board, as the target and a settled tile draw it
function cellPx(b, rect, gap) {
    const [c, r] = b.grid.split("x").map(Number);
    const cw = (b.w + gap) / c;
    const ch = (b.h + gap) / r;
    const [x, y, w, h] = rect.split(",").map(Number);
    return { l: x * cw, t: y * ch, w: w * cw - gap, h: h * ch - gap };
}
function atBox(box, want) {
    const close = (a, e) => Math.abs(a - e) <= 1;
    return close(box.l, want.l) && close(box.t, want.t) && close(box.w, want.w) && close(box.h, want.h);
}
function onSeedOf(b, seed, ids) {
    return (
        b.grid === seed.grid &&
        b.thumbs.length === seed.rects.length &&
        b.thumbs.every((t) => t.rect === seed.rects[t.slot] && t.id === ids[t.slot])
    );
}
const SEED_TEST = `(b) => (${onSeedOf.toString()})(b, ${JSON.stringify(WIDE5)}, ${JSON.stringify(S.map((s) => s.id))})`;
// a page test: every tile settled at its rectangle, so a handle is read where it stays
const SETTLED_TEST = `(b) => b.thumbs.every((t) => (${atBox.toString()})(t.box, (${cellPx.toString()})(b, t.rect, ${GAP_PX})))`;
// a page test: the snap target settled at that rectangle
const targetAt = (rect) =>
    `(b) => b.target != null && (${atBox.toString()})(b.target.box, (${cellPx.toString()})(b, ${JSON.stringify(rect)}, ${GAP_PX}))`;

export const cockpitLayout = {
    name: NAME,
    surface: "cockpit",
    async arrange(h) {
        const ctx = {};
        try {
            await h.goto("cockpit");
            const now = Date.now();
            await setRoster(
                h,
                S.map((s, i) => ({
                    ...s,
                    task: "",
                    agent: "claude",
                    transcriptPath: `C:\\arc-verify-cockpit-layout\\${s.id}.jsonl`,
                    blockId: `clayout-blk-${i}`,
                    state: "working",
                    activeMs: (i + 1) * MIN,
                }))
            );
            await agentPage(
                h,
                `const L = await mod("app/view/agents/livetranscriptatoms.ts");
                const T = await mod("app/view/agents/cockpitlayoutstore.ts");
                T.resetLayout(5, false);
                const names = ${JSON.stringify(S.map((s) => [s.id, s.name]))};
                globalStore.set(L.liveEntriesByIdAtom, (prev) => ({ ...prev, ...Object.fromEntries(names.map(([id, name]) =>
                    [id, [{ kind: "user", text: "carry on" }, { kind: "message", text: name + ": checking the next step.", ts: ${now} }]])) }));
                return true;`
            );
            if (!(await waitRead(h, SEED_TEST))) {
                throw new Error(`the fixture did not reach WIDE 5's seed: ${JSON.stringify(await read(h))}`);
            }
        } catch (e) {
            ctx.arrangeError = String(e?.message ?? e);
        }
        return ctx;
    },
    async assert(h, ctx) {
        const steps = [];
        const rec = (step, ok, detail) => steps.push({ step, ok, detail });
        if (ctx.arrangeError != null) {
            rec("arrange the five fixture sessions on WIDE 5's seed", false, ctx.arrangeError);
            return steps;
        }
        let last = { x: 0, y: 0 };
        const release = async (at = last) => {
            await mouse(h, "mouseReleased", at);
        };
        // back to the seed, no drag on
        const reseed = async () => {
            await release();
            await agentPage(h, `const L = await mod("app/view/agents/cockpitlayoutstore.ts"); L.resetLayout(5, false); return true;`);
            return waitRead(h, `(b) => (${SEED_TEST})(b) && (${SETTLED_TEST})(b) && b.drag === null`);
        };

        // resize: the grip of slot 0 dragged up past half a cell asks for 1 x 1
        {
            const p = await points(h, 0);
            await mouse(h, "mouseMoved", p.grip);
            await mouse(h, "mousePressed", p.grip);
            const down = await read(h);
            const to = { x: p.grip.x, y: p.grip.y - PAST * p.ch };
            for (let i = 1; i <= DRAG_STEPS; i++) {
                await mouse(h, "mouseMoved", { x: p.grip.x, y: p.grip.y - (PAST * p.ch * i) / DRAG_STEPS });
            }
            last = to;
            const mid = await read(h);
            const before = bySlot(down, 0);
            const live = bySlot(mid, 0);
            // the target settles to its rectangle over the micro timing
            const targetSettled = await waitRead(h, targetAt("0,0,1,1"));
            await h.shot(SHOT(1, "resize-mid"));
            await release();
            const landed = await waitRead(h, `(b) => b.drag === null && b.thumbs.find((t) => t.slot === 0)?.rect === "0,0,1,1"`);
            const after = await read(h);
            await h.shot(SHOT(2, "resize-landed"));
            const settledAt = await waitRead(h, SETTLED_TEST);
            rec(
                "resize: the corner grip of slot 0 dragged up past half a cell lifts the tile from the pointer-down and its size follows the pointer exactly (no transition); the dashed target and its chip read 1 x 1 and the grid's cells show; on release slot 0's rectangle is the target, the board is covered, and Reset layout appears",
                before?.lifted === true &&
                    down.drag === 0 &&
                    down.cursor === S[0].id &&
                    live?.lifted === true &&
                    live.eased === false &&
                    near(live.box.h, before.box.h - PAST * p.ch) &&
                    near(live.box.w, before.box.w) &&
                    mid.target?.chip === "1 × 1" &&
                    mid.target.refused === false &&
                    targetSettled &&
                    mid.cells === 6 &&
                    landed &&
                    bySlot(after, 0)?.lifted === false &&
                    covered(after) &&
                    after.resetShown &&
                    after.cells === 0 &&
                    after.target === null &&
                    settledAt,
                JSON.stringify({ before: before?.box, live: live?.box, eased: live?.eased, dy: PAST * p.ch, target: mid.target, cells: mid.cells, rects: rects(after), resetShown: after.resetShown, settledAt })
            );
        }

        // refused: slot 1's bottom edge dragged down two cells asks for 1 x 3, which leaves three cells for four
        // tiles; the nearest fit on the way there is 1 x 2
        {
            const ok = await reseed();
            const p = await points(h, 1);
            const to = { x: p.b.x, y: p.b.y + (1 + PAST) * p.ch };
            await dragTo(h, p.b, to);
            last = to;
            await waitRead(h, targetAt("1,0,1,2"));
            const mid = await read(h);
            await h.shot(SHOT(3, "refused-mid"));
            await release();
            const landed = await waitRead(h, `(b) => b.drag === null && b.thumbs.find((t) => t.slot === 1)?.rect === "1,0,1,2"`);
            const after = await read(h);
            rec(
                "refused: dragging slot 1's bottom edge to 1 x 3, which the others cannot fit around, turns the target refused and warning-amber at the nearest fit, 1 x 2; release commits that fallback and the board stays covered",
                ok &&
                    mid.target?.refused === true &&
                    mid.target.amber === true &&
                    mid.target.chip === "1 × 2" &&
                    landed &&
                    covered(after),
                JSON.stringify({ reseeded: ok, target: mid.target, rects: rects(after) })
            );
        }

        // cancel: a drag in progress, then Esc
        {
            const ok = await reseed();
            const before = rects(await read(h));
            const p = await points(h, 0);
            const to = { x: p.grip.x, y: p.grip.y - PAST * p.ch };
            await dragTo(h, p.grip, to);
            last = to;
            const mid = await read(h);
            await h.ev(`(document.activeElement ?? document.body).dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })), true`);
            const dropped = await waitRead(h, `(b) => b.drag === null && b.target === null && b.thumbs.every((t) => !t.lifted)`);
            await release();
            await nap(CLICK_GUARD_MS);
            const after = await read(h);
            await h.shot(SHOT(4, "cancel"));
            rec(
                "cancel: Esc during a drag drops it: the target and lift go, and after the release every data-tile-rect equals its value before the grab, with nothing stored",
                ok &&
                    mid.drag === 0 &&
                    !same(rects(mid), before) &&
                    dropped &&
                    same(rects(after), before) &&
                    !after.layouts.includes("wide:5"),
                JSON.stringify({ before, mid: rects(mid), after: rects(after), layouts: after.layouts })
            );
        }

        // move: slot 0's header dropped on slot 3 swaps their rectangles
        {
            const ok = await reseed();
            const p0 = await points(h, 0);
            const p3 = await points(h, 3);
            await dragTo(h, p0.header, p3.center);
            last = p3.center;
            const mid = await read(h);
            await h.shot(SHOT(5, "move-mid"));
            await release();
            const want = [WIDE5.rects[3], WIDE5.rects[1], WIDE5.rects[2], WIDE5.rects[0], WIDE5.rects[4]];
            const swapped = await waitRead(h, `(b) => b.drag === null && JSON.stringify(b.thumbs.map((t) => t.rect)) === ${JSON.stringify(JSON.stringify(want))}`);
            const after = await read(h);
            await h.shot(SHOT(6, "move-landed"));
            const lead = bySlot(mid, 0);
            rec(
                "move: slot 0's header dragged onto slot 3 follows the pointer at its own size, the target on slot 3's cell; on drop the two rectangles are exchanged and every other rectangle is unchanged",
                ok &&
                    mid.drag === 0 &&
                    lead?.lifted === true &&
                    near(lead.box.w, cellPx(mid, WIDE5.rects[0], GAP_PX).w) &&
                    near(lead.box.h, cellPx(mid, WIDE5.rects[0], GAP_PX).h) &&
                    mid.target?.chip === "1 × 1" &&
                    swapped,
                JSON.stringify({ lead: lead?.box, target: mid.target, rects: rects(after) })
            );
        }

        // lift: the shadow sampled every frame across the release
        {
            const ok = await reseed();
            const p = await points(h, 0);
            const to = { x: p.grip.x, y: p.grip.y - PAST * p.ch };
            await dragTo(h, p.grip, to);
            last = to;
            await h.ev(`(() => {
                const face = document.querySelector('[data-cockpit-thumb][data-tile-slot="0"]').firstElementChild;
                const lift = (window.__layoutLift = { samples: [], on: true });
                const tick = () => { lift.samples.push(getComputedStyle(face).boxShadow); if (lift.on) requestAnimationFrame(tick); };
                requestAnimationFrame(tick);
                setTimeout(() => { lift.on = false; }, ${LIFT_SAMPLE_MS + 200});
                return true;
            })()`);
            await nap(50);
            await release();
            await nap(LIFT_SAMPLE_MS);
            const samples = await h.ev(`(() => { const s = window.__layoutLift.samples; delete window.__layoutLift; return s; })()`);
            const full = samples[0];
            const after = samples.slice(samples.findIndex((s) => s !== full));
            const fading = after.filter((s) => s !== full && s !== "none");
            rec(
                "lift: the lifted tile's shadow is on mid-drag and on release fades through in-between values to none, rather than vanishing in one frame",
                ok && full != null && full !== "none" && fading.length > 0 && samples[samples.length - 1] === "none",
                JSON.stringify({ frames: samples.length, full, fading: fading.slice(0, 3), fadingFrames: fading.length, last: samples[samples.length - 1] })
            );
        }

        // grab: an edge press on an unselected tile selects it and holds the drag atom; setPointerCapture throws for
        // the whole step, so the drag must be followed without it
        {
            const ok = await reseed();
            await agentPage(h, `globalStore.set(agentsModel().cursorIdAtom, ${JSON.stringify(S[0].id)}); await nap(200); return true;`);
            await h.ev(`(() => {
                window.__layoutCapture = Element.prototype.setPointerCapture;
                Element.prototype.setPointerCapture = function () { throw new DOMException("refused by the scenario", "NotFoundError"); };
                return true;
            })()`);
            let down;
            let after;
            let picked;
            try {
                const p = await points(h, 2);
                await mouse(h, "mouseMoved", p.l);
                await mouse(h, "mousePressed", p.l);
                down = await read(h);
                // left past half a cell asks for slot 2 across the board's middle row; the pointer ends over slot 4
                const to = { x: p.l.x - PAST * p.cw, y: p.l.y + p.ch };
                for (let i = 1; i <= DRAG_STEPS; i++) {
                    const k = i / DRAG_STEPS;
                    await mouse(h, "mouseMoved", { x: p.l.x - PAST * p.cw * k, y: p.l.y + p.ch * k });
                }
                last = to;
                await release();
                // the click a browser lands on the tile now under the pointer
                picked = await h.ev(`(() => {
                    const t = document.elementFromPoint(${to.x}, ${to.y})?.closest("[data-cockpit-thumb]");
                    t?.click();
                    return t?.dataset.cockpitThumb ?? null;
                })()`);
                await nap(200);
                after = await read(h);
            } finally {
                await h.ev(`(() => { Element.prototype.setPointerCapture = window.__layoutCapture; delete window.__layoutCapture; return true; })()`);
            }
            await h.shot(SHOT(7, "grab"));
            rec(
                "grab: pointer-down on an unselected tile's edge selects it and sets cockpitDragAtom to its slot; with setPointerCapture failing the drag still follows the pointer and lands (slot 2 across the middle row); after release the atom is null and the click under the pointer does not select that tile",
                ok &&
                    down.cursor === S[2].id &&
                    down.drag === 2 &&
                    bySlot(down, 2)?.lifted === true &&
                    bySlot(after, 2)?.rect === "0,1,2,1" &&
                    after.drag === null &&
                    picked != null &&
                    picked !== S[2].id &&
                    after.cursor === S[2].id,
                JSON.stringify({ downCursor: down?.cursor, downDrag: down?.drag, picked, cursor: after?.cursor, drag: after?.drag, rects: after && rects(after) })
            );
        }

        // count-cancel: a session dismissed through the store mid-drag
        {
            const ok = await reseed();
            const p = await points(h, 0);
            const to = { x: p.grip.x, y: p.grip.y - PAST * p.ch };
            await dragTo(h, p.grip, to);
            last = to;
            const mid = await read(h);
            await agentPage(h, `const C = await mod("app/view/agents/cockpitsessionstore.ts"); C.dismissSession(${JSON.stringify(S[4].id)}); return true;`);
            const four = await waitRead(h, `(b) => b.thumbs.filter((t) => t.id !== ${JSON.stringify(S[4].id)}).length === 4 && b.grid !== "2x3"`);
            const dropped = await read(h);
            await h.shot(SHOT(8, "count-cancel"));
            await release();
            await nap(CLICK_GUARD_MS);
            const released = await read(h);
            await agentPage(h, `const C = await mod("app/view/agents/cockpitsessionstore.ts"); C.undismissSession(${JSON.stringify(S[4].id)}); return true;`);
            const back = await waitRead(h, SEED_TEST);
            rec(
                "count-cancel: a session dismissed through the store mid-drag cancels the drag: the atom is null and no tile is lifted; the release then stores nothing, and the session's return brings back five's seed",
                ok &&
                    mid.drag === 0 &&
                    four &&
                    dropped.drag === null &&
                    dropped.thumbs.every((t) => !t.lifted) &&
                    dropped.target === null &&
                    released.layouts.every((k) => k !== "wide:4" && k !== "wide:5") &&
                    back,
                JSON.stringify({ grid: dropped.grid, drag: dropped.drag, lifted: dropped.thumbs.filter((t) => t.lifted).map((t) => t.slot), layouts: released.layouts, back })
            );
        }

        // reset: after a resize, Reset layout returns the seed
        {
            const ok = await reseed();
            const p = await points(h, 0);
            const to = { x: p.grip.x, y: p.grip.y - PAST * p.ch };
            await dragTo(h, p.grip, to);
            last = to;
            await release();
            const shown = await waitRead(h, `(b) => b.resetShown && b.thumbs.find((t) => t.slot === 0)?.rect === "0,0,1,1"`);
            await nap(CLICK_GUARD_MS);
            await h.ev(`document.querySelector("[data-cockpit-reset-layout]")?.click(), true`);
            const back = await waitRead(h, `(b) => (${SEED_TEST})(b) && !b.resetShown`);
            await h.shot(SHOT(9, "reset"));
            rec(
                "reset: after a resize, clicking Reset layout returns every data-tile-rect to WIDE 5's seed and the button goes",
                ok && shown && back,
                JSON.stringify({ shown, back, rects: rects(await read(h)) })
            );
        }
        return steps;
    },
    async teardown(h) {
        try {
            await h.cdp("Input.dispatchMouseEvent", { type: "mouseReleased", x: 0, y: 0, button: "left", buttons: 0, clickCount: 1 });
            await agentPage(
                h,
                `const C = await mod("app/view/agents/cockpitsessionstore.ts");
                const L = await mod("app/view/agents/cockpitlayoutstore.ts");
                const T = await mod("app/view/agents/livetranscriptatoms.ts");
                for (const n of [4, 5]) L.resetLayout(n, false);
                globalStore.set(L.cockpitDragAtom, null);
                globalStore.set(C.sessionSightAtom, (prev) => Object.fromEntries(Object.entries(prev).filter(([k]) => !k.startsWith("clayout-"))));
                globalStore.set(T.liveEntriesByIdAtom, (prev) => Object.fromEntries(Object.entries(prev).filter(([k]) => !k.startsWith("clayout-"))));
                return true;`
            );
        } catch (e) {
            console.error(`${NAME}: clearing the fixture state failed: ${e?.message ?? e}`);
        }
        await restoreRoster(h);
    },
};
