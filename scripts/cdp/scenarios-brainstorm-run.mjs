// The brainstorm's Run step (the Run-Blocked and Run-Landed boards). kit is scenarios-brainstorm.mjs's BS_KIT.
//
// Each run scenario pairs a brainstorm terminal (bsArrangeAgent) with a deferred fixture run whose dag is seeded
// into a settled state (docs/reference/cdp-run-fixtures.md, "A state the engine has not reached"): every task done
// and merged, none linked to a child run, and a final the engine leaves alone. A failed final makes the dag blocked
// and a passed or unverified one done; the watchdog skips both while no task is in flight, and notifiedcondition
// is seeded too, so a tick that does run (t-1's child cancelled) announces nothing.
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { dagPeekPublish } from "./scenarios-runs.mjs";
import { APP_MOD, dayTime, NEW_RUN, NEW_RUN_FIELD, NEW_RUN_LIST, timeText, UNCUT_LIB } from "./scenarios-shared.mjs";

const DISPATCH_WAIT_MS = 60_000;
const RUN_WAIT_MS = 15_000;
const ID_CHARS = 8;
const SHA = "78671429d0c4f1e2a3b4c5d6e7f8091a2b3c4d5e";
const SHA_CHARS = 7;
const MISSING_RUN = "3b0d5e1f-9a7c-4c2e-8f10-6d2a4b9e7c31";

// the boards' lanes, chained so only t-1 dispatches a worker
const BLOCKED_LANES = [
    "Settings, context fields, the CE reader and migration 080",
    "Parser into src and rule reading",
    "Lint and check_rule_text",
    "The library: embeddings client, refresh, search and the ce_library tool",
    "Store text rules: hypotheses, candidates and the readers of scenario",
    "Management Panel: rule_text mapped, text rules on the Hypotheses page",
    "Measure a text rule",
    "The engine writes text rules: prompt, schema, tools, gate and the pass",
    "Drop the unread watch_days setting",
    "A text rule’s check reads as a rule check, and the library copy follows O2",
];
const LANDED_LANES = [
    "Migration 085, candidate severity columns",
    "Severity settings",
    "Suppress-free rule text",
    "Measure every rule at the fixed suppress",
    "Proposal schema: severity and reason",
    "The prompt teaches severity and stops teaching suppress",
    "Store severity: gate text, entry, candidate keeps the highest",
    "Offline rubric check script",
    "MP backend: approval at the proposed severity",
    "MP webapp: severity in the drawer proposal and on the Rules tab",
];
const tasksOf = (lanes) =>
    lanes.map((label, i) => ({
        id: `t-${i + 1}`,
        label,
        description: "do nothing, stop immediately",
        deps: i === 0 ? [] : [`t-${i}`],
        state: "",
    }));

const BLOCKED_DECISIONS = [
    ["Intent and why", "Flexibility over measured equivalence.", "answer 1"],
    ["Where it starts from", "Today the model fills a fixed scenario form that check_rule compiles and measure_rule replays.", "recon"],
    ["What makes a rule approvable", "Secondary to this design.", "answer 2"],
    ["From approval to live alerts", "Out of scope: this design is about how the model writes rules.", "answer 2"],
    ["How the model writes a rule", "Any rule the CE language allows.", "answer 3"],
    ["How the model finds library examples", "Reuse the assistant’s search and drafter: 6 sound rules out of 10, untuned.", "answer 5"],
    ["Checking a draft", "Parse with CERule.g4 and lint, in the gate, before a human sees it.", "agent’s call"],
    ["Measuring a draft", "A best-effort replay of the shapes the library uses most.", "agent’s call"],
    ["The library copy", "Refreshed from the live correlations table, test rules dropped, literals censored.", "agent’s call"],
    ["What changes downstream", "A proposal carries CE rule text instead of a scenario.", "agent’s call"],
    ["Non-goals", "No per-attack-class rule kinds.", "agent’s call"],
    ["Left to the builder", "The lint list, the shape key, replay coverage order and prompt wording.", "agent’s call"],
];
const LANDED_DECISIONS = [
    ["How it works today", "Approval creates every engine rule at severity 3, inactive.", "recon"],
    ["How the SOC’s library sets severity", "Read from the 186 active tenant-0 rules on DEV.", "recon"],
    ["Intent and why", "Suppress follows severity, so a rule created at medium is only right if it really is medium.", "answer 1"],
    ["How severity gets decided", "The model proposes it, code turns it into suppress, the analyst has the last word.", "agent’s call"],
    ["What a wrong severity costs", "Too low hurts more, and is the cheaper way to cheat the gate.", "agent’s call"],
    ["What the analyst sees at approval", "Level plus one line of reason, placed with the rule.", "answer 6"],
    ["Left to the builder", "Where the proposed severity and its reason are stored.", "agent’s call"],
];
const partsOf = (decisions) =>
    decisions.map(([title, gist, from], i) => ({ id: `d${i + 1}`, title, state: "yours", from, gist, body: gist }));

