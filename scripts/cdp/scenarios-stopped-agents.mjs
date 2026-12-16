// stopped-agents: a run's lead or quick worker that stops, on the real engine and attention list
// (docs/superpowers/specs/2026-12-15-answers-and-stopped-agents-design.md), where hub-runs, hub-waiting, workspace-run,
// lead-tile, agent-tree and agent-header seed the page. It starts three runs on haiku in temp repos, ends each agent by
// the pid the app reports for its block, and reads the five places that say so: the Agent tree's row, the Cockpit tile,
// Hub's Runs row, its Waiting tray and the run's page. The page is never reloaded.
//
// The repos are unborn (no commit), so the engine fails at resolving the project's head before it dispatches a task,
// as arrangeHeldRun relies on: only the three agents ever start. Each is given one long command to wait on, so it
// neither finishes its run nor changes anything.
//
// Steps: quick worker killed, cancel a stopped run (the same worker, killed again), lead killed, autonomous lead killed.
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { agentPage } from "./agent-page-fixtures.mjs";
import { git, openAddressExpr, openWaitingTray, polishNap, polishWaitFor, waveService } from "./scenarios-shared.mjs";

const NAME = "stopped-agents";
const SHOT = (n, what) => `cdp-shots/${NAME}-${n}-${what}.png`;
// createchannel, dagsubmit and cancelrun: the 5 s default can run out while this scenario's agents start and stop.
// createrun takes none, so h.rpc gives it the app's own timeout
const START_RPC = { timeout: 60_000 };
// a session's start up to its first reply
const UP_MS = 120_000;
// past the exit's 2 s settle, the attention list's next poll and the row's fold
const SAYS_MS = 25_000;
const BACK_MS = 60_000;
const POLL_MS = 250;
const KILL_MS = 5_000;
// how long the list is still watched once an autonomous lead is back
const QUIET_MS = 3_000;
const WAIT_COMMAND = `node -e "setTimeout(() => {}, 110000)"`;
const GOAL = (what) =>
    `verify stopped-agents ${what}: a UI check drives this run. Run \`${WAIT_COMMAND}\` once, in the foreground, and wait for it. ` +
    "Do nothing else: plan nothing, change no file, commit nothing and do not complete the run. If you are started again, run it again.";
const TASKS = [
    { id: "t-1", label: "never dispatched", description: "do nothing", deps: [], state: "" },
    { id: "t-2", label: "never dispatched either", description: "do nothing", deps: ["t-1"], state: "" },
];

const getRun = (h, run) => waveService(h, "object", "GetObject", [`run:${run.id}`]);
const tabsOf = (r) => (r?.phases ?? []).flatMap((p) => p.workerorefs ?? []).filter((o) => o.startsWith("tab:")).map((o) => o.slice("tab:".length));
const stoppedItem = async (h, run) =>
    ((await h.rpc("getattention", null)).items ?? []).find((it) => it.kind === "run-stopped" && it.runid === run.id) ?? null;

// read() until it returns something, null past ms
async function until(read, ms) {
    for (const end = Date.now() + ms; ; ) {
        const got = await read();
        if (got) return got;
        if (Date.now() > end) return null;
        await polishNap(POLL_MS);
    }
}

// the processes of the agent in a tab, its root first, as the app reports them for its block
async function processesOf(h, tabId) {
    const blockId = (await waveService(h, "object", "GetObject", [`tab:${tabId}`]))?.blockids?.[0];
    const groups = (await h.rpc("resmonsnapshot", {})).groups ?? [];
    return { blockId, rows: groups.find((g) => g.ownerid === blockId)?.rows ?? [] };
}

async function startRun(h, ctx, what, mode, over = {}) {
    const run = { what, cwd: mkdtempSync(join(tmpdir(), `verify-stopped-${what}-`)) };
    // recorded before anything that can throw, so teardown takes down whatever was made
    ctx.runs.push(run);
    git(run.cwd, "init", "-q", "--initial-branch=main");
    run.channelId = (await h.rpc("createchannel", { name: `verify-stopped-${what}`, projectpath: run.cwd }, START_RPC)).oid;
    const made = await h.rpc("createrun", {
        channelid: run.channelId,
        workspaceid: ctx.ws,
        goal: GOAL(what),
        runtime: "claude",
        model: "haiku",
        mode,
        ...over,
    });
    run.id = made.run.id;
    return run;
}

