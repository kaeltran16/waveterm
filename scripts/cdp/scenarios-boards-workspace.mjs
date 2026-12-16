// Boards scenario `boards-workspace`: the slim Board tab ("Boards") beside an agent, one row per board that drew for it,
// and when the drawer's toast fires. One fixture claude agent (no controller, so nothing runs) in the Rendered view,
// and real boards made through BoardStartCommand with no question (so no drawer runs) in a throwaway project. The
// boards' talks, the list's talk facts, and what would start a drawer are stubbed in the page; a step changes a fixed
// talk and feeds board:update to the page's own handler, as wavesrv does when a turn moves. Prototype boards: Link-tab
// (the two rows) and Terminal-toast.
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import {
    agentPage,
    assistantText,
    closeTabs,
    focusAgent,
    makeTab,
    restoreRoster,
    setRoster,
    userText,
    writeTranscript,
} from "./agent-page-fixtures.mjs";
import { polishNap, polishReload, polishWaitFor, pressCanvasKey, waitForProjectInConfig } from "./scenarios-shared.mjs";

const NAME = "boards-workspace";
const PROJECT = "boards-ws-fx";
// a project with no boards, for the empty state
const EMPTY_PROJECT = "boards-ws-empty-fx";
const SHOT = (step, what) => `cdp-shots/${NAME}-${step}-${what}.png`;
const VIEWPORT = { width: 1600, height: 950, deviceScaleFactor: 1, mobile: false };
const PANE_PX = 640;
const WAIT_MS = 15_000;
// longer than a row's entrance and the pane's reveal
const SETTLE_MS = 700;
const SEC = 1000;
const MIN = 60 * SEC;
const q = JSON.stringify;
const HHMM = String.raw`\d\d:\d\d`;

const AGENT_NAME = `claude · ${PROJECT}`;
// the Link-tab board's two rows: one drawn twice, one whose drawer waits on you
const BOARD = "App architecture";
const NEEDS_BOARD = "Merge order";
const NEWEST = "Restarting a worker";
const NEEDS_ASK = "Draw the cancel path too";
const SCRATCH = "Scratch";
const box = (x, y, text) => ({ type: "rectangle", x, y, width: 180, height: 70, label: { text } });
const FIRST_DRAWING = [box(0, 0, "Tauri shell"), box(260, 0, "wavesrv"), box(520, 0, "agents")];
const SECOND_DRAWING = [box(260, 160, "supervisor"), { type: "arrow", x: 350, y: 75, width: 0, height: 80 }];

const SURF = `document.querySelector("[data-cockpit-surface-wrap]")`;
const RV = `${SURF}?.querySelector("[data-rendered-view]")`;
const ASIDE = `document.querySelector('aside[aria-label="Workspace"]')`;
const TAB = `${ASIDE}?.querySelector("[data-board-tab]")`;
const ROW = (boardId) => `${TAB}?.querySelector('[data-board-row="${boardId}"]')`;
const rowIs = (boardId, status) => `${ROW(boardId)}?.getAttribute("data-board-row-status") === ${q(status)}`;
const BOARDS_TAB_BUTTON = `${ASIDE}?.querySelector('[role="tab"][aria-label="Boards"]')`;
const BOARDS_TAB_CLOSE = `${ASIDE}?.querySelector('[data-workspace-tab="board"] [data-workspace-tab-close]')`;
const text = (expr) => `((${expr})?.textContent ?? "").replace(/\\s+/g, " ").trim()`;

const BOARDS_SURFACE = `document.querySelector("[data-boards-surface]")`;
const SWITCHER = `${BOARDS_SURFACE}?.querySelector("[data-board-switcher]")`;
const switcherRow = (boardId) => `${BOARDS_SURFACE}?.querySelector('[data-board-switcher-row="${boardId}"]')`;
const BACK = `${BOARDS_SURFACE}?.querySelector("[data-boards-back]")`;
const EDIT = `${BOARDS_SURFACE}?.querySelector("[data-board-edit]")`;
// Excalidraw's toolbar, drawn only while Edit is on
const tool = (name) => `${BOARDS_SURFACE}?.querySelector('[data-testid="toolbar-${name}"]')`;
const FORM = `${BOARDS_SURFACE}?.querySelector('[data-board-ask-form="column"]')`;
// Escape on the window, as the shell's keybindings read it, with nothing focused
const PRESS_ESCAPE = `(() => {
    document.activeElement?.blur?.();
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", code: "Escape", bubbles: true }));
})()`;
const toastOn = (title) =>
    `[...document.querySelectorAll("[data-notification-toast]")].find((t) => t.textContent.includes(${q(title)}))`;
const DREW_ON = (name) => `The drawer drew on ${name}`;
// past the applier's list read and the toast's entrance
const TOAST_WAIT_MS = 1500;

