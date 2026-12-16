// Shared fixtures for the Agent-surface review scenarios, so a scenario writes nothing into ~/.claude/projects.
// The record builders and the two writers are pure Node (tested beside this file); agentPage, setRoster,
// focusAgent, makeTab and closeTabs run against the dev app through h.ev / h.rpc.

import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { waveService, APP_MOD, VIEW_DEFAULT_KEY } from "./scenarios-shared.mjs";

export const FIXTURE_DIR = "C:\\arc-verify-agent-fixture";
const DEFAULT_SESSION_ID = "arc-verify-agent-session";

// the app's own module instances, and the app's one AgentsViewModel
const LIB = `
    ${APP_MOD}
    const { globalStore } = await mod("app/store/jotaiStore.ts");
    const WOS = await mod("app/store/wos.ts");
    const nap = (ms) => new Promise((r) => setTimeout(r, ms));
    const until = async (fn, ms = 5000) => {
        const end = Date.now() + ms;
        while (Date.now() < end) {
            if (await fn()) return true;
            await nap(50);
        }
        return false;
    };
    const flat = (el) => (el?.textContent ?? "").replace(/\\s+/g, " ").trim();
    // the nav rail, not the Agent tree: with no agent yet the Agent surface renders the launch hero and no tree
    const agentsModel = () => {
        const nav = document.querySelector("nav");
        const key = nav && Object.keys(nav).find((k) => k.startsWith("__reactFiber$"));
        for (let f = key ? nav[key] : null; f; f = f.return) {
            if (f.memoizedProps?.model?.pendingLaunchesAtom) return f.memoizedProps.model;
        }
        throw new Error("no AgentsViewModel above the nav rail");
    };
`;

export const agentPage = (h, body) => h.ev(`(async () => { ${LIB} ${body} })()`);

// The Cockpit header's "N on your turn" once its roll has settled. Its number is a TickNumber, which holds the
// leaving and the coming value while it rolls, so a mid-roll read runs them together ("12" for 1 -> 2). Settled: the
// tick holds one value and the text is the same over two frames. Waits up to ms; settled false means it never did,
// and text is the last read.
export const settledTurnCount = (h, ms) =>
    agentPage(
        h,
        `const look = () => {
            const el = document.querySelector("[data-cockpit-turn-count]");
            return { one: (el?.querySelector(".tabular-nums")?.children.length ?? 0) <= 1, text: flat(el) };
        };
        const frame = () => new Promise((r) => requestAnimationFrame(() => r()));
        let last = look();
        const settled = await until(async () => {
            const a = look();
            await frame();
            last = look();
            return a.one && last.one && a.text === last.text;
        }, ${ms});
        return { settled, text: last.text };`
    );

// the roster the page held before the first setRoster stays in the page, so a second scenario cannot overwrite it
export const setRoster = (h, roster) =>
    agentPage(
        h,
        `const D = await mod("app/view/agents/devmock.ts");
        if (!("__agentFixturePrev" in window)) window.__agentFixturePrev = globalStore.get(D.devMockAgentsAtom);
        globalStore.set(D.devMockAgentsAtom, ${JSON.stringify(roster)});
        return true;`
    );

export const restoreRoster = (h) =>
    agentPage(
        h,
        `const D = await mod("app/view/agents/devmock.ts");
        if ("__agentFixturePrev" in window) {
            globalStore.set(D.devMockAgentsAtom, window.__agentFixturePrev);
            delete window.__agentFixturePrev;
        }
        return true;`
    );

export const focusAgent = (h, id) =>
    agentPage(
        h,
        `const model = agentsModel();
        globalStore.set(model.focusIdAtom, ${JSON.stringify(id)});
        globalStore.set(model.surfaceAtom, "agent");
        return true;`
    );

