// Agent review scenario `agent-tree` (F3, F6, F15, F16): with no agents the tree's AGENTS group offers New agent and
// recent sessions; Rename and Pin show on a booting row at once; Duplicate starts a fresh session with the source's
// launch flags and not its task; a terminal launched on the Agent surface is focused there, and New agent names it
// "Add terminal" anywhere else; a launch whose startup command quotes an argument (F5) keeps it whole in cmd:args.
// The roster is a fixture of [] beside one real plain terminal tab; the booting and
// duplicated tabs are pending launches with no agent controller, so nothing an agent runs is started. The duplicate
// runs `node -e ""`, which exits at once.
// Then stopped agents: a held orchestrator run no engine tick dispatches and a deferred quick run, seeded as the engine
// leaves them when the lead or worker exits. The page's own RpcApi answers the ways back, so none reaches the engine.
// Then the run's word on its row: that same run planning its plan, failing its plan review, and done with its land held
// and no tab of it left.
// Then the place held when the focused row leaves: a worker landing, a close from the header (the closes are kept in the
// page and drop the tab from the fixture roster), and a row removed as a dead process leaves it.

import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { agentPage, closeTabs, focusAgent, makeTab, restoreRoster, setRoster } from "./agent-page-fixtures.mjs";
import {
    arrangeHeldRun,
    fstWriteRun,
    heldStandIn,
    polishWaitFor,
    seedHeldRun,
    setInputExpr,
    teardownHeldRuns,
    waveService,
} from "./scenarios-shared.mjs";

const NAME = "agent-tree";
const SHOT = (n, what) => `cdp-shots/${NAME}-${n}-${what}.png`;
const RECENT_IN_TREE = 3;
const WAIT_MS = 10_000;
const RECENT_KEY = "agent.launch.recentprojects";

const ROW = (id) => `document.querySelector('[data-agent-tree] [data-tree-agent="${id}"]')`;
const NEW_AGENT_MODAL = `[...document.querySelectorAll('[role="dialog"]')].find((d) => /New agent/.test(flat(d.querySelector("h2"))))`;

// opens the row's context menu and runs the item with this label, as a click on it does
const rowMenu = (h, id, label) =>
    agentPage(
        h,
        `const { contextMenuAtom, closeContextMenu } = await mod("app/store/contextmenu.ts");
        const row = ${ROW(id)};
        if (!row) return { ok: false, why: "no row" };
        row.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 60, clientY: 60 }));
        await until(() => globalStore.get(contextMenuAtom) != null, 2000);
        const items = globalStore.get(contextMenuAtom)?.items ?? [];
        const item = items.find((i) => i.label === ${JSON.stringify(label)});
        closeContextMenu();
        if (!item) return { ok: false, why: "no item", labels: items.map((i) => i.label).filter(Boolean) };
        item.click();
        return { ok: true };`
    );

// opens New agent, picks the Terminal runtime and reads its launch button (its text ends in the chord hint). With
// restore unset it launches and returns the tab the launch focused and the runtime the modal had picked; the modal
// keeps its runtime between opens, so a call given restore picks that runtime again and closes without launching.
const terminalFromModal = (h, restore) =>
    agentPage(
        h,
        `const model = agentsModel();
        const button = (from, re) => [...(from?.querySelectorAll("button") ?? [])].find((b) => re.test(flat(b)));
        const modal = () => ${NEW_AGENT_MODAL};
        const runtimes = () => modal()?.querySelector('[role="radiogroup"][aria-label="Runtime"]');
        globalStore.set(model.newAgentOpenAtom, true);
        await until(() => modal()?.querySelector('[role="radiogroup"][aria-label="Project"] [aria-checked="true"]') != null);
        const picked = flat(runtimes()?.querySelector('[aria-checked="true"]'));
        button(runtimes(), /^Terminal/)?.click();
        await nap(250);
        const label = flat(button(modal(), /^(Open|Add) terminal|^Launch agent/));
        const surface = globalStore.get(model.surfaceAtom);
        const restore = ${JSON.stringify(restore ?? null)};
        if (restore != null) {
            if (restore) button(runtimes(), new RegExp("^" + restore))?.click();
            await nap(100);
            globalStore.set(model.newAgentOpenAtom, false);
            return { label, surface };
        }
        const before = globalStore.get(model.focusIdAtom);
        button(modal(), /^(Open|Add) terminal/)?.click();
        const closed = await until(() => modal() == null, ${WAIT_MS});
        await until(() => globalStore.get(model.focusIdAtom) !== before, 3000);
        const focusId = globalStore.get(model.focusIdAtom);
        return { label, surface, picked, closed, error: closed ? null : flat(modal()), focusId: focusId !== before ? focusId : null };`
    );

// --- stopped agents -----------------------------------------------------------------------------------------------
const RUN_TITLE = "Move the retry loop out of the fetcher and into the queue";
const QUICK_TITLE = "Rename every column flag the report command takes";
const STOPPED_TASKS = [
    { id: "t-1", label: "port the retry loop" },
    { id: "t-2", label: "add the backoff" },
];

const RUN_ROW = `document.querySelector('[data-agent-tree] [data-tree-row="run"]')`;
// what a row says about its stopped agent, with its colors read as the tokens they are
const stoppedRow = (row) => `(() => {
    const row = ${row};
    if (!row) return null;
    const flat = (el) => (el?.textContent ?? "").replace(/\\s+/g, " ").trim();
    const probe = document.createElement("span");
    document.body.appendChild(probe);
    const tones = Object.fromEntries(["warning", "muted", "error", "accent"].map((t) => {
        probe.style.color = "var(--color-" + t + ")";
        return [getComputedStyle(probe).color, t];
    }));
    probe.remove();
    const toneOf = (el) => (el ? (tones[getComputedStyle(el).color] ?? "other") : null);
    const word = row.querySelector("[data-tree-run-stopped]");
    const title = word?.parentElement.firstElementChild;
    const mark = row.querySelector("svg.lucide-workflow");
    const box = row.getBoundingClientRect();
    return {
        text: flat(row),
        word: word ? flat(word) : null,
        tone: toneOf(word),
        wordWhole: word ? word.scrollWidth <= word.clientWidth : null,
        titleClipped: title ? title.scrollWidth > title.clientWidth : null,
        mark: toneOf(mark),
        pulses: mark?.classList.contains("pulse-dot") ?? null,
        dot: row.querySelector("[data-tree-stopped-dot]") != null,
        wayBack: [...row.querySelectorAll("[data-way-back]")].map(flat),
        inside: [...row.querySelectorAll("[data-way-back]")].every((b) => b.getBoundingClientRect().right <= box.right),
    };
})()`;

