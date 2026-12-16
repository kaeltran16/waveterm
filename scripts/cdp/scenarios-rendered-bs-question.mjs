// Scenario rendered-bs-question: the question card at the end of the Rendered transcript through the FirstQuestion,
// Judging, JudgePick, JudgeFailed and Answered boards, and HardCases' ten options; the header row, the body's
// `Question N → <part>` meta line opening the pane at its part; the judged list drawn as the pane draws it (label over
// detail, the rank as a tag, the read with its pros and cons toggle, the dropped behind theirs); a pick sending the
// pane's line, recorded as picked here; an answer and a part's edit kept in the Brainstorm tab and its check review;
// and the narrow column stacking the option rows. kit is scenarios-rendered-brainstorm.mjs's RBS_KIT.

import { agentPage, focusAgent, makeTab } from "./agent-page-fixtures.mjs";
import { lookKey } from "./scenarios-shared.mjs";

const NAME = "rendered-bs-question";
const SHOT = (n, what) => `cdp-shots/${NAME}-${n}-${what}.png`;
const FAILED_REASON = "Arc restarted before the judge started.";

const part = (id, title, state, body = "") => ({ id, title, state, body });
const parts = (states) =>
    [
        ["what", "What counts"],
        ["who", "Who it protects"],
        ["approach", "Approach"],
        ["queue", "Final queue"],
        ["banner", "Banner"],
    ].map(([id, title], i) => part(id, title, states[i], states[i] === "yours" ? `${title}: settled.` : ""));

const Q1 = {
    n: 1,
    text: "Which runs does this need to protect?",
    part: "what",
    why: "Only runs with a narrowed final-verify have lost scenarios so far, but every run shares the machine's memory.",
    options: [
        { label: "Runs with a Final", detail: "the case that failed in d508bb65" },
        { label: "Every run", detail: "workers and Finals alike" },
    ],
};
const APPROACHES = [
    { name: "One Final at a time", description: "queue final-verifies across runs", facts: [] },
    { name: "Memory gate", description: "hold new scenario runs while the OS reports low memory", facts: [] },
    { name: "Shared node_modules", description: "one install for every verify tree", facts: [] },
    { name: "Lower parallelism", description: "cap the run's width at 3", facts: [] },
    { name: "Sonnet workers", description: "smaller model, smaller sessions", facts: [] },
];
const Q3 = {
    n: 3,
    text: "How should a run keep its memory under the machine's limit?",
    part: "approach",
    approaches: APPROACHES,
};
const DROPPED = [
    { name: "Lower parallelism", reason: "width barely moves wall time, and this would slow every run" },
    { name: "Sonnet workers", reason: "the A/B kept Opus for quality" },
];
const JUDGED_OPTIONS = [
    {
        label: "One Final at a time",
        detail: "three overlapping verifies were the peak; one queue removes it",
        pick: true,
        pros: ["removes the peak that lost scenarios", "needs no memory probe"],
        cons: ["a busy hour waits longer for its Final"],
    },
    {
        label: "Memory gate",
        detail: "hold new scenario runs while the OS reports low memory",
        pros: ["keeps runs parallel"],
        cons: ["low memory reads late on Windows"],
    },
    {
        label: "Shared node_modules",
        detail: "one install for every verify tree",
        pros: ["one npm install instead of one per tree"],
        cons: ["leaves the verify's own memory as it is"],
    },
];
const READ = "Queueing Finals removes the peak that lost scenarios; the gate and the shared install each cut less.";
const AGENT_OPTIONS = APPROACHES.map((a, i) => ({ label: a.name, detail: a.description, ...(i === 0 ? { pick: true } : {}) }));
// HardCases: one more option than the keys reach
const TEN_OPTIONS = Array.from({ length: 10 }, (_, i) => ({ label: `Option ${i + 1}`, detail: `detail ${i + 1}` }));
const HISTORY_2 = [
    { kind: "question", n: 1, q: Q1.text, a: "Every run", into: ["what"] },
    { kind: "question", n: 2, q: "Which run does the queue serve first?", a: "The oldest", into: ["who"] },
];
const Q5 = {
    n: 5,
    text: "What should the banner say when a verify has waited 20 minutes?",
    part: "banner",
    why: "It sits with the other attention lines, so a run name and a wait time fit; anything longer wraps.",
};

