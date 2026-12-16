// status-words: one word per state, the same on every surface (docs/reference/status-words.md).
//
// Steps: standing (an agent at its prompt is your turn until it is dismissed to the Cockpit's Idle line, then idle);
// one run whose plan is done and whose lead has not completed it, held in the page, on the DAG header, the transcript's
// run cards and Sessions; and the brainstorm pane's working mark.

import { agentPage, closeTabs, makeLiveAgent, publishStatus } from "./agent-page-fixtures.mjs";
import { BS_KIT } from "./scenarios-brainstorm.mjs";
import { bsFile, polishWaitFor } from "./scenarios-shared.mjs";
import { fixtureRun, fixtureSession, installRuns, installSessions, restoreSessions } from "./sessions-page-fixtures.mjs";
import { bash, clearTranscript, openFolds, showTranscript, user, waitSeam } from "./transcript-fixture.mjs";

const NAME = "status-words";
const WAIT_MS = 10_000;

// the agent's standing as a surface reads it, and where the Cockpit draws it
const readStanding = (h, id) =>
    agentPage(
        h,
        `const { standingsAtomFor } = await mod("app/view/agents/cockpitsessionstore.ts");
        const { STANDING_WORDS } = await mod("app/view/agents/statuswords.ts");
        const standing = globalStore.get(standingsAtomFor(agentsModel()))[${JSON.stringify(id)}];
        return {
            word: STANDING_WORDS[standing]?.text ?? null,
            tile: flat(document.querySelector('[data-cockpit-thumb="${id}"] [data-state-chip]')) || null,
            idleLine: document.querySelector('[data-idle-name="${id}"]') != null,
        };`
    );

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

async function standingStep(h, ctx, rec) {
    const { tabId, blockId } = ctx.idle;
    await publishStatus(h, ctx, blockId, { state: "idle", hook: "Stop" });
    await polishWaitFor(h, `(document.querySelector('[data-cockpit-thumb="${tabId}"]')?.dataset.thumbState) === "turn"`, WAIT_MS);
    const turn = await readStanding(h, tabId);
    await h.shot("cdp-shots/status-words-1-your-turn.png");
    await agentPage(
        h,
        `const { dismissSession } = await mod("app/view/agents/cockpitsessionstore.ts");
        dismissSession(${JSON.stringify(tabId)});
        return true;`
    );
    // the tile fades out as its chip comes
    await polishWaitFor(
        h,
        `document.querySelector('[data-idle-name="${tabId}"]') != null && document.querySelector('[data-cockpit-thumb="${tabId}"]') == null`,
        WAIT_MS
    );
    const dismissed = await readStanding(h, tabId);
    await h.shot("cdp-shots/status-words-1-dismissed.png");
    rec(
        "1. standing: an agent at its prompt is your turn, as its tile says, and idle once it is on the Cockpit's Idle line",
        same(turn, { word: "your turn", tile: "Your turn", idleLine: false }) &&
            same(dismissed, { word: "idle", tile: null, idleLine: true }),
        JSON.stringify({ turn, dismissed })
    );
}

const WRAPPING = "lead wrapping up";
const WIDE = 736;

// its plan done, two tasks merged and one skipped, its lead not done with it
function wrappingRun() {
    const fx = fixtureRun({
        dagStatus: "done",
        tasks: [
            { id: "t-1", state: "done", merged: true },
            { id: "t-2", state: "done", merged: true },
            { id: "t-3", state: "skipped" },
        ],
    });
    Object.assign(fx.dag, { title: "Words run", mergerequired: true, final: { state: "passed", round: 1 } });
    return fx;
}