const BLOCKED = {
    label: "bs-run-blocked",
    topic: "llm-authored-ce-rules",
    title: "LLM-authored CE rules from the library",
    spec: "docs/superpowers/specs/2026-10-19-llm-authored-ce-rules-design.md",
    decisions: BLOCKED_DECISIONS,
};
const LANDED = {
    label: "bs-run-landed",
    topic: "engine-rule-severity",
    title: "Severity of engine-created rules",
    spec: "docs/superpowers/specs/2026-10-20-engine-rule-severity-design.md",
    decisions: LANDED_DECISIONS,
};
const FAILED_FINAL = { state: "failed", round: 2, detail: "e2e FD10 detail gone" };
const UNVERIFIED_FINAL = { state: "unverified", round: 1, unverified: ["the plan has no Verify"] };
const PASSED_FINAL = { state: "passed", round: 1 };

const id8 = (id) => id.slice(0, ID_CHARS);

// The engine completes a run with no lead once its dag is done, and the fixture has none. A run whose lead has not
// completed it is held in the page as the engine left it before that, with its end and land taken off; release puts
// the stored run back.
const PAGE_LIB = `
    ${APP_MOD}
    const { globalStore } = await mod("app/store/jotaiStore.ts");
    const WOS = await mod("app/store/wos.ts");
`;
function holdRunUnfinished(h, run) {
    const held = { ...run, status: "executing", land: undefined, completedts: undefined };
    return h.ev(`(async () => {
        ${PAGE_LIB}
        const oref = "run:" + ${JSON.stringify(run.oid)};
        const wov = WOS.getWaveObjectValue(oref);
        const held = { value: ${JSON.stringify(held)}, loading: false, error: false };
        wov.pendingPromise = null;
        globalStore.set(wov.dataAtom, held);
        const off = globalStore.sub(wov.dataAtom, () => {
            if (globalStore.get(wov.dataAtom) !== held) globalStore.set(wov.dataAtom, held);
        });
        (window.__bsRunHeld ??= {})[oref] = off;
        return true;
    })()`);
}
function releaseRun(h, runId) {
    return h.ev(`(async () => {
        ${PAGE_LIB}
        const oref = "run:" + ${JSON.stringify(runId)};
        window.__bsRunHeld?.[oref]?.();
        delete window.__bsRunHeld?.[oref];
        await WOS.reloadWaveObject(oref).catch(() => {});
        return true;
    })()`);
}

const RUN_READ = (pane) => `(() => {
    const flat = (el) => (el?.innerText ?? "").replace(/\\s+/g, " ").trim();
    const pane = ${pane};
    const open = pane?.querySelector("[data-brainstorm-open-run]");
    const close = pane?.querySelector("[data-brainstorm-close]");
    const phases = [...(pane?.querySelectorAll("[data-brainstorm-phase] > li:not([aria-hidden])") ?? [])];
    const rail = pane?.querySelector("[data-brainstorm-run-rail]");
    return {
        view: pane?.getAttribute("data-brainstorm-view") ?? null,
        state: pane?.querySelector("[data-brainstorm-run]")?.getAttribute("data-brainstorm-run") ?? null,
        title: flat(pane?.querySelector("h1")),
        open: open ? { text: flat(open), primary: open.className.includes("bg-accent") } : null,
        card: flat(pane?.querySelector("[data-brainstorm-run-card]")),
        closeOff: flat(pane?.querySelector("[data-brainstorm-close-off]")),
        close: close ? { text: flat(close), disabled: close.disabled } : null,
        closeError: flat(pane?.querySelector("[data-brainstorm-close-error]")),
        handedHead: flat(pane?.querySelector("[data-brainstorm-handed] h2")?.parentElement),
        handed: [...(pane?.querySelectorAll("[data-brainstorm-handed-row]") ?? [])].map((r) => ({
            title: flat(r.children[1]),
            from: flat(r.children[3]),
        })),
        progress: !!pane?.querySelector("[data-brainstorm-progress]"),
        current: phases.filter((li) => li.getAttribute("aria-current") === "step").map(flat),
        done: phases.filter((li) => li.querySelector("svg.text-success")).length,
        rail: rail ? flat(rail) : null,
    };
})()`;

const RUN_NARROW = { width: 1000, height: 700, deviceScaleFactor: 1, mobile: false };
const VERIFY_WIDE = { width: 1600, height: 950, deviceScaleFactor: 1, mobile: false };
// the run heading's boxes: the title, Open run, and whether Open run stays inside the main column (the rail is its sibling)
const RUN_HEAD_BOXES = (pane) => `(() => {
    const run = ${pane}?.querySelector("[data-brainstorm-run]");
    const title = run?.querySelector("h1")?.getBoundingClientRect();
    const open = run?.querySelector("[data-brainstorm-open-run]")?.getBoundingClientRect();
    const main = run?.getBoundingClientRect();
    const box = (r) => (r ? { left: Math.round(r.left), right: Math.round(r.right), top: Math.round(r.top), bottom: Math.round(r.bottom) } : null);
    const overlap = !!title && !!open && title.left < open.right && open.left < title.right && title.top < open.bottom && open.top < title.bottom;
    return { title: box(title), open: box(open), main: box(main), overlap, openInside: !!open && !!main && open.right <= main.right };
})()`;