// A fixture session idle when it is first seen starts on the Cockpit's Idle line, where it reads idle; off it, it reads
// your turn, or watching while its own work runs.
export const offIdleLine = (h, ids) =>
    agentPage(
        h,
        `const { undismissSession } = await mod("app/view/agents/cockpitsessionstore.ts");
        for (const id of ${JSON.stringify(ids)}) undismissSession(id);
        return true;`
    );

// the Settings default view for claude agents (Rendered unless set). A scenario built on the terminal pins it to
// "terminal" in arrange and calls restoreDefaultView in teardown; the first pin keeps the user's stored value. It is
// kept in sessionStorage, which outlives a reload between pin and restore: a value kept on window did not, and the
// restore then left the pin in the store for every later scenario.
const VIEW_PREV = JSON.stringify("__defaultViewPrev");
const VIEW_KEY = JSON.stringify(VIEW_DEFAULT_KEY);

export const pinDefaultView = (h, mode) =>
    agentPage(
        h,
        `const R = await mod("app/view/agents/renderedmode.ts");
        if (sessionStorage.getItem(${VIEW_PREV}) === null) {
            sessionStorage.setItem(${VIEW_PREV}, JSON.stringify(localStorage.getItem(${VIEW_KEY})));
        }
        globalStore.set(R.defaultViewModeAtom, ${JSON.stringify(mode)});
        return true;`
    );

export const restoreDefaultView = (h) =>
    agentPage(
        h,
        `const R = await mod("app/view/agents/renderedmode.ts");
        const saved = sessionStorage.getItem(${VIEW_PREV});
        if (saved !== null) {
            const prev = JSON.parse(saved);
            globalStore.set(R.defaultViewModeAtom, prev === null ? R.DEFAULT_VIEW_MODE : JSON.parse(prev));
            if (prev === null) localStorage.removeItem(${VIEW_KEY});
            sessionStorage.removeItem(${VIEW_PREV});
        }
        return true;`
    );

const SETTLE_MS = 1_500;
const SETTLE_CAP_MS = 10_000;
const MS_PER_MINUTE = 60_000;

// A focused fixture tab starts a plain shell whose startup output moves the block's last-output stamp to now, so the
// stamp is set back only once that output has settled: stamped and unchanged for SETTLE_MS. A shell that never
// prints, or never stops, ends at the cap and is stamped anyway. The header and rail clock is structuralNowAtom, so
// the clock is set with the stamp.
export const makeQuiet = (h, blockId, minutes) =>
    agentPage(
        h,
        `const { getLastOutputAtom } = await mod("app/view/agents/agentcontrollerstore.ts");
        const stamp = getLastOutputAtom(${JSON.stringify(blockId)});
        const start = Date.now();
        let last = globalStore.get(stamp);
        let since = start;
        while (Date.now() - start < ${SETTLE_CAP_MS}) {
            await nap(50);
            const cur = globalStore.get(stamp);
            if (cur !== last) {
                last = cur;
                since = Date.now();
            } else if (cur != null && Date.now() - since >= ${SETTLE_MS}) {
                break;
            }
        }
        const now = Date.now();
        globalStore.set(stamp, now - ${minutes} * ${MS_PER_MINUTE});
        globalStore.set(agentsModel().structuralNowAtom, now);
        return true;`
    );

const QUIET_ATTEMPTS = 3;

// a shell print after the stamp is set moves it back to now, so the stamp is set again until seen() holds. Returns
// the attempt count for the step's detail.
export async function quietUntil(h, blockId, minutes, seen) {
    for (let attempt = 1; ; attempt++) {
        await makeQuiet(h, blockId, minutes);
        if ((await seen()) || attempt >= QUIET_ATTEMPTS) return attempt;
    }
}

