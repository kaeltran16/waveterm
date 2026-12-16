// needs-you: one list of what waits on you, read the same on every surface
// (docs/superpowers/specs/2026-12-16-needs-you-list-and-status-words-design.md). The agents are live ones (real tabs
// with no process, their reports published as a hook's), so each step goes through the roster the app builds itself.
//
// Each wait is read at the nav's two badges, in Ctrl+P's Needs you rows and as its agent's state. The server lists only
// an agent whose process runs, so an agent's item comes through the dev items key; the blocked chunk is the server's own.
//
// Steps: permission, dialog (both move on at the agent's next report), trust, blocked chunk, kickoff, a failed final
// stage its lead is on, the same once the lead sat idle for five minutes, a working agent off the Idle line, and an agent
// and a chunk opened from the avatar's panel.
//
// Then one state on every surface (10-16): a planning run, a failed final stage its lead has, a lead wrapping up and a
// held land, each a held run on real records (no session ever starts), with a fixture lead; an agent at a permission
// prompt and one on your turn. Each is read on Hub's row and tray, the Cockpit's tile and badges, the tree, the header,
// the run's page and Ctrl+P, and a step that fails names each surface whose word or count differs.
//
// Then live (17-19), a real claude on haiku in temp folders: asked to run a command, allowed, then refused; and one
// started in an untrusted folder, whose tab is closed. The first is started the way Arc starts a worker, so Arc trusts
// its folder (EnsureClaudeDirTrusted writes ~/.claude.json, as every run's worker does); the untrusted folder is never
// trusted, which the step reads back from that file without writing it.

import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { agentPage, closeTabs, focusAgent, makeLiveAgent, makeTab, publishStatus } from "./agent-page-fixtures.mjs";
import {
    arrangeHeldRun,
    closeWaitingTray,
    fstWriteRun,
    git,
    openAddressExpr,
    openWaitingTray,
    polishWaitFor,
    seedHeldRun,
    teardownHeldRuns,
    waveService,
} from "./scenarios-shared.mjs";

const NAME = "needs-you";
const WAIT_MS = 10_000;
// one attention poll and the load after it
const POLL_WAIT_MS = 15_000;
// under the 10 s poll, so a state read in time did not wait for it
const AT_ONCE_MS = 3_000;
// DEV_ATTENTION_ITEMS_KEY in frontend/app/view/agents/attentionstore.ts
const DEV_ITEMS_KEY = "wave:dev-attention-items";
const MIN = 60_000;

const CHANNEL = "5b1d7c40-2e3f-4a5b-8c6d-7e8f9a0b1c01";
const RUN = "5b1d7c40-2e3f-4a5b-8c6d-7e8f9a0b1c02";
const DAG = "5b1d7c40-2e3f-4a5b-8c6d-7e8f9a0b1c03";
const FINAL_TEXT = "The final stage failed on the merged result: needs-you step 2";
const EFFORT_TITLE = "Needs you fixture";
const CHUNK = "needs a go-ahead";
// a chunk left out of the plan, so the Plan switch counts 0/2 and not 0/3 (chunkCount)
const SKIPPED = "left out";
const KICKOFF_Q = "Where should the needs-you fixture land?";
const TRUST_TEXT = "Claude asks whether you trust this folder";

// what each surface says of the agent; the header is of the focused one
const WORDS = (id) => `(() => {
    const flat = (el) => (el?.textContent ?? "").replace(/\\s+/g, " ").trim();
    const row = document.querySelector('[data-agent-tree] [data-tree-agent="${id}"]');
    const tile = document.querySelector('[data-cockpit-thumb="${id}"]');
    return {
        tree: row == null ? null : [...row.querySelectorAll("span")].some((s) => flat(s) === "asking") ? "asking" : "not asking",
        header: flat(document.querySelector("[data-agent-header] [data-agent-state-pill]")) || null,
        tile: tile?.dataset.thumbState ?? null,
        chip: flat(tile?.querySelector("[data-state-chip]")) || null,
    };
})()`;

// reads the tree and header, then the Cockpit's tile, each once it says what is wanted or the wait is over
async function readWords(h, agent, want, shot) {
    const reads = (w) => Object.entries(w).map(([k, v]) => `${WORDS(agent.tabId)}.${k} === ${JSON.stringify(v)}`).join(" && ");
    await focusAgent(h, agent.tabId);
    await polishWaitFor(h, reads({ tree: want.tree, header: want.header }), AT_ONCE_MS);
    const { tree, header } = await h.ev(WORDS(agent.tabId));
    await h.shot(`${shot}-agent.png`);
    await h.goto("cockpit");
    await polishWaitFor(h, reads({ tile: want.tile, chip: want.chip }), AT_ONCE_MS);
    const { tile, chip } = await h.ev(WORDS(agent.tabId));
    await h.shot(`${shot}-cockpit.png`);
    return { tree, header, tile, chip };
}

const ASKING = { tree: "asking", header: "asking", tile: "asks", chip: "Asking" };
const WORKING = { tree: "not asking", header: "working", tile: "working", chip: "Working" };
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

const BADGES = `(() => {
    const at = (label) => Number(document.querySelector('nav button[aria-label="' + label + '"] .bg-asking')?.textContent ?? 0);
    return { cockpit: at("Cockpit"), hub: at("Hub") };
})()`;

const plus = (base, by) => ({ cockpit: base.cockpit + (by.cockpit ?? 0), hub: base.hub + (by.hub ?? 0) });
const badgesRead = (want) => `JSON.stringify(${BADGES}) === ${JSON.stringify(JSON.stringify(want))}`;

const ROWS = `[...document.querySelectorAll('[role="option"]')].map((r) => r.innerText.trim().split(/\\n+/).join(" | "))`;

// Ctrl+P on its Needs you scope
const openNeeds = async (h) => {
    await agentPage(h, `globalStore.set(agentsModel().paletteOpenAtom, true); return true;`);
    const scope = `document.querySelector('[data-palette-scope="needs"]')`;
    await polishWaitFor(h, `${scope} != null`, WAIT_MS);
    await h.ev(`${scope}?.click()`);
    await polishWaitFor(h, `${scope}?.getAttribute("aria-pressed") === "true"`, WAIT_MS);
};
const closePalette = async (h) => {
    await agentPage(h, `globalStore.set(agentsModel().paletteOpenAtom, false); return true;`);
    await polishWaitFor(h, `document.querySelector("[data-palette-scope]") == null`, WAIT_MS);
};