// answers the two ways back on the page and keeps what each sent
const stubWaysBack = (h) =>
    agentPage(
        h,
        `const { RpcApi } = await mod("app/store/wshclientapi.ts");
        window.__wayBackCalls = [];
        RpcApi.DagActionCommand = async (_client, data) => void window.__wayBackCalls.push(data);
        RpcApi.AdvanceRunCommand = async (_client, data) => void window.__wayBackCalls.push(data);
        return true;`
    );
// each stub is an own property over the class's method, so deleting it restores the method
const restoreWaysBack = (h) =>
    agentPage(
        h,
        `const { RpcApi } = await mod("app/store/wshclientapi.ts");
        delete RpcApi.DagActionCommand;
        delete RpcApi.AdvanceRunCommand;
        return true;`
    );

// clicks the row's way back and reads what it sent and what is focused after
const clickWayBack = (h, row, which) =>
    agentPage(
        h,
        `window.__wayBackCalls = [];
        ${row}?.querySelector('[data-way-back="${which}"]')?.click();
        await until(() => window.__wayBackCalls.length > 0, 2000);
        await nap(200);
        return { sent: window.__wayBackCalls, focusId: globalStore.get(agentsModel().focusIdAtom) };`
    );

async function arrangeStopped(h, ctx) {
    const run = await arrangeHeldRun(h, ctx, { key: "tree-stopped", title: RUN_TITLE, tasks: STOPPED_TASKS });
    const child = await heldStandIn(h, run, "t-1");
    const doneChild = await heldStandIn(h, run, "t-2");
    await seedHeldRun(h, run, {
        "t-1": { state: "running", runid: child, spawnedts: Date.now() - 60_000 },
        "t-2": { state: "done", merged: true, runid: doneChild },
    });
    const quick = await h.rpc("createrun", {
        channelid: run.channelId,
        workspaceid: run.ws,
        goal: QUICK_TITLE,
        runtime: "claude",
        mode: "quick",
        deferstart: true,
    });
    // teardownHeldRuns cancels it with the stand-ins
    run.children.quick = quick.run.id;
    const noController = { view: "term", controller: null };
    const lead = await makeTab(h, ctx, { label: "stopped lead", blockMeta: noController });
    const worker = await makeTab(h, ctx, { label: "stopped lead's worker", blockMeta: noController });
    const quickTab = await makeTab(h, ctx, { label: "stopped quick worker", blockMeta: noController });
    const agent = (made, name, runId, extra = {}) => ({
        id: made.tabId,
        blockId: made.blockId,
        name,
        project: "waveterm",
        task: name,
        agent: "claude",
        model: "opus",
        state: "idle",
        idleSince: Date.now(),
        runId,
        ...extra,
    });
    return {
        run,
        quickId: quick.run.id,
        leadTab: lead.tabId,
        workerTab: worker.tabId,
        quickTab: quickTab.tabId,
        lead: agent(lead, RUN_TITLE, run.runId),
        worker: agent(worker, STOPPED_TASKS[0].label, child, { state: "working", idleSince: undefined, activeMs: 60_000 }),
        quick: agent(quickTab, QUICK_TITLE, quick.run.id),
    };
}

// a run row's second line: its fold chip and its word, the word's color read as the token it is
const runLine = (row) => `(() => {
    const row = ${row};
    if (!row) return null;
    const flat = (el) => (el?.textContent ?? "").replace(/\\s+/g, " ").trim();
    const probe = document.createElement("span");
    document.body.appendChild(probe);
    const tones = Object.fromEntries(["warning", "muted", "error", "success"].map((t) => {
        probe.style.color = "var(--color-" + t + ")";
        return [getComputedStyle(probe).color, t];
    }));
    probe.remove();
    const line = row.querySelector("[data-tree-run-line]");
    return {
        chip: flat(row.querySelector('button[aria-label$=" workers"]')) || null,
        line: flat(line),
        tone: line ? (tones[getComputedStyle(line).color] ?? "other") : null,
    };
})()`;
const FOLD = `document.querySelector('[data-agent-tree] [data-tree-row="done"]')`;
const foldShown = `(() => {
    const fold = ${FOLD};
    const flat = (el) => (el?.textContent ?? "").replace(/\\s+/g, " ").trim();
    const failed = fold?.querySelector("[data-fold-failed]");
    const probe = document.createElement("span");
    probe.style.backgroundColor = "var(--color-error)";
    document.body.appendChild(probe);
    const error = getComputedStyle(probe).backgroundColor;
    probe.remove();
    return {
        text: flat(fold),
        mark: failed ? (getComputedStyle(failed).backgroundColor === error ? "error" : "other") : fold?.querySelector("svg.lucide-check") ? "check" : null,
        open: document.querySelectorAll('[data-agent-tree] [data-tree-stage="plan-reviewer"]').length,
    };
})()`;
const POLL_WAIT_MS = 15_000; // a run's row with no tab comes with the next poll of the runs