// A real tab made as launchAgent makes it: CreateTab, the block's meta, the tab's session meta. CreateTab's block comes
// with a shell controller and setmeta merges, so a caller that wants nothing to run passes controller: null in
// blockMeta. CreateTab is a wavesrv service call, which the page cannot
// reach cross-origin, so Node makes it. pending: true also adds a pending launch, which keeps the row booting.
export async function makeTab(h, ctx, { label, blockMeta = { view: "term" }, tabMeta = {}, pending = false }) {
    if (ctx.workspaceId == null) {
        const bootTab = String(await h.ev("window.TabRpcClient.routeId")).replace(/^tab:/, "");
        const wslist = await h.rpc("workspacelist", null);
        const ws = wslist.find((w) => (w.workspacedata?.tabids ?? []).includes(bootTab)) ?? wslist[0];
        ctx.workspaceId = ws.workspacedata.oid;
    }
    ctx.tabIds ??= [];
    const tabId = await waveService(h, "workspace", "CreateTab", [ctx.workspaceId, label, false]);
    ctx.tabIds.push(tabId);
    const tab = await waveService(h, "object", "GetObject", [`tab:${tabId}`]);
    const blockId = tab?.blockids?.[0];
    if (!blockId) throw new Error(`the new tab ${label} has no block`);
    await h.rpc("setmeta", { oref: `block:${blockId}`, meta: blockMeta });
    await h.rpc("setmeta", {
        oref: `tab:${tabId}`,
        meta: { "session:agent": "claude", "session:project": label, ...tabMeta },
    });
    await agentPage(
        h,
        `await WOS.reloadWaveObject(WOS.makeORef("block", ${JSON.stringify(blockId)}));
        if (${pending}) {
            const model = agentsModel();
            const launch = { tabId: ${JSON.stringify(tabId)}, blockId: ${JSON.stringify(blockId)}, name: ${JSON.stringify(label)},
                project: ${JSON.stringify(label)}, ts: Date.now(), runtime: "claude" };
            globalStore.set(model.pendingLaunchesAtom, [...globalStore.get(model.pendingLaunchesAtom), launch]);
        }
        return true;`
    );
    return { tabId, blockId };
}

// an agent:status as a hook publishes it: retained, so the live roster lists the agent, with a ts later than every
// earlier one, or the server drops it as stale
export async function publishStatus(h, ctx, blockId, fields) {
    const ts = Math.max(Date.now(), (ctx.lastTs ?? 0) + 1);
    ctx.lastTs = ts;
    const oref = `block:${blockId}`;
    await h.rpc("eventpublish", {
        event: "agent:status",
        scopes: [oref],
        persist: 1,
        data: { oref, agent: "claude", ts, ...fields },
    });
    return ts;
}

// A claude agent the live roster lists, working: a real tab whose block has no controller, so nothing runs in it and
// the server's own list says nothing of it. The live roster takes a terminal only with a cwd.
export async function makeLiveAgent(h, ctx, label, tabMeta = {}) {
    const agent = await makeTab(h, ctx, { label, blockMeta: { view: "term", controller: null, "cmd:cwd": "~" }, tabMeta });
    await publishStatus(h, ctx, agent.blockId, { state: "working", hook: "UserPromptSubmit" });
    return agent;
}

// best-effort, so one failed close does not strand the rest
export async function closeTabs(h, ctx) {
    const ids = ctx.tabIds ?? [];
    try {
        await agentPage(
            h,
            `const model = agentsModel();
            const ids = ${JSON.stringify(ids)};
            globalStore.set(model.pendingLaunchesAtom, globalStore.get(model.pendingLaunchesAtom).filter((p) => !ids.includes(p.tabId)));
            return true;`
        );
    } catch (e) {
        console.error(`closeTabs: drop the pending launches failed: ${e?.message ?? e}`);
    }
    for (const tabId of ids) {
        try {
            await waveService(h, "workspace", "CloseTab", [ctx.workspaceId, tabId, false]);
        } catch (e) {
            console.error(`closeTabs: close tab ${tabId} failed: ${e?.message ?? e}`);
        }
    }
    ctx.tabIds = [];
}

