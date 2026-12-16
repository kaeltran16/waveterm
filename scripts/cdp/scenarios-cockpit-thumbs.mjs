// Scenario `cockpit-thumbs`: the Cockpit's Grid board (docs/superpowers/specs/2026-11-27-cockpit-rethink-design.md).
// One page-only fixture, the prototype's sessions: a dev roster (setRoster) in all four states, their runs and digests
// in the runs store and the object cache under a fixture channel no server lists, each run's origintranscript set to
// its conductor's transcript path, the waits through the DEV attention seam, the Watching conductor's monitor in
// shellTasksByIdAtom, and its 5-minute timer advanced by writing the wait's escalation track (no 5-minute wait).
// Seeding order matters (cockpitsessionstore.ts): the roster first, so no wait on a loaded run ever reads its
// conductor as gone and latches as yours.
//
// Steps: grid (the Span board's tile face, footers and Hub link, and its tiles at WIDE 6's seed), several-asks (a tile
// asking several questions counts them), escalated (the
// Escalated board and the popup it raises), click (click selects, double-click zooms), all-dismissed (a blank board
// with the Idle line full), count (a session leaving moves the board to five's grid, its return to six's layout),
// reset (Reset layout returns a stored layout to the seed), narrow (a narrow viewport takes NARROW 6), alt-keys
// (Alt+arrows resize the selected tile, and shake it when it cannot), keys (the board keys), hub-link (the header's
// link lands on Hub), zoom-final, zoom-asks and zoom-watching (the zoomed tile's body), zoom-keys (the zoom's morph
// from the tile and back, and the zoom keys), permission (an agent at a permission prompt), lead-has (the failed
// Final once its lead has it, on the lead's own tile) and brief-and-kickoff (the lead's tile folds its brief, and ws,
// made an initiative's conductor through devmock's devMockEffortsAtom, folds its kickoff and is named as a conductor). The
// runs with no conductor (kf, mh, bfx, old) have no tile: they count in the Hub link only.
// Keys are dispatched as keydown events on the surface from page JS: CDP Input.dispatchKeyEvent often never reaches
// the WebView. Each session has a block id no server knows, so its Rendered view mounts in the zoom.

import { agentPage, restoreRoster, setRoster } from "./agent-page-fixtures.mjs";
import { SURFACE_LABEL } from "./attach.mjs";
import { inSight } from "./scenarios-shared.mjs";

const NAME = "cockpit-thumbs";
const SHOT = (n, what) => `cdp-shots/${NAME}-${n}-${what}.png`;
// DEV_ATTENTION_ITEMS_KEY in frontend/app/view/agents/attentionstore.ts
const DEV_ITEMS_KEY = "wave:dev-attention-items";
const MIN = 60_000;
const DIR = "C:\\arc-verify-cockpit-thumbs";
export const CHANNEL = "c7a1e0f2-3b4d-4c5e-8f60-71829a3b4c5d";
export const tx = (id) => `${DIR}\\${id}.jsonl`;
const WAIT_MS = 10_000;
// the failed-Final run's dag, so its Run tab draws the Final row its wait sits under
// past the seven days Hub keeps a quiet run live (QUIET_MS in statuswords.ts)
const OLD_RUN_MS = 8 * 24 * 60 * MIN;
// the lead of ft's run, which joins for the last steps, and what nas is asked there
const LEAD = { id: "cthumbs-lead", name: "Build the feature tables" };
const PERMISSION_TEXT = "Allow this command? python gen_parser.py --dataset nas-31";
// the initiative ws conducts in the last step, and the prompts Arc typed first into the lead and the conductor
const INITIATIVE = { id: "e7c1a2b3-4d5e-4f60-8a71-92b3c4d5e6f7", title: "Detector rollout" };
const LEAD_BRIEF = "# Lead this run\n\nFeature tables in ClickHouse\n\nWrite the plan, then submit it.";
const KICKOFF = "You conduct the initiative Detector rollout. Read its kickoff file, then start its first chunk.";
const DAG_FT = "d4f2c19e-1a2b-4c3d-8e4f-5a6b7c8d9e10";
const FT_TASKS = 5;
// earlier turns of the conductor zoomed first, so the zoom is timed with a transcript of some length mounting
const DET_HISTORY_TURNS = 30;
// how long the zoom and the return are sampled for, past their own duration
const MORPH_SAMPLE_MS = 700;
// past the length of a tile's nudge
const NUDGE_SAMPLE_MS = 500;

// the prototype's sessions; the last three are quiet at first sight, so they start in the Idle line
export const S = {
    det: { id: "cthumbs-det", name: "Detector on ClickHouse", project: "cyber-anomaly-detector" },
    plan: { id: "cthumbs-plan", name: "Plan-skill bench", project: "waveterm" },
    ws: { id: "cthumbs-ws", name: "Workspace pane: Run tab and Final", project: "waveterm" },
    kafka: { id: "cthumbs-kafka", name: "Avro schema cutover", project: "siem" },
    nas: { id: "cthumbs-nas", name: "NAS parser configs", project: "universal-parser-config-generator" },
    next: { id: "cthumbs-next", name: "Next steps for arc", project: "waveterm" },
    mem: { id: "cthumbs-mem", name: "Memory tab usability", project: "waveterm" },
    sub: { id: "cthumbs-sub", name: "Transcript subagents", project: "waveterm" },
    bfs: { id: "cthumbs-bfs", name: "Board forwarder fix", project: "waveterm" },
};
export const GRID = ["det", "plan", "ws", "kafka", "nas", "next"];
const IDLE = ["mem", "sub", "bfs"];

export const R = {
    ft: { id: "4f2c19e0-1a2b-4c3d-8e4f-5a6b7c8d9e01", title: "Feature tables in ClickHouse", by: "det" },
    dj: { id: "7d01b2aa-1a2b-4c3d-8e4f-5a6b7c8d9e02", title: "Detector job writes shared tables", by: "det" },
    rb: { id: "91a9c3d2-1a2b-4c3d-8e4f-5a6b7c8d9e03", title: "Run B: bench harness", by: "plan" },
    rf: { id: "a0cc84ea-1a2b-4c3d-8e4f-5a6b7c8d9e04", title: "Rework Final in the workspace", by: "ws" },
    rt: { id: "24f874c2-1a2b-4c3d-8e4f-5a6b7c8d9e05", title: "Run tab graph focus", by: "ws" },
    av: { id: "c3e0d917-1a2b-4c3d-8e4f-5a6b7c8d9e06", title: "Avro schema registry cutover", by: "kafka" },
    kf: { id: "1b3d4a7d-1a2b-4c3d-8e4f-5a6b7c8d9e07", title: "Batch of known-cause fixes", by: null },
    mh: { id: "5e136144-1a2b-4c3d-8e4f-5a6b7c8d9e08", title: "Memory hygiene", by: null },
    old: { id: "2d6f8b14-1a2b-4c3d-8e4f-5a6b7c8d9e11", title: "Port the settings page", by: null },
    bfx: { id: "c0aab0ed-1a2b-4c3d-8e4f-5a6b7c8d9e09", title: "Fix the board forwarder roster loop", by: null },
};
// what the fixture adds to the Hub link: live runs (ft, rf, av, the held kf, mh; old has been quiet past Hub's seven
// days), and runs whose wait is yours (ft,
// whose lead handed its block over; kf, with no conductor)
const HUB_LIVE = 5;
const HUB_WAITS = 2;

const blockId = (k) => `cthumbs-blk-${k}`;

const KEY = { nas: `permission:block:cthumbs-blk-nas`, ft: `${NAME}:ft-final`, rf: `${NAME}:rf-ask`, av: `${NAME}:av-plan`, kf: `${NAME}:kf-land` };