async function dagHeaderStep(h, { dag }, rec) {
    const modal = `document.querySelector("[data-dag-modal-kind]")`;
    // the DAG modal is mounted on Hub
    await h.goto("jarvis");
    await agentPage(
        h,
        `const D = await mod("app/view/orchestrate/dagmodalstate.ts");
        D.openDagLive(${JSON.stringify(`dag:${dag.oid}`)});
        return true;`
    );
    await polishWaitFor(h, `${modal}?.querySelector('[data-dag-node="t-1"]') != null`, WAIT_MS);
    const header = await agentPage(
        h,
        `const modal = ${modal};
        const read = (sel) => flat(modal?.querySelector(sel));
        return {
            pill: read("[data-dag-status-pill]"),
            progress: read("[data-dag-progress]"),
            node: read('[data-dag-node="t-1"] [data-dag-node-word]'),
            fact: read('[data-dag-node="t-1"] [data-dag-node-fact]'),
        };`
    );
    await h.shot("cdp-shots/status-words-2-dag-header.png");
    await agentPage(
        h,
        `const D = await mod("app/view/orchestrate/dagmodalstate.ts");
        D.dispatchDagModal({ type: "close" });
        return true;`
    );
    await polishWaitFor(h, `${modal} == null`, WAIT_MS);
    rec(
        "2. DAG header: the run reads lead wrapping up, its settled tasks count and a merged task reads merged",
        same(header, { pill: WRAPPING, progress: "3/3 tasks · 1 skipped", node: "t-1 · merged", fact: "" }),
        JSON.stringify(header)
    );
}

async function runCardStep(h, { run, dag }, rec) {
    if (!(await waitSeam(h))) {
        rec("3. transcript: the run's cards", false, "no transcript fixture seam");
        return;
    }
    const t0 = Date.now() - 60_000;
    // what the start call printed: the run as it was then
    const started = { ...run, status: "planning", dagoref: "" };
    const entries = [
        user("build it", t0),
        bash({ command: "wsh runs start 'Fixture run' --json", output: JSON.stringify(started), ts: t0 + 1_000, durationMs: 400 }),
        bash({
            command: `wsh runs show ${run.oid} --json`,
            output: JSON.stringify({ channelid: run.channeloid, run, dag: { group: dag } }),
            ts: t0 + 2_000,
            durationMs: 400,
        }),
    ];
    // the start card loads the run by id, and a held object's load never settles
    await agentPage(
        h,
        `for (const oref of ${JSON.stringify([`run:${run.oid}`, `dag:${dag.oid}`])}) WOS.getWaveObjectValue(oref).pendingPromise = null;
        return true;`
    );
    await showTranscript(h, { entries, width: WIDE });
    await openFolds(h);
    await agentPage(
        h,
        `[...document.querySelectorAll('[data-step] button[aria-expanded="false"]')]
            .filter((b) => b.closest("[data-step]").textContent.includes("runs show"))
            .forEach((b) => b.click());
        return true;`
    );
    const started3 = `document.querySelector('[data-wsh-card="runs-start"]')`;
    const shown3 = `document.querySelector('[data-wsh-view="runs-show"]')`;
    await polishWaitFor(h, `(${started3}?.textContent ?? "").includes("${WRAPPING}") && (${shown3}?.textContent ?? "").includes("${WRAPPING}")`, WAIT_MS);
    const cards = await agentPage(h, `return { started: flat(${started3}), shown: flat(${shown3}) };`);
    await h.shot("cdp-shots/status-words-3-run-cards.png");
    await clearTranscript(h);
    rec(
        "3. transcript: the run's start card and its view read lead wrapping up, the view with its settled tasks",
        cards.started.includes(WRAPPING) && cards.shown.includes(WRAPPING) && cards.shown.includes("3 of 3"),
        JSON.stringify(cards)
    );
}

