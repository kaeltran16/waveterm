// lead-tile: a scenario of the idle conductors and leads plan (docs/superpowers/plans/2026-12-03-idle-conductor-tiles.md).
// A run lead's Cockpit footer (boards LeadStates, Interactions and Narrow): the bar and one line saying where its run
// stands. Four leads of live runs that ask you, their runs and dags seeded in the object store, beside one plain
// session whose footer is the ordinary height: watch (twelve tasks, three merged, seven running), turn (every task
// merged and a final failure that waits on you, through a dev attention item), asks (an open question before any plan)
// and long (over 24 tasks, long task names). Three more plain sessions fill the board to eight for the narrow step.
// Dags change through WOS updates, so a merge is a new dag version as the server would send it.
//
// Steps: watching, your-turn, asks (board LeadStates), point (pointing at a segment names that task in the line;
// leaving restores it), open-run (a click on the count zooms with the Run tab showing), merge (a merged task's segment
// eases to its new color and the count rolls), reduced-motion (both at once), long-plan (one plain bar, the footer as
// tall), narrow (board Narrow: eight sessions at 1440px take the narrow texts, cut, never wrapped).

import { agentPage, restoreRoster, setRoster } from "./agent-page-fixtures.mjs";
import { VIEW_WIDE } from "./scenarios-cockpit-thumbs.mjs";

const NAME = "lead-tile";
const SHOT = (n, what) => `cdp-shots/${NAME}-${n}-${what}.png`;
const CHANNEL = "b8f2d1e3-4c5e-4d6f-9a71-82930b4c5d6f";
const WAIT_MS = 10_000;
const MIN = 60_000;
// past the count's roll and the bar's ease
const SETTLE_MS = 800;
const uuid = (n) => `5c3e7a10-2b4c-4d5e-8f60-71829a3b4c${String(n).padStart(2, "0")}`;
const LEAD = {
    watch: { id: "lead-tile-watch", name: "Kickoff on the Initiative tab", run: uuid(1), dag: uuid(2) },
    turn: { id: "lead-tile-turn", name: "Detector final check", run: uuid(3), dag: uuid(4) },
    asks: { id: "lead-tile-asks", name: "Hub status words", run: uuid(5) },
    long: { id: "lead-tile-long", name: "Parser sweep", run: uuid(7), dag: uuid(8) },
};
const PLAIN = ["lead-tile-a", "lead-tile-b", "lead-tile-c", "lead-tile-d"];
// the board's first five tiles; the other three plain sessions join for the narrow step
const WIDE_IDS = [...Object.values(LEAD).map((l) => l.id), PLAIN[0]];
const ALL_IDS = [...WIDE_IDS, ...PLAIN.slice(1)];
// DEV_ATTENTION_ITEMS_KEY in frontend/app/view/agents/attentionstore.ts
const DEV_ITEMS_KEY = "wave:dev-attention-items";
const WAIT_KEY = `${NAME}:turn-wait`;
// the Narrow board: eight sessions in a 1440px window
const VIEW_NARROW_BOARD = { ...VIEW_WIDE, width: 1440, height: 900 };
// a tile under this is narrow (decision 11)
const NARROW_TILE_PX = 400;
// TileBar's drawn heights: a segment, and the one pointed at
const BAR_PX = 3;
const BAR_HOT_PX = 7;
const STRIP_MAX = 24;

const WATCH_TASKS = [
    "Status words",
    "Chunk badge",
    "Header band",
    "Progress line",
    "Working line",
    "Chunk rows",
    "Note list",
    "Hub link",
    "Deleted initiative state",
    "Narrow width",
    "Scenario for the kickoff tab",
    "Docs",
];
// watch: three merged, seven running, two pending; the merge steps merge the first running ones in turn
const WATCH_MERGED = 3;
const WATCH_RUNNING = 7;
const POINTED = WATCH_MERGED;
const LONG = { merged: 10, running: 3, total: 30 };
const LONG_NAME = (i) => `Retire the legacy universal parser config generator path for tenant ${i + 1}`;

