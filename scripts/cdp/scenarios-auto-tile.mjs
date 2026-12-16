// auto-tile: a scenario of the autonomous initiatives plan (docs/superpowers/plans/2026-12-02-autonomous-initiative-pipeline.md).
// The Cockpit's conductor tiles (board CockpitTile) from the `conductors` cockpit fixture: its roster through the dev
// roster (setRoster) and its efforts through devmock's devMockEffortsAtom, which the conductor store reads in place of
// the live effort list. Two live runs under a fixture channel no server lists give the working and the paused
// conductor a footer run and the paused card what finishes. The sessions are seen as prompted first, so none starts in
// the Idle line. No conductor starts: Pause is pressed with EffortAutoCommand held, and the payload is read.
//
// The idle conductors and leads design (docs/superpowers/specs/2026-12-03-idle-conductor-tiles-design.md) adds a run lead whose
// run and dag are seeded in the object store, the initiatives' chunks, and three plain sessions, one with a long
// project, so the board holds eight. The lead is given no sight, so it is seen idle at first sight.
//
// Steps: working (Working chip, Pause, the active chunk in the footer), paused (Paused with its age, Resume, the
// paused card), checkin (Asking, the check-in card with its three answers, the breath), pause-held (Pause sends
// the initiative's pause and holds the button while the write is in flight), narrow-header (eight sessions at 1440px:
// a title that fits is whole while its project is cut), plain-bar (an initiative of over 24 chunks draws one bar),
// words (an idle conductor as Working, Watching and Your turn), lead (a lead's tile, gone when its approvals turn
// autonomous), open-tab (a click on the bar of a lead's tile zooms with its Run tab showing), dismiss (d on an idle
// conductor).
//
// The conductor's footer (Task 4) gives the working initiative board Main's 40 chunks, three in progress (one by its
// run, whose dag and digest are seeded, one by the agent it started, one not yet worked), the paused one none in
// progress and the check-in one only chunks that wake later. Its steps: main (Now and Next at a wide tile beside a
// lead's and an ordinary one), paused (Nothing in progress, no working part), wake (Next with its wake), narrow (the
// short counts, no stage or wake, long names cut on one line), other-day (a wake and a pause name their day),
// selected (the footer unchanged), open-initiative (a
// click on the chunk count zooms with the initiative tab and no Run tab), waits-on-you and flash (the run's wait turning yours, the
// footer washing once), chunk-lands (the next chunk slides up into Now as the count rolls and the bar eases),
// reduced-motion (the same changes land at once, and no wash), refused-start (a refused start gives way to a run that
// waits on you and to one at work), worker-asks (an agent the conductor started asks: the tile reads Asking over a
// refused start, its card names the agent and its question, and Open lands on that agent).

import { SCENARIOS as COCKPIT_FIXTURES } from "../cockpit-fixtures/scenarios.mjs";
import { agentPage, restoreRoster, setRoster, settledTurnCount } from "./agent-page-fixtures.mjs";
import { VIEW_WIDE } from "./scenarios-cockpit-thumbs.mjs";
import { dayTime, releaseRpc, timeText, UNCUT_LIB } from "./scenarios-shared.mjs";

const NAME = "auto-tile";
const SHOT = (n, what) => `cdp-shots/${NAME}-${n}-${what}.png`;
const CHANNEL = "a7e1c0f2-3b4d-4c5e-8f60-71829a3b4c5e";
const WAIT_MS = 10_000;
const MIN = 60_000;
const ID = { work: "cond-work", paused: "cond-paused", checkin: "cond-checkin" };
const RUN = { work: "8e1f0a2b-1a2b-4c3d-8e4f-5a6b7c8d9e01", paused: "77a0c1d2-1a2b-4c3d-8e4f-5a6b7c8d9e02" };
// the run lead and the plain sessions that fill the board to eight; long has a project too long to fit beside its name
const LEAD = { id: "auto-tile-lead", run: "6b2d4e1f-1a2b-4c3d-8e4f-5a6b7c8d9e03", dag: "6b2d4e1f-1a2b-4c3d-8e4f-5a6b7c8d9e04" };
const PLAIN = { long: "auto-tile-long", a: "auto-tile-a", b: "auto-tile-b" };
const EXTRA = [LEAD.id, ...Object.values(PLAIN)];
const LONG_PROJECT = "universal-parser-config-generator-platform";
// DEV_ATTENTION_ITEMS_KEY in frontend/app/view/agents/attentionstore.ts
const DEV_ITEMS_KEY = "wave:dev-attention-items";
const WAIT_KEY = `${NAME}:work-wait`;
// the Narrow board: eight sessions in a 1440px window
const VIEW_NARROW_BOARD = { ...VIEW_WIDE, width: 1440, height: 900 };
// board Main's initiative, past STRIP_MAX (runstrip.ts): the chunks from its first in progress are named
const LONG_CHUNKS = { done: 16, active: 3, total: 40 };
const CHUNK = {
    bench: "Switchover bench on DEV",
    restore: "Restore lost detection",
    alerts: "Alerts merge per entity",
    firstSeen: "First-seen events fire",
    history: "Alert history in the portal",
    thresholds: "Thresholds for each tenant",
};
const WORK_NAMED = [CHUNK.bench, CHUNK.restore, CHUNK.alerts, CHUNK.firstSeen, CHUNK.history];
// the agent the working conductor started (cockpit-fixtures conductors)
const WORK_AGENT = "cond-work-agent";
const WORKER_NAME = "Rounding rule";
const WORKER_QUESTION = "Round half-up, or to even?";
// long enough for a chip to change if it was going to
const GAVE_WAY_MS = 1_000;
// the working conductor's run's dag: its sixth of nine tasks with two running, which with its agent makes 3 workers
const WORK_DAG = "8e1f0a2b-1a2b-4c3d-8e4f-5a6b7c8d9e05";
const WORK_TASKS = ["done", "done", "done", "done", "done", "running", "running", "pending", "pending"];
const WORK_DIGEST = {
    dagversion: 1,
    health: "ok",
    counts: { total: 9, done: 5, running: 2, stalled: 0, dependencywaiting: 2, attention: 0, recoveredretry: 0, mergeready: 0 },
    next: {},
    tasks: [],
    durations: {},
    report: {},
};
// the Narrow board's long chunk names
const LONG_NAME = {
    bench: "Switchover bench on DEV: the new detector passes against today's on every tenant",
    firstSeen: "First-seen events fire for every entity type the old path covered",
};
// a footer at about 55px: a 1px border, the 3px bar and two 20px lines in their padding
const FOOTER_PX = [53, 57];
const LINE_PX = 20;
// board Main's tiles are wider than the narrow line (NARROW_TILE_PX, cockpittilefooter.tsx)
const VIEW_MAIN = { ...VIEW_WIDE, width: 2200 };
const NARROW_TILE_PX = 400;
const LEAD_TASKS = ["done", "done", "done", "running", "running", "running", "pending", "pending"];