function fixture(now) {
    const agent = (k, over) => ({
        id: S[k].id,
        name: S[k].name,
        task: "",
        project: S[k].project,
        agent: "claude",
        transcriptPath: tx(k),
        blockId: blockId(k),
        ...over,
    });
    const roster = [
        agent("det", { state: "idle", idleSince: now - 2 * MIN }),
        agent("plan", {
            state: "asking",
            blockedMs: 6 * MIN,
            ask: {
                questions: [
                    {
                        header: "Mutation scoring",
                        question: "Restart the mutation scoring now?",
                        options: [{ label: "After Rework Final lands" }, { label: "Restart now" }],
                    },
                ],
            },
        }),
        agent("ws", { state: "idle", idleSince: now - 22 * MIN }),
        agent("kafka", { state: "working", activeMs: MIN }),
        agent("nas", { state: "working", activeMs: 4 * MIN }),
        agent("next", { state: "idle", idleSince: now - 25 * MIN }),
        agent("mem", { state: "idle", idleSince: now - 3 * 60 * MIN }),
        agent("sub", { state: "idle", idleSince: now - 20 * 60 * MIN }),
        agent("bfs", { state: "idle", idleSince: now - 40 * MIN }),
    ];
    const user = (text) => ({ kind: "user", text });
    const say = (text) => ({ kind: "message", text });
    const did = (verb, target) => ({ kind: "action", verb, target, outcome: "ok" });
    const doing = (verb, target) => ({ kind: "action", verb, target, pending: true, startedTs: now - 5000 });
    const history = Array.from({ length: DET_HISTORY_TURNS }, (_, i) => [
        user(`check the feature tables, pass ${i + 1}`),
        did("Bash", `wsh runs show 4f2c19e0 --pass ${i + 1}`),
        say(`Pass ${i + 1}: the tables hold, the bench query runs in ${40 + i} s on lab-strong.`),
    ]).flat();
    const entries = {
        det: [
            ...history,
            user("monitor the runs and dispatch after they are finished"),
            did("Bash", "wsh runs show 4f2c19e0 --final"),
            say("Feature tables merged all five tasks, but its Final failed on step 3: the bench query timed out after 120 s on lab-strong."),
            say("Retry the step as it is, or send it back to t-4 with a smaller tenant-day window?"),
        ],
        plan: [
            user("hold the mutation scoring until Run B lands"),
            say("Run B landed at 10:20. The harness is on main and the first 12 cases pass."),
        ],
        ws: [
            user("dispatch a run for this, let the lead write the plan"),
            say("Dispatched it. I'll watch the run and pick up the next chunk when it lands."),
            did("Monitor", "wsh runs wait a0cc84ea --until done"),
        ],
        kafka: [
            user("go ahead with the cutover plan once the lead has it"),
            did("Read", "docs/avro-cutover.md"),
            say("The lead's plan has 4 tasks. Checking the consumer list against it before I approve."),
            doing("Grep", '"value.deserializer" in services/'),
        ],
        nas: [
            user("lets do step 2"),
            say("Generating the nas-31 config and validating it against the sample logs."),
            doing("Bash", "python gen_parser.py --dataset nas-31 --validate"),
        ],
        next: [
            user("arc is fairly stable now, whats next?"),
            say("Next: finish the plan-skill bench. It holds the most other work: the superpowers flip, and the cleanup after it."),
        ],
        mem: [say("Shipped. Nothing left on this one.")],
        sub: [say("The run landed; the live line shows on each Agent step.")],
        bfs: [say("Merged with --no-ff; tests pass on the merged result.")],
    };
    // createdts newest first in the order each list shows them; ended runs ended a few minutes ago, so "today" holds
    // whenever the scenario runs
    let age = 0;
    const run = (k, over) => {
        age += 1;
        const r = R[k];
        return {
            otype: "run",
            oid: r.id,
            id: r.id,
            version: 1,
            goal: r.title,
            title: r.title,
            workspaceid: "",
            projectpath: `C:\\code\\${r.by ? S[r.by].project : "waveterm"}`,
            phases: [],
            channeloid: CHANNEL,
            createdts: now - age * MIN,
            ...(r.by ? { origintranscript: tx(r.by) } : {}),
            ...over,
        };
    };
    const landed = { status: "done", completedts: now - 3 * MIN, land: { state: "landed" } };
    const runs = [
        run("ft", { status: "running", dagoref: DAG_FT }),
        run("dj", landed),
        run("rb", landed),
        run("rf", { status: "running" }),
        run("rt", landed),
        run("av", { status: "awaiting-review" }),
        run("kf", { status: "done", completedts: now - 2 * MIN, land: { state: "held" } }),
        run("mh", { status: "running" }),
        run("bfx", landed),
        run("old", { status: "running", createdts: now - OLD_RUN_MS }),
    ];
    const digest = (over) => ({ dagversion: 1, health: "", counts: { total: 0, done: 0 }, ...over });
    const digests = {
        [R.ft.id]: digest({ counts: { total: 5, done: 5 }, final: { state: "failed", round: 1, step: "step 3 of 5" } }),
        [R.rf.id]: digest({ counts: { total: 5, done: 2 } }),
        [R.mh.id]: digest({ counts: { total: 3, done: 1 } }),
    };
    const item = (k, kind, text, action) => ({
        key: KEY[k],
        kind,
        channelid: CHANNEL,
        runid: R[k].id,
        source: R[k].title,
        text,
        action,
        phaseidx: 0,
        waitingsince: now - 3 * MIN,
    });
    const items = [
        item("ft", "dag-blocked", "The final stage failed on step 3, bench", "Review"),
        item("rf", "ask", "keep the old Final panel beside the new one?", "Answer"),
        item("av", "ask", "Plan to approve · 4 tasks", "Answer"),
        item("kf", "run-land-held", "Landing held: main moved", "Land"),
    ];
    const dags = [
        {
            otype: "dag",
            oid: DAG_FT,
            version: 1,
            id: DAG_FT,
            runid: R.ft.id,
            channelid: CHANNEL,
            parallelism: 2,
            status: "running",
            failures: 0,
            createdts: now - 40 * MIN,
            updatedts: now - 3 * MIN,
            tasks: Array.from({ length: FT_TASKS }, (_, i) => ({
                id: `t-${i + 1}`,
                label: `Feature table ${i + 1}`,
                state: "done",
                merged: true,
            })),
            final: { state: "failed", round: 1, step: "step 3 of 5", startedts: now - 8 * MIN },
        },
    ];
    return { roster, entries, runs, digests, items, dags };
}

// the board as the DOM draws it
const READ = `(() => {
    const flat = (el) => (el?.textContent ?? "").replace(/\\s+/g, " ").trim();
    // a cross-fading line holds the leaving text beside the arriving one: the arriving one is the last
    const line = (el) => {
        const texts = [...el.querySelectorAll("[data-run-line-text]")];
        return { id: el.dataset.runLine, tone: el.dataset.runTone, text: flat(texts[texts.length - 1]), settled: texts.length === 1 };
    };
    const thumbs = [...document.querySelectorAll("[data-cockpit-thumb]")].map((t) => {
        const transcript = t.querySelector("[data-thumb-transcript]");
        const animated = [...(transcript?.querySelectorAll("*") ?? [])].filter((el) => getComputedStyle(el).animationName !== "none").length;
        // a Working tile's scan line is the one infinite CSS animation a tile may hold (tailwindsetup.css .scan-line)
        const infinite = t.getAnimations({ subtree: true }).filter((a) => a.effect?.getTiming().iterations === Infinity && a.animationName !== "scanSweep").length;
        const name = t.querySelector("[data-thumb-name]");
        const footer = t.querySelector("[data-thumb-footer]");
        return {
            id: t.dataset.cockpitThumb,
            state: t.dataset.thumbState,
            chip: flat(t.querySelector("[data-state-chip]")),
            // the tile's header row: dot, name, chip, age
            head: flat(name?.parentElement),
            ask: [...(t.querySelector("[data-thumb-ask]")?.children ?? [])].map(flat),
            scan: t.querySelector("[data-thumb-scan]") != null,
            lead: flat([...t.querySelectorAll("[data-lead-line]")].find((l) => getComputedStyle(l).display !== "none")?.querySelector("[data-lead-text]")),
            name: flat(name),
            nameTitle: name?.getAttribute("title") ?? null,
            footer: flat(footer),
            footerItems: footer?.children.length ?? 0,
            slot: t.dataset.tileSlot == null ? null : Number(t.dataset.tileSlot),
            rect: t.dataset.tileRect ?? null,
            // its layout box inside the board: offsets skip the entrance's scale
            box: { l: t.offsetLeft, t: t.offsetTop, w: t.offsetWidth, h: t.offsetHeight },
            selected: t.querySelector("[data-cockpit-ring]") != null,
            runs: [...t.querySelectorAll("[data-run-line]")].map(line),
            noRuns: t.querySelector("[data-thumb-no-runs]") != null,
            ring: t.querySelector('[aria-label="Running"]') != null,
            // the running ring's rotation, which the pulse driver turns
            turn: (() => { const ring = t.querySelector('[aria-label="Running"]'); return ring ? getComputedStyle(ring).rotate : null; })(),
            animated,
            infinite,
        };
    });
    const idle = document.querySelector("[data-cockpit-idle]");
    const hub = document.querySelector("[data-cockpit-hub-link]");
    const surface = document.querySelector("[data-cockpit-surface]");
    const board = document.querySelector("[data-cockpit-board]");
    return {
        thumbs,
        board: board ? { grid: board.dataset.grid, w: board.clientWidth, h: board.clientHeight } : null,
        resetShown: document.querySelector("[data-cockpit-reset-layout]") != null,
        count: flat(document.querySelector("[data-cockpit-session-count]")),
        turn: flat(document.querySelector("[data-cockpit-turn-count]")),
        idleNames: [...(idle?.querySelectorAll("[data-idle-name]") ?? [])].map((b) => b.dataset.idleName),
        idleCount: flat(idle?.querySelector("[data-idle-count]")),
        strip: document.querySelector("[data-cockpit-strip], [data-strip-run]") != null,
        hub: hub ? { live: Number(hub.dataset.hubLive), waits: Number(hub.dataset.hubWaits), text: flat(hub) } : null,
        header: flat(surface?.querySelector("header")),
        emptyState: (surface?.textContent ?? "").includes("No agents running"),
        ring: document.querySelector("[data-cockpit-ring]")?.closest("[data-cockpit-stop]")?.dataset.cockpitStop ?? null,
    };
})()`;

export const read = (h) => h.ev(READ);

// the zoomed tile as the DOM draws it, or null while the board shows
const READ_ZOOM = `(() => {
    const flat = (el) => (el?.textContent ?? "").replace(/\\s+/g, " ").trim();
    const z = document.querySelector("[data-cockpit-zoom]");
    if (z == null) return null;
    const rect = (el) => el?.getBoundingClientRect();
    const ask = rect(z.querySelector("[data-rendered-ask]"));
    const composer = rect(z.querySelector("[data-rendered-composer]"));
    const wait = z.querySelector("[data-workspace-run-wait]");
    const tile = rect(z);
    const board = rect(z.closest("[data-cockpit-board]"));
    const body = z.querySelector("[data-cockpit-zoom-body]");
    const near = (a, b) => Math.abs(a - b) <= 1;
    return {
        id: z.dataset.cockpitZoom,
        // the morph has filled the board and the body's cross-fade has finished
        settled: near(tile.left, board.left) && near(tile.top, board.top) && near(tile.width, board.width) &&
            near(tile.height, board.height) && body != null && getComputedStyle(body).opacity === "1",
        state: z.dataset.cockpitZoomState ?? null,
        rendered: z.querySelector("[data-rendered-view]") != null,
        ask: ask != null,
        askAboveComposer: ask != null && composer != null && ask.bottom <= composer.top + 1,
        pane: z.querySelector("[data-workspace-pane]")?.dataset.workspacePane ?? null,
        shownRun: z.querySelector("[data-workspace-run]")?.dataset.workspaceRun ?? null,
        tabs: [...z.querySelectorAll("[data-workspace-tab]")].map((t) => ({
            key: t.dataset.workspaceTab,
            active: t.querySelector("[role=tab][aria-selected=true]") != null,
            held: t.querySelector("[data-workspace-tab-held]") != null,
            waiting: t.querySelector("[data-workspace-tab-waiting]") != null,
        })),
        wait: wait ? { who: wait.dataset.workspaceRunWait, note: flat(wait.querySelector("[data-wait-note]")) } : null,
        final: flat(z.querySelector('[data-workspace-run-stage="final"]')),
    };
})()`;

