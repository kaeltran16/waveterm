// needs-you: one list of what waits on you, read the same on every surface
// (docs/superpowers/specs/2026-12-16-needs-you-list-and-status-words-design.md). The agents are live ones (real tabs
// with no process, their reports published as a hook's), so each step goes through the roster the app builds itself.
//
// Steps: permission (a request opens and the agent reads asking in the tree, the header and the Cockpit, then working
// once its tool ran), dialog (the same for an agent the server's list names, which moves on at its next report).

import { agentPage, closeTabs, focusAgent, makeLiveAgent, publishStatus } from "./agent-page-fixtures.mjs";
import { polishWaitFor } from "./scenarios-shared.mjs";

const NAME = "needs-you";
const WAIT_MS = 10_000;
// under the 10 s poll, so a state read in time did not wait for it
const AT_ONCE_MS = 3_000;
// DEV_ATTENTION_ITEMS_KEY in frontend/app/view/agents/attentionstore.ts
const DEV_ITEMS_KEY = "wave:dev-attention-items";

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

const ASKING = { tree: "asking", header: "asking", tile: "asks", chip: "Asks you" };
const WORKING = { tree: "not asking", header: "working", tile: "working", chip: "Working" };
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

// the items the server's list gains, read at once rather than at the next poll
const listItems = (h, items) =>
    agentPage(
        h,
        `const { loadAttention } = await mod("app/view/agents/attentionstore.ts");
        localStorage.setItem(${JSON.stringify(DEV_ITEMS_KEY)}, ${JSON.stringify(JSON.stringify(items))});
        await loadAttention();
        return true;`
    );

async function permissionStep(h, ctx, rec) {
    const agent = ctx.permission;
    const before = await readWords(h, agent, WORKING, `cdp-shots/${NAME}-1-before`);
    const toolkey = `${NAME}-bash`;
    await h.rpc("agentpermission", {
        oref: `block:${agent.blockId}`,
        toolname: "Bash",
        toolinput: JSON.stringify({ command: "git status" }),
        toolkey,
        hassuggestions: true,
    });
    const open = await readWords(h, agent, ASKING, `cdp-shots/${NAME}-1-permission`);
    await publishStatus(h, ctx, agent.blockId, { state: "working", hook: "PostToolUse", toolkey });
    const after = await readWords(h, agent, WORKING, `cdp-shots/${NAME}-1-after`);
    rec(
        "1. permission: an agent whose permission request opens reads asking in the tree, the header and the Cockpit at once, and working again once its tool has run",
        same(before, WORKING) && same(open, ASKING) && same(after, WORKING),
        JSON.stringify({ before, open, after })
    );
}

async function dialogStep(h, ctx, rec) {
    const agent = ctx.dialog;
    await listItems(h, [
        {
            kind: "agent-dialog",
            key: `dialog:block:${agent.blockId}`,
            oref: `tab:${agent.tabId}`,
            source: "needs-you dialog",
            text: "Waiting at a prompt in its terminal",
            action: "Open",
            phaseidx: 0,
            waitingsince: ctx.lastTs + 1,
        },
    ]);
    const open = await readWords(h, agent, ASKING, `cdp-shots/${NAME}-2-dialog`);
    // the list still holds the item: only the report says the agent moved on
    ctx.lastTs += 1;
    await publishStatus(h, ctx, agent.blockId, { state: "working", hook: "PreToolUse" });
    const after = await readWords(h, agent, WORKING, `cdp-shots/${NAME}-2-after`);
    rec(
        "2. dialog: an agent the list says is at a prompt reads asking in the tree, the header and the Cockpit, and working at its next report, before the list drops the item",
        same(open, ASKING) && same(after, WORKING),
        JSON.stringify({ open, after })
    );
}

export const NEEDS_YOU_SCENARIOS = [
    {
        name: NAME,
        surface: "agent",
        async arrange(h) {
            const ctx = { tabIds: [] };
            try {
                const tag = Date.now().toString(36);
                ctx.permission = await makeLiveAgent(h, ctx, `needs-permission-${tag}`);
                ctx.dialog = await makeLiveAgent(h, ctx, `needs-dialog-${tag}`);
                await h.goto("agent");
                const listed = await polishWaitFor(
                    h,
                    `${WORDS(ctx.permission.tabId)}.tree != null && ${WORDS(ctx.dialog.tabId)}.tree != null`,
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
            const rec = (step, ok, detail) => steps.push({ step, ok, detail });
            if (ctx.arrangeError != null) {
                rec("arrange the fixture", false, ctx.arrangeError);
                return steps;
            }
            await permissionStep(h, ctx, rec);
            await dialogStep(h, ctx, rec);
            return steps;
        },
        async teardown(h, ctx) {
            await listItems(h, []).catch((e) => console.error(`${NAME} teardown: ${e?.message ?? e}`));
            await h.ev(`localStorage.removeItem(${JSON.stringify(DEV_ITEMS_KEY)})`);
            await closeTabs(h, ctx);
        },
    },
];
