// Agent scenario `agent-workers`: agents started by another agent nest under it in the Agent tree. A parent with a
// working worker, a stopped worker and a done worker whose block carries a worktree commit stamp, and the stopped
// worker's own stopped worker one level further down. The
// roster is a page fixture over real tabs with no controller (a fake block id would fail its terminal's resync and
// read "failed to start"), each worker tab carrying agent:parenttab as the backend stamps it. The stopped worker's
// transcript lives in a temp dir teardown removes.
// Then a run's dead task workers, on a held run no engine tick dispatches: one whose tab stays, one whose tab is gone
// and one its task moved on from. Their two processes are one-line node scripts that exit by themselves.
// Last, the task's verbs by its state: Skip asks first, a blocked merge continues as a merge, and a skipped task's
// worker box in the run's DAG says it was skipped.

import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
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
    userText,
    writeTranscript,
} from "./agent-page-fixtures.mjs";
import { dagPeekCard, dagPeekOpen, dagPeekTaskSel, rvCloseDag, rvOpenDag } from "./scenarios-runs.mjs";
import { arrangeHeldRun, fstWriteRun, heldStandIn, polishWaitFor, seedHeldRun, teardownHeldRuns } from "./scenarios-shared.mjs";

const NAME = "agent-workers";
const SHOT = (n, what) => `cdp-shots/${NAME}-${n}-${what}.png`;
const PROJECT = "waveterm";
const PARENT = "workers parent";
const WORKING = "worker working";
const STOPPED = "worker stopped";
const GRAND = "worker of worker";
const COMMITTED = "worker committed";
const BRANCH = "feat/verify-worker-branch";
const BRANCH_TITLE = `Done, committed on ${BRANCH}`;
const ANSWER = "The tree nests every worker under the agent that started it.";
const LOAD_WAIT_MS = 10_000;

const HEADER_PILL = `document.querySelector("[data-agent-header] [data-agent-state-pill]")`;
const flatOf = (expr) => `((${expr})?.textContent ?? "").replace(/\\s+/g, " ").trim()`;

// the color a CSS value resolves to, as the browser computes it
const colorOf = (cssValue) => `(() => {
    const probe = document.createElement("span");
    probe.style.color = ${JSON.stringify(cssValue)};
    document.body.appendChild(probe);
    const c = getComputedStyle(probe).color;
    probe.remove();
    return c;
})()`;

// the fixture rows in the tree's order, each with its leading padding and the state word it shows
const treeRows = (ids) => `(() => {
    const ids = ${JSON.stringify(ids)};
    const muted = ${colorOf("var(--color-muted)")};
    return [...document.querySelectorAll("[data-agent-tree] [data-tree-agent]")]
        .filter((el) => ids.includes(el.getAttribute("data-tree-agent")))
        .map((el) => {
            const stopped = el.querySelector("[data-tree-stopped]");
            return {
                id: el.getAttribute("data-tree-agent"),
                pad: parseFloat(getComputedStyle(el).paddingLeft),
                stopped: stopped?.textContent.trim() ?? null,
                stoppedMuted: stopped ? getComputedStyle(stopped).color === muted : null,
            };
        });
})()`;

// Scenario `agent-workers-live`: a live worker, not a fixture roster row, so the stopped mark comes from the backend.
// Its block is armed on a command that exits at once; a forced resync runs it, and the worker's exit path
// disarms the block. The tree must mark it stopped with no reload, and after a reload still name it by its task.
const LIVE_NAME = "agent-workers-live";
const SHOT_LIVE = (n, what) => `cdp-shots/${LIVE_NAME}-${n}-${what}.png`;
const LIVE_PARENT = "live workers parent";
const LIVE_TASK = "Run the parser tests and report";

// the rows in the tree's order, each with its padding, its name and the stopped mark it shows
const liveRows = (ids) => `(() => {
    const ids = ${JSON.stringify(ids)};
    return [...document.querySelectorAll("[data-agent-tree] [data-tree-agent]")]
        .filter((el) => ids.includes(el.getAttribute("data-tree-agent")))
        .map((el) => ({
            id: el.getAttribute("data-tree-agent"),
            pad: parseFloat(getComputedStyle(el).paddingLeft),
            name: el.querySelector(".truncate")?.textContent.trim() ?? null,
            stopped: el.querySelector("[data-tree-stopped]")?.textContent.trim() ?? null,
        }));
})()`;