// the rail's Activity rows as drawn: the event's text, its time and whether that is whole, where the text starts, and the
// toggle that unfolds the older ones
const RUN_ACTIVITY = (pane) => `(() => {
    ${UNCUT_LIB}
    const rail = ${pane}?.querySelector("[data-brainstorm-run-rail]");
    const toggle = [...(rail?.querySelectorAll("button") ?? [])].find((b) => /^(\\+\\d+ more|less)$/.test(b.innerText.trim()));
    const section = toggle?.parentElement.parentElement;
    const rows = [...(section?.querySelectorAll("div") ?? [])].filter(
        (d) => d.children.length === 2 && [...d.children].every((c) => c.tagName === "SPAN" && c.children.length === 0)
    );
    return {
        toggle: toggle?.innerText.trim() ?? null,
        rows: rows.map((r) => ({
            time: r.children[0].innerText.trim(),
            whole: uncut(r.children[0]),
            text: r.children[1].innerText.trim(),
            textLeft: Math.round(r.children[1].getBoundingClientRect().left),
        })),
    };
})()`;
const CLICK_ACTIVITY_TOGGLE = (pane) =>
    `[...(${pane}?.querySelectorAll("[data-brainstorm-run-rail] button") ?? [])].find((b) => /^(\\+\\d+ more|less)$/.test(b.innerText.trim()))?.click()`;
const TOLD_YESTERDAY = "keep the migration reversible";

// The brainstorm's launcher starting a run: the window is opened by openRunLauncher on the brainstorm's agent, as its
// Change does, in a project registered on the fixture run's folder, so the run lands in the fixture's channel and goes
// with it in teardown. CreateRunCommand is wrapped to add deferstart, so no lead starts (a real one writes
// ~/.claude.json trust before CreateRun returns); the origin transcript is stored all the same. The prefill's
// onStarted is a recorder: the agent hears the run id through its terminal, which brainstormsend.test.ts covers.
const ORIGIN_PROJECT = `verify-bs-origin-${Date.now().toString(36)}`;
const ORIGIN_STATE = "__bsOriginRun";
const ORIGIN_WAIT_MS = 15_000;
// the cockpit's model, on the nav rail's props as the other scenarios find it
const NAV_MODEL = `(() => {
    const nav = document.querySelector('nav');
    const key = nav && Object.keys(nav).find((k) => k.startsWith('__reactFiber$'));
    for (let f = key ? nav[key] : null; f != null; f = f.return) {
        if (f.memoizedProps?.model?.newRunOpenAtom != null) return f.memoizedProps.model;
    }
    return null;
})()`;
const ORIGIN_RESTORE = `(async () => {
    ${PAGE_LIB}
    const { RpcApi } = await mod("app/store/wshclientapi.ts");
    // the own property shadows the class's method, so deleting it puts the app's back
    if (Object.prototype.hasOwnProperty.call(RpcApi, "CreateRunCommand")) delete RpcApi.CreateRunCommand;
    return true;
})()`;
const originLaunch = (bs, file, projectPath) => `(async () => {
    ${PAGE_LIB}
    const { RpcApi } = await mod("app/store/wshclientapi.ts");
    const { liveAgentsAtom } = await mod("app/view/agents/liveagents.ts");
    const { openRunLauncher } = await mod("app/view/agents/brainstormsend.ts");
    const { newRunPrefillAtom } = await mod("app/view/jarvis/newruncontrol.tsx");
    const ps = await mod("app/view/agents/projectsstore.ts");
    const nap = (ms) => new Promise((r) => setTimeout(r, ms));
    const until = async (fn, ms) => {
        for (const t0 = Date.now(); Date.now() - t0 < ms; await nap(150)) if (fn()) return true;
        return !!fn();
    };
    const flat = (el) => (el?.textContent ?? "").replace(/\\s+/g, " ").trim();
    const s = (window.${ORIGIN_STATE} = { calls: [], started: [] });
    const out = { agentId: null, sent: null, started: null, error: null };
    await ps.registerProject(${JSON.stringify(ORIGIN_PROJECT)}, ${JSON.stringify(projectPath)});
    if (!(await until(() => globalStore.get(ps.projectListAtom).some((p) => p.name === ${JSON.stringify(ORIGIN_PROJECT)}), ${ORIGIN_WAIT_MS}))) {
        return { ...out, error: "the project never reached the project list" };
    }
    const agentOf = () => globalStore.get(liveAgentsAtom).find((a) => a.blockId === ${JSON.stringify(bs.blockId)});
    if (!(await until(() => agentOf()?.transcriptPath != null, ${ORIGIN_WAIT_MS}))) return { ...out, error: "the agent never carried its transcript" };
    const agent = agentOf();
    out.agentId = agent.id;
    const own = RpcApi.CreateRunCommand;
    RpcApi.CreateRunCommand = (client, data, opts) => {
        s.calls.push(data);
        return own.call(RpcApi, client, { ...data, deferstart: true }, opts);
    };
    openRunLauncher(${NAV_MODEL}, agent, { topic: ${JSON.stringify(bs.topic)}, path: "", cwd: ${JSON.stringify(bs.cwd)}, file: ${JSON.stringify(file)} });
    // before the window reads it: it reads the prefill in an effect, after this task
    globalStore.set(newRunPrefillAtom, { ...globalStore.get(newRunPrefillAtom), onStarted: (id) => s.started.push(id) });
    const win = () => ${NEW_RUN};
    if (!(await until(() => win() != null, 5000))) return { ...out, error: "the window did not open" };
    ${NEW_RUN_FIELD}?.click();
    await until(() => ${NEW_RUN_LIST} != null, 3000);
    const search = win()?.querySelector('input[aria-label="Search projects"]');
    if (search) {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(search, ${JSON.stringify(ORIGIN_PROJECT)});
        search.dispatchEvent(new Event("input", { bubbles: true }));
    }
    const option = () => ${NEW_RUN_LIST}?.querySelector('[data-project-option="${ORIGIN_PROJECT}"]');
    await until(() => option() != null, 3000);
    option()?.click();
    // what the Lead picker's onChange calls: a final-stage app can find no route of its own, and the run never starts
    const { setRunRoute } = await mod("app/view/agents/runconfigstore.ts");
    const leadRow = () => flat(win()?.querySelector("[data-new-run-first-model]"));
    const unpicked = leadRow();
    setRunRoute({ runtime: "claude", model: "haiku" });
    // Start run's handler reads the route from its render, so the window must have drawn the pick first
    if (!(await until(() => leadRow() !== unpicked, 3000))) return { ...out, error: "the Lead row never showed the route: " + leadRow() };
    const start = () => win()?.querySelector("[data-new-run-start]");
    if (!(await until(() => flat(win()?.querySelector("[data-new-run-footer]")).includes(${JSON.stringify(ORIGIN_PROJECT)}) && start()?.disabled === false, 5000))) {
        return { ...out, error: "Start run never enabled: " + flat(win()?.querySelector("[data-new-run-footer]")) };
    }
    start().click();
    await until(() => s.started.length > 0 || win()?.querySelector("[data-new-run-error]") != null, ${ORIGIN_WAIT_MS});
    out.sent = s.calls[0]?.originblockid ?? null;
    out.started = s.started[0] ?? null;
    out.error = flat(win()?.querySelector("[data-new-run-error]")) || null;
    await until(() => win() == null, 5000);
    return out;
})()`;
const tileFooter = (agentId) => `(() => {
    const footer = document.querySelector('[data-cockpit-thumb="${agentId}"] [data-thumb-footer]');
    return footer == null ? null : {
        text: (footer.textContent ?? "").replace(/\\s+/g, " ").trim(),
        runs: [...footer.querySelectorAll("[data-run-line]")].map((l) => l.getAttribute("data-run-line")),
        none: footer.querySelector("[data-thumb-no-runs]") != null,
    };
})()`;

