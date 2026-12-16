// auto-new: the New initiative window in the New run frame (Task 7 of
// docs/superpowers/plans/2026-12-02-autonomous-initiative-pipeline.md; boards NewInitiative-AskMe and NewInitiative,
// motion moments 6 and 13). Ask me shows the chunk list and Create initiative; Autonomous swaps in the goal, its note
// and Start kickoff; Start kickoff sends one held EffortCreateCommand whose payload is read off the page, and its
// refusal lands in the footer. An accepted Start kickoff then opens the new initiative's tab with its row selected,
// with no initiative's tab showing and from another's (the create runs without autonomy, so no conductor starts).
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
    MODELS_VIEWPORT,
    PEEKS_ESC,
    lookEval,
    polishNap,
    polishReload,
    polishWaitFor,
    releaseRpc,
    setInputExpr,
    waitForProjectInConfig,
} from "./scenarios-shared.mjs";

const PROJECT = "verify-auto-new";
const TITLE = "verify auto-new conductor mode";
const GOAL = "verify auto-new: runs end to end after a short kickoff";
const REFUSAL = "auto-new refused this start on the page";
const MADE = ["verify auto-new first kickoff", "verify auto-new second kickoff"];
const WAIT_MS = 5000;

const WIN = `document.querySelector('[data-new-initiative-window]')?.closest('[role="dialog"]')`;
const APPROVAL = (label) =>
    `[...(${WIN}?.querySelectorAll('[role="group"][aria-label="Approvals"] button') ?? [])].find((b) => b.textContent.trim() === ${JSON.stringify(label)})`;
const CHUNKS = `${WIN}?.querySelector('textarea[aria-label="Chunks, one per line"]')`;
const GOAL_FIELD = `${WIN}?.querySelector('[data-effort-field="goal"]')`;
const TITLE_FIELD = `${WIN}?.querySelector('input[aria-label="Title"]')`;
const SAVE_ERR = `${WIN}?.querySelector('[data-effort-error="save"]')`;
const flat = (expr) => `((${expr})?.textContent ?? "").replace(/\\s+/g, " ").trim()`;

const setTextareaExpr = (elExpr, value) => `(() => {
    const el = ${elExpr};
    if (!el) return false;
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value").set.call(el, ${JSON.stringify(value)});
    el.dispatchEvent(new Event("input", { bubbles: true }));
    return true;
})()`;

// what the window shows: which approval is pressed, which writing is on the right, the note, summary and action
const frame = (h) =>
    h.ev(`(() => ({
        pressed: [...(${WIN}?.querySelectorAll('[role="group"][aria-label="Approvals"] button[aria-pressed="true"]') ?? [])].map((b) => b.textContent.trim()),
        chunks: !!${CHUNKS},
        ticks: ${WIN}?.querySelectorAll("[data-chunk-tick]").length ?? 0,
        goal: !!${GOAL_FIELD},
        note: ${flat(`${WIN}?.querySelector('[data-new-initiative-note]')`)},
        summary: ${flat(`${WIN}?.querySelector('[data-new-initiative-summary]')`)},
        action: ${flat(`${WIN}?.querySelector('[data-effort-submit] [data-crossfade]')`)},
        cancelHint: ${flat(`${WIN}?.querySelector("[data-effort-cancel] kbd")`)},
    }))()`);

// replaces the create with one that records its payload and replies only when the page rejects it
const captureCreate = (h) =>
    lookEval(h, `
        const { RpcApi } = await mod("app/store/wshclientapi.ts");
        (window.__heldRpc ??= {}).EffortCreateCommand ??= RpcApi.EffortCreateCommand;
        window.__autoNewCreate = null;
        RpcApi.EffortCreateCommand = (_client, data) => {
            window.__autoNewCreate = data;
            return new Promise((_ok, no) => (window.__autoNewReject = no));
        };
        return true;
    `);

const workspaceId = (h) =>
    lookEval(h, `
        const { atoms } = await mod("app/store/global.ts");
        const { globalStore } = await mod("app/store/jotaiStore.ts");
        return globalStore.get(atoms.workspaceId);
    `);

// lets the create through to wavesrv without its autonomy, so an initiative is made and no conductor starts
const acceptCreate = (h) =>
    lookEval(h, `
        const { RpcApi } = await mod("app/store/wshclientapi.ts");
        const real = ((window.__heldRpc ??= {}).EffortCreateCommand ??= RpcApi.EffortCreateCommand);
        window.__autoNewMade = [];
        RpcApi.EffortCreateCommand = async (client, { autonomous, goal, workspaceid, runtime, ...data }, opts) => {
            const rtn = await real.call(RpcApi, client, data, opts);
            window.__autoNewMade.push(rtn.effortoid);
            return rtn;
        };
        return true;
    `);