// the badges once they settle on want, and Ctrl+P's row naming text with the count its scope tab shows
async function readNeeds(h, want, text, shot, ms = AT_ONCE_MS) {
    await polishWaitFor(h, badgesRead(want), ms);
    const badges = await h.ev(BADGES);
    await openNeeds(h);
    const rows = await h.ev(ROWS);
    const tab = await h.ev(`document.querySelector('[data-palette-scope="needs"]')?.textContent ?? ""`);
    await h.shot(`${shot}-palette.png`);
    await closePalette(h);
    return { badges, row: rows.find((r) => r.includes(text)) ?? null, count: Number(/\d+$/.exec(tab)?.[0] ?? 0) };
}
// the two badges and the palette count one list
const agree = (n, want) => same(n.badges, want) && n.count === want.cockpit + want.hub;

// Enter on the palette row naming text
async function openRow(h, text) {
    await openNeeds(h);
    await h.ev(`[...document.querySelectorAll('[role="option"]')].find((r) => r.textContent.includes(${JSON.stringify(text)}))?.click()`);
}
const onAgent = (id) => `document.querySelector('[data-agent-tree] [data-tree-agent="${id}"]') != null &&
    document.querySelector("[data-agent-header]") != null`;
const focusedAgent = (h) => agentPage(h, `return globalStore.get(agentsModel().focusIdAtom) ?? null;`);

// the initiative tab Hub shows: whose it is, and the chunk open on its Plan
const hubInitiative = (h) =>
    agentPage(
        h,
        `const { HUB_PANE, tabKey } = await mod("app/view/agents/workspacemodel.ts");
        const { workspaceAtom } = await mod("app/view/agents/workspacestore.ts");
        const ws = globalStore.get(workspaceAtom(HUB_PANE));
        const tab = ws.tabs.find((t) => tabKey(t) === ws.active);
        return { effort: tab?.effortId ?? null, view: tab?.view ?? null, open: tab?.open ?? null };`
    );
const onHubInitiative = (h, effortId) => polishWaitFor(h, `document.querySelector('[data-hub-plan="${effortId}"]') != null`, WAIT_MS);

// the items the server's list gains at its next load
const setItems = (h, items) => h.ev(`localStorage.setItem(${JSON.stringify(DEV_ITEMS_KEY)}, ${JSON.stringify(JSON.stringify(items))})`);
const loadList = (h) => agentPage(h, `await (await mod("app/view/agents/attentionstore.ts")).loadAttention(); return true;`);
// the same, read at once rather than at the next poll
async function listItems(h, items) {
    await setItems(h, items);
    await loadList(h);
}

const agentItem = (ctx, kind, agent, over) => ({
    kind,
    key: `${kind.replace("agent-", "")}:block:${agent.blockId}`,
    oref: `tab:${agent.tabId}`,
    source: agent.label,
    text: "Waiting at a prompt in its terminal",
    action: "Open",
    phaseidx: 0,
    waitingsince: ctx.lastTs + 1,
    ...over,
});

async function permissionStep(h, ctx, rec) {
    const agent = ctx.permission;
    const before = await readWords(h, agent, WORKING, `cdp-shots/${NAME}-1-before`);
    const base = await h.ev(BADGES);
    const toolkey = `${NAME}-bash`;
    // the list is left to the request's own event to reload
    await setItems(h, [agentItem(ctx, "agent-permission", agent, { text: "Allow this command? git status", action: "Answer" })]);
    await h.rpc("agentpermission", {
        oref: `block:${agent.blockId}`,
        toolname: "Bash",
        toolinput: JSON.stringify({ command: "git status" }),
        toolkey,
        hassuggestions: true,
    });
    const needs = await readNeeds(h, plus(base, { cockpit: 1 }), agent.label, `cdp-shots/${NAME}-1-permission`);
    const open = await readWords(h, agent, ASKING, `cdp-shots/${NAME}-1-permission`);
    await setItems(h, []);
    await publishStatus(h, ctx, agent.blockId, { state: "working", hook: "PostToolUse", toolkey });
    const cleared = await polishWaitFor(h, badgesRead(base), AT_ONCE_MS);
    const after = await readWords(h, agent, WORKING, `cdp-shots/${NAME}-1-after`);
    rec(
        "1. permission: an agent whose permission request opens reads asking in the tree, the header and the Cockpit, counts on the Cockpit's badge and is an asking row of Ctrl+P, all at once; working again, and gone from the badge, once its tool has run",
        same(before, WORKING) &&
            agree(needs, plus(base, { cockpit: 1 })) &&
            needs.row?.includes("Allow this command? git status") &&
            needs.row.includes("asking") &&
            same(open, ASKING) &&
            cleared &&
            same(after, WORKING),
        JSON.stringify({ before, base, needs, open, cleared, after })
    );
}

async function dialogStep(h, ctx, rec) {
    const agent = ctx.dialog;
    await listItems(h, [agentItem(ctx, "agent-dialog", agent)]);
    const open = await readWords(h, agent, ASKING, `cdp-shots/${NAME}-2-dialog`);
    // the list still holds the item: only the report says the agent moved on
    ctx.lastTs += 1;
    await publishStatus(h, ctx, agent.blockId, { state: "working", hook: "PreToolUse" });
    const after = await readWords(h, agent, WORKING, `cdp-shots/${NAME}-2-after`);
    await listItems(h, []);
    rec(
        "2. dialog: an agent the list says is at a prompt reads asking in the tree, the header and the Cockpit, and working at its next report, before the list drops the item",
        same(open, ASKING) && same(after, WORKING),
        JSON.stringify({ open, after })
    );
}

async function trustStep(h, ctx, rec) {
    const agent = ctx.dialog;
    const base = await h.ev(BADGES);
    // in a run's channel, whose items Hub's badge used to take
    await listItems(h, [agentItem(ctx, "agent-trust", agent, { text: TRUST_TEXT, channelid: CHANNEL, runid: RUN })]);
    const needs = await readNeeds(h, plus(base, { cockpit: 1 }), agent.label, `cdp-shots/${NAME}-3-trust`);
    const words = await readWords(h, agent, ASKING, `cdp-shots/${NAME}-3-trust`);
    await focusAgent(h, ctx.permission.tabId);
    await h.goto("cockpit");
    await openRow(h, agent.label);
    const landed = await polishWaitFor(h, onAgent(agent.tabId), WAIT_MS);
    const focused = await focusedAgent(h);
    await listItems(h, []);
    rec(
        "3. trust: an agent asking whether its folder is trusted reads asking everywhere, counts on the Cockpit's badge though it names a run, and its Ctrl+P row opens the agent",
        agree(needs, plus(base, { cockpit: 1 })) &&
            needs.row?.includes(TRUST_TEXT) &&
            needs.row.includes("asking") &&
            same(words, ASKING) &&
            landed &&
            focused === agent.tabId,
        JSON.stringify({ base, needs, words, landed, focused })
    );
}

