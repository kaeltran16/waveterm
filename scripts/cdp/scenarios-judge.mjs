// The /judge views (.superpowers/design/mini-judge): judge-working (the Judging board), judge-verdict (the Pane board),
// judge-terminal (the Judge view over the Terminal center) and judge-card (the cards in the Rendered transcript, the
// Main board). One fixture claude agent each (RBS_KIT, no brainstorm). The judge's records come from a judgelist stub on TabRpcClient, as scenarios-brainstorm-judge.mjs stubs
// brainstormjudgestop; a step changes them and publishes the real judge:update for the agent's block, which is what
// re-lists them. judgesend and judgestart are recorded and answered in the page, since no judge runs.

import { assistantText, userText } from "./agent-page-fixtures.mjs";
import { RBS_KIT } from "./scenarios-rendered-brainstorm.mjs";

const { scenario, agentPage, polishWaitFor, polishNap, RV, WAIT_MS } = RBS_KIT;

const PANE = `document.querySelector('aside[aria-label="Workspace"]')`;
const JUDGE = `document.querySelector("[data-judge-pane]")`;
const CENTER_JUDGE = `document.querySelector('[data-agent-center] [data-judge-pane="center"]')`;
const SWITCH = `document.querySelector('[role="group"][aria-label="Show terminal or judge"]')`;
const SHOT = (name, what) => `cdp-shots/${name}-${what}.png`;
// the stub's first answer, then a beat for the store to take it
const LIST_SETTLE_MS = 300;

const SUBJECT = "three targeted fixes";
const JUDGED_TS = new Date(2026, 11, 2, 13, 44).getTime();
const AT = "13:44";
const TOKENS = 29_000;
const CLAIMS = [
    { status: "held", claim: "All 32 sampled alarms reproduced.", evidence: "Re-ran five of them on bench_s3." },
    { status: "unverified", claim: "The 15 escalations are real catches.", evidence: "10 fire on first-seen for the planted hosts." },
    { status: "held", claim: "The replay cuts novelty by two thirds.", evidence: "The replay's output matches." },
];
const VERDICT = {
    stance: "agrees",
    headline: "Agrees with one doubt",
    why: "The fixes hold, but the 15 escalations may come from the planted hosts.",
    pick: { text: "Gate novelty by entity class on the tenant's own newness rate.", direction: "same" },
    claims: CLAIMS,
    alternative: { name: "Newness only supports", argument: "It keeps 5 of 15 escalations on this bench." },
};
const FAILED_REASON = "the judge's session was lost before it wrote its verdict";

const record = (ctx, id, state, over = {}) => ({
    id,
    session: "fixture-session",
    blockid: ctx.blockId,
    askedts: JUDGED_TS + 60_000,
    judgedts: JUDGED_TS,
    judgeduuid: "fixture-uuid",
    judgedtext: `Proposal: ${SUBJECT}`,
    subject: SUBJECT,
    cuttokens: TOKENS,
    state,
    startedts: Date.now() - 42_000,
    model: "opus",
    ...over,
});
const picking = (ctx, id = "j1") => record(ctx, id, "picking");
const done = (ctx, id = "j1", over = {}) =>
    record(ctx, id, "done", { pickts: Date.now() - 30_000, endts: Date.now(), verdict: VERDICT, ...over });
const failed = (ctx, id) => record(ctx, id, "failed", { endts: Date.now(), reason: FAILED_REASON });

// answers judgelist from window.__judgeRecords for the fixture's block, and records judgesend and judgestart
const stubJudge = (h, ctx) =>
    h.ev(`(() => {
        const c = window.TabRpcClient;
        if (!c) return false;
        if (c.__judgeOrig) return true;
        c.__judgeOrig = c.wshRpcCall;
        const call = c.wshRpcCall.bind(c);
        window.__judgeRecords = [];
        window.__judgeLists = 0;
        window.__judgeCalls = [];
        c.wshRpcCall = (command, data, opts) => {
            if (data?.blockid === ${JSON.stringify(ctx.blockId)}) {
                if (command === "judgelist") {
                    window.__judgeLists++;
                    return Promise.resolve(structuredClone(window.__judgeRecords));
                }
                if (command === "judgesend" || command === "judgestart") {
                    window.__judgeCalls.push({ command, data });
                    return Promise.resolve(null);
                }
            }
            return call(command, data, opts);
        };
        return true;
    })()`);