function fixture(now) {
    const { agents, efforts } = COCKPIT_FIXTURES.conductors(now);
    const txOf = (id) => agents.find((a) => a.id === id).transcriptPath;
    const run = (k, title) => ({
        otype: "run",
        oid: RUN[k],
        id: RUN[k],
        version: 1,
        goal: title,
        title,
        workspaceid: "",
        projectpath: "C:\\code\\waveterm",
        phases: [],
        channeloid: CHANNEL,
        status: "running",
        createdts: now - 10 * MIN,
        origintranscript: txOf(ID[k]),
        ...(k === "work" ? { dagoref: WORK_DAG } : {}),
    });
    const workDag = {
        otype: "dag",
        oid: WORK_DAG,
        id: WORK_DAG,
        version: 1,
        runid: RUN.work,
        channelid: CHANNEL,
        parallelism: 2,
        status: "running",
        failures: 0,
        createdts: now - 10 * MIN,
        updatedts: now - MIN,
        autonomous: true,
        tasks: WORK_TASKS.map((state, i) => ({
            id: `w-${i + 1}`,
            label: `Bench task ${i + 1}`,
            state,
            ...(state === "done" ? { merged: true } : {}),
        })),
    };
    const chunks = (done, active, total) =>
        Array.from({ length: total }, (_, i) => ({
            label: `Chunk ${i + 1}`,
            status: i < done ? "done" : i < done + active ? "active" : "pending",
        }));
    // the first in progress is its run's, the second its agent's
    const workChunks = chunks(LONG_CHUNKS.done, LONG_CHUNKS.active, LONG_CHUNKS.total).map((c, i) => {
        const n = i - LONG_CHUNKS.done;
        const refs = [
            [{ kind: "run", oref: `run:${RUN.work}`, ts: now - 10 * MIN }],
            [{ kind: "agent", oref: `agent:${WORK_AGENT}`, ts: now - 5 * MIN }],
        ];
        return { ...c, label: WORK_NAMED[n] ?? c.label, ...(refs[n] ? { workrefs: refs[n] } : {}) };
    });
    // every chunk left wakes later, the thresholds first
    const wakeChunks = (e) =>
        chunks(e.done, 0, e.total).map((c, i) =>
            c.status === "done"
                ? c
                : i === e.done + 1
                  ? { ...c, label: CHUNK.thresholds, wakets: now + 30 * MIN }
                  : { ...c, wakets: now + 90 * MIN }
        );
    const withChunks = efforts.map((e) => {
        switch (e.autonomy.conductor) {
            case `tab:${ID.work}`:
                return { ...e, done: LONG_CHUNKS.done, total: LONG_CHUNKS.total, activechunk: CHUNK.bench, chunks: workChunks };
            case `tab:${ID.paused}`:
                return { ...e, chunks: chunks(e.done, 0, e.total) };
        }
        return { ...e, chunks: wakeChunks(e) };
    });
    const plain = (id, name, project) => ({
        id,
        name,
        project,
        task: "",
        state: "working",
        agent: "claude",
        activeMs: 3 * MIN,
        blockId: `${id}-blk`,
        transcriptPath: `C:\\arc-verify-auto-tile\\${id}.jsonl`,
    });
    const lead = {
        ...plain(LEAD.id, "Theme picker lead", "waveterm"),
        state: "idle",
        idleSince: now - 20 * MIN,
        atPrompt: true,
        runId: LEAD.run,
    };
    const leadRun = {
        otype: "run",
        oid: LEAD.run,
        id: LEAD.run,
        version: 1,
        goal: "Theme picker",
        title: "Theme picker",
        mode: "orchestrator",
        workspaceid: "",
        projectpath: "C:\\code\\waveterm",
        phases: [{ workerorefs: [`tab:${LEAD.id}`] }],
        channeloid: CHANNEL,
        status: "running",
        createdts: now - 30 * MIN,
        dagoref: LEAD.dag,
        autonomous: false,
    };
    const leadDag = {
        otype: "dag",
        oid: LEAD.dag,
        id: LEAD.dag,
        version: 1,
        runid: LEAD.run,
        channelid: CHANNEL,
        parallelism: 3,
        status: "running",
        failures: 0,
        createdts: now - 30 * MIN,
        updatedts: now - MIN,
        autonomous: false,
        tasks: LEAD_TASKS.map((state, i) => ({
            id: `t-${i + 1}`,
            label: `Theme task ${i + 1}`,
            state,
            ...(state === "done" ? { merged: true } : {}),
        })),
    };
    return {
        agents: [
            ...agents,
            lead,
            plain(PLAIN.long, "Parsers", LONG_PROJECT),
            plain(PLAIN.a, "Docs sweep", "waveterm"),
            plain(PLAIN.b, "Bench", "waveterm"),
        ],
        efforts: withChunks,
        runs: [run("work", "Lane merge flake"), run("paused", "Attention cards")],
        leadRun,
        leadDag,
        workDag,
        // the working conductor's last turn: a prompt, then steps
        entries: [
            { kind: "user", text: "pick up the next chunk" },
            { kind: "action", verb: "Bash", target: "wsh runs show 8e1f", outcome: "ok" },
            { kind: "message", text: "Run 8e1f is on its third task. I'll look again when it lands." },
        ],
    };
}

// each fixture tile as the DOM draws it
const READ = `(() => {
    const flat = (el) => (el?.textContent ?? "").replace(/\\s+/g, " ").trim();
    const ids = ${JSON.stringify([...Object.values(ID), ...EXTRA])};
    const cut = (el) => el != null && el.scrollWidth > el.clientWidth;
    return Object.fromEntries(ids.map((id) => {
        const t = document.querySelector('[data-cockpit-thumb="' + id + '"]');
        if (t == null) return [id, null];
        const card = t.querySelector("[data-conductor-card]");
        const control = t.querySelector("[data-conductor-control]");
        const name = t.querySelector("[data-thumb-name]");
        const project = t.querySelector("[data-thumb-project]");
        const bar = t.querySelector("[data-tile-bar]");
        return [id, {
            state: t.dataset.thumbState,
            w: t.offsetWidth,
            nameCut: cut(name),
            projectW: project?.getBoundingClientRect().width ?? 0,
            projectCut: cut(project),
            bar: bar ? { kind: bar.dataset.tileBar, parts: [...bar.querySelectorAll("[data-bar-part]")].map((p) => ({
                dot: p.dataset.barPart, w: p.getBoundingClientRect().width })), w: bar.getBoundingClientRect().width } : null,
            liveTurn: t.querySelector("[data-turn-live]") != null,
            foldedTurn: t.querySelector("[data-turn-fold]") != null,
            conductor: t.dataset.thumbConductor ?? null,
            name: flat(t.querySelector("[data-thumb-name]")),
            project: flat(t.querySelector("[data-thumb-project]")),
            chip: flat(t.querySelector("[data-state-chip]")),
            age: flat(t.querySelector("[data-thumb-age]")),
            control: control ? { kind: control.dataset.conductorControl, text: flat(control), disabled: control.disabled } : null,
            card: card ? {
                kind: card.dataset.conductorCard,
                title: flat(card.querySelector("[data-conductor-card-title]")),
                detail: flat(card.querySelector("[data-conductor-card-detail]")),
                acts: [...card.querySelectorAll("[data-conductor-act]")].map((b) => flat(b)),
            } : null,
            workerAsk: (() => {
                const w = t.querySelector("[data-worker-ask]");
                return w == null ? null : {
                    id: w.dataset.workerAsk,
                    title: flat(w.querySelector("[data-worker-ask-title]")),
                    text: flat(w.querySelector("[data-worker-ask-text]")),
                    open: flat(w.querySelector("[data-worker-ask-open]")),
                };
            })(),
            footer: flat(t.querySelector("[data-thumb-footer]")),
            footerH: t.querySelector("[data-thumb-footer]")?.getBoundingClientRect().height ?? 0,
            cf: (() => {
                const f = t.querySelector("[data-conductor-footer]");
                if (f == null) return null;
                const line = (slot) => {
                    const l = f.querySelector('[data-footer-line="' + slot + '"]');
                    const chunk = l?.querySelector("[data-footer-chunk]");
                    return l == null ? null : {
                        label: flat(chunk ?? l),
                        meta: l.querySelector("[data-footer-meta]") ? flat(l.querySelector("[data-footer-meta]")) : null,
                        tone: l.querySelector("[data-footer-stage]")?.dataset.footerStage ?? null,
                        color: l.querySelector("[data-footer-stage]") ? getComputedStyle(l.querySelector("[data-footer-stage]")).color : null,
                        h: l.getBoundingClientRect().height,
                        cut: cut(chunk),
                    };
                };
                return {
                    now: line("now"),
                    next: line("next"),
                    count: flat(f.querySelector("[data-footer-chunk-count]")),
                    work: flat(f.querySelector("[data-footer-work]")),
                    flash: (f.querySelector("[data-footer-body]")?.className ?? "").includes("changeFlash"),
                };
            })(),
            scan: t.querySelector("[data-thumb-scan]") != null,
            breathe: t.querySelector("[data-thumb-breathe]") != null,
        }];
    }));
})()`;

// the header's count and the Idle line
const READ_BOARD = `(() => ({
    turn: (document.querySelector("[data-cockpit-turn-count]")?.textContent ?? "").replace(/\\s+/g, " ").trim(),
    idle: [...document.querySelectorAll("[data-idle-name]")].map((b) => b.dataset.idleName),
    grid: document.querySelector("[data-cockpit-board]")?.dataset.grid ?? null,
    tiles: document.querySelectorAll("[data-cockpit-thumb]").length,
}))()`;

const read = (h) => h.ev(READ);
const readBoard = (h) => h.ev(READ_BOARD);
const waitTiles = (h, test) => agentPage(h, `return until(() => { const b = ${READ}; return (${test})(b); }, ${WAIT_MS});`);

// the waiting color (--color-warning) as computed
const WARNING_RGB = "rgb(230, 180, 80)";
// past the wash's 1.2s (CHANGE_FLASH_MS)
const FLASH_SETTLE_MS = 1600;
// a landing is sampled on a stepped clock: each frame moves the footer's animations on by this much, however long the
// frame took. The shortest of them is 140ms, so a busy machine's few frames cannot step over one
const LANDS_STEP_MS = 10;
// and the slide, roll and bar ease all finish well inside this many
const LANDS_FRAMES = 60;
// where a footer line can stand: leaving above, Now, Next, entering below
const SLOT_YS = [-LINE_PX, 0, LINE_PX, 2 * LINE_PX];
const WORK_FOOTER = `[data-cockpit-thumb="${ID.work}"] [data-conductor-footer]`;