// an idle agent:status as the hook publishes it: retained, so a reloaded page still lists the agent, and with a ts past
// every earlier one or the server drops it as stale
async function publishIdle(h, ctx, blockId) {
    const ts = Math.max(Date.now(), (ctx.lastTs ?? 0) + 1);
    ctx.lastTs = ts;
    const oref = `block:${blockId}`;
    await h.rpc("eventpublish", {
        event: "agent:status",
        scopes: [oref],
        persist: 1,
        data: { oref, agent: "claude", state: "idle", ts },
    });
}

const TREE_ROW = (id) => `document.querySelector('[data-agent-tree] [data-tree-agent="${id}"]')`;
const branchMark = (scope) => `(${scope})?.querySelector('[title=${JSON.stringify(BRANCH_TITLE)}] svg.lucide-git-branch')`;
// the branch mark and the commit tick a tree row shows
const markOf = (scope) => `({
    branch: !!${branchMark(scope)},
    tick: !!(${scope})?.querySelector('[title="Done, latest work committed"]'),
})`;

const focusedView = `(() => {
    const pill = ${HEADER_PILL};
    const box = document.querySelector("[data-rendered-composer] textarea");
    return {
        pill: ${flatOf(HEADER_PILL)},
        pillMuted: pill ? getComputedStyle(pill).color === ${colorOf("var(--color-muted)")} : false,
        box: box != null,
        boxDisabled: box?.disabled ?? null,
        boxReadOnly: box?.readOnly ?? null,
        transcript: ${flatOf(`document.querySelector("[data-rendered-feed]")`)}.includes(${JSON.stringify(ANSWER)}),
    };
})()`;

// --- a killed task worker's page -------------------------------------------------------------------------------
const KILLED_TITLE = "Its process exited";
const MOVED = "This task runs in another session.";
const REFUSAL = "agent-workers refused this retry on the page";
const CATALOG_WAIT_MS = 30_000;
const DEAD_WORKER_JS = `console.log("dead worker: was editing average.py"); setTimeout(() => process.exit(1), 1500);`;
const DEAD_TASKS = [
    { id: "t-1", label: "add an average helper" },
    { id: "t-2", label: "wire the parser" },
    { id: "t-3", label: "port the retry loop" },
];

// as the engine labels a task's reviewer tab
const REVIEWER = "review t-3";
const FAILED_SEED = { state: "failed", lastfailurekind: "worker-exit-unreported", attempts: 1 };

async function arrangeDeadWorkers(h, ctx) {
    const run = await arrangeHeldRun(h, ctx, { key: "dead-workers", title: "verify dead task workers", tasks: DEAD_TASKS });
    const c = {};
    for (const name of ["t-1", "t-2", "t-3 first", "t-3 second", "t-3 review", "plan review"]) c[name] = await heldStandIn(h, run, name);
    // as the engine starts a task's reviewer (pkg/orchestrate/review.go)
    await fstWriteRun(h, c["t-3 review"], (r) => ({ ...r, review: true }));
    await seedHeldRun(h, run, {
        "t-1": { ...FAILED_SEED, runid: c["t-1"] },
        "t-2": { ...FAILED_SEED, runid: c["t-2"] },
        "t-3": { state: "reviewing", runid: c["t-3 second"], reviewrunid: c["t-3 review"] },
    });
    const script = join(ctx.dir, "dead-worker.cjs");
    writeFileSync(script, DEAD_WORKER_JS);
    const deadTab = (label, taskId) =>
        makeTab(h, ctx, {
            label,
            blockMeta: { view: "term", controller: "cmd", cmd: `node '${script}'`, "cmd:cwd": "~", "agent:taskid": taskId },
        });
    const killed = await deadTab("killed worker", "t-1");
    const replaced = await deadTab("replaced worker", "t-3");
    const lead = await makeTab(h, ctx, { label: "dead workers lead", blockMeta: { view: "term", controller: null } });
    const reviewer = await makeTab(h, ctx, { label: REVIEWER, blockMeta: { view: "term", controller: null } });
    const agent = (made, name, runId) => ({
        id: made.tabId,
        blockId: made.blockId,
        name,
        project: PROJECT,
        task: name,
        agent: "claude",
        model: "opus",
        state: "idle",
        idleSince: Date.now(),
        runId,
    });
    ctx.dead = {
        run,
        killedId: killed.tabId,
        killedRunId: c["t-1"],
        replacedId: replaced.tabId,
        leadId: lead.tabId,
        reviewerId: reviewer.tabId,
        endedId: `ended:${run.runId}:t-2`,
        endedRunId: c["t-2"],
        planReviewerRunId: c["plan review"],
        endedPath: writeTranscript(ctx.dir, "killed-worker", [
            userText("wire the parser"),
            assistantText("Reading parser.py before I wire it."),
        ]),
    };
    ctx.deadRoster = [
        agent(lead, "dead workers lead", run.runId),
        agent(killed, DEAD_TASKS[0].label, c["t-1"]),
        agent(replaced, DEAD_TASKS[2].label, c["t-3 first"]),
        agent(reviewer, REVIEWER, c["t-3 review"]),
    ];
}

