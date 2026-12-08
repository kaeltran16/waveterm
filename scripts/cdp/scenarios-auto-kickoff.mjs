// auto-kickoff: a scenario of the autonomous initiatives plan (docs/superpowers/plans/2026-12-02-autonomous-initiative-pipeline.md).
// An autonomous initiative's kickoff in the brainstorm pane (boards KickoffLanding and KickoffHandoff): the landing
// question marks the conductor's pick, and the done kickoff skips the builder check for an approve bar whose Hand off
// sends the record to the initiative. The effortauto RPC is held, so no conductor or initiative is touched.

import { appendFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { assistantText, userText } from "./agent-page-fixtures.mjs";
import { BS_KIT } from "./scenarios-brainstorm.mjs";
import { RBS_KIT } from "./scenarios-rendered-brainstorm.mjs";
import { NEW_RUN } from "./scenarios-shared.mjs";

const TOPIC = "auto-kickoff";
const NAME = "auto-kickoff";
const EFFORT = "0b6c2f4e-7d1a-4e58-9c3b-a2f1e0d9c8b7";

const RECORD = {
    effort: EFFORT,
    done: "An initiative started in the mode reaches landed code with no input after the kickoff, through an Arc restart.",
    notdoing: "Changing today's flow; Arc creating its own initiatives; a spending cap.",
    failedif: "It keeps growing unnoticed, or a chunk lands without review and Verify.",
};
const LANDING_Q = {
    n: 6,
    part: "landing",
    text: "Where should its work land?",
    why: "About 9 chunks, 3 of them in the merge code, and none is useful before the rest lands.",
    options: [
        {
            label: "Initiative branch",
            detail: "Synced with main before each chunk; you merge it once at the end.",
            pick: true,
            pros: ["Main never holds half the feature."],
            cons: ["One review at the end, of the whole branch."],
        },
        {
            label: "Straight to main",
            detail: "Each chunk lands as it finishes and is in use at once.",
            pros: ["Every chunk is in use the moment it lands."],
            cons: ["Main carries a half-built mode until the last chunk."],
        },
    ],
};
const PARTS = [
    { id: "done", title: "Done when", state: "yours", body: RECORD.done },
    { id: "notdoing", title: "Not doing", state: "yours", body: RECORD.notdoing },
    { id: "failedif", title: "Failed if", state: "yours", body: RECORD.failedif },
    { id: "landing", title: "Where it lands", state: "asked", body: "" },
];
const HISTORY = [
    { kind: "question", n: 5, q: "What would make it a failure even if it works?", a: RECORD.failedif, into: ["failedif"] },
];
const file = (over) => ({
    v: 1,
    title: "Autonomous initiatives",
    spec: "",
    question: LANDING_Q,
    working: null,
    parts: PARTS,
    history: HISTORY,
    done: false,
    check: null,
    run: null,
    kickoff: { ...RECORD, landing: null },
    ...over,
});
const ASKING = file({});
const done = (landing) =>
    file({
        question: null,
        done: true,
        parts: PARTS.map((p) => (p.id === "landing" ? { ...p, state: "yours", body: "The initiative branch." } : p)),
        history: [...HISTORY, { kind: "question", n: 6, q: LANDING_Q.text, a: "Initiative branch", into: ["landing"], options: LANDING_Q.options, picked: 0 }],
        kickoff: { ...RECORD, landing },
    });
const UNLANDED = done(null);
const DONE = done("branch");

const ROWS = [
    ["Done when", RECORD.done],
    ["Not doing", RECORD.notdoing],
    ["Failed if", RECORD.failedif],
    ["Lands on", "The initiative branch, merged once at the end."],
];
const REFUSED = "verify: initiative has no chunks";

// holds every effortauto call (recorded, never answered until released) and records each line typed to an agent
const HOLD_INSTALL = `(() => {
    const c = window.TabRpcClient;
    if (!c) return false;
    if (c.__kickoffOrig) return true;
    c.__kickoffOrig = c.wshRpcCall;
    const call = c.wshRpcCall.bind(c);
    window.__kickoff = { auto: [], typed: [], release: null };
    c.wshRpcCall = (command, data, opts) => {
        if (command === "agentprompt") window.__kickoff.typed.push(data?.text);
        if (command !== "effortauto") return call(command, data, opts);
        window.__kickoff.auto.push(data);
        return new Promise((_, reject) => (window.__kickoff.release = reject));
    };
    return true;
})()`;
const HOLD_REFUSE = `(() => {
    window.__kickoff?.release?.(new Error(${JSON.stringify(REFUSED)}));
    return window.__kickoff?.release != null;
})()`;
const HOLD_REMOVE = `(() => {
    const c = window.TabRpcClient;
    window.__kickoff?.release?.(new Error("verify: released"));
    if (c?.__kickoffOrig) {
        c.wshRpcCall = c.__kickoffOrig;
        delete c.__kickoffOrig;
    }
    return true;
})()`;

const { bsBoardScenario, bsWrite, bsUntil, bsBrief, polishNap, BS_PANE } = BS_KIT;

const BAR = `${BS_PANE}?.querySelector("[data-brainstorm-kickoff-bar]")`;
const readKickoff = (h) =>
    h.ev(`(() => {
        const flat = (el) => (el?.innerText ?? "").replace(/\\s+/g, " ").trim();
        const pane = ${BS_PANE};
        const bar = ${BAR};
        const handoff = bar?.querySelector("[data-brainstorm-handoff]");
        const question = pane?.querySelector("[data-brainstorm-question]");
        return {
            bar: bar != null,
            rows: [...(bar?.querySelectorAll("[data-brainstorm-kickoff-row]") ?? [])].map((r) => [
                r.getAttribute("data-brainstorm-kickoff-row"),
                flat(r.lastElementChild),
            ]),
            title: flat(bar?.querySelector("[data-brainstorm-approve-title]")),
            line: flat(bar?.querySelector("[data-brainstorm-approve-line]")),
            reason: flat(bar?.querySelector("[data-brainstorm-approve-reason]")),
            error: flat(bar?.querySelector("[data-brainstorm-error]")),
            handoff: handoff ? { text: flat(handoff), disabled: handoff.disabled } : null,
            keepTalking: [...(bar?.querySelectorAll("button") ?? [])].some((b) => flat(b) === "Keep talking"),
            checkBtn: pane?.querySelector("[data-brainstorm-check-btn]") != null,
            approveRun: pane?.querySelector("[data-brainstorm-approve]") != null,
            picked: [...(question?.querySelectorAll("[data-brainstorm-option][data-pick]") ?? [])].map((o) =>
                flat(o.querySelector("[data-brainstorm-option-label]"))
            ),
            conductorPicks: (flat(question).match(/Conductor’s pick/g) ?? []).length,
            agentPicks: (flat(question).match(/Agent’s pick/g) ?? []).length,
            newRunOpen: (${NEW_RUN}) != null,
        };
    })()`);
const held = (h) => h.ev(`window.__kickoff ? { auto: window.__kickoff.auto, typed: window.__kickoff.typed } : null`);
const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);