const unstubJudge = (h) =>
    h.ev(`(() => {
        const c = window.TabRpcClient;
        if (c?.__judgeOrig) {
            c.wshRpcCall = c.__judgeOrig;
            delete c.__judgeOrig;
        }
        return true;
    })()`);

// the server's records change: the stub answers the next list with them, and judge:update makes the page list
async function setRecords(h, ctx, records) {
    const before = await h.ev(`window.__judgeLists`);
    await h.ev(`window.__judgeRecords = ${JSON.stringify(records)}; true`);
    await h.rpc("eventpublish", { event: "judge:update", scopes: [`block:${ctx.blockId}`] });
    const listed = await polishWaitFor(h, `window.__judgeLists > ${before}`, WAIT_MS);
    await polishNap(LIST_SETTLE_MS);
    return listed;
}

// the stub in, then a first list with no judge: the page's own first list ran before the stub, against a server with
// no judge, so this is the list a later start is measured from
async function arrangeJudge(h, ctx) {
    if (!(await stubJudge(h, ctx))) throw new Error("no TabRpcClient to stub");
    if (!(await setRecords(h, ctx, []))) throw new Error("judge:update never made the page list the judges");
}

const ws = (h, ctx) =>
    agentPage(
        h,
        `const W = await mod("app/view/agents/workspacestore.ts");
        const s = globalStore.get(W.workspaceAtom(${JSON.stringify(ctx.agentId)}));
        return {
            tabs: s.tabs.map((t) => t.kind),
            active: s.active,
            unseen: s.unseen,
            judgeDot: document.querySelector('[data-workspace-tab="judge"] [data-workspace-tab-unseen]') != null,
        };`
    );

const openTab = (h, ctx, tab) =>
    agentPage(
        h,
        `const W = await mod("app/view/agents/workspacestore.ts");
        W.openWorkspaceTab(${JSON.stringify(ctx.agentId)}, ${JSON.stringify(tab)});
        return true;`
    );

const readWorking = (h) =>
    h.ev(`(() => {
        const flat = (el) => (el?.innerText ?? "").replace(/\\s+/g, " ").trim();
        const pane = ${JUDGE};
        const step = (key) => {
            const row = pane?.querySelector('[data-judge-step="' + key + '"]');
            const dot = row?.querySelector("[data-judge-step-dot]");
            return row
                ? { state: row.getAttribute("data-state"), facts: flat(row.querySelector("[data-judge-step-facts]")), pulse: dot?.classList.contains("pulse-dot") ?? false }
                : null;
        };
        return {
            where: pane?.getAttribute("data-judge-pane") ?? null,
            subject: flat(pane?.querySelector("[data-judge-working] [data-judge-subject]")),
            elapsed: flat(pane?.querySelector("[data-judge-elapsed]")),
            pick: step("pick"),
            check: step("check"),
        };
    })()`);

// the verdict's parts in the order the tab draws them
const VERDICT_PARTS = [
    "data-judge-chip",
    "data-judge-why",
    "data-judge-subject",
    "data-judge-pick",
    "data-judge-claim-count",
    "data-judge-claim",
    "data-judge-alternative",
    "data-judge-send",
    "data-judge-again",
    "data-judge-note",
];
const readVerdict = (h) =>
    h.ev(`(() => {
        const flat = (el) => (el?.innerText ?? "").replace(/\\s+/g, " ").trim();
        const pane = ${JUDGE};
        const body = pane?.querySelector("[data-judge-verdict]");
        const attrs = ${JSON.stringify(VERDICT_PARTS)};
        const order = [...(body?.querySelectorAll(attrs.map((a) => "[" + a + "]").join(",")) ?? [])]
            .map((el) => attrs.find((a) => el.hasAttribute(a)))
            .filter((a, i, all) => all[i - 1] !== a);
        return {
            order,
            chip: flat(body?.querySelector("[data-judge-chip]")),
            stance: body?.querySelector("[data-judge-chip]")?.getAttribute("data-judge-chip") ?? null,
            why: flat(body?.querySelector("[data-judge-why]")),
            subject: flat(body?.querySelector("[data-judge-subject]")),
            direction: flat(body?.querySelector("[data-judge-direction]")),
            pick: flat(body?.querySelector("[data-judge-pick]")),
            count: flat(body?.querySelector("[data-judge-claim-count]")),
            claims: [...(body?.querySelectorAll("[data-judge-claim]") ?? [])].map((c) => c.getAttribute("data-judge-claim")),
            alternative: flat(body?.querySelector("[data-judge-alternative]")),
            buttons: [...(body?.querySelectorAll("button:not([data-judge-subject])") ?? [])].map(flat),
            note: flat(body?.querySelector("[data-judge-note]")),
            failed: flat(pane?.querySelector("[data-judge-failed] [data-judge-reason]")),
            failedButtons: [...(pane?.querySelectorAll("[data-judge-failed] button:not([data-judge-subject])") ?? [])].map(flat),
        };
    })()`);