// Hub shows the made initiative's tab, its row is the one selected, and the window is gone
async function showsMade(h, ctx, title) {
    await polishWaitFor(h, `window.__autoNewMade.length > ${ctx.made.length}`, WAIT_MS);
    const oid = await h.ev(`window.__autoNewMade[${ctx.made.length}]`);
    if (oid == null) {
        return { ok: false, detail: "no initiative was made" };
    }
    ctx.made.push(oid);
    const state = `({
        window: !!${WIN},
        tab: document.querySelector('[data-hub-initiative]')?.getAttribute('data-hub-initiative') ?? null,
        selected: [...document.querySelectorAll('[data-jarvis-brief-row="initiative"][aria-pressed="true"]')].map((r) => r.getAttribute('aria-label')),
    })`;
    const want = { window: false, tab: oid, selected: [`Open ${title}`] };
    const ok = await polishWaitFor(h, `JSON.stringify(${state}) === ${JSON.stringify(JSON.stringify(want))}`, WAIT_MS);
    return { ok, detail: JSON.stringify({ want, got: await h.ev(state) }) };
}

async function pickProject(h) {
    await h.ev(setInputExpr(`${WIN}?.querySelector('input[aria-label="Search projects"]')`, PROJECT));
    await polishNap(300);
    await h.ev(`${WIN}?.querySelector('button[aria-pressed][title=${JSON.stringify(PROJECT)}]')?.click()`);
    return polishWaitFor(h, `${flat(`${WIN}?.querySelector('[data-new-initiative-summary]')`)}.includes(${JSON.stringify(PROJECT)})`, WAIT_MS);
}