// the app's own RpcApi answers a task's action on the page and keeps what it was sent, so no action reaches the
// engine: refusal refuses each one, null accepts it
const answerActions = (h, refusal) =>
    agentPage(
        h,
        `const { RpcApi } = await mod("app/store/wshclientapi.ts");
        const refusal = ${JSON.stringify(refusal)};
        window.__deadWorkerCalls = [];
        RpcApi.DagActionCommand = async (_client, data) => {
            window.__deadWorkerCalls.push(data);
            if (refusal) throw new Error(refusal);
        };
        return true;`
    );
// the stub is an own property over the class's method, so deleting it restores the method
const restoreActions = (h) =>
    agentPage(h, `const { RpcApi } = await mod("app/store/wshclientapi.ts"); delete RpcApi.DagActionCommand; return true;`);

// the two views a dead worker's page is, with what each says and offers
const NO_TRANSCRIPT = `document.querySelector('[data-agent-center] [data-rendered-empty="no-transcript"]')`;
const VERBS = `document.querySelector("[data-agent-center] [data-task-verbs]")`;
const VERB = (action) => `${VERBS}?.querySelector('[data-dag-peek-action="${action}"]')`;
const deadPage = `(() => {
    const flat = (el) => (el?.textContent ?? "").replace(/\\s+/g, " ").trim();
    const el = ${NO_TRANSCRIPT};
    const verbs = ${VERBS};
    return {
        phase: el?.getAttribute("data-no-transcript-phase") ?? null,
        title: flat(el?.querySelector("[data-no-transcript-title]")),
        exit: flat(el?.querySelector("[data-no-transcript-exit]")),
        after: flat(el?.querySelector("[data-no-transcript-after]")),
        moved: flat(el?.querySelector("[data-no-transcript-moved]")),
        restart: el?.querySelector("[data-no-transcript-restart]") != null,
        center: flat(document.querySelector("[data-agent-center]")),
        verbs: flat(verbs),
        actions: [...(verbs?.querySelectorAll("[data-dag-peek-action]") ?? [])].map((b) => b.textContent.trim()),
        alert: flat(verbs?.querySelector('[role="alert"]')),
        calls: window.__deadWorkerCalls ?? null,
    };
})()`;
const FAILED_ACTIONS = ["Retry", "Skip", "Escalate…"];
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const SKIP_CONFIRM = `[...document.querySelectorAll('[role="dialog"]')].find((d) => d.textContent.includes("Skip t-1?"))`;
const SKIP_CANCEL = `[...(${SKIP_CONFIRM}?.querySelectorAll("button") ?? [])].find((b) => b.innerText.trim().startsWith("Cancel"))`;

