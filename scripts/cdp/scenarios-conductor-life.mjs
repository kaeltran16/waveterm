// conductor-life: a conductor closed, replaced, reopened, stopped and continued on the real engine (docs/superpowers/
// plans/2026-12-16-conductor-close-stop.md, task 11). Real tabs, the real store, pkg/conductor and pkg/agentworker, and
// no RPC caught: what the app does is what a user's does. Only the agents are stand-ins, when final-verify.mjs runs with
// --stub-claude (fixtures/stub-claude); without it they are the real claude, so every message below is a plain
// instruction a model can follow.
//
// What an agent received and answered is read from its transcript, as Arc reads it. A start the gate refuses for CPU or
// memory is tried again until the step's deadline: by the step where the press was its own, by Arc's minute tick where
// Arc opens the conductor.
//
// Steps, each after the one before it: auto, close-dialog, closed, answered, reopened, unblocked, stopped, finished,
// continued. A step that fails leaves the rest unreached.

import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { focusAgent } from "./agent-page-fixtures.mjs";
import { makeNamedProject } from "./named-project-fixture.mjs";
import { fstGitInit } from "./scenarios-runs.mjs";
import { initiativeTabOf, lookEval, openInitiativeTab, polishNap, REPLY_LIB, waveService } from "./scenarios-shared.mjs";

const NAME = "conductor-life";
const TITLE = "Drill: close, stop and continue";
const PARKED_CHUNK = "Pick the wording";
const WORKER = "Hold for the signal file";
const WORKER_ANSWER = "The signal said 42.";
const PARKED_FOR = "Should the notice be short or long?";
const USER_ANSWER = "Short, one line.";
const NEXT = "Check the wording once more";
const SUMMARY = "The drill ran to its end";

const POLL_MS = 500;
// a page reaction to a press, or an RPC's
const UI_MS = 20_000;
// Hub's first load reads every run, transcript and vault file: at 99% CPU it still showed its placeholders after 20 s
const HUB_LOAD_MS = 90_000;
// one turn of an agent: the stand-in's takes seconds, a model's a minute or two
const TURN_MS = 240_000;
// a start: past the minute tick that retries it, with room for a busy machine to free CPU or memory
const START_MS = 480_000;
// under attach.mjs's bound on one CDP command
const RPC_MS = 25_000;
// how long a press that starts a session gets before its refusal is looked for and it is pressed again
const PRESS_MS = 20_000;
const GATE_RETRY_MS = 10_000;
// longer than a tab's or a pane's entrance, so a picture does not catch one halfway
const SETTLE_MS = 900;

const GATE_REFUSED = /cpu is busy|memory is short/;
const SCRATCH_RM = { recursive: true, force: true, maxRetries: 20, retryDelay: 500 };

// what the conductor is told at its start, so a model runs the drill and no kickoff
const GOAL = [
    "This is a drill of Arc itself, with no real work to plan.",
    "Do exactly what the user's messages say, and nothing else: ask nothing, write no files, start no runs and no workers of your own, and change the initiative only when a message says so.",
    "When a line says a worker finished, read its answer as the line says.",
    "Answer every other line Arc sends, such as one starting with `initiative:` or `brainstorm:`, with one word and end your turn.",
].join(" ");

const slash = (path) => path.replace(/\\/g, "/");

const workerBrief = (signal) => `${WORKER}

Wait until the file \`${signal}\` exists: check for it once a second in one Bash loop. It holds one line.
Then answer with that line alone and end your turn.
`;

// a message the user types to the conductor: the commands to run, then the words its answer holds
const runThis = (command, answer) =>
    `Run this one command with your Bash tool, from this folder, exactly as written:

\`\`\`bash
${command}
\`\`\`

Run nothing else. Then answer with exactly \`${answer}\` and end your turn.`;

// polls fn until it gives something truthy; null past ms
async function poll(fn, ms, every = POLL_MS) {
    for (const end = Date.now() + ms; ; await polishNap(every)) {
        const got = await fn();
        if (got) return got;
        if (Date.now() >= end) return null;
    }
}