// the run's agent once it has replied: its tab, its block and the process the app reports for that block. A session
// with no reply yet has nothing to resume. other is a process that does not count, as the one just ended
async function agentUp(h, run, other) {
    let last = null;
    const up = await until(async () => {
        const [tabId] = tabsOf(await getRun(h, run));
        if (!tabId) return null;
        const { blockId, rows } = await processesOf(h, tabId);
        const transcript = await agentPage(
            h,
            `return globalStore.get(agentsModel().agentsAtom).find((a) => a.id === ${JSON.stringify(tabId)})?.transcriptPath ?? "";`
        );
        last = { tabId, blockId, pid: rows[0]?.pid ?? 0, transcript };
        const replied = transcript !== "" && existsSync(transcript) && readFileSync(transcript, "utf8").includes('"type":"assistant"');
        return last.pid && last.pid !== other && rows.some((r) => r.tag === "agent") && replied ? last : null;
    }, UP_MS);
    if (up == null) throw new Error(`the agent of the ${run.what} run did not come up: ${JSON.stringify(last)}`);
    return up;
}

const isAlive = (pid) => {
    try {
        process.kill(pid, 0);
        return true;
    } catch {
        return false;
    }
};

// ends an agent the scenario started, its wrapper and the command it waits on with it. taskkill fails when part of the
// tree ends before it gets there, so whether the process is gone decides
async function endProcess(pid) {
    let why = "";
    try {
        if (process.platform === "win32") execFileSync("taskkill", ["/PID", String(pid), "/T", "/F"], { stdio: "pipe" });
        else process.kill(pid, "SIGKILL");
    } catch (e) {
        why = String(e?.stderr || e?.message);
    }
    if (!(await until(() => !isAlive(pid), KILL_MS))) throw new Error(`process ${pid} is still running: ${why}`);
}

// where a stopped run is said, in the order the steps visit: open() shows the place, and read is a page expression for
// { here, word, acts, chip } of this run there, here telling a place that says nothing from one that does not show the
// run. chip is the tile's state, "" elsewhere: the run says it stopped before the attention list makes it your turn
function places(h, run, tabId) {
    const flat = `const flat = (el) => (el?.textContent ?? "").replace(/\\s+/g, " ").trim();
        const acts = (el) => [...(el?.querySelectorAll("[data-way-back]") ?? [])].map((b) => b.dataset.wayBack);`;
    const at = (el, word) => `(() => { ${flat}
        const el = ${el};
        return { here: el != null, word: flat(${word}), acts: acts(el), chip: flat(el?.querySelector("[data-state-chip]")) };
    })()`;
    const hub = (scope, row) => `document.querySelector('${scope} [data-run-way-back="${run.id}"]')?.closest('[data-jarvis-brief-row="${row}"]')`;
    const openRun = async () => {
        await h.ev(openAddressExpr(`run:${run.id}`));
        await polishWaitFor(h, `document.querySelector('[data-workspace-run="${run.id}"]') != null`, SAYS_MS);
    };
    return {
        tree: {
            open: () => h.goto("agent"),
            read: at(`document.querySelector('[data-agent-tree] [data-tree-agent="${tabId}"]')`, `el?.querySelector("[data-tree-run-stopped]")`),
        },
        tile: {
            open: () => h.goto("cockpit"),
            read: at(
                `document.querySelector('[data-cockpit-thumb="${tabId}"]')`,
                `[...(el?.querySelectorAll("[data-lead-text]") ?? [])].find((e) => e.checkVisibility())`
            ),
        },
        hubRow: {
            open: () => h.goto("jarvis"),
            read: at(hub('[data-jarvis-brief-region="sessions"]', "session"), `el?.querySelector("[data-jarvis-run-state]")`),
        },
        tray: {
            open: () => openWaitingTray(h),
            read: at(hub("[data-jarvis-waiting-tray]", "queue"), `el?.querySelector("[data-jarvis-queue-title]")`),
        },
        runPage: {
            open: openRun,
            read: at(`document.querySelector('[data-workspace-run="${run.id}"]')`, `el?.querySelector("[data-workspace-run-stopped] [data-card-head]")`),
        },
    };
}