// Claude transcript records, one JSON line each. opts: cwd, sessionId, ts (an ISO string).
const record = (type, message, opts = {}, extra = {}) =>
    JSON.stringify({
        type,
        timestamp: opts.ts ?? new Date().toISOString(),
        cwd: opts.cwd ?? FIXTURE_DIR,
        sessionId: opts.sessionId ?? DEFAULT_SESSION_ID,
        message,
        ...extra,
    });

export const userText = (text, opts) => record("user", { role: "user", content: text }, opts);

// a `!` command in Claude Code's bash mode: its input record, then its output record
export const bashInput = (command, opts) => userText(`<bash-input>${command}</bash-input>`, opts);
export const bashOutput = (stdout, stderr, opts) =>
    userText(`<bash-stdout>${stdout}</bash-stdout><bash-stderr>${stderr}</bash-stderr>`, opts);

export const assistantText = (text, opts) =>
    record("assistant", { role: "assistant", content: [{ type: "text", text }] }, opts);

// one block of API message `id`: Claude Code writes each block of a message as its own record under the same id
export const assistantBlock = (id, block, opts) => record("assistant", { id, role: "assistant", content: [block] }, opts);

export const toolUse = (id, name, input, opts) =>
    record("assistant", { role: "assistant", content: [{ type: "tool_use", id, name, input }] }, opts);

export const toolResult = (id, text, { toolUseResult, isError, ...opts } = {}) =>
    record(
        "user",
        {
            role: "user",
            content: [
                { type: "tool_result", tool_use_id: id, content: text, ...(isError ? { is_error: true } : {}) },
            ],
        },
        opts,
        toolUseResult === undefined ? {} : { toolUseResult }
    );

// a successful Edit call and its result: a claude agent's changes count only the edits its transcript makes
export const editCall = (id, filePath, oldString, newString, opts) => [
    toolUse(id, "Edit", { file_path: filePath, old_string: oldString, new_string: newString }, opts),
    toolResult(id, "ok", opts),
];

// the user record Claude writes when a background task or subagent finishes
export const taskNotification = ({ taskId, toolUseId, status = "completed", summary = "", ...opts }) =>
    userText(
        [
            "<task-notification>",
            `<task-id>${taskId}</task-id>`,
            `<tool-use-id>${toolUseId}</tool-use-id>`,
            `<status>${status}</status>`,
            `<summary>${summary}</summary>`,
            "</task-notification>",
        ].join("\n"),
        opts
    );

export const interrupted = (opts) =>
    record("user", { role: "user", content: [{ type: "text", text: "[Request interrupted by user]" }] }, opts);

export const usage = ({ input = 0, output = 0, cacheRead = 0, cacheWrite = 0, model = "claude-opus-4-1", ...opts } = {}) =>
    record(
        "assistant",
        {
            role: "assistant",
            model,
            content: [],
            usage: {
                input_tokens: input,
                output_tokens: output,
                cache_read_input_tokens: cacheRead,
                cache_creation_input_tokens: cacheWrite,
            },
        },
        opts
    );

export function writeTranscript(dir, name, lines) {
    mkdirSync(dir, { recursive: true });
    const path = join(dir, `${name}.jsonl`);
    writeFileSync(path, lines.join("\n") + "\n");
    return path;
}

// GetSubagentsCommand looks for a session's children under <session>/subagents/agent-<id>.jsonl
export function writeSubagent(dir, name, agentId, lines) {
    return writeTranscript(join(dir, name, "subagents"), `agent-${agentId}`, lines);
}

// the meta file Claude Code writes beside a child's transcript: agentType, description, toolUseId (the spawning Agent
// call), requestShape ("background" or "foreground"), finished, stoppedByUser
export function writeSubagentMeta(dir, name, agentId, meta) {
    const subDir = join(dir, name, "subagents");
    mkdirSync(subDir, { recursive: true });
    const path = join(subDir, `agent-${agentId}.meta.json`);
    writeFileSync(path, JSON.stringify(meta));
    return path;
}