async function deadWorkerSteps(h, ctx, rec) {
    const { run, killedId, killedRunId, replacedId, leadId, reviewerId, endedId, endedRunId, endedPath, planReviewerRunId } = ctx.dead;
    const sent = (taskid, action, extra = {}) => ({ channelid: run.channelId, runid: run.runId, taskid, action, ...extra });
    await setRoster(h, ctx.deadRoster);
    await agentPage(
        h,
        `const L = await mod("app/view/agents/runlineagestore.ts");
        globalStore.set(L.runTranscriptPathsAtom, (p) => ({ ...p, ${JSON.stringify(endedRunId)}: ${JSON.stringify(endedPath)} }));
        return true;`
    );
    await answerActions(h, null);

    // the page an agent's header heads: its name, and its pill and dot with the color each reads as
    const headed = `(() => {
        const flat = (el) => (el?.textContent ?? "").replace(/\\s+/g, " ").trim();
        const hd = document.querySelector("[data-agent-header]");
        const error = ${colorOf("var(--color-error)")};
        const pill = hd?.querySelector("[data-agent-state-pill]");
        return {
            name: flat(hd?.querySelector("[data-agent-title-row] > span")),
            pill: flat(pill),
            pillError: pill != null && getComputedStyle(pill).color === error,
            dotError: hd?.firstElementChild != null && getComputedStyle(hd.firstElementChild).backgroundColor === error,
            startError: hd?.querySelector("[data-agent-start-error]") != null,
            box: document.querySelector("[data-rendered-composer] textarea")?.placeholder ?? null,
        };
    })()`;
    await focusAgent(h, endedId);
    await polishWaitFor(h, `(${headed}).pill === "failed"`, LOAD_WAIT_MS);
    await agentPage(h, `await nap(400); return true;`); // the pill's color fades over 140ms
    const failedWorker = await h.ev(headed);
    await h.shot(SHOT(10, "failed-ended"));
    rec(
        "10. a failed task's ended worker: its pill reads failed and its dot is red, with no start error under its name",
        failedWorker.pill === "failed" && failedWorker.pillError && failedWorker.dotError && !failedWorker.startError,
        JSON.stringify(failedWorker)
    );
    await focusAgent(h, reviewerId);
    await polishWaitFor(h, `(${headed}).name.startsWith("Review of") && (${headed}).box != null`, LOAD_WAIT_MS);
    const reviewer = await h.ev(headed);
    await h.shot(SHOT(11, "reviewer"));
    rec(
        "11. a task's reviewer: its page is headed as the task's review, and its message box names the session",
        reviewer.name === `Review of t-3 · ${DEAD_TASKS[2].label}` && reviewer.box?.includes(REVIEWER),
        JSON.stringify(reviewer)
    );

    await focusAgent(h, killedId);
    await polishWaitFor(h, `(${deadPage}).phase === "exited" && (${deadPage}).after !== ""`, LOAD_WAIT_MS);
    await polishWaitFor(h, `${VERB("retry")} != null`, 3000);
    const tab = await h.ev(deadPage);
    await h.shot(SHOT(4, "killed-tab"));
    await h.ev(`${VERB("retry")}?.click()`);
    await polishWaitFor(h, `(window.__deadWorkerCalls ?? []).length > 0`, 3000);
    const tabSent = await h.ev("window.__deadWorkerCalls");

    await answerActions(h, null);
    await focusAgent(h, endedId);
    await polishWaitFor(h, `(${deadPage}).center.includes("Reading parser.py")`, LOAD_WAIT_MS);
    const ended = await h.ev(deadPage);
    await h.shot(SHOT(5, "killed-ended"));
    await h.ev(`${VERB("retry")}?.click()`);
    await polishWaitFor(h, `(window.__deadWorkerCalls ?? []).length > 0`, 3000);
    const endedSent = await h.ev("window.__deadWorkerCalls");
    rec(
        "6. killed task worker: both its kept tab and its ended transcript offer Retry, Skip and Escalate and no Restart, say its process exited, and Retry sends the task's retry; the kept tab shows exit 1 and its run time",
        tab.title === KILLED_TITLE &&
            tab.exit === "exit 1" &&
            /^after (<1s|\d+s)$/.test(tab.after) &&
            same(tab.actions, FAILED_ACTIONS) &&
            !tab.restart &&
            !tab.center.includes("Restart Claude") &&
            same(tabSent, [sent("t-1", "retry")]) &&
            same(ended.actions, FAILED_ACTIONS) &&
            ended.center.includes(KILLED_TITLE) &&
            same(endedSent, [sent("t-2", "retry")]),
        JSON.stringify({ tab, tabSent, ended, endedSent })
    );

    await answerActions(h, REFUSAL);
    await h.ev(`${VERB("retry")}?.click()`);
    await polishWaitFor(h, `(${deadPage}).alert !== ""`, 3000);
    const refusedEnded = await h.ev(deadPage);
    await focusAgent(h, killedId);
    await polishWaitFor(h, `${VERB("retry")} != null && (${deadPage}).title !== ""`, 3000);
    await h.ev(`${VERB("retry")}?.click()`);
    await polishWaitFor(h, `(${deadPage}).alert !== ""`, 3000);
    const refusedTab = await h.ev(deadPage);
    await h.shot(SHOT(6, "refused"));
    rec(
        "7. refused action: a Retry the engine refuses shows its reason on either page, which keeps its actions",
        refusedEnded.alert === `retry t-2 failed: ${REFUSAL}` &&
            same(refusedEnded.actions, FAILED_ACTIONS) &&
            refusedTab.alert === `retry t-1 failed: ${REFUSAL}` &&
            same(refusedTab.actions, FAILED_ACTIONS),
        JSON.stringify({ refusedEnded, refusedTab })
    );

    await answerActions(h, null);
    const ESC = `${VERBS}?.querySelector("[data-dag-peek-escalate]")`;
    const requeue = `[...(${ESC}?.querySelectorAll("button") ?? [])].find((b) => b.textContent.trim() === "Re-queue on model")`;
    const OPTION = `[...document.querySelectorAll('[data-testid^="route-option-"]')].find((o) => !/-(inherit|extra)$/.test(o.getAttribute("data-testid")) && !o.hasAttribute("data-refused"))`;
    await h.ev(`${VERB("escalate")}?.click()`);
    const panel = await polishWaitFor(h, `!!${ESC}`, 3000);
    await h.ev(`${ESC}?.querySelector('[data-testid="route-picker"]')?.click()`);
    // a fresh app loads the model catalog on the picker's first open
    const listed = await polishWaitFor(h, `!!${OPTION}`, CATALOG_WAIT_MS);
    const option = await h.ev(`(() => { const o = ${OPTION}; const id = o?.getAttribute("data-testid") ?? null; o?.click(); return id; })()`);
    await polishWaitFor(h, `${requeue}?.disabled === false`, 3000);
    await h.shot(SHOT(7, "escalate"));
    await h.ev(`${requeue}?.click()`);
    await polishWaitFor(h, `(window.__deadWorkerCalls ?? []).length > 0`, 3000);
    const escalated = await h.ev("window.__deadWorkerCalls");
    const closed = await polishWaitFor(h, `!${ESC}`, 3000);
    const call = escalated?.[0] ?? {};
    rec(
        "8. escalate from the worker's page: Escalate opens the route picker, and Re-queue on model sends the picked route for the task",
        panel &&
            listed &&
            escalated?.length === 1 &&
            same(call, sent("t-1", "escalate", { runtime: call.runtime, model: call.model })) &&
            option === `route-option-${call.runtime}-${call.model || "default"}` &&
            closed,
        JSON.stringify({ panel, listed, option, escalated, closed })
    );

    await answerActions(h, null);
    await h.ev(`${VERB("skip")}?.click()`);
    const asked = await polishWaitFor(h, `!!${SKIP_CONFIRM}`, 3000);
    await h.shot(SHOT(13, "skip-confirm"));
    await h.ev(`${SKIP_CANCEL}?.click()`);
    const dismissed = await polishWaitFor(h, `!${SKIP_CONFIRM}`, 3000);
    const skipSent = await h.ev("window.__deadWorkerCalls");
    rec(
        "13. Skip on a killed task's verbs asks first, naming the task; its Cancel closes the ask and sends nothing",
        asked && dismissed && same(skipSent, []),
        JSON.stringify({ asked, dismissed, skipSent })
    );

    await seedHeldRun(h, run, { "t-1": { state: "blocked-merge", runid: killedRunId } });
    await polishWaitFor(h, `${VERB("resolve")} != null`, LOAD_WAIT_MS);
    const resolve = await h.ev(`(() => {
        const b = ${VERB("resolve")};
        return { label: b?.textContent.trim() ?? null, title: b?.title ?? "", actions: (${deadPage}).actions };
    })()`);
    await h.shot(SHOT(14, "continue-merge"));
    rec(
        "14. a task in blocked-merge: its worker's page offers Continue merge, titled to git add the resolution first",
        resolve.label === "Continue merge" && resolve.title.includes("git add"),
        JSON.stringify(resolve)
    );
    await seedHeldRun(h, run, { "t-1": { ...FAILED_SEED, runid: killedRunId } });

    await focusAgent(h, replacedId);
    await polishWaitFor(h, `(${deadPage}).phase === "exited" && (${deadPage}).after !== ""`, LOAD_WAIT_MS);
    const replaced = await h.ev(deadPage);
    await h.shot(SHOT(8, "replaced"));
    // the retries land: t-1 waits for a new worker, and t-2 already has one
    await focusAgent(h, killedId);
    await polishWaitFor(h, `${VERB("retry")} != null`, 3000);
    await seedHeldRun(h, run, { "t-1": { state: "pending", runid: "" } });
    await polishWaitFor(h, `(${deadPage}).moved !== "" && ${VERBS} == null`, LOAD_WAIT_MS);
    const requeued = await h.ev(deadPage);
    await h.shot(SHOT(9, "requeued"));
    await focusAgent(h, endedId);
    await polishWaitFor(h, `${VERB("retry")} != null`, 3000);
    await seedHeldRun(h, run, { "t-2": { state: "pending", runid: "" } });
    await polishWaitFor(h, `${VERBS} == null`, LOAD_WAIT_MS);
    const landedOn = await agentPage(
        h,
        `const model = agentsModel();
        await until(() => globalStore.get(model.focusIdAtom) !== ${JSON.stringify(endedId)}, 3000);
        return globalStore.get(model.focusIdAtom);`
    );
    const quiet = (p) => p.title === KILLED_TITLE && p.moved === MOVED && p.actions.length === 0 && !p.restart;
    rec(
        "9. replaced task worker: a worker its task moved on from, and one whose task is requeued while its page shows, offer no action and say the task runs in another session; a requeued task's ended page gives way to its run's lead",
        quiet(replaced) && quiet(requeued) && landedOn === leadId,
        JSON.stringify({ replaced, requeued, landedOn, leadId })
    );

    // after the worker pages, since the review adds a stage to the run's tree: a plan reviewer whose verdict failed,
    // its tab gone as the engine leaves it
    await seedHeldRun(h, run, {}, {
        planreview: { state: "failed", round: 1, reviewers: [{ lens: "full", state: "failed", runid: planReviewerRunId }] },
    });
    await focusAgent(h, `ended:${run.runId}:review:${planReviewerRunId}`);
    const reviewFailed = `(() => { const s = ${headed}; return s.pill === "failed" && s.pillError && s.dotError; })()`;
    await polishWaitFor(h, reviewFailed, LOAD_WAIT_MS);
    const failedReviewer = await h.ev(headed);
    await h.shot(SHOT(12, "failed-plan-reviewer"));
    rec(
        "12. a plan reviewer whose verdict failed: its ended page's pill reads failed and its dot is red, as the review's fold reads it",
        failedReviewer.pill === "failed" && failedReviewer.pillError && failedReviewer.dotError,
        JSON.stringify(failedReviewer)
    );

    await seedHeldRun(h, run, { "t-2": { state: "skipped", runid: "" } });
    const dagOpen = await rvOpenDag(h, run.runId);
    const t2 = dagPeekTaskSel("t-2");
    const peekOpen = dagOpen && (await dagPeekOpen(h, t2, "t-2"));
    const SESSION = `(${dagPeekCard(t2)}?.querySelector('[data-dag-peek-session="Worker"]')?.textContent ?? "").trim()`;
    await polishWaitFor(h, `${SESSION} === "Skipped"`, LOAD_WAIT_MS);
    const session = await h.ev(SESSION);
    await h.shot(SHOT(15, "skipped-peek"));
    await rvCloseDag(h);
    rec(
        "15. a skipped task with no worker: its worker box in the run's DAG peek reads Skipped",
        peekOpen && session === "Skipped",
        JSON.stringify({ dagOpen, peekOpen, session })
    );
}