async function runWordSteps(h, ctx, s, rec) {
    const { run } = s;
    const LEAD = ROW(s.leadTab);
    const settle = () => agentPage(h, `await nap(600); return true;`);
    const write = (over) => fstWriteRun(h, run.runId, ({ leaddown: _, land: __, ...r }) => ({ ...r, status: "executing", ...over }));

    // 11. planning: the same lead on a run that names no plan, as a goal run is until its plan is in
    const planId = randomUUID();
    await agentPage(
        h,
        `WOS.updateWaveObject({ updatetype: "update", otype: "run", oid: ${JSON.stringify(planId)}, obj: ${JSON.stringify({
            otype: "run", oid: planId, id: planId, version: 1, meta: {}, phases: [], runtime: "claude", status: "executing",
            mode: "orchestrator", channeloid: run.channelId, projectpath: run.cwd, goal: "Add totals by month",
        })} });
        return true;`
    );
    await setRoster(h, [{ ...s.lead, runId: planId }]);
    await polishWaitFor(h, `(${runLine(LEAD)})?.line === "planning"`, WAIT_MS);
    const planning = await h.ev(runLine(LEAD));
    await h.shot(SHOT(11, "planning"));
    rec(
        "11. planning: a run whose lead has no plan in yet reads planning on its row, with no chip to fold",
        planning?.line === "planning" && planning.chip === null,
        JSON.stringify(planning)
    );

    // 12. a failed plan review: both reviewers ended, so only the dag has their rows
    const reviewers = [
        { lens: "full", state: "failed", runid: randomUUID() },
        { lens: "second", state: "passed", runid: randomUUID() },
    ];
    await write({});
    await seedHeldRun(
        h,
        run,
        { "t-1": { state: "pending", runid: "" }, "t-2": { state: "pending", runid: "", merged: false } },
        { status: "plan-review", planreview: { state: "failed", round: 1, reviewers } }
    );
    await setRoster(h, [s.lead]);
    await polishWaitFor(h, `(${foldShown}).text.includes("plan reviews") && (${runLine(LEAD)})?.line === "plan review failed"`, WAIT_MS);
    await settle();
    const folded = { fold: await h.ev(foldShown), row: await h.ev(runLine(LEAD)) };
    await h.shot(SHOT(12, "failed-review-folded"));
    await h.ev(`${FOLD}?.firstElementChild?.click()`);
    await polishWaitFor(h, `(${foldShown}).open === 2`, WAIT_MS);
    await settle();
    const open = await h.ev(foldShown);
    await h.shot(SHOT(12, "failed-review-open"));
    await h.ev(`${FOLD}?.firstElementChild?.click()`);
    const failedFold = (f) => f.text === "2 plan reviews, 1 failed" && f.mark === "error";
    rec(
        "12. a failed plan review: its fold carries the error mark, not a check, and says 1 failed, folded and open, and the run's row reads plan review failed in the error tone over its 0/2 tasks",
        failedFold(folded.fold) &&
            folded.fold.open === 0 &&
            failedFold(open) &&
            open.open === 2 &&
            folded.row.line === "plan review failed" &&
            folded.row.tone === "error" &&
            folded.row.chip === "0/2 tasks",
        JSON.stringify({ folded, open })
    );

    // 13. the run ends with its land held and every tab of it closed
    const RUN = `document.querySelector('[data-agent-tree] [data-tree-run="${run.runId}"]')`;
    await seedHeldRun(
        h,
        run,
        { "t-1": { state: "done", merged: true }, "t-2": { state: "done", merged: true } },
        { status: "done", planreview: { state: "passed", round: 1, reviewers: [] } }
    );
    const held = { state: "held", reason: "agent-tree: uncommitted changes in the checkout" };
    await setRoster(h, [s.quick]);
    await focusAgent(h, s.quickTab);
    await write({ status: "done", completedts: Date.now(), land: held });
    await polishWaitFor(h, `(${runLine(RUN)})?.line === "land held"`, POLL_WAIT_MS);
    await settle();
    const landHeld = await h.ev(runLine(RUN));
    await h.shot(SHOT(13, "held-land"));
    await write({ status: "done", completedts: Date.now(), land: { ...held, dismissed: true } });
    const left = await polishWaitFor(h, `${RUN} == null`, WAIT_MS);
    await write({});
    rec(
        "13. a held land with no tab left: the run keeps its row, reading land held over its 2/2 tasks, and leaves the tree once the land is dismissed",
        landHeld?.line === "land held" && landHeld.chip === "2/2 tasks" && left,
        JSON.stringify({ landHeld, left })
    );
}