// poll, with what was waited for in the error, and what was last seen when seen says it
async function need(what, fn, ms, seen = () => "") {
    const got = await poll(fn, ms);
    if (!got) throw new Error(`${what}: not within ${ms / 1000}s ${seen()}`.trim());
    return got;
}

// --- the store, as the app's own reads see it

const effortOf = async (h, ctx) => (await h.rpc("effortget", { effortoid: ctx.oid })).effort;
const tabIdOf = (oref) => oref?.replace(/^tab:/, "") || null;
// null for a tab that is gone
const tabObj = (h, tabId) => waveService(h, "object", "GetObject", [`tab:${tabId}`]).catch(() => null);
const agentRow = async (h, tabId) => (await h.rpc("agentslist", null)).agents.find((a) => a.tabid === tabId) ?? null;

async function blockOf(h, tabId) {
    const blockId = (await tabObj(h, tabId))?.blockids?.[0];
    return blockId ? waveService(h, "object", "GetObject", [`block:${blockId}`]).catch(() => null) : null;
}

// every open tab of the initiative: its conductors and its workers
async function initiativeTabs(h, ctx) {
    const list = await h.rpc("workspacelist", null);
    const ids = list.find((w) => w.workspacedata.oid === ctx.workspaceId)?.workspacedata.tabids ?? [];
    const ref = `effort:${ctx.oid}`;
    const tabs = (await Promise.all(ids.map((id) => tabObj(h, id)))).filter(Boolean);
    return tabs.filter((t) => t.meta?.["session:conductor"] === ref || t.meta?.["agent:initiative"] === ref);
}

// --- an agent's transcript

async function transcriptOf(h, tabId) {
    const path = (await blockOf(h, tabId))?.meta?.["agent:transcriptpath"];
    if (!path) return [];
    try {
        return readFileSync(path, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l));
    } catch {
        // not written yet, or its last line is being written now
        return [];
    }
}

const blocksOf = (rec) => (Array.isArray(rec.message?.content) ? rec.message.content : []);
const answerIn = (rec) =>
    rec.type === "assistant"
        ? blocksOf(rec).filter((b) => b.type === "text").map((b) => b.text).join("\n")
        : "";
const isCall = (rec) => rec.type === "assistant" && blocksOf(rec).some((b) => b.type === "tool_use");
// what the session was handed, however it was: typed, or over its mod's stream as an attachment. A tool's result is a
// user record too, and is not
const handed = (rec, text) =>
    (rec.type === "user" || rec.type === "attachment") &&
    !blocksOf(rec).some((b) => b.type === "tool_result") &&
    JSON.stringify(rec).includes(JSON.stringify(text).slice(1, -1));

// the turn a text opened in the agent's session once that turn is over and the agent is at its prompt, as the records
// from the text on; null before that
async function turnOn(h, tabId, text) {
    const records = await transcriptOf(h, tabId);
    const at = records.findLastIndex((r) => handed(r, text));
    if (at < 0) return null;
    const turn = records.slice(at);
    const answered = turn.findLastIndex((r) => answerIn(r) !== "");
    if (answered < 0 || answered < turn.findLastIndex(isCall)) return null;
    return (await agentRow(h, tabId))?.state === "idle" ? turn : null;
}

const resultsIn = (turn) =>
    turn
        .flatMap(blocksOf)
        .filter((b) => b.type === "tool_result")
        .map((b) => (typeof b.content === "string" ? b.content : JSON.stringify(b.content)));

const lastAnswer = (turn) => turn.map(answerIn).findLast((t) => t !== "");

const atPrompt = (h, tabId) =>
    need(`the conductor ${tabId} at its prompt`, async () => (await agentRow(h, tabId))?.state === "idle", TURN_MS);

// types the message into the conductor's box, as its composer does, and waits its turn out
async function tell(h, tabId, text) {
    await atPrompt(h, tabId);
    const before = (await transcriptOf(h, tabId)).length;
    await h.rpc("agentprompt", { blockid: (await blockOf(h, tabId)).oid, text, person: true });
    // the same message may be sent twice, so only a turn opened since counts
    const opening = text.split("\n").find((l) => l.startsWith("wsh "));
    return need(
        `the conductor's turn on "${opening}"`,
        async () => {
            const turn = await turnOn(h, tabId, opening);
            return turn && (await transcriptOf(h, tabId)).length - turn.length >= before ? turn : null;
        },
        TURN_MS
    );
}