const task = (label, i, merged, running, now) => ({
    id: `t-${i + 1}`,
    label,
    ...(i < merged
        ? { state: "done", merged: true }
        : i < merged + running
          ? { state: "running", spawnedts: now - (i + 2) * MIN }
          : { state: "pending" }),
});

function runOf(lead, now, over = {}) {
    return {
        otype: "run",
        oid: lead.run,
        id: lead.run,
        version: 1,
        goal: lead.name,
        title: lead.name,
        mode: "orchestrator",
        workspaceid: "",
        projectpath: "C:\\code\\waveterm",
        phases: [{ workerorefs: [`tab:${lead.id}`] }],
        channeloid: CHANNEL,
        status: "running",
        createdts: now - 40 * MIN,
        autonomous: false,
        ...(lead.dag ? { dagoref: lead.dag } : {}),
        ...over,
    };
}

function dagOf(lead, tasks, now, version = 1) {
    return {
        otype: "dag",
        oid: lead.dag,
        id: lead.dag,
        version,
        runid: lead.run,
        channelid: CHANNEL,
        parallelism: 8,
        status: "running",
        failures: 0,
        createdts: now - 40 * MIN,
        updatedts: now - MIN,
        autonomous: false,
        tasks,
    };
}

const watchTasks = (merged, now) =>
    WATCH_TASKS.map((label, i) => task(label, i, merged, WATCH_RUNNING - (merged - WATCH_MERGED), now));

function fixture(now) {
    const session = (id, name, over = {}) => ({
        id,
        name,
        project: "waveterm",
        task: "",
        state: "working",
        agent: "claude",
        activeMs: 3 * MIN,
        blockId: `${id}-blk`,
        transcriptPath: `C:\\arc-verify-lead-tile\\${id}.jsonl`,
        ...over,
    });
    const idleLead = (lead) =>
        session(lead.id, lead.name, { state: "idle", idleSince: now - 20 * MIN, atPrompt: true, activeMs: undefined, runId: lead.run });
    const asks = session(LEAD.asks.id, LEAD.asks.name, {
        state: "asking",
        blockedMs: MIN,
        runId: LEAD.asks.run,
        ask: {
            askId: `${NAME}-ask`,
            oref: `block:${LEAD.asks.id}-blk`,
            questions: [
                {
                    header: "HUB",
                    question: "Restyle the status words on the Hub card too?",
                    options: [{ label: "Yes", description: "the Hub reads the same words" }, { label: "No", description: "only the tile" }],
                },
            ],
        },
    });
    return {
        agents: [
            idleLead(LEAD.watch),
            idleLead(LEAD.turn),
            asks,
            idleLead(LEAD.long),
            ...PLAIN.map((id, i) => session(id, ["Docs sweep", "Bench", "Parsers", "Release notes"][i])),
        ],
        objects: [
            dagOf(LEAD.watch, watchTasks(WATCH_MERGED, now), now),
            runOf(LEAD.watch, now),
            dagOf(LEAD.turn, WATCH_TASKS.map((label, i) => task(label, i, WATCH_TASKS.length, 0, now)), now),
            runOf(LEAD.turn, now),
            runOf(LEAD.asks, now, { status: "planning" }),
            dagOf(
                LEAD.long,
                Array.from({ length: LONG.total }, (_, i) => task(LONG_NAME(i), i, LONG.merged, LONG.running, now)),
                now
            ),
            runOf(LEAD.long, now),
        ],
    };
}