async function chunkStep(h, ctx, rec) {
    const base = await h.ev(BADGES);
    await h.rpc("effortmutate", {
        effortoid: ctx.effortId,
        author: "you",
        ops: [{ op: "setChunkStatus", chunk: CHUNK, status: "blocked", note: "needs: the user's go-ahead" }],
    });
    await loadList(h);
    const needs = await readNeeds(h, plus(base, { hub: 1 }), CHUNK, `cdp-shots/${NAME}-4-chunk`);
    await openRow(h, CHUNK);
    const landed = await onHubInitiative(h, ctx.effortId);
    const hub = await hubInitiative(h);
    const plan = await readUntil(h, `flat(document.querySelector('[data-hub-initiative-switch="plan"]'))`, (t) => /^Plan ?0\/2$/.test(t ?? ""), WAIT_MS);
    await h.shot(`cdp-shots/${NAME}-4-chunk-open.png`);
    rec(
        "4. blocked chunk: it counts on Hub's badge, is a blocked row of Ctrl+P, and opens its initiative's Plan at the chunk; the Plan switch leaves the skipped chunk out of its count",
        agree(needs, plus(base, { hub: 1 })) &&
            needs.row?.includes("blocked") &&
            landed &&
            same(hub, { effort: ctx.effortId, view: "plan", open: 2 }) &&
            /^Plan ?0\/2$/.test(plan ?? ""),
        JSON.stringify({ base, needs, landed, hub, plan })
    );
}

// a kickoff's form as its conductor writes it, waiting on its first question
function writeKickoff(ctx) {
    ctx.dir = mkdtempSync(join(tmpdir(), "verify-needs-you-"));
    const dir = join(ctx.dir, ".superpowers", "brainstorm", "needs-you");
    mkdirSync(dir, { recursive: true });
    const path = join(dir, "brainstorm.json");
    writeFileSync(
        path,
        JSON.stringify({
            v: 1,
            title: EFFORT_TITLE,
            spec: "",
            question: { n: 1, part: "landing", text: KICKOFF_Q, options: [{ label: "Initiative branch", detail: "", pick: true }, { label: "Straight to main", detail: "" }] },
            working: null,
            parts: [{ id: "landing", title: "Where it lands", state: "asked", body: "" }],
            history: [],
            done: false,
            check: null,
            run: null,
            kickoff: { effort: ctx.effortId, done: "", notdoing: "", failedif: "", landing: null },
        })
    );
    return path;
}

async function kickoffStep(h, ctx, rec) {
    const agent = ctx.kickoff;
    await h.goto("cockpit");
    const base = await h.ev(BADGES);
    await publishStatus(h, ctx, agent.blockId, { state: "idle", hook: "Stop" });
    await h.rpc("setmeta", { oref: `tab:${agent.tabId}`, meta: { "session:brainstorm": writeKickoff(ctx) } });
    const needs = await readNeeds(h, plus(base, { cockpit: 1 }), KICKOFF_Q, `cdp-shots/${NAME}-5-kickoff`, WAIT_MS);
    const words = await readWords(h, agent, ASKING, `cdp-shots/${NAME}-5-kickoff`);
    // the conductor takes the answer
    await publishStatus(h, ctx, agent.blockId, { state: "working", hook: "UserPromptSubmit" });
    const cleared = await polishWaitFor(h, badgesRead(base), AT_ONCE_MS);
    rec(
        "5. kickoff: one waiting on your answer counts on the Cockpit's badge and is an asking row of Ctrl+P, as its agent reads asking; it leaves once the agent works again",
        agree(needs, plus(base, { cockpit: 1 })) && needs.row?.includes("asking") && same(words, ASKING) && cleared,
        JSON.stringify({ base, needs, words, cleared })
    );
}

const finalFailed = (now) => {
    const common = { version: 1, meta: {}, createdts: now - 40 * MIN };
    return [
        {
            otype: "dag",
            oid: DAG,
            id: DAG,
            runid: RUN,
            channelid: CHANNEL,
            parallelism: 2,
            status: "blocked",
            failures: 0,
            updatedts: now - MIN,
            autonomous: false,
            tasks: [{ id: "t-1", label: "One task", state: "done", merged: true }],
            final: { state: "failed", round: 1, step: "step 2 of 3", startedts: now - 5 * MIN },
            ...common,
        },
        {
            otype: "run",
            oid: RUN,
            id: RUN,
            goal: "needs-you lead",
            title: "needs-you lead",
            mode: "orchestrator",
            status: "running",
            channeloid: CHANNEL,
            workspaceid: "",
            projectpath: "",
            phases: [],
            autonomous: false,
            dagoref: DAG,
            ...common,
        },
    ];
};

const LEAD_TEXT = (id) => `(document.querySelector('[data-cockpit-thumb="${id}"] [data-lead-text]')?.textContent ?? "").trim()`;

async function seedRun(h, ctx) {
    await agentPage(
        h,
        `const C = await mod("app/view/agents/cockpitsessionstore.ts");
        const objs = ${JSON.stringify(finalFailed(Date.now()))};
        for (const o of objs) WOS.updateWaveObject({ updatetype: "update", otype: o.otype, oid: o.oid, obj: o });
        globalStore.set(C.cockpitRunsAtom, (prev) => ({
            byChannel: { ...prev.byChannel, ${JSON.stringify(CHANNEL)}: [objs[1]] },
            fetchedAt: { ...prev.fetchedAt, ${JSON.stringify(CHANNEL)}: Date.now() },
            loadedAt: prev.loadedAt ?? Date.now(),
        }));
        return true;`
    );
    ctx.lead = await makeLiveAgent(h, ctx, ctx.name("lead"), { "jarvis:runoref": `run:${RUN}` });
    ctx.lead.label = ctx.name("lead");
}

const finalItem = { kind: "dag-blocked", key: `dag-blocked:${DAG}`, channelid: CHANNEL, runid: RUN, leadhas: true, source: "needs-you lead", text: FINAL_TEXT, why: "1 of 1 tasks done. The lead was woken for it.", action: "Review", phaseidx: 0 };