const scenario = bsBoardScenario(NAME, TOPIC, ASKING, async (h, ctx, rec) => {
    const s1 = await bsUntil(h, ctx, (s) => s.question.includes(LANDING_Q.text) && s.options.length === 2);
    const m1 = await readKickoff(h);
    await h.shot("cdp-shots/auto-kickoff-landing.png");
    rec(
        "1. the kickoff's last question marks its pick “Conductor’s pick”, on the Initiative branch option, and nowhere “Agent’s pick”",
        s1.ok && eq(m1.picked, ["Initiative branch"]) && m1.conductorPicks === 1 && m1.agentPicks === 0,
        { ...bsBrief(s1), marks: m1 }
    );

    bsWrite(ctx, UNLANDED);
    const s2 = await bsUntil(h, ctx, () => true);
    let m2 = await readKickoff(h);
    for (let i = 0; i < 20 && !(m2.bar && m2.reason); i++) {
        await polishNap(250);
        m2 = await readKickoff(h);
    }
    rec(
        "2. a done kickoff whose landing is unanswered offers no builder check, and keeps Hand off disabled with the reason",
        m2.bar && !m2.checkBtn && m2.handoff?.disabled === true && m2.reason !== "",
        { ...bsBrief(s2), marks: m2 }
    );

    bsWrite(ctx, DONE);
    let m3 = await readKickoff(h);
    for (let i = 0; i < 20 && !(m3.handoff && !m3.handoff.disabled && m3.rows[3]?.[1] === ROWS[3][1]); i++) {
        await polishNap(250);
        m3 = await readKickoff(h);
    }
    await h.ev(`${BAR}?.scrollIntoView({ block: "end" })`);
    await h.shot("cdp-shots/auto-kickoff-handoff.png");
    rec(
        "3. the done kickoff's approve bar: Done when, Not doing, Failed if and Lands on from the record, “Approve and hand off to the conductor” naming the project, the conductor and the landing, Keep talking and Hand off, no check and no run",
        eq(m3.rows, ROWS) &&
            m3.title === "Approve and hand off to the conductor" &&
            /^\S.* · conductor · lands on the initiative branch$/.test(m3.line) &&
            m3.keepTalking &&
            m3.handoff?.text === "Hand off" &&
            m3.handoff.disabled === false &&
            !m3.checkBtn &&
            !m3.approveRun,
        m3
    );

    const installed = await h.ev(HOLD_INSTALL);
    await h.ev(`${BAR}?.querySelector("[data-brainstorm-handoff]")?.click()`);
    let r4 = await held(h);
    for (let i = 0; i < 20 && (r4?.auto.length ?? 0) === 0; i++) {
        await polishNap(250);
        r4 = await held(h);
    }
    const m4 = await readKickoff(h);
    rec(
        "4. Hand off sends the record as one effortauto handoff (held), types nothing to the conductor while it is held, and opens no New run window",
        installed &&
            eq(r4?.auto, [{ effortoid: EFFORT, action: "handoff", landing: "branch", done: RECORD.done, notdoing: RECORD.notdoing, failedif: RECORD.failedif }]) &&
            eq(r4?.typed, []) &&
            !m4.newRunOpen,
        { held: r4, marks: m4 }
    );

    const refused = await h.ev(HOLD_REFUSE);
    let m5 = await readKickoff(h);
    for (let i = 0; i < 20 && m5.error === ""; i++) {
        await polishNap(250);
        m5 = await readKickoff(h);
    }
    const r5 = await held(h);
    await h.ev(HOLD_REMOVE);
    rec(
        "5. a refused Hand off shows its reason under the bar and still types nothing",
        refused && m5.error === REFUSED && eq(r5?.typed, []),
        { held: r5, marks: m5 }
    );
});