const WAY = { resume: "Resume", "relaunch-lead": "Relaunch lead" };

// visits each place until it says word with the way back offered, with a shot of each. { ok, seen }
async function saidEverywhere(h, spots, n, word, wayBack) {
    const seen = {};
    let ok = true;
    for (const [name, spot] of Object.entries(spots)) {
        await spot.open();
        const says = await until(async () => {
            const s = (seen[name] = await h.ev(spot.read));
            return s.word.toLowerCase().includes(word) && s.acts.includes(wayBack) && (name !== "tile" || s.chip === "Your turn");
        }, SAYS_MS);
        ok &&= says === true;
        // past the row's or the card's entrance
        await polishNap(600);
        await h.shot(SHOT(n, name));
    }
    return { ok, seen };
}

// visits each place until it says nothing of a stop. present names the places that still show the run; a place that
// may drop it (a live quick worker has no tile) only has to be silent
async function silentEverywhere(h, spots, present) {
    const seen = {};
    let ok = true;
    for (const [name, spot] of Object.entries(spots)) {
        await spot.open();
        const silent = await until(async () => {
            const s = (seen[name] = await h.ev(spot.read));
            return s.acts.length === 0 && !/exited|not responding/i.test(s.word) && (s.here || !present.includes(name));
        }, SAYS_MS);
        ok &&= silent === true;
    }
    return { ok, seen };
}

const clickWay = (h, scope, act) =>
    h.ev(`(() => { const b = document.querySelector('${scope} [data-way-back="${act}"]'); b?.click(); return b != null; })()`);

async function submitTasks(h, run) {
    await h.rpc("dagsubmit", { channelid: run.channelId, runid: run.id, title: `verify stopped-agents ${run.what}`, parallelism: 1, tasks: TASKS }, START_RPC);
    const { group } = await h.rpc("dagstatus", { channelid: run.channelId, runid: run.id });
    const dispatched = (group.tasks ?? []).filter((t) => t.runid).map((t) => t.id);
    if (dispatched.length) throw new Error(`the ${run.what} run dispatched ${dispatched.join(", ")}`);
}

async function quickWorkerKilled(h, ctx) {
    const run = await startRun(h, ctx, "quick", "quick");
    const first = await agentUp(h, run);
    ctx.quick = { run, tabId: first.tabId };
    const killedAt = Date.now();
    await endProcess(first.pid);
    const item = await until(() => stoppedItem(h, run), SAYS_MS);
    const listedMs = Date.now() - killedAt;
    const spots = places(h, run, first.tabId);
    const said = await saidEverywhere(h, spots, 1, "worker exited", "resume");
    const clicked = await clickWay(h, "[data-workspace-run-stopped]", "resume");
    const back = await agentUp(h, run, first.pid).catch((e) => ({ error: e.message }));
    ctx.quick.pid = back.pid;
    const silent = await silentEverywhere(h, spots, ["tree", "hubRow", "runPage"]);
    await h.shot(SHOT(1, "resumed"));
    const after = await getRun(h, run);
    return {
        ok:
            item?.text === "worker exited" &&
            item.action === WAY.resume &&
            said.ok &&
            clicked &&
            back.tabId === first.tabId &&
            after.status === "executing" &&
            (await stoppedItem(h, run)) == null &&
            silent.ok,
        detail: { item: item && { text: item.text, action: item.action }, listedMs, said: said.seen, clicked, first, back, status: after.status, silent: silent.seen },
    };
}