const readZoom = (h) => h.ev(READ_ZOOM);

const waitZoom = (h, test) =>
    agentPage(h, `return until(() => { const z = ${READ_ZOOM}; return z?.settled === true && (${test})(z); }, ${WAIT_MS});`);

// one key on the surface, with the frame times sampled for MORPH_SAMPLE_MS: the zoom's morph or its return. Given a
// tile, the sampling starts on the first frame its box has moved (a zoom's morph waits for the body to mount, the pause
// recorded as waited), and that frame's box in the board and the other tiles' opacities are kept: a morph that plays
// has it between the two ends. Recorded, not asserted: the rethink saw this morph drop frames, and the plan pins it
// anyway
const pressTimed = (h, key, id = null) =>
    agentPage(
        h,
        `const el = document.querySelector("[data-cockpit-surface]");
        el.focus();
        const tile = document.querySelector('[data-cockpit-thumb="' + ${JSON.stringify(id)} + '"]');
        const boxOf = () => ({ l: tile.offsetLeft, t: tile.offsetTop, w: tile.offsetWidth, h: tile.offsetHeight });
        const box0 = tile == null ? null : boxOf();
        const frames = [];
        let sampling = true;
        let mid = null;
        let start = Infinity;
        await new Promise((r) => requestAnimationFrame(() => r()));
        let last = performance.now();
        let pressed = Infinity;
        const tick = (t) => {
            if (tile != null && mid == null && t >= pressed) {
                const box = boxOf();
                if (["l", "t", "w", "h"].some((k) => box[k] !== box0[k])) {
                    start = t;
                    const others = [...document.querySelectorAll("[data-cockpit-thumb]")].filter((x) => x !== tile);
                    mid = { at: Math.round(t - pressed), box, others: others.map((x) => Number(getComputedStyle(x).opacity)) };
                }
            }
            if (t >= start) frames.push(t - last);
            last = t;
            if (sampling) requestAnimationFrame(tick);
        };
        requestAnimationFrame(tick);
        pressed = performance.now();
        if (tile == null) start = pressed;
        el.dispatchEvent(new KeyboardEvent("keydown", { key: ${JSON.stringify(key)}, bubbles: true, cancelable: true }));
        await until(() => start !== Infinity, ${WAIT_MS});
        await nap(${MORPH_SAMPLE_MS});
        sampling = false;
        const sorted = [...frames].sort((a, b) => a - b);
        const median = sorted[Math.floor(sorted.length / 2)] ?? 0;
        const r = (n) => Math.round(n * 10) / 10;
        return { waited: start === Infinity ? null : Math.round(start - pressed), frames: frames.length, median: r(median),
            p95: r(sorted[Math.floor(sorted.length * 0.95)] ?? 0), max: r(sorted[sorted.length - 1] ?? 0),
            // a frame over 1.5 refresh intervals missed at least one vsync
            dropped: frames.filter((f) => f > median * 1.5).length, mid };`
    );

// each edge of a box strictly between the cell's and the board's, or on both where they meet: mid-morph
function between(box, cell, board) {
    const edges = (b) => [b.l, b.t, b.l + b.w, b.t + b.h];
    const [m, c, o] = [edges(box), edges(cell), edges({ l: 0, t: 0, w: board.w, h: board.h })];
    const strictly = (v, a, b) => v > Math.min(a, b) + 1 && v < Math.max(a, b) - 1;
    return m.every((v, i) => (Math.abs(c[i] - o[i]) <= 1 ? Math.abs(v - c[i]) <= 1 : strictly(v, c[i], o[i]))) &&
        box.w > cell.w + 1 && box.h > cell.h + 1;
}

const clearZoom = (h) =>
    agentPage(
        h,
        `const { cockpitZoomAtom } = await mod("app/view/agents/cockpitsessionstore.ts");
        globalStore.set(cockpitZoomAtom, null);
        await nap(500);
        return true;`
    );

export const waitBoard = (h, test) =>
    agentPage(h, `return until(() => { const b = ${READ}; return (${test})(b); }, ${WAIT_MS});`);

// one chord on the surface, sampling the tile's face every frame for NUDGE_SAMPLE_MS: how far it moved sideways
const pressWatchingNudge = (h, key, mods, id) =>
    agentPage(
        h,
        `const el = document.querySelector("[data-cockpit-surface]");
        const face = document.querySelector('[data-cockpit-thumb="${id}"]').firstElementChild;
        const shift = () => Math.abs(new DOMMatrix(getComputedStyle(face).transform).m41);
        const before = shift();
        el.focus();
        el.dispatchEvent(new KeyboardEvent("keydown", { key: ${JSON.stringify(key)}, ...${JSON.stringify(mods)}, bubbles: true, cancelable: true }));
        let moved = 0;
        const start = performance.now();
        while (performance.now() - start < ${NUDGE_SAMPLE_MS}) {
            await new Promise((r) => requestAnimationFrame(r));
            moved = Math.max(moved, shift());
        }
        return { before, moved, after: shift() };`
    );

// key presses land on the surface itself, which is not editable, so the grid keys are live
const press = (h, keys, mods = {}) =>
    agentPage(
        h,
        `const { cockpitZoomAtom } = await mod("app/view/agents/cockpitsessionstore.ts");
        const model = agentsModel();
        const seen = [];
        for (const key of ${JSON.stringify(keys)}) {
            const el = document.querySelector("[data-cockpit-surface]");
            el.focus();
            el.dispatchEvent(new KeyboardEvent("keydown", { key, ...${JSON.stringify(mods)}, bubbles: true, cancelable: true }));
            await nap(150);
            seen.push({ cursor: globalStore.get(model.cursorIdAtom), zoom: globalStore.get(cockpitZoomAtom),
                ring: document.querySelector("[data-cockpit-ring]")?.closest("[data-cockpit-stop]")?.dataset.cockpitStop ?? null });
        }
        return seen;`
    );

export const setCursor = (h, id) =>
    agentPage(h, `globalStore.set(agentsModel().cursorIdAtom, ${JSON.stringify(id)}); await nap(300); return true;`);

// the board's gap (TILE_GAP_PX in cockpitlayoutmodel.ts) and the prototype's seeds, each slot's [x, y, w, h]
const GAP_PX = 10;
const WIDE6 = { grid: "3x4", rects: [[0, 0, 1, 2], [1, 0, 1, 2], [2, 0, 1, 2], [0, 2, 1, 2], [1, 2, 1, 2], [2, 2, 1, 2]] };
const WIDE5 = { grid: "2x3", rects: [[0, 0, 1, 2], [1, 0, 1, 1], [1, 1, 1, 1], [1, 2, 1, 1], [0, 2, 1, 1]] };
const NARROW6 = { grid: "4x3", rects: [[0, 0, 2, 1], [2, 0, 2, 1], [0, 1, 2, 1], [2, 1, 2, 1], [0, 2, 2, 1], [2, 2, 2, 1]] };
// a layout for six that no table seeds: slot 0 takes the top-left four cells
const CUSTOM6 = { grid: "3x4", rects: [[0, 0, 2, 2], [2, 0, 1, 2], [0, 2, 1, 2], [1, 2, 1, 2], [2, 2, 1, 1], [2, 3, 1, 1]] };
const asLayout = (want) => Object.fromEntries(want.rects.map(([x, y, w, h], slot) => [slot, { x, y, w, h }]));
// verify's viewport (VERIFY_VIEWPORT in verify.mjs), and one under the board's 1100 px narrow threshold
export const VIEW_WIDE = { width: 1600, height: 950, deviceScaleFactor: 1, mobile: false };
export const VIEW_NARROW = { ...VIEW_WIDE, width: 1000 };

// every tile settled at its rectangle on that grid, in slot order: each cell's share of the board with the gap
// between tiles. Also runs in the page (waitGrid), so it reads nothing outside itself
function onGrid(b, want, gap) {
    if (b.board?.grid !== want.grid || b.thumbs.length !== want.rects.length) return false;
    const [c, r] = want.grid.split("x").map(Number);
    const cw = (b.board.w + gap) / c;
    const ch = (b.board.h + gap) / r;
    const near = (a, e) => Math.abs(a - e) <= 1;
    return b.thumbs.every((t, i) => {
        const R = want.rects[t.slot];
        if (t.slot !== i || R == null) return false;
        const [x, y, w, h] = R;
        return t.rect === R.join(",") && near(t.box.l, x * cw) && near(t.box.t, y * ch) &&
            near(t.box.w, w * cw - gap) && near(t.box.h, h * ch - gap);
    });
}

const waitGrid = (h, want) => waitBoard(h, `(b) => (${onGrid.toString()})(b, ${JSON.stringify(want)}, ${GAP_PX})`);

export const layoutStore = (h, js) =>
    agentPage(h, `const L = await mod("app/view/agents/cockpitlayoutstore.ts"); ${js} return true;`);

const tiles = (b) => b.thumbs.map((t) => [t.id, t.slot, t.rect, t.box]);

const ids = (keys) => keys.map((k) => S[k].id);
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
export const thumb = (board, k) => board.thumbs.find((t) => t.id === S[k].id);