export default function (_kit) {
    return [
        {
            name: NAME,
            surface: "agent",
            async arrange(h) {
                const ctx = { dir: mkdtempSync(join(tmpdir(), "verify-agent-workers-")) };
                // a throw past this point still returns ctx, so teardown undoes whatever was already set
                try {
                    ctx.stoppedPath = writeTranscript(ctx.dir, "stopped-worker", [
                        userText("[from agent workers parent] how does the tree place workers?"),
                        assistantText(ANSWER),
                    ]);
                    await h.goto("agent");
                    // the stopped worker's tab shows its transcript in the Rendered view, with the agent box under it
                    await pinDefaultView(h, "rendered");
                    const noController = { view: "term", controller: null };
                    const parent = await makeTab(h, ctx, { label: PARENT, blockMeta: noController });
                    const working = await makeTab(h, ctx, {
                        label: WORKING,
                        blockMeta: noController,
                        tabMeta: { "agent:parenttab": parent.tabId },
                    });
                    const stopped = await makeTab(h, ctx, {
                        label: STOPPED,
                        blockMeta: noController,
                        tabMeta: { "agent:parenttab": parent.tabId },
                    });
                    const grand = await makeTab(h, ctx, {
                        label: GRAND,
                        blockMeta: noController,
                        tabMeta: { "agent:parenttab": stopped.tabId },
                    });
                    // done, with a commit this turn made in a linked worktree, as `wsh agent-hook` stamps it
                    const committed = await makeTab(h, ctx, {
                        label: COMMITTED,
                        blockMeta: {
                            ...noController,
                            "agent:lastcommitts": Date.now(),
                            "agent:lastcommitbranch": BRANCH,
                        },
                        tabMeta: { "agent:parenttab": parent.tabId },
                    });
                    ctx.ids = {
                        parent: parent.tabId,
                        working: working.tabId,
                        stopped: stopped.tabId,
                        grand: grand.tabId,
                        committed: committed.tabId,
                    };
                    const now = Date.now();
                    const agent = (made, name, extra) => ({
                        id: made.tabId,
                        blockId: made.blockId,
                        name,
                        project: PROJECT,
                        task: name,
                        agent: "claude",
                        model: "opus",
                        ...extra,
                    });
                    // the roster's order puts each worker before its parent, so the nesting is the tree's own doing
                    await setRoster(h, [
                        agent(grand, GRAND, {
                            state: "idle",
                            idleSince: now - 60_000,
                            parentTabId: stopped.tabId,
                            stopped: true,
                        }),
                        agent(working, WORKING, { state: "working", activeMs: 20_000, parentTabId: parent.tabId }),
                        agent(stopped, STOPPED, {
                            state: "idle",
                            idleSince: now - 30_000,
                            parentTabId: parent.tabId,
                            stopped: true,
                            transcriptPath: ctx.stoppedPath,
                        }),
                        agent(committed, COMMITTED, { state: "idle", idleSince: now - 5_000, parentTabId: parent.tabId }),
                        agent(parent, PARENT, { state: "idle", idleSince: now - 10_000 }),
                    ]);
                    await focusAgent(h, parent.tabId);
                    await arrangeDeadWorkers(h, ctx);
                } catch (e) {
                    ctx.arrangeError = String(e?.message ?? e);
                }
                return ctx;
            },
            async assert(h, ctx) {
                const steps = [];
                const rec = (step, ok, detail) => steps.push({ step, ok, detail });
                if (ctx.arrangeError != null) {
                    rec("arrange the fixture agents", false, ctx.arrangeError);
                    return steps;
                }
                const { parent, working, stopped, grand, committed } = ctx.ids;
                const order = [parent, working, stopped, grand];

                await polishWaitFor(h, `${treeRows(order)}.length === 4`, LOAD_WAIT_MS);
                const rows = await h.ev(treeRows(order));
                await h.shot(SHOT(1, "tree"));
                const byId = Object.fromEntries(rows.map((r) => [r.id, r]));
                const level = (id) => byId[id]?.pad;
                rec(
                    "1. the parent's working and stopped workers nest under it, and the stopped worker's own worker a level further; stopped rows read stopped, muted",
                    rows.map((r) => r.id).join() === order.join() &&
                        level(working) > level(parent) &&
                        level(stopped) === level(working) &&
                        level(grand) > level(stopped) &&
                        byId[parent].stopped == null &&
                        byId[working].stopped == null &&
                        byId[stopped].stopped === "stopped" &&
                        byId[stopped].stoppedMuted === true &&
                        byId[grand].stopped === "stopped",
                    JSON.stringify(rows)
                );

                await focusAgent(h, stopped);
                await polishWaitFor(h, `(${focusedView}).pill === "stopped" && (${focusedView}).transcript`, LOAD_WAIT_MS);
                const view = await h.ev(focusedView);
                await h.shot(SHOT(2, "stopped-focused"));
                rec(
                    "2. the stopped worker focused: its pill reads stopped in the muted tone, its transcript shows, and its agent box is enabled",
                    view.pill === "stopped" &&
                        view.pillMuted &&
                        view.transcript &&
                        view.box &&
                        view.boxDisabled === false &&
                        view.boxReadOnly === false,
                    JSON.stringify(view)
                );

                const treeMark = await polishWaitFor(h, `!!${branchMark(TREE_ROW(committed))}`, LOAD_WAIT_MS);
                const inTree = await h.ev(markOf(TREE_ROW(committed)));
                await h.shot(SHOT(3, "branch-tree"));
                rec(
                    "5. a done worker that committed in a worktree shows the branch icon titled with its branch, not the tick, on its tree row",
                    treeMark && inTree.branch && !inTree.tick,
                    JSON.stringify({ inTree })
                );

                await deadWorkerSteps(h, ctx, rec);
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
                await step("restore the task actions", () => restoreActions(h));
                await step("restore the default view", () => restoreDefaultView(h));
                await step("restore the roster", () => restoreRoster(h));
                await step("close the fixture tabs", () => closeTabs(h, ctx));
                await step("end the held run", () => teardownHeldRuns(h, ctx, NAME));
                await step("remove the fixture transcript", () => rmSync(ctx.dir, { recursive: true, force: true }));
                await step("go home", () => h.goto("cockpit"));
            },
        },
        {
            name: LIVE_NAME,
            surface: "agent",
            async arrange(h) {
                const ctx = {};
                try {
                    await h.goto("agent");
                    // the live roster, not a fixture one: the stopped mark must come from the backend's write. A row is
                    // live only with a term block that names its cwd.
                    await setRoster(h, null);
                    const parent = await makeTab(h, ctx, {
                        label: LIVE_PARENT,
                        blockMeta: { view: "term", controller: null, "cmd:cwd": tmpdir() },
                        tabMeta: { "session:project": PROJECT },
                    });
                    // armed as a worker's block is, on a command that exits at once: a forced resync runs it, and
                    // the backend's exit path for a worker disarms it. runonstart false keeps any other resync idle.
                    const worker = await makeTab(h, ctx, {
                        label: LIVE_TASK,
                        blockMeta: {
                            view: "term",
                            controller: "cmd",
                            "cmd:cwd": tmpdir(),
                            cmd: "arc-verify-no-such-binary",
                            "cmd:args": [],
                            "cmd:shell": false,
                            "cmd:runonstart": false,
                            // as a worker's: its exit must not close the tab
                            "cmd:keeponexit": true,
                        },
                        tabMeta: {
                            "session:project": PROJECT,
                            "session:label": LIVE_TASK,
                            "agent:parenttab": parent.tabId,
                        },
                    });
                    ctx.ids = { parent: parent.tabId, worker: worker.tabId };
                    ctx.workerBlock = worker.blockId;
                    await publishIdle(h, ctx, parent.blockId);
                    await publishIdle(h, ctx, worker.blockId);
                    await focusAgent(h, parent.tabId);
                } catch (e) {
                    ctx.arrangeError = String(e?.message ?? e);
                }
                return ctx;
            },
            async assert(h, ctx) {
                const steps = [];
                const rec = (step, ok, detail) => steps.push({ step, ok, detail });
                if (ctx.arrangeError != null) {
                    rec("arrange the live agents", false, ctx.arrangeError);
                    return steps;
                }
                const { parent, worker } = ctx.ids;
                const order = [parent, worker];
                const rows = () => h.ev(liveRows(order));
                const nested = (r) => r.length === 2 && r[0].id === parent && r[1].id === worker && r[1].pad > r[0].pad;

                await polishWaitFor(h, `${liveRows(order)}.length === 2`, LOAD_WAIT_MS);
                const before = await rows();
                await h.rpc("controllerresync", { tabid: worker, blockid: ctx.workerBlock, forcerestart: true });
                const shown = await polishWaitFor(h, `${liveRows(order)}[1]?.stopped === "stopped"`, LOAD_WAIT_MS);
                const after = await rows();
                await h.shot(SHOT_LIVE(1, "stopped-live"));
                rec(
                    "3. a live worker named by its task, running, reads stopped once the backend stops it, with no reload",
                    nested(before) &&
                        before[1].name === LIVE_TASK &&
                        before[1].stopped == null &&
                        shown &&
                        nested(after) &&
                        after[1].stopped === "stopped",
                    JSON.stringify({ before, after })
                );

                await h.reload();
                await h.goto("agent");
                await setRoster(h, null);
                await focusAgent(h, parent);
                await polishWaitFor(h, `${liveRows(order)}.length === 2`, LOAD_WAIT_MS);
                const reloaded = await rows();
                await h.shot(SHOT_LIVE(2, "reloaded"));
                rec(
                    "4. after a reload the stopped worker still reads its task name, not its project's, nested under its parent",
                    nested(reloaded) && reloaded[1].name === LIVE_TASK && reloaded[1].stopped === "stopped",
                    JSON.stringify(reloaded)
                );
                return steps;
            },
            async teardown(h, ctx) {
                const step = async (what, fn) => {
                    try {
                        await fn();
                    } catch (e) {
                        console.error(`${LIVE_NAME} teardown: ${what} failed: ${e?.message ?? e}`);
                    }
                };
                await step("restore the roster", () => restoreRoster(h));
                await step("close the live tabs", () => closeTabs(h, ctx));
                await step("go home", () => h.goto("cockpit"));
            },
        },
    ];
}