async function stoppedSteps(h, ctx, rec) {
    const s = await arrangeStopped(h, ctx);
    const { run } = s;
    const detail = (v) => JSON.stringify(v);
    const leadDown = (down) => fstWriteRun(h, run.runId, ({ leaddown: _, ...r }) => ({ ...r, status: "executing", ...(down ? { leaddown: down } : {}) }));
    const exited = { ts: Date.now() - 60_000, state: "exited", reason: "its process is not running" };
    const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
    const relaunch = { channelid: run.channelId, runid: run.runId, taskid: "", action: "relaunch-lead" };
    await stubWaysBack(h);
    await setRoster(h, [s.lead, s.worker, s.quick]);
    await focusAgent(h, s.workerTab);
    const LEAD = ROW(s.leadTab);

    await leadDown(exited);
    await polishWaitFor(h, `${LEAD}?.querySelector("[data-way-back]") != null`, WAIT_MS);
    await agentPage(h, `await nap(300); return true;`);
    const lead = await h.ev(stoppedRow(LEAD));
    await h.shot(SHOT(6, "stopped-lead"));
    const clicked = await clickWayBack(h, LEAD, "relaunch-lead");
    await leadDown(null);
    const back = await polishWaitFor(h, `${LEAD} != null && ${LEAD}.querySelector("[data-tree-run-stopped], [data-way-back]") == null`, WAIT_MS);
    const after = await h.ev(stoppedRow(LEAD));
    rec(
        "6. stopped lead: its row says lead exited in the warning tone over a clipped title, its mark is error and still, Relaunch lead sends once and leaves the focus where it was, and both go when the lead is back",
        lead?.word === "lead exited" &&
            lead.tone === "warning" &&
            lead.wordWhole &&
            lead.titleClipped &&
            lead.mark === "error" &&
            lead.pulses === false &&
            same(lead.wayBack, ["Relaunch lead"]) &&
            lead.inside &&
            same(clicked.sent, [relaunch]) &&
            clicked.focusId === s.workerTab &&
            back &&
            after.mark !== "error",
        detail({ lead, clicked, back, after })
    );

    await leadDown({ ...exited, returning: true });
    await polishWaitFor(h, `${LEAD}?.querySelector("[data-tree-run-stopped]") != null`, WAIT_MS);
    await agentPage(h, `await nap(300); return true;`);
    const restarting = await h.ev(stoppedRow(LEAD));
    await h.shot(SHOT(7, "restarting-lead"));
    rec(
        "7. restarting lead: while Arc relaunches it the row says lead exited · restarting, muted, with no button, and the mark is not error",
        restarting?.word === "lead exited · restarting" &&
            restarting.tone === "muted" &&
            restarting.wordWhole &&
            restarting.wayBack.length === 0 &&
            restarting.mark !== "error" &&
            restarting.pulses === false,
        detail(restarting)
    );

    await leadDown(exited);
    await setRoster(h, [s.worker, s.quick]);
    await polishWaitFor(h, `${RUN_ROW}?.querySelector("[data-way-back]") != null`, WAIT_MS);
    await agentPage(h, `await nap(600); return true;`);
    const closed = await h.ev(stoppedRow(RUN_ROW));
    await h.shot(SHOT(8, "stopped-lead-closed"));
    const closedClick = await clickWayBack(h, RUN_ROW, "relaunch-lead");
    const unfolded = await h.ev(`${RUN_ROW}?.querySelector("[aria-expanded]")?.getAttribute("aria-expanded") === "true"`);
    rec(
        "8. stopped lead with its tab closed: the run's own row says the same, keeps its progress, and Relaunch lead sends without folding the row or moving the focus",
        closed?.word === "lead exited" &&
            closed.tone === "warning" &&
            closed.wordWhole &&
            closed.titleClipped &&
            closed.mark === "error" &&
            closed.text.includes("1/2 tasks") &&
            !closed.text.includes("lead closed") &&
            same(closed.wayBack, ["Relaunch lead"]) &&
            same(closedClick.sent, [relaunch]) &&
            closedClick.focusId === s.workerTab &&
            unfolded,
        detail({ closed, closedClick, unfolded })
    );

    const QUICK = ROW(s.quickTab);
    const quickRun = (over) =>
        fstWriteRun(h, s.quickId, (r) => ({
            ...r,
            sessionid: "arc-verify-stopped-quick",
            phases: [{ ...r.phases[0], state: "failed", donets: Date.now() - 60_000 }],
            ...over,
        }));
    await quickRun({ status: "blocked" });
    await polishWaitFor(h, `${QUICK}?.querySelector("[data-way-back]") != null`, WAIT_MS);
    await agentPage(h, `await nap(300); return true;`);
    const quick = await h.ev(stoppedRow(QUICK));
    await h.shot(SHOT(9, "stopped-quick-worker"));
    const resumed = await clickWayBack(h, QUICK, "resume");
    await quickRun({ sessionid: "" });
    const onlyCancel = await polishWaitFor(h, `(${stoppedRow(QUICK)})?.wayBack.join() === "Cancel run"`, WAIT_MS);
    await quickRun({ status: "done" });
    const finished = await polishWaitFor(h, `${QUICK} != null && ${QUICK}.querySelector("[data-tree-run-stopped], [data-way-back]") == null`, WAIT_MS);
    rec(
        "9. stopped quick worker: its row says worker exited with an error dot, Resume sends for its phase and leaves the focus, Cancel run takes its place when no session is left, and a finished run's worker says none of it",
        quick?.word === "worker exited" &&
            quick.tone === "warning" &&
            quick.wordWhole &&
            quick.titleClipped &&
            quick.dot &&
            same(quick.wayBack, ["Resume"]) &&
            same(resumed.sent, [{ channelid: run.channelId, runid: s.quickId, phaseidx: 0, action: "resume" }]) &&
            resumed.focusId === s.workerTab &&
            onlyCancel &&
            finished,
        detail({ quick, resumed, onlyCancel, finished })
    );
    await runWordSteps(h, ctx, s, rec);
}

// --- the place held when the focused row leaves -------------------------------------------------------------------
const PLACE_TITLE = "Split the parser out of the loader";
const PLACE_TASKS = [{ id: "t-1", label: "land the parser" }];
const PLACE_TRANSCRIPT = "C:\\arc-verify-place\\gone.jsonl";
const PLACE_ASK = { header: "Parser", question: "Keep the old parser behind a flag?", options: [{ label: "Keep it" }, { label: "Drop it" }] };
const HEADER_CLOSE = `[...(document.querySelector("[data-agent-header]")?.querySelectorAll("button") ?? [])].find((b) => (b.title ?? "").startsWith("Close agent"))`;

// the closes the header sends drop the tab from the fixture roster, as a real close takes it out of the live one
const stubCloses = (h) =>
    agentPage(
        h,
        `const { WorkspaceService } = await mod("app/store/services.ts");
        const D = await mod("app/view/agents/devmock.ts");
        WorkspaceService.CloseTab = async (_ws, id) => globalStore.set(D.devMockAgentsAtom, (prev) => prev.filter((a) => a.id !== id));
        return true;`
    );
const restoreCloses = (h) =>
    agentPage(
        h,
        `const { WorkspaceService } = await mod("app/store/services.ts");
        delete WorkspaceService.CloseTab;
        return true;`
    );

// the page code that keeps only these rows of the fixture roster, as a tab reaped or a process gone leaves it
const keepOnly = (ids) =>
    `globalStore.set((await mod("app/view/agents/devmock.ts")).devMockAgentsAtom, (prev) => prev.filter((a) => ${JSON.stringify(ids)}.includes(a.id)));`;

// takes `id` out of the tree (run: what does it) and reads where the focus went, the toasts, and the tree's first row
// and the row after it before it left
const leaveRow = (h, id, run) =>
    agentPage(
        h,
        `const N = await mod("app/cockpit/notificationstore.ts");
        const model = agentsModel();
        globalStore.set(N.toastsAtom, []);
        const order = globalStore.get(model.focusOrderAtom);
        const at = order.indexOf(${JSON.stringify(id)});
        ${run}
        await until(() => globalStore.get(model.focusIdAtom) !== ${JSON.stringify(id)}, ${WAIT_MS});
        await nap(600);
        const now = globalStore.get(model.focusOrderAtom);
        const toasts = [...document.querySelectorAll("[data-notification-toast]")].map((t) => ({
            text: flat(t),
            action: flat(t.querySelector("[data-notification-toast-action]")) || null,
        }));
        return {
            focusId: globalStore.get(model.focusIdAtom),
            first: order[0],
            after: order.slice(at + 1).find((k) => now.includes(k)) ?? null,
            header: flat(document.querySelector("[data-agent-header]")),
            toasts,
        };`
    );