const calls = (h) => h.ev(`window.__judgeCalls ?? []`);

const click = (h, sel) =>
    h.ev(`(() => { const b = ${JUDGE}?.querySelector(${JSON.stringify(sel)}); if (!b) return false; b.click(); return true; })()`);

const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);

// a scenario whose stub goes before the kit's teardown; opts join the kit's (a transcript)
function judgeScenario(name, check, opts = {}) {
    const s = scenario(name, { noBrainstorm: true, ...opts }, async (h, ctx, step) => {
        await arrangeJudge(h, ctx);
        await check(h, ctx, step);
    });
    return {
        ...s,
        async teardown(h, ctx) {
            await unstubJudge(h).catch((e) => console.error(`${name} teardown: unstub failed: ${e?.message ?? e}`));
            await s.teardown(h, ctx);
        },
    };
}

const judgeWorking = judgeScenario("judge-working", async (h, ctx, step) => {
    await step("a list with no judge opens nothing", async () => {
        const w = await ws(h, ctx);
        return [!w.tabs.includes("judge"), w];
    });

    await step("a judge starting opens the Judge tab active: the subject line, step one active with its tokens, clock and pulsing dot, step two pending", async () => {
        const listed = await setRecords(h, ctx, [picking(ctx)]);
        const shown = await polishWaitFor(h, `${PANE}?.querySelector("[data-judge-working]") != null`, WAIT_MS);
        const w = await ws(h, ctx);
        const r = await readWorking(h);
        await h.shot(SHOT("judge-working", "judging"));
        const ok =
            listed &&
            shown &&
            w.active === "judge" &&
            r.where === "tab" &&
            r.subject === `Judging the agent's proposal at ${AT}: ${SUBJECT}` &&
            /^Opus · 0:4\d$/.test(r.elapsed) &&
            r.pick?.state === "active" &&
            /^29k tokens · 0:4\d$/.test(r.pick.facts) &&
            r.pick.pulse &&
            r.check?.state === "pending" &&
            r.check.facts === "" &&
            !r.check.pulse;
        return [ok, { listed, shown, ws: w, working: r }];
    });

    await step("the clock runs", async () => {
        const before = (await readWorking(h)).pick?.facts;
        await polishNap(1500);
        const after = (await readWorking(h)).pick?.facts;
        return [before != null && after != null && before !== after, { before, after }];
    });
});