// each fixture tile as the DOM draws it: its visible lead line (one of the two widths shows), the bar and the footer
const READ = `(() => {
    const flat = (el) => (el?.textContent ?? "").replace(/\\s+/g, " ").trim();
    // whether el draws all of its text, spaces included: as wide as the same text set in its font with every space
    // kept (textContent and innerText both keep spaces a flex box's layout drops)
    const whole = (el) => {
        if (el == null) return true;
        const p = document.createElement("span");
        p.style.cssText = "position:absolute;visibility:hidden;white-space:pre;font:" + getComputedStyle(el).font;
        p.textContent = el.textContent;
        document.body.append(p);
        const ok = Math.abs(p.getBoundingClientRect().width - el.getBoundingClientRect().width) < 2;
        p.remove();
        return ok;
    };
    const shown = (el) => el != null && getComputedStyle(el).display !== "none";
    const probe = document.createElement("span");
    probe.className = "text-warning";
    document.body.append(probe);
    const warning = getComputedStyle(probe).color;
    probe.remove();
    const ids = ${JSON.stringify(ALL_IDS)};
    return Object.fromEntries(ids.map((id) => {
        const t = document.querySelector('[data-cockpit-thumb="' + id + '"]');
        if (t == null) return [id, null];
        const f = t.querySelector("[data-thumb-footer]");
        const line = [...(f?.querySelectorAll("[data-lead-line]") ?? [])].find(shown);
        const text = line?.querySelector("[data-lead-text]");
        const bar = f?.querySelector("[data-tile-bar]");
        return [id, {
            w: t.offsetWidth,
            state: t.dataset.thumbState,
            chip: flat(t.querySelector("[data-state-chip]")),
            footerH: f?.offsetHeight ?? 0,
            width: line?.dataset.leadLine ?? null,
            lineH: line?.offsetHeight ?? 0,
            text: flat(text),
            textCut: text != null && text.scrollWidth > text.clientWidth,
            detail: flat(line?.querySelector("[data-lead-detail]")),
            count: flat(line?.querySelector("[data-lead-count]")),
            countWhole: whole(line?.querySelector("[data-lead-count]")),
            yours: line?.dataset.leadYours != null,
            warning: text != null && getComputedStyle(text).color === warning,
            bar: bar ? { kind: bar.dataset.tileBar, parts: [...bar.querySelectorAll("[data-bar-part]")].map((p) => p.dataset.barPart),
                heights: [...bar.querySelectorAll("[data-bar-part] > span")].map((s) => Math.round(s.getBoundingClientRect().height)) } : null,
        }];
    }));
})()`;

const READ_TURN = `(document.querySelector("[data-cockpit-turn-count]")?.textContent ?? "").replace(/\\s+/g, " ").trim()`;

const read = (h) => h.ev(READ);
const waitTiles = (h, test) => agentPage(h, `return until(() => { const b = ${READ}; return (${test})(b); }, ${WAIT_MS});`);
const tileOf = (h, id, test) => waitTiles(h, `(b) => (${test})(b[${JSON.stringify(id)}])`);
const putObjects = (h, objects) =>
    agentPage(
        h,
        `for (const o of ${JSON.stringify(objects)}) WOS.updateWaveObject({ updatetype: "update", otype: o.otype, oid: o.oid, obj: o });
        return true;`
    );

// a real pointer: CDP mouse events at a page point
async function mouse(h, x, y, click = false) {
    const types = click ? ["mouseMoved", "mousePressed", "mouseReleased"] : ["mouseMoved"];
    for (const type of types) {
        await h.cdp("Input.dispatchMouseEvent", { type, x, y, button: click ? "left" : "none", buttons: type === "mousePressed" ? 1 : 0, clickCount: click ? 1 : 0 });
    }
}

const centerOf = (h, sel) =>
    h.ev(`(() => {
        const el = [...document.querySelectorAll(${JSON.stringify(sel)})].find((e) => e.getBoundingClientRect().width > 0);
        if (el == null) return null;
        const r = el.getBoundingClientRect();
        return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
    })()`);

const watchSel = (inner) => `[data-cockpit-thumb="${LEAD.watch.id}"] ${inner}`;