// --- the page

const BAND = `${initiativeTabOf(TITLE)}?.querySelector("[data-jarvis-autonomy-band]")`;

async function openHub(h) {
    await h.goto("jarvis");
    await need("the initiative's tab in Hub", () => openInitiativeTab(h, TITLE), HUB_LOAD_MS);
}

const bandNow = (h) =>
    lookEval(
        h,
        `const band = ${BAND};
        return band && {
            state: band.dataset.jarvisAutonomyBand,
            text: flat(band.querySelector("[data-jarvis-autonomy-band-text]")),
            controls: [...band.querySelectorAll("[data-jarvis-autonomy-control]")].map((b) => b.dataset.jarvisAutonomyControl),
            reopen: band.querySelector("[data-jarvis-autonomy-reopen]") != null,
        };`
    );

// the band once ok(band) holds, else what it last showed
async function bandWhen(h, ok, ms = UI_MS) {
    let last = null;
    const got = await poll(async () => {
        last = await bandNow(h);
        return last && ok(last);
    }, ms);
    return { ok: !!got, band: last };
}

// clicks an element of the initiative's tab once it is there and takes a press
const press = (h, selector) =>
    need(
        `${selector} to press`,
        () =>
            h.ev(`(() => {
                const el = ${initiativeTabOf(TITLE)}?.querySelector(${JSON.stringify(selector)});
                if (el == null || el.disabled) return false;
                el.click();
                return true;
            })()`),
        UI_MS
    );

// types into the answer field under container, and sends it with Enter
async function reply(h, container, text) {
    const card = `${initiativeTabOf(TITLE)}?.querySelector(${JSON.stringify(container)})`;
    await need(`the field in ${container}`, () => h.ev(`${card}?.querySelector("[data-reply-field]") != null`), UI_MS);
    await lookEval(
        h,
        `${REPLY_LIB}
        typeReply(${card}, ${JSON.stringify(text)});
        await nap(150);
        pressReply(${card}, "Enter");`
    );
}

async function showAgent(h, tabId) {
    await focusAgent(h, tabId);
    await need(
        `the tree's row of ${tabId}`,
        () => h.ev(`document.querySelector('[data-agent-tree] [data-tree-agent="${tabId}"]') != null`),
        UI_MS
    );
}

const dialogText = (h) => lookEval(h, `return flat(dialog());`);
const pressInDialog = (h, label) =>
    lookEval(
        h,
        `const b = [...(dialog()?.querySelectorAll("button") ?? [])].find((x) => flat(x).startsWith(${JSON.stringify(label)}));
        b?.click();
        return b != null;`
    );

// opens the conductor's close dialog from its row's menu, and returns what it says
async function openClose(h, tabId) {
    await showAgent(h, tabId);
    await lookEval(
        h,
        `const { globalStore } = await mod("app/store/jotaiStore.ts");
        const { contextMenuAtom, closeContextMenu } = await mod("app/store/contextmenu.ts");
        document.querySelector('[data-agent-tree] [data-tree-agent="${tabId}"]')
            .dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 60, clientY: 60 }));
        await until(() => globalStore.get(contextMenuAtom) != null, 3000);
        const item = globalStore.get(contextMenuAtom)?.items.find((i) => i.label === "Close agent");
        closeContextMenu();
        item?.click?.();`
    );
    return need("the close dialog", () => dialogText(h), UI_MS);
}

// the close dialog once it says the initiative runs on. Arc sends a conductor at its prompt lines of its own, so a dialog
// opened during such a turn says the close pauses: it is cancelled and opened again
async function openCloseAtRest(h, tabId) {
    let said = "";
    return need(
        "a close dialog that says the initiative keeps running",
        async () => {
            await atPrompt(h, tabId);
            said = await openClose(h, tabId);
            if (said.includes("The initiative keeps running")) return said;
            await pressInDialog(h, "Cancel");
            await need("the dialog gone", async () => (await dialogText(h)) === "", UI_MS);
            return null;
        },
        TURN_MS,
        () => said
    );
}