const teardown = scenario.teardown;
scenario.teardown = async (h, ctx) => {
    await h.ev(HOLD_REMOVE).catch(() => {});
    return teardown(h, ctx);
};

// --- kickoff-card: the Rendered transcript's Kickoff card (docs/superpowers/plans/2026-12-03-kickoff-pane.md task 4,
// boards R1, R1b and S7). A fixture roster agent in Rendered conducts a real initiative made over RPC (its conductor
// binding through devmock's devMockEffortsAtom); its brainstorm.json is the kickoff. The arrival opens the Initiative
// tab, which folds the card to its row; collapsing the pane opens it. A picked answer is recorded in the page and never
// reaches an agent. The hand off is played by writing the done file, the approved line and the initiative's autonomy
// record into the detail cache, since no conductor runs here.
const CARD_NAME = "kickoff-card";
const CARD_TITLE = "Consumer lag paging";
const CARD_CHUNKS = ["Map consumer groups to owners", "Lag rate rule", "Planned-pause silence", "Owner routing", "Drop the old alert"];
const CARD_RECORD = {
    done: "Every consumer group pages its owning team before it drops data.",
    notdoing: "No new dashboards; no change to the platform on-call rota.",
    failedif: "A planned pause pages anyone.",
};
const CARD_Q = {
    n: 3,
    part: "failedif",
    text: "What would make this a failure even if it works?",
    why: "Paging through planned consumer pauses is what got the last attempt turned off.",
    options: [
        { label: "A planned pause pages anyone", pick: true },
        { label: "A page reaches the wrong team" },
        { label: "Lag checks slow the brokers down" },
    ],
};
const CARD_PROMPT = "You are the conductor for the initiative Consumer lag paging. Run its kickoff with the user.";
const cardParts = (yours) =>
    [
        ["done", "Done when"],
        ["notdoing", "Not doing"],
        ["failedif", "Failed if"],
        ["landing", "Where it lands"],
    ].map(([id, title]) => ({ id, title, state: yours.includes(id) ? "yours" : "open", body: CARD_RECORD[id] ?? "" }));