export const cockpitThumbs = {
    name: NAME,
    surface: "cockpit",
    async arrange(h) {
        const ctx = {};
        try {
            await h.goto("cockpit");
            const f = fixture(Date.now());
            ctx.watchedId = S.ws.id;
            // the grid's idle sessions were prompted and are not dismissed, seen before the roster lists them so
            // they never pass through the Idle line (a return from it appends): only mem, sub and bfs are quiet
            await agentPage(
                h,
                `const C = await mod("app/view/agents/cockpitsessionstore.ts");
                const sight = { dismissedAt: null, prompted: true, state: "idle" };
                globalStore.set(C.sessionSightAtom, (prev) => ({ ...prev,
                    ...Object.fromEntries(${JSON.stringify(["det", "ws", "next"].map((k) => S[k].id))}.map((id) => [id, sight])) }));
                return true;`
            );
            await setRoster(h, f.roster);
            // the Hub link counts every loaded run, so the fixture's share is read against what was there before it
            ctx.hubBase = (await read(h)).hub;
            await agentPage(
                h,
                `const model = agentsModel();
                const C = await mod("app/view/agents/cockpitsessionstore.ts");
                const A = await mod("app/view/agents/attentionstore.ts");
                const L = await mod("app/view/agents/livetranscriptatoms.ts");
                const T = await mod("app/view/agents/shelltasksstore.ts");
                const G = await mod("app/view/agents/runlineagestore.ts");
                const f = ${JSON.stringify(f)};
                const ids = ${JSON.stringify(Object.fromEntries(Object.entries(S).map(([k, v]) => [k, v.id])))};
                const id = (k) => ids[k];
                // the roster's streams start on the fake paths and never publish, so the seeded lines stay
                await until(() => globalStore.get(model.agentsAtom).some((a) => a.id === id("det")));
                globalStore.set(T.shellTasksByIdAtom, (prev) => ({ ...prev,
                    [id("ws")]: [{ id: "m1", kind: "monitor", description: "wsh runs wait a0cc84ea --until done", persistent: true }] }));
                globalStore.set(L.liveEntriesByIdAtom, (prev) => ({ ...prev, ...Object.fromEntries(Object.entries(f.entries).map(([k, e]) => [id(k), e])) }));
                globalStore.set(G.runDigestsAtom, (prev) => ({ ...prev, ...f.digests }));
                for (const d of f.dags) WOS.updateWaveObject({ updatetype: "update", otype: "dag", oid: d.oid, obj: d });
                for (const r of f.runs) WOS.updateWaveObject({ updatetype: "update", otype: "run", oid: r.oid, obj: r });
                WOS.updateWaveObject({ updatetype: "update", otype: "channel", oid: ${JSON.stringify(CHANNEL)},
                    obj: { otype: "channel", oid: ${JSON.stringify(CHANNEL)}, version: 1, name: "cockpit-thumbs fixture" } });
                // read after the waits below open, or ft's block, which its lead handed over, stays undecided
                globalStore.set(C.cockpitRunsAtom, (prev) => ({
                    byChannel: { ...prev.byChannel, ${JSON.stringify(CHANNEL)}: f.runs },
                    fetchedAt: { ...prev.fetchedAt, ${JSON.stringify(CHANNEL)}: Date.now() + ${MIN} },
                    loadedAt: prev.loadedAt ?? Date.now(),
                }));
                localStorage.setItem(${JSON.stringify(DEV_ITEMS_KEY)}, JSON.stringify(f.items));
                await A.loadAttention();
                C.stepCockpit(model);
                return true;`
            );
            const shown = await waitBoard(
                h,
                `(b) => ${JSON.stringify(ids(GRID))}.every((id) => b.thumbs.some((t) => t.id === id))`
            );
            if (!shown) {
                throw new Error(`the fixture did not reach the grid: ${JSON.stringify(await read(h))}`);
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
            rec("arrange the fixture sessions, runs and waits", false, ctx.arrangeError);
            return steps;
        }

        // grid: the Span board's tile face, footers and Hub link, still on today's grid
        const base = ctx.hubBase ?? { live: 0, waits: 0 };
        const hubWant = { live: base.live + HUB_LIVE, waits: base.waits + HUB_WAITS };
        // the link's parts sit apart by a flex gap, not by spaces, so its text is compared without whitespace
        const hubText = `Runs in Hub:${hubWant.live} live·${hubWant.waits} wait on you`.replace(/\s+/g, "");
        // a rolling count holds the leaving number beside the arriving one, so the text settles after the data
        await waitBoard(
            h,
            `(b) => b.hub?.live === ${hubWant.live} && b.hub?.waits === ${hubWant.waits} && b.hub.text.replace(/\\s+/g, "") === ${JSON.stringify(hubText)}`
        );
        // the board's first stop, pinned: the selected tile previews its runs
        await setCursor(h, S.det.id);
        // the running rings turn only while the window is in sight
        const sight = await inSight(h);
        const b = await read(h);
        await h.shot(SHOT(1, "grid"));
        const chips = Object.fromEntries(GRID.map((k) => [k, thumb(b, k)?.chip]));
        const det = thumb(b, "det");
        const kafka = thumb(b, "kafka");
        const ws = thumb(b, "ws");
        const plan = thumb(b, "plan");
        const fixtureThumbs = b.thumbs.filter((t) => t.id.startsWith("cthumbs-"));
        // a running ring turns on the pulse driver: read again a few driver ticks later
        await h.ev("new Promise((r) => setTimeout(r, 300))");
        const later = await read(h);
        const turns = fixtureThumbs.filter((t) => t.ring).map((t) => [t.id, t.turn, later.thumbs.find((x) => x.id === t.id)?.turn]);
        // the run line is the footer's one item, else "No runs today" is
        const oneLine = (t, runId, tone, text) =>
            t?.footerItems === 1 && t.runs.length === 1 && t.runs[0].id === runId && t.runs[0].tone === tone && t.runs[0].text === text;
        const noRuns = (t) => t?.footerItems === 1 && t.noRuns && t.runs.length === 0 && t.footer === "No runs today";
        // a footer's parts (title, stage, count) sit apart by a flex gap, so its text is compared without whitespace
        const squash = (s) => (s ?? "").replace(/\s+/g, "");
        const footerIs = (t, ...parts) => squash(t?.footer) === squash(parts.join(""));
        rec(
            "grid: six tiles in all four states with the polished face (the project after the name, and in its tooltip); each unselected footer one line, 'No runs today' or the run a zoom shows first as title, stage, count: the Working conductor's wait muted 'conductor has it'; the selected Your turn conductor's footer lists both its runs, its failed Final amber 'waits on you' first; the Idle line with its count; no strip and no Space/Esc hint; the header's 'Runs in Hub' link reads the fixture's live and waiting runs; no CSS or infinite animation in a tile but a Working tile's scan sweep, a running step's ring turning on the pulse driver",
            same(chips, {
                det: "Your turn",
                plan: "Asking",
                ws: "Watching",
                kafka: "Working",
                nas: "Working",
                next: "Your turn",
            }) &&
                GRID.every((k) => {
                    const t = thumb(b, k);
                    return t?.name === S[k].name && t.nameTitle === S[k].project && t.head.includes(S[k].project);
                }) &&
                det?.selected === true &&
                det.footerItems === 2 &&
                same(det.runs.map((r) => [r.id, r.tone]), [[R.ft.id, "yours"], [R.dj.id, "done"]]) &&
                det.runs[0].text === "Final failed · waits on you" &&
                squash(det.footer).startsWith(squash(`${R.ft.title}Final failed · waits on you${R.dj.title}Landed`)) &&
                oneLine(kafka, R.av.id, "conductor", "Plan to approve · conductor has it") &&
                footerIs(kafka, R.av.title, "Plan to approve · conductor has it", "1 run") &&
                oneLine(ws, R.rf.id, "conductor", "Asks · conductor has it") &&
                footerIs(ws, R.rf.title, "Asks · conductor has it", "2 runs") &&
                plan?.runs[0]?.id === R.rb.id &&
                squash(plan.footer).startsWith(squash(`${R.rb.title}Landed`)) &&
                squash(plan.footer).endsWith("1run") &&
                noRuns(thumb(b, "nas")) &&
                noRuns(thumb(b, "next")) &&
                ids(IDLE).every((id) => b.idleNames.includes(id)) &&
                b.idleCount === String(b.idleNames.length) &&
                b.strip === false &&
                !/zooms|returns/.test(b.header) &&
                same(b.hub && { live: b.hub.live, waits: b.hub.waits }, hubWant) &&
                b.hub.text.replace(/\s+/g, "") === hubText &&
                kafka?.ring === true &&
                turns.length > 0 &&
                turns.every(([, first, next]) => first != null && next != null && first !== next) &&
                fixtureThumbs.every((t) => t.animated === 0 && t.infinite === 0),
            JSON.stringify({ chips, faces: GRID.map((k) => [thumb(b, k)?.head, thumb(b, k)?.nameTitle, thumb(b, k)?.footer]), detSelected: det?.selected, det: det?.runs, kafka: kafka?.runs, ws: ws?.runs, idle: b.idleNames, idleCount: b.idleCount, strip: b.strip, header: b.header, hubBase: ctx.hubBase, hub: b.hub, spin: fixtureThumbs.map((t) => [t.id, t.ring, t.animated, t.infinite]), sight, turns })
        );
        rec(
            "hub-live: the 'Runs in Hub' link counts the fixture's unfinished runs without the one begun eight days ago that nothing waits on, as Hub's own count does",
            b.hub?.live === hubWant.live,
            JSON.stringify({ hubBase: ctx.hubBase, hub: b.hub, want: hubWant })
        );
        const seeded = await waitGrid(h, WIDE6);
        const g = await read(h);
        rec(
            "grid: the six tiles sit in the anchored order at WIDE 6's seed rectangles on a 3x4 board, covering it with 10 px gaps; no Reset layout",
            seeded && same(g.thumbs.map((t) => t.id), ids(GRID)) && !g.resetShown,
            JSON.stringify({ board: g.board, tiles: tiles(g), resetShown: g.resetShown })
        );

        // several-asks: the plan-skill tile asks three questions, then gets its own one back for the later steps
        const ownAsk = fixture(0).roster.find((a) => a.id === S.plan.id).ask.questions;
        const threeAsks = [
            ...ownAsk,
            { header: "Judge", question: "Which model judges it?", options: [{ label: "opus" }] },
            { header: "Cases", question: "Run all the cases?", options: [{ label: "yes" }] },
        ];
        const askPlan = (questions, meta) =>
            agentPage(
                h,
                `const D = await mod("app/view/agents/devmock.ts");
                globalStore.set(D.devMockAgentsAtom, (prev) => prev.map((a) => (a.id === ${JSON.stringify(S.plan.id)}
                    ? { ...a, ask: { questions: ${JSON.stringify(questions)} } } : a)));
                return until(() => ${READ}.thumbs.find((t) => t.id === ${JSON.stringify(S.plan.id)})?.ask[1] === ${JSON.stringify(meta)}, ${WAIT_MS});`
            );
        const counted = await askPlan(threeAsks, "3 questions · Space to answer");
        const several = thumb(await read(h), "plan")?.ask;
        await h.shot(SHOT("1b", "several-asks"));
        const restoredAsk = await askPlan(ownAsk, "2 options · Space to answer");
        rec(
            "several-asks: a tile asking three questions reads its first question and '3 questions · Space to answer'",
            counted && same(several, [ownAsk[0].question, "3 questions · Space to answer"]) && restoredAsk,
            JSON.stringify({ several, restoredAsk })
        );

        // escalated: the Watching conductor's timer runs out
        const esc = await agentPage(
            h,
            `const C = await mod("app/view/agents/cockpitsessionstore.ts");
            const M = await mod("app/view/agents/cockpitsessionmodel.ts");
            const P = await mod("app/view/agents/attentionpopup.ts");
            const model = agentsModel();
            const key = ${JSON.stringify(KEY.rf)};
            const before = globalStore.get(C.needsYouAtomFor(model));
            const track = globalStore.get(C.escalationStateAtom)[key];
            if (track == null) return { error: "the wait has no escalation track" };
            globalStore.set(C.escalationStateAtom, (prev) => ({ ...prev, [key]: { ...prev[key], watchedMs: M.WAIT_TIMER_MS } }));
            const after = globalStore.get(C.needsYouAtomFor(model));
            const bubble = P.popupBubble(before, after, false);
            return { beforeHas: before.some((i) => i.key === key), afterHas: after.some((i) => i.key === key), bubble };`
        );
        const turned = await waitBoard(
            h,
            `(b) => b.thumbs.find((t) => t.id === ${JSON.stringify(S.ws.id)})?.runs.some((r) => r.id === ${JSON.stringify(R.rf.id)} && r.tone === "yours" && r.settled)`
        );
        const e = await read(h);
        await h.shot(SHOT(2, "escalated"));
        const rf = thumb(e, "ws")?.runs.find((r) => r.id === R.rf.id);
        rec(
            "escalated: the Watching conductor's muted wait turns amber '· waits on you' once its timer passes 5 min, the 'on your turn' count unchanged; the outward list gains it then, and the popup raises exactly one bubble for it with the timer reason",
            turned &&
                rf?.text === "Asks · waits on you" &&
                thumb(e, "ws")?.chip === "Watching" &&
                e.turn === b.turn &&
                esc.beforeHas === false &&
                esc.afterHas === true &&
                esc.bubble?.key === KEY.rf &&
                esc.bubble?.more === 0 &&
                esc.bubble?.detail === `${S.ws.name} is Watching but didn't pick it up within 5 min.`,
            JSON.stringify({ rf, turnBefore: b.turn, turnAfter: e.turn, esc })
        );

        // click: a click selects, a second click does not zoom, a double-click zooms
        await setCursor(h, S.det.id);
        const clicks = await agentPage(
            h,
            `const { cockpitZoomAtom } = await mod("app/view/agents/cockpitsessionstore.ts");
            const model = agentsModel();
            const tile = () => document.querySelector('[data-cockpit-thumb="${S.kafka.id}"]');
            const ring = () => document.querySelector("[data-cockpit-ring]")?.closest("[data-cockpit-stop]")?.dataset.cockpitStop ?? null;
            const seen = () => ({ cursor: globalStore.get(model.cursorIdAtom), zoom: globalStore.get(cockpitZoomAtom), ring: ring() });
            const before = seen();
            tile().click();
            await nap(300);
            const first = seen();
            tile().click();
            await nap(300);
            const second = seen();
            tile().dispatchEvent(new MouseEvent("dblclick", { bubbles: true, cancelable: true, detail: 2 }));
            await nap(300);
            return { before, first, second, double: seen() };`
        );
        await h.shot(SHOT("2b", "click-zoomed"));
        await clearZoom(h);
        const unzoomed = await agentPage(
            h,
            `const { cockpitZoomAtom } = await mod("app/view/agents/cockpitsessionstore.ts"); return globalStore.get(cockpitZoomAtom);`
        );
        rec(
            "click: a click on an unselected tile selects it (the ring moves), a second click does not zoom, a double-click zooms it",
            clicks.before.ring === S.det.id &&
                clicks.first.cursor === S.kafka.id &&
                clicks.first.ring === S.kafka.id &&
                clicks.first.zoom === null &&
                clicks.second.cursor === S.kafka.id &&
                clicks.second.zoom === null &&
                clicks.double.zoom === S.kafka.id &&
                unzoomed === null,
            JSON.stringify({ clicks, unzoomed })
        );

        // all-dismissed: every fixture session dismissed leaves a blank board, not the empty state, and the Idle line
        // lists them all; then they come back in the same order
        await agentPage(
            h,
            `const C = await mod("app/view/agents/cockpitsessionstore.ts");
            for (const id of ${JSON.stringify(ids(GRID))}) C.dismissSession(id);
            return true;`
        );
        const blank = await waitBoard(
            h,
            `(b) => b.thumbs.length === 0 && ${JSON.stringify(Object.values(S).map((s) => s.id))}.every((id) => b.idleNames.includes(id))`
        );
        const allIdle = await read(h);
        await h.shot(SHOT("2c", "all-dismissed"));
        await agentPage(
            h,
            `const C = await mod("app/view/agents/cockpitsessionstore.ts");
            for (const id of ${JSON.stringify(ids(GRID))}) C.undismissSession(id);
            return true;`
        );
        // the returning names leave the Idle line with an exit, so the board is back once only the quiet ones remain
        const restored = await waitBoard(
            h,
            `(b) => JSON.stringify(b.thumbs.map((t) => t.id)) === ${JSON.stringify(JSON.stringify(ids(GRID)))} &&
                JSON.stringify(b.idleNames) === ${JSON.stringify(JSON.stringify(ids(IDLE)))}`
        );
        rec(
            "all-dismissed: with every fixture session dismissed the board holds no tile, 'No agents running' does not show, and the Idle line lists them all; undismissed, they come back",
            blank &&
                allIdle.thumbs.length === 0 &&
                allIdle.emptyState === false &&
                allIdle.idleNames.length === Object.keys(S).length &&
                allIdle.idleCount === String(Object.keys(S).length) &&
                restored,
            JSON.stringify({ thumbs: allIdle.thumbs.map((t) => t.id), emptyState: allIdle.emptyState, idle: allIdle.idleNames, idleCount: allIdle.idleCount, restored })
        );

        // count: with a layout stored for six, a session leaving moves the board to five's grid at its seed, and its
        // return brings back the layout stored for six
        await layoutStore(h, `L.setLayout(6, false, ${JSON.stringify(asLayout(CUSTOM6))});`);
        const custom = await waitGrid(h, CUSTOM6);
        await agentPage(
            h,
            `const C = await mod("app/view/agents/cockpitsessionstore.ts"); C.dismissSession(${JSON.stringify(S.next.id)}); return true;`
        );
        const five = (await waitGrid(h, WIDE5)) && (await waitBoard(h, `(b) => b.count === "5 sessions · all projects"`));
        const c5 = await read(h);
        await h.shot(SHOT("2d", "count-five"));
        await agentPage(
            h,
            `const C = await mod("app/view/agents/cockpitsessionstore.ts"); C.undismissSession(${JSON.stringify(S.next.id)}); return true;`
        );
        const six = (await waitGrid(h, CUSTOM6)) && (await waitBoard(h, `(b) => b.count === "6 sessions · all projects"`));
        const c6 = await read(h);
        await layoutStore(h, `L.resetLayout(6, false);`);
        const reseeded = await waitGrid(h, WIDE6);
        rec(
            "count: dismissing a tile moves the board to five's 2x3 grid at its seed, the header reading 5 sessions and no Reset layout; un-dismissing brings back six's 3x4 with the layout stored for six, the returning session in the last slot",
            custom &&
                five &&
                same(c5.thumbs.map((t) => t.id), ids(GRID.slice(0, 5))) &&
                !c5.resetShown &&
                six &&
                c6.thumbs[5]?.id === S.next.id &&
                c6.resetShown &&
                reseeded,
            JSON.stringify({ custom, five, board5: c5.board, tiles5: tiles(c5), count5: c5.count, six, board6: c6.board, tiles6: tiles(c6), reseeded })
        );

        // reset: a stored layout shows Reset layout; a click on it returns every tile to the seed
        await layoutStore(h, `L.setLayout(6, false, ${JSON.stringify(asLayout(CUSTOM6))});`);
        const changed = (await waitGrid(h, CUSTOM6)) && (await waitBoard(h, `(b) => b.resetShown`));
        await h.shot(SHOT("2e", "reset-shown"));
        await agentPage(h, `document.querySelector("[data-cockpit-reset-layout]")?.click(); return true;`);
        const resetBack = await waitGrid(h, WIDE6);
        const rs = await read(h);
        rec(
            "reset: a non-seed layout for six written through setLayout shows Reset layout; clicking it returns every tile to WIDE 6's seed and the button goes",
            changed && resetBack && !rs.resetShown,
            JSON.stringify({ changed, resetBack, tiles: tiles(rs), resetShown: rs.resetShown })
        );

        // narrow: under 1100 px the board takes NARROW 6's seed; back at verify's viewport the stored wide layout returns
        await layoutStore(h, `L.setLayout(6, false, ${JSON.stringify(asLayout(CUSTOM6))});`);
        const stored = await waitGrid(h, CUSTOM6);
        let narrowed = false;
        let nr = null;
        try {
            await h.cdp("Emulation.setDeviceMetricsOverride", VIEW_NARROW);
            narrowed = await waitGrid(h, NARROW6);
            nr = await read(h);
            await h.shot(SHOT("2f", "narrow"));
        } finally {
            await h.cdp("Emulation.setDeviceMetricsOverride", VIEW_WIDE);
        }
        const widened = await waitGrid(h, CUSTOM6);
        await layoutStore(h, `L.resetLayout(6, false);`);
        const wideSeed = await waitGrid(h, WIDE6);
        rec(
            "narrow: with a custom wide layout stored, a viewport under 1100 px puts the board on NARROW 6's 4x3 at its seed rectangles; restoring the viewport brings back the stored wide layout",
            stored && narrowed && widened && wideSeed,
            JSON.stringify({ stored, narrowed, board: nr?.board, tiles: nr && tiles(nr), widened, wideSeed })
        );

        // alt-keys: slot 0 sits on the board's left edge with room to its right, so a shrink undoes the grow
        await setCursor(h, S.det.id);
        const rects = (board) => board.thumbs.map((t) => t.rect);
        // every cell of the 3x4 board under exactly one tile
        const covers = (board) => {
            const cells = board.thumbs.flatMap((t) => {
                const [x, y, w, ht] = t.rect.split(",").map(Number);
                return Array.from({ length: w * ht }, (_, i) => `${x + (i % w)},${y + Math.floor(i / w)}`);
            });
            return cells.length === 12 && new Set(cells).size === 12;
        };
        const detRect = (rect) => `(b) => b.thumbs.find((t) => t.id === ${JSON.stringify(S.det.id)})?.rect === "${rect}"`;
        const widenedKeys = await press(h, ["ArrowRight"], { altKey: true });
        const grew = await waitBoard(h, detRect("0,0,2,2"));
        const grown = await read(h);
        const grownSettled = grew && (await waitGrid(h, { grid: WIDE6.grid, rects: rects(grown).map((r) => r.split(",").map(Number)) }));
        await h.shot(SHOT("2g", "alt-grown"));
        await press(h, ["ArrowLeft"], { altKey: true });
        const shrank = await waitBoard(h, detRect(WIDE6.rects[0].join(",")));
        const shrunk = await read(h);
        const nudge = await pressWatchingNudge(h, "ArrowLeft", { altKey: true }, S.det.id);
        const refused = await read(h);
        await layoutStore(h, `L.resetLayout(6, false);`);
        const altReset = await waitGrid(h, WIDE6);
        rec(
            "alt-keys: Alt+Right widens the selected tile by one cell, the board still covered; Alt+Left takes it back; Alt+Left at one cell wide leaves the layout unchanged and shakes the tile; the selection never moves",
            grownSettled &&
                covers(grown) &&
                widenedKeys[0]?.cursor === S.det.id &&
                shrank &&
                covers(shrunk) &&
                nudge.before === 0 &&
                nudge.moved > 0 &&
                same(rects(refused), rects(shrunk)) &&
                refused.ring === S.det.id &&
                altReset,
            JSON.stringify({ widenedKeys, grown: rects(grown), grownSettled, shrank, shrunk: rects(shrunk), nudge, refused: rects(refused), ring: refused.ring, altReset })
        );

        // keys: the board keys, walking the seed. The dev roster is the fixture alone: WIDE 6 has det plan ws over
        // kafka nas next, NARROW 6 det plan / ws kafka / nas next
        const lead = await read(h);
        const wide = lead.board?.grid === WIDE6.grid;
        const gridIds = lead.thumbs.map((t) => t.id);
        await setCursor(h, S.det.id);
        const walkKeys = ["ArrowRight", "ArrowDown", "ArrowDown", "ArrowRight", "ArrowUp", "ArrowUp"];
        const firstIdle = lead.idleNames[0];
        const want = wide
            ? [S.plan.id, S.nas.id, firstIdle, lead.idleNames[1], S.nas.id, S.plan.id]
            : [S.plan.id, S.kafka.id, S.next.id, S.next.id, S.kafka.id, S.plan.id];
        const walk = await press(h, walkKeys);
        rec(
            `keys: the arrows walk the ${lead.board?.grid} board's seed spatially: to the tile across each edge, Down off the bottom edge to the Idle line, and Up retraces`,
            same(gridIds, ids(GRID)) && same(walk.map((w) => w.ring), want) && same(walk.map((w) => w.cursor), want),
            JSON.stringify({ grid: lead.board?.grid, gridIds, want, walk })
        );

        // d: the selected thumbnail leaves for the Idle line and its count rises
        await setCursor(h, S.next.id);
        const idleBefore = (await read(h)).idleNames.length;
        await press(h, ["d"]);
        const dismissed = await waitBoard(
            h,
            `(b) => !b.thumbs.some((t) => t.id === ${JSON.stringify(S.next.id)}) && b.idleNames.includes(${JSON.stringify(S.next.id)})`
        );
        const d = await read(h);
        await h.shot(SHOT(3, "dismissed"));
        rec(
            "keys: d moves the selected thumbnail to the Idle line, its count rises, and the ring moves on",
            dismissed && d.idleNames.length === idleBefore + 1 && d.idleCount === String(idleBefore + 1) && d.ring != null && d.ring !== S.next.id,
            JSON.stringify({ idleBefore, idle: d.idleNames, idleCount: d.idleCount, ring: d.ring })
        );

        // Space on a thumbnail sets the zoom atom (the zoom itself renders from a later task)
        await setCursor(h, S.plan.id);
        const zoomed = await press(h, [" "]);
        await agentPage(
            h,
            `const { cockpitZoomAtom } = await mod("app/view/agents/cockpitsessionstore.ts"); globalStore.set(cockpitZoomAtom, null); return true;`
        );
        rec("keys: Space on a thumbnail sets the zoom atom to it", zoomed[0]?.zoom === S.plan.id, JSON.stringify(zoomed));

        // hub-link: the header's link lands on Hub
        const opened = await agentPage(
            h,
            `document.querySelector("[data-cockpit-hub-link]")?.click();
            return await until(() => [...document.querySelectorAll("nav button")].some((b) => (b.className || "").includes("text-accent-soft") && (b.getAttribute("aria-label") || b.textContent.trim()) === ${JSON.stringify(SURFACE_LABEL.jarvis)}), ${WAIT_MS});`
        );
        const onHub = await h.activeSurfaceLabel();
        await h.shot(SHOT(4, "hub-link"));
        rec(
            "hub-link: a click on the header's 'Runs in Hub' link lands on Hub",
            opened === true && onHub === SURFACE_LABEL.jarvis,
            JSON.stringify({ opened, onHub })
        );

        // Enter lands on the Agent surface with that session focused
        await h.goto("cockpit");
        await setCursor(h, S.det.id);
        await press(h, ["Enter"]);
        await h.ev("new Promise((r) => setTimeout(r, 500))");
        const onAgent = await h.activeSurfaceLabel();
        const focused = await agentPage(h, `return globalStore.get(agentsModel().focusIdAtom);`);
        await h.shot(SHOT(5, "enter"));
        rec(
            "keys: Enter lands on the Agent surface with the selected session focused",
            onAgent === SURFACE_LABEL.agent && focused === S.det.id,
            JSON.stringify({ onAgent, focused })
        );
        await h.goto("cockpit");
        await clearZoom(h);

        // zoom-final: a Your turn conductor zoomed, its pane on the run whose Final failed, the wait amber and yours
        await setCursor(h, S.det.id);
        const zoomIn = await pressTimed(h, " ");
        const finalShown = await waitZoom(
            h,
            `(z) => z?.id === ${JSON.stringify(S.det.id)} && z.rendered && z.shownRun === ${JSON.stringify(R.ft.id)} && z.wait != null`
        );
        const zf = await readZoom(h);
        await h.shot(SHOT(6, "zoom-final"));
        const ftTab = zf?.tabs.find((t) => t.key === `run:${R.ft.id}`);
        rec(
            "zoom-final: Space zooms the Your turn conductor; its pane shows the run whose Final failed, its tab active with the waiting dot, and the waiting row amber with 'Waits on you'",
            finalShown &&
                zf.state === "turn" &&
                ftTab?.active === true &&
                ftTab.waiting === true &&
                zf.wait.who === "you" &&
                zf.wait.note.startsWith("Waits on you") &&
                zf.final.includes("Final verification"),
            JSON.stringify({ zf, zoomIn })
        );

        // Esc plays the zoom back and lands on the same thumbnail
        const zoomOut = await pressTimed(h, "Escape");
        const back = await waitBoard(
            h,
            `(b) => b.ring === ${JSON.stringify(S.det.id)} && document.querySelector("[data-cockpit-zoom]") == null`
        );
        rec(
            "zoom-final: Esc returns to the grid with the zoomed thumbnail still selected",
            back,
            JSON.stringify({ back, zoomOut })
        );

        // zoom-asks: the answer bar above the composer, the pane on the landed run; an answer collapses the bar
        await setCursor(h, S.plan.id);
        await press(h, [" "]);
        const asksShown = await waitZoom(
            h,
            `(z) => z?.id === ${JSON.stringify(S.plan.id)} && z.ask && z.shownRun === ${JSON.stringify(R.rb.id)}`
        );
        const za = await readZoom(h);
        await h.shot(SHOT(7, "zoom-asks"));
        // the answer reaching the agent: its ask closes and it goes back to work
        await agentPage(
            h,
            `const D = await mod("app/view/agents/devmock.ts");
            globalStore.set(D.devMockAgentsAtom, (prev) => prev.map((a) => a.id === ${JSON.stringify(S.plan.id)}
                ? { ...a, state: "working", ask: undefined, blockedMs: undefined, activeMs: 1000 } : a));
            return true;`
        );
        const collapsed = await waitZoom(h, `(z) => z?.id === ${JSON.stringify(S.plan.id)} && !z.ask`);
        await h.shot(SHOT(8, "zoom-asks-answered"));
        rec(
            "zoom-asks: an Asking session zoomed shows its answer bar above the composer and its pane on its landed run; answering collapses the bar",
            asksShown &&
                za.state === "asks" &&
                za.askAboveComposer &&
                za.tabs.find((t) => t.key === `run:${R.rb.id}`)?.active === true &&
                collapsed,
            JSON.stringify({ za, collapsed })
        );
        await press(h, ["Escape"]);

        // zoom-watching: the escalated step made this wait yours, so its decision restarts with the conductor Watching
        await agentPage(
            h,
            `const C = await mod("app/view/agents/cockpitsessionstore.ts");
            const key = ${JSON.stringify(KEY.rf)};
            globalStore.set(C.escalationStateAtom, (prev) => Object.fromEntries(Object.entries(prev).filter(([k]) => k !== key)));
            C.stepCockpit(agentsModel());
            return true;`
        );
        await setCursor(h, S.ws.id);
        await press(h, [" "]);
        const watchShown = await waitZoom(
            h,
            `(z) => z?.id === ${JSON.stringify(S.ws.id)} && z.wait?.who === "conductor" && z.shownRun === ${JSON.stringify(R.rf.id)}`
        );
        const zw = await readZoom(h);
        await h.shot(SHOT(9, "zoom-watching"));
        const rfKey = `run:${R.rf.id}`;
        const rfTab = zw?.tabs.find((t) => t.key === rfKey);
        await press(h, ["]"]);
        const moved = await waitZoom(
            h,
            `(z) => z != null && z.tabs.some((t) => t.active) && !z.tabs.find((t) => t.key === ${JSON.stringify(rfKey)})?.active`
        );
        const zm = await readZoom(h);
        await press(h, ["d"]);
        const strip = await waitZoom(h, `(z) => z?.pane === "strip"`);
        await h.shot(SHOT(10, "zoom-watching-strip"));
        // the pane restored and back on the run's tab, which closes: nothing later zooms this session
        await press(h, ["d", "["]);
        const onRun = await waitZoom(h, `(z) => z?.pane === "open" && z.tabs.find((t) => t.key === ${JSON.stringify(rfKey)})?.active`);
        const tabsBefore = (await readZoom(h))?.tabs.length ?? 0;
        await press(h, ["x"]);
        const closed = await waitZoom(
            h,
            `(z) => z != null && z.tabs.length === ${tabsBefore - 1} && !z.tabs.some((t) => t.key === ${JSON.stringify(rfKey)})`
        );
        const zc = await readZoom(h);
        await h.shot(SHOT(10, "zoom-watching-closed"));
        rec(
            "zoom-watching: a Watching conductor's run tab draws the muted dot and its row the note with minutes left; ] moves the pane tab, d collapses the pane to its strip; x closes the zoom pane's shown tab",
            watchShown &&
                zw.state === "watching" &&
                rfTab?.held === true &&
                rfTab.waiting === false &&
                zw.wait.note === `${S.ws.name} has it: it is Watching. This comes to you in 5 min if it doesn't act.` &&
                moved &&
                strip &&
                onRun &&
                tabsBefore > 1 &&
                closed &&
                zc?.id === S.ws.id,
            JSON.stringify({ zw, after: zm?.tabs, strip, onRun, tabsBefore, closed: zc?.tabs })
        );
        await press(h, ["Escape"]);

        // zoom-keys: Space morphs the tile to the board while the others fade, Esc plays it back to its rectangle;
        // Space toggles; a double-click in the body keeps the zoom, one on its header ends it; Shift+Enter opens it
        const kafkaId = JSON.stringify(S.kafka.id);
        // the keys step dismissed one: all six on the board, settled
        await agentPage(
            h,
            `const C = await mod("app/view/agents/cockpitsessionstore.ts"); C.undismissSession(${JSON.stringify(S.next.id)}); return true;`
        );
        await waitBoard(h, `(b) => b.board?.grid === "3x4" && b.thumbs.length === ${GRID.length}`);
        await h.ev("new Promise((r) => setTimeout(r, 800))");
        await setCursor(h, S.kafka.id);
        const cellBoard = await read(h);
        const cell = thumb(cellBoard, "kafka");
        const keysIn = await pressTimed(h, " ", S.kafka.id);
        const filled = await waitZoom(h, `(z) => z?.id === ${kafkaId}`);
        const zoomedBoard = await waitBoard(
            h,
            `(b) => b.header.includes("Esc returns to all ${GRID.length}") && [...document.querySelectorAll("[data-cockpit-thumb]")]
                .filter((t) => t.dataset.cockpitThumb !== ${kafkaId}).every((t) => getComputedStyle(t).opacity === "0")`
        );
        const zoomedHeader = (await read(h)).header;
        // the canvas draws Esc as a key chip and hides the ring on the zoomed tile
        const zoomedFace = await h.ev(
            `({ kbd: document.querySelector("[data-cockpit-zoom-hint] kbd")?.textContent.trim() ?? null,
                ring: document.querySelector("[data-cockpit-ring]") != null })`
        );
        await h.shot(SHOT(11, "zoom-morphed"));
        const keysOut = await pressTimed(h, "Escape", S.kafka.id);
        const returned = await waitBoard(
            h,
            `(b) => { const t = b.thumbs.find((x) => x.id === ${kafkaId});
                return document.querySelector("[data-cockpit-zoom]") == null && b.ring === ${kafkaId} &&
                    t?.rect === ${JSON.stringify(cell?.rect)} && ["l", "t", "w", "h"].every((k) => Math.abs(t.box[k] - ${JSON.stringify(cell?.box)}[k]) <= 1); }`
        );
        const escCursor = await agentPage(h, `return globalStore.get(agentsModel().cursorIdAtom);`);
        // Space toggles, the composer unfocused
        await press(h, [" "]);
        const spaceIn = await waitZoom(h, `(z) => z?.id === ${kafkaId}`);
        await press(h, [" "]);
        const spaceOut = await waitBoard(h, `(b) => document.querySelector("[data-cockpit-zoom]") == null && b.ring === ${kafkaId}`);
        // a double-click in the transcript is text selection; on the tile's header it returns to the board
        await press(h, [" "]);
        await waitZoom(h, `(z) => z?.id === ${kafkaId}`);
        const dbl = await agentPage(
            h,
            `const z = () => document.querySelector("[data-cockpit-zoom]");
            const dblclick = (el) => el?.dispatchEvent(new MouseEvent("dblclick", { bubbles: true, cancelable: true, detail: 2 }));
            dblclick(z()?.querySelector("[data-rendered-scroll]"));
            await nap(500);
            const inBody = z()?.dataset.cockpitZoom ?? null;
            dblclick(z()?.querySelector("[data-tile-header]"));
            const onHeader = await until(() => z() == null, ${WAIT_MS});
            return { inBody, onHeader };`
        );
        await press(h, [" "]);
        await waitZoom(h, `(z) => z?.id === ${kafkaId}`);
        // Enter acts on the zoomed transcript's cursor; Shift+Enter opens the session
        await press(h, ["Enter"], { shiftKey: true });
        await h.ev("new Promise((r) => setTimeout(r, 500))");
        const enterSurface = await h.activeSurfaceLabel();
        const enterFocus = await agentPage(h, `return globalStore.get(agentsModel().focusIdAtom);`);
        await h.shot(SHOT(12, "zoom-enter"));
        const board = { w: cellBoard.board?.w ?? 0, h: cellBoard.board?.h ?? 0 };
        rec(
            "zoom-keys: Space morphs the selected tile toward the board (its first moved frame between its cell and the board, the others part faded), filling it with the others at 0, no selection ring, and the header reading 'Esc returns to all N' with Esc a key chip; Esc plays it back to the same rectangle, still selected; Space zooms and Space unzooms; a double-click in the transcript stays zoomed, one on the header unzooms; Shift+Enter (composer unfocused) lands on the Agent surface",
            cell != null &&
                keysIn.mid != null &&
                between(keysIn.mid.box, cell.box, board) &&
                keysIn.mid.others.length === GRID.length - 1 &&
                keysIn.mid.others.every((o) => o > 0 && o < 1) &&
                filled &&
                zoomedBoard &&
                zoomedHeader.includes(`Esc returns to all ${GRID.length}`) &&
                zoomedFace?.kbd === "Esc" &&
                zoomedFace.ring === false &&
                returned &&
                escCursor === S.kafka.id &&
                spaceIn &&
                spaceOut &&
                dbl.inBody === S.kafka.id &&
                dbl.onHeader &&
                enterSurface === SURFACE_LABEL.agent &&
                enterFocus === S.kafka.id,
            // the frame samples are recorded, not asserted
            JSON.stringify({ cell, board, keysIn, keysOut, zoomedHeader, zoomedFace, returned, escCursor, spaceIn, spaceOut, dbl, enterSurface, enterFocus })
        );
        await clearZoom(h);
        await h.goto("cockpit");

        // permission and lead-has: nas stops at a permission prompt, and ft's lead, its tile in place of Next steps,
        // has the failed Final the conductor's footer called yours
        await agentPage(
            h,
            `const C = await mod("app/view/agents/cockpitsessionstore.ts");
            const A = await mod("app/view/agents/attentionstore.ts");
            const D = await mod("app/view/agents/devmock.ts");
            const K = await mod("app/view/agents/agentcontrollerstore.ts");
            for (const b of ${JSON.stringify(Object.keys(S).map(blockId))}) globalStore.set(K.getStartErrorAtom(b), undefined);
            const lead = ${JSON.stringify(LEAD)};
            const now = Date.now();
            const led = (r) => (r.id === ${JSON.stringify(R.ft.id)}
                ? { ...r, version: r.version + 1, mode: "orchestrator", autonomous: false, phases: [{ workerorefs: ["tab:" + lead.id] }] } : r);
            globalStore.set(C.cockpitRunsAtom, (prev) => ({ ...prev, byChannel: { ...prev.byChannel,
                ${JSON.stringify(CHANNEL)}: prev.byChannel[${JSON.stringify(CHANNEL)}].map(led) } }));
            const run = globalStore.get(C.cockpitRunsAtom).byChannel[${JSON.stringify(CHANNEL)}].find((r) => r.id === ${JSON.stringify(R.ft.id)});
            WOS.updateWaveObject({ updatetype: "update", otype: "run", oid: run.oid, obj: run });
            globalStore.set(D.devMockAgentsAtom, (prev) => prev.map((a) => (a.id !== ${JSON.stringify(S.next.id)} ? a
                : { id: lead.id, name: lead.name, task: "", project: "cyber-anomaly-detector", agent: "claude", state: "working",
                    activeMs: 1000, runId: ${JSON.stringify(R.ft.id)}, blockId: lead.id + "-blk", transcriptPath: ${JSON.stringify(tx("lead"))} })));
            const items = JSON.parse(localStorage.getItem(${JSON.stringify(DEV_ITEMS_KEY)})).map((i) => (i.key === ${JSON.stringify(KEY.ft)} ? { ...i, leadhas: true } : i));
            items.push({ key: ${JSON.stringify(KEY.nas)}, kind: "agent-permission", oref: ${JSON.stringify(`tab:${S.nas.id}`)}, source: ${JSON.stringify(S.nas.name)},
                text: ${JSON.stringify(PERMISSION_TEXT)}, action: "Answer", phaseidx: 0, waitingsince: now - ${MIN} });
            localStorage.setItem(${JSON.stringify(DEV_ITEMS_KEY)}, JSON.stringify(items));
            await A.loadAttention();
            // the block was yours while no lead had it, and once yours it stays so: the lead's wait starts over
            globalStore.set(C.escalationStateAtom, (prev) => Object.fromEntries(Object.entries(prev).filter(([k]) => !k.startsWith(${JSON.stringify(KEY.ft)}))));
            C.stepCockpit(agentsModel());
            return true;`
        );
        const reached = await waitBoard(
            h,
            `(b) => b.thumbs.find((t) => t.id === ${JSON.stringify(S.nas.id)})?.state === "asks" && b.thumbs.some((t) => t.id === ${JSON.stringify(LEAD.id)} && t.lead !== "")`
        );
        const ftOwner = await agentPage(
            h,
            `const C = await mod("app/view/agents/cockpitsessionstore.ts"); return globalStore.get(C.runWaitAtom(${JSON.stringify(R.ft.id)}))?.owner ?? null;`
        );
        await h.ev("new Promise((r) => setTimeout(r, 500))");
        const p = await read(h);
        await h.shot(SHOT(13, "permission-and-lead-has"));
        const nas = thumb(p, "nas");
        rec(
            "permission: an agent at a permission prompt reads Asking, with no progress line, and says what it waits for: the command it wants to run, and that Space answers it",
            nas?.chip === "Asking" && !nas.scan && same(nas.ask, [PERMISSION_TEXT, "Space to answer"]),
            JSON.stringify({ reached, nas })
        );
        const leadTile = p.thumbs.find((t) => t.id === LEAD.id);
        const detLine = thumb(p, "det")?.runs.find((r) => r.id === R.ft.id);
        rec(
            "lead-has: a failed Final its lead works on reads 'Final failed · lead has it' on the lead's own tile, named by its run and Working, and muted on the tile of the session that started it",
            reached &&
                leadTile.name === R.ft.title &&
                leadTile.chip === "Working" &&
                leadTile.lead === "Final failed · lead has it" &&
                detLine?.text === "Final failed · lead has it" &&
                detLine.tone === "conductor" &&
                ftOwner === "lead",
            JSON.stringify({ reached, ftOwner, leadTile, detLine, hub: p.hub })
        );

        // brief-and-kickoff: the lead's first prompt is Arc's brief, and ws, made the initiative's conductor, gets Arc's
        // kickoff as its first prompt
        const tileArc = await agentPage(
            h,
            `const L = await mod("app/view/agents/livetranscriptatoms.ts");
            const D = await mod("app/view/agents/devmock.ts");
            const W = await mod("app/view/agents/wshdata.ts");
            W.seedWshData({ ${JSON.stringify(`arc-run:${R.ft.id}`)}: { goal: ${JSON.stringify(R.ft.title)}, tasks: [] } });
            if (!("__cthumbsEffortsPrev" in window)) window.__cthumbsEffortsPrev = globalStore.get(D.devMockEffortsAtom);
            globalStore.set(D.devMockEffortsAtom, [{ oref: ${JSON.stringify(`effort:${INITIATIVE.id}`)}, title: ${JSON.stringify(INITIATIVE.title)},
                project: ${JSON.stringify(S.ws.project)}, status: "active", done: 1, total: 4, updatedts: Date.now(),
                autonomy: { state: "auto", conductor: ${JSON.stringify(`tab:${S.ws.id}`)} } }]);
            const user = (text) => ({ kind: "user", text });
            const say = (text) => ({ kind: "message", text });
            globalStore.set(L.liveEntriesByIdAtom, (prev) => ({ ...prev,
                ${JSON.stringify(LEAD.id)}: [user(${JSON.stringify(LEAD_BRIEF)}), say("Writing the plan for the five tables.")],
                ${JSON.stringify(S.ws.id)}: [user(${JSON.stringify(KICKOFF)}), say("Read the kickoff; starting the first chunk.")] }));
            const look = (id) => {
                const t = document.querySelector('[data-cockpit-thumb="' + id + '"]');
                const transcript = t?.querySelector("[data-thumb-transcript]");
                return {
                    name: flat(t?.querySelector("[data-thumb-name]")),
                    arc: [...(transcript?.querySelectorAll("[data-arc-message]") ?? [])].map((el) => ({
                        kind: el.dataset.arcMessage,
                        head: flat(el.querySelector("button")),
                        expanded: el.querySelector("[aria-expanded]")?.getAttribute("aria-expanded") ?? null,
                    })),
                    bubbles: [...(transcript?.querySelectorAll("[data-user-bubble]") ?? [])].map((el) => flat(el)),
                };
            };
            const ids = [${JSON.stringify(LEAD.id)}, ${JSON.stringify(S.ws.id)}];
            // a replaced prompt's bubble leaves on its exit animation, so the wait holds until it has gone
            const reached = await until(() => ids.every((id) => look(id).arc.length > 0 && look(id).bubbles.length === 0) &&
                look(ids[1]).name.startsWith("Conductor"), ${WAIT_MS});
            return { reached, lead: look(ids[0]), conductor: look(ids[1]) };`
        );
        await h.shot(SHOT(14, "brief-and-kickoff"));
        const { lead: leadArc, conductor: condArc } = tileArc ?? {};
        rec(
            "brief-and-kickoff: the lead's tile folds Arc's brief to its run's goal and the conductor's tile folds Arc's kickoff, neither a user bubble; the conductor's tile reads 'Conductor: <initiative>' as its tree row does",
            tileArc?.reached === true &&
                same(leadArc.arc.map((m) => [m.kind, m.expanded]), [["brief", "false"]]) &&
                leadArc.arc[0].head.includes("Run brief from Arc") &&
                leadArc.arc[0].head.includes(R.ft.title) &&
                leadArc.bubbles.length === 0 &&
                same(condArc.arc.map((m) => [m.kind, m.expanded]), [["conductor", "false"]]) &&
                condArc.arc[0].head === `Arc · kickoff for ${INITIATIVE.title}` &&
                condArc.bubbles.length === 0 &&
                condArc.name === `Conductor: ${INITIATIVE.title}`,
            JSON.stringify(tileArc)
        );
        return steps;
    },
    async teardown(h, ctx) {
        try {
            await agentPage(
                h,
                `const C = await mod("app/view/agents/cockpitsessionstore.ts");
                const A = await mod("app/view/agents/attentionstore.ts");
                const T = await mod("app/view/agents/shelltasksstore.ts");
                const L = await mod("app/view/agents/cockpitlayoutstore.ts");
                const K = await mod("app/view/agents/agentcontrollerstore.ts");
                const D = await mod("app/view/agents/devmock.ts");
                if ("__cthumbsEffortsPrev" in window) {
                    globalStore.set(D.devMockEffortsAtom, window.__cthumbsEffortsPrev);
                    delete window.__cthumbsEffortsPrev;
                }
                L.resetLayout(6, false);
                // Enter onto the Agent surface mounts a terminal whose controller start wavesrv refuses for a fixture
                // block; the refusal outlives the roster and reads the session idle (withStartError), so the next
                // arrange's first sight dismisses a Working session into the Idle line
                for (const b of ${JSON.stringify(Object.keys(S).map(blockId))}) globalStore.set(K.getStartErrorAtom(b), undefined);
                localStorage.removeItem(${JSON.stringify(DEV_ITEMS_KEY)});
                globalStore.set(C.cockpitZoomAtom, null);
                globalStore.set(C.cockpitRunsAtom, (prev) => {
                    const { [${JSON.stringify(CHANNEL)}]: _r, ...byChannel } = prev.byChannel;
                    const { [${JSON.stringify(CHANNEL)}]: _f, ...fetchedAt } = prev.fetchedAt;
                    return { ...prev, byChannel, fetchedAt };
                });
                const keys = ${JSON.stringify(Object.values(KEY))};
                globalStore.set(C.escalationStateAtom, (prev) => Object.fromEntries(Object.entries(prev).filter(([k]) => !keys.includes(k))));
                globalStore.set(C.sessionSightAtom, (prev) => Object.fromEntries(Object.entries(prev).filter(([k]) => !k.startsWith("cthumbs-"))));
                globalStore.set(T.shellTasksByIdAtom, (prev) => Object.fromEntries(Object.entries(prev).filter(([k]) => !k.startsWith("cthumbs-"))));
                await A.loadAttention();
                return true;`
            );
        } catch (e) {
            console.error(`${NAME}: clearing the fixture state failed: ${e?.message ?? e}`);
        }
        await restoreRoster(h);
    },
};