const judgeVerdict = judgeScenario("judge-verdict", async (h, ctx, step) => {
    await step("a verdict landing while Diff is active leaves Diff active and dots the Judge tab", async () => {
        await setRecords(h, ctx, [picking(ctx)]);
        const started = await polishWaitFor(h, `${PANE}?.querySelector("[data-judge-working]") != null`, WAIT_MS);
        await openTab(h, ctx, { kind: "changes", selected: null });
        await setRecords(h, ctx, [done(ctx)]);
        const dotted = await polishWaitFor(h, `document.querySelector('[data-workspace-tab="judge"] [data-workspace-tab-unseen]') != null`, WAIT_MS);
        const w = await ws(h, ctx);
        await h.shot(SHOT("judge-verdict", "behind-diff"));
        return [started && dotted && w.active === "changes" && eq(w.unseen, ["judge"]) && w.judgeDot, { started, dotted, ws: w }];
    });

    await step("the landed verdict in the tab, in order: chip and why, the proposal line, its own pick, the claims under their count, the alternative, Send to agent and Judge again", async () => {
        const tabClicked = await h.ev(`(() => { const b = document.querySelector('[data-workspace-tab="judge"] button[role="tab"]'); b?.click(); return !!b; })()`);
        const shown = await polishWaitFor(h, `${JUDGE}?.querySelector("[data-judge-verdict]") != null`, WAIT_MS);
        const v = await readVerdict(h);
        const w = await ws(h, ctx);
        await h.shot(SHOT("judge-verdict", "pane"));
        const ok =
            tabClicked &&
            shown &&
            w.judgeDot === false &&
            eq(v.order, VERDICT_PARTS) &&
            v.stance === "agrees" &&
            v.chip === VERDICT.headline &&
            v.why === VERDICT.why &&
            v.subject === `On the agent's proposal at ${AT}: ${SUBJECT}` &&
            v.direction === "Same direction" &&
            v.pick === VERDICT.pick.text &&
            v.count === "1 unverified · 2 held" &&
            eq(v.claims, ["unverified", "held", "held"]) &&
            v.alternative === `${VERDICT.alternative.name}. ${VERDICT.alternative.argument}` &&
            eq(v.buttons, ["Send to agent", "Judge again"]) &&
            v.note === "The agent has not seen this";
        return [ok, { tabClicked, shown, ws: w, verdict: v }];
    });

    await step("Send to agent calls judgesend with the agent's block and the record, and the note turns to Sent to the agent", async () => {
        const clicked = await click(h, "[data-judge-send]");
        const noted = await polishWaitFor(h, `(${JUDGE}?.querySelector("[data-judge-note]")?.innerText ?? "").trim() === "Sent to the agent"`, WAIT_MS);
        const c = await calls(h);
        await h.shot(SHOT("judge-verdict", "sent"));
        const ok = clicked && noted && eq(c.filter((x) => x.command === "judgesend").map((x) => x.data), [{ blockid: ctx.blockId, id: "j1" }]);
        return [ok, { clicked, noted, calls: c }];
    });

    await step("Judge again calls judgestart with again and the record's id", async () => {
        const clicked = await click(h, "[data-judge-again]");
        let c = [];
        for (const start = Date.now(); Date.now() - start < WAIT_MS; await polishNap(150)) {
            c = await calls(h);
            if (c.some((x) => x.command === "judgestart")) break;
        }
        const ok = clicked && eq(c.filter((x) => x.command === "judgestart").map((x) => x.data), [{ blockid: ctx.blockId, again: true, earlier: "j1" }]);
        return [ok, { clicked, calls: c }];
    });

    await step("a failed judge shows its reason and Judge again in the tab", async () => {
        await setRecords(h, ctx, [done(ctx), failed(ctx, "j2")]);
        const shown = await polishWaitFor(h, `${JUDGE}?.querySelector("[data-judge-failed]") != null`, WAIT_MS);
        const v = await readVerdict(h);
        const w = await ws(h, ctx);
        await h.shot(SHOT("judge-verdict", "failed"));
        const ok = shown && w.active === "judge" && v.failed === `The judge failed: ${FAILED_REASON}` && eq(v.failedButtons, ["Judge again"]);
        return [ok, { shown, ws: w, failed: v.failed, buttons: v.failedButtons }];
    });
});

const switchTo = (h, label) =>
    h.ev(`(() => {
        const b = [...(${SWITCH}?.querySelectorAll("button") ?? [])].find((x) => x.innerText.trim() === ${JSON.stringify(label)});
        if (!b) return false;
        b.click();
        return true;
    })()`);
const pressed = (h) =>
    h.ev(`[...(${SWITCH}?.querySelectorAll("button") ?? [])].find((x) => x.getAttribute("aria-pressed") === "true")?.innerText.trim() ?? null`);
const terminalShown = (h, ctx) =>
    h.ev(`(() => { const t = document.querySelector('[data-agent-terminal="${ctx.agentId}"]'); return !!t && !t.classList.contains("hidden") && !t.classList.contains("invisible"); })()`);

