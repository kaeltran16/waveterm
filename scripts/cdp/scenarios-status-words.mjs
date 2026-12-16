// status-words: one word per state, the same on every surface (docs/reference/status-words.md).
//
// Steps: standing (an agent at its prompt is your turn until it is dismissed to the Cockpit's Idle line, then idle).

import { agentPage, closeTabs, makeLiveAgent, publishStatus } from "./agent-page-fixtures.mjs";
import { polishWaitFor } from "./scenarios-shared.mjs";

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
            return steps;
        },
        async teardown(h, ctx) {
            await closeTabs(h, ctx);
        },
    },
];