async function cancelStopped(h, ctx) {
    const { run, tabId, pid } = ctx.quick ?? {};
    if (!pid) return { ok: false, detail: "no resumed quick worker to stop again" };
    await endProcess(pid);
    const listed = await until(() => stoppedItem(h, run), SAYS_MS);
    const spot = places(h, run, tabId).runPage;
    await spot.open();
    const offered = await until(async () => (await h.ev(spot.read)).acts.includes("cancel"), SAYS_MS);
    const workspace = async () => (await waveService(h, "object", "GetObject", [`workspace:${ctx.ws}`])).tabids ?? [];
    const keptBefore = (await workspace()).includes(tabId);
    await h.shot(SHOT(2, "before-cancel"));
    const clicked = await clickWay(h, "[data-workspace-run-stopped]", "cancel");
    // cancelling always asks first; the button's text ends in its key hint. The run page's own head offers Cancel run
    // too, which is not the confirm
    const confirm = `[...document.querySelectorAll('[role="dialog"] button:not([data-workspace-run-cancel])')].findLast((b) => b.textContent.trim().startsWith("Cancel run"))`;
    const asked = await polishWaitFor(h, `${confirm} != null`, SAYS_MS);
    await h.ev(`${confirm}?.click()`);
    const status = await until(async () => ((await getRun(h, run)).status === "cancelled" ? "cancelled" : null), SAYS_MS);
    const itemGone = await until(async () => (await stoppedItem(h, run)) == null, SAYS_MS);
    const tabGone = await until(async () => !(await workspace()).includes(tabId), SAYS_MS);
    const cardGone = await until(async () => (await h.ev(spot.read)).acts.length === 0, SAYS_MS);
    await h.goto("agent");
    const rowGone = await polishWaitFor(h, `document.querySelector('[data-agent-tree] [data-tree-agent="${tabId}"]') == null`, SAYS_MS);
    await h.shot(SHOT(2, "cancelled"));
    return {
        ok: listed != null && offered === true && keptBefore && clicked && asked && status === "cancelled" && itemGone === true && tabGone === true && cardGone === true && rowGone,
        detail: { listed: listed?.text ?? null, offered, keptBefore, clicked, asked, status, itemGone, tabGone, cardGone, rowGone },
    };
}

async function leadKilled(h, ctx) {
    const run = await startRun(h, ctx, "lead", "orchestrator", { autonomous: false, parallelism: 1 });
    const first = await agentUp(h, run);
    await submitTasks(h, run);
    const killedAt = Date.now();
    await endProcess(first.pid);
    const item = await until(() => stoppedItem(h, run), SAYS_MS);
    const listedMs = Date.now() - killedAt;
    const said = await saidEverywhere(h, places(h, run, first.tabId), 3, "lead exited", "relaunch-lead");
    await h.goto("jarvis");
    const clicked = await clickWay(h, `[data-jarvis-brief-region="sessions"] [data-run-way-back="${run.id}"]`, "relaunch-lead");
    const lead = await until(async () => {
        const r = await getRun(h, run);
        const [tabId] = tabsOf(r);
        return tabId && tabId !== first.tabId && r.leaddown == null ? tabId : null;
    }, BACK_MS);
    const back = lead == null ? { error: "the run names no new lead" } : await agentUp(h, run, first.pid).catch((e) => ({ error: e.message }));
    const itemGone = await until(async () => (await stoppedItem(h, run)) == null, SAYS_MS);
    const silent = await silentEverywhere(h, places(h, run, lead ?? first.tabId), ["tree", "tile", "hubRow", "runPage"]);
    await h.shot(SHOT(3, "relaunched"));
    return {
        ok: item?.text === "lead exited" && item.action === WAY["relaunch-lead"] && said.ok && clicked && back.tabId === lead && itemGone === true && silent.ok,
        detail: { item: item && { text: item.text, action: item.action }, listedMs, said: said.seen, clicked, first, back, itemGone, silent: silent.seen },
    };
}