// Waits until scope (a page expression) stops moving, in place of the SETTLE_MS nap: two frames for a render and the
// motion it starts, then a sample each SETTLE_SAMPLE_MS until SETTLE_STILL samples in a row match and no finite
// animation runs in it. A sample is its box, its text, its inline styles and, on Boards, Excalidraw's view. The nap is
// the cap, so a scope that never reads still costs what it did before.
const SETTLE_SAMPLE_MS = 50;
const SETTLE_STILL = 3;
const settleIn = (h, scope) =>
    h.ev(`(async () => {
        const end = performance.now() + ${SETTLE_MS};
        // a hidden window runs no frames, so a frame is also over after 100 ms
        const frame = () => new Promise((r) => { requestAnimationFrame(() => r()); setTimeout(r, 100); });
        const app = () => {
            const el = document.querySelector("[data-boards-surface] .excalidraw");
            const key = el && Object.keys(el).find((k) => k.startsWith("__reactFiber$"));
            for (let f = key ? el[key] : null; f != null; f = f.return) {
                if (typeof f.stateNode?.updateScene === "function" && f.stateNode?.scene != null) return f.stateNode;
            }
            return null;
        };
        const sig = () => {
            const s = ${scope};
            if (!s) return "none";
            const r = s.getBoundingClientRect();
            const v = app()?.state;
            const styles = [s, ...s.querySelectorAll("[style]")].map((e) => e.style.cssText).join("|");
            return JSON.stringify([r.left, r.top, r.width, r.height, s.textContent.length, styles, v ? [v.scrollX, v.scrollY, v.zoom.value] : null]);
        };
        const busy = () => document.getAnimations().some((a) =>
            a.playState === "running" && a.effect?.getTiming().iterations !== Infinity && !!(${scope})?.parentElement?.contains(a.effect?.target ?? null));
        await frame();
        await frame();
        let prev = sig(), still = 0;
        while (performance.now() < end) {
            await new Promise((r) => setTimeout(r, ${SETTLE_SAMPLE_MS}));
            const next = sig();
            still = next !== "none" && next === prev && !busy() ? still + 1 : 0;
            if (still >= ${SETTLE_STILL}) return true;
            prev = next;
        }
        return false;
    })()`);

// page-side: the app's modules, the stubs' state, and board:update fed to the page's own handler
const PAGE = `
    const B = await mod("app/view/boards/boardstore.ts");
    const W = await mod("app/view/agents/workspacestore.ts");
    const N = await mod("app/cockpit/notificationstore.ts");
    const { RpcApi } = await mod("app/store/wshclientapi.ts");
    const { TabRpcClient } = await mod("app/store/wshrpcutil.ts");
    const fx = (window.__boardsWorkspaceFx ??= { talks: {}, calls: {} });
    const feed = async (data) => {
        const E = await mod("app/store/wps.ts");
        E.handleWaveEvent({ event: "board:update", data: { channelid: fx.channelId, ...data } });
    };
    const t = (el) => (el?.textContent ?? "").replace(/\\s+/g, " ").trim();
`;
const page = (h, body) => agentPage(h, `${PAGE} ${body}`);

const STUBBED = [
    "BoardTalkCommand",
    "BoardListCommand",
    "BoardAskCommand",
    "BoardAnswerInboxCommand",
    "BoardAskRetryCommand",
    "BoardAskChoiceCommand",
];
async function installStubs(h, ctx) {
    await page(
        h,
        `fx.channelId = ${q(ctx.channelId)};
        fx.orig ??= { talk: RpcApi.BoardTalkCommand, list: RpcApi.BoardListCommand };
        RpcApi.BoardTalkCommand = async (c, d) =>
            fx.talks[d.boardid] != null ? structuredClone(fx.talks[d.boardid]) : fx.orig.talk.call(RpcApi, c, d);
        // wavesrv's list facts over the fixed talks, as boards-ask derives them
        RpcApi.BoardListCommand = async (c, d) => {
            const rtn = await fx.orig.list.call(RpcApi, c, d);
            const boards = (rtn?.boards ?? []).map((b) => {
                const talk = fx.talks[b.id];
                if (talk == null) return b;
                const info = { ...b, questions: 0, drawings: 0, drawnts: 0, activets: b.createdts, state: undefined, agenttabid: talk.agent?.tabid };
                for (const t of talk.turns) {
                    if (!t.kept && (t.question || t.briefing)) info.questions++;
                    info.activets = Math.max(info.activets, t.ts, t.answeredts ?? 0);
                    if (t.state === "answered" && (t.added ?? 0) + (t.changed ?? 0) + (t.removed ?? 0) > 0) {
                        info.drawings++;
                        info.drawnts = Math.max(info.drawnts, t.answeredts ?? 0);
                    }
                }
                const last = talk.turns.at(-1)?.state;
                if (last === "answering" || last === "asks" || last === "failed") info.state = last;
                return info;
            });
            return { ...rtn, boards };
        };
        RpcApi.BoardAskCommand = async (_c, d) => { (fx.calls.ask ??= []).push(d); };
        RpcApi.BoardAnswerInboxCommand = async () => [];
        // wavesrv's retry and Keep it here, on the fixed talk
        const onTurn = async (d, change) => {
            Object.assign(fx.talks[d.boardid].turns.find((t) => t.id === d.turnid), change);
            await feed({ boardid: d.boardid, what: "talk" });
        };
        RpcApi.BoardAskRetryCommand = async (_c, d) => {
            (fx.calls.retry ??= []).push(d);
            await onTurn(d, { state: "answering", ts: Date.now(), reason: undefined, answeredts: undefined });
        };
        RpcApi.BoardAskChoiceCommand = async (_c, d) => {
            (fx.calls.choice ??= []).push(d);
            await onTurn(d, { choice: d.choice });
        };
        return true;`
    );
}