const cardFile = (effort, over) => ({
    v: 1,
    title: CARD_TITLE,
    spec: "",
    question: null,
    working: null,
    parts: cardParts(["done", "notdoing"]),
    history: [],
    done: false,
    check: null,
    run: null,
    ...over,
    kickoff: { effort, done: CARD_RECORD.done, notdoing: CARD_RECORD.notdoing, failedif: "", landing: null, ...over.kickoff },
});
const CARD_ASKING = (e) => cardFile(e, { question: CARD_Q });
const CARD_WRITING = (e) =>
    cardFile(e, {
        working: "Sizing the chunks.",
        parts: cardParts(["done", "notdoing", "failedif"]),
        kickoff: { failedif: CARD_RECORD.failedif },
    });
const CARD_READY = (e) =>
    cardFile(e, {
        done: true,
        parts: cardParts(["done", "notdoing", "failedif", "landing"]),
        kickoff: { failedif: CARD_RECORD.failedif, landing: "branch" },
    });
const CARD_ROWS = [
    ["Done when", CARD_RECORD.done],
    ["Not doing", CARD_RECORD.notdoing],
    ["Failed if", CARD_RECORD.failedif],
    ["Lands on", "The initiative branch, merged once at the end."],
];
const cardShot = (n, what) => `cdp-shots/${CARD_NAME}-${n}-${what}.png`;
// longer than the card's AutoHeight grow and its ViewSwap, so a shot shows the card settled
const CARD_SETTLE_MS = 900;

const { writeFile: rbsWrite, recordSends, waitSent, agentPage, polishWaitFor, HOST, RV, WAIT_MS } = RBS_KIT;
const KICKOFF = `${HOST}?.querySelector("[data-rendered-kickoff]")`;
const HANDED_OFF = `${RV}?.querySelector("[data-kickoff-handed-off]")`;
const PILL = `${RV}?.querySelector('[data-arc-message="conductor"]')`;
const FLAT_FN = `const flat = (el) => (el?.innerText ?? "").replace(/\\s+/g, " ").trim();`;

// the Kickoff card as drawn: folded or its phase, its head, its lines, the asked question and the ready controls
const readCard = (h) =>
    h.ev(`(() => {
        ${FLAT_FN}
        const card = ${KICKOFF};
        const btn = (sel) => {
            const b = card?.querySelector(sel);
            return b ? { disabled: b.disabled } : null;
        };
        return {
            host: ${HOST}?.getAttribute("data-rendered-bs-card") ?? null,
            shape: card?.getAttribute("data-rendered-kickoff") ?? null,
            head: flat(card?.querySelector("[data-rendered-bs-head]")),
            chip: flat(card?.querySelector("[data-rendered-bs-chip]")),
            status: flat(card?.querySelector("[data-rendered-bs-status]")),
            open: card?.querySelector("[data-rendered-kickoff-open]") != null,
            body: card?.querySelector("[data-rendered-bs-body]") != null,
            warning: card?.querySelector("[data-rendered-bs-frame]")?.className.includes("border-warning") ?? false,
            lines: [...(card?.querySelectorAll("[data-rendered-kickoff-line]") ?? [])].map((l) => [flat(l.firstElementChild), flat(l.lastElementChild)]),
            asked: flat(card?.querySelector("[data-rendered-kickoff-asked] > span")),
            question: flat(card?.querySelector("[data-rendered-bs-q-text]")),
            why: flat(card?.querySelector("[data-rendered-bs-q-why]")),
            options: [...(card?.querySelectorAll("[data-rendered-bs-option-row]") ?? [])].map(flat),
            hint: flat(card?.querySelector("[data-rendered-kickoff-hint]")),
            working: flat(card?.querySelector("[data-rendered-kickoff-working]")),
            keepTalking: btn("[data-rendered-bs-keep-talking]"),
            handoff: btn("[data-rendered-bs-handoff]"),
        };
    })()`);

