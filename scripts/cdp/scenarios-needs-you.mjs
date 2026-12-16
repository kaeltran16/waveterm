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

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { agentPage, closeTabs, focusAgent, makeLiveAgent, makeTab, publishStatus } from "./agent-page-fixtures.mjs";
import { polishWaitFor } from "./scenarios-shared.mjs";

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
    await h.shot(`cdp-shots/${NAME}-4-chunk-open.png`);
    rec(
        "4. blocked chunk: it counts on Hub's badge, is a blocked row of Ctrl+P, and opens its initiative's Plan at the chunk",
        agree(needs, plus(base, { hub: 1 })) &&
            needs.row?.includes("blocked") &&
            landed &&
            same(hub, { effort: ctx.effortId, view: "plan", open: 2 }),
        JSON.stringify({ base, needs, landed, hub })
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

async function avatarStep(h, ctx, rec) {
    const agent = ctx.dialog;
    const item = agentItem(ctx, "agent-trust", agent, { text: TRUST_TEXT, channelid: CHANNEL, runid: RUN });
    await focusAgent(h, ctx.permission.tabId);
    await h.goto("usage");
    await listItems(h, [item]);
    const asks = await polishWaitFor(h, `window.__jarvisAvatarScene?.posture === "blocked-worker"`, WAIT_MS);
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
        JSON.stringify({ asks, trust, onTree, focused, chunk, onHub, hub })
    );
}

export const NEEDS_YOU_SCENARIOS = [
    {
        name: NAME,
        surface: "agent",
        async arrange(h) {
            const tag = Date.now().toString(36);
            const ctx = { tabIds: [], name: (what) => `needs-${what}-${tag}` };
            try {
                const { effortoid } = await h.rpc("effortcreate", {
                    title: EFFORT_TITLE,
                    project: "verify",
                    chunks: [{ label: "first" }, { label: CHUNK }],
                });
                ctx.effortId = effortoid;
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
            for (const step of [permissionStep, dialogStep, trustStep, chunkStep, kickoffStep, finalSteps, idleLineStep, avatarStep]) {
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
            if (ctx.dir) rmSync(ctx.dir, { recursive: true, force: true });
        },
    },
];
