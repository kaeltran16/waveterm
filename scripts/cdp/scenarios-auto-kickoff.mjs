// auto-kickoff: a scenario of the autonomous initiatives plan (docs/superpowers/plans/2026-12-02-autonomous-initiative-pipeline.md).
// An autonomous initiative's kickoff in the brainstorm pane (boards KickoffLanding and KickoffHandoff): the landing
// question marks the conductor's pick, and the done kickoff skips the builder check for an approve bar whose Hand off
// sends the record to the initiative. The effortauto RPC is held, so no conductor or initiative is touched.

import { BS_KIT } from "./scenarios-brainstorm.mjs";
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

export const AUTO_KICKOFF_SCENARIOS = [scenario];