async function finalSteps(h, ctx, rec) {
    await seedRun(h, ctx);
    await h.goto("cockpit");
    await polishWaitFor(h, `${WORDS(ctx.lead.tabId)}.tile != null`, WAIT_MS);
    const base = await h.ev(BADGES);
    await listItems(h, [{ ...finalItem, waitingsince: Date.now() - MIN }]);
    const owner = await agentPage(
        h,
        `const { runWaitAtom } = await mod("app/view/agents/cockpitsessionstore.ts");
        const wait = runWaitAtom(${JSON.stringify(RUN)});
        await until(() => globalStore.get(wait) != null, ${AT_ONCE_MS});
        return globalStore.get(wait)?.owner ?? null;`
    );
    const leads = { text: await h.ev(LEAD_TEXT(ctx.lead.tabId)), chip: (await h.ev(WORDS(ctx.lead.tabId))).chip };
    await h.shot(`cdp-shots/${NAME}-6-lead-has.png`);
    const needs = await readNeeds(h, base, FINAL_TEXT, `cdp-shots/${NAME}-6-lead-has`);
    rec(
        "6. failed final, its lead on it: the wait is the lead's, whose tile reads Working and says nothing waits on you, and neither badge nor Ctrl+P counts it",
        owner === "lead" && !/waits on you/.test(leads.text) && leads.chip === "Working" && agree(needs, base) && needs.row == null,
        JSON.stringify({ base, owner, leads, needs })
    );

    const says = (text) => `${LEAD_TEXT(ctx.lead.tabId)} === ${JSON.stringify(text)}`;
    await publishStatus(h, ctx, ctx.lead.blockId, { state: "idle", hook: "Stop" });
    const timed = await agentPage(
        h,
        `const C = await mod("app/view/agents/cockpitsessionstore.ts");
        const M = await mod("app/view/agents/cockpitsessionmodel.ts");
        const key = ${JSON.stringify(finalItem.key)};
        const wait = () => globalStore.get(C.runWaitAtom(${JSON.stringify(RUN)}));
        await until(() => wait()?.minutesLeft === M.WAIT_TIMER_MIN, ${AT_ONCE_MS});
        const idle = { owner: wait()?.owner, left: wait()?.minutesLeft };
        globalStore.set(C.escalationStateAtom, (prev) => ({ ...prev, [key]: { ...prev[key], watchedMs: M.WAIT_TIMER_MS } }));
        C.stepCockpit(agentsModel());
        return idle;`
    );
    await polishWaitFor(h, says("Final failed · waits on you"), AT_ONCE_MS);
    const yours = { text: await h.ev(LEAD_TEXT(ctx.lead.tabId)), chip: (await h.ev(WORDS(ctx.lead.tabId))).chip };
    await h.shot(`cdp-shots/${NAME}-7-yours.png`);
    const after = await readNeeds(h, plus(base, { hub: 1 }), FINAL_TEXT, `cdp-shots/${NAME}-7-yours`);
    await listItems(h, []);
    rec(
        "7. the same once the lead sat idle for five minutes: the tile reads Your turn and 'Final failed · waits on you', Hub's badge counts it, and Ctrl+P lists it as blocked",
        same(timed, { owner: "lead", left: 5 }) &&
            yours.text === "Final failed · waits on you" &&
            yours.chip === "Your turn" &&
            agree(after, plus(base, { hub: 1 })) &&
            after.row?.includes("blocked"),
        JSON.stringify({ timed, yours, after })
    );
}

async function idleLineStep(h, ctx, rec) {
    const id = ctx.quiet.tabId;
    await h.goto("cockpit");
    const onLine = `document.querySelector('[data-idle-name="${id}"]') != null && document.querySelector('[data-cockpit-thumb="${id}"]') == null`;
    const idle = await polishWaitFor(h, onLine, WAIT_MS);
    await publishStatus(h, ctx, ctx.quiet.blockId, { state: "working", hook: "UserPromptSubmit" });
    const back = await polishWaitFor(
        h,
        `${WORDS(id)}.chip === "Working" && document.querySelector('[data-idle-name="${id}"]') == null`,
        AT_ONCE_MS
    );
    await h.shot(`cdp-shots/${NAME}-8-idle-line.png`);
    rec(
        "8. Idle line: an agent that booted idle is on it, and the turn it then starts gives it a tile, reading Working",
        idle && back,
        JSON.stringify({ idle, back, words: await h.ev(WORDS(id)) })
    );
}

const AVATAR = `document.querySelector('[aria-label="Jarvis condition"]')`;
const PEEK = `document.querySelector("[data-pet-peek]")`;
async function petRow(h, key, shot) {
    await h.ev(`${AVATAR}?.click()`);
    await polishWaitFor(h, `${PEEK}?.querySelector('[data-pet-row=${JSON.stringify(key)}]') != null`, WAIT_MS);
    const row = await h.ev(`(() => {
        const r = ${PEEK}?.querySelector('[data-pet-row=${JSON.stringify(key)}]');
        return r == null ? null : { text: r.textContent.replace(/\\s+/g, " ").trim(), acts: [...r.querySelectorAll("[data-pet-act]")].map((b) => b.textContent.trim()) };
    })()`);
    await h.shot(shot);
    await h.ev(`${PEEK}?.querySelector('[data-pet-act=${JSON.stringify(`${key}:open`)}]')?.click()`);
    return row;
}

// The avatar draws, and so publishes its scene, only while the window is in sight (windowsight.ts): a Final's window
// minimized, or a session locked, while the run goes on leaves the last frame up. So the step brings it back, as a
// user's return does: restored, and an input.
const OUT_OF_SIGHT = `document.documentElement.hasAttribute("data-out-of-sight")`;
async function inSight(h) {
    if (!(await h.ev(OUT_OF_SIGHT))) return "in sight";
    await h.ev(`window.__TAURI_INTERNALS__.invoke("plugin:window|unminimize", { label: "main" })`);
    await h.ev(`window.dispatchEvent(new PointerEvent("pointermove"))`);
    return (await polishWaitFor(h, `!${OUT_OF_SIGHT}`, WAIT_MS)) ? "brought back" : "out of sight";
}

async function avatarStep(h, ctx, rec) {
    const agent = ctx.dialog;
    const item = agentItem(ctx, "agent-trust", agent, { text: TRUST_TEXT, channelid: CHANNEL, runid: RUN });
    await focusAgent(h, ctx.permission.tabId);
    await h.goto("usage");
    await listItems(h, [item]);
    const sight = await inSight(h);
    const asks = await polishWaitFor(h, `window.__jarvisAvatarScene?.posture === "blocked-worker"`, WAIT_MS);
    const posture = await h.ev(`window.__jarvisAvatarScene?.posture ?? null`);
    const trust = await petRow(h, item.key, `cdp-shots/${NAME}-9-avatar-agent.png`);
    const onTree = await polishWaitFor(h, onAgent(agent.tabId), WAIT_MS);
    const focused = await focusedAgent(h);
    await polishWaitFor(h, `${PEEK} == null`, WAIT_MS);
    await h.goto("usage");
    const chunk = await petRow(h, `chunk:effort:${ctx.effortId}:${CHUNK}`, `cdp-shots/${NAME}-9-avatar-chunk.png`);
    const onHub = await onHubInitiative(h, ctx.effortId);
    const hub = await hubInitiative(h);
    await listItems(h, []);
    rec(
        "9. avatar: an agent's prompt lights its blocked-worker arc, and its panel's rows open the agent, though the prompt names a run, and the blocked chunk's initiative",
        asks &&
            trust?.text.includes("Folder trust") &&
            trust.text.includes(TRUST_TEXT) &&
            onTree &&
            focused === agent.tabId &&
            chunk?.text.includes("Blocked chunk") &&
            chunk.text.includes(CHUNK) &&
            onHub &&
            hub.effort === ctx.effortId,
        JSON.stringify({ sight, asks, posture, trust, onTree, focused, chunk, onHub, hub })
    );
}