async function autonomousLeadKilled(h, ctx) {
    const run = await startRun(h, ctx, "autonomous", "orchestrator", { autonomous: true, parallelism: 1 });
    const first = await agentUp(h, run);
    await submitTasks(h, run);
    await h.goto("agent");
    await endProcess(first.pid);
    let polls = 0;
    let listed = 0;
    let returning = false;
    let backAt = 0;
    let lead = null;
    for (const end = Date.now() + BACK_MS; Date.now() < end && !(backAt && Date.now() - backAt > QUIET_MS); polls++) {
        if (await stoppedItem(h, run)) listed++;
        const r = await getRun(h, run);
        returning ||= r.leaddown?.returning === true;
        const [tabId] = tabsOf(r);
        if (!backAt && tabId && tabId !== first.tabId && r.leaddown == null) {
            lead = tabId;
            backAt = Date.now();
        }
        await polishNap(POLL_MS);
    }
    const back = lead == null ? { error: "the engine relaunched no lead" } : await agentUp(h, run, first.pid).catch((e) => ({ error: e.message }));
    if (await stoppedItem(h, run)) listed++;
    await h.shot(SHOT(4, "autonomous"));
    // nothing here asks for a relaunch, so a new lead is the engine's own. returning can come and go between two polls
    return { ok: lead != null && back.tabId === lead && listed === 0, detail: { polls, listed, returning, first, back } };
}

export const STOPPED_AGENTS_SCENARIOS = [
    {
        name: NAME,
        surface: "agent",
        async arrange(h) {
            const ctx = { runs: [] };
            const bootTab = String(await h.ev("window.TabRpcClient.routeId")).replace(/^tab:/, "");
            const wslist = await h.rpc("workspacelist", null);
            ctx.ws = (wslist.find((w) => (w.workspacedata?.tabids ?? []).includes(bootTab)) ?? wslist[0]).workspacedata.oid;
            await h.ev(`void (window.__stoppedAgentsPage = true)`);
            return ctx;
        },
        async assert(h, ctx) {
            const steps = [];
            const step = async (name, run) => {
                try {
                    const { ok, detail } = await run(h, ctx);
                    steps.push({ step: name, ok, detail: JSON.stringify(detail) });
                } catch (e) {
                    steps.push({ step: name, ok: false, detail: String(e?.message ?? e) });
                }
            };
            await step(
                "quick worker killed: the tree row, Cockpit tile (on your turn), Hub row, Waiting tray and run page each say worker exited and offer Resume; Resume on the run page brings it back in its tab, and all five clear",
                quickWorkerKilled
            );
            await step("cancel a stopped run: Cancel run on the run page asks, and confirming ends it, its item goes and its kept tab closes", cancelStopped);
            await step(
                "lead killed: an Ask me run's five places say lead exited and offer Relaunch lead; from Hub's row it starts a new lead, the item goes and all five clear",
                leadKilled
            );
            await step("autonomous lead killed: the engine relaunches it, and no poll of the attention list held a run-stopped item for it", autonomousLeadKilled);
            const kept = await h.ev(`window.__stoppedAgentsPage === true`);
            steps.push({ step: "the page was never reloaded", ok: kept, detail: String(kept) });
            return steps;
        },
        async teardown(h, ctx) {
            const failed = [];
            const step = async (what, fn) => {
                try {
                    await fn();
                } catch (e) {
                    failed.push(`${what}: ${e?.message ?? e}`);
                }
            };
            for (const run of ctx.runs) {
                if (run.id) {
                    await step(`cancel the ${run.what} run`, async () => {
                        const r = await getRun(h, run);
                        if (r.status === "cancelled") return;
                        const [tabId] = tabsOf(r);
                        const rows = tabId ? (await processesOf(h, tabId)).rows : [];
                        await h.rpc("cancelrun", { channelid: run.channelId, runid: run.id }, START_RPC);
                        // a cancel stops the agent, but the command it waits on can outlive it and hold the repo
                        for (const { pid } of rows) if (isAlive(pid)) await endProcess(pid);
                    });
                }
                if (run.channelId) await step(`delete the ${run.what} channel`, () => h.rpc("deletechannel", { channelid: run.channelId }));
                // the agent's shell can hold its cwd for a moment after the cancel
                await step(`remove ${run.cwd}`, () => rmSync(run.cwd, { recursive: true, force: true, maxRetries: 20, retryDelay: 500 }));
            }
            if (failed.length) throw new Error(failed.join("; "));
        },
    },
];