// window.__autoTileFlash counts, each frame, the times the working conductor's footer starts its wash
const WATCH_FLASH = `const w = (window.__autoTileFlash = { starts: 0, on: false, run: true });
    const tick = () => {
        const on = (document.querySelector('${WORK_FOOTER} [data-footer-body]')?.className ?? "").includes("changeFlash");
        if (on && !w.on) w.starts++;
        w.on = on;
        if (w.run) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
    return true;`;
const STOP_FLASH = `const w = window.__autoTileFlash;
    if (w == null) return null;
    w.run = false;
    delete window.__autoTileFlash;
    return { starts: w.starts, on: w.on };`;

// the working conductor's chunk `from` lands and it gives `to` its run, then each of LANDS_FRAMES frames' footer: its
// lines (key, slot, y), the count's rolling spans and text (flat: the page helper's), and the plain bar's merged share.
// motion times its frames by performance.now(); CSS transitions and motion's opacity fades are stepped by hand
const landChunk = (from, to) => `const D = await mod("app/view/agents/devmock.ts");
    let clock = performance.now();
    const held = new Set();
    const step = (root) => {
        clock += ${LANDS_STEP_MS};
        for (const a of held) {
            a.currentTime += ${LANDS_STEP_MS};
            if (a.currentTime >= a.effect.getComputedTiming().endTime) {
                held.delete(a);
                a.finish();
            }
        }
        for (const a of root?.getAnimations({ subtree: true }) ?? []) {
            if (held.has(a) || a.effect.getComputedTiming().endTime === Infinity) continue;
            a.pause();
            a.currentTime = 0;
            held.add(a);
        }
    };
    globalStore.set(D.devMockEffortsAtom, (prev) => prev.map((e) => e.autonomy?.conductor !== "tab:${ID.work}" ? e : {
        ...e,
        done: e.done + 1,
        chunks: e.chunks.map((c) => c.label === ${JSON.stringify(from)} ? { ...c, status: "done" }
            : c.label === ${JSON.stringify(to)} ? { ...c, status: "active", workrefs: [{ kind: "run", oref: "run:${RUN.work}", ts: Date.now() }] }
            : c),
    }));
    const frames = [];
    performance.now = () => clock;
    try {
        for (let i = 0; i < ${LANDS_FRAMES}; i++) {
            await new Promise((r) => requestAnimationFrame(r));
            const f = document.querySelector('${WORK_FOOTER}');
            step(f);
            if (f == null) continue;
            const bar = f.querySelector('[data-tile-bar="plain"]');
            const merged = bar?.querySelector('[data-bar-part="merged"]');
            frames.push({
                lines: [...f.querySelectorAll("[data-footer-line]")].map((l) => ({ key: l.dataset.footerKey, slot: l.dataset.footerLine,
                    y: Math.round(new DOMMatrix(getComputedStyle(l).transform).m42 * 10) / 10 })),
                rolls: f.querySelectorAll("[data-footer-chunk-count] span span").length,
                count: flat(f.querySelector("[data-footer-chunk-count]")),
                merged: bar && merged ? merged.getBoundingClientRect().width / bar.getBoundingClientRect().width : null,
            });
        }
    } finally {
        delete performance.now;
        for (const a of held) a.finish();
    }
    return { frames };`;

// window:reducedmotion set page-side over the loaded config, or (on false) the config as it was put back
const setReducedMotion = (h, on) =>
    agentPage(
        h,
        `const { atoms } = await mod("app/store/global-atoms.ts");
        if (${JSON.stringify(on)}) {
            window.__autoTileCfg ??= globalStore.get(atoms.fullConfigAtom);
            const cfg = window.__autoTileCfg;
            globalStore.set(atoms.fullConfigAtom, { ...cfg, settings: { ...cfg.settings, "window:reducedmotion": true } });
        } else if (window.__autoTileCfg !== undefined) {
            globalStore.set(atoms.fullConfigAtom, window.__autoTileCfg);
            delete window.__autoTileCfg;
        }
        return globalStore.get(atoms.prefersReducedMotionAtom);`
    );

// the working conductor's run's wait, which its lead has: gone, or back and past the idle lead's 5 minutes, so yours;
// returns whose it is
const setWait = (h, on) =>
    agentPage(
        h,
        `const C = await mod("app/view/agents/cockpitsessionstore.ts");
        const M = await mod("app/view/agents/cockpitsessionmodel.ts");
        const A = await mod("app/view/agents/attentionstore.ts");
        const model = agentsModel();
        const key = ${JSON.stringify(WAIT_KEY)};
        localStorage.setItem(${JSON.stringify(DEV_ITEMS_KEY)}, JSON.stringify(${JSON.stringify(on)} ? [{ key,
            kind: "dag-blocked", channelid: ${JSON.stringify(CHANNEL)}, runid: ${JSON.stringify(RUN.work)},
            source: "Lane merge flake", text: "The final stage failed on step 2", action: "Review", phaseidx: 0,
            leadhas: true, waitingsince: Date.now() - ${MIN} }] : []));
        await A.loadAttention();
        C.stepCockpit(model);
        if (${JSON.stringify(on)}) {
            globalStore.set(C.escalationStateAtom, (prev) => ({ ...prev, [key]: { ...prev[key], watchedMs: M.WAIT_TIMER_MS } }));
            C.stepCockpit(model);
        }
        await nap(300);
        return globalStore.get(C.runWaitAtom(${JSON.stringify(RUN.work)}))?.owner ?? null;`
    );