// --- one state, read on every surface: each seeded once, on real records, and read where it shows ---

// a held run's next poll, Hub's briefing refresh and the tile's run load
const SURFACE_MS = 15_000;
const START_RPC = { timeout: 60_000 };

// what each surface says of one target, as a page expression: a word, or null where it does not show it
const HUB_ROW = (text) => `(() => {
    const region = document.querySelector('[data-jarvis-brief-region="sessions"]');
    const row = [...(region?.querySelectorAll('[data-jarvis-brief-row="session"]') ?? [])].find((r) => flat(r).includes(${JSON.stringify(text)}));
    return row == null ? null : flat(row.querySelector("[data-jarvis-run-state]"));
})()`;
const TRAY_ROW = (text) => `(() => {
    const row = [...document.querySelectorAll('[data-jarvis-waiting-tray] [data-jarvis-brief-row="queue"]')].find((r) => flat(r.querySelector("[data-jarvis-queue-title]")).includes(${JSON.stringify(text)}) || flat(r).includes(${JSON.stringify(text)}));
    return row == null ? null : flat(row.querySelector("[data-jarvis-queue-kind]"));
})()`;
const TILE = (id) => `(() => {
    const tile = document.querySelector('[data-cockpit-thumb="${id}"]');
    if (tile == null) return null;
    const lead = [...tile.querySelectorAll("[data-lead-text]")].find((e) => e.checkVisibility());
    return [flat(tile.querySelector("[data-state-chip]")), flat(lead)].filter(Boolean).join(" | ");
})()`;
const TREE_ROW = (id) => `(() => {
    const row = document.querySelector('[data-agent-tree] [data-tree-agent="${id}"]');
    if (row == null) return null;
    const line = row.querySelector("[data-tree-run-line]");
    if (line != null) return flat(line);
    // a plain agent's row says asking in words, and every standing by its dot
    const word = [...row.querySelectorAll("span")].map(flat).find((t) => /^(asking|your turn|working|watching|idle)$/.test(t));
    return [word, "dot:" + (row.querySelector("[data-status-dot]")?.dataset.statusDot ?? "none")].filter(Boolean).join(" ");
})()`;
const HEADER = `(() => {
    const head = document.querySelector("[data-agent-header]");
    if (head == null) return null;
    const asks = head.querySelector("[data-header-run-asks]");
    return [flat(head.querySelector("[data-agent-state-pill]")), asks == null ? "" : "asks " + flat(asks)].filter(Boolean).join(" | ");
})()`;
const RUN_PAGE = (runId) => `(() => {
    const page = document.querySelector('[data-workspace-run="${runId}"]');
    return page == null ? null : flat(page.querySelector("[data-workspace-run-state]"));
})()`;

// polls read until match passes or ms runs out, and returns the last read
async function readUntil(h, read, match, ms = SURFACE_MS) {
    let got = null;
    for (const end = Date.now() + ms; ; ) {
        got = await h.ev(`(() => { const flat = (el) => (el?.textContent ?? "").replace(/\\s+/g, " ").trim(); return ${read}; })()`).catch(() => null);
        if (match(got) || Date.now() > end) return got;
        await new Promise((r) => setTimeout(r, 250));
    }
}

// want: null is "does not show it", a string is a word the read holds (case aside), a list is every word it holds
const holds = (want) => (got) => {
    if (want === null) return got == null || got === "";
    const words = Array.isArray(want) ? want : [want];
    return got != null && words.every((w) => got.toLowerCase().includes(w.toLowerCase()));
};

// reads every surface the target shows on, each until it says what is wanted or its time runs out. { got, differs }:
// differs names each surface whose word or count is not the one wanted
async function readSurfaces(h, ctx, target, want, shot) {
    const got = {};
    const check = async (name, read) => {
        if (!(name in want)) return;
        got[name] = await readUntil(h, read, holds(want[name]));
    };
    await h.goto("jarvis");
    await check("hubRow", HUB_ROW(target.title));
    if ("tray" in want) {
        await openWaitingTray(h).catch(() => {});
        await check("tray", TRAY_ROW(target.title));
        await h.shot(`${shot}-hub.png`);
        await closeWaitingTray(h).catch(() => {});
    }
    const badges = plus(ctx.base, want.badges ?? {});
    got.badges = await readUntil(h, BADGES, (b) => same(b, badges));
    await h.goto("cockpit");
    await check("tile", TILE(target.tabId));
    await h.shot(`${shot}-cockpit.png`);
    await focusAgent(h, target.tabId);
    await check("tree", TREE_ROW(target.tabId));
    await check("header", HEADER);
    await h.shot(`${shot}-agent.png`);
    if (target.runId != null) {
        await h.ev(openAddressExpr(`run:${target.runId}`));
        await check("runPage", RUN_PAGE(target.runId));
        await h.shot(`${shot}-run.png`);
    }
    await openNeeds(h);
    const rows = await h.ev(ROWS);
    const tab = await h.ev(`document.querySelector('[data-palette-scope="needs"]')?.textContent ?? ""`);
    got.palette = rows.find((r) => r.includes(target.title)) ?? null;
    got.paletteCount = Number(/\d+$/.exec(tab)?.[0] ?? 0);
    await h.shot(`${shot}-palette.png`);
    await closePalette(h);
    const differs = Object.keys(want)
        .filter((name) => name !== "badges" && !holds(want[name])(got[name]))
        .map((name) => `${name}: says ${JSON.stringify(got[name])}, wants ${JSON.stringify(want[name])}`);
    if (!same(got.badges, badges)) differs.push(`badges: count ${JSON.stringify(got.badges)}, want ${JSON.stringify(badges)}`);
    if (got.paletteCount !== badges.cockpit + badges.hub) differs.push(`palette: counts ${got.paletteCount}, the badges ${badges.cockpit + badges.hub}`);
    if (!holds(want.palette ?? null)(got.palette)) differs.push(`palette: lists ${JSON.stringify(got.palette)}, wants ${JSON.stringify(want.palette ?? null)}`);
    return { got, differs: [...new Set(differs)] };
}