async function placeSteps(h, ctx, rec) {
    const run = await arrangeHeldRun(h, ctx, { key: "tree-place", title: PLACE_TITLE, tasks: PLACE_TASKS });
    const child = await heldStandIn(h, run, "t-1");
    await seedHeldRun(h, run, { "t-1": { state: "running", runid: child, spawnedts: Date.now() - 60_000 } });
    const noController = { view: "term", controller: null };
    const vm = async (name, extra = {}) => {
        const made = await makeTab(h, ctx, { label: name, blockMeta: noController });
        const base = { blockId: made.blockId, name, project: "waveterm", task: name, agent: "claude", model: "opus" };
        return { ...base, id: made.tabId, state: "idle", idleSince: Date.now(), ...extra };
    };
    const first = await vm(`place first ${ctx.tag}`);
    const left = await vm(`place gone ${ctx.tag}`, { transcriptPath: PLACE_TRANSCRIPT });
    const parent = await vm(`place parent ${ctx.tag}`);
    const kid = await vm(`place kid ${ctx.tag}`, { parentTabId: parent.id });
    const after = await vm(`place after ${ctx.tag}`);
    const lead = await vm(PLACE_TITLE, { runId: run.runId });
    const worker = await vm(PLACE_TASKS[0].label, { runId: child, state: "working", idleSince: undefined });
    await setRoster(h, [first, left, parent, kid, after, lead, worker]);
    await stubCloses(h);
    const detail = (v) => JSON.stringify(v);
    const named = (r, who) => r.toasts.find((t) => t.text.includes(`"${who.name}"`));

    // 14. W1-18: the worker being read lands, its tab reaped with its tree
    await focusAgent(h, worker.id);
    await polishWaitFor(h, `${ROW(worker.id)} != null`, WAIT_MS);
    await seedHeldRun(h, run, { "t-1": { state: "done", merged: true, runid: child } });
    const landed = await leaveRow(h, worker.id, keepOnly([first, left, parent, kid, after, lead].map((a) => a.id)));
    await h.shot(SHOT(14, "worker-landed"));
    rec(
        "14. a focused worker that lands stays on its ended row, not the tree's first row, and says nothing",
        landed.focusId === `ended:${run.runId}:t-1` && landed.header.includes(PLACE_TASKS[0].label) && landed.toasts.length === 0,
        detail(landed)
    );

    // 15. W3-24, W1-18: a worker an agent started, closed from its header, hands the focus to that agent; the agent,
    // closed in turn, to the row after it. Each close names what left
    // pressed as a pointer presses it, which a bare click() does not; the dialog's button reads "Close agent" and its chord
    const confirm = `const closeButton = ${HEADER_CLOSE};
        closeButton?.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
        closeButton?.click();
        const confirmButton = () => [...document.querySelectorAll('[role="dialog"] button')].find((b) => flat(b).startsWith("Close agent"));
        await until(() => confirmButton() != null, ${WAIT_MS});
        confirmButton()?.click();`;
    await focusAgent(h, kid.id);
    await polishWaitFor(h, `${HEADER_CLOSE} != null`, WAIT_MS);
    const kidClosed = await leaveRow(h, kid.id, confirm);
    await h.shot(SHOT(15, "worker-closed"));
    await focusAgent(h, parent.id);
    await polishWaitFor(h, `${HEADER_CLOSE} != null`, WAIT_MS);
    const parentClosed = await leaveRow(h, parent.id, confirm);
    rec(
        "15. closing a worker from its header focuses its parent; closing an agent focuses the row after it, not the first; each says which left",
        kidClosed.focusId === parent.id &&
            named(kidClosed, kid) != null &&
            parentClosed.focusId === parentClosed.after &&
            parentClosed.after !== parentClosed.first &&
            named(parentClosed, parent) != null,
        detail({ kidClosed, parentClosed })
    );

    // 16. W2-30: a focused agent whose process died leaves the tree; the notice names it and offers Resume, since its
    // session resumes. The session is put in the loaded Sessions list by hand
    const prevArchive = await agentPage(
        h,
        `const S = await mod("app/view/agents/sessionsarchivestore.ts");
        const prev = globalStore.get(S.sessionsArchiveAtom);
        const gone = { id: "arc-verify-place", runtime: "claude", projectpath: ${JSON.stringify(ctx.dir)}, projectname: "waveterm", branch: "", task: ${JSON.stringify(left.name)}, model: "opus", tokenstotal: 0, lastactivets: Date.now(), resumecommand: "claude --resume arc-verify-place", transcriptpath: ${JSON.stringify(PLACE_TRANSCRIPT)}, status: "done", startedts: Date.now() - 60000, durationms: 60000, events: [] };
        globalStore.set(S.sessionsArchiveAtom, [...(prev ?? []), gone]);
        return prev;`
    );
    await focusAgent(h, left.id);
    await polishWaitFor(h, `${ROW(left.id)} != null`, WAIT_MS);
    const died = await leaveRow(h, left.id, keepOnly([first, after, lead].map((a) => a.id)));
    await h.shot(SHOT(16, "row-removed"));
    await agentPage(
        h,
        `const S = await mod("app/view/agents/sessionsarchivestore.ts");
        globalStore.set(S.sessionsArchiveAtom, ${JSON.stringify(prevArchive ?? null)});
        return true;`
    );
    const notice = named(died, left);
    rec(
        "16. a focused agent whose row is removed hands the focus to the row after it and shows a notice naming it, with Resume",
        died.focusId === died.after && died.after !== died.first && notice?.action === "Resume",
        detail(died)
    );

    // 17. W2-30: the row the fallback focused asks a question; a digit pressed next was meant for the row that left, so
    // it answers nothing. After a pointer press it marks the option, as today
    const asked = await agentPage(
        h,
        `const model = agentsModel();
        const D = await mod("app/view/agents/devmock.ts");
        const id = globalStore.get(model.focusIdAtom);
        globalStore.set(D.devMockAgentsAtom, (prev) => prev.map((a) => (a.id === id ? { ...a, state: "asking", ask: { questions: [${JSON.stringify(PLACE_ASK)}] } } : a)));
        const wrap = document.querySelector("[data-cockpit-surface-wrap]");
        const ask = () => wrap?.querySelector("[data-rendered-ask]");
        const picked = () => ask()?.querySelector('[data-ask-option="0"][data-picked]') != null;
        const drawn = await until(() => ask() != null, ${WAIT_MS});
        const digit = async () => {
            wrap.focus();
            wrap.dispatchEvent(new KeyboardEvent("keydown", { key: "1", bubbles: true, cancelable: true }));
            await nap(300);
            return picked();
        };
        const held = await digit();
        wrap.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
        await digit();
        const afterPointer = await until(picked, 2000);
        return { id, drawn, held, afterPointer };`
    );
    await h.shot(SHOT(17, "digit-after-fallback"));
    rec(
        "17. a digit right after the fallback moved focus answers nothing; after a pointer press it marks the option",
        asked.id === died.after && asked.drawn && !asked.held && asked.afterPointer,
        detail(asked)
    );
}