async function sessionsHeadStep(h, { run }, rec) {
    const lead = fixtureSession({ runid: run.oid, channelid: run.channeloid, role: "lead", task: "Words run lead" });
    await installSessions(h, [lead]);
    await h.goto("sessions");
    const key = `run:${run.oid}`;
    await agentPage(
        h,
        `const model = agentsModel();
        globalStore.set(model.projectFilterAtom, "all");
        globalStore.set(model.sessionsQueryAtom, "");
        globalStore.set(model.sessionsStatusFilterAtom, "all");
        globalStore.set(model.sessionsSelAtom, ${JSON.stringify(key)});
        return true;`
    );
    const card = `document.querySelector('[data-session-row="${key}"]')`;
    const head = `[...document.querySelectorAll("h2")].find((e) => e.textContent.trim() === "Words run")?.parentElement`;
    await polishWaitFor(h, `${card} != null && ${head} != null`, WAIT_MS);
    const heads = await agentPage(
        h,
        `return {
            card: flat(${card}?.querySelector("button > span:first-child")?.lastElementChild),
            detail: flat(${head}?.lastElementChild),
            count: flat(${card}).includes("3/3 tasks"),
        };`
    );
    await h.shot("cdp-shots/status-words-4-sessions-head.png");
    rec(
        "4. Sessions: the run's card and its head read lead wrapping up, with how long ago, and the same count",
        heads.card.startsWith(`${WRAPPING} · `) && heads.detail.startsWith(`${WRAPPING} · `) && heads.count,
        JSON.stringify(heads)
    );
}

async function brainstormMarkStep(h, ctx, rec) {
    const step = "5. brainstorm: the pane's working mark draws in the working color";
    ctx.bs = await BS_KIT.bsArrangeAgent(h, "words-working", bsFile({ title: "Words brainstorm", working: "Reading the code" }));
    const missing = await BS_KIT.bsShowFile(h, ctx.bs);
    if (missing != null) {
        rec(step, false, missing);
        return;
    }
    const mark = `document.querySelector("[data-brainstorm-working] .pulse-dot")`;
    await polishWaitFor(h, `${mark} != null`, WAIT_MS);
    const colors = await agentPage(
        h,
        `const dot = ${mark};
        const probe = document.body.appendChild(document.createElement("span"));
        probe.style.color = "var(--color-working)";
        const working = getComputedStyle(probe).color;
        probe.remove();
        return { working, mark: dot && getComputedStyle(dot).backgroundColor, word: dot && getComputedStyle(dot.parentElement).color };`
    );
    await h.shot("cdp-shots/status-words-5-brainstorm-working.png");
    rec(step, colors.mark === colors.working && colors.word === colors.working, JSON.stringify(colors));
}

export const STATUS_WORDS_SCENARIOS = [
    {
        name: NAME,
        surface: "cockpit",
        async arrange(h) {
            const ctx = { tabIds: [] };
            try {
                ctx.idle = await makeLiveAgent(h, ctx, `words-idle-${Date.now().toString(36)}`);
                await h.goto("cockpit");
                // seen at work first: a session idle at first sight starts on the Idle line
                const drawn = await polishWaitFor(
                    h,
                    `(document.querySelector('[data-cockpit-thumb="${ctx.idle.tabId}"]')?.dataset.thumbState) === "working"`,
                    WAIT_MS
                );
                if (!drawn) throw new Error("the Cockpit draws no tile for the fixture agent");
            } catch (e) {
                ctx.arrangeError = String(e?.message ?? e);
            }
            return ctx;
        },
        async assert(h, ctx) {
            const steps = [];
            const rec = (step, ok, detail) => steps.push({ step, ok, detail });
            if (ctx.arrangeError != null) {
                rec("arrange the fixture", false, ctx.arrangeError);
                return steps;
            }
            await standingStep(h, ctx, rec);
            const wrapping = wrappingRun();
            await installRuns(h, [wrapping]);
            await dagHeaderStep(h, wrapping, rec);
            await runCardStep(h, wrapping, rec);
            await sessionsHeadStep(h, wrapping, rec);
            await brainstormMarkStep(h, ctx, rec);
            return steps;
        },
        async teardown(h, ctx) {
            await agentPage(
                h,
                `const D = await mod("app/view/orchestrate/dagmodalstate.ts");
                D.dispatchDagModal({ type: "close" });
                globalStore.set(agentsModel().sessionsSelAtom, "all");
                return true;`
            );
            await clearTranscript(h);
            await restoreSessions(h);
            if (ctx.bs) await BS_KIT.bsTeardownAgent(h, ctx.bs, NAME);
            await closeTabs(h, ctx);
        },
    },
];