// a held run (an unborn repo, so no session ever starts) whose records say state, and a lead tab the window reads as
// its lead
async function heldRun(h, ctx, key, seed) {
    const title = `needs-you ${key} ${ctx.tag}`;
    let run;
    if (seed.plan === false) {
        const cwd = mkdtempSync(join(tmpdir(), `verify-held-${key}-`));
        run = { key, title, cwd, children: {} };
        (ctx.held ??= []).push(run);
        git(cwd, "init", "-q", "--initial-branch=main");
        const ws = (await h.rpc("workspacelist", null))[0].workspacedata.oid;
        run.channelId = (await h.rpc("createchannel", { name: `verify-held-${key}`, projectpath: cwd }, START_RPC)).oid;
        const made = await h.rpc("createrun", { channelid: run.channelId, workspaceid: ws, goal: title, runtime: "claude", mode: "orchestrator", deferstart: true });
        run.runId = made.run.id;
    } else {
        run = await arrangeHeldRun(h, ctx, { key, title, tasks: [{ id: "t-1", label: "one task" }] });
        await seedHeldRun(h, run, { "t-1": { state: "done", merged: true } }, seed.dag);
    }
    if (seed.run) await fstWriteRun(h, run.runId, (r) => ({ ...r, ...seed.run }));
    const lead = await makeLiveAgent(h, ctx, ctx.name(`lead-${key}`), { "jarvis:runoref": `run:${run.runId}` });
    return { title, runId: run.runId, tabId: lead.tabId };
}

const LAND_HELD = { state: "held", reason: "main moved under the run's branch" };
const CROSS_TOOLKEY = `${NAME}-cross`;

// the six states and what each surface says of them; a surface left out does not show that kind of thing. The badges
// are read against all six at once (CROSS_BADGES)
const CROSS = [
    {
        key: "planning",
        make: (h, ctx) => heldRun(h, ctx, "planning", { plan: false }),
        want: { hubRow: "planning", tray: null, tile: "planning", tree: "planning", header: "working", runPage: "planning" },
    },
    {
        key: "final-failed",
        make: (h, ctx) => heldRun(h, ctx, "final", { dag: { status: "blocked", final: { state: "failed", round: 1 } } }),
        want: {
            hubRow: ["final failed", "lead has it"],
            tray: null,
            tile: ["final failed", "lead has it"],
            tree: "final failed",
            header: "working",
            runPage: "final failed",
        },
    },
    {
        key: "wrapping-up",
        make: (h, ctx) => heldRun(h, ctx, "wrap", { dag: { status: "done", final: { state: "passed", round: 1 } } }),
        want: { hubRow: "lead wrapping up", tray: null, tile: "lead wrapping up", tree: "lead wrapping up", header: "working", runPage: "lead wrapping up" },
    },
    {
        key: "land-held",
        make: (h, ctx) =>
            heldRun(h, ctx, "land", {
                dag: { status: "done", final: { state: "passed", round: 1 } },
                run: { status: "done", land: LAND_HELD, completedts: Date.now() },
            }),
        want: {
            hubRow: ["land held", "waits on you"],
            tray: "land held",
            tile: ["land held", "waits on you"],
            tree: "land held",
            header: "working",
            runPage: "land held",
            palette: "land held",
        },
    },
    {
        key: "permission",
        async make(h, ctx) {
            const title = ctx.name("cross-permission");
            const agent = await makeLiveAgent(h, ctx, title);
            await listItems(h, [agentItem(ctx, "agent-permission", { ...agent, label: title }, { text: "Allow this command? git log", action: "Answer" })]);
            await h.rpc("agentpermission", { oref: `block:${agent.blockId}`, toolname: "Bash", toolinput: JSON.stringify({ command: "git log" }), toolkey: CROSS_TOOLKEY, hassuggestions: true });
            return { title, tabId: agent.tabId, blockId: agent.blockId };
        },
        want: { hubRow: "asking", tray: "ask", tile: "asking", tree: ["asking", "dot:asking"], header: "asking", palette: "asking" },
    },
    {
        key: "your-turn",
        async make(h, ctx) {
            const title = ctx.name("cross-turn");
            const agent = await makeLiveAgent(h, ctx, title);
            await publishStatus(h, ctx, agent.blockId, { state: "idle", hook: "Stop" });
            return { title, tabId: agent.tabId };
        },
        // Hub's Runs lists an agent only while it works or asks
        want: { hubRow: null, tray: null, tile: "your turn", tree: "dot:your-turn", header: "your turn" },
    },
];

// Hub's briefing is one slow load over every session, so the six states are seeded together and read after it: each
// badge then counts all six, which hold one wait of yours for each, the held land on Hub's and the prompt on the
// Cockpit's
const CROSS_BADGES = { hub: 1, cockpit: 1 };
const HUB_LOAD_MS = 120_000;

// Hub's rows once a briefing load that started after the seed has listed every run title; another load starts when one
// ends without them. { listed, ms }
async function hubLists(h, titles) {
    const t0 = Date.now();
    await h.goto("jarvis");
    const rows = `[${titles.map((t) => HUB_ROW(t)).join(", ")}]`;
    let listed = false;
    for (const end = Date.now() + HUB_LOAD_MS; !listed && Date.now() < end; ) {
        await agentPage(h, `const B = await mod("app/view/jarvis/briefingstore.ts"); if (!globalStore.get(B.briefingStateAtom).loading) B.loadBriefing(); return true;`);
        await agentPage(h, `const B = await mod("app/view/jarvis/briefingstore.ts"); await until(() => !globalStore.get(B.briefingStateAtom).loading, 25000); return true;`);
        listed = await readUntil(h, rows, (r) => Array.isArray(r) && r.every((w) => w != null), 2_000).then((r) => r?.every((w) => w != null) ?? false);
    }
    return { listed, ms: Date.now() - t0 };
}

async function crossSteps(h, ctx, rec) {
    await listItems(h, []);
    const base = await h.ev(BADGES);
    const targets = [];
    try {
        for (const state of CROSS) targets.push({ state, target: await state.make(h, ctx) });
    } catch (e) {
        rec("10. one state on every surface: seed the six states", false, String(e?.message ?? e));
        return;
    }
    ctx.base = plus(base, CROSS_BADGES);
    const runs = targets.filter((t) => t.target.runId != null).map((t) => t.target.title);
    const hub = await hubLists(h, runs);
    const counted = await readUntil(h, BADGES, (b) => same(b, ctx.base));
    await openNeeds(h);
    const tab = await h.ev(`document.querySelector('[data-palette-scope="needs"]')?.textContent ?? ""`);
    await closePalette(h);
    const palette = Number(/\d+$/.exec(tab)?.[0] ?? 0);
    rec(
        "10. one state on every surface: with the six seeded, Hub lists each run, and the two badges and Ctrl+P's count hold the two that wait on you",
        hub.listed && same(counted, ctx.base) && palette === ctx.base.cockpit + ctx.base.hub,
        JSON.stringify({ hub, base, counted, want: ctx.base, palette })
    );
    for (const [i, { state, target }] of targets.entries()) {
        const n = 11 + i;
        const label = `${n}. one state on every surface: ${state.key}`;
        try {
            const { got, differs } = await readSurfaces(h, ctx, target, state.want, `cdp-shots/${NAME}-${n}-${state.key}`);
            rec(`${label}: Hub's row and tray, the Cockpit's tile and badges, the tree, the header, the run's page and Ctrl+P say the same${differs.length ? ` (differs: ${differs.map((d) => d.split(":")[0]).join(", ")})` : ""}`, differs.length === 0, JSON.stringify({ differs, got }));
        } catch (e) {
            rec(label, false, String(e?.message ?? e));
        }
    }
    // its tool ran, as step 1's did, so the request retires
    for (const { target } of targets) {
        if (target.blockId != null) await publishStatus(h, ctx, target.blockId, { state: "working", hook: "PostToolUse", toolkey: CROSS_TOOLKEY });
    }
    await listItems(h, []);
}