// the agent's workspace pane: its tab keys, the active one, and whether it is collapsed
const workspace = (h, ctx) =>
    agentPage(
        h,
        `const W = await mod("app/view/agents/workspacestore.ts");
        const M = await mod("app/view/agents/workspacemodel.ts");
        const ws = globalStore.get(W.workspaceAtom(${JSON.stringify(ctx.agentId)}));
        return { tabs: ws.tabs.map(M.tabKey), active: ws.active, collapsed: ws.collapsed };`
    );
const setCollapsed = (h, ctx, on) =>
    agentPage(
        h,
        `const W = await mod("app/view/agents/workspacestore.ts");
        W.setWorkspaceCollapsed(${JSON.stringify(ctx.agentId)}, ${on});
        return true;`
    );

// polls `read` until want holds; the last read either way
async function until(read, want) {
    let r = await read();
    for (const start = Date.now(); !want(r) && Date.now() - start < WAIT_MS; ) {
        await polishNap(250);
        r = await read();
    }
    return r;
}

const cardOpts = {};
const kickoffCard = RBS_KIT.scenario(CARD_NAME, cardOpts, async (h, ctx, step) => {
    const effortId = ctx.effortId;
    const tabKey = `initiative:${effortId}`;
    await agentPage(
        h,
        `const D = await mod("app/view/agents/devmock.ts");
        if (!("__kickoffCardEffortsPrev" in window)) window.__kickoffCardEffortsPrev = globalStore.get(D.devMockEffortsAtom);
        globalStore.set(D.devMockEffortsAtom, [{
            oref: ${JSON.stringify(`effort:${effortId}`)},
            title: ${JSON.stringify(CARD_TITLE)},
            status: "active",
            done: 0,
            total: ${CARD_CHUNKS.length},
            updatedts: Date.now(),
            autonomy: { state: "kickoff", conductor: ${JSON.stringify(`tab:${ctx.agentId}`)} },
        }]);
        return true;`
    );

    await step("1. a kickoff's arrival opens the Initiative tab, not the Brainstorm tab", async () => {
        const ws = await until(() => workspace(h, ctx), (w) => w.active === tabKey);
        await h.shot(cardShot(1, "arrival"));
        return [ws.active === tabKey && !ws.tabs.includes("brainstorm") && !ws.collapsed, ws];
    });

    await step("2. while that tab shows, the card is its row: Kickoff, the initiative, Needs your input, “Failed if · 2 of 4 settled”, Open initiative", async () => {
        const c = await until(() => readCard(h), (c) => c.shape === "row" && c.status !== "" && c.head.includes(CARD_TITLE));
        await h.shot(cardShot(2, "row-asking"));
        const ok =
            c.host === "kickoff" &&
            c.shape === "row" &&
            !c.body &&
            c.warning &&
            c.head.startsWith(`Kickoff ${CARD_TITLE}`) &&
            c.chip === "Needs your input" &&
            c.status === "Failed if · 2 of 4 settled" &&
            c.open;
        return [ok, c];
    });

    await step("3. the pane collapsed opens the card: the settled lines, Failed if's question with why, three answers with the conductor's pick, “Or answer in the message box below.”", async () => {
        await setCollapsed(h, ctx, true);
        const c = await until(() => readCard(h), (c) => c.shape === "asking" && c.options.length === 3);
        await polishNap(CARD_SETTLE_MS);
        await h.ev(`${KICKOFF}?.scrollIntoView({ block: "end" })`);
        await h.shot(cardShot(3, "open-asking"));
        const ok =
            JSON.stringify(c.lines) === JSON.stringify(CARD_ROWS.slice(0, 2)) &&
            c.asked === "Failed if" &&
            c.question === CARD_Q.text &&
            c.why === CARD_Q.why &&
            c.options[0]?.includes(CARD_Q.options[0].label) &&
            c.options[0]?.includes("Conductor’s pick") &&
            !c.options[1]?.includes("pick") &&
            c.hint === "Or answer in the message box below.";
        return [ok, c];
    });

    await step("4. an answer click sends that answer to the conductor (recorded, never delivered)", async () => {
        await recordSends(h);
        const clicked = await h.ev(`(() => {
            const b = ${KICKOFF}?.querySelector('[data-rendered-bs-option="0"]');
            if (!b || b.disabled) return false;
            b.click();
            return true;
        })()`);
        const line = await waitSent(h, 0);
        await h.shot(cardShot(4, "answer-sent"));
        return [clicked && line === CARD_Q.options[0].label, { clicked, line }];
    });

    await step("5. writing (S7): the row reads the conductor's step with the settled count, and no chip", async () => {
        await setCollapsed(h, ctx, false);
        rbsWrite(ctx, CARD_WRITING(effortId));
        const c = await until(() => readCard(h), (c) => c.shape === "row" && c.status.startsWith("Sizing"));
        await h.shot(cardShot(5, "row-writing"));
        return [c.status === "Sizing the chunks · 3 of 4 settled" && c.chip === "" && !c.warning, c];
    });

    await step("6. ready (S7): the row reads Ready to hand off, “All 4 settled · 5 chunks”; opened, the four lines, Keep talking and Hand off", async () => {
        rbsWrite(ctx, CARD_READY(effortId));
        const row = await until(() => readCard(h), (c) => c.shape === "row" && c.chip === "Ready to hand off");
        await h.shot(cardShot(6, "row-ready"));
        await setCollapsed(h, ctx, true);
        const open = await until(() => readCard(h), (c) => c.shape === "ready" && c.handoff != null);
        await polishNap(CARD_SETTLE_MS);
        await h.ev(`${KICKOFF}?.scrollIntoView({ block: "end" })`);
        await h.shot(cardShot(6, "open-ready"));
        await setCollapsed(h, ctx, false);
        const ok =
            row.status === `All 4 settled · ${CARD_CHUNKS.length} chunks` &&
            row.warning &&
            JSON.stringify(open.lines) === JSON.stringify(CARD_ROWS) &&
            open.keepTalking?.disabled === false &&
            open.handoff?.disabled === false;
        return [ok, { row, open }];
    });

    await step("7. handed off: the approved line reads “Kickoff handed off” with the chunks, the landing and kickoff.md, which opens in a File tab; the live card is gone and the Initiative tab no longer waits", async () => {
        const kickoffMd = join(ctx.dir, "kickoff.md");
        writeFileSync(kickoffMd, `# ${CARD_TITLE}\n`);
        appendFileSync(ctx.transcript, `${userText("brainstorm: approved")}\n${assistantText("Handed off; starting chunk 1.")}\n`);
        const seeded = await agentPage(
            h,
            `const E = await mod("app/view/jarvis/effortstore.ts");
            const oref = ${JSON.stringify(`effort:${effortId}`)};
            const before = globalStore.get(E.effortDetailAtom).get(oref);
            if (before == null) return false;
            // the conductor binding reads the listed summary, so it must leave kickoff too or the done file still waits
            const D = await mod("app/view/agents/devmock.ts");
            globalStore.set(D.devMockEffortsAtom, (globalStore.get(D.devMockEffortsAtom) ?? []).map((s) =>
                s.oref === oref ? { ...s, autonomy: { ...s.autonomy, state: "auto" }, updatedts: Date.now() } : s));
            // the handoff adds the Conductor tab, whose mount refetches the server's copy (still in its kickoff), which
            // would replace the handed-off detail: seed it once that refetch has landed
            await until(() => globalStore.get(E.effortDetailAtom).get(oref) !== before, ${WAIT_MS});
            const next = new Map(globalStore.get(E.effortDetailAtom));
            next.set(oref, { ...next.get(oref), autonomy: { state: "auto", conductor: ${JSON.stringify(`tab:${ctx.agentId}`)}, landing: "branch", kickoff: ${JSON.stringify(kickoffMd)}, baseline: ${CARD_CHUNKS.length} } });
            globalStore.set(E.effortDetailAtom, next);
            return true;`
        );
        const drawn = await polishWaitFor(h, `(${HANDED_OFF}?.innerText ?? "").includes("lands on")`, WAIT_MS);
        const gone = await polishWaitFor(h, `${KICKOFF} == null`, WAIT_MS);
        const calm = await polishWaitFor(h, `document.querySelector('[data-workspace-tab="${tabKey}"]') != null && document.querySelector('[data-workspace-tab="${tabKey}"] [data-workspace-tab-waiting]') == null`, WAIT_MS);
        const row = await h.ev(`(() => {
            ${FLAT_FN}
            const r = ${HANDED_OFF};
            r?.scrollIntoView({ block: "center" });
            return { text: flat(r), line: flat(r?.querySelector("[data-kickoff-handed-off-line]")), file: flat(r?.querySelector("[data-kickoff-handed-off-file]")) };
        })()`);
        await h.shot(cardShot(7, "handed-off"));
        await h.ev(`${HANDED_OFF}?.querySelector("[data-kickoff-handed-off-file]")?.click()`);
        const ws = await until(() => workspace(h, ctx), (w) => w.active === `file:${kickoffMd}`);
        const ok =
            seeded &&
            drawn &&
            gone &&
            calm &&
            row.text.startsWith(`Kickoff handed off ${CARD_TITLE}`) &&
            row.line === `${CARD_CHUNKS.length} chunks · lands on the initiative branch` &&
            row.file === "kickoff.md" &&
            ws.active === `file:${kickoffMd}`;
        return [ok, { seeded, drawn, gone, calm, row, ws }];
    });

    await step("8. the conductor's first prompt reads as the “Arc · kickoff for <initiative>” pill, opening to the prompt", async () => {
        const drawn = await polishWaitFor(h, `${PILL} != null`, WAIT_MS);
        const label = await h.ev(`(() => {
            ${FLAT_FN}
            const p = ${PILL};
            p?.scrollIntoView({ block: "center" });
            const b = p?.querySelector("button");
            const label = flat(b);
            b?.click();
            return label;
        })()`);
        const opened = await polishWaitFor(h, `(${PILL}?.querySelector("[data-conductor-text]")?.innerText ?? "").includes("Run its kickoff")`, WAIT_MS);
        await h.shot(cardShot(8, "launch-pill"));
        return [drawn && label === `Arc · kickoff for ${CARD_TITLE}` && opened, { drawn, label, opened }];
    });
});