// confirms the open dialog. The confirm asks the server again, so it can come back with another outcome, and then the
// close starts over
async function confirmClose(h, tabId) {
    for (const end = Date.now() + TURN_MS; Date.now() < end; await openCloseAtRest(h, tabId)) {
        await pressInDialog(h, "Close conductor");
        const gone = await poll(async () => (await tabObj(h, tabId)) == null || (await dialogText(h)) !== "", UI_MS);
        if (gone && (await tabObj(h, tabId)) == null) return;
        await pressInDialog(h, "Cancel");
    }
    throw new Error(`the conductor's tab ${tabId} did not close`);
}

// --- the starts the scenario makes itself

// the scratch project's initiative, by the list: a create whose conductor did not start errors and leaves one behind
async function madeInitiative(h, ctx) {
    const { efforts } = await h.rpc("effortlist", { project: ctx.project.name, includearchived: true });
    return efforts?.[0]?.oref.replace(/^effort:/, "") ?? null;
}

// creates the initiative with its conductor, again from nothing while the gate refuses the conductor's start
async function startInitiative(h, ctx) {
    const create = () =>
        h.rpc(
            "effortcreate",
            {
                title: TITLE, project: ctx.project.name, chunks: [{ label: "Walk the path" }, { label: PARKED_CHUNK }],
                autonomous: true, goal: GOAL, workspaceid: ctx.workspaceId,
            },
            { timeout: RPC_MS }
        );
    let refused = "";
    ctx.oid = await need(
        "the initiative with its first conductor",
        async () => {
            const made = await madeInitiative(h, ctx);
            const a = made && (await h.rpc("effortget", { effortoid: made })).effort.autonomy;
            if (a?.conductor) return made;
            // one whose create ran out of time records its conductor once that runs
            if (a) return null;
            if (made) await h.rpc("effortdelete", { effortoid: made });
            try {
                await create();
            } catch (e) {
                refused = String(e?.message ?? e);
                if (!GATE_REFUSED.test(refused) && !/timed? ?out|EC-TIME/i.test(refused)) throw e;
                await polishNap(GATE_RETRY_MS);
            }
            return null;
        },
        START_MS,
        () => refused
    );
}

// has the conductor start its worker, again while the gate refuses
async function startWorker(h, ctx, conductor) {
    let said = "";
    const worker = await need(
        "the worker's start",
        async () => {
            const turn = await tell(h, conductor, runThis(`wsh agents start --file "${ctx.brief}"`, "Worker started."));
            said = resultsIn(turn).join("\n");
            const tab = (await initiativeTabs(h, ctx)).find((t) => t.meta["agent:initiative"]);
            if (tab) return tab;
            if (!GATE_REFUSED.test(said)) throw new Error(`the worker did not start: ${said}`);
            await polishNap(GATE_RETRY_MS);
            return null;
        },
        START_MS,
        () => said
    );
    return worker.oid;
}

// presses Reopen until a conductor is recorded, pressing again when the gate refused the start
async function reopen(h, ctx) {
    let refused = "";
    await need(
        "the reopened conductor",
        async () => {
            if ((await effortOf(h, ctx)).autonomy.conductor) return true;
            await openHub(h);
            await press(h, "[data-jarvis-autonomy-reopen]");
            const started = await poll(async () => (await effortOf(h, ctx)).autonomy.conductor, PRESS_MS);
            if (started) return true;
            refused = await lookEval(h, `return flat(document.querySelector('[data-jarvis-brief-toast="error"]'));`);
            if (refused && !GATE_REFUSED.test(refused)) throw new Error(`Reopen was refused: ${refused}`);
            return false;
        },
        START_MS,
        () => refused
    );
}

// --- the path. Each step returns what to record; a throw fails it.