const judgeTerminal = judgeScenario("judge-terminal", async (h, ctx, step) => {
    await step("in Terminal a judge starting opens the Judge view in the center, with the header's Terminal | Judge switch on Judge", async () => {
        await h.ev(`(() => {
            const b = document.querySelector("[data-cockpit-surface-wrap] button[data-view-toggle]");
            if (b?.getAttribute("aria-pressed") === "true") b.click();
            return true;
        })()`);
        const inTerminal = await polishWaitFor(h, `document.querySelector("[data-rendered-view]") == null`, WAIT_MS);
        await setRecords(h, ctx, [picking(ctx)]);
        const shown = await polishWaitFor(h, `${CENTER_JUDGE}?.querySelector("[data-judge-working]") != null`, WAIT_MS);
        const on = await pressed(h);
        const w = await ws(h, ctx);
        await h.shot(SHOT("judge-terminal", "judge-view"));
        return [inTerminal && shown && on === "Judge" && !w.tabs.includes("judge") && !(await terminalShown(h, ctx)), { inTerminal, shown, pressed: on, ws: w }];
    });

    await step("the header's Terminal returns to the terminal", async () => {
        const clicked = await switchTo(h, "Terminal");
        const gone = await polishWaitFor(h, `${CENTER_JUDGE} == null`, WAIT_MS);
        const term = await terminalShown(h, ctx);
        const on = await pressed(h);
        await h.shot(SHOT("judge-terminal", "terminal"));
        return [clicked && gone && term && on === "Terminal", { clicked, gone, terminal: term, pressed: on }];
    });

    await step("the header's Judge brings the Judge view back, and a verdict landing keeps it", async () => {
        const clicked = await switchTo(h, "Judge");
        const back = await polishWaitFor(h, `${CENTER_JUDGE} != null`, WAIT_MS);
        await setRecords(h, ctx, [done(ctx)]);
        const landed = await polishWaitFor(h, `${CENTER_JUDGE}?.querySelector("[data-judge-verdict]") != null`, WAIT_MS);
        await h.shot(SHOT("judge-terminal", "verdict"));
        return [clicked && back && landed && (await pressed(h)) === "Judge", { clicked, back, landed }];
    });
});

// --- judge-card: each record's card where its /judge was typed ---------------------------------------------------
// the transcript: the judged proposal, enough later turns to scroll it out of view, then a second proposal. Each
// card's /judge comes a minute after the message it judges, so it sits right after it
const MINUTE = 60_000;
const PROPOSAL = "Proposal: three targeted fixes";
const SECOND = "Second proposal: one gate for all three";
const JUDGED_TS2 = JUDGED_TS + 30 * MINUTE;
const SHOWN_IN_TAB = "Shown in the Judge tab";
const iso = (ts) => new Date(ts).toISOString();
const FILLER = "The replay keeps every escalation and cuts the noise on the quiet tenants. ".repeat(8);
const CARD_TRANSCRIPT = [
    userText("go ahead", { ts: iso(JUDGED_TS - 5 * MINUTE) }),
    assistantText(`Step 1 is done: all 32 sampled alarms reproduced.\n\n**${PROPOSAL}**`, { ts: iso(JUDGED_TS) }),
    ...Array.from({ length: 8 }, (_, i) => [
        userText(`question ${i}`, { ts: iso(JUDGED_TS + (2 + i) * MINUTE) }),
        assistantText(FILLER, { ts: iso(JUDGED_TS + (2 + i) * MINUTE + 10_000) }),
    ]).flat(),
    userText("and the gate?", { ts: iso(JUDGED_TS2 - MINUTE) }),
    assistantText(SECOND, { ts: iso(JUDGED_TS2) }),
];
const second = (ctx, id) =>
    done(ctx, id, { askedts: JUDGED_TS2 + MINUTE, judgedts: JUDGED_TS2, judgedtext: SECOND, subject: "one gate" });

const CARD = (id) => `${RV}?.querySelector('[data-judge-card-id="${id}"]')`;
const SCROLLER = `${RV}?.querySelector("[data-rendered-scroll]")`;
// the feed row holding a message's text
const ROW_OF = (text) =>
    `[...(${RV}?.querySelectorAll("[data-rendered-feed] [data-entry-index]") ?? [])].find((el) => el.innerText.includes(${JSON.stringify(text)}))`;