// --- live: a real claude on haiku in a temp folder ---

// a session's start up to its first permission prompt
const UP_MS = 120_000;
// the first command keeps the tool running, so working shows between the allow and the next prompt
const LIVE_PROMPT =
    'Use the Bash tool to run exactly this command: node -e "setTimeout(() => console.log(1), 4000)". ' +
    'Only after you have seen its output, use the Bash tool again to run exactly: node -e "console.log(2)". ' +
    "Run nothing else, change no file, and do not explain.";
const permissionsOf = async (h, blockId) => ((await h.rpc("agentpermissionlist", null)) ?? []).filter((p) => p.oref === `block:${blockId}`);
const itemsOf = async (h, tabId, blockId) =>
    ((await h.rpc("getattention", null)).items ?? []).filter((it) => it.oref === `tab:${tabId}` || (it.key ?? "").endsWith(`block:${blockId}`));

// the request at the head of the agent's queue, once a new one is raised; null past ms
async function nextPermission(h, blockId, seen, ms) {
    for (const end = Date.now() + ms; Date.now() < end; ) {
        const p = (await permissionsOf(h, blockId)).find((x) => !seen.has(x.permid));
        if (p != null) return p;
        await new Promise((r) => setTimeout(r, 500));
    }
    return null;
}

// the agent's standing and what the tree, header and tile say, read in the page every frame until want holds or ms
const liveWords = (h, id, want, ms) =>
    agentPage(
        h,
        `const { standingsAtomFor } = await mod("app/view/agents/cockpitsessionstore.ts");
        const read = () => ({
            standing: globalStore.get(standingsAtomFor(agentsModel()))[${JSON.stringify(id)}] ?? null,
            header: flat(document.querySelector("[data-agent-header] [data-agent-state-pill]")) || null,
        });
        const t0 = Date.now();
        await until(() => read().standing === ${JSON.stringify(want)}, ${ms});
        return { ...read(), ms: Date.now() - t0 };`
    );

// an agent started the way Arc starts a worker, so Arc itself trusts its folder (EnsureClaudeDirTrusted), then made a
// top-level agent: its parent is a tab with no process, and a worker another agent started never reads your turn
async function startLiveAgent(h, ctx) {
    ctx.liveDir = mkdtempSync(join(tmpdir(), "verify-needs-you-live-"));
    const parent = await makeTab(h, ctx, { label: ctx.name("live-parent"), blockMeta: { view: "term", controller: null, "cmd:cwd": ctx.liveDir } });
    const started = await h.rpc("agentsstart", { fromoref: `block:${parent.blockId}`, prompt: LIVE_PROMPT, harness: "claude", model: "haiku", permissionmode: "default" }, START_RPC);
    ctx.tabIds.push(started.tabid);
    const tab = await waveService(h, "object", "GetObject", [`tab:${started.tabid}`]);
    const label = ctx.name("live");
    await h.rpc("setmeta", { oref: `tab:${started.tabid}`, meta: { "agent:parenttab": null, "session:label": label } });
    await h.rpc("setmeta", { oref: `block:${tab.blockids[0]}`, meta: { "agent:noticeowed": null } });
    return { tabId: started.tabid, blockId: tab.blockids[0], label };
}

async function liveSteps(h, ctx, rec) {
    let agent;
    try {
        agent = await startLiveAgent(h, ctx);
    } catch (e) {
        rec("17. live: start a claude agent on haiku", false, String(e?.message ?? e));
        return;
    }
    const seen = new Set();
    await listItems(h, []);
    const base = await h.ev(BADGES);
    const first = await nextPermission(h, agent.blockId, seen, UP_MS);
    if (first == null) {
        rec("17. live: the agent asks to run its command", false, JSON.stringify({ agent, permissions: await permissionsOf(h, agent.blockId) }));
        return;
    }
    seen.add(first.permid);
    const target = { title: agent.label, tabId: agent.tabId };
    const asked = await readSurfaces(h, { ...ctx, base }, target, { hubRow: "asking", tray: "ask", tile: "asking", tree: "asking", header: "asking", palette: "asking", badges: { cockpit: 1 } }, `cdp-shots/${NAME}-17-live-asks`);
    const listed = await itemsOf(h, agent.tabId, agent.blockId);
    await focusAgent(h, agent.tabId);
    await h.rpc("answeragentpermission", { oref: first.oref, permid: first.permid, choice: 0 });
    const allowed = await liveWords(h, agent.tabId, "working", AT_ONCE_MS);
    await h.shot(`cdp-shots/${NAME}-17-live-allowed.png`);
    rec(
        "17. live: a claude agent in default permission mode asked to run a command reads asking on every surface and is listed once; working as soon as it is allowed",
        asked.differs.length === 0 && listed.length === 1 && allowed.standing === "working" && allowed.header === "working",
        JSON.stringify({ differs: asked.differs, got: asked.got, listed: listed.map((i) => i.key), allowed })
    );

    const second = await nextPermission(h, agent.blockId, seen, UP_MS);
    if (second == null) {
        rec("18. live: refused, the agent reads your turn", false, `no second permission request: ${JSON.stringify(await permissionsOf(h, agent.blockId))}`);
        return;
    }
    await focusAgent(h, agent.tabId);
    await liveWords(h, agent.tabId, "asking", WAIT_MS);
    await h.rpc("answeragentpermission", { oref: second.oref, permid: second.permid, choice: second.choices.length - 1 });
    const refused = await liveWords(h, agent.tabId, "your-turn", AT_ONCE_MS);
    await h.goto("cockpit");
    const tile = await readUntil(h, TILE(agent.tabId), holds("your turn"), AT_ONCE_MS);
    await h.shot(`cdp-shots/${NAME}-18-live-refused.png`);
    const cleared = await polishWaitFor(h, badgesRead(base), AT_ONCE_MS);
    rec(
        "18. live: the same agent's next command refused reads your turn within a few seconds, on its tile and header, and leaves the badge",
        refused.standing === "your-turn" && refused.header === "your turn" && holds("your turn")(tile) && cleared,
        JSON.stringify({ refused, tile, cleared, badges: await h.ev(BADGES), base })
    );
}