// a throwaway project, and the channel wavesrv gives it
export async function createProject(h, name, path) {
    await h.rpc("createproject", { name, path });
    await waitForProjectInConfig(h, name);
    for (let waited = 0; waited < 10_000; waited += 250) {
        const channel = ((await h.rpc("getchannels", null))?.channels ?? []).find((c) => c.name === name);
        if (channel != null) return channel;
        await polishNap(250);
    }
    throw new Error(`project ${name} never got a channel`);
}

// a real board holding the drawings, with the shape ids of each drawing
const makeBoard = (h, name, drawings) =>
    page(
        h,
        `const C = await mod("app/view/boards/boardconvert.ts");
        const drawings = ${q(drawings)}.map((d) => C.convertSkeleton(JSON.stringify(d)));
        const info = await RpcApi.BoardStartCommand(TabRpcClient, {
            channelid: fx.channelId, name: ${q(name)}, about: { kind: "project", ref: "", title: "" },
            elements: JSON.stringify(drawings.flat()),
        });
        const ids = drawings.map((els) => els.filter((e) => !(e.type === "text" && e.containerId != null)).map((e) => e.id));
        return { info, ids };`
    );

const briefing = (ask) => ({ from: AGENT_NAME, text: "", ask });
const talkOf = (ctx, boardId, turns) => ({
    channelid: ctx.channelId,
    boardid: boardId,
    about: { kind: "briefing", ref: "", title: AGENT_NAME },
    agent: { tabid: ctx.agentId, title: AGENT_NAME, runtime: "claude" },
    turns,
});

// App architecture: two of the agent's requests, drawn. Merge order: the agent's request, which the drawer wants on a
// new board
function startTalks(ctx, ids) {
    const now = Date.now();
    const drawn = (id, ago, title, ask, shapeids) => ({
        id, ts: now - ago, state: "answered", route: "draw", briefing: briefing(ask),
        title, added: shapeids.length, shapeids, answeredts: now - ago + MIN,
    });
    return {
        [ctx.boardId]: talkOf(ctx, ctx.boardId, [
            drawn("r1", 12 * MIN, "How Arc fits together", "the shell, wavesrv and the agents", ids[0]),
            drawn("r2", 6 * MIN, NEWEST, "what restarts a crashed worker", ids[1]),
        ]),
        [ctx.needsId]: talkOf(ctx, ctx.needsId, [
            { id: "m1", ts: now - 2 * MIN, state: "asks", route: "draw", briefing: briefing(NEEDS_ASK), reply: "Does the cancel path belong on a new board?" },
        ]),
    };
}

// a board's fixed talk changed by a page expression over `talk`, then a talk update; with an outcome, the update is
// the briefing turn's, which the applier joins and toasts
const changeTalk = (boardId, body, outcome) => `{
    const talk = fx.talks[${q(boardId)}];
    ${body}
    await feed({ boardid: ${q(boardId)}, what: "talk"${outcome ? `, turnid: ${q(outcome.turnId)}, state: ${q(outcome.state)}, from: ${q(AGENT_NAME)}` : ""} });
}`;
// a new drawing on a board, its briefing turn answered
const drawOn = (boardId, turnId, title) =>
    changeTalk(
        boardId,
        `talk.turns.push({ id: ${q(turnId)}, ts: Date.now() - 3000, state: "answered", route: "draw", briefing: ${q(briefing(title))}, title: ${q(title)}, added: 1, shapeids: [], answeredts: Date.now() });`,
        { turnId, state: "answered" }
    );

const rosterAgent = (ctx, transcriptPath) => ({
    id: ctx.agentId,
    name: AGENT_NAME,
    project: PROJECT,
    task: "boards workspace fixture",
    state: "idle",
    agent: "claude",
    model: "claude-opus-5-5",
    blockId: ctx.blockId,
    cwd: ctx.cwd,
    transcriptPath,
});

// the view toggle, pressed while the Rendered view shows
async function showView(h, rendered) {
    await h.ev(`(() => {
        const b = ${SURF}?.querySelector("button[data-view-toggle]");
        if (b && (b.getAttribute("aria-pressed") === "true") !== ${rendered}) b.click();
        return true;
    })()`);
    return polishWaitFor(h, `${rendered ? "!!" : "!"}${RV}`, WAIT_MS);
}