const readCard = (h, id) =>
    h.ev(`(() => {
        const flat = (el) => (el?.innerText ?? "").replace(/\\s+/g, " ").trim();
        const c = ${CARD(id)};
        if (!c) return null;
        const proposal = ${ROW_OF(PROPOSAL)};
        const next = ${ROW_OF("question 0")};
        const follows = (a, b) => !!a && !!b && (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0;
        return {
            mode: c.getAttribute("data-judge-card"),
            text: flat(c),
            height: Math.round(c.getBoundingClientRect().height),
            working: c.querySelector("[data-judge-working]") != null,
            verdict: c.querySelector("[data-judge-verdict]") != null,
            chip: flat(c.querySelector("[data-judge-chip]")),
            clock: flat(c.querySelector("[data-judge-card-clock]")),
            expanded: c.querySelector("[data-judge-card-fold]")?.getAttribute("aria-expanded") ?? null,
            reason: flat(c.querySelector("[data-judge-reason]")),
            failedButtons: [...c.querySelectorAll("[data-judge-failed] button:not([data-judge-subject])")].map(flat),
            afterProposal: follows(proposal, c) && follows(c, next),
        };
    })()`);

const showCard = (h, id) => h.ev(`(() => { ${CARD(id)}?.scrollIntoView({ block: "center" }); return true; })()`);

const toBottom = (h) =>
    h.ev(`(() => { const s = ${SCROLLER}; if (!s) return false; s.scrollTop = s.scrollHeight; return true; })()`);

// the proposal's row on screen in the transcript's scroller
const PROPOSAL_IN_VIEW = `(() => {
    const s = ${SCROLLER}?.getBoundingClientRect();
    const r = ${ROW_OF(PROPOSAL)}?.getBoundingClientRect();
    return !!s && !!r && r.top >= s.top - 1 && r.top < s.bottom - 20;
})()`;

const clickIn = (h, root, sel) =>
    h.ev(`(() => { const b = ${root}?.querySelector(${JSON.stringify(sel)}); if (!b) return false; b.click(); return true; })()`);

// scrolled to the end, the proposal is out of view; the link back brings it in
async function linkBack(h, root) {
    await toBottom(h);
    await polishNap(LIST_SETTLE_MS);
    const away = !(await h.ev(PROPOSAL_IN_VIEW));
    const clicked = await clickIn(h, root, "[data-judge-subject]");
    const shown = await polishWaitFor(h, PROPOSAL_IN_VIEW, WAIT_MS);
    return { away, clicked, shown, ok: away && clicked && shown };
}

const setCollapsed = (h, ctx, collapsed) =>
    agentPage(
        h,
        `const W = await mod("app/view/agents/workspacestore.ts");
        W.setWorkspaceCollapsed(${JSON.stringify(ctx.agentId)}, ${collapsed});
        return true;`
    );

const cardMode = (id, mode) => `${CARD(id)}?.getAttribute("data-judge-card") === ${JSON.stringify(mode)}`;