export default function (kit) {
    const {
        bsArrangeAgent,
        bsShowFile,
        bsTeardownAgent,
        bsWrite,
        bsClick,
        bsFile,
        polishWaitFor,
        polishNap,
        skipStep,
        waveService,
        arrangeSheetDagRun,
        teardownFixtureRun,
        seedDag,
        fstWriteRun,
        BS_PANE,
        BS_TREE_LINE,
        flatText,
    } = kit;

    const readRun = (h) => h.ev(RUN_READ(BS_PANE));
    const treeText = (h) => h.ev(flatText(BS_TREE_LINE));

    // the DOM can hold the state while the line's truncation hides it: measure the state's drawn right edge
    // against the right edge of the truncating element that clips it
    const treeStateFit = (h, state) =>
        h.ev(`(() => {
            const line = ${BS_TREE_LINE};
            if (!line) return { ok: false, why: "no tree line" };
            const walker = document.createTreeWalker(line, NodeFilter.SHOW_TEXT);
            for (let node = walker.nextNode(); node; node = walker.nextNode()) {
                const at = node.data.indexOf(${JSON.stringify(state)});
                if (at < 0) continue;
                const range = document.createRange();
                range.setStart(node, at);
                range.setEnd(node, at + ${state.length});
                const clip = node.parentElement.closest(".truncate");
                if (!clip || !line.contains(clip)) return { ok: false, why: "no truncating element around the state" };
                const right = range.getBoundingClientRect().right;
                const clipRight = clip.getBoundingClientRect().right;
                return { ok: right <= clipRight + 0.5, right, clipRight, lineWidth: line.getBoundingClientRect().width };
            }
            return { ok: false, why: "state not in the line" };
        })()`);

    // the tree line reads want, and its state is drawn inside the line's visible box
    async function treeStep(h, want, state) {
        const tree = await treeUntil(h, want);
        const fit = await treeStateFit(h, state).catch((e) => ({ ok: false, why: String(e?.message ?? e) }));
        return { ok: tree.ok && fit.ok, detail: { text: tree.text, [state]: fit } };
    }

    // polls the Run step until want(read) holds; the last read and whether it did
    async function runUntil(h, want, ms = RUN_WAIT_MS) {
        const start = Date.now();
        let s;
        do {
            s = await readRun(h).catch((e) => ({ error: String(e?.message ?? e) }));
            if (s.error == null && want(s)) return { ...s, ok: true };
            await polishNap(250);
        } while (Date.now() - start < ms);
        return { ...s, ok: false };
    }

    // the rail's Activity section, once want(read) holds or the deadline passes
    async function activityUntil(h, want) {
        const start = Date.now();
        let a;
        do {
            a = await h.ev(RUN_ACTIVITY(BS_PANE)).catch((e) => ({ toggle: null, rows: [], error: String(e?.message ?? e) }));
            if (want(a)) return { ...a, ok: true };
            await polishNap(250);
        } while (Date.now() - start < RUN_WAIT_MS);
        return { ...a, ok: false };
    }

    async function treeUntil(h, want, ms = RUN_WAIT_MS) {
        const start = Date.now();
        let text = "";
        do {
            text = await treeText(h).catch(() => "");
            if (text === want) return { ok: true, text };
            await polishNap(250);
        } while (Date.now() - start < ms);
        return { ok: false, text };
    }

    async function waitForDispatch(h, ctx, taskId) {
        const start = Date.now();
        while (Date.now() - start < DISPATCH_WAIT_MS) {
            const group = (await h.rpc("dagstatus", { channelid: ctx.channelId, runid: ctx.runId })).group;
            const runId = group?.tasks?.find((t) => t.id === taskId)?.runid;
            if (runId) return runId;
            await polishNap(500);
        }
        throw new Error(`task ${taskId} never dispatched a worker`);
    }

    const seedPrint = (dag) =>
        JSON.stringify([
            dag?.status,
            dag?.final?.state,
            dag?.final?.round,
            (dag?.tasks ?? []).map((t) => [t.state, !!t.merged, t.runid ?? ""]),
        ]);

    // every task landed and unlinked from its child run, the dag settled on `status` with `final`
    const seedSettled = (h, ctx, status, final) =>
        seedDag(
            h,
            ctx,
            (dag) => ({
                ...dag,
                status,
                notifiedcondition: status === "blocked" ? "blocked:final-failed" : status,
                final,
                tasks: dag.tasks.map(({ runid: _runid, ...t }) => ({ ...t, state: "done", merged: true })),
            }),
            seedPrint
        );

    const storedFinal = async (h, ctx) => (await waveService(h, "object", "GetObject", [`dag:${ctx.dagId}`]))?.final;

    // the fixture run, settled, with a brainstorm terminal whose file names it; ctx.bs is the brainstorm's
    async function arrangeRunStep(h, fx, status, final, canvasSetup) {
        const ctx = await arrangeSheetDagRun(h, fx.label, tasksOf(fx === BLOCKED ? BLOCKED_LANES : LANDED_LANES));
        if (ctx.arrangeError != null) return ctx;
        try {
            ctx.dagId = (await h.rpc("dagstatus", { channelid: ctx.channelId, runid: ctx.runId })).group?.oid;
            if (!ctx.dagId) throw new Error("the run has no dag");
            ctx.childRunId = await waitForDispatch(h, ctx, "t-1");
            await seedSettled(h, ctx, status, final);
            // unlinked by the seed, so its end derives nothing; cancelled, so its worker frees the temp dir
            await h.rpc("cancelrun", { channelid: ctx.channelId, runid: ctx.childRunId });
            // a run on its own branch, which says nothing has landed until it does; the path is never made
            await fstWriteRun(h, ctx.runId, (run) => ({
                ...run,
                basebranch: "main",
                landpath: join(ctx.cwd, "wave-tree"),
            }));
        } catch (e) {
            ctx.arrangeError = String(e?.message ?? e);
            return ctx;
        }
        const file = bsFile({
            done: true,
            title: fx.title,
            spec: fx.spec,
            canvas: fx.topic,
            parts: partsOf(fx.decisions),
            run: ctx.runId,
        });
        ctx.bs = await bsArrangeAgent(h, fx.topic, file);
        ctx.bsFile = file;
        if (canvasSetup) canvasSetup(ctx.bs);
        return ctx;
    }

    async function teardownRunStep(h, ctx, name, before) {
        if (before) {
            await before().catch((e) => console.error(`${name} teardown: ${e?.message ?? e}`));
        }
        if (ctx.runId) await releaseRun(h, ctx.runId).catch(() => {});
        if (ctx.bs) await bsTeardownAgent(h, ctx.bs, name);
        if (ctx.childRunId) {
            await h.rpc("cancelrun", { channelid: ctx.channelId, runid: ctx.childRunId }).catch((e) => {
                console.error(`${name} teardown: cancel the child run failed: ${e?.message ?? e}`);
            });
        }
        // a run seeded done refuses a cancel, so the shared teardown skips it
        await teardownFixtureRun(h, ctx.runDone ? { ...ctx, runId: null } : ctx, name);
    }

    // shows the brainstorm's pane; null once drawn, else why it could not be
    async function showRunStep(h, ctx) {
        if (ctx.arrangeError != null) return `the fixture run failed: ${ctx.arrangeError}`;
        return bsShowFile(h, ctx.bs);
    }

    const finalUnchanged = async (h, ctx, want, rec, step) => {
        const final = await storedFinal(h, ctx).catch((e) => ({ error: String(e?.message ?? e) }));
        rec(step, final?.state === want.state && final?.round === want.round, JSON.stringify(final));
    };

    // The brainstorm's agent given a transcript, in its status and its block's meta, so the Cockpit can join a run whose
    // origin is that block; then a run started from its launcher. [ok, detail] for the step.
    async function originRunStep(h, ctx) {
        const bs = ctx.bs;
        const transcript = `${bs.cwd.replace(/\\/g, "/")}/origin-transcript.jsonl`;
        writeFileSync(transcript, "");
        // the window refuses a design start whose spec is not there
        const spec = join(bs.cwd, LANDED.spec);
        mkdirSync(dirname(spec), { recursive: true });
        writeFileSync(spec, "# fixture spec\n");
        await h.rpc("setmeta", { oref: `block:${bs.blockId}`, meta: { "agent:transcriptpath": transcript } });
        await h.rpc("eventpublish", {
            event: "agent:status",
            scopes: [`block:${bs.blockId}`],
            persist: 1,
            data: { oref: `block:${bs.blockId}`, state: "idle", agent: "claude", cwd: bs.cwd, transcriptpath: transcript, ts: Date.now() },
        });
        await h.goto("cockpit");
        ctx.originProject = true;
        let launch;
        try {
            launch = await h.ev(originLaunch(bs, ctx.bsFile, ctx.cwd.replace(/\\/g, "/")));
        } finally {
            await h.ev(ORIGIN_RESTORE).catch(() => {});
        }
        if (launch?.agentId == null || launch.started == null) return [false, { launch }];
        const found = await polishWaitFor(
            h,
            `(${tileFooter(launch.agentId)})?.runs.includes(${JSON.stringify(launch.started)}) === true`,
            ORIGIN_WAIT_MS
        );
        const footer = await h.ev(tileFooter(launch.agentId));
        await h.shot("cdp-shots/brainstorm-run-landed-7-origin-tile.png");
        return [found && launch.sent === bs.blockId && footer?.none === false, { launch, footer }];
    }

    const recorder = (steps) => (step, ok, detail) =>
        steps.push({ step, ok, detail: typeof detail === "string" ? detail : JSON.stringify(detail) });

    const blocked = {
        name: "brainstorm-run-blocked",
        surface: "agent",
        arrange: (h) => arrangeRunStep(h, BLOCKED, "blocked", FAILED_FINAL),
        async assert(h, ctx) {
            const missing = await showRunStep(h, ctx);
            if (missing != null) return [skipStep("could not verify", `could not verify: ${missing}`)];
            const steps = [];
            const rec = recorder(steps);
            const short = id8(ctx.runId);

            const s = await runUntil(h, (x) => x.state === "final-failed" && (x.rail ?? "").includes("10/10"));
            rec(
                "1. header with Open run <id8> primary, the final-failed card (round 2, nothing merged), What you handed over · 12 with sources and caption, RunSection in the rail, no Progress segments",
                s.ok &&
                    s.title === BLOCKED.title &&
                    s.open?.text === `Open run ${short}` &&
                    s.open.primary &&
                    s.card.includes("The run built every task, but its final check failed") &&
                    s.card.includes(`All 10 tasks merged into wave/${short}`) &&
                    s.card.includes("The final check failed in round 2, so nothing has landed on main yet") &&
                    s.handedHead === "What you handed over · 12 the design the run builds from" &&
                    s.handed.length === 12 &&
                    s.handed.every((r, i) => r.title === BLOCKED_DECISIONS[i][0] && r.from === BLOCKED_DECISIONS[i][2]) &&
                    s.close == null &&
                    !s.progress &&
                    s.current.join() === "Run",
                s
            );
            await h.shot("cdp-shots/brainstorm-run-blocked-1.png");

            const tree = await treeStep(h, `final failed · run ${short}`, "final failed");
            rec("2. the tree line reads final failed · run <id8>, the state drawn inside it", tree.ok, tree.detail);

            const from = await h.activeSurfaceLabel();
            const clicked = await bsClick(h, BS_PANE, `Open run ${short}`);
            // Hub's pane, on this run's tab
            const opened = await polishWaitFor(
                h,
                `!!document.querySelector('[data-jarvis-region="brief"] [data-workspace-pane] [data-workspace-run="${ctx.runId}"]')`,
                RUN_WAIT_MS
            );
            const to = await h.activeSurfaceLabel();
            rec("3. Open run opens the run", clicked === "clicked" && opened && from === "Agent" && to === "Hub", {
                clicked,
                opened,
                from,
                to,
            });

            await finalUnchanged(h, ctx, FAILED_FINAL, rec, "4. the seeded final is unchanged (failed, round 2)");
            return steps;
        },
        teardown: (h, ctx) => teardownRunStep(h, ctx, "brainstorm-run-blocked"),
    };

    const landed = {
        name: "brainstorm-run-landed",
        surface: "agent",
        arrange: (h) =>
            arrangeRunStep(h, LANDED, "done", PASSED_FINAL, (bs) => {
                // the fixture canvas, a sibling Close must leave, and what a canvas of ../escape would name
                bs.canvasDir = join(bs.cwd, ".superpowers", "design", LANDED.topic);
                mkdirSync(join(bs.canvasDir, "project"), { recursive: true });
                writeFileSync(join(bs.canvasDir, "project", "Main.dc.html"), "<!doctype html><title>fixture</title>\n");
                bs.sibling = join(bs.cwd, ".superpowers", "keep.txt");
                writeFileSync(bs.sibling, "stays\n");
                bs.escape = join(bs.cwd, ".superpowers", "escape");
                mkdirSync(bs.escape, { recursive: true });
                writeFileSync(join(bs.escape, "keep.txt"), "stays\n");
                bs.brainstormDir = join(bs.cwd, ".superpowers", "brainstorm", LANDED.topic);
            }),
        async assert(h, ctx) {
            const missing = await showRunStep(h, ctx);
            if (missing != null) return [skipStep("could not verify", `could not verify: ${missing}`)];
            const steps = [];
            const rec = recorder(steps);
            const short = id8(ctx.runId);
            const sha7 = SHA.slice(0, SHA_CHARS);
            const landedLine = `Built and landed on main at ${sha7}`;

            await holdRunUnfinished(h, await waveService(h, "object", "GetObject", [`run:${ctx.runId}`]));
            let s = await runUntil(h, (x) => x.state === "wrapping-up");
            const wrapTree = await treeStep(h, `lead wrapping up · run ${short}`, "lead wrapping up");
            await h.shot("cdp-shots/brainstorm-run-landed-0-wrapping-up.png");
            rec(
                "0. the final passed and the lead has not completed the run: the card and the tree line say it is wrapping up, and nothing says it landed",
                s.ok &&
                    s.card.includes("The run passed its final check; its lead is wrapping up") &&
                    !/landing|landed/.test(s.card) &&
                    s.close == null &&
                    wrapTree.ok,
                { card: s.card, state: s.state, tree: wrapTree.detail }
            );

            try {
                await releaseRun(h, ctx.runId);
                await seedSettled(h, ctx, "done", UNVERIFIED_FINAL);
                // a run seeded done refuses a cancel
                ctx.runDone = true;
                await fstWriteRun(h, ctx.runId, (run) => ({ ...run, status: "done", land: { state: "landed", commit: SHA } }));
            } catch (e) {
                rec("1. the run seeded as landed", false, String(e?.message ?? e));
                return steps;
            }
            s = await runUntil(h, (x) => x.state === "landed" && x.closeOff !== "");
            rec(
                "1. with the final unverified and the land landed: the landed card, no Close, the closeOff line",
                s.ok &&
                    s.card.includes(landedLine) &&
                    s.close == null &&
                    s.closeOff.includes("could not verify everything") &&
                    s.open?.text === `Open run ${short}` &&
                    !s.open.primary,
                s
            );
            await h.shot("cdp-shots/brainstorm-run-landed-1-unverified.png");

            try {
                await seedSettled(h, ctx, "done", PASSED_FINAL);
            } catch (e) {
                rec("2. the final reseeded as passed", false, String(e?.message ?? e));
                return steps;
            }
            const deletes = `closing deletes .superpowers/brainstorm/${LANDED.topic} and the ${LANDED.topic} canvas.`;
            s = await runUntil(h, (x) => x.close != null && (x.rail ?? "").includes("Landed"));
            rec(
                "2. with the final passed: Built and landed on main at <sha7>, Close the brainstorm, RunSection finished, all three phases done",
                s.ok &&
                    s.card.includes(landedLine) &&
                    s.card.includes("The final check passed. The spec stays in docs/.") &&
                    s.card.includes(deletes) &&
                    s.close?.text === "Close the brainstorm" &&
                    !s.close.disabled &&
                    s.closeOff === "" &&
                    s.handedHead === "What you handed over · 7" &&
                    s.current.length === 0 &&
                    s.done === 3 &&
                    !s.progress,
                s
            );
            await h.shot("cdp-shots/brainstorm-run-landed-2-passed.png");

            const tree = await treeStep(h, `landed · run ${short}`, "landed");
            rec("3. the tree line reads landed · run <id8>, the state drawn inside it", tree.ok, tree.detail);

            await h.cdp("Emulation.setDeviceMetricsOverride", RUN_NARROW);
            try {
                await polishNap(400);
                const head = await h.ev(RUN_HEAD_BOXES(BS_PANE));
                await h.shot("cdp-shots/brainstorm-run-landed-narrow.png");
                rec(
                    "3b. at 1000x700 Open run does not overlap the title and sits beside the rail, not under it",
                    head.open != null && head.title != null && !head.overlap && head.openInside,
                    head
                );
            } finally {
                await h.cdp("Emulation.setDeviceMetricsOverride", VERIFY_WIDE).catch(() => {});
            }

            // the run's own events are minutes old; one published from the day before is the oldest, behind "+N more"
            const toldAt = dayTime(-1, 12, 0);
            const told = `you told t-1 · ${TOLD_YESTERDAY}`;
            await dagPeekPublish(h, ctx, [["task-told", { taskid: "t-1", text: TOLD_YESTERDAY }, Date.now() - toldAt]]);
            const folded = await activityUntil(h, (a) => /^\+\d+ more$/.test(a.toggle ?? ""));
            await h.ev(CLICK_ACTIVITY_TOGGLE(BS_PANE));
            const unfolded = await activityUntil(h, (a) => a.rows.find((r) => r.text === told)?.whole === true);
            await h.shot("cdp-shots/brainstorm-run-landed-activity.png");
            await h.ev(CLICK_ACTIVITY_TOGGLE(BS_PANE));
            rec(
                "3c. +N more shows the run's activity from the day before with its date and clock whole, and every row's text starts on one line",
                folded.ok &&
                    unfolded.ok &&
                    unfolded.rows.find((r) => r.text === told)?.time === timeText(toldAt) &&
                    unfolded.rows.every((r) => r.whole) &&
                    new Set(unfolded.rows.map((r) => r.textLeft)).size === 1,
                { want: timeText(toldAt), folded, unfolded }
            );

            const bs = ctx.bs;
            bsWrite(bs, { ...ctx.bsFile, canvas: "../escape" });
            s = await runUntil(h, (x) => x.close?.disabled === true);
            const clicked = await bsClick(h, BS_PANE, "Close the brainstorm");
            await polishNap(500);
            rec(
                "4. with the canvas ../escape, Close is disabled with the refusal under it and nothing is deleted",
                s.ok &&
                    s.closeError.includes("won’t delete the canvas “../escape”") &&
                    clicked === "disabled" &&
                    existsSync(bs.brainstormDir) &&
                    existsSync(bs.canvasDir) &&
                    existsSync(join(bs.escape, "keep.txt")),
                { close: s.close, closeError: s.closeError, clicked }
            );

            bsWrite(bs, ctx.bsFile);
            s = await runUntil(h, (x) => x.close?.disabled === false);
            const closed = s.ok ? await bsClick(h, BS_PANE, "Close the brainstorm") : "never enabled";
            const removed = await polishWaitFor(h, `${BS_PANE}?.getAttribute("data-brainstorm-view") === "removed"`, RUN_WAIT_MS);
            const after = {
                closed,
                removed,
                brainstorm: existsSync(bs.brainstormDir),
                canvas: existsSync(bs.canvasDir),
                sibling: existsSync(bs.sibling),
                escape: existsSync(join(bs.escape, "keep.txt")),
            };
            rec(
                "5. with the canvas restored, Close deletes exactly the brainstorm and canvas folders and the pane shows the removed state",
                closed === "clicked" && removed && !after.brainstorm && !after.canvas && after.sibling && after.escape,
                after
            );
            await h.shot("cdp-shots/brainstorm-run-landed-5-closed.png");

            await finalUnchanged(h, ctx, PASSED_FINAL, rec, "6. the seeded final is unchanged (passed, round 1)");

            rec("7. a run started from the brainstorm's launcher is named in its session's Cockpit tile", ...(await originRunStep(h, ctx)));
            return steps;
        },
        teardown: (h, ctx) =>
            teardownRunStep(h, ctx, "brainstorm-run-landed", async () => {
                await h.ev(ORIGIN_RESTORE).catch(() => {});
                // the run goes with the fixture's channel, which teardownFixtureRun deletes
                if (ctx.originProject) await h.rpc("deleteproject", { name: ORIGIN_PROJECT });
            }),
    };

    const missingRun = {
        name: "brainstorm-run-missing",
        surface: "agent",
        arrange: (h) =>
            bsArrangeAgent(
                h,
                BLOCKED.topic,
                bsFile({
                    done: true,
                    title: BLOCKED.title,
                    spec: BLOCKED.spec,
                    canvas: BLOCKED.topic,
                    parts: partsOf(BLOCKED.decisions),
                    run: MISSING_RUN,
                })
            ),
        async assert(h, ctx) {
            const missing = await bsShowFile(h, ctx);
            if (missing != null) return [skipStep("could not verify", `could not verify: ${missing}`)];
            const steps = [];
            const rec = recorder(steps);
            const short = id8(MISSING_RUN);
            const s = await runUntil(h, (x) => x.state === "missing");
            rec(
                "1. the card says Arc can’t find run <id8>, with no rail and no Close",
                s.ok && s.card.includes(`Arc can’t find run ${short}`) && s.rail == null && s.close == null,
                s
            );
            await h.shot("cdp-shots/brainstorm-run-missing.png");
            const tree = await treeStep(h, `not found · run ${short}`, "not found");
            rec("2. the tree line reads not found · run <id8>, the state drawn inside it", tree.ok, tree.detail);
            return steps;
        },
        teardown: (h, ctx) => bsTeardownAgent(h, ctx, "brainstorm-run-missing"),
    };

    return [blocked, landed, missingRun];
}