const PATH = [
    {
        name: "auto: the initiative is handed off to auto, its conductor is at its prompt and the worker it started is at work",
        async run(h, ctx) {
            await startInitiative(h, ctx);
            ctx.first = tabIdOf((await effortOf(h, ctx)).autonomy.conductor);
            await atPrompt(h, ctx.first);
            await h.rpc("effortauto", {
                effortoid: ctx.oid, action: "handoff", landing: "main",
                done: "The drill reached its last step.", notdoing: "Any real work.", failedif: "A step is skipped.",
            });
            await need("the hand off's line in the conductor's session", () => turnOn(h, ctx.first, "brainstorm: approved"), TURN_MS);
            ctx.worker = await startWorker(h, ctx, ctx.first);
            await atPrompt(h, ctx.first);
            const e = await effortOf(h, ctx);
            const worker = await agentRow(h, ctx.worker);
            const parent = (await tabObj(h, ctx.worker)).meta["agent:parenttab"];
            ctx.kickoff = e.autonomy.kickoff;
            await showAgent(h, ctx.first);
            return {
                ok: e.autonomy.state === "auto" && worker?.state === "working" && worker.name === WORKER && parent === ctx.first,
                detail: { state: e.autonomy.state, worker, parent },
            };
        },
    },
    {
        name: "close-dialog: closing it says the initiative keeps running and that the worker, by name, brings a conductor back",
        async run(h, ctx) {
            const said = await openCloseAtRest(h, ctx.first);
            return { ok: said.includes(`The initiative keeps running. Arc opens a conductor again for worker “${WORKER}”.`), detail: said };
        },
    },
    {
        name: "closed: the tab is gone, the initiative is still in auto with its session kept, and Hub's band names the worker it waits for",
        async run(h, ctx) {
            await confirmClose(h, ctx.first);
            const a = (await effortOf(h, ctx)).autonomy;
            const worker = await agentRow(h, ctx.worker);
            await openHub(h);
            const { ok, band } = await bandWhen(h, (b) => b.text === `Waiting, conductor tab closed: worker “${WORKER}”` && b.reopen);
            return {
                ok: ok && a.state === "auto" && !a.conductor && !!a.session && worker?.state === "working",
                detail: { band, state: a.state, conductor: a.conductor, session: a.session, worker: worker?.state },
            };
        },
    },
    {
        name: "answered: the worker's answer opens a new conductor, which takes the worker over and reads the answer",
        async run(h, ctx) {
            writeFileSync(ctx.signal, `${WORKER_ANSWER}\n`);
            ctx.second = await need("the new conductor", async () => tabIdOf((await effortOf(h, ctx)).autonomy.conductor), START_MS);
            const notice = `wsh agents read ${ctx.worker}`;
            const turn = await need("the new conductor's turn on the worker's notice", () => turnOn(h, ctx.second, notice), TURN_MS);
            const parent = (await tabObj(h, ctx.worker))?.meta["agent:parenttab"];
            await showAgent(h, ctx.second);
            return {
                ok: ctx.second !== ctx.first && resultsIn(turn).some((r) => r.includes(WORKER_ANSWER)) && parent === ctx.second,
                detail: { first: ctx.first, second: ctx.second, parent, read: resultsIn(turn) },
            };
        },
    },
    {
        name: "reopened: closed again, Reopen on the band brings the conductor back in a new tab on the same session",
        async run(h, ctx) {
            const session = (await blockOf(h, ctx.second)).meta["agent:sessionid"];
            const kept = (await transcriptOf(h, ctx.second)).length;
            await openCloseAtRest(h, ctx.second);
            await confirmClose(h, ctx.second);
            const recorded = (await effortOf(h, ctx)).autonomy.session;
            await reopen(h, ctx);
            ctx.third = tabIdOf((await effortOf(h, ctx)).autonomy.conductor);
            await atPrompt(h, ctx.third);
            const again = (await blockOf(h, ctx.third)).meta["agent:sessionid"];
            const records = (await transcriptOf(h, ctx.third)).length;
            await showAgent(h, ctx.third);
            return {
                ok: ctx.third !== ctx.second && recorded === session && again === session && kept > 0 && records >= kept,
                detail: { second: ctx.second, third: ctx.third, session, recorded, again, kept, records },
            };
        },
    },
    {
        name: "unblocked: the chunk it parked is unblocked with an answer, which is kept on the chunk and reaches the conductor",
        async run(h, ctx) {
            const park = `wsh effort chunk status ${ctx.oid} "${PARKED_CHUNK}" blocked --note "${PARKED_FOR}"`;
            const turn = await tell(h, ctx.third, runThis(park, "Parked."));
            const chunk = async () => (await effortOf(h, ctx)).chunks.find((c) => c.label === PARKED_CHUNK);
            if ((await chunk()).status !== "blocked") throw new Error(`the chunk was not parked: ${resultsIn(turn).join("\n")}`);
            await openHub(h);
            await press(h, "[data-hub-initiative-unblock]");
            await reply(h, "[data-hub-initiative-parked]", USER_ANSWER);
            const line = `initiative: chunk unblocked: ${PARKED_CHUNK} (the user answered: "${USER_ANSWER}")`;
            await need("the answer in the conductor's session", () => turnOn(h, ctx.third, line), TURN_MS);
            const after = await chunk();
            return {
                ok: after.status === "pending" && after.notes.at(-1).text.includes(USER_ANSWER),
                detail: { status: after.status, note: after.notes.at(-1) },
            };
        },
    },
    {
        name: "stopped: Stop on the band stops the initiative and tells the conductor",
        async run(h, ctx) {
            await openHub(h);
            await press(h, '[data-jarvis-autonomy-control="stop"]');
            const { ok, band } = await bandWhen(h, (b) => b.state !== "auto" && b.controls.includes("continue"));
            const a = (await effortOf(h, ctx)).autonomy;
            await need("the stop in the conductor's session", () => turnOn(h, ctx.third, "initiative: stop"), TURN_MS);
            // a model may write its report on the stop's own turn, and then the initiative is done already
            return { ok: ok && !!a.stoppedts && ["stopped", "done"].includes(a.state), detail: { band, state: a.state } };
        },
    },
    {
        name: "finished: the conductor files its report, and the initiative is done",
        async run(h, ctx) {
            if ((await effortOf(h, ctx)).autonomy.state === "stopped") {
                const finish = `wsh effort finish ${ctx.oid} --report "${ctx.report}" --summary "${SUMMARY}" --data "${ctx.data}"`;
                const turn = await tell(h, ctx.third, runThis(finish, "Finished."));
                ctx.finishSaid = lastAnswer(turn);
            }
            const e = await need(
                "the initiative done",
                async () => {
                    const now = await effortOf(h, ctx);
                    return now.autonomy.state === "done" ? now : null;
                },
                TURN_MS
            );
            const { ok, band } = await bandWhen(h, (b) => b.state === "done" && b.controls.includes("continue"));
            return {
                ok: ok && e.status === "done" && !!e.autonomy.report && !!e.autonomy.summary,
                detail: { band, status: e.status, report: e.autonomy.report, summary: e.autonomy.summary, said: ctx.finishSaid },
            };
        },
    },
    {
        name: "continued: Continue with a line puts it back in auto, the same conductor gets that line, and no kickoff runs",
        async run(h, ctx) {
            await atPrompt(h, ctx.third);
            await press(h, '[data-jarvis-autonomy-control="continue"]');
            await reply(h, "[data-effort-continue]", NEXT);
            const { ok, band } = await bandWhen(h, (b) => b.state === "auto" && b.controls.includes("stop"));
            await need("the line in the conductor's session", () => turnOn(h, ctx.third, `initiative: continue: ${NEXT}`), TURN_MS);
            const e = await effortOf(h, ctx);
            const a = e.autonomy;
            return {
                ok:
                    ok &&
                    e.status === "active" &&
                    a.state === "auto" &&
                    tabIdOf(a.conductor) === ctx.third &&
                    a.kickoff === ctx.kickoff &&
                    !a.report &&
                    !a.stoppedts,
                detail: { band, status: e.status, state: a.state, conductor: a.conductor, kickoff: a.kickoff, report: a.report },
            };
        },
    },
];