// the initiative is made before the shared arrange, whose brainstorm.json names it
const kickoffCardArrange = kickoffCard.arrange;
kickoffCard.arrange = async (h) => {
    let effortId;
    try {
        effortId = (await h.rpc("effortcreate", { title: CARD_TITLE, project: "verify", chunks: CARD_CHUNKS.map((label) => ({ label })) })).effortoid;
    } catch (e) {
        return { name: CARD_NAME, arrangeError: `creating the initiative failed: ${e?.message ?? e}` };
    }
    cardOpts.file = CARD_ASKING(effortId);
    cardOpts.transcript = [userText(CARD_PROMPT), assistantText("I read the consumer groups and the alert history. Done when is settled.")];
    const ctx = await kickoffCardArrange(h);
    ctx.effortId = effortId;
    return ctx;
};
const kickoffCardTeardown = kickoffCard.teardown;
kickoffCard.teardown = async (h, ctx) => {
    const step = async (what, fn) => {
        try {
            await fn();
        } catch (e) {
            console.error(`${CARD_NAME} teardown: ${what} failed: ${e?.message ?? e}`);
        }
    };
    await step("restore the conductor efforts", () =>
        agentPage(
            h,
            `const D = await mod("app/view/agents/devmock.ts");
            if ("__kickoffCardEffortsPrev" in window) {
                globalStore.set(D.devMockEffortsAtom, window.__kickoffCardEffortsPrev);
                delete window.__kickoffCardEffortsPrev;
            }
            return true;`
        )
    );
    if (ctx.effortId) await step("delete the initiative", () => h.rpc("effortdelete", { effortoid: ctx.effortId }));
    if (ctx.dir) await kickoffCardTeardown(h, ctx);
};

export const AUTO_KICKOFF_SCENARIOS = [scenario, kickoffCard];