export default function (_kit) {
    return [
        {
            name: NAME,
            surface: "agent",
            async arrange(h) {
                const tag = randomUUID().slice(0, 8);
                const ctx = { tag, tabIds: [], project: `verify-tree-${tag}` };
                await h.goto("agent");
                // a throw past this point still returns ctx, so teardown removes whatever was already made
                try {
                    ctx.dir = mkdtempSync(join(tmpdir(), "verify-agent-tree-"));
                    ctx.prevRecent = await h.ev(`localStorage.getItem(${JSON.stringify(RECENT_KEY)})`);
                    await setRoster(h, []);
                    const term = await makeTab(h, ctx, {
                        label: `tree-term-${tag}`,
                        blockMeta: { view: "term", "cmd:cwd": ctx.dir },
                        tabMeta: { "session:agent": "terminal" },
                    });
                    ctx.termId = term.tabId;
                    // a project New agent can launch a terminal in, scoped so the modal preselects it
                    const r = await agentPage(
                        h,
                        `const ps = await mod("app/view/agents/projectsstore.ts");
                        const model = agentsModel();
                        await ps.registerProject(${JSON.stringify(ctx.project)}, ${JSON.stringify(ctx.dir)});
                        const listed = await until(() => globalStore.get(ps.projectListAtom).some((p) => p.name === ${JSON.stringify(ctx.project)}), ${WAIT_MS});
                        const prevScope = globalStore.get(model.projectFilterAtom);
                        globalStore.set(model.projectFilterAtom, ${JSON.stringify(ctx.project)});
                        return { listed, prevScope };`
                    );
                    ctx.madeProject = true;
                    ctx.prevScope = r.prevScope;
                    if (!r.listed) throw new Error(`project ${ctx.project} never reached the project list`);
                } catch (e) {
                    ctx.arrangeError = String(e?.message ?? e);
                }
                return ctx;
            },
            async assert(h, ctx) {
                const steps = [];
                const rec = (step, ok, detail) => steps.push({ step, ok, detail });
                if (ctx.arrangeError != null) {
                    rec("arrange the terminal tab and project", false, ctx.arrangeError);
                    return steps;
                }

                // 0. boot loads only the seed's tabs: a tab created after boot is not in its list, and still shows
                const lateTab = await agentPage(
                    h,
                    `const { cockpitSeedAtom } = await mod("app/view/agents/session-models/loadedtabsstore.ts");
                    const row = () => document.querySelector('[data-agent-tree] [data-tree-terminal="${ctx.termId}"]');
                    const shown = await until(() => row() != null, ${WAIT_MS});
                    const seed = globalStore.get(cockpitSeedAtom);
                    return { shown, seeded: seed != null, inBootList: seed?.bootTabIds.has(${JSON.stringify(ctx.termId)}) ?? null };`
                );
                await h.shot(SHOT(0, "late-tab"));
                rec(
                    "0. a terminal tab created after boot shows as a row in the Agent tree",
                    lateTab.shown && lateTab.seeded && lateTab.inBootList === false,
                    JSON.stringify(lateTab)
                );

                // 1. no agents: the AGENTS group offers New agent and the recent sessions
                await focusAgent(h, ctx.termId);
                const empty = await agentPage(
                    h,
                    `const R = await mod("app/view/agents/recentsessionsstore.ts");
                    const box = () => document.querySelector("[data-agent-tree] [data-tree-empty]");
                    await until(() => box() != null, ${WAIT_MS});
                    await until(() => globalStore.get(R.recentSessionsAtom) != null, ${WAIT_MS});
                    await nap(300);
                    const sessions = globalStore.get(R.recentSessionsAtom) ?? [];
                    const recent = [...(box()?.querySelectorAll("[data-tree-recent]") ?? [])].map((b) => b.dataset.treeRecent);
                    return {
                        text: flat(box()),
                        agents: globalStore.get(agentsModel().agentsAtom).length,
                        sessions: sessions.length,
                        want: sessions.slice(0, ${RECENT_IN_TREE}).map((s) => s.id),
                        recent,
                    };`
                );
                await h.shot(SHOT(1, "empty-agents"));
                empty.opened = await agentPage(
                    h,
                    `document.querySelector("[data-agent-tree] [data-tree-new-agent]")?.click();
                    const opened = await until(() => ${NEW_AGENT_MODAL} != null, 3000);
                    globalStore.set(agentsModel().newAgentOpenAtom, false);
                    return opened;`
                );
                const recentOk =
                    empty.sessions === 0 || JSON.stringify(empty.recent) === JSON.stringify(empty.want);
                rec(
                    "1. with no agents the AGENTS group shows No agents, New agent (opens its modal) and recent sessions",
                    empty.agents === 0 &&
                        empty.text.includes("No agents") &&
                        empty.text.includes("New agent") &&
                        empty.opened &&
                        recentOk,
                    (empty.sessions === 0
                        ? "the recent sessions part is skipped: the store has no recent sessions. "
                        : "") + JSON.stringify(empty)
                );

                // 2. Rename and Pin through the row menu show on a booting row at once
                try {
                    const booting = await makeTab(h, ctx, { label: `tree-boot-${ctx.tag}`, pending: true });
                    ctx.bootingId = booting.tabId;
                } catch (e) {
                    rec("2. arrange the booting tab", false, String(e?.message ?? e));
                    return steps;
                }
                const newName = `renamed-${ctx.tag}`;
                const renameMenu = await rowMenu(h, ctx.bootingId, "Rename");
                await agentPage(
                    h,
                    `await until(() => ${ROW(ctx.bootingId)}?.querySelector("input") != null, 3000);
                    return true;`
                );
                await h.ev(setInputExpr(`${ROW(ctx.bootingId)}?.querySelector("input")`, newName));
                const renamed = await agentPage(
                    h,
                    `const input = ${ROW(ctx.bootingId)}?.querySelector("input");
                    input?.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
                    const shown = await until(() => flat(${ROW(ctx.bootingId)}).includes(${JSON.stringify(newName)}), ${WAIT_MS});
                    return { shown, text: flat(${ROW(ctx.bootingId)}) };`
                );
                const pinMenu = await rowMenu(h, ctx.bootingId, "Pin");
                const pinned = await agentPage(
                    h,
                    `const shown = await until(() => ${ROW(ctx.bootingId)}?.querySelector('[aria-label="Pinned"]') != null, ${WAIT_MS});
                    const agent = globalStore.get(agentsModel().agentsAtom).find((a) => a.id === ${JSON.stringify(ctx.bootingId)});
                    return { shown, booting: agent?.booting === true };`
                );
                await h.shot(SHOT(2, "booting-rename-pin"));
                rec(
                    "2. Rename and Pin through the row menu show on the booting row at once",
                    renameMenu.ok && pinMenu.ok && renamed.shown && pinned.shown && pinned.booting,
                    JSON.stringify({ renameMenu, renamed, pinMenu, pinned })
                );

                // 3. Duplicate drops the source's task and keeps its launch flags
                try {
                    const source = await makeTab(h, ctx, {
                        label: `tree-dup-${ctx.tag}`,
                        pending: true,
                        blockMeta: {
                            view: "term",
                            controller: "cmd",
                            cmd: "node",
                            "cmd:args": ["-e", "", "TASK"],
                            "agent:baseargs": ["-e", ""],
                            // the session resolver ignores a term block without a cwd, and Duplicate with it
                            "cmd:cwd": ctx.dir,
                        },
                    });
                    ctx.sourceId = source.tabId;
                } catch (e) {
                    rec("3. arrange the duplicate's source tab", false, String(e?.message ?? e));
                    return steps;
                }
                const known = JSON.stringify(ctx.tabIds);
                const dupMenu = await rowMenu(h, ctx.sourceId, "Duplicate");
                const dupId = await agentPage(
                    h,
                    `const model = agentsModel();
                    const known = ${known};
                    await until(() => !known.includes(globalStore.get(model.focusIdAtom)), ${WAIT_MS});
                    const id = globalStore.get(model.focusIdAtom);
                    return known.includes(id) ? null : id;`
                );
                let dupArgs = null;
                if (dupId) {
                    ctx.tabIds.push(dupId);
                    const tab = await waveService(h, "object", "GetObject", [`tab:${dupId}`]);
                    const block = await waveService(h, "object", "GetObject", [`block:${tab?.blockids?.[0]}`]);
                    dupArgs = block?.meta?.["cmd:args"] ?? null;
                }
                await h.shot(SHOT(3, "duplicate"));
                rec(
                    "3. Duplicate creates a block whose cmd:args is the source's baseargs, without its task",
                    dupMenu.ok && dupId != null && JSON.stringify(dupArgs) === JSON.stringify(["-e", ""]),
                    JSON.stringify({ dupMenu, dupId, dupArgs })
                );

                // 4. a terminal from New agent: "Open terminal" and focused on the Agent surface, "Add terminal" elsewhere
                await focusAgent(h, ctx.termId);
                const onAgent = await terminalFromModal(h);
                if (onAgent.focusId) ctx.tabIds.push(onAgent.focusId);
                const pane = await agentPage(
                    h,
                    `const id = ${JSON.stringify(onAgent.focusId)};
                    const shown = await until(() => document.querySelector('[data-agent-terminal="' + id + '"]')?.checkVisibility() === true, ${WAIT_MS});
                    return { shown, surface: globalStore.get(agentsModel().surfaceAtom) };`
                );
                await h.shot(SHOT(4, "terminal-focused"));
                await agentPage(h, `globalStore.set(agentsModel().surfaceAtom, "cockpit"); await nap(400); return true;`);
                const onCockpit = await terminalFromModal(h, onAgent.picked ?? "");
                await h.shot(SHOT(4, "cockpit-label"));
                rec(
                    "4. New agent's terminal reads Open terminal and is focused on the Agent surface, Add terminal on the Cockpit",
                    onAgent.surface === "agent" &&
                        onAgent.label.startsWith("Open terminal") &&
                        onAgent.closed &&
                        onAgent.focusId != null &&
                        pane.shown &&
                        pane.surface === "agent" &&
                        onCockpit.surface === "cockpit" &&
                        onCockpit.label.startsWith("Add terminal"),
                    JSON.stringify({ onAgent, pane, onCockpit })
                );

                // 5. a quoted startup command reaches the block as one argument (F5); node exits at once
                const quoted = await agentPage(
                    h,
                    `const { launchAgent } = await mod("app/cockpit/cockpit-actions.ts");
                    try {
                        const tabId = await launchAgent(agentsModel(), {
                            runtime: "claude",
                            startupCommand: 'node -e "void 0; void 1"',
                            task: "",
                            projectPath: ${JSON.stringify(ctx.dir)},
                            projectName: ${JSON.stringify(`tree-quote-${ctx.tag}`)},
                        });
                        const tab = WOS.getWaveObjectAtom(WOS.makeORef("tab", tabId));
                        const blockId = globalStore.get(tab)?.blockids?.[0];
                        const block = globalStore.get(WOS.getWaveObjectAtom(WOS.makeORef("block", blockId)));
                        return { tabId, cmd: block?.meta?.cmd ?? null, args: block?.meta?.["cmd:args"] ?? null };
                    } catch (e) {
                        return { error: String(e?.message ?? e) };
                    }`
                );
                if (quoted.tabId) ctx.tabIds.push(quoted.tabId);
                await h.shot(SHOT(5, "quoted-command"));
                rec(
                    "5. a quoted startup command launches with the quoted text as one cmd:args entry",
                    quoted.cmd === "node" && JSON.stringify(quoted.args) === JSON.stringify(["-e", "void 0; void 1"]),
                    JSON.stringify(quoted)
                );
                try {
                    await stoppedSteps(h, ctx, rec);
                } catch (e) {
                    rec("stopped agents", false, String(e?.message ?? e));
                }

                // 10. W1-28: a lead-free run of the project, held by its plan reviewer's tab, beside an agent of it. The
                // run, its reviewer's run and its dag are in the page alone; the channel is the project's own
                const runTitle = `Print the version ${ctx.tag}`;
                const [leadRun, reviewRun, dagId] = [randomUUID(), randomUUID(), randomUUID()];
                const channels = (await h.rpc("getchannels", null))?.channels ?? [];
                const channelId = channels.find((c) => c.name === ctx.project)?.oid;
                const run = { otype: "run", version: 1, meta: {}, phases: [], runtime: "claude", status: "executing", channeloid: channelId, projectpath: ctx.dir, dagoref: dagId };
                const objs = [
                    { ...run, oid: leadRun, id: leadRun, mode: "orchestrator", goal: runTitle },
                    { ...run, oid: reviewRun, id: reviewRun, mode: "quick", goal: "review the plan", stagerole: "plan-reviewer" },
                    { otype: "dag", oid: dagId, id: dagId, version: 1, meta: {}, runid: leadRun, channelid: channelId, title: runTitle, tasks: [] },
                ];
                await agentPage(
                    h,
                    `for (const obj of ${JSON.stringify(objs)}) {
                        WOS.updateWaveObject({ updatetype: "update", otype: obj.otype, oid: obj.oid, obj });
                    }
                    return true;`
                );
                const agent = { state: "idle", agent: "claude", task: "", idleSince: Date.now() };
                await setRoster(h, [
                    { ...agent, id: `tree-own-${ctx.tag}`, name: `own-${ctx.tag}`, project: ctx.project },
                    { ...agent, id: `tree-rev-${ctx.tag}`, name: `rev-${ctx.tag}`, project: ctx.project, runId: reviewRun },
                ]);
                await focusAgent(h, `tree-own-${ctx.tag}`);
                const grouped = await agentPage(
                    h,
                    `const tree = () => document.querySelector("[data-agent-tree]");
                    const heads = () => [...(tree()?.querySelectorAll("span.uppercase.font-bold") ?? [])];
                    const top = (el) => el?.getBoundingClientRect().top ?? null;
                    const runRow = () => [...(tree()?.querySelectorAll('[data-tree-row]') ?? [])].find((r) => flat(r).includes(${JSON.stringify(runTitle)}));
                    await until(() => runRow() != null, ${WAIT_MS});
                    await nap(600);
                    const groups = heads().map((s) => ({ name: flat(s), top: top(s) }));
                    const run = top(runRow());
                    const own = top(tree()?.querySelector('[data-tree-agent="tree-own-${ctx.tag}"]'));
                    const over = (y) => groups.filter((g) => y != null && g.top < y).pop()?.name ?? null;
                    return { groups: groups.map((g) => g.name), run: over(run), own: over(own) };`
                );
                await h.shot(SHOT(10, "one-group"));
                rec(
                    "10. a project named differently from its folder, with an agent and a lead-free run in it, has one group, under its name",
                    channelId != null &&
                        grouped.run === ctx.project &&
                        grouped.own === ctx.project &&
                        grouped.groups.filter((g) => g === ctx.project).length === 1 &&
                        !grouped.groups.includes(basename(ctx.dir)),
                    JSON.stringify({ ...grouped, project: ctx.project, folder: basename(ctx.dir) })
                );
                try {
                    await placeSteps(h, ctx, rec);
                } catch (e) {
                    rec("the place held when the focused row leaves", false, String(e?.message ?? e));
                }
                return steps;
            },
            // best-effort, so one failed step does not strand the rest
            async teardown(h, ctx) {
                const step = async (what, fn) => {
                    try {
                        await fn();
                    } catch (e) {
                        console.error(`${NAME} teardown: ${what} failed: ${e?.message ?? e}`);
                    }
                };
                await step("restore the ways back", () => restoreWaysBack(h));
                await step("restore the closes", () => restoreCloses(h));
                await step("close the tabs", () => closeTabs(h, ctx));
                await step("end the held run", () => teardownHeldRuns(h, ctx, NAME));
                await step("restore the roster", () => restoreRoster(h));
                await step("restore the scope and recent projects", () =>
                    agentPage(
                        h,
                        `const { recentProjectsAtom } = await mod("app/view/agents/projectsstore.ts");
                        const model = agentsModel();
                        globalStore.set(model.newAgentOpenAtom, false);
                        if (${JSON.stringify(ctx.prevScope ?? null)} != null) globalStore.set(model.projectFilterAtom, ${JSON.stringify(ctx.prevScope ?? "all")});
                        if (${JSON.stringify("prevRecent" in ctx)}) globalStore.set(recentProjectsAtom, JSON.parse(${JSON.stringify(ctx.prevRecent ?? "[]")}));
                        return true;`
                    )
                );
                if (ctx.madeProject) await step("delete the project", () => h.rpc("deleteproject", { name: ctx.project }));
                if (ctx.dir) await step("remove the temp dir", () => rmSync(ctx.dir, { recursive: true, force: true, maxRetries: 3 }));
                await step("go home", () => h.goto("cockpit"));
            },
        },
    ];
}
