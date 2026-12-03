// auto-tile: a scenario of the autonomous initiatives plan (docs/superpowers/plans/2026-12-02-autonomous-initiative-pipeline.md).
// The Cockpit's conductor tiles (board CockpitTile) from the `conductors` cockpit fixture: its roster through the dev
// roster (setRoster) and its efforts through devmock's devMockEffortsAtom, which the conductor store reads in place of
// the live effort list. Two live runs under a fixture channel no server lists give the working and the paused
// conductor a footer run and the paused card what finishes. The sessions are seen as prompted first, so none starts in
// the Idle line. No conductor starts: Pause is pressed with EffortAutoCommand held, and the payload is read.
//
// The idle conductors and leads plan (docs/superpowers/plans/2026-12-03-idle-conductor-tiles.md) adds a run lead whose
// run and dag are seeded in the object store, the initiatives' chunks, and three plain sessions, one with a long
// project, so the board holds eight. The lead is given no sight, so it is seen idle at first sight.
//
// Steps: working (Working chip, Pause, the active chunk in the footer), paused (Paused with its age, Resume, the
// paused card), checkin (Asks you, the check-in card with its three answers, the breath), pause-held (Pause sends
// the initiative's pause and holds the button while the write is in flight), narrow-header (eight sessions at 1440px:
// a title that fits is whole while its project is cut), plain-bar (an initiative of over 24 chunks draws one bar),
// words (an idle conductor as Working, Watching and Your turn), lead (a lead's tile, gone when its approvals turn
// autonomous), open-tab (a click on the bar of a lead's tile zooms with its Run tab showing), dismiss (d on an idle
// conductor).

import { SCENARIOS as COCKPIT_FIXTURES } from "../cockpit-fixtures/scenarios.mjs";
import { agentPage, restoreRoster, setRoster } from "./agent-page-fixtures.mjs";
import { VIEW_WIDE } from "./scenarios-cockpit-thumbs.mjs";
import { releaseRpc } from "./scenarios-shared.mjs";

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
// past STRIP_MAX (runstrip.ts)
const LONG_CHUNKS = { done: 12, active: 2, total: 30 };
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
    });
    const chunks = (done, active, total) =>
        Array.from({ length: total }, (_, i) => ({
            label: `Chunk ${i + 1}`,
            status: i < done ? "done" : i < done + active ? "active" : "pending",
        }));
    const withChunks = efforts.map((e) =>
        e.autonomy.conductor === `tab:${ID.work}`
            ? { ...e, chunks: chunks(LONG_CHUNKS.done, LONG_CHUNKS.active, LONG_CHUNKS.total) }
            : { ...e, chunks: chunks(e.done, 1, e.total) }
    );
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
            footer: flat(t.querySelector("[data-thumb-footer]")),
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
// a tile's age counts on the board's clock (structuralNowAtom), which ticks apart from the fixture's now, so an age
// may read one minute short
const clock = (ts) => {
    const d = new Date(ts);
    return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
};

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
                    `for (const o of ${JSON.stringify([f.leadDag, f.leadRun])}) WOS.updateWaveObject({ updatetype: "update", otype: o.otype, oid: o.oid, obj: o });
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
                "working: the initiative's title and project, the Working chip with its scan line, Pause in the header, no card, and the footer naming the active chunk with its run",
                work?.conductor === "auto" &&
                    work.name === we.title &&
                    work.project === we.project &&
                    work.chip === "Working" &&
                    work.scan &&
                    work.control?.kind === "pause" &&
                    work.control.text === "Pause" &&
                    work.card == null &&
                    work.footer.startsWith(we.activechunk) &&
                    work.footer.includes("1 run"),
                JSON.stringify(work)
            );

            const paused = b[ID.paused];
            const pe = eff(ID.paused);
            rec(
                "paused: the Paused chip with its age, Resume in the header, and the card 'Paused by you at <time>' naming the live run that finishes",
                paused?.conductor === "paused" &&
                    paused.chip === "Paused" &&
                    /^1[78]m$/.test(paused.age) &&
                    !paused.scan &&
                    paused.control?.kind === "resume" &&
                    paused.control.text === "Resume" &&
                    paused.card?.kind === "paused" &&
                    paused.card.title === `Paused by you at ${clock(pe.autonomy.pausedts)}` &&
                    paused.card.detail === `Run ${RUN.paused.slice(0, 8)} finishes; nothing new starts until you resume.`,
                JSON.stringify(paused)
            );

            const checkin = b[ID.checkin];
            const ce = eff(ID.checkin);
            rec(
                "checkin: the Asks you chip with its age and the breath, no header control, and the card 'The plan grew from 12 to 24 chunks. Keep going?' with What it added, Stop, Keep going",
                checkin?.conductor === "checkin" &&
                    checkin.chip === "Asks you" &&
                    /^[34]m$/.test(checkin.age) &&
                    checkin.breathe &&
                    checkin.control == null &&
                    checkin.card?.kind === "checkin" &&
                    checkin.card.title === `The plan grew from ${ce.autonomy.baseline} to ${ce.total} chunks. Keep going?` &&
                    JSON.stringify(checkin.card.acts) === JSON.stringify(["What it added", "Stop", "Keep going"]),
                JSON.stringify(checkin)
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
            const turnWorking = (await readBoard(h)).turn;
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
            const turnWatching = (await readBoard(h)).turn;
            await h.shot(SHOT(5, "words-watching"));
            // a run of its waits on it, and its 5 minutes run out: the wait is yours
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
                    waitingsince: Date.now() - ${MIN} }]));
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
            const turnYours = (await readBoard(h)).turn;
            await h.shot(SHOT(6, "words-your-turn"));
            rec(
                "words: an idle auto conductor reads Working while its run and its agent work, its last turn drawn finished; Watching once both are done; neither counts in the header; a run of its held on it for its 5 minutes, then on you, reads Your turn and counts in 'on your turn'",
                idleWorking &&
                    asWorking.state === "working" &&
                    !asWorking.liveTurn &&
                    watching &&
                    turnWatching === turnWorking &&
                    asWatching.scan === false &&
                    yours?.held?.owner === "conductor" &&
                    yours.held.minutesLeft != null &&
                    yours.after?.owner === "you" &&
                    yourTurn &&
                    asYours.control?.kind === "pause" &&
                    /^\d+ on your turn$/.test(turnYours) &&
                    Number(turnYours.split(" ")[0]) === Number(turnWorking.split(" ")[0] || 0) + 1,
                JSON.stringify({ asWorking, turnWorking, asWatching, turnWatching, yours, asYours, turnYours })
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
                const active = [...(z?.querySelectorAll("[data-workspace-tab]") ?? [])].find((t) => t.querySelector("[data-workspace-tab-indicator]"));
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
                    const L = await mod("app/view/agents/livetranscriptatoms.ts");
                    globalStore.set(L.liveEntriesByIdAtom, (prev) => Object.fromEntries(Object.entries(prev).filter(([k]) => k !== ${JSON.stringify(ID.work)})));
                    for (const [otype, oid] of [["run", ${JSON.stringify(LEAD.run)}], ["dag", ${JSON.stringify(LEAD.dag)}]]) {
                        WOS.updateWaveObject({ updatetype: "delete", otype, oid });
                    }
                    return true;`
                );
            } catch (e) {
                console.error(`${NAME}: clearing the fixture state failed: ${e?.message ?? e}`);
            }
            await restoreRoster(h);
        },
    },
];