// the scratch project: a repository with the worker's brief, the report's files, and where the signal will appear
function makeProject() {
    const root = mkdtempSync(join(tmpdir(), "verify-conductor-life-"));
    const repo = join(root, "repo");
    mkdirSync(repo);
    fstGitInit(repo);
    const at = (name) => slash(join(root, name));
    const files = { signal: at("signal.txt"), brief: at("brief.md"), report: at("report.md"), data: at("report.json") };
    writeFileSync(files.brief, workerBrief(files.signal));
    writeFileSync(files.report, "# The drill\n\nEvery step up to the stop ran.\n");
    writeFileSync(files.data, JSON.stringify({ done: [{ text: "The drill reached its last step", reading: "stopped on purpose" }] }));
    return { root, repo, ...files };
}

const scenario = {
    name: NAME,
    surface: "agent",
    async arrange(h) {
        // a throw past this point still returns ctx, so teardown removes whatever was already made
        const ctx = { ...makeProject(), project: { name: `conductorlife${Date.now() % 100000}` } };
        ctx.project.cwd = ctx.repo;
        try {
            await makeNamedProject(h, ctx.project);
            const bootTab = String(await h.ev("window.TabRpcClient.routeId")).replace(/^tab:/, "");
            const list = await h.rpc("workspacelist", null);
            const ws = list.find((w) => (w.workspacedata?.tabids ?? []).includes(bootTab)) ?? list[0];
            ctx.workspaceId = ws.workspacedata.oid;
        } catch (e) {
            ctx.error = String(e?.message ?? e);
        }
        return ctx;
    },
    async assert(h, ctx) {
        const steps = [];
        let stopped = ctx.error ? `arrange failed: ${ctx.error}` : "";
        for (const [i, step] of PATH.entries()) {
            if (stopped) {
                steps.push({ step: step.name, ok: false, detail: stopped });
                continue;
            }
            let got;
            try {
                got = await step.run(h, ctx);
            } catch (e) {
                got = { ok: false, detail: String(e?.message ?? e) };
            }
            await polishNap(SETTLE_MS);
            await h.shot(`cdp-shots/${NAME}-${i + 1}-${step.name.split(":")[0]}.png`, { step: i });
            steps.push({ step: step.name, ok: got.ok, detail: typeof got.detail === "string" ? got.detail : JSON.stringify(got.detail) });
            if (!got.ok) stopped = `not reached: "${step.name.split(":")[0]}" failed`;
        }
        return steps;
    },
    async teardown(h, ctx) {
        const failed = [];
        const undo = async (what, fn) => {
            try {
                await fn();
            } catch (e) {
                failed.push(`${what}: ${e?.message ?? e}`);
            }
        };
        await undo("close an open dialog", () => pressInDialog(h, "Cancel"));
        ctx.oid ??= await madeInitiative(h, ctx).catch(() => null);
        if (ctx.oid) {
            // first, so no line owed opens a conductor behind the closes below
            await undo("leave the mode", async () => {
                if ((await effortOf(h, ctx)).autonomy) await h.rpc("effortauto", { effortoid: ctx.oid, action: "leave" }, { timeout: RPC_MS });
            });
            await undo("close the tabs", async () => {
                for (const t of await initiativeTabs(h, ctx)) {
                    await waveService(h, "workspace", "CloseTab", [ctx.workspaceId, t.oid, false]);
                }
            });
            await undo("delete the initiative", () => h.rpc("effortdelete", { effortoid: ctx.oid }));
        }
        // the project first: wavesrv gives a registered project without a channel a new one
        await undo("delete the project", () => h.rpc("deleteproject", { name: ctx.project.name }));
        if (ctx.project.channelId) {
            await undo("delete the channel", () => h.rpc("deletechannel", { channelid: ctx.project.channelId }));
        }
        // the agents' processes ran in it, and windows frees a folder only once they have exited
        await undo("remove the scratch project", () => rmSync(ctx.root, SCRATCH_RM));
        if (failed.length > 0) throw new Error(failed.join("; "));
    },
};

export const CONDUCTOR_LIFE_SCENARIOS = [scenario];