export const AUTO_TILE_SCENARIOS = [
    {
        name: NAME,
        surface: "cockpit",
        async arrange(h) {
            const ctx = {};
            try {
                await h.goto("cockpit");
                const f = fixture(Date.now());
                ctx.f = f;
                // before the roster, so the lineage reads the lead's run and dag from its first frame
                await agentPage(
                    h,
                    `for (const o of ${JSON.stringify([f.leadDag, f.leadRun, f.workDag])}) WOS.updateWaveObject({ updatetype: "update", otype: o.otype, oid: o.oid, obj: o });
                    const G = await mod("app/view/agents/runlineagestore.ts");
                    globalStore.set(G.runDigestsAtom, (prev) => ({ ...prev, ${JSON.stringify(RUN.work)}: ${JSON.stringify(WORK_DIGEST)} }));
                    const L = await mod("app/view/agents/livetranscriptatoms.ts");
                    globalStore.set(L.liveEntriesByIdAtom, (prev) => ({ ...prev, ${JSON.stringify(ID.work)}: ${JSON.stringify(f.entries)} }));
                    return true;`
                );
                await agentPage(
                    h,
                    `const C = await mod("app/view/agents/cockpitsessionstore.ts");
                    const sight = { dismissedAt: null, prompted: true, state: "working" };
                    globalStore.set(C.sessionSightAtom, (prev) => ({ ...prev,
                        ...Object.fromEntries(${JSON.stringify(Object.values(ID))}.map((id) => [id, sight])) }));
                    return true;`
                );
                await setRoster(h, f.agents);
                await agentPage(
                    h,
                    `const D = await mod("app/view/agents/devmock.ts");
                    const C = await mod("app/view/agents/cockpitsessionstore.ts");
                    if (!("__autoTileEffortsPrev" in window)) window.__autoTileEffortsPrev = globalStore.get(D.devMockEffortsAtom);
                    globalStore.set(D.devMockEffortsAtom, ${JSON.stringify(f.efforts)});
                    const runs = ${JSON.stringify(f.runs)};
                    globalStore.set(C.cockpitRunsAtom, (prev) => ({
                        byChannel: { ...prev.byChannel, ${JSON.stringify(CHANNEL)}: runs },
                        fetchedAt: { ...prev.fetchedAt, ${JSON.stringify(CHANNEL)}: Date.now() },
                        loadedAt: prev.loadedAt ?? Date.now(),
                    }));
                    return true;`
                );
                const shown = await waitTiles(
                    h,
                    `(b) => ${JSON.stringify(Object.values(ID))}.every((id) => b[id]?.conductor != null) && ${JSON.stringify(EXTRA)}.every((id) => b[id] != null)`
                );
                if (!shown) {
                    throw new Error(`the conductor tiles did not reach the board: ${JSON.stringify(await read(h))}`);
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
                rec("arrange the conductors fixture", false, ctx.arrangeError);
                return steps;
            }
            const { efforts } = ctx.f;
            const eff = (id) => efforts.find((e) => e.autonomy.conductor === `tab:${id}`);
            const b = await read(h);
            await h.shot(SHOT(1, "tiles"));

            const work = b[ID.work];
            const we = eff(ID.work);
            rec(
                "working: the initiative's title and project, the Working chip with its scan line, Pause in the header, no card",
                work?.conductor === "auto" &&
                    work.name === we.title &&
                    work.project === we.project &&
                    work.chip === "Working" &&
                    work.scan &&
                    work.control?.kind === "pause" &&
                    work.control.text === "Pause" &&
                    work.card == null,
                JSON.stringify(work)
            );

            // main: board Main's tiles are wide: the conductor's footer beside a lead's and an ordinary tile
            await h.cdp("Emulation.setDeviceMetricsOverride", VIEW_MAIN);
            const wide = await waitTiles(
                h,
                `(b) => b[${JSON.stringify(ID.work)}]?.w >= ${NARROW_TILE_PX} && b[${JSON.stringify(ID.work)}].cf?.count === "${LONG_CHUNKS.done}/${LONG_CHUNKS.total} chunks"`
            );
            const mb = await read(h);
            await h.shot(SHOT(10, "main"));
            const mf = mb[ID.work]?.cf;
            const onLine = (t) => t.cf.now.h === LINE_PX && t.cf.next.h === LINE_PX;
            const footerSized = (t) => t.footerH >= FOOTER_PX[0] && t.footerH <= FOOTER_PX[1];
            rec(
                "main: a wide conductor's footer is the initiative's plain bar and two lines of about 55px: Now 'Switchover bench on DEV' with 'Running · 5/9 tasks, 2 more chunks' and '16/40 chunks'; Next 'First-seen events fire' with '1 run · 3 workers' (its run's two running tasks and the agent it started); beside a lead's tile and an ordinary one",
                wide &&
                    mf?.now?.label === CHUNK.bench &&
                    mf.now.meta === "Running · 5/9 tasks, 2 more chunks" &&
                    mf.count === `${LONG_CHUNKS.done}/${LONG_CHUNKS.total} chunks` &&
                    mf.next?.label === CHUNK.firstSeen &&
                    mf.next.meta == null &&
                    mf.work === "1 run · 3 workers" &&
                    onLine(mb[ID.work]) &&
                    footerSized(mb[ID.work]) &&
                    mb[ID.work].bar?.kind === "plain" &&
                    mb[LEAD.id]?.bar?.kind === "segments" &&
                    mb[PLAIN.a] != null &&
                    mb[PLAIN.a].cf == null &&
                    mb[PLAIN.a].bar == null,
                JSON.stringify({ work: mb[ID.work], lead: mb[LEAD.id]?.footer, plain: mb[PLAIN.a]?.footer })
            );

            const paused = b[ID.paused];
            const pe = eff(ID.paused);
            const pf = mb[ID.paused]?.cf;
            rec(
                "paused: the Paused chip with its age, Resume in the header, and the card 'Paused by you <time>' naming the live run that finishes; with no chunk in progress its footer reads 'Nothing in progress', '3/8 chunks', its next chunk and '1 run', and its bar has no working part",
                pf?.now?.label === "Nothing in progress" &&
                    pf.now.meta == null &&
                    pf.count === `${pe.done}/${pe.total} chunks` &&
                    pf.next?.label === `Chunk ${pe.done + 1}` &&
                    pf.work === "1 run" &&
                    footerSized(mb[ID.paused]) &&
                    mb[ID.paused].bar?.parts.length === pe.total &&
                    !mb[ID.paused].bar.parts.some((p) => p.dot === "working") &&
                    paused?.conductor === "paused" &&
                    paused.chip === "Paused" &&
                    // the age counts on the board's clock (structuralNowAtom), which ticks apart from the fixture's
                    // now, so it may read one minute short
                    /^1[78]m$/.test(paused.age) &&
                    !paused.scan &&
                    paused.control?.kind === "resume" &&
                    paused.control.text === "Resume" &&
                    paused.card?.kind === "paused" &&
                    paused.card.title === `Paused by you ${timeText(pe.autonomy.pausedts)}` &&
                    paused.card.detail === `Run ${RUN.paused.slice(0, 8)} finishes; nothing new starts until you resume.`,
                JSON.stringify({ paused, pf })
            );

            const checkin = b[ID.checkin];
            const ce = eff(ID.checkin);
            rec(
                "checkin: the Asking chip with its age and the breath, no header control, and the card 'The plan grew from 12 to 24 chunks. Keep going?' with What it added, Stop, Keep going",
                checkin?.conductor === "checkin" &&
                    checkin.chip === "Asking" &&
                    /^[34]m$/.test(checkin.age) &&
                    checkin.breathe &&
                    checkin.control == null &&
                    checkin.card?.kind === "checkin" &&
                    checkin.card.title === `The plan grew from ${ce.autonomy.baseline} to ${ce.total} chunks. Keep going?` &&
                    JSON.stringify(checkin.card.acts) === JSON.stringify(["What it added", "Stop", "Keep going"]),
                JSON.stringify(checkin)
            );

            // wake: every chunk left wakes later; Next is the one that wakes first
            const cf = mb[ID.checkin]?.cf;
            const wakets = ce.chunks.find((c) => c.label === CHUNK.thresholds).wakets;
            rec(
                "wake: with nothing in progress and every chunk left waiting on a wake, Now reads 'Nothing in progress' and Next the chunk that wakes first, 'wakes <time>'",
                cf?.now?.label === "Nothing in progress" &&
                    cf.next?.label === CHUNK.thresholds &&
                    cf.next.meta === `wakes ${timeText(wakets)}` &&
                    cf.count === `${ce.done}/${ce.total} chunks` &&
                    footerSized(mb[ID.checkin]),
                JSON.stringify(cf)
            );

            // selected: selecting the conductor's tile leaves its footer as it was
            const sel = await agentPage(
                h,
                `const prev = globalStore.get(agentsModel().cursorIdAtom);
                globalStore.set(agentsModel().cursorIdAtom, ${JSON.stringify(ID.work)});
                const ok = await until(() => document.querySelector('[data-cockpit-thumb="${ID.work}"][data-thumb-selected]') != null, ${WAIT_MS});
                await nap(400);
                return { ok, prev };`
            );
            const sb = await read(h);
            await h.shot(SHOT(11, "selected"));
            await agentPage(h, `globalStore.set(agentsModel().cursorIdAtom, ${JSON.stringify(sel?.prev ?? null)}); await nap(300); return true;`);
            rec(
                "selected: the selected conductor's footer keeps its two lines, its texts and its height",
                sel?.ok === true &&
                    JSON.stringify(sb[ID.work]?.cf) === JSON.stringify(mf) &&
                    sb[ID.work].footerH === mb[ID.work].footerH,
                JSON.stringify({ selected: sb[ID.work]?.cf, h: sb[ID.work]?.footerH, before: mb[ID.work]?.footerH })
            );

            // open-initiative: a real click on the chunk count zooms the conductor with its initiative tab showing
            const countAt = await agentPage(
                h,
                `globalStore.set(agentsModel().cursorIdAtom, ${JSON.stringify(ID.paused)});
                await nap(200);
                const r = document.querySelector('[data-cockpit-thumb="${ID.work}"] [data-footer-chunk-count]').getBoundingClientRect();
                return { x: r.left + r.width / 2, y: r.top + r.height / 2 };`
            );
            for (const type of ["mouseMoved", "mousePressed", "mouseReleased"]) {
                await h.cdp("Input.dispatchMouseEvent", { type, x: countAt.x, y: countAt.y, button: "left", buttons: type === "mousePressed" ? 1 : 0, clickCount: 1 });
            }
            const initiativeTab = `initiative:${we.oref.replace(/^effort:/, "")}`;
            const openedInit = await agentPage(
                h,
                `const C = await mod("app/view/agents/cockpitsessionstore.ts");
                const activeTab = () => {
                    const z = document.querySelector("[data-cockpit-zoom]");
                    return [...(z?.querySelectorAll("[data-workspace-tab]") ?? [])].find((t) => t.querySelector("[role=tab][aria-selected=true]"))?.dataset.workspaceTab ?? null;
                };
                const ok = await until(() => activeTab() === ${JSON.stringify(initiativeTab)}, ${WAIT_MS});
                // the zoom's second pass, after the initiatives load, adds no Run tab either
                await nap(500);
                const tabs = [...(document.querySelector("[data-cockpit-zoom]")?.querySelectorAll("[data-workspace-tab]") ?? [])].map((t) => t.dataset.workspaceTab);
                return { ok, tabs, zoom: globalStore.get(C.cockpitZoomAtom), active: activeTab(),
                    cursor: globalStore.get(agentsModel().cursorIdAtom), lifted: document.querySelector("[data-tile-lifted]") != null };`
            );
            await h.shot(SHOT(12, "open-initiative"));
            await agentPage(
                h,
                `const C = await mod("app/view/agents/cockpitsessionstore.ts");
                globalStore.set(C.cockpitZoomAtom, null);
                await nap(500);
                return true;`
            );
            await h.cdp("Emulation.setDeviceMetricsOverride", VIEW_WIDE);
            rec(
                "open-initiative: a click on the conductor's chunk count zooms it with its initiative tab active and no Run tab, without selecting or lifting the tile",
                openedInit?.ok === true &&
                    !openedInit.tabs.some((t) => t.startsWith("run:")) &&
                    openedInit.zoom === ID.work &&
                    openedInit.cursor === ID.paused &&
                    openedInit.lifted === false,
                JSON.stringify({ countAt, openedInit })
            );

            // Pause with the write held: the payload is the initiative's oid and "pause", and the button holds
            const press = await agentPage(
                h,
                `const { RpcApi } = await mod("app/store/wshclientapi.ts");
                (window.__heldRpc ??= {}).EffortAutoCommand ??= RpcApi.EffortAutoCommand;
                const calls = [];
                RpcApi.EffortAutoCommand = (_client, data) => { calls.push(data); return new Promise(() => {}); };
                const btn = document.querySelector('[data-cockpit-thumb="${ID.work}"] [data-conductor-control="pause"]');
                const cursor = globalStore.get(agentsModel().cursorIdAtom);
                btn.click();
                btn.click();
                await nap(200);
                return { calls, disabled: btn.disabled, cursorKept: globalStore.get(agentsModel().cursorIdAtom) === cursor };`
            );
            await h.shot(SHOT(2, "pause-held"));
            await releaseRpc(h, "EffortAutoCommand");
            rec(
                "pause-held: pressing Pause sends one EffortAutoCommand { effortoid: the initiative's oid, action: pause } and holds the button while it is in flight, without selecting the tile",
                press?.calls?.length === 1 &&
                    press.calls[0].effortoid === we.oref.replace(/^effort:/, "") &&
                    press.calls[0].action === "pause" &&
                    press.disabled === true &&
                    press.cursorKept === true,
                JSON.stringify(press)
            );

            // narrow-header: eight sessions at 1440px; the long project gives way, the name beside it stays whole
            await h.cdp("Emulation.setDeviceMetricsOverride", VIEW_NARROW_BOARD);
            const narrowed = await waitTiles(h, `(b) => b[${JSON.stringify(PLAIN.long)}]?.w < 400`);
            const nb = await read(h);
            const board = await readBoard(h);
            await h.shot(SHOT(3, "narrow-header"));
            await h.cdp("Emulation.setDeviceMetricsOverride", VIEW_WIDE);
            const long = nb[PLAIN.long];
            rec(
                "narrow-header: eight sessions at 1440px take four columns; a tile under 400px wide keeps a title that fits whole while its long project is cut",
                narrowed &&
                    board.grid?.startsWith("4x") &&
                    board.tiles === 8 &&
                    long.nameCut === false &&
                    long.projectCut === true &&
                    long.projectW > 0,
                JSON.stringify({ board, long })
            );

            // plain-bar: the 30-chunk initiative draws one plain bar sized to its chunks; the 8-chunk one draws segments
            const pb = await read(h);
            const plainBar = pb[ID.work]?.bar;
            const segs = pb[ID.paused]?.bar;
            const share = (dot) => (plainBar?.parts.find((x) => x.dot === dot)?.w ?? 0) / (plainBar?.w || 1);
            rec(
                `plain-bar: an initiative of ${LONG_CHUNKS.total} chunks draws one plain bar, merged ${LONG_CHUNKS.done} and working ${LONG_CHUNKS.active} of it; one of ${eff(ID.paused).total} draws a segment each`,
                plainBar?.kind === "plain" &&
                    Math.abs(share("merged") - LONG_CHUNKS.done / LONG_CHUNKS.total) < 0.02 &&
                    Math.abs(share("working") - LONG_CHUNKS.active / LONG_CHUNKS.total) < 0.02 &&
                    segs?.kind === "segments" &&
                    segs.parts.length === eff(ID.paused).total,
                JSON.stringify({ plainBar, segs })
            );

            // narrow: board Narrow at 1440px with long chunk names: the short counts, no stage or wake, names cut
            const setEffort = (id, fn) =>
                agentPage(
                    h,
                    `const D = await mod("app/view/agents/devmock.ts");
                    globalStore.set(D.devMockEffortsAtom, (prev) => prev.map((e) => (e.autonomy?.conductor === "tab:${id}" ? (${fn})(e) : e)));
                    return true;`
                );
            const relabel = (map) =>
                setEffort(ID.work, `(e) => ({ ...e, chunks: e.chunks.map((c) => ({ ...c, label: (${JSON.stringify(map)})[c.label] ?? c.label })) })`);
            await relabel({ [CHUNK.bench]: LONG_NAME.bench, [CHUNK.firstSeen]: LONG_NAME.firstSeen });
            await h.cdp("Emulation.setDeviceMetricsOverride", VIEW_NARROW_BOARD);
            const narrowed2 = await waitTiles(
                h,
                `(b) => b[${JSON.stringify(ID.work)}]?.w < ${NARROW_TILE_PX} && b[${JSON.stringify(ID.work)}].cf?.count === "${LONG_CHUNKS.done}/${LONG_CHUNKS.total}" && b[${JSON.stringify(ID.work)}].cf.now?.label === ${JSON.stringify(LONG_NAME.bench)}`
            );
            const nw = await read(h);
            await h.shot(SHOT(13, "narrow"));
            await h.cdp("Emulation.setDeviceMetricsOverride", VIEW_WIDE);
            await relabel({ [LONG_NAME.bench]: CHUNK.bench, [LONG_NAME.firstSeen]: CHUNK.firstSeen });
            const nf = nw[ID.work]?.cf;
            const nc = nw[ID.checkin]?.cf;
            rec(
                "narrow: on a tile under 400px the counts read '16/40' and '3 workers', the stage and the wake give way to the names, and long names are cut on one line in a footer of the same height",
                narrowed2 &&
                    nf.work === "3 workers" &&
                    nf.now.meta == null &&
                    nf.now.cut &&
                    nf.next?.label === LONG_NAME.firstSeen &&
                    nf.next.cut &&
                    onLine(nw[ID.work]) &&
                    footerSized(nw[ID.work]) &&
                    nc?.next?.label === CHUNK.thresholds &&
                    nc.next.meta == null &&
                    nc.count === `${ce.done}/${ce.total}`,
                JSON.stringify({ work: nw[ID.work], checkin: nc })
            );

            // wide tiles from here to reduced-motion, so the footer's stage shows
            await h.cdp("Emulation.setDeviceMetricsOverride", VIEW_MAIN);
            // other-day: a wake four days off in the footer, whole, and a pause from yesterday on the card
            const farWake = dayTime(4, 3, 0);
            const pausedAt = dayTime(-1, 9, 31);
            await setEffort(
                ID.checkin,
                `(e) => ({ ...e, chunks: e.chunks.map((c) => (c.wakets ? { ...c, wakets: c.label === ${JSON.stringify(CHUNK.thresholds)} ? ${farWake} : ${farWake + 60 * MIN} } : c)) })`
            );
            await setEffort(ID.paused, `(e) => ({ ...e, autonomy: { ...e.autonomy, pausedts: ${pausedAt} } })`);
            await waitTiles(h, `(b) => b[${JSON.stringify(ID.checkin)}]?.w >= ${NARROW_TILE_PX} && b[${JSON.stringify(ID.checkin)}].cf?.next?.meta != null`);
            await agentPage(h, `await nap(300); return true;`);
            const od = await read(h);
            const wakeWhole = await agentPage(
                h,
                `${UNCUT_LIB}
                return uncut(document.querySelector('[data-cockpit-thumb="${ID.checkin}"] [data-footer-line="next"] [data-footer-meta]'));`
            );
            await h.shot(SHOT(16, "other-day"));
            for (const id of [ID.checkin, ID.paused]) await setEffort(id, `() => (${JSON.stringify(eff(id))})`);
            rec(
                "other-day: a wake four days away reads 'wakes Dec 19 03:00' in the footer, whole, and a tile paused yesterday reads 'Paused by you Dec 14 09:31'",
                od[ID.checkin]?.cf?.next?.meta === `wakes ${timeText(farWake)}` &&
                    od[ID.checkin].cf.next.label === CHUNK.thresholds &&
                    wakeWhole &&
                    od[ID.paused]?.card?.title === `Paused by you ${timeText(pausedAt)}`,
                JSON.stringify({ next: od[ID.checkin]?.cf?.next, wakeWhole, card: od[ID.paused]?.card })
            );
            // words: the working conductor ends its turn; its live run and the agent it started still work
            const patch = (id, over) =>
                agentPage(
                    h,
                    `const D = await mod("app/view/agents/devmock.ts");
                    globalStore.set(D.devMockAgentsAtom, (prev) => prev.map((a) => (a.id === ${JSON.stringify(id)} ? { ...a, ...${JSON.stringify(over)} } : a)));
                    return true;`
                );
            const workTile = (test) => waitTiles(h, `(b) => (${test})(b[${JSON.stringify(ID.work)}])`);
            await patch(ID.work, { state: "idle", idleSince: Date.now() - MIN, activeMs: undefined });
            const idleWorking = await workTile(`(t) => t?.chip === "Working" && t.foldedTurn`);
            const asWorking = (await read(h))[ID.work];
            const turnWorking = await settledTurnCount(h, WAIT_MS);
            await h.shot(SHOT(4, "words-working"));
            // its run lands and the agent it started stops: it only waits for its next wake
            await agentPage(
                h,
                `const C = await mod("app/view/agents/cockpitsessionstore.ts");
                globalStore.set(C.cockpitRunsAtom, (prev) => ({ ...prev, byChannel: { ...prev.byChannel,
                    ${JSON.stringify(CHANNEL)}: prev.byChannel[${JSON.stringify(CHANNEL)}].map((r) => r.id === ${JSON.stringify(RUN.work)}
                        ? { ...r, status: "done", completedts: Date.now(), land: { state: "landed" } } : r) } }));
                return true;`
            );
            await patch("cond-work-agent", { state: "idle", idleSince: Date.now() });
            const watching = await workTile(`(t) => t?.chip === "Watching" && t.state === "watching"`);
            const asWatching = (await read(h))[ID.work];
            const turnWatching = await settledTurnCount(h, WAIT_MS);
            await h.shot(SHOT(5, "words-watching"));
            // waits: a start of its was refused for memory. At rest the chip says so; in a turn the tile reads Working
            const setGateWait = (gatewait) =>
                agentPage(
                    h,
                    `const D = await mod("app/view/agents/devmock.ts");
                    globalStore.set(D.devMockEffortsAtom, (prev) => prev.map((e) => e.autonomy?.conductor !== "tab:${ID.work}" ? e
                        : { ...e, autonomy: { ...e.autonomy, gatewait: ${JSON.stringify(gatewait)} } }));
                    return true;`
                );
            await setGateWait({ resource: "memory", project: "waveterm", role: "worker", ts: Date.now() - MIN });
            const waitsShown = await workTile(`(t) => t?.chip === "Waiting for memory"`);
            const asWaiting = (await read(h))[ID.work];
            await h.shot(SHOT(5, "waits-memory"));
            await patch(ID.work, { state: "working", activeMs: MIN });
            const waitsActing = await workTile(`(t) => t?.chip === "Working"`);
            await patch(ID.work, { state: "idle", idleSince: Date.now() - MIN, activeMs: undefined });
            await setGateWait(null);
            const waitsOver = await workTile(`(t) => t?.chip === "Watching"`);
            rec(
                "waits: an idle auto conductor whose start was refused for memory reads Waiting for memory with Pause still there, Working while its own turn runs, and Watching once nothing waits",
                waitsShown && asWaiting.control?.kind === "pause" && waitsActing && waitsOver,
                JSON.stringify({ asWaiting, waitsActing, waitsOver })
            );
            // a run of its waits on its lead, which is not here to act, and the lead's 5 minutes run out: the wait is
            // yours. Each frame from here counts the times the conductor's footer starts its wash
            await agentPage(h, WATCH_FLASH);
            const yours = await agentPage(
                h,
                `const C = await mod("app/view/agents/cockpitsessionstore.ts");
                const M = await mod("app/view/agents/cockpitsessionmodel.ts");
                const A = await mod("app/view/agents/attentionstore.ts");
                const model = agentsModel();
                globalStore.set(C.cockpitRunsAtom, (prev) => ({ ...prev, byChannel: { ...prev.byChannel,
                    ${JSON.stringify(CHANNEL)}: prev.byChannel[${JSON.stringify(CHANNEL)}].map((r) => r.id === ${JSON.stringify(RUN.work)}
                        ? { ...r, status: "running", completedts: undefined, land: undefined } : r) } }));
                localStorage.setItem(${JSON.stringify(DEV_ITEMS_KEY)}, JSON.stringify([{ key: ${JSON.stringify(WAIT_KEY)},
                    kind: "dag-blocked", channelid: ${JSON.stringify(CHANNEL)}, runid: ${JSON.stringify(RUN.work)},
                    source: "Lane merge flake", text: "The final stage failed on step 2", action: "Review", phaseidx: 0,
                    leadhas: true, waitingsince: Date.now() - ${MIN} }]));
                await A.loadAttention();
                C.stepCockpit(model);
                const held = globalStore.get(C.runWaitAtom(${JSON.stringify(RUN.work)}));
                const key = ${JSON.stringify(WAIT_KEY)};
                globalStore.set(C.escalationStateAtom, (prev) => ({ ...prev, [key]: { ...prev[key], watchedMs: M.WAIT_TIMER_MS } }));
                C.stepCockpit(model);
                return { held, after: globalStore.get(C.runWaitAtom(${JSON.stringify(RUN.work)})) };`
            );
            const yourTurn = await workTile(`(t) => t?.chip === "Your turn" && t.state === "turn"`);
            const asYours = (await read(h))[ID.work];
            const turnYours = await settledTurnCount(h, WAIT_MS);
            await h.shot(SHOT(6, "words-your-turn"));
            rec(
                "words: an idle auto conductor reads Working while its run and its agent work, its last turn drawn finished; Watching once both are done; neither counts in the header; a run of its held on its lead for the lead's 5 minutes, then on you, reads Your turn and counts in 'on your turn'",
                idleWorking &&
                    asWorking.state === "working" &&
                    !asWorking.liveTurn &&
                    watching &&
                    turnWorking.settled &&
                    turnWatching.settled &&
                    turnWatching.text === turnWorking.text &&
                    asWatching.scan === false &&
                    yours?.held?.owner === "lead" &&
                    yours.held.minutesLeft != null &&
                    yours.after?.owner === "you" &&
                    yourTurn &&
                    asYours.control?.kind === "pause" &&
                    turnYours.settled &&
                    /^\d+ on your turn$/.test(turnYours.text) &&
                    Number(turnYours.text.split(" ")[0]) === Number(turnWorking.text.split(" ")[0] || 0) + 1,
                JSON.stringify({ asWorking, turnWorking, asWatching, turnWatching, yours, asYours, turnYours })
            );

            // waits-on-you: the run's wait is yours: Now names its chunk and says so in the waiting color
            const yf = asYours?.cf;
            rec(
                "waits-on-you: when the conductor's run waits on you, Now names its chunk with 'Final failed · waits on you' in the waiting color",
                yf?.now?.label === CHUNK.bench &&
                    yf.now.meta?.startsWith("Final failed · waits on you") &&
                    yf.now.tone === "yours" &&
                    yf.now.color === WARNING_RGB,
                JSON.stringify(yf)
            );

            // flash: past the wash's length, it played once
            await agentPage(h, `await nap(${FLASH_SETTLE_MS}); return true;`);
            const flash = await agentPage(h, STOP_FLASH);
            rec(
                "flash: the conductor's footer washes once as its run's wait turns yours, and the wash ends",
                flash?.starts === 1 && flash.on === false,
                JSON.stringify(flash)
            );

            // chunk-lands: its chunk lands and the conductor gives First-seen events (Next) the run: First-seen slides
            // up into Now as the old Now leaves upward, the count rolls and the bar's merged part eases
            const landed = await agentPage(h, landChunk(CHUNK.bench, CHUNK.firstSeen));
            const lastOf = (fr) => fr?.[fr.length - 1];
            const shareOf = (n) => n / LONG_CHUNKS.total;
            const between = (x, a, b) => x > a + 0.002 && x < b - 0.002;
            const lf = landed?.frames ?? [];
            const lEnd = lastOf(lf);
            const keyOf = (label) => `chunk:${label}`;
            const at = (fr, label) => fr.lines.find((l) => l.key === keyOf(label));
            await h.shot(SHOT(14, "chunk-lands"));
            rec(
                "chunk-lands: as a chunk lands, the next one slides up into Now and the landed one leaves upward, the chunk count rolls to 17 and the bar's merged part eases to its new width; then Now is First-seen events fire and Next the chunk after it",
                lf.some((fr) => { const l = at(fr, CHUNK.firstSeen); return l?.slot === "now" && l.y > 0 && l.y < LINE_PX; }) &&
                    lf.some((fr) => { const l = at(fr, CHUNK.bench); return l != null && l.y > -LINE_PX && l.y < 0; }) &&
                    lf.some((fr) => fr.rolls >= 2) &&
                    lf.some((fr) => between(fr.merged, shareOf(LONG_CHUNKS.done), shareOf(LONG_CHUNKS.done + 1))) &&
                    lEnd?.lines.length === 2 &&
                    at(lEnd, CHUNK.firstSeen)?.y === 0 &&
                    at(lEnd, CHUNK.history)?.y === LINE_PX &&
                    lEnd.count === `${LONG_CHUNKS.done + 1}/${LONG_CHUNKS.total} chunks` &&
                    Math.abs(lEnd.merged - shareOf(LONG_CHUNKS.done + 1)) < 0.005,
                JSON.stringify({ frames: lf.length, end: lEnd, sample: lf.filter((_, i) => i % 3 === 0) })
            );

            // reduced-motion: under the window:reducedmotion setting the next landing and wait land at once
            const reduced = await setReducedMotion(h, true);
            const off = await setWait(h, false);
            await agentPage(h, WATCH_FLASH);
            const on = await setWait(h, true);
            const rl = await agentPage(h, landChunk(CHUNK.firstSeen, CHUNK.history));
            await agentPage(h, `await nap(${FLASH_SETTLE_MS}); return true;`);
            const rFlash = await agentPage(h, STOP_FLASH);
            await h.shot(SHOT(15, "reduced-motion"));
            await setReducedMotion(h, false);
            await h.cdp("Emulation.setDeviceMetricsOverride", VIEW_WIDE);
            const rf = rl?.frames ?? [];
            const rEnd = lastOf(rf);
            rec(
                "reduced-motion: under reduced motion a landing chunk's lines never stand between their places, the count does not roll, the bar's merged part jumps, and a wait turning yours does not wash the footer",
                reduced === true &&
                    off === null &&
                    on === "you" &&
                    rFlash?.starts === 0 &&
                    rf.length > 0 &&
                    rf.every((fr) => fr.lines.every((l) => SLOT_YS.includes(l.y))) &&
                    rf.every((fr) => fr.rolls === 0) &&
                    rf.every((fr) => !between(fr.merged, shareOf(LONG_CHUNKS.done + 1), shareOf(LONG_CHUNKS.done + 2))) &&
                    at(rEnd, CHUNK.history)?.y === 0 &&
                    rEnd.count === `${LONG_CHUNKS.done + 2}/${LONG_CHUNKS.total} chunks`,
                JSON.stringify({ reduced, off, on, rFlash, end: rEnd, frames: rf.slice(0, 4) })
            );

            // refused-start: a start of its was refused for CPU while its run waits on you, then works, then is over. The tile
            // says what you can act on, then that it works, and the wait only once nothing of it works
            const setWorkRun = (over) =>
                agentPage(
                    h,
                    `const C = await mod("app/view/agents/cockpitsessionstore.ts");
                    globalStore.set(C.cockpitRunsAtom, (prev) => ({ ...prev, byChannel: { ...prev.byChannel,
                        ${JSON.stringify(CHANNEL)}: prev.byChannel[${JSON.stringify(CHANNEL)}].map((r) => r.id === ${JSON.stringify(RUN.work)}
                            ? { ...r, ...${JSON.stringify(over)} } : r) } }));
                    return true;`
                );
            await setGateWait({ resource: "cpu", project: "waveterm", role: "worker", ts: Date.now() - MIN });
            const cpuChip = `(t) => t?.chip === "Waiting for CPU"`;
            const gaveWay = (ms) => agentPage(h, `return until(() => (${cpuChip})((${READ})[${JSON.stringify(ID.work)}]), ${ms});`);
            const overYours = await gaveWay(GAVE_WAY_MS);
            const asYoursHeld = (await read(h))[ID.work];
            await h.shot(SHOT(16, "refused-yours"));
            const runFree = await setWait(h, false);
            const atWork = await workTile(`(t) => t?.chip === "Working" && t.scan`);
            const overWork = await gaveWay(GAVE_WAY_MS);
            const asAtWork = (await read(h))[ID.work];
            await h.shot(SHOT(17, "refused-at-work"));
            await setWorkRun({ status: "done", completedts: Date.now(), land: { state: "landed" } });
            const cpuShown = await workTile(cpuChip);
            await h.shot(SHOT(18, "refused-waits"));
            await setGateWait(null);
            await setWorkRun({ status: "running", completedts: 0, land: null });
            await setWait(h, true);
            rec(
                "refused-start: a conductor whose start was refused for CPU reads Your turn while its run waits on you, Working while that run is at work, and Waiting for CPU once the run has landed and nothing of it works",
                !overYours &&
                    asYoursHeld.chip === "Your turn" &&
                    asYoursHeld.state === "turn" &&
                    runFree === null &&
                    atWork &&
                    !overWork &&
                    asAtWork.state === "working" &&
                    asAtWork.control?.kind === "pause" &&
                    cpuShown,
                JSON.stringify({ overYours, asYoursHeld, runFree, atWork, overWork, asAtWork, cpuShown })
            );

            // lead: idle at first sight, its run not autonomous: on the board, Watching while its workers run
            const leadOn = await waitTiles(h, `(b) => b[${JSON.stringify(LEAD.id)}]?.chip === "Watching"`);
            const leadTile = (await read(h))[LEAD.id];
            await h.shot(SHOT(7, "lead"));
            const setApprovals = (autonomous, version) =>
                agentPage(
                    h,
                    `const d = { ...${JSON.stringify(ctx.f.leadDag)}, autonomous: ${autonomous}, version: ${version} };
                    WOS.updateWaveObject({ updatetype: "update", otype: "dag", oid: d.oid, obj: d });
                    return true;`
                );
            await setApprovals(true, 2);
            const leadGone = await waitTiles(h, `(b) => b[${JSON.stringify(LEAD.id)}] == null`);
            const goneBoard = await readBoard(h);
            await setApprovals(false, 3);
            const leadBack = await waitTiles(h, `(b) => b[${JSON.stringify(LEAD.id)}] != null`);
            rec(
                "lead: the idle lead of a live run that asks you is on the board at first sight, reading Watching with a segment per task; its approvals turning autonomous takes its tile away (not to the Idle line), and back to Ask me returns it",
                leadOn &&
                    leadTile.state === "watching" &&
                    leadTile.bar?.kind === "segments" &&
                    leadTile.bar.parts.length === LEAD_TASKS.length &&
                    leadGone &&
                    !goneBoard.idle.includes(LEAD.id) &&
                    leadBack,
                JSON.stringify({ leadTile, goneBoard })
            );

            // open-tab: a real click on a segment of the lead's bar zooms it with its Run tab showing, the cursor kept
            const point = await agentPage(
                h,
                `globalStore.set(agentsModel().cursorIdAtom, ${JSON.stringify(ID.paused)});
                await nap(200);
                const seg = document.querySelector('[data-cockpit-thumb="${LEAD.id}"] [data-tile-bar] [data-bar-part]');
                const r = seg.getBoundingClientRect();
                return { x: r.left + r.width / 2, y: r.top + r.height / 2 };`
            );
            for (const type of ["mouseMoved", "mousePressed", "mouseReleased"]) {
                await h.cdp("Input.dispatchMouseEvent", { type, x: point.x, y: point.y, button: "left", buttons: type === "mousePressed" ? 1 : 0, clickCount: 1 });
            }
            const opened = await agentPage(
                h,
                `const C = await mod("app/view/agents/cockpitsessionstore.ts");
                const ok = await until(() => {
                    const z = document.querySelector("[data-cockpit-zoom]");
                    return z?.querySelector('[data-workspace-run="${LEAD.run}"]') != null;
                }, ${WAIT_MS});
                const z = document.querySelector("[data-cockpit-zoom]");
                const active = [...(z?.querySelectorAll("[data-workspace-tab]") ?? [])].find((t) => t.querySelector("[role=tab][aria-selected=true]"));
                return { ok, zoom: globalStore.get(C.cockpitZoomAtom), active: active?.dataset.workspaceTab ?? null,
                    cursor: globalStore.get(agentsModel().cursorIdAtom), lifted: document.querySelector("[data-tile-lifted]") != null };`
            );
            await h.shot(SHOT(8, "open-tab"));
            await agentPage(
                h,
                `const C = await mod("app/view/agents/cockpitsessionstore.ts");
                globalStore.set(C.cockpitZoomAtom, null);
                await nap(500);
                return true;`
            );
            rec(
                "open-tab: a click on a segment of the lead's bar zooms the lead with its Run tab active, without selecting or lifting the tile",
                opened?.ok === true &&
                    opened.zoom === LEAD.id &&
                    opened.active === `run:${LEAD.run}` &&
                    opened.cursor === ID.paused &&
                    opened.lifted === false,
                JSON.stringify({ point, opened })
            );

            // dismiss: d on the idle conductor moves it to the Idle line until it next finishes a turn
            const dismissed = await agentPage(
                h,
                `const el = document.querySelector("[data-cockpit-surface]");
                globalStore.set(agentsModel().cursorIdAtom, ${JSON.stringify(ID.work)});
                await nap(200);
                el.focus();
                el.dispatchEvent(new KeyboardEvent("keydown", { key: "d", bubbles: true, cancelable: true }));
                return until(() => document.querySelector('[data-idle-name="${ID.work}"]') != null &&
                    document.querySelector('[data-cockpit-thumb="${ID.work}"]') == null, ${WAIT_MS});`
            );
            await h.shot(SHOT(9, "dismiss"));
            await patch(ID.work, { idleSince: Date.now() + MIN });
            const returned = await waitTiles(h, `(b) => b[${JSON.stringify(ID.work)}] != null`);
            rec(
                "dismiss: d on the idle conductor moves it to the Idle line, and its next finished turn brings it back to the board",
                dismissed === true && returned,
                JSON.stringify({ dismissed, returned, board: await readBoard(h) })
            );

            // worker-asks: the agent it started asks you. The card's height is read each frame as it comes
            await setWait(h, false);
            await workTile(`(t) => t?.chip === "Working"`);
            const turnBefore = await settledTurnCount(h, WAIT_MS);
            await setGateWait({ resource: "cpu", project: "waveterm", role: "worker", ts: Date.now() - MIN });
            const ask = {
                key: `ask:block:${WORK_AGENT}-blk`, kind: "ask", oref: `tab:${WORK_AGENT}`, askoref: `block:${WORK_AGENT}-blk`,
                source: "waveterm", text: WORKER_QUESTION, action: "Answer", phaseidx: 0, waitingsince: Date.now() - MIN,
            };
            const reveal = await agentPage(
                h,
                `const A = await mod("app/view/agents/attentionstore.ts");
                const D = await mod("app/view/agents/devmock.ts");
                globalStore.set(D.devMockAgentsAtom, (prev) => prev.map((a) => a.id !== ${JSON.stringify(WORK_AGENT)} ? a : { ...a,
                    name: ${JSON.stringify(WORKER_NAME)}, state: "asking", idleSince: undefined, blockedMs: ${MIN},
                    ask: { askId: "auto-tile-worker", oref: ${JSON.stringify(ask.askoref)}, questions: [{ header: "Rounding", question: ${JSON.stringify(WORKER_QUESTION)}, options: [{ label: "Half-up" }, { label: "Bankers" }] }] } }));
                localStorage.setItem(${JSON.stringify(DEV_ITEMS_KEY)}, JSON.stringify([${JSON.stringify(ask)}]));
                const heights = [];
                let sampling = true;
                const pane = () => document.querySelector('[data-cockpit-thumb="${ID.work}"] [data-worker-ask]')?.parentElement ?? null;
                const tick = () => {
                    if (pane() != null) heights.push(Math.round(pane().getBoundingClientRect().height));
                    if (sampling) requestAnimationFrame(tick);
                };
                requestAnimationFrame(tick);
                await A.loadAttention();
                const full = () => pane() != null && heights.length > 1 && pane().getBoundingClientRect().height > pane().firstElementChild.offsetHeight;
                await until(full, ${WAIT_MS});
                sampling = false;
                return { heights };`
            );
            const asks = await workTile(`(t) => t?.chip === "Asking" && t.workerAsk != null && t.breathe`);
            const asAsks = (await read(h))[ID.work];
            const turnAsks = await settledTurnCount(h, WAIT_MS);
            await h.shot(SHOT(19, "worker-asks"));
            const at0 = await h.ev(`(() => {
                const r = document.querySelector('[data-cockpit-thumb="${ID.work}"] [data-worker-ask-open]')?.getBoundingClientRect();
                return r ? { x: r.left + r.width / 2, y: r.top + r.height / 2 } : null;
            })()`);
            let opened2 = null;
            if (at0 != null) {
                for (const type of ["mouseMoved", "mousePressed", "mouseReleased"]) {
                    await h.cdp("Input.dispatchMouseEvent", { type, x: at0.x, y: at0.y, button: "left", buttons: type === "mousePressed" ? 1 : 0, clickCount: 1 });
                }
                opened2 = await agentPage(
                    h,
                    // a fixture block never starts, so the question it would dock is not drawn: the landing is what is read
                    `const shown = await until(() => globalStore.get(agentsModel().focusIdAtom) === ${JSON.stringify(WORK_AGENT)} &&
                        globalStore.get(agentsModel().surfaceAtom) === "agent", ${WAIT_MS});
                    return { shown, focus: globalStore.get(agentsModel().focusIdAtom) };`
                );
                await h.shot(SHOT(20, "worker-asks-opened"));
            }
            await h.goto("cockpit");
            // answered: the card goes, and the conductor's agent and run work on
            await agentPage(
                h,
                `const A = await mod("app/view/agents/attentionstore.ts");
                const D = await mod("app/view/agents/devmock.ts");
                globalStore.set(D.devMockAgentsAtom, (prev) => prev.map((a) => a.id !== ${JSON.stringify(WORK_AGENT)} ? a
                    : { ...a, state: "working", ask: undefined, blockedMs: undefined, activeMs: 1000 }));
                localStorage.setItem(${JSON.stringify(DEV_ITEMS_KEY)}, "[]");
                await A.loadAttention();
                return true;`
            );
            const answered = await workTile(`(t) => t?.chip === "Working" && t.workerAsk == null`);
            await setGateWait(null);
            const tall = Math.max(0, ...(reveal?.heights ?? []));
            rec(
                "worker-asks: when an agent the conductor started asks you, the conductor's tile reads Asking with its breath, over its refused start, and counts in 'on your turn'; a card grows in under its transcript naming the agent and its question; Open lands on that agent on the Agent surface; answered, the card goes and the tile reads Working",
                asks &&
                    asAsks.state === "asks" &&
                    asAsks.workerAsk.id === WORK_AGENT &&
                    asAsks.workerAsk.title === `${WORKER_NAME} asks` &&
                    asAsks.workerAsk.text === WORKER_QUESTION &&
                    asAsks.workerAsk.open === "Open" &&
                    reveal.heights.some((x) => x > 0 && x < tall) &&
                    Number(turnAsks.text.split(" ")[0]) === Number(turnBefore.text.split(" ")[0] || 0) + 1 &&
                    opened2?.shown === true &&
                    answered,
                JSON.stringify({ turnBefore, asAsks, turnAsks, heights: reveal?.heights, at0, opened2, answered })
            );
            return steps;
        },
        async teardown(h) {
            await h.cdp("Emulation.setDeviceMetricsOverride", VIEW_WIDE).catch(() => {});
            try {
                await releaseRpc(h, "EffortAutoCommand");
                await agentPage(
                    h,
                    `const D = await mod("app/view/agents/devmock.ts");
                    const C = await mod("app/view/agents/cockpitsessionstore.ts");
                    if ("__autoTileEffortsPrev" in window) {
                        globalStore.set(D.devMockEffortsAtom, window.__autoTileEffortsPrev);
                        delete window.__autoTileEffortsPrev;
                    }
                    globalStore.set(C.cockpitRunsAtom, (prev) => {
                        const { [${JSON.stringify(CHANNEL)}]: _r, ...byChannel } = prev.byChannel;
                        const { [${JSON.stringify(CHANNEL)}]: _f, ...fetchedAt } = prev.fetchedAt;
                        return { ...prev, byChannel, fetchedAt };
                    });
                    const ids = ${JSON.stringify([...Object.values(ID), ...EXTRA])};
                    globalStore.set(C.sessionSightAtom, (prev) => Object.fromEntries(Object.entries(prev).filter(([k]) => !ids.includes(k))));
                    globalStore.set(C.cockpitZoomAtom, null);
                    const key = ${JSON.stringify(WAIT_KEY)};
                    globalStore.set(C.escalationStateAtom, (prev) => Object.fromEntries(Object.entries(prev).filter(([k]) => k !== key)));
                    localStorage.removeItem(${JSON.stringify(DEV_ITEMS_KEY)});
                    const A = await mod("app/view/agents/attentionstore.ts");
                    await A.loadAttention();
                    // opening the asking agent starts a terminal wavesrv refuses for a fixture block, which would read it idle
                    const K = await mod("app/view/agents/agentcontrollerstore.ts");
                    globalStore.set(K.getStartErrorAtom(${JSON.stringify(`${WORK_AGENT}-blk`)}), undefined);
                    const L = await mod("app/view/agents/livetranscriptatoms.ts");
                    globalStore.set(L.liveEntriesByIdAtom, (prev) => Object.fromEntries(Object.entries(prev).filter(([k]) => k !== ${JSON.stringify(ID.work)})));
                    for (const [otype, oid] of [["run", ${JSON.stringify(LEAD.run)}], ["dag", ${JSON.stringify(LEAD.dag)}], ["dag", ${JSON.stringify(WORK_DAG)}]]) {
                        WOS.updateWaveObject({ updatetype: "delete", otype, oid });
                    }
                    const G = await mod("app/view/agents/runlineagestore.ts");
                    globalStore.set(G.runDigestsAtom, (prev) => Object.fromEntries(Object.entries(prev).filter(([k]) => k !== ${JSON.stringify(RUN.work)})));
                    if (window.__autoTileFlash) window.__autoTileFlash.run = false;
                    delete window.__autoTileFlash;
                    return true;`
                );
                await setReducedMotion(h, false);
            } catch (e) {
                console.error(`${NAME}: clearing the fixture state failed: ${e?.message ?? e}`);
            }
            await restoreRoster(h);
        },
    },
];