export const autoNew = {
    name: "auto-new",
    surface: "jarvis",
    async arrange(h) {
        const ctx = { cwd: mkdtempSync(join(tmpdir(), "verify-auto-new-")), made: [] };
        try {
            await h.rpc("createproject", { name: PROJECT, path: ctx.cwd });
            ctx.project = PROJECT;
            await waitForProjectInConfig(h, PROJECT);
            await polishReload(h);
        } catch (e) {
            ctx.arrangeError = String(e?.message ?? e);
        }
        return ctx;
    },
    async assert(h, ctx) {
        const steps = [];
        const rec = (step, ok, detail) => steps.push({ step, ok, detail });
        if (ctx.arrangeError != null) {
            rec("0. the project was registered", false, ctx.arrangeError);
            return steps;
        }
        await h.cdp("Emulation.setDeviceMetricsOverride", MODELS_VIEWPORT);
        await h.goto("jarvis");
        await polishWaitFor(h, `document.querySelector('[data-jarvis-new-initiative]') != null`, WAIT_MS);
        await h.ev(`document.querySelector('[data-jarvis-new-initiative]')?.click()`);
        if (!(await polishWaitFor(h, `!!${WIN}`, WAIT_MS))) {
            rec("1. New initiative opens its window", false, "no window");
            return steps;
        }

        await h.ev(setTextareaExpr(CHUNKS, "Start: Kickoff done line\nStart: Approvals on New initiative"));
        await polishNap(400);
        const ask = await frame(h);
        await h.shot("cdp-shots/auto-new-1-ask-me.png");
        rec(
            "1. Ask me: the chunk list with its tick rows, the run-yourself note, Create initiative, Cancel esc",
            ask.pressed.length === 1 &&
                ask.pressed[0] === "Ask me" &&
                ask.chunks &&
                ask.ticks === 2 &&
                !ask.goal &&
                ask.note === "You start each chunk’s run yourself." &&
                ask.summary === "Initiative" &&
                ask.action === "Create initiative" &&
                ask.cancelHint === "esc",
            JSON.stringify(ask)
        );

        const picked = await pickProject(h);
        await h.ev(`${APPROVAL("Autonomous")}?.click()`);
        await polishWaitFor(h, `!${CHUNKS} && !!${GOAL_FIELD}`, WAIT_MS);
        await polishNap(300);
        const auto = await frame(h);
        await h.shot("cdp-shots/auto-new-2-autonomous.png");
        rec(
            "2. Autonomous swaps the chunk list for the goal, with the conductor note and Start kickoff",
            picked &&
                auto.pressed.length === 1 &&
                auto.pressed[0] === "Autonomous" &&
                !auto.chunks &&
                auto.goal &&
                auto.note.startsWith("A short kickoff with you, then the conductor works it alone.") &&
                auto.summary === `Initiative in ${PROJECT} · autonomous` &&
                auto.action === "Start kickoff",
            JSON.stringify({ picked, ...auto })
        );

        await h.ev(setInputExpr(TITLE_FIELD, TITLE));
        await h.ev(setTextareaExpr(GOAL_FIELD, GOAL));
        await polishNap(200);
        await captureCreate(h);
        await h.ev(`${WIN}?.querySelector('[data-effort-submit]')?.click()`);
        await polishWaitFor(h, `window.__autoNewCreate != null`, WAIT_MS);
        const sent = await h.ev(`window.__autoNewCreate`);
        const ws = await workspaceId(h);
        // the label cross-fades, so the outgoing one is still in the button for a moment
        const BUSY = flat(`${WIN}?.querySelector('[data-effort-submit] [data-crossfade="busy"]')`);
        await polishWaitFor(h, `${BUSY} === "Starting…"`, WAIT_MS);
        const busy = await h.ev(BUSY);
        rec(
            "3. Start kickoff sends one create: the title, project, goal, Autonomous, this workspace and a runtime, no chunks",
            sent != null &&
                sent.title === TITLE &&
                sent.project === PROJECT &&
                sent.goal === GOAL &&
                sent.autonomous === true &&
                sent.workspaceid === ws &&
                typeof sent.runtime === "string" &&
                sent.runtime !== "" &&
                sent.chunks === undefined &&
                busy === "Starting…",
            JSON.stringify({ sent, ws, busy })
        );

        await h.ev(`window.__autoNewReject?.(new Error(${JSON.stringify(REFUSAL)}))`);
        const refused = await polishWaitFor(h, `${flat(SAVE_ERR)} === ${JSON.stringify(REFUSAL)}`, WAIT_MS);
        await polishNap(400);
        const after = await frame(h);
        await h.shot("cdp-shots/auto-new-3-refused.png");
        rec(
            "3b. a refused start shows the error in the footer in place of the summary, and Start kickoff is back",
            refused && after.summary === "" && after.action === "Start kickoff",
            JSON.stringify({ refused, error: await h.ev(flat(SAVE_ERR)), ...after })
        );

        await acceptCreate(h);
        await h.ev(setInputExpr(TITLE_FIELD, MADE[0]));
        await polishNap(200);
        await h.ev(`${WIN}?.querySelector('[data-effort-submit]')?.click()`);
        const first = await showsMade(h, ctx, MADE[0]);
        await h.shot("cdp-shots/auto-new-4-started.png");
        rec("4. Start kickoff from New initiative shows the new initiative's tab, its row selected", first.ok, first.detail);

        // the pane now shows the first one's tab: the window opened over it
        await h.ev(`document.querySelector('[data-jarvis-new-initiative]')?.click()`);
        await polishWaitFor(h, `!!${TITLE_FIELD} && ${TITLE_FIELD}.value === ""`, WAIT_MS);
        await h.ev(`${APPROVAL("Autonomous")}?.click()`);
        await polishWaitFor(h, `!!${GOAL_FIELD}`, WAIT_MS);
        await pickProject(h);
        await h.ev(setInputExpr(TITLE_FIELD, MADE[1]));
        await h.ev(setTextareaExpr(GOAL_FIELD, GOAL));
        await polishNap(200);
        await h.ev(`${WIN}?.querySelector('[data-effort-submit]')?.click()`);
        const second = await showsMade(h, ctx, MADE[1]);
        await h.shot("cdp-shots/auto-new-5-from-a-tab.png");
        rec("5. Start kickoff from an initiative's tab shows the new one's instead", second.ok, second.detail);
        return steps;
    },
    async teardown(h, ctx) {
        await releaseRpc(h, "EffortCreateCommand").catch(() => {});
        await h.ev(`${WIN}?.querySelector("[data-effort-cancel]")?.click()`).catch(() => {});
        await h.ev(PEEKS_ESC).catch(() => {});
        for (const effortoid of ctx.made) {
            await h.rpc("effortdelete", { effortoid }).catch((e) => console.error(`auto-new teardown: delete an initiative failed: ${e?.message ?? e}`));
        }
        if (ctx.project) {
            await h.rpc("deleteproject", { name: ctx.project }).catch((e) => console.error(`auto-new teardown: delete the project failed: ${e?.message ?? e}`));
        }
        rmSync(ctx.cwd, { recursive: true, force: true });
    },
};

export const AUTO_NEW_SCENARIOS = [autoNew];