const file = (over) => ({
    v: 1,
    title: "Run memory pressure",
    spec: "docs/superpowers/specs/2026-11-17-run-memory-pressure-design.md",
    question: null,
    working: null,
    parts: [],
    history: [],
    done: false,
    check: null,
    run: null,
    ...over,
});
const FIRST = file({ question: Q1, parts: parts(["asked", "open", "open", "open", "open"]) });
const AT_Q3 = { parts: parts(["yours", "yours", "asked", "open", "open"]), history: HISTORY_2 };
const JUDGING = file({ ...AT_Q3, question: Q3, working: "The judge is weighing 5 approaches." });
const JUDGE_PICK = file({
    ...AT_Q3,
    question: { ...Q3, options: JUDGED_OPTIONS, read: READ, judge: { added: [], dropped: DROPPED } },
});
const JUDGE_FAILED = file({ ...AT_Q3, question: { ...Q3, options: AGENT_OPTIONS, judge: { failed: FAILED_REASON } } });
const TEN = file({ ...AT_Q3, question: { ...Q3, options: TEN_OPTIONS } });
const ANSWERED = file({
    question: Q5,
    parts: parts(["yours", "yours", "yours", "yours", "asked"]),
    history: [
        ...HISTORY_2,
        { kind: "question", n: 3, q: Q3.text, a: "One Final at a time", into: ["approach"] },
        { kind: "question", n: 4, q: "Should a waiting verify show in the run's graph?", a: "Both", into: ["queue"] },
    ],
});
// the part the kept-edit steps edit, and the file once a check has left it a guess to confirm
const EDITED = JUDGE_PICK.parts[0];
const EDIT_TYPED = "Every run, and the Finals first";
const IN_REVIEW = file({
    parts: JUDGE_PICK.parts.map((p, i) => ({ ...p, state: i === 0 ? "guess" : "yours", body: `${p.title}: settled.` })),
    history: HISTORY_2,
    check: { yours: [], calls: [], answered: [], touched: [] },
});
// the parts that check has nothing to ask about: one of the user's it left unchanged, and a note
const UNCHANGED = JUDGE_PICK.parts[1];
const NOTE = { ...part("found", "Final length", "yours", "A Final takes 9 minutes at the median."), kind: "note" };
const UNCHANGED_TYPED = "Every run, workers too";
const NOTE_TYPED = "A Final takes 9 minutes, 20 when three overlap.";
const NOTED = { ...JUDGE_PICK, parts: [...JUDGE_PICK.parts, NOTE] };
const NOTED_IN_REVIEW = { ...IN_REVIEW, parts: [...IN_REVIEW.parts, NOTE] };
// a detail that is the thing being chosen: its lines and column spaces have to survive the drawing
const COLUMNS = "rent     900.00\nfood      48.50\ntotal    948.50";
const COLUMN_OPTIONS = [
    { label: "Aligned columns", detail: COLUMNS },
    { label: "One line", detail: "rent, food and the sum" },
];
const MULTILINE = file({
    question: { n: 2, part: "who", text: "Which layout should the summary print?", options: COLUMN_OPTIONS },
    parts: parts(["yours", "asked", "open", "open", "open"]),
    history: [
        {
            kind: "question",
            n: 1,
            q: "How should the summary read?",
            a: "Aligned columns",
            options: COLUMN_OPTIONS,
            picked: 0,
            into: ["what"],
        },
    ],
});