// claude's config says whether it trusts a folder; read only, never written
function trustedInConfig(dir) {
    try {
        const cfg = JSON.parse(readFileSync(join(homedir(), ".claude.json"), "utf8"));
        const key = dir.replace(/\\/g, "/");
        return Object.entries(cfg.projects ?? {}).some(([k, v]) => k.toLowerCase() === key.toLowerCase() && v?.hasTrustDialogAccepted === true);
    } catch {
        return false;
    }
}

async function trustStepLive(h, ctx, rec) {
    ctx.trustDir = mkdtempSync(join(tmpdir(), "verify-needs-you-untrusted-"));
    await listItems(h, []);
    const base = await h.ev(BADGES);
    const label = ctx.name("live-trust");
    // a tab as the New agent dialog makes it: claude in the folder, no trust written by anyone
    const agent = await makeTab(h, ctx, {
        label,
        blockMeta: { view: "term", controller: "cmd", cmd: "claude", "cmd:args": ["--model", "haiku"], "cmd:shell": false, "cmd:jwt": true, "cmd:cwd": ctx.trustDir },
        tabMeta: { "session:label": label },
        // the New agent dialog's launch, which lists the agent before it reports anything
        pending: true,
    });
    await h.rpc("controllerresync", { tabid: agent.tabId, blockid: agent.blockId, forcerestart: true });
    let item = null;
    for (const end = Date.now() + UP_MS; item == null && Date.now() < end; ) {
        item = (await itemsOf(h, agent.tabId, agent.blockId)).find((i) => i.kind === "agent-trust") ?? null;
        if (item == null) await new Promise((r) => setTimeout(r, 500));
    }
    const asked = await readSurfaces(h, { ...ctx, base }, { title: label, tabId: agent.tabId }, { hubRow: "asking", tray: "ask", tile: "asking", tree: "asking", header: "asking", palette: "asking", badges: { cockpit: 1 } }, `cdp-shots/${NAME}-19-live-trust`);
    await waveService(h, "workspace", "CloseTab", [ctx.workspaceId, agent.tabId, false]);
    ctx.tabIds = ctx.tabIds.filter((id) => id !== agent.tabId);
    await h.goto("cockpit");
    const gone = await polishWaitFor(h, badgesRead(base), POLL_WAIT_MS);
    const left = await itemsOf(h, agent.tabId, agent.blockId);
    const trusted = trustedInConfig(ctx.trustDir);
    rec(
        "19. live: an agent started in an untrusted folder is listed for its trust prompt, reads asking everywhere, and leaves the list when its tab closes; the folder stays untrusted",
        item != null && asked.differs.length === 0 && gone && left.length === 0 && !trusted,
        JSON.stringify({ item: item?.key ?? null, differs: asked.differs, got: asked.got, gone, left: left.map((i) => i.key), trusted })
    );
}

export const NEEDS_YOU_SCENARIOS = [
    {
        name: NAME,
        surface: "agent",
        async arrange(h) {
            const tag = Date.now().toString(36);
            const ctx = { tag, tabIds: [], name: (what) => `needs-${what}-${tag}` };
            try {
                const { effortoid } = await h.rpc("effortcreate", {
                    title: EFFORT_TITLE,
                    project: "verify",
                    chunks: [{ label: "first" }, { label: CHUNK }, { label: SKIPPED }],
                });
                ctx.effortId = effortoid;
                await h.rpc("effortmutate", { effortoid, author: "you", ops: [{ op: "setChunkStatus", chunk: SKIPPED, status: "skipped" }] });
                for (const what of ["permission", "dialog", "kickoff"]) {
                    ctx[what] = { ...(await makeLiveAgent(h, ctx, ctx.name(what))), label: ctx.name(what) };
                }
                // booted to its prompt, so it was never seen at work
                ctx.quiet = await makeTab(h, ctx, { label: ctx.name("quiet"), blockMeta: { view: "term", controller: null, "cmd:cwd": "~" } });
                await publishStatus(h, ctx, ctx.quiet.blockId, { state: "idle", hook: "SessionStart" });
                await h.goto("agent");
                const listed = await polishWaitFor(
                    h,
                    [ctx.permission, ctx.dialog, ctx.kickoff, ctx.quiet].map((a) => `${WORDS(a.tabId)}.tree != null`).join(" && "),
                    WAIT_MS
                );
                if (!listed) throw new Error("the live roster does not list the fixture agents");
            } catch (e) {
                ctx.arrangeError = String(e?.message ?? e);
            }
            return ctx;
        },
        async assert(h, ctx) {
            const steps = [];
            const rec = (step, ok, detail) => steps.push({ step, ok: !!ok, detail });
            if (ctx.arrangeError != null) {
                rec("arrange the fixture", false, ctx.arrangeError);
                return steps;
            }
            for (const step of [permissionStep, dialogStep, trustStep, chunkStep, kickoffStep, finalSteps, idleLineStep, avatarStep, crossSteps, liveSteps, trustStepLive]) {
                await step(h, ctx, rec);
            }
            return steps;
        },
        async teardown(h, ctx) {
            const step = (what, fn) => fn().catch((e) => console.error(`${NAME} teardown: ${what}: ${e?.message ?? e}`));
            await step("close the palette", () => closePalette(h));
            await step("clear the list", () => listItems(h, []));
            await step("drop the list's key", () => h.ev(`localStorage.removeItem(${JSON.stringify(DEV_ITEMS_KEY)})`));
            await step("drop the run", () =>
                agentPage(
                    h,
                    `const C = await mod("app/view/agents/cockpitsessionstore.ts");
                    globalStore.set(C.cockpitRunsAtom, (prev) => {
                        const { [${JSON.stringify(CHANNEL)}]: _r, ...byChannel } = prev.byChannel;
                        const { [${JSON.stringify(CHANNEL)}]: _f, ...fetchedAt } = prev.fetchedAt;
                        return { ...prev, byChannel, fetchedAt };
                    });
                    for (const [otype, oid] of [["run", ${JSON.stringify(RUN)}], ["dag", ${JSON.stringify(DAG)}]]) WOS.updateWaveObject({ updatetype: "delete", otype, oid });
                    return true;`
                )
            );
            if (ctx.effortId) await step("delete the initiative", () => h.rpc("effortdelete", { effortoid: ctx.effortId }));
            await closeTabs(h, ctx);
            await teardownHeldRuns(h, ctx, NAME);
            for (const dir of [ctx.dir, ctx.liveDir, ctx.trustDir].filter(Boolean)) {
                await step(`remove ${dir}`, async () => rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 }));
            }
        },
    },
];