async function arrange(h) {
    const ctx = { name: NAME, tabIds: [], dir: mkdtempSync(join(tmpdir(), "arc-boards-ws-")) };
    try {
        ctx.cwd = join(ctx.dir, "project");
        mkdirSync(ctx.cwd, { recursive: true });
        await h.cdp("Emulation.setDeviceMetricsOverride", VIEWPORT);
        ctx.project = PROJECT;
        ctx.channelId = (await createProject(h, PROJECT, ctx.cwd)).oid;
        await polishReload(h);
        const transcript = writeTranscript(ctx.dir, "boards-ws", [
            userText("How does the app fit together? Put it on a board."),
            assistantText(`The Tauri shell starts wavesrv; the frontend talks to it over websocket RPC. I asked the drawer for it on ${BOARD}.`),
            userText("And how merges are ordered, on its own board."),
            assistantText(`Asked the drawer on ${NEEDS_BOARD}. It wants to put the cancel path on a new board.`),
        ]);
        await h.goto("agent");
        const t = await makeTab(h, ctx, { label: PROJECT, blockMeta: { view: "term", controller: null } });
        Object.assign(ctx, { agentId: t.tabId, blockId: t.blockId });
        await setRoster(h, [rosterAgent(ctx, transcript)]);
        await focusAgent(h, ctx.agentId);
        if (!(await showView(h, true))) throw new Error("the Rendered view never showed for the fixture agent");

        await installStubs(h, ctx);
        const made = await makeBoard(h, BOARD, [FIRST_DRAWING, SECOND_DRAWING]);
        const needs = await makeBoard(h, NEEDS_BOARD, []);
        Object.assign(ctx, { boardId: made.info.id, needsId: needs.info.id, boardDirs: [made.info.path, needs.info.path].map((p) => dirname(p)) });
        await page(h, `Object.assign(fx.talks, ${q(startTalks(ctx, made.ids))}); await B.loadBoardList(fx.channelId); return true;`);
        ctx.prevWidth = await page(h, `return globalStore.get(W.workspaceWidthAtom);`);
        await page(
            h,
            `globalStore.set(W.workspaceWidthAtom, ${PANE_PX});
            W.openWorkspaceTab(${q(ctx.agentId)}, { kind: "changes", selected: null });
            return true;`
        );
        if (!(await polishWaitFor(h, `${ASIDE}?.getAttribute("data-workspace-pane") === "open"`, WAIT_MS))) {
            throw new Error("the agent's pane never opened on Changes");
        }
    } catch (e) {
        ctx.arrangeError = String(e?.message ?? e);
    }
    return ctx;
}

// the pane's tab row (labels in order, the active one, the Boards tab's unseen dot), the shown agent, and toasts
const readPane = (h) =>
    page(
        h,
        `const tabs = [...(${ASIDE}?.querySelectorAll('[role="tab"]') ?? [])];
        return {
            tabs: tabs.map((b) => b.getAttribute("aria-label")),
            active: tabs.find((b) => b.getAttribute("aria-selected") === "true")?.getAttribute("aria-label") ?? null,
            unseen: !!${BOARDS_TAB_BUTTON}?.querySelector("[data-workspace-tab-unseen]"),
            focusId: globalStore.get(agentsModel().focusIdAtom) ?? null,
            toasts: [...document.querySelectorAll("[data-notification-toast]")].map(t),
        };`
    );

// the Board tab's rows in order: the board, its status, its words and its buttons; and whether a canvas is beside the agent
const readRows = (h) =>
    page(
        h,
        `return {
            rows: [...(${TAB}?.querySelectorAll("[data-board-row]") ?? [])].map((r) => ({
                id: r.getAttribute("data-board-row"),
                status: r.getAttribute("data-board-row-status"),
                name: t(r.querySelector("[data-board-row-name]")),
                facts: t(r.querySelector("[data-board-row-facts]")),
                line: t(r.querySelector("[data-board-row-line]")),
                buttons: [...r.querySelectorAll("button")].map(t),
                breathes: r.classList.contains("pulse-glow"),
            })),
            canvas: !!${ASIDE}?.querySelector(".excalidraw"),
        };`
    );

const clearToasts = (h) => page(h, `globalStore.set(N.toastsAtom, []); return true;`);
const showBoardsTab = async (h) => {
    await h.ev(`${BOARDS_TAB_BUTTON}?.click()`);
    return polishWaitFor(h, `!!${TAB}`, WAIT_MS);
};

