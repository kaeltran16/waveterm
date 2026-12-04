// jira-sidebar: the ticket in the chunk sidebar (Task 10 of docs/superpowers/plans/2026-11-03-jira-integration.md, board
// ChunkSidebar). A done chunk that went out in a progress post carries a note "In a post to PAY-318" with a link to the
// comment, and the sidebar's breadcrumb ends with the key as a link. The run sheet's initiative line and the activity
// sheet these steps also read went with the sheet (2026-12-04 conductor dashboard).
// The dev app talks to the fake Jira in jira-fixtures.mjs through the real Go client.
import { connectFakeJira, seedTicketedInitiative, startFakeJira } from "./jira-fixtures.mjs";
import { polishNap, polishReload, polishWaitFor } from "./scenarios-shared.mjs";

const KEY = "PAY-318";
const PROJECT = "payments-api";
const TITLE = "verify jira-sidebar · Retry webhook delivery";
const STAGE = "Build";
const CHUNK = "Retry with backoff";
const CHUNKS = [{ label: CHUNK, status: "done" }, { label: "Give up after 6 attempts" }];
const POST_COMMENT = "Progress: 1 of 2 parts done.\n\nDone\n- Retry with backoff.";

const row = `[...document.querySelectorAll('[data-jarvis-brief-row="initiative"]')].find((r) => r.innerText.includes(${JSON.stringify(TITLE)}))`;
const SIDEBAR = `document.querySelector('[data-jarvis-chunk-sidebar]')`;
const CHUNK_ROW = `[...document.querySelectorAll('[data-jarvis-tracker-chunk]')].find((c) => c.getAttribute('data-jarvis-tracker-chunk') === ${JSON.stringify(CHUNK)})`;
const OPEN_ROW = `(() => { const r = ${row}; const t = [...(r?.querySelectorAll('span') ?? [])].find((s) => s.title?.startsWith(${JSON.stringify(TITLE)})); (t ?? r)?.click(); return !!r; })()`;

const oidOf = (summary) => summary.oref.replace(/^effort:/, "");

// the initiative's plan open and the chunk selected, whatever the Brief was showing before
async function openChunk(h) {
    if (await h.ev(`!!${SIDEBAR}`)) return true;
    if (!(await h.ev(`!!${CHUNK_ROW}`))) {
        await h.ev(OPEN_ROW);
        if (!(await polishWaitFor(h, `!!${CHUNK_ROW}`, 8000))) return false;
    }
    await h.ev(`${CHUNK_ROW}?.click()`);
    return polishWaitFor(h, `!!${SIDEBAR}`, 5000);
}

export const jiraSidebar = {
    name: "jira-sidebar",
    surface: "jarvis",
    async arrange(h) {
        const ctx = { oids: [] };
        try {
            // a run that died before its teardown leaves its initiative behind; it would match the row lookup
            for (const e of (await h.rpc("effortlist", { includearchived: true }))?.efforts ?? []) {
                if (e.title === TITLE) await h.rpc("effortdelete", { effortoid: oidOf(e) }).catch(() => {});
            }
            ctx.fake = await startFakeJira();
            ctx.restore = await connectFakeJira(h, ctx.fake);
            ctx.effortoid = await seedTicketedInitiative(h, { title: TITLE, project: PROJECT, key: KEY, chunks: CHUNKS });
            ctx.oids.push(ctx.effortoid);
            await h.rpc("effortmutate", {
                effortoid: ctx.effortoid,
                author: "you",
                ops: CHUNKS.map((c) => ({ op: "setChunkStage", chunk: c.label, stage: STAGE })),
            });
            // the post the sidebar reads back: the real Go path writes the notes and the comment url
            ctx.post = await h.rpc("jirapost", { effortoid: ctx.effortoid, comment: POST_COMMENT, donechunks: [CHUNK] });
            await polishReload(h);
        } catch (e) {
            ctx.arrangeError = String(e?.message ?? e);
        }
        return ctx;
    },
    async assert(h, ctx) {
        const steps = [];
        const rec = (step, ok, detail) => steps.push({ step, ok, detail });
        if (ctx.arrangeError != null || ctx.post?.commenturl == null) {
            rec("0. the ticketed initiative and its post were made", false, ctx.arrangeError ?? "no post");
            return steps;
        }
        const comment = ctx.post.commenturl;
        await h.goto("jarvis");
        if (!(await polishWaitFor(h, `!!${row}`, 8000))) await polishReload(h);
        if (!(await polishWaitFor(h, `!!${row}`, 15000))) {
            rec("0. the initiative shows on the Brief", false, ctx.effortoid);
            return steps;
        }

        // 1. the sidebar: the crumb ends with the key as a link, and the post note links to its comment
        const up = await openChunk(h);
        await polishNap(450);
        const side = await h.ev(`(() => {
            const s = ${SIDEBAR};
            const crumb = s?.querySelector('[data-jarvis-ticket-link]');
            const card = [...(s?.querySelectorAll('[data-jarvis-note-card]') ?? [])].find((c) => c.innerText.includes('In a post to'));
            const link = card?.querySelector('[data-jarvis-jira-comment-link]');
            return {
                crumb: crumb?.innerText.trim() ?? null,
                crumbHref: crumb?.getAttribute('href') ?? null,
                crumbLast: !!crumb && crumb.nextElementSibling == null,
                note: card?.innerText.replace(/\\s+/g, ' ').trim() ?? null,
                link: link?.innerText.trim() ?? null,
                linkHref: link?.getAttribute('href') ?? null,
            };
        })()`);
        await h.shot("cdp-shots/jira-sidebar-1-sidebar.png");
        rec(
            `1. the crumb ends "${KEY} ↗" linking to ${ctx.fake.url}/browse/${KEY}, and the post note reads "In a post to ${KEY} · you · <time>" with "View comment ↗" to the comment`,
            up &&
                side.crumb === `${KEY} ↗` &&
                side.crumbHref === `${ctx.fake.url}/browse/${KEY}` &&
                side.crumbLast &&
                /^In a post to PAY-318 you (\d{2}:\d{2}|\d{2}-\d{2})/.test(side.note ?? "") &&
                side.link === "View comment ↗" &&
                side.linkHref === comment,
            JSON.stringify({ up, side, comment })
        );

        return steps;
    },
    async teardown(h, ctx) {
        for (const effortoid of ctx.oids ?? []) {
            await h.rpc("effortdelete", { effortoid }).catch(() => {});
        }
        await ctx.restore?.().catch(() => {});
        await ctx.fake?.close();
        await h.goto("cockpit");
    },
};