// merges the watch lead's next running task as a new dag version, and reads the frame the change first renders in:
// the count's roll (its tick holds the leaving and the coming number) and the merged segment's fill against where it
// settles
function mergeNext(h, ctx, merged, version) {
    const dag = dagOf(LEAD.watch, watchTasks(merged, ctx.now), ctx.now, version);
    return agentPage(
        h,
        `const seg = () => document.querySelectorAll(${JSON.stringify(watchSel("[data-tile-bar] [data-bar-part] > span"))})[${merged - 1}];
        const count = () => [...document.querySelectorAll(${JSON.stringify(watchSel("[data-lead-count]"))})].find((e) => e.getBoundingClientRect().width > 0);
        const before = { fill: getComputedStyle(seg()).backgroundColor, count: flat(count()) };
        const d = ${JSON.stringify(dag)};
        WOS.updateWaveObject({ updatetype: "update", otype: "dag", oid: d.oid, obj: d });
        const want = ${JSON.stringify(` of ${WATCH_TASKS.length} · ${WATCH_RUNNING - (merged - WATCH_MERGED)} workers`)};
        await until(() => flat(count()).endsWith(want), ${WAIT_MS});
        const tick = count().querySelector(".tabular-nums");
        const first = { fill: getComputedStyle(seg()).backgroundColor, tickParts: tick?.children.length ?? 0, count: flat(count()) };
        await nap(${SETTLE_MS});
        const settled = { fill: getComputedStyle(seg()).backgroundColor, part: seg().parentElement.dataset.barPart, count: flat(count()) };
        return { before, first, settled };`
    );
}