export const boardsWorkspace = {
    name: NAME,
    surface: "agent",
    arrange,
    async assert(h, ctx) {
        if (ctx.arrangeError) return [{ step: `${NAME}: arrange`, ok: false, detail: ctx.arrangeError }];
        const steps = [];
        const run = async (step, fn) => {
            try {
                steps.push({ step, ...(await fn()) });
            } catch (e) {
                steps.push({ step, ok: false, detail: String(e?.message ?? e) });
            }
        };
        const appRow = (r) => r.id === ctx.boardId;
        const needsRow = (r) => r.id === ctx.needsId;

        await run(`Board tab rows: two joins add the Boards tab behind Changes with its unseen mark; shown, the mark clears and it lists ${BOARD} (2 drawings, when drawn, Newest: ${NEWEST}, Open on Boards) and ${NEEDS_BOARD} needing you with New board from this and Keep it here, breathing; no canvas beside the agent`, async () => {
            await page(
                h,
                `await feed({ boardid: ${q(ctx.boardId)}, what: "join", agenttabid: ${q(ctx.agentId)} });
                await feed({ boardid: ${q(ctx.needsId)}, what: "join", agenttabid: ${q(ctx.agentId)} });
                return true;`
            );
            const joined = await polishWaitFor(h, `!!${BOARDS_TAB_BUTTON}`, WAIT_MS);
            await settleIn(h, ASIDE);
            const behind = await readPane(h);
            const shown = await showBoardsTab(h);
            const listed = await polishWaitFor(h, `${TAB}?.querySelectorAll("[data-board-row]").length === 2 && ${rowIs(ctx.needsId, "asks")}`, WAIT_MS);
            await settleIn(h, ASIDE);
            const after = await readPane(h);
            const s = await readRows(h);
            await h.shot(SHOT("rows", "link-tab"));
            const app = s.rows.find(appRow);
            const needs = s.rows.find(needsRow);
            const ok =
                joined &&
                q(behind.tabs) === q(["Changes", "Boards"]) &&
                behind.active === "Changes" &&
                behind.unseen &&
                shown &&
                listed &&
                after.active === "Boards" &&
                !after.unseen &&
                q(s.rows.map((r) => r.id)) === q([ctx.boardId, ctx.needsId]) &&
                app.name === BOARD &&
                new RegExp(`^2 drawings · drawn ${HHMM}$`).test(app.facts) &&
                app.line === `Newest: ${NEWEST}` &&
                q(app.buttons) === q(["Open on Boards"]) &&
                !app.breathes &&
                needs.name === NEEDS_BOARD &&
                needs.facts === "needs you" &&
                needs.line === `"${NEEDS_ASK}" wants a new board` &&
                q(needs.buttons) === q(["Open on Boards", "New board from this", "Keep it here"]) &&
                needs.breathes &&
                !s.canvas;
            return { ok, detail: q({ joined, behind, shown, listed, after, s }) };
        });

        await run(`drawing lands behind the active tab: with Boards shown, a drawing on ${BOARD} updates its row in place with no toast; with Changes shown, the next keeps Changes active, marks Boards unseen and raises the drawer's toast`, async () => {
            await clearToasts(h);
            await page(h, `${drawOn(ctx.boardId, "r3", "Who restarts a worker")} return true;`);
            const inPlace = await polishWaitFor(h, `${text(ROW(ctx.boardId) + `?.querySelector("[data-board-row-line]")`)} === "Newest: Who restarts a worker"`, WAIT_MS);
            await polishNap(TOAST_WAIT_MS);
            const shownRows = await readRows(h);
            const shown = await readPane(h);
            await page(h, `W.activateWorkspaceTab(${q(ctx.agentId)}, "changes"); return true;`);
            await settleIn(h, ASIDE);
            await page(h, `${drawOn(ctx.boardId, "r4", "The run loop")} return true;`);
            const toasted = await polishWaitFor(h, `!!${toastOn(DREW_ON(BOARD))}`, WAIT_MS);
            const behind = await readPane(h);
            await h.shot(SHOT("lands", "behind"));
            const app = shownRows.rows.find(appRow);
            const ok =
                inPlace &&
                q(shownRows.rows.map((r) => r.id)) === q([ctx.boardId, ctx.needsId]) &&
                /^3 drawings · drawn /.test(app?.facts ?? "") &&
                shown.toasts.length === 0 &&
                toasted &&
                q(behind.tabs) === q(["Changes", "Boards"]) &&
                behind.active === "Changes" &&
                behind.unseen;
            return { ok, detail: q({ inPlace, shownRows, shown, toasted, behind }) };
        });

        await run(`close drops every row: closing the Boards tab drops both rows; the next drawing, ${NEEDS_BOARD}'s request asking again, brings the tab back behind Changes with only that board`, async () => {
            await clearToasts(h);
            await h.ev(`${BOARDS_TAB_CLOSE}?.click()`);
            const closed = await polishWaitFor(h, `!${BOARDS_TAB_BUTTON}`, WAIT_MS);
            await page(
                h,
                `${changeTalk(
                    ctx.needsId,
                    `talk.turns.push({ id: "m2", ts: Date.now(), state: "asks", route: "draw", briefing: ${q(briefing(NEEDS_ASK))}, reply: "Does the cancel path belong on a new board?" });`,
                    { turnId: "m2", state: "asks" }
                )}
                return true;`
            );
            const back = await polishWaitFor(h, `!!${BOARDS_TAB_BUTTON}`, WAIT_MS);
            await settleIn(h, ASIDE);
            const behind = await readPane(h);
            await showBoardsTab(h);
            await polishWaitFor(h, rowIs(ctx.needsId, "asks"), WAIT_MS);
            const s = await readRows(h);
            await h.shot(SHOT("close", "one-row"));
            const ok =
                closed &&
                back &&
                q(behind.tabs) === q(["Changes", "Boards"]) &&
                behind.active === "Changes" &&
                behind.unseen &&
                q(s.rows.map((r) => r.id)) === q([ctx.needsId]);
            return { ok, detail: q({ closed, back, behind, s }) };
        });

        await run("Keep it here and Retry act in place: Keep it here records the choice and the row settles; a failed turn shows couldn't draw with Retry, which re-asks that turn and the row shows the drawer at work", async () => {
            await h.ev(`${ROW(ctx.needsId)}?.querySelector('[data-board-choice="keep"]')?.click()`);
            const kept = await polishWaitFor(h, rowIs(ctx.needsId, "idle"), WAIT_MS);
            const choice = await page(h, `return fx.calls.choice?.at(-1) ?? null;`);
            await page(
                h,
                `${changeTalk(
                    ctx.needsId,
                    `talk.turns.push({ id: "m3", ts: Date.now(), state: "failed", route: "draw", briefing: ${q(briefing("the cancel path"))}, reason: "the drawer ran past its 10 minutes", answeredts: Date.now() });`
                )}
                return true;`
            );
            const failed = await polishWaitFor(h, rowIs(ctx.needsId, "failed"), WAIT_MS);
            const failedRow = (await readRows(h)).rows.find(needsRow);
            await h.shot(SHOT("retry", "failed"));
            await h.ev(`${ROW(ctx.needsId)}?.querySelector('[data-board-retry="m3"]')?.click()`);
            const drawing = await polishWaitFor(h, rowIs(ctx.needsId, "drawing"), WAIT_MS);
            const retry = await page(h, `return fx.calls.retry?.at(-1) ?? null;`);
            const surface = await h.activeSurfaceLabel();
            const ok =
                kept &&
                choice?.turnid === "m2" &&
                choice?.choice === "keep" &&
                failed &&
                failedRow?.facts === "couldn't draw" &&
                failedRow?.line === "The drawer ran past its 10 minutes" &&
                q(failedRow?.buttons) === q(["Open on Boards", "Retry"]) &&
                drawing &&
                retry?.turnid === "m3" &&
                surface === "Agent";
            return { ok, detail: q({ kept, choice, failed, failedRow, drawing, retry, surface }) };
        });

        await run(`New board from this and Open on Boards land on Boards with Back: New board from this opens the Boards form on that request with Back to the agent; Open on Boards lands on ${BOARD} with Back; Back returns to the agent`, async () => {
            await page(
                h,
                `${changeTalk(ctx.needsId, `Object.assign(talk.turns.find((t) => t.id === "m3"), { state: "asks", reason: undefined, reply: "Does it belong on a new board?" });`)}
                return true;`
            );
            await polishWaitFor(h, rowIs(ctx.needsId, "asks"), WAIT_MS);
            await h.ev(`${ROW(ctx.needsId)}?.querySelector('[data-board-choice="new"]')?.click()`);
            const formed = await polishWaitFor(h, `!!${FORM} && !!${BACK}`, WAIT_MS);
            const formBack = await h.ev(text(BACK));
            await h.shot(SHOT("new-board", "form"));
            await h.ev(`${BACK}?.click()`);
            const returned = await polishWaitFor(h, `!${BOARDS_SURFACE} && !!${RV}`, WAIT_MS);
            // the row it came from, then Open on Boards on the other board's row, rejoined
            await page(h, `await feed({ boardid: ${q(ctx.boardId)}, what: "join", agenttabid: ${q(ctx.agentId)} }); return true;`);
            await showBoardsTab(h);
            await polishWaitFor(h, `!!${ROW(ctx.boardId)}`, WAIT_MS);
            await h.ev(`${ROW(ctx.boardId)}?.querySelector("[data-board-row-open]")?.click()`);
            const landed = await polishWaitFor(
                h,
                `${text(SWITCHER)} === ${q(BOARD)} && !!${BOARDS_SURFACE}?.querySelector(".excalidraw") && !!${BACK}`,
                WAIT_MS
            );
            await settleIn(h, BOARDS_SURFACE);
            const openBack = await h.ev(text(BACK));
            await h.shot(SHOT("open", "on-boards"));
            await h.ev(`${BACK}?.click()`);
            const back = await polishWaitFor(h, `!${BOARDS_SURFACE} && !!${RV}`, WAIT_MS);
            const after = { surface: await h.activeSurfaceLabel(), focusId: (await readPane(h)).focusId };
            const ok =
                formed &&
                formBack === `Back to ${AGENT_NAME}` &&
                returned &&
                landed &&
                openBack === `Back to ${AGENT_NAME}` &&
                back &&
                after.surface === "Agent" &&
                after.focusId === ctx.agentId;
            return { ok, detail: q({ formed, formBack, returned, landed, openBack, back, after }) };
        });

        await run(`toast silent while shown on Boards: with ${BOARD} shown on Boards its drawing raises no toast, while ${NEEDS_BOARD}'s, not shown, does`, async () => {
            await page(h, `B.selectBoard(fx.channelId, ${q(ctx.boardId)}); return true;`);
            await h.goto("boards");
            const onBoards = await polishWaitFor(h, `${text(SWITCHER)} === ${q(BOARD)}`, WAIT_MS);
            await clearToasts(h);
            await page(h, `${drawOn(ctx.boardId, "r5", "The merge queue")} return true;`);
            await polishNap(TOAST_WAIT_MS);
            const quiet = (await readPane(h)).toasts;
            await page(h, `${drawOn(ctx.needsId, "m4", "The cancel path")} return true;`);
            const other = await polishWaitFor(h, `!!${toastOn(DREW_ON(NEEDS_BOARD))}`, WAIT_MS);
            await h.shot(SHOT("silent", "on-boards"));
            const ok = onBoards && quiet.length === 0 && other;
            return { ok, detail: q({ onBoards, quiet, other }) };
        });

        await run("open from Boards: picking the tied board in the Boards switcher opens it on the Boards surface, the agent's tabs untouched, and no Back", async () => {
            const scratch = await page(
                h,
                `const info = await RpcApi.BoardStartCommand(TabRpcClient, {
                    channelid: fx.channelId, name: ${q(SCRATCH)}, about: { kind: "project", ref: "", title: "" },
                });
                // listed first, or the surface falls back to the project's most recently active board
                await B.loadBoardList(fx.channelId);
                B.selectBoard(fx.channelId, info.id);
                return info;`
            );
            ctx.scratchId = scratch.id;
            await h.goto("boards");
            const onBoards = await polishWaitFor(h, `${text(SWITCHER)} === ${q(SCRATCH)}`, WAIT_MS);
            await h.ev(`${SWITCHER}?.click()`);
            await polishWaitFor(h, `!!${switcherRow(ctx.boardId)}`, WAIT_MS);
            const before = await page(h, `return globalStore.get(W.workspaceAtom(${q(ctx.agentId)})).active;`);
            await h.ev(`${switcherRow(ctx.boardId)}?.click()`);
            const landed = await polishWaitFor(
                h,
                `${text(SWITCHER)} === ${q(BOARD)} && !!${BOARDS_SURFACE}?.querySelector(".excalidraw")`,
                WAIT_MS
            );
            await settleIn(h, BOARDS_SURFACE);
            const after = await page(h, `return globalStore.get(W.workspaceAtom(${q(ctx.agentId)})).active;`);
            const surface = await h.activeSurfaceLabel();
            const back = await h.ev(`!!${BACK}`);
            await h.shot(SHOT("open", "from-boards"));
            const ok = onBoards && landed && surface === "Boards" && after === before && !back;
            return { ok, detail: q({ onBoards, landed, surface, before, after, back }) };
        });

        await run("open from an agent: Back: off the agent, its request answering raises the drawer's toast, whose Open lands on Boards on that board with Back to the agent at the header's start and no workspace tab moved; Back outlives a board switch; Escape, then the button, focuses the agent on the Agent surface", async () => {
            await page(h, `W.activateWorkspaceTab(${q(ctx.agentId)}, "changes"); return true;`);
            await h.goto("cockpit");
            await clearToasts(h);
            await page(h, `${drawOn(ctx.boardId, "r6", "Who lands a merge")} return true;`);
            const toast = toastOn(DREW_ON(BOARD));
            const toasted = await polishWaitFor(h, `!!${toast}`, WAIT_MS);
            const toastText = await h.ev(text(toast));
            await h.ev(`${toast}?.querySelector("[data-notification-toast-action]")?.click()`);
            const landed = await polishWaitFor(
                h,
                `${text(SWITCHER)} === ${q(BOARD)} && !!${BOARDS_SURFACE}?.querySelector(".excalidraw") && !!${BACK}`,
                WAIT_MS
            );
            await settleIn(h, BOARDS_SURFACE);
            const header = await page(
                h,
                `const bar = ${BOARDS_SURFACE}?.querySelector("[data-surface-toolbar]");
                const first = [...(bar?.children ?? [])].find((el) => el.tagName !== "H1");
                return {
                    back: t(${BACK}),
                    atStart: first?.hasAttribute("data-boards-back") ?? false,
                    active: globalStore.get(W.workspaceAtom(${q(ctx.agentId)})).active,
                };`
            );
            const surface = await h.activeSurfaceLabel();
            await h.shot(SHOT("back", "header"));
            // a board switch on Boards keeps Back
            await h.ev(`${SWITCHER}?.click()`);
            await polishWaitFor(h, `!!${switcherRow(ctx.scratchId)}`, WAIT_MS);
            await h.ev(`${switcherRow(ctx.scratchId)}?.click()`);
            const switched = await polishWaitFor(h, `${text(SWITCHER)} === ${q(SCRATCH)}`, WAIT_MS);
            await settleIn(h, BOARDS_SURFACE);
            const keptBack = await h.ev(`!!${BACK}`);
            await h.ev(PRESS_ESCAPE);
            const escaped = await polishWaitFor(h, `!${BOARDS_SURFACE} && !!${RV}`, WAIT_MS);
            const afterEscape = { surface: await h.activeSurfaceLabel(), focusId: (await readPane(h)).focusId };
            const ok =
                toasted &&
                toastText === `${DREW_ON(BOARD)}From ${AGENT_NAME}'s briefingOpen` &&
                landed &&
                surface === "Boards" &&
                header.back === `Back to ${AGENT_NAME}` &&
                header.atStart &&
                header.active === "changes" &&
                switched &&
                keptBack &&
                escaped &&
                afterEscape.surface === "Agent" &&
                afterEscape.focusId === ctx.agentId;
            return { ok, detail: q({ toasted, toastText, landed, surface, header, switched, keptBack, escaped, afterEscape }) };
        });

        await run(`Terminal toast (Terminal-toast): the agent focused and shown as Terminal gets the drawer's toast though its Boards tab lists the board, and the toast's Open lands on Boards on ${BOARD} with Back to the agent`, async () => {
            await showBoardsTab(h);
            const terminal = await showView(h, false);
            await clearToasts(h);
            await page(h, `${drawOn(ctx.boardId, "r7", "The supervisor")} return true;`);
            const toast = toastOn(DREW_ON(BOARD));
            const toasted = await polishWaitFor(h, `!!${toast}`, WAIT_MS);
            const surfaceBefore = await h.activeSurfaceLabel();
            await h.shot(SHOT("terminal", "toast"));
            await h.ev(`${toast}?.querySelector("[data-notification-toast-action]")?.click()`);
            const landed = await polishWaitFor(
                h,
                `${text(SWITCHER)} === ${q(BOARD)} && !!${BOARDS_SURFACE}?.querySelector(".excalidraw") && !!${BACK}`,
                WAIT_MS
            );
            const back = await h.ev(text(BACK));
            await h.ev(`${BACK}?.click()`);
            const returned = await polishWaitFor(h, `!${BOARDS_SURFACE} && !!${SURF}?.querySelector("button[data-view-toggle]")`, WAIT_MS);
            const focusId = (await readPane(h)).focusId;
            const rendered = await showView(h, true);
            const ok =
                terminal &&
                toasted &&
                surfaceBefore === "Agent" &&
                landed &&
                back === `Back to ${AGENT_NAME}` &&
                returned &&
                focusId === ctx.agentId &&
                rendered;
            return { ok, detail: q({ terminal, toasted, surfaceBefore, landed, back, returned, focusId, rendered }) };
        });

        await run(`Edit takes the keyboard: with ${BOARD} on Boards, pressing Edit lets r arm the rectangle and 4 the ellipse with no click on the canvas`, async () => {
            await page(h, `B.selectBoard(fx.channelId, ${q(ctx.boardId)}); return true;`);
            await h.goto("boards");
            const canvas = await polishWaitFor(h, `!!${BOARDS_SURFACE}?.querySelector(".excalidraw")`, WAIT_MS);
            await settleIn(h, BOARDS_SURFACE);
            // a real click, which leaves the focus where the user's would
            const at = await h.ev(`(() => {
                const r = ${EDIT}?.getBoundingClientRect();
                return r ? { x: r.left + r.width / 2, y: r.top + r.height / 2 } : null;
            })()`);
            for (const type of ["mousePressed", "mouseReleased"]) {
                await h.cdp("Input.dispatchMouseEvent", { type, x: at?.x ?? 0, y: at?.y ?? 0, button: "left", clickCount: 1 });
            }
            const editing = await polishWaitFor(h, `!!${tool("rectangle")}`, WAIT_MS);
            await pressCanvasKey(h, { key: "r", code: "KeyR", keyCode: 82 });
            const rectangle = await h.ev(`${tool("rectangle")}?.checked ?? false`);
            await pressCanvasKey(h, { key: "4", code: "Digit4", keyCode: 52 });
            const ellipse = await h.ev(`${tool("ellipse")}?.checked ?? false`);
            await h.shot(SHOT("edit", "tool-keys"));
            await h.ev(`${EDIT}?.click()`);
            const ok = canvas && editing && rectangle && ellipse;
            return { ok, detail: q({ canvas, editing, rectangle, ellipse }) };
        });

        await run("no boards: the empty state names the palette path that asks for a board, Ctrl+P, the row, →, Ask a board about this…, and no Ctrl K", async () => {
            const cwd = join(ctx.dir, "empty");
            mkdirSync(cwd, { recursive: true });
            ctx.emptyProject = EMPTY_PROJECT;
            const channel = await createProject(h, EMPTY_PROJECT, cwd);
            await page(h, `globalStore.set(B.boardsChannelAtom, ${q(channel.oid)}); return true;`);
            await h.goto("boards");
            const HINT = `${BOARDS_SURFACE}?.querySelector("[data-boards-empty-hint]")`;
            const empty = await polishWaitFor(h, `!!${HINT}`, WAIT_MS);
            const hint = await h.ev(text(HINT));
            await h.shot(SHOT("empty", "hint"));
            const ok =
                empty &&
                !hint.includes("Ctrl K") &&
                ["Ctrl+P", "→", "Ask a board about this…"].every((part) => hint.includes(part));
            return { ok, detail: q({ empty, hint }) };
        });

        return steps;
    },
    async teardown(h, ctx) {
        const step = async (what, fn) => {
            try {
                await fn();
            } catch (e) {
                console.error(`${NAME} teardown: ${what} failed: ${e?.message ?? e}`);
            }
        };
        await step("close the Boards and Changes tabs", () =>
            ctx.agentId
                ? page(
                      h,
                      `W.closeWorkspaceTab(${q(ctx.agentId)}, "board");
                      W.closeWorkspaceTab(${q(ctx.agentId)}, "changes");
                      return true;`
                  )
                : null
        );
        // the width is stored, so left at PANE_PX it narrows every later scenario's transcript column
        await step("restore the pane width", () =>
            ctx.prevWidth != null ? page(h, `globalStore.set(W.workspaceWidthAtom, ${ctx.prevWidth}); return true;`) : null
        );
        await step("unpin the Boards project", () =>
            page(h, `globalStore.set(B.boardsChannelAtom, null); return true;`)
        );
        await step("drop the stubs and the toasts", () =>
            page(
                h,
                `for (const k of ${q(STUBBED)}) delete RpcApi[k];
                delete window.__boardsWorkspaceFx;
                globalStore.set(N.toastsAtom, []);
                return true;`
            )
        );
        await step("restore the roster", () => restoreRoster(h));
        await step("drop the focus", () => agentPage(h, `globalStore.set(agentsModel().focusIdAtom, undefined); return true;`));
        await step("close the tabs", () => closeTabs(h, ctx));
        await step("clear the viewport", () => h.cdp("Emulation.clearDeviceMetricsOverride", {}));
        for (const dir of ctx.boardDirs ?? []) {
            await step("remove a board", () => rmSync(dir, { recursive: true, force: true }));
        }
        for (const name of [ctx.project, ctx.emptyProject].filter(Boolean)) {
            await step("delete a project", () => h.rpc("deleteproject", { name }));
        }
        await step("remove the temp dir", () => rmSync(ctx.dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 }));
        await step("go home", () => h.goto("cockpit"));
    },
};

// The slim Board tab beside the agent (Link-tab), when the drawer's toast fires (Terminal-toast), and Back from Boards.
export const BOARDS_WORKSPACE_SCENARIOS = [boardsWorkspace];