export default (kit) => {
    const {
        scenario,
        writeFile,
        waitCard,
        narrow,
        widen,
        recordSends,
        waitSent,
        answerRecords,
        polishWaitFor,
        polishNap,
        closePaneTabs,
        HOST,
        PANE,
    } = kit;
    const CARD = `${HOST}?.querySelector("[data-rendered-bs-question]")`;

    // the card as drawn: its header, meta line and text pieces, its read and the toggles beside it and the judge's work,
    // its rows (key, label, detail, badge, rank note, enabled, detail under label, pros and cons), its buttons, the
    // dropped approaches once shown, and whether the action row is stacked
    const readQ = (h) =>
        h.ev(`(() => {
            const flat = (el) => (el?.innerText ?? "").replace(/\\s+/g, " ").trim();
            const host = ${HOST};
            const card = ${CARD};
            const q = (sel) => card?.querySelector(sel);
            const rows = [...(card?.querySelectorAll("[data-rendered-bs-option-row]") ?? [])].map((r) => {
                const b = r.querySelector("[data-rendered-bs-option]");
                const l = r.querySelector("[data-rendered-bs-option-label]")?.getBoundingClientRect();
                const d = r.querySelector("[data-rendered-bs-option-detail]")?.getBoundingClientRect();
                return {
                    key: flat(r.querySelector("[data-rendered-bs-key]")),
                    noKey: r.querySelector("[data-rendered-bs-no-key]") != null,
                    label: flat(r.querySelector("[data-rendered-bs-option-label]")),
                    detail: flat(r.querySelector("[data-rendered-bs-option-detail]")),
                    badge: flat(r.querySelector("[data-rendered-bs-pick-badge]")),
                    note: flat(r.querySelector("[data-rendered-bs-option-note]")),
                    enabled: b != null && !b.disabled,
                    stacked: l && d ? d.top >= l.bottom - 1 : null,
                    reasons: [...r.querySelectorAll("[data-rendered-bs-proscons] ul")].map((u) => {
                        const box = u.getBoundingClientRect();
                        return { items: [...u.querySelectorAll("li")].map(flat), left: box.left, right: box.right, top: box.top };
                    }),
                    labelLeft: l?.left ?? null,
                };
            });
            const dropped = [...(card?.querySelectorAll("[data-brainstorm-judge-dropped] li") ?? [])].map(flat);
            const toggle = (sel) => {
                const b = q(sel);
                return b == null ? null : { text: flat(b), open: b.getAttribute("aria-expanded") === "true" };
            };
            const actions = q("[data-rendered-bs-q-actions]");
            const hint = q("[data-rendered-bs-picks-hint]")?.getBoundingClientRect();
            const firstBtn = actions?.querySelector("button")?.getBoundingClientRect();
            return {
                kind: host?.getAttribute("data-rendered-bs-card") ?? null,
                compact: host?.hasAttribute("data-compact") ?? null,
                card: card != null,
                text: flat(card),
                head: flat(q("[data-rendered-bs-head]")),
                pill: host?.querySelector("[data-needs-input]") != null,
                meta: flat(q("[data-rendered-bs-q-meta]")),
                status: flat(q("[data-rendered-bs-status]")),
                started: flat(host?.querySelector("[data-rendered-bs-started]")),
                startedOpen: host?.querySelector("[data-rendered-bs-started] button") != null,
                judgeStatus: flat(q("[data-rendered-bs-judge-status]")),
                waitDrawn: host?.querySelector("[data-rendered-bs-judge-wait]") != null,
                read: flat(q("[data-rendered-bs-read]")),
                reasonsToggle: toggle("[data-brainstorm-proscons-toggle]"),
                work: flat(q("[data-brainstorm-judge-work]")),
                droppedToggle: toggle("[data-brainstorm-judge-dropped-toggle]"),
                hint: flat(q("[data-rendered-bs-picks-hint]")),
                buttons: [...(actions?.querySelectorAll("button") ?? [])].map(flat),
                actionsStacked: hint && firstBtn ? hint.top >= firstBtn.bottom - 1 : null,
                rows,
                dropped,
            };
        })()`);

    const drawn = (h, test) => polishWaitFor(h, `(() => { const card = ${CARD}; return ${test}; })()`, kit.BS_POLL_WAIT_MS);
    // fmtDuration's words: "<1s", "4s", "1m 05s"
    const CLOCK = /^(<1s|\d+s|\d+m \d{2}s)$/;
    const clockOf = (text, lead) => text.replace(lead, "").trim().split(" ")[0];
    // the boards' header row: wide it runs chip, status, Open; compact (Narrow), Open ends the first line and the chip
    // and status take the second. No pill sits above the card
    const asks = (r, topic, status) =>
        !r.pill &&
        r.head ===
            (r.compact
                ? `Brainstorm ${topic} Open brainstorm Needs your input ${status}`
                : `Brainstorm ${topic} Needs your input ${status} Open brainstorm`);
    // the tab's judge record on the roster: the wait is drawn only while it reads
    const judgeReads = (h, ctx, state) =>
        h.ev(`(() => {
            window.__cockpitRosterFixture?.patch(${JSON.stringify(ctx.agentId)}, { brainstormJudge: { state: "${state}", ts: Date.now() } });
            return true;
        })()`);
    // a part's row in the Brainstorm tab, and its Edit box: what it holds, whether it has the focus, whether its row is
    // open (null in the review, where the box sits outside the row's disclosure)
    const editAt = (row) => `${PANE}?.querySelector('${row}')`;
    const readEdit = (h, at) =>
        h.ev(`(() => {
            const el = ${at}?.querySelector("[data-brainstorm-edit]");
            return {
                value: el?.value ?? null,
                focused: el != null && document.activeElement === el,
                rowOpen: ${at}?.querySelector("[data-brainstorm-row-toggle]")?.getAttribute("aria-expanded") ?? null,
            };
        })()`);
    const startEdit = async (h, at) => {
        const edit = `[...(${at}?.querySelectorAll("button") ?? [])].find((b) => b.textContent.trim() === "Edit" && !b.disabled)`;
        await polishWaitFor(h, `${edit} != null`, kit.WAIT_MS);
        await h.ev(`${edit}?.click()`);
        return polishWaitFor(h, `${at}?.querySelector("[data-brainstorm-edit]") != null`, kit.WAIT_MS);
    };
    const typeEdit = (h, at, text) =>
        h.ev(`(() => {
            const el = ${at}?.querySelector("[data-brainstorm-edit]");
            if (!el) return false;
            Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value").set.call(el, ${JSON.stringify(text)});
            el.dispatchEvent(new Event("input", { bubbles: true }));
            return true;
        })()`);
    const escEdit = (h, at) =>
        h.ev(`(() => {
            const el = ${at}?.querySelector("[data-brainstorm-edit]");
            el?.focus();
            el?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", code: "Escape", bubbles: true, cancelable: true }));
            return el != null;
        })()`);
    const openDesign = (h, ctx) =>
        agentPage(
            h,
            `const S = await mod("app/view/agents/brainstormstore.ts");
            S.openBrainstormAt(${JSON.stringify(ctx.agentId)}, {});
            S.openBrainstormDesign(${JSON.stringify(ctx.agentId)}, true);
            return true;`
        );
    const awayToAgent = async (h, ctx, other) => {
        await focusAgent(h, other);
        const left = await polishWaitFor(h, `${PANE} == null`, kit.WAIT_MS);
        await focusAgent(h, ctx.agentId);
        return left;
    };
    const hintFor = (n) => `press 1–${n} to pick · or type your own answer below`;

    return [
        scenario(NAME, { noTab: true, file: FIRST }, async (h, ctx, step) => {
            // the second agent the kept-text steps switch to
            let otherTab = null;
            await step("FirstQuestion: the Started a brainstorm row (no Open) over question 1's card: the header, Question 1 → What counts, Guess for me and Skip the questions", async () => {
                await waitCard(h, "question");
                const r = await readQ(h);
                await h.shot(SHOT(1, "first"));
                const ok =
                    r.started.includes("Started a brainstorm") &&
                    r.started.includes(ctx.topic) &&
                    r.started.includes("· 5 decisions to talk through") &&
                    !r.started.includes("Open brainstorm") &&
                    !r.startedOpen &&
                    asks(r, ctx.topic, "Talking it through · 0 of 5 yours") &&
                    r.meta === "Question 1 → What counts" &&
                    r.text.includes(Q1.text) &&
                    r.text.includes(Q1.why) &&
                    JSON.stringify(r.buttons) === JSON.stringify(["Guess for me", "Skip the questions"]) &&
                    r.rows.length === 2 &&
                    r.rows[0].label === "Runs with a Final" &&
                    r.rows[1].detail === "workers and Finals alike" &&
                    r.hint === hintFor(2);
                return [ok, r];
            });

            await step("the meta line's part opens the Brainstorm tab at What counts, its row open", async () => {
                const clicked = await h.ev(`(() => {
                    const b = ${CARD}?.querySelector("[data-rendered-bs-q-meta] [data-rendered-bs-part-link]");
                    if (!b) return false;
                    b.click();
                    return true;
                })()`);
                const sel = `${PANE}?.querySelector('[data-brainstorm-part="what"]')`;
                const opened = await polishWaitFor(
                    h,
                    `${sel}?.querySelector("[data-brainstorm-row-toggle]")?.getAttribute("aria-expanded") === "true"`,
                    kit.WAIT_MS
                );
                await polishNap(300);
                await h.shot(SHOT(2, "part-opens-pane"));
                const back = await closePaneTabs(h, ctx);
                const card = await drawn(h, `card?.querySelector("[data-rendered-bs-q-meta]") != null`);
                return [clicked && opened && back && card, { clicked, opened, back, card }];
            });

            await step("Judging: the 5 approaches answerable, no Guess for me, the judge's status with its clock, and no waiting line under the card", async () => {
                await judgeReads(h, ctx, "reading");
                writeFile(ctx, JUDGING);
                await drawn(h, `card?.querySelector("[data-rendered-bs-judge-status]") != null`);
                const r = await readQ(h);
                await h.shot(SHOT(3, "judging"));
                const statusClock = clockOf(r.judgeStatus, "The judge is weighing 5 approaches");
                const ok =
                    r.kind === "question" &&
                    r.started === "" &&
                    asks(r, ctx.topic, "Talking it through · 2 of 5 yours") &&
                    r.meta === "Question 3 → Approach" &&
                    r.rows.length === 5 &&
                    r.rows.every((x) => x.enabled && x.badge === "") &&
                    r.rows.map((x) => x.label).join("|") === APPROACHES.map((a) => a.name).join("|") &&
                    !r.buttons.includes("Guess for me") &&
                    r.buttons.includes("Skip the questions") &&
                    r.judgeStatus.startsWith("The judge is weighing 5 approaches") &&
                    r.judgeStatus.endsWith("its pick shows here; you can pick first") &&
                    CLOCK.test(statusClock) &&
                    !r.waitDrawn &&
                    r.hint === hintFor(5);
                return [ok, { statusClock, ...r }];
            });

            await step("the file rewritten to JudgePick swaps the list in the same card: each label over its own detail, Judge's pick on option 1 and the rank as a tag on the kept, the 2 dropped behind their toggle until it opens", async () => {
                // the card node is marked, so its survival shows the list swapped inside it rather than a new card
                await h.ev(`(() => { const c = ${CARD}; if (c) c.__rbsSame = true; return true; })()`);
                // the file first: with the judge done and the old file, the card would leave for a poll
                writeFile(ctx, JUDGE_PICK);
                await judgeReads(h, ctx, "answered");
                const swapped = await drawn(h, `card?.querySelector('[data-view-swap="judged"]') != null`);
                const same = await h.ev(`${CARD}?.__rbsSame === true`);
                const r = await readQ(h);
                await h.shot(SHOT(4, "judge-pick"));
                const opened = await h.ev(`(() => {
                    const b = ${CARD}?.querySelector("[data-brainstorm-judge-dropped-toggle]");
                    if (!b) return false;
                    b.click();
                    return true;
                })()`);
                const listed = await drawn(
                    h,
                    `card?.querySelectorAll("[data-brainstorm-judge-dropped] li").length === ${DROPPED.length}`
                );
                await polishNap(300);
                const open = await readQ(h);
                await h.shot(SHOT(5, "judge-pick-dropped"));
                const ok =
                    swapped &&
                    same &&
                    asks(r, ctx.topic, "Talking it through · 2 of 5 yours") &&
                    r.meta === "Question 3 → Approach" &&
                    r.judgeStatus === "" &&
                    !r.waitDrawn &&
                    r.rows.length === 3 &&
                    r.rows.every((x, i) => x.stacked === true && x.detail === JUDGED_OPTIONS[i].detail) &&
                    r.rows[0].badge === "Judge’s pick" &&
                    r.rows[0].note === "" &&
                    r.rows[1].badge === "" &&
                    r.rows[1].note === "kept as the second option" &&
                    r.rows[2].note === "kept as the third option" &&
                    r.work === "Judge’s work: weighed the 5 approaches the agent listed, added none, dropped 2." &&
                    r.droppedToggle?.text === "Show the 2 dropped" &&
                    !r.droppedToggle.open &&
                    r.dropped.length === 0 &&
                    opened &&
                    listed &&
                    open.droppedToggle?.text === "Hide the 2 dropped" &&
                    open.droppedToggle.open &&
                    JSON.stringify(open.dropped) ===
                        JSON.stringify(DROPPED.map((d) => `${d.name} Dropped: ${d.reason}`)) &&
                    r.buttons.includes("Guess for me") &&
                    r.hint === hintFor(3);
                return [ok, { swapped, same, opened, listed, ...r, openDropped: open.dropped }];
            });

            await step("the Judge's read over the options with Show pros and cons on its right; the pros and cons start hidden and, shown, sit under each row in two columns indented to its label", async () => {
                const r = await readQ(h);
                const clicked = await h.ev(`(() => {
                    const b = ${CARD}?.querySelector("[data-brainstorm-proscons-toggle]");
                    if (!b) return false;
                    b.click();
                    return true;
                })()`);
                const shown = await drawn(
                    h,
                    `card?.querySelectorAll("[data-rendered-bs-proscons]").length === ${JUDGED_OPTIONS.length}`
                );
                await polishNap(400);
                const s = await readQ(h);
                await h.shot(SHOT(6, "pros-cons"));
                const reasonsOk = s.rows.every((x, i) => {
                    const [pros, cons] = x.reasons;
                    return (
                        JSON.stringify(pros?.items) === JSON.stringify(JUDGED_OPTIONS[i].pros.map((t) => `+ ${t}`)) &&
                        JSON.stringify(cons?.items) === JSON.stringify(JUDGED_OPTIONS[i].cons.map((t) => `− ${t}`)) &&
                        Math.abs(pros.left - x.labelLeft) <= 1 &&
                        cons.left >= pros.right - 1 &&
                        Math.abs(cons.top - pros.top) <= 1
                    );
                });
                const ok =
                    r.read === `Judge’s read: ${READ}` &&
                    r.reasonsToggle?.text === "Show pros and cons" &&
                    !r.reasonsToggle.open &&
                    r.rows.every((x) => x.reasons.length === 0) &&
                    clicked &&
                    shown &&
                    s.reasonsToggle?.text === "Hide pros and cons" &&
                    s.reasonsToggle.open &&
                    reasonsOk;
                return [ok, { clicked, shown, reasonsOk, read: r.read, toggle: s.reasonsToggle, rows: s.rows }];
            });

            await step("JudgeFailed: Agent's pick on option 1 and the judge failed, so the read and pick are the agent's: <reason>", async () => {
                writeFile(ctx, JUDGE_FAILED);
                await drawn(h, `card?.querySelector('[data-view-swap="failed"]') != null`);
                const r = await readQ(h);
                await h.shot(SHOT(7, "judge-failed"));
                const ok =
                    asks(r, ctx.topic, "Talking it through · 2 of 5 yours") &&
                    r.meta === "Question 3 → Approach" &&
                    r.rows.length === 5 &&
                    r.rows[0].badge === "Agent’s pick" &&
                    r.rows.slice(1).every((x) => x.badge === "") &&
                    r.rows[1].detail === APPROACHES[1].description &&
                    r.read === "" &&
                    r.reasonsToggle == null &&
                    r.work === `Judge’s work: the judge failed, so the read and pick are the agent’s: ${FAILED_REASON}` &&
                    r.droppedToggle == null &&
                    r.hint === hintFor(5);
                return [ok, r];
            });

            await step("Answered's question 5: the open question, no options, and the hint says answer in the box below", async () => {
                writeFile(ctx, ANSWERED);
                await drawn(h, `(card?.innerText ?? "").includes(${JSON.stringify(Q5.text)})`);
                const r = await readQ(h);
                await h.shot(SHOT(8, "answered-q5"));
                const ok =
                    r.kind === "question" &&
                    asks(r, ctx.topic, "Talking it through · 4 of 5 yours") &&
                    r.meta === "Question 5 → Banner" &&
                    r.text.includes(Q5.why) &&
                    r.rows.length === 0 &&
                    r.hint === "answer in the box below";
                return [ok, r];
            });

            await step("HardCases' ten options: keys 1-9 on the first nine rows, a blank on the tenth, and the hint names keys 1-9", async () => {
                writeFile(ctx, TEN);
                await drawn(h, `card?.querySelectorAll("[data-rendered-bs-option-row]").length === ${TEN_OPTIONS.length}`);
                const r = await readQ(h);
                await h.shot(SHOT(9, "ten-options"));
                const ok =
                    r.rows.length === 10 &&
                    r.rows.slice(0, 9).every((x, i) => x.key === String(i + 1) && !x.noKey) &&
                    r.rows[9].key === "" &&
                    r.rows[9].noKey &&
                    r.rows[9].label === "Option 10" &&
                    r.hint === hintFor(9);
                return [ok, r];
            });

            await step("the narrow column renders the card compact: the header wraps under Open, the option rows and the action row stacked", async () => {
                writeFile(ctx, JUDGE_PICK);
                await drawn(h, `card?.querySelector('[data-view-swap="judged"]') != null`);
                const narrowed = await narrow(h);
                const r = await readQ(h);
                await h.shot(SHOT(10, "narrow"));
                const widened = await widen(h);
                const ok =
                    narrowed &&
                    r.compact === true &&
                    asks(r, ctx.topic, "Talking it through · 2 of 5 yours") &&
                    r.meta === "Question 3 → Approach" &&
                    r.rows.length === 3 &&
                    r.rows.every((x) => x.stacked === true) &&
                    r.actionsStacked === true &&
                    r.hint === hintFor(3) &&
                    widened;
                return [ok, { narrowed, widened, ...r }];
            });

            await step("an answer typed in the Brainstorm tab is still there after another agent and back, and after another pane tab and back", async () => {
                const TYPED = "Queue them, but let a short one jump";
                const FIELD = `${PANE}?.querySelector("[data-brainstorm-answer]")`;
                const other = await makeTab(h, ctx, { label: "rbs-other", blockMeta: { view: "term", controller: null } });
                otherTab = other.tabId;
                await agentPage(
                    h,
                    `const D = await mod("app/view/agents/devmock.ts");
                    const roster = globalStore.get(D.devMockAgentsAtom);
                    const { brainstormFile, transcriptPath, ...plain } = roster[0];
                    globalStore.set(D.devMockAgentsAtom, [...roster, { ...plain, id: ${JSON.stringify(other.tabId)}, blockId: ${JSON.stringify(other.blockId)}, name: "rbs-other" }]);
                    const S = await mod("app/view/agents/brainstormstore.ts");
                    S.openBrainstormAt(${JSON.stringify(ctx.agentId)}, {});
                    S.openBrainstormDesign(${JSON.stringify(ctx.agentId)}, false);
                    return true;`
                );
                const typed = await polishWaitFor(h, `${FIELD} != null`, kit.WAIT_MS);
                await h.ev(`(() => {
                    const el = ${FIELD};
                    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value").set.call(el, ${JSON.stringify(TYPED)});
                    el.dispatchEvent(new Event("input", { bubbles: true }));
                    return true;
                })()`);
                const value = () => h.ev(`${FIELD}?.value ?? null`);

                await focusAgent(h, other.tabId);
                const left = await polishWaitFor(h, `${PANE} == null`, kit.WAIT_MS);
                await focusAgent(h, ctx.agentId);
                await polishWaitFor(h, `${FIELD} != null`, kit.WAIT_MS);
                await polishNap(300);
                const afterAgent = await value();

                await agentPage(
                    h,
                    `const W = await mod("app/view/agents/workspacestore.ts");
                    W.openWorkspaceTab(${JSON.stringify(ctx.agentId)}, { kind: "session", section: "context" });
                    return true;`
                );
                const away = await polishWaitFor(h, `${PANE} == null`, kit.WAIT_MS);
                await h.ev(`document.querySelector('[data-workspace-tab="brainstorm"] [role="tab"]')?.click()`);
                await polishWaitFor(h, `${FIELD} != null`, kit.WAIT_MS);
                await polishNap(300);
                const afterTab = await value();
                await h.shot(SHOT(11, "answer-kept"));

                await agentPage(
                    h,
                    `const W = await mod("app/view/agents/workspacestore.ts");
                    W.closeWorkspaceTab(${JSON.stringify(ctx.agentId)}, "session");
                    return true;`
                );
                const back = await closePaneTabs(h, ctx);
                const ok = typed && left && afterAgent === TYPED && away && afterTab === TYPED && back;
                return [ok, { typed, left, afterAgent, away, afterTab, back }];
            });

            await step("Esc in the Brainstorm tab's answer field leaves it, its text kept and the keyboard still on the pane side, on the Agent surface and in the Cockpit zoom", async () => {
                const TYPED = "Queue them";
                const leave = async (surface) => {
                    const FIELD = `document.querySelector('${surface} aside[aria-label="Workspace"] [data-brainstorm-answer]')`;
                    const drew = await polishWaitFor(h, `${FIELD} != null`, kit.WAIT_MS);
                    await h.ev(`(() => {
                        const el = ${FIELD};
                        el?.focus();
                        if (el) {
                            Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value").set.call(el, ${JSON.stringify(TYPED)});
                            el.dispatchEvent(new Event("input", { bubbles: true }));
                        }
                        return true;
                    })()`);
                    const read = () =>
                        h.ev(`(() => {
                            const el = ${FIELD};
                            return {
                                value: el?.value ?? null,
                                inField: el != null && document.activeElement === el,
                                onSurface: document.activeElement?.matches('${surface}') ?? false,
                                side: el?.closest("[data-keyboard-side]")?.getAttribute("data-keyboard-side") ?? null,
                            };
                        })()`);
                    const before = await read();
                    await lookKey(h, "Escape", "Escape", 27);
                    await polishNap(300);
                    const after = await read();
                    // the text is the draft's, which the next run of this step would find
                    await h.ev(`(() => {
                        const el = ${FIELD};
                        if (el) {
                            Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value").set.call(el, "");
                            el.dispatchEvent(new Event("input", { bubbles: true }));
                        }
                        return true;
                    })()`);
                    const ok =
                        drew &&
                        before.inField &&
                        before.side === "pane" &&
                        !after.inField &&
                        after.onSurface &&
                        after.value === TYPED &&
                        after.side === "pane";
                    return { ok, drew, before, after };
                };
                const zoom = (id) =>
                    agentPage(
                        h,
                        `globalStore.set((await mod("app/view/agents/cockpitsessionstore.ts")).cockpitZoomAtom, ${JSON.stringify(id)});
                        return true;`
                    );

                await agentPage(
                    h,
                    `const S = await mod("app/view/agents/brainstormstore.ts");
                    S.openBrainstormAt(${JSON.stringify(ctx.agentId)}, {});
                    S.openBrainstormDesign(${JSON.stringify(ctx.agentId)}, false);
                    return true;`
                );
                const agent = await leave("[data-cockpit-surface-wrap]");
                await h.goto("cockpit");
                await zoom(ctx.agentId);
                const zoomed = await leave("[data-cockpit-surface]");
                await h.shot(SHOT(15, "answer-left-zoom"));
                await zoom(null);
                await h.goto("agent");
                await focusAgent(h, ctx.agentId);
                const back = await closePaneTabs(h, ctx);
                return [agent.ok && zoomed.ok && back, { agent, zoomed, back }];
            });

            await step("an edit typed on a part in the Brainstorm tab is still open with its text after another agent and back, and after another pane tab and back; the box takes the focus only on Edit, and Esc closes it", async () => {
                const at = editAt(`[data-brainstorm-part="${EDITED.id}"]`);
                await openDesign(h, ctx);
                const started = await startEdit(h, at);
                const before = await readEdit(h, at);
                await typeEdit(h, at, EDIT_TYPED);

                const agent = await awayToAgent(h, ctx, otherTab);
                await polishWaitFor(h, `${at}?.querySelector("[data-brainstorm-edit]") != null`, kit.WAIT_MS);
                const afterAgent = await readEdit(h, at);

                await agentPage(
                    h,
                    `const W = await mod("app/view/agents/workspacestore.ts");
                    W.openWorkspaceTab(${JSON.stringify(ctx.agentId)}, { kind: "session", section: "context" });
                    return true;`
                );
                const tab = await polishWaitFor(h, `${PANE} == null`, kit.WAIT_MS);
                await h.ev(`document.querySelector('[data-workspace-tab="brainstorm"] [role="tab"]')?.click()`);
                await polishWaitFor(h, `${at}?.querySelector("[data-brainstorm-edit]") != null`, kit.WAIT_MS);
                const afterTab = await readEdit(h, at);
                await h.shot(SHOT(12, "edit-kept"));

                await escEdit(h, at);
                const closed = await polishWaitFor(h, `${at} != null && ${at}.querySelector("[data-brainstorm-edit]") == null`, kit.WAIT_MS);
                const afterEsc = await readEdit(h, at);
                await agentPage(
                    h,
                    `const W = await mod("app/view/agents/workspacestore.ts");
                    W.closeWorkspaceTab(${JSON.stringify(ctx.agentId)}, "session");
                    return true;`
                );
                const kept = (e) => e.value === EDIT_TYPED && e.rowOpen === "true" && !e.focused;
                const ok =
                    started && before.value === EDITED.body && before.focused && agent && kept(afterAgent) && tab && kept(afterTab) && closed && afterEsc.rowOpen === "true";
                return [ok, { started, before, agent, afterAgent, tab, afterTab, closed, afterEsc }];
            });

            await step("the check review's row of a part shows the edit started in the design, and keeps it over another agent and back; Esc closes it", async () => {
                const inDesign = editAt(`[data-brainstorm-part="${EDITED.id}"]`);
                const inReview = editAt(`[data-brainstorm-review-row="${EDITED.id}"]`);
                const started = await startEdit(h, inDesign);
                await typeEdit(h, inDesign, EDIT_TYPED);
                writeFile(ctx, IN_REVIEW);
                const shown = await polishWaitFor(h, `${inReview} != null`, kit.BS_POLL_WAIT_MS);
                const shared = await readEdit(h, inReview);
                const agent = await awayToAgent(h, ctx, otherTab);
                await polishWaitFor(h, `${inReview} != null`, kit.WAIT_MS);
                const back = await readEdit(h, inReview);
                await h.shot(SHOT(13, "edit-in-review"));
                await escEdit(h, inReview);
                const closed = await polishWaitFor(h, `${inReview} != null && ${inReview}.querySelector("[data-brainstorm-edit]") == null`, kit.WAIT_MS);
                await agentPage(
                    h,
                    `const S = await mod("app/view/agents/brainstormstore.ts");
                    S.openBrainstormDesign(${JSON.stringify(ctx.agentId)}, false);
                    return true;`
                );
                writeFile(ctx, JUDGE_PICK);
                const closedPane = await closePaneTabs(h, ctx);
                const card = await polishWaitFor(h, `${CARD}?.querySelector('[data-view-swap="judged"]') != null`, kit.BS_POLL_WAIT_MS);
                const ok =
                    started &&
                    shown &&
                    shared.value === EDIT_TYPED &&
                    agent &&
                    back.value === EDIT_TYPED &&
                    !back.focused &&
                    closed &&
                    closedPane &&
                    card;
                return [ok, { started, shown, shared, agent, back, closed, closedPane, card }];
            });

            await step("the check review shows the edits open on an unchanged part and on a note, each under its own line without a press or the focus; Esc closes one and leaves the other, and a sent one closes to its link", async () => {
                const DRAWN = [
                    { id: UNCHANGED.id, line: "unchanged", text: UNCHANGED_TYPED },
                    { id: NOTE.id, line: "notes", text: NOTE_TYPED },
                ];
                const inDesign = (id) => editAt(`[data-brainstorm-part="${id}"]`);
                const lineOf = (x) => editAt(`[data-brainstorm-review-links="${x.line}"]`);
                const boxOf = (x) => `${lineOf(x)}?.querySelector('[data-brainstorm-review-edit="${x.id}"]')`;
                // the box, how many its line holds, whether it sits under the titles, and its part's link
                const read = async (x) => ({
                    ...(await readEdit(h, boxOf(x))),
                    ...(await h.ev(`(() => {
                        const box = ${boxOf(x)}?.getBoundingClientRect();
                        const link = ${lineOf(x)}?.querySelector('[data-brainstorm-review-link="${x.id}"]');
                        return {
                            boxes: ${lineOf(x)}?.querySelectorAll("[data-brainstorm-edit]").length ?? null,
                            under: box != null && link != null && box.top >= link.getBoundingClientRect().bottom,
                            link: link?.getAttribute("aria-expanded") ?? null,
                        };
                    })()`)),
                });
                const open = (r, x) => r.value === x.text && r.boxes === 1 && r.under && !r.focused && r.link === "false";
                const plain = (r) => r.value == null && r.boxes === 0 && r.link === "false";
                const linesDrawn = DRAWN.map((x) => `${lineOf(x)} != null`).join(" && ");
                const gone = (x) =>
                    polishWaitFor(h, `${lineOf(x)} != null && ${lineOf(x)}.querySelector("[data-brainstorm-edit]") == null`, kit.WAIT_MS);

                writeFile(ctx, NOTED);
                await openDesign(h, ctx);
                await polishWaitFor(h, `${inDesign(NOTE.id)} != null`, kit.BS_POLL_WAIT_MS);
                const started = [];
                for (const x of DRAWN) {
                    started.push(await startEdit(h, inDesign(x.id)));
                    await typeEdit(h, inDesign(x.id), x.text);
                }
                writeFile(ctx, NOTED_IN_REVIEW);
                await polishWaitFor(h, linesDrawn, kit.BS_POLL_WAIT_MS);
                const first = [await read(DRAWN[0]), await read(DRAWN[1])];
                const agent = await awayToAgent(h, ctx, otherTab);
                await polishWaitFor(h, linesDrawn, kit.WAIT_MS);
                const back = [await read(DRAWN[0]), await read(DRAWN[1])];
                await h.ev(`${lineOf(DRAWN[0])}?.scrollIntoView({ block: "center" })`);
                await h.shot(SHOT(14, "edits-under-lines"));

                await escEdit(h, boxOf(DRAWN[0]));
                const closed = await gone(DRAWN[0]);
                const afterEsc = [await read(DRAWN[0]), await read(DRAWN[1])];

                await recordSends(h);
                await h.ev(`(() => {
                    const el = ${boxOf(DRAWN[1])}?.querySelector("[data-brainstorm-edit]");
                    el?.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", code: "Enter", bubbles: true, cancelable: true }));
                    return el != null;
                })()`);
                const line = await waitSent(h, 0);
                const sentClosed = await gone(DRAWN[1]);
                const afterSend = await read(DRAWN[1]);
                // the next step counts its own lines from 0
                await h.ev(`(() => { window.__rbsSent = []; return true; })()`);

                await agentPage(
                    h,
                    `const S = await mod("app/view/agents/brainstormstore.ts");
                    S.openBrainstormDesign(${JSON.stringify(ctx.agentId)}, false);
                    return true;`
                );
                writeFile(ctx, JUDGE_PICK);
                const closedPane = await closePaneTabs(h, ctx);
                const card = await polishWaitFor(h, `${CARD}?.querySelector('[data-view-swap="judged"]') != null`, kit.BS_POLL_WAIT_MS);
                const ok =
                    started.every(Boolean) &&
                    DRAWN.every((x, i) => open(first[i], x) && open(back[i], x)) &&
                    agent &&
                    closed &&
                    plain(afterEsc[0]) &&
                    open(afterEsc[1], DRAWN[1]) &&
                    line === `brainstorm: edit ${NOTE.id}: ${NOTE_TYPED}` &&
                    sentClosed &&
                    plain(afterSend) &&
                    closedPane &&
                    card;
                return [ok, { started, first, agent, back, closed, afterEsc, line, sentClosed, afterSend, closedPane, card }];
            });

            await step("a pick sends its line: option 2 sends what the pane sends for it, recorded as picked here", async () => {
                await recordSends(h);
                const clicked = await h.ev(`(() => {
                    const b = ${CARD}?.querySelector('[data-rendered-bs-option="1"]');
                    if (!b || b.disabled) return false;
                    b.click();
                    return true;
                })()`);
                const line = await waitSent(h, 0);
                const records = await answerRecords(h, ctx);
                const last = records[records.length - 1] ?? null;
                const ok =
                    clicked &&
                    line === "Memory gate" &&
                    last?.origin === "transcript" &&
                    last?.question === 3 &&
                    last?.line === "Memory gate";
                return [ok, { clicked, line, last }];
            });

            await step("a detail of several lines keeps its line breaks and column spaces: on the Rendered card, on the pane's option and under its decided question", async () => {
                const drawnDetail = async (at) => {
                    const span = `[...(${at}?.querySelectorAll("span") ?? [])].find((s) => s.children.length === 0 && s.textContent.includes("948.50"))`;
                    await polishWaitFor(h, `${span} != null`, kit.BS_POLL_WAIT_MS);
                    return h.ev(`(() => {
                        const el = ${span};
                        if (!el) return null;
                        const style = getComputedStyle(el);
                        const line = parseFloat(style.lineHeight) || 1.2 * parseFloat(style.fontSize);
                        return { text: el.innerText, lines: el.offsetHeight / line };
                    })()`);
                };
                writeFile(ctx, MULTILINE);
                await drawn(h, `(card?.innerText ?? "").includes(${JSON.stringify(MULTILINE.question.text)})`);
                const card = await drawnDetail(CARD);
                await h.shot(SHOT(16, "multiline-card"));

                await agentPage(
                    h,
                    `const S = await mod("app/view/agents/brainstormstore.ts");
                    S.openBrainstormAt(${JSON.stringify(ctx.agentId)}, {});
                    S.openBrainstormDesign(${JSON.stringify(ctx.agentId)}, false);
                    return true;`
                );
                const option = await drawnDetail(`${PANE}?.querySelector('[data-brainstorm-option="0"]')`);
                await h.shot(SHOT(17, "multiline-option"));
                // a narrow pane keeps the history behind its toggle
                await h.ev(`(() => {
                    if (${PANE}?.querySelector("[data-brainstorm-rail-entry]") == null) {
                        ${PANE}?.querySelector("[data-brainstorm-decided]")?.click();
                    }
                    return true;
                })()`);
                const decided = await drawnDetail(`${PANE}?.querySelector("[data-brainstorm-rail-entry] li[data-picked]")`);
                await h.shot(SHOT(18, "multiline-decided"));
                const back = await closePaneTabs(h, ctx);

                const kept = (d) => d != null && d.text === COLUMNS && d.lines > 1.5;
                const ok = kept(card) && kept(option) && kept(decided) && back;
                return [ok, { card, option, decided, back }];
            });
        }),
    ];
};