export const LEAD_TILE_SCENARIOS = [
    {
        name: NAME,
        surface: "cockpit",
        async arrange(h) {
            const ctx = {};
            try {
                await h.goto("cockpit");
                await h.cdp("Emulation.setDeviceMetricsOverride", VIEW_WIDE);
                ctx.now = Date.now();
                const f = fixture(ctx.now);
                ctx.f = f;
                // before the roster, so the lineage reads each lead's run and dag from its first frame
                await putObjects(h, f.objects);
                const turnRun = f.objects.find((o) => o.oid === LEAD.turn.run);
                await agentPage(
                    h,
                    `const C = await mod("app/view/agents/cockpitsessionstore.ts");
                    globalStore.set(C.cockpitRunsAtom, (prev) => ({
                        byChannel: { ...prev.byChannel, ${JSON.stringify(CHANNEL)}: [${JSON.stringify(turnRun)}] },
                        fetchedAt: { ...prev.fetchedAt, ${JSON.stringify(CHANNEL)}: Date.now() },
                        loadedAt: prev.loadedAt ?? Date.now(),
                    }));
                    return true;`
                );
                await setRoster(h, f.agents.filter((a) => WIDE_IDS.includes(a.id)));
                const shown = await waitTiles(h, `(b) => ${JSON.stringify(WIDE_IDS)}.every((id) => b[id] != null)`);
                if (!shown) {
                    throw new Error(`the lead tiles did not reach the board: ${JSON.stringify(await read(h))}`);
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
                rec("arrange the lead tiles fixture", false, ctx.arrangeError);
                return steps;
            }
            const plainH = (b) => b[PLAIN[0]]?.footerH;

            // watching: the running tasks, the rest as a count, then where the run is
            const watchOk = await tileOf(h, LEAD.watch.id, `(t) => t?.chip === "Watching" && t.count !== ""`);
            const b1 = await read(h);
            await h.shot(SHOT(1, "lead-states"));
            const watch = b1[LEAD.watch.id];
            rec(
                "watching: an idle lead whose workers run reads Watching; its footer is the bar (a segment per task) and one wide line naming the first two running tasks and '5 more', then 'Task 4 of 12 · 7 workers', as tall as an ordinary tile's footer",
                watchOk &&
                    watch.w >= NARROW_TILE_PX &&
                    watch.width === "wide" &&
                    watch.text === `${WATCH_TASKS[3]}, ${WATCH_TASKS[4]}, 5 more` &&
                    watch.count === "Task 4 of 12 · 7 workers" &&
                    watch.countWhole &&
                    !watch.yours &&
                    !watch.warning &&
                    watch.bar?.kind === "segments" &&
                    watch.bar.parts.length === WATCH_TASKS.length &&
                    watch.footerH === plainH(b1) &&
                    watch.lineH === 18,
                JSON.stringify({ watch, plain: b1[PLAIN[0]] })
            );

            // your-turn: the final failure waits on you
            const turnBefore = await h.ev(READ_TURN);
            const held = await agentPage(
                h,
                `const C = await mod("app/view/agents/cockpitsessionstore.ts");
                const A = await mod("app/view/agents/attentionstore.ts");
                localStorage.setItem(${JSON.stringify(DEV_ITEMS_KEY)}, JSON.stringify([{ key: ${JSON.stringify(WAIT_KEY)},
                    kind: "dag-blocked", channelid: ${JSON.stringify(CHANNEL)}, runid: ${JSON.stringify(LEAD.turn.run)},
                    source: ${JSON.stringify(LEAD.turn.name)}, text: "The final stage failed on step 2", action: "Review", phaseidx: 0,
                    waitingsince: Date.now() - ${MIN} }]));
                await A.loadAttention();
                C.stepCockpit(agentsModel());
                return globalStore.get(C.runWaitAtom(${JSON.stringify(LEAD.turn.run)}));`
            );
            const turnOk = await tileOf(h, LEAD.turn.id, `(t) => t?.chip === "Your turn" && t.yours`);
            // the header's count rolls too: read it once it has settled
            await h.ev(`new Promise((r) => setTimeout(r, ${SETTLE_MS}))`);
            const b2 = await read(h);
            const turnAfter = await h.ev(READ_TURN);
            await h.shot(SHOT(2, "your-turn"));
            const turn = b2[LEAD.turn.id];
            rec(
                "your-turn: a run wait that is yours reads Your turn, counts in 'on your turn', and the line reads 'Final failed · waits on you' in the waiting color beside '12 of 12 tasks', the footer no taller",
                held?.owner === "you" &&
                    turnOk &&
                    turn.state === "turn" &&
                    turn.text === "Final failed · waits on you" &&
                    turn.warning &&
                    turn.count === "12 of 12 tasks" &&
                    turn.countWhole &&
                    turn.bar?.parts.every((p) => p === "merged") &&
                    turn.footerH === plainH(b2) &&
                    Number(turnAfter.split(" ")[0]) === Number(turnBefore.split(" ")[0] || 0) + 1,
                JSON.stringify({ held, turn, turnBefore, turnAfter })
            );

            // asks: an open question before any plan
            const asks = b2[LEAD.asks.id];
            rec(
                "asks: a lead with an open question and no plan reads Asks you; its footer reads 'Writing the plan' with no bar and no count, as tall",
                asks?.chip === "Asks you" &&
                    asks.text === "Writing the plan" &&
                    asks.bar == null &&
                    asks.count === "" &&
                    !asks.warning &&
                    asks.footerH === plainH(b2),
                JSON.stringify(asks)
            );

            // point: a real pointer on a running task's segment, then off the bar
            const seg = await centerOf(h, watchSel(`[data-tile-bar] [data-bar-part]:nth-child(${POINTED + 1})`));
            await mouse(h, seg.x, seg.y);
            // the pointed segment eases taller: read it once it stands
            const pointedOk = await tileOf(
                h,
                LEAD.watch.id,
                `(t) => t?.text === ${JSON.stringify(WATCH_TASKS[POINTED])} && t.bar?.heights[${POINTED}] === ${BAR_HOT_PX}`
            );
            const pointed = (await read(h))[LEAD.watch.id];
            await h.shot(SHOT(3, "point"));
            const off = await centerOf(h, `[data-cockpit-thumb="${LEAD.watch.id}"] [data-thumb-transcript]`);
            await mouse(h, off.x, off.y);
            const leftOk = await tileOf(
                h,
                LEAD.watch.id,
                `(t) => t?.text === ${JSON.stringify(watch.text)} && t.bar?.heights.every((x) => x === ${BAR_PX})`
            );
            const left = (await read(h))[LEAD.watch.id];
            rec(
                "point: pointing at a running task's segment draws it taller and puts its name, 'running' and its time in the line, the count kept; leaving the bar restores the line",
                pointedOk &&
                    /^running · \d+m$/.test(pointed.detail) &&
                    pointed.count === watch.count &&
                    pointed.bar.heights[POINTED] === BAR_HOT_PX &&
                    pointed.bar.heights.filter((x) => x === BAR_PX).length === WATCH_TASKS.length - 1 &&
                    leftOk &&
                    left.detail === "" &&
                    left.bar.heights.every((x) => x === BAR_PX),
                JSON.stringify({ seg, pointed, left })
            );

            // open-run: a real click on the count zooms the lead with its Run tab showing, the cursor kept
            const opened = await (async () => {
                await agentPage(h, `globalStore.set(agentsModel().cursorIdAtom, ${JSON.stringify(PLAIN[0])}); await nap(200); return true;`);
                const at = await centerOf(h, watchSel("[data-lead-count]"));
                await mouse(h, at.x, at.y, true);
                return agentPage(
                    h,
                    `const C = await mod("app/view/agents/cockpitsessionstore.ts");
                    const ok = await until(() => document.querySelector("[data-cockpit-zoom]")?.querySelector('[data-workspace-run="${LEAD.watch.run}"]') != null, ${WAIT_MS});
                    const z = document.querySelector("[data-cockpit-zoom]");
                    const active = [...(z?.querySelectorAll("[data-workspace-tab]") ?? [])].find((t) => t.querySelector("[data-workspace-tab-indicator]"));
                    return { ok, zoom: globalStore.get(C.cockpitZoomAtom), active: active?.dataset.workspaceTab ?? null,
                        cursor: globalStore.get(agentsModel().cursorIdAtom), lifted: document.querySelector("[data-tile-lifted]") != null };`
                );
            })();
            await h.shot(SHOT(4, "open-run"));
            await agentPage(
                h,
                `const C = await mod("app/view/agents/cockpitsessionstore.ts");
                globalStore.set(C.cockpitZoomAtom, null);
                await until(() => document.querySelector("[data-cockpit-zoom]") == null, ${WAIT_MS});
                await nap(500);
                return true;`
            );
            rec(
                "open-run: a click on the lead's count zooms it with its Run tab active, without selecting or lifting the tile",
                opened?.ok === true &&
                    opened.zoom === LEAD.watch.id &&
                    opened.active === `run:${LEAD.watch.run}` &&
                    opened.cursor === PLAIN[0] &&
                    opened.lifted === false,
                JSON.stringify(opened)
            );

            // merge: the fourth task merges
            const merged = await mergeNext(h, ctx, WATCH_MERGED + 1, 2);
            await h.shot(SHOT(5, "merge"));
            rec(
                "merge: when a task merges its segment eases from the working fill to the merged one, and the count rolls to 'Task 5 of 12 · 6 workers'",
                merged?.first.tickParts === 2 &&
                    merged.first.fill !== merged.settled.fill &&
                    merged.before.fill !== merged.settled.fill &&
                    merged.settled.part === "merged" &&
                    merged.settled.count === "Task 5 of 12 · 6 workers",
                JSON.stringify(merged)
            );

            // reduced-motion: the next merge lands at once
            let reduced = null;
            try {
                await h.cdp("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "reduce" }] });
                await h.ev(`new Promise((r) => setTimeout(r, 300))`);
                reduced = await mergeNext(h, ctx, WATCH_MERGED + 2, 3);
            } finally {
                await h.cdp("Emulation.setEmulatedMedia", { features: [] });
            }
            rec(
                "reduced-motion: under reduced motion a merge's segment takes its color and the count its number in the frame the change renders",
                reduced?.first.tickParts === 0 &&
                    reduced.first.fill === reduced.settled.fill &&
                    reduced.before.fill !== reduced.settled.fill &&
                    reduced.first.count === "Task 6 of 12 · 5 workers" &&
                    reduced.settled.part === "merged",
                JSON.stringify(reduced)
            );

            // long-plan: over STRIP_MAX tasks, one plain bar; the line as tall
            const b3 = await read(h);
            await h.shot(SHOT(6, "long-plan"));
            const long = b3[LEAD.long.id];
            rec(
                `long-plan: a plan of ${LONG.total} tasks (over ${STRIP_MAX}) draws one plain bar of merged and working; its footer is as tall as one of twelve and an ordinary tile's, the long names cut on one line`,
                long?.bar?.kind === "plain" &&
                    JSON.stringify(long.bar.parts) === JSON.stringify(["merged", "working"]) &&
                    long.count === `Task ${LONG.merged + 1} of ${LONG.total} · ${LONG.running} workers` &&
                    long.countWhole &&
                    long.text.startsWith(LONG_NAME(LONG.merged)) &&
                    long.textCut &&
                    long.lineH === 18 &&
                    long.footerH === plainH(b3) &&
                    long.footerH === b3[LEAD.watch.id].footerH,
                JSON.stringify({ long, plain: b3[PLAIN[0]] })
            );

            // narrow: eight sessions at 1440px
            await setRoster(h, ctx.f.agents);
            await h.cdp("Emulation.setDeviceMetricsOverride", VIEW_NARROW_BOARD);
            const narrowed = await waitTiles(
                h,
                `(b) => ${JSON.stringify(ALL_IDS)}.every((id) => b[id] != null) && b[${JSON.stringify(LEAD.watch.id)}].w < ${NARROW_TILE_PX} && b[${JSON.stringify(LEAD.watch.id)}].width === "narrow"`
            );
            const b4 = await read(h);
            await h.shot(SHOT(7, "narrow"));
            await h.cdp("Emulation.setDeviceMetricsOverride", VIEW_WIDE);
            const nw = b4[LEAD.watch.id];
            const nl = b4[LEAD.long.id];
            const leads = Object.values(LEAD).map((l) => b4[l.id]);
            rec(
                "narrow: eight sessions at 1440px; a lead tile under 400px names one running task and the rest as a count, the count reading '6/12 · 5 workers'; long names are cut and no line wraps or grows the footer",
                narrowed &&
                    nw.text === `${WATCH_TASKS[5]}, 4 more` &&
                    nw.count === "6/12 · 5 workers" &&
                    nl.width === "narrow" &&
                    nl.text === `${LONG_NAME(LONG.merged)}, 2 more` &&
                    nl.textCut &&
                    nl.count === `${LONG.merged + 1}/${LONG.total} · ${LONG.running} workers` &&
                    b4[LEAD.turn.id].count === "12/12" &&
                    leads.every((t) => t.footerH === plainH(b4) && t.countWhole && (t.lineH === 18 || t.lineH === 0)),
                JSON.stringify({ narrowed, leads, plain: b4[PLAIN[0]] })
            );
            return steps;
        },
        async teardown(h) {
            await h.cdp("Emulation.setEmulatedMedia", { features: [] }).catch(() => {});
            await h.cdp("Emulation.setDeviceMetricsOverride", VIEW_WIDE).catch(() => {});
            try {
                await agentPage(
                    h,
                    `const C = await mod("app/view/agents/cockpitsessionstore.ts");
                    globalStore.set(C.cockpitRunsAtom, (prev) => {
                        const { [${JSON.stringify(CHANNEL)}]: _r, ...byChannel } = prev.byChannel;
                        const { [${JSON.stringify(CHANNEL)}]: _f, ...fetchedAt } = prev.fetchedAt;
                        return { ...prev, byChannel, fetchedAt };
                    });
                    const ids = ${JSON.stringify(ALL_IDS)};
                    globalStore.set(C.sessionSightAtom, (prev) => Object.fromEntries(Object.entries(prev).filter(([k]) => !ids.includes(k))));
                    globalStore.set(C.cockpitZoomAtom, null);
                    const key = ${JSON.stringify(WAIT_KEY)};
                    globalStore.set(C.escalationStateAtom, (prev) => Object.fromEntries(Object.entries(prev).filter(([k]) => k !== key)));
                    localStorage.removeItem(${JSON.stringify(DEV_ITEMS_KEY)});
                    const A = await mod("app/view/agents/attentionstore.ts");
                    await A.loadAttention();
                    const objs = ${JSON.stringify(Object.values(LEAD).flatMap((l) => [["run", l.run], ...(l.dag ? [["dag", l.dag]] : [])]))};
                    for (const [otype, oid] of objs) WOS.updateWaveObject({ updatetype: "delete", otype, oid });
                    return true;`
                );
            } catch (e) {
                console.error(`${NAME}: clearing the fixture state failed: ${e?.message ?? e}`);
            }
            await restoreRoster(h);
        },
    },
];