const judgeCard = judgeScenario(
    "judge-card",
    async (h, ctx, step) => {
        await step("with the Judge tab active the card right after the judged message is one row: the step at work and its clock, then the chip, each Shown in the Judge tab (the Judging and Pane boards)", async () => {
            await setRecords(h, ctx, [picking(ctx)]);
            const working = await polishWaitFor(h, cardMode("j1", "row"), WAIT_MS);
            await showCard(h, "j1");
            const w = await readCard(h, "j1");
            await h.shot(SHOT("judge-card", "row-working"));
            await setRecords(h, ctx, [done(ctx)]);
            const landed = await polishWaitFor(h, `${CARD("j1")}?.querySelector("[data-judge-chip]") != null`, WAIT_MS);
            await polishNap(LIST_SETTLE_MS);
            await showCard(h, "j1");
            const d = await readCard(h, "j1");
            await h.shot(SHOT("judge-card", "row-verdict"));
            const ok =
                working &&
                landed &&
                (await ws(h, ctx)).active === "judge" &&
                w.mode === "row" &&
                w.text.includes("Forming its own pick") &&
                /^0:4\d$/.test(w.clock) &&
                w.text.includes(SHOWN_IN_TAB) &&
                !w.working &&
                w.afterProposal &&
                d.mode === "row" &&
                d.chip === VERDICT.headline &&
                d.text.includes(SHOWN_IN_TAB) &&
                !d.verdict;
            return [ok, { working: w, landed: d }];
        });

        await step("the Judge tab's link back scrolls the judged message into view", async () => {
            const r = await linkBack(h, JUDGE);
            return [r.ok, r];
        });

        await step("with Diff selected the card grows in place into the full verdict, and its link back scrolls the judged message into view (the Main board)", async () => {
            const row = await readCard(h, "j1");
            await openTab(h, ctx, { kind: "changes", selected: null });
            const full = await polishWaitFor(h, cardMode("j1", "full"), WAIT_MS);
            await polishNap(LIST_SETTLE_MS * 2);
            await showCard(h, "j1");
            const c = await readCard(h, "j1");
            await h.shot(SHOT("judge-card", "full"));
            const link = await linkBack(h, CARD("j1"));
            const ok = full && c.verdict && c.chip === VERDICT.headline && c.height > row.height && c.afterProposal && link.ok;
            return [ok, { full, rowHeight: row.height, card: c, link }];
        });

        await step("with the Judge tab chosen but the pane collapsed the card shows the full verdict too", async () => {
            await openTab(h, ctx, { kind: "judge" });
            const row = await polishWaitFor(h, cardMode("j1", "row"), WAIT_MS);
            await setCollapsed(h, ctx, true);
            const full = await polishWaitFor(h, cardMode("j1", "full"), WAIT_MS);
            await polishNap(LIST_SETTLE_MS * 2);
            await showCard(h, "j1");
            const c = await readCard(h, "j1");
            await h.shot(SHOT("judge-card", "collapsed"));
            await setCollapsed(h, ctx, false);
            return [row && full && c.verdict, { row, full, card: c }];
        });

        await step("a second record folds the first to one row, and clicking the folded row opens it in place", async () => {
            await setRecords(h, ctx, [done(ctx), second(ctx, "j2")]);
            const folded = await polishWaitFor(h, cardMode("j1", "folded"), WAIT_MS);
            await polishNap(LIST_SETTLE_MS);
            const f = await readCard(h, "j1");
            const clicked = await clickIn(h, CARD("j1"), "[data-judge-card-fold]");
            const opened = await polishWaitFor(h, `${CARD("j1")}?.querySelector("[data-judge-verdict]") != null`, WAIT_MS);
            await polishNap(LIST_SETTLE_MS * 2);
            await showCard(h, "j1");
            const o = await readCard(h, "j1");
            await h.shot(SHOT("judge-card", "fold-open"));
            const ok =
                folded &&
                f.expanded === "false" &&
                !f.verdict &&
                f.chip === VERDICT.headline &&
                clicked &&
                opened &&
                o.mode === "full" &&
                o.expanded === "true" &&
                o.afterProposal &&
                o.height > f.height;
            return [ok, { folded: f, clicked, opened: o }];
        });

        await step("a failed record's card shows its reason and Judge again", async () => {
            await setRecords(h, ctx, [done(ctx), second(ctx, "j2"), failed(ctx, "j3")]);
            await openTab(h, ctx, { kind: "changes", selected: null });
            const shown = await polishWaitFor(h, `${CARD("j3")}?.querySelector("[data-judge-failed]") != null`, WAIT_MS);
            await polishNap(LIST_SETTLE_MS);
            await showCard(h, "j3");
            const c = await readCard(h, "j3");
            await h.shot(SHOT("judge-card", "failed"));
            const ok =
                shown &&
                c.mode === "full" &&
                c.reason === `The judge failed: ${FAILED_REASON}` &&
                eq(c.failedButtons, ["Judge again"]);
            return [ok, { shown, card: c }];
        });
    },
    { transcript: CARD_TRANSCRIPT }
);

export const JUDGE_SCENARIOS = [judgeWorking, judgeVerdict, judgeTerminal, judgeCard];
