// Scenario `workspace-run`: the workspace pane's Run tab, its head and Tasks view (docs/superpowers/plans/
// 2026-11-18-run-tab-polish.md; boards Main and Done). The run and the lead that links it are the shared fixture's
// (workspace-run-fixture.mjs).

import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { setRoster, toolResult, toolUse, userText, writeTranscript } from "./agent-page-fixtures.mjs";
import { CTRL, polishNap, polishWaitFor, REST_WAIT_MS, slowed, timeText } from "./scenarios-shared.mjs";
import {
    ANSWERED_Q,
    arrange,
    childRunId,
    clickAt,
    CHANNEL,
    DAG_ID,
    FINAL_SHOTS,
    MAIN_DOTS,
    OPEN_RUN,
    openRunTab,
    OPTIONS,
    page,
    PANE,
    patchRun,
    pickView,
    QUESTION,
    QUESTION_HEADER,
    readHead,
    reseed,
    RUN_ID,
    SETTLE_MS,
    setWaits,
    SHORT_ID,
    stepper,
    T6_FAIL,
    TAB_DOT,
    TAB_KEY,
    TASK_IDS,
    TASKS,
    teardown,
    TITLE,
    VERIFY_CMD,
    WAIT_MS,
} from "./workspace-run-fixture.mjs";

const NAME = "workspace-run";
const SHOT = (n, what) => `cdp-shots/${NAME}-${n}-${what}.png`;
// openref's refusal once the peek finds no run on the server
const RUN_GONE = "That run no longer exists";
const MAIN_LINE = `2/8 tasks · 9m · ${SHORT_ID} · plan 2026-11-17-stats-dedupe.md`;
const MAIN_SPEND = "Spent ~$2.10 · Tokens 1.2M · Worker time 14m";
const DONE_LINE = `8/8 tasks · 31m · ${SHORT_ID} · plan 2026-11-17-stats-dedupe.md · landed 4c1e9a2`;
const DONE_SPEND = "Spent ~$6.40 · Tokens 3.4M · Worker time 41m";
const T1_LEAD = "Added per-host counters and a linkshelf stats backend, with 9 tests.";
const T1_FILES = [["internal/stats/counters.go", "+120", "−4"], ["internal/stats/counters_test.go", "+64", "−8"]];
const VERIFYING_LEAD = "Merged. The plan's Verify is running in the project checkout.";
const REVIEWING_LEAD = "Finished with a commit. A reviewer is judging it against the task and the spec.";
const DECIDING = "The lead is deciding: retry, escalate, skip or send back.";
const PULSING = new Set(["working", "asked"]);
const FINAL_WAITS = "waits for every task";
// the Main board's state word per task: none on merged and plainly running rows; t-2's Verify time is a prefix
const MAIN_WORDS = ["", "verifying ", "asked the lead", "", "reviewing", "failed", "waits on t-3, t-4", "queued"];
const PLAN_REVIEW_MS = 3 * 60_000;
const PLAN_REVIEW_TIME = "3m";
// done-body's filed report and sealed evidence; the Done board's digest has 41m of worker time and no plan shape
const DONE_REPORT_TITLE = "stats dedupe landed";
const DONE_REPORT = `# Run report: ${DONE_REPORT_TITLE}\n\nDAG 1: 8/8 tasks done.\n\n## Landed\n- 4c1e9a2 t-1 per-host counters\n`;
// a lead's report as its prompt asks for one: no headings, so no section holds its lines
const PLAIN_REPORT_LAST = "Open issues: the stats page has no empty state.";
const PLAIN_REPORT = `Tasks:\n- t-1: per-host counters\n- t-2: stats page\n- t-3: dedupe\n- t-4: docs\n- t-5: cleanup\n\nDecisions: skipped the retry of t-4.\n\n${PLAIN_REPORT_LAST}\n`;
const DONE_EVIDENCE = {
    capturedts: 1,
    hash: "h",
    addtotal: 184,
    deltotal: 12,
    runtimems: 0,
    durationms: 31 * 60_000,
    files: [
        { path: "internal/stats/counters.go", add: 120, del: 4 },
        { path: "internal/stats/counters_test.go", add: 64, del: 8 },
    ],
    verifs: [{ result: "pass" }, { result: "pass" }, { result: "fail" }],
};
const DONE_EVIDENCE_LINES = ["31m wall · 41m worker time", "+184 −12 across 2 files", "verification: 2 passed, 1 failed"];
// the Tasks view's box as drawn: its stage rows, and per task row its dot, whether it pulses, and its state word
const readTasks = (h) =>
    page(
        h,
        `const box = document.querySelector("[data-workspace-run] [data-workspace-run-tasks]");
        const stage = (key) => {
            const row = box?.querySelector('[data-workspace-run-stage="' + key + '"]');
            return row ? { text: flat(row), word: flat(row.querySelector("[data-stage-word]")), dot: row.querySelector("[data-row-dot]")?.dataset.rowDot } : null;
        };
        const children = [...(box?.children ?? [])];
        return {
            // a stage row sits in a wrapper that also holds its wait card
            order: children.map((c) => c.dataset.workspaceRunStage ?? c.dataset.workspaceRunTask ?? c.querySelector("[data-workspace-run-stage]")?.dataset.workspaceRunStage ?? null),
            review: stage("planreview"),
            final: stage("final"),
            rows: [...(box?.querySelectorAll("[data-workspace-run-task]") ?? [])].map((r) => {
                const dot = r.querySelector(":scope > button [data-row-dot]");
                return {
                    id: r.dataset.workspaceRunTask,
                    dot: dot?.dataset.rowDot ?? null,
                    pulse: dot?.classList.contains("pulse-dot") ?? false,
                    word: flat(r.querySelector(":scope > button [data-task-state]")),
                };
            }),
        };`
    );

const SETTINGS = `document.querySelector("[data-workspace-run-settings]")`;

// the Settings view as drawn, and the parallelism the dag in the cache holds
const readSettings = (h) =>
    page(
        h,
        `const box = ${SETTINGS};
        const dag = globalStore.get(WOS.getWaveObjectAtom(WOS.makeORef("dag", ${JSON.stringify(DAG_ID)})));
        const button = (text) => [...(box?.querySelectorAll("button") ?? [])].find((b) => flat(b) === text);
        return {
            drawn: box != null,
            text: flat(box),
            width: flat(box?.querySelector('[aria-live="polite"]')),
            lightRow: box?.querySelector("[data-light-reviewers-row]") != null,
            approvals: [...(box?.querySelectorAll('[role="group"][aria-label="Approvals"] button') ?? [])].map((b) => flat(b) + (b.getAttribute("aria-pressed") === "true" ? "*" : "")),
            buttons: ["Copy run id", "Use for new runs", "Save settings"].filter((t) => button(t) != null),
            saveDisabled: button("Save settings")?.disabled ?? null,
            status: box?.querySelector("[data-run-settings-status]")?.dataset.runSettingsStatus ?? null,
            dagWidth: dag?.parallelism ?? null,
        };`
    );

const rowSel = (id) => `document.querySelector('[data-workspace-run] [data-workspace-run-task="${id}"]')`;

// the question in a task's row as drawn, and the row's own dot and word
const readAsk = (h, id) =>
    page(
        h,
        `const row = ${rowSel(id)};
        const box = row?.querySelector("[data-row-ask]");
        const q = (sel) => flat(box?.querySelector(sel));
        return {
            expanded: row?.querySelector(":scope > button")?.getAttribute("aria-expanded") ?? null,
            dot: row?.querySelector(":scope > button [data-row-dot]")?.dataset.rowDot ?? null,
            word: flat(row?.querySelector(":scope > button [data-task-state]")),
            lead: flat(row?.querySelector("[data-body-lead]")),
            owner: box?.dataset.rowAsk ?? null,
            head: flat(box?.firstElementChild),
            header: q("[data-ask-header]"),
            question: q("[data-ask-question]"),
            options: q("[data-ask-options]"),
            until: q("[data-ask-until]"),
            takeOver: box?.querySelector("[data-take-over]") != null,
            optionButtons: [...(box?.querySelectorAll("button") ?? [])].map((b) => flat(b)).filter((t) => ${JSON.stringify(OPTIONS)}.some((o) => t.includes(o))).length,
            tabDot: ${TAB_DOT} != null,
        };`
    );

// the Plan review dialog's title (DOC_REVIEW_COPY in docreview.ts), which the server puts in the item's text
const REVIEW_TITLE = "The plan review failed twice. Proceed as the lead proposes?";
const LEAD_Q = "Which wording of the README line wins?";
const LEAD_HAS_NOTE = "The lead has it. It is idle: this comes to you in 5 min if it doesn't act.";
const STOP_WHY = "2 of 8 tasks done; the rest wait for a lead.";

// what the fixture's digest names as t-6's failing line
const T6_FAIL_LINE = "pocket_test.go:48: got 3 bookmarks, want 4";
const FINAL_CMD = "npm run e2e";
const FINAL_FAIL = `Final \`${FINAL_CMD}\` exit 1: bookmarks-list has no rows`;
const FINAL_ITEM_TEXT = `The final stage failed on the merged result: ${FINAL_FAIL}`;
const FINAL_WHY = "8 of 8 tasks done. The lead was woken for it and fixes it in a fix round, or asks you when no round is left.";
const LAND_REASON = "the checkout has changes to README.md";
const LAND_WHY = `The work is on wave/${RUN_ID}. It lands by itself once those changes are committed, stashed or moved aside.`;
const CANCEL_REFUSED = "cancelling dag: the lead's process did not stop";
const LAND_ACTS = ["Retry land", "Fix with agent", "Dismiss"];

// a run between the fixture's two boards: the Done board's merged tasks, with the run, its dag and its final stage as given
const stagedRun = ({ run, dag = {}, final }) => (seed) => {
    const { final: passed, ...group } = seed.dag;
    return { ...seed, run: { ...seed.run, completedts: undefined, land: undefined, ...run }, dag: { ...group, finalcmd: FINAL_CMD, final: final === undefined ? passed : final ?? undefined, ...dag } };
};

// samples what read gives each frame while act runs and the page settles, so a tween shows as more than two values
async function sampled(h, read, act) {
    await page(h, `window.__wrSample = sampleFrames(() => ${read}); return true;`);
    await act();
    await polishNap(SETTLE_MS);
    return page(h, `window.__wrSample.stop(); const v = window.__wrSample.values; delete window.__wrSample; return v;`);
}

// the opacity of each copy of the head's word: two copies at once is a cross-fade
const HEAD_FADE = `[...document.querySelectorAll("[data-workspace-run-state] [data-crossfade]")].map((e) => getComputedStyle(e).opacity).join("|")`;
const faded = (values) => values.some((v) => v.includes("|"));
const WAIT_CARD = `document.querySelector("[data-workspace-run-wait]")`;
// the card's reveal: PaneReveal's box, two above it
const CARD_HEIGHT = `${WAIT_CARD}?.parentElement?.parentElement?.offsetHeight ?? null`;

// the run page's head and wait as drawn, with what each offers
const readPage = (h) =>
    page(
        h,
        `const tab = document.querySelector("[data-workspace-run]");
        const q = (sel) => tab?.querySelector(sel);
        const wait = q("[data-workspace-run-wait]");
        const stage = q('[data-workspace-run-stage="final"]');
        return {
            state: flat(q("[data-workspace-run-state]")),
            tone: q("[data-workspace-run-state]")?.dataset.workspaceRunState ?? null,
            line: flat(q("[data-workspace-run-line]")),
            cancel: q("[data-workspace-run-cancel]") != null,
            cancelError: flat(q("[data-workspace-run-cancel-error]")),
            owner: wait?.dataset.workspaceRunWait ?? null,
            underFinal: wait != null && stage?.parentElement?.contains(wait) === true,
            head: flat(wait?.querySelector("[data-card-head]")),
            label: flat(wait?.querySelector("[data-wait-label]")),
            why: flat(wait?.querySelector("[data-wait-why]")),
            note: flat(wait?.querySelector("[data-wait-note]")),
            acts: [...(wait?.querySelectorAll("[data-wait-act]") ?? [])].map((b) => flat(b)),
            refusal: flat(wait?.querySelector("[data-wait-refusal]")),
            final: flat(stage?.querySelector("[data-stage-word]")),
            finalDot: stage?.querySelector("[data-row-dot]")?.dataset.rowDot ?? null,
            body: q("[data-workspace-run-done]")?.dataset.workspaceRunDone ?? null,
            heading: flat(q("[data-evidence-block] > div > :first-child")),
            text: flat(tab),
        };`
    );

// the page once ok holds for it, or as it stands after WAIT_MS
async function pageWhen(h, ok) {
    const end = Date.now() + WAIT_MS;
    for (;;) {
        const p = await readPage(h);
        if (ok(p) || Date.now() > end) return p;
        await polishNap(100);
    }
}

// the cards over the Tasks rows as drawn: the stopped agent's, the wait's with the row it sits under, and whether the
// first drawn takes the waiting color
const readCards = (h) =>
    page(
        h,
        `const tab = document.querySelector("[data-workspace-run]");
        const probe = document.createElement("span");
        probe.className = "text-warning";
        document.body.append(probe);
        const warning = getComputedStyle(probe).color;
        probe.remove();
        const card = (el) => {
            if (el == null) return null;
            const note = el.querySelector("[data-wait-note]");
            return {
                head: flat(el.querySelector("[data-card-head]")),
                text: flat(el),
                note: flat(note),
                warm: note != null && getComputedStyle(note).color === warning,
                buttons: [...el.querySelectorAll("button")].map((b) => flat(b)),
            };
        };
        const stopped = tab?.querySelector("[data-workspace-run-stopped]");
        const wait = tab?.querySelector("[data-workspace-run-wait]");
        return {
            who: stopped?.dataset.workspaceRunStopped ?? null,
            stopped: card(stopped),
            wait: card(wait),
            label: flat(wait?.querySelector("[data-wait-label]")),
            at: wait?.closest("[data-workspace-run-task]")?.dataset.workspaceRunTask ?? "top",
            atWord: flat(wait?.closest("[data-workspace-run-task]")?.querySelector("[data-task-state]")),
            text: flat(tab),
        };`
    );

// the cards once ok holds for them, or as they stand after WAIT_MS: on a loaded machine a handled card is still folding
// away when a fixed pause ends
async function cardsWhen(h, ok) {
    const end = Date.now() + WAIT_MS;
    for (;;) {
        const c = await readCards(h);
        if (ok(c) || Date.now() > end) return c;
        await polishNap(100);
    }
}

// when the seeded run's event of that kind happened to a task
const taskEventTs = (h, kind, taskId) =>
    page(
        h,
        `const E = await mod("app/view/agents/runeventstore.ts");
        const events = globalStore.get(E.runEventsAtom(${JSON.stringify(RUN_ID)}));
        return events.find((e) => e.kind === ${JSON.stringify(kind)} && JSON.parse(e.detail).taskid === ${JSON.stringify(taskId)}).ts;`
    );

// opens a task's row by a real click, and reads its body once the reveal settles; keepOpen leaves an open row as it is
async function openTask(h, id, { keepOpen = false } = {}) {
    const row = `document.querySelector('[data-workspace-run] [data-workspace-run-task="${id}"] > button')`;
    const isOpen = keepOpen && (await h.ev(`${row}?.getAttribute("aria-expanded") === "true"`));
    const clicked = isOpen || (await clickAt(h, row));
    await polishNap(SETTLE_MS);
    const body = await page(
        h,
        `const row = document.querySelector('[data-workspace-run] [data-workspace-run-task="${id}"]');
        const b = row?.querySelector("[data-task-body]");
        const q = (sel) => flat(b?.querySelector(sel));
        return {
            expanded: row?.querySelector(":scope > button")?.getAttribute("aria-expanded") ?? null,
            lead: q("[data-body-lead]"),
            ran: b?.querySelector("[data-body-ran]") ? { cmd: q("[data-body-ran] [data-ran-command]"), running: b.querySelector('[data-body-ran] [aria-label="Running"]') != null } : null,
            files: [...(b?.querySelectorAll("[data-body-file]") ?? [])].map((f) => [...f.children].map((c) => flat(c)).filter(Boolean)),
            failure: b?.querySelector("[data-body-failure]")?.textContent ?? "",
            deciding: q("[data-body-deciding]"),
            reviewer: q("[data-body-reviewer]"),
            merged: q("[data-body-merged]"),
            depends: q("[data-body-depends]"),
            asked: [...(b?.querySelectorAll("[data-body-asked]") ?? [])].map((a) => [...a.children].map((c) => flat(c))),
            steps: [...(b?.querySelectorAll("[data-body-steps] [data-steps] > div") ?? [])].map((s) => flat(s)),
            openAgent: b?.querySelector("[data-open-agent]") != null,
            openChanges: b?.querySelector("[data-open-changes]") != null,
        };`
    );
    return { clicked, ...body };
}

export const workspaceRun = {
    name: NAME,
    surface: "agent",
    arrange: (h) => arrange(h, NAME),
    async assert(h, ctx) {
        const { steps, rec, step } = stepper();
        if (ctx.arrangeError != null) {
            rec(`${NAME}: arrange`, false, ctx.arrangeError);
            return steps;
        }
        const LEAD = JSON.stringify(ctx.leadId);

        // the peek reads the page-only run from the object cache; were it to ask the server, which has no such run, it
        // would be refused and the cache would read the run as gone, so the step puts the run back at a newer version
        await step("Ctrl+click on the run card's Answer in the run peeks the run and opens no tab", async () => {
            await page(
                h,
                `const P = await mod("app/view/jarvis/peekstore.ts");
                window.__wrPeeks = [];
                window.__wrPeekOff = globalStore.sub(P.peekItemAtom, () => {
                    const item = globalStore.get(P.peekItemAtom);
                    if (item) window.__wrPeeks.push(item.target);
                });
                return true;`
            );
            const clicked = await clickAt(h, OPEN_RUN, CTRL);
            await polishNap(SETTLE_MS);
            const r = await page(
                h,
                `const P = await mod("app/view/jarvis/peekstore.ts");
                const T = await mod("app/cockpit/notificationstore.ts");
                const refused = (t) => t.title === ${JSON.stringify(RUN_GONE)};
                // the peek settles either way: ready on the run, or refused with its toast
                await until(() => globalStore.get(P.peekItemAtom)?.status === "ready" || globalStore.get(T.toastsAtom).some(refused));
                globalStore.get(T.toastsAtom).filter(refused).forEach((t) => T.dismissToast(t.id));
                window.__wrPeekOff();
                const out = { tabs: ws(${LEAD}).tabs.length, peeks: window.__wrPeeks, pane: ${PANE} != null };
                delete window.__wrPeeks;
                delete window.__wrPeekOff;
                P.closePeek();
                return out;`
            );
            await reseed(h, ctx, { now: ctx.now });
            await polishNap(SETTLE_MS);
            const peeked = r.peeks.some((t) => t.kind === "run" && t.runId === RUN_ID);
            return [clicked && r.tabs === 0 && !r.pane && peeked, r];
        });

        // Main board
        await step("head: title, Running, facts line, Spent / Tokens / Worker time line, 8-segment strip, segmented Tasks 8 | Activity N | Graph (Main board)", async () => {
            const opened = await openRunTab(h);
            const t = await readHead(h);
            await h.shot(SHOT(1, "head"));
            const ok =
                opened &&
                t.pane === "open" &&
                t.active === TAB_KEY &&
                t.run === RUN_ID &&
                t.head.startsWith(TITLE) &&
                t.state === "working" &&
                t.stateText === "Running" &&
                t.line === MAIN_LINE &&
                t.spend === MAIN_SPEND &&
                JSON.stringify(t.strip) === JSON.stringify(MAIN_DOTS) &&
                JSON.stringify(t.views) === JSON.stringify(["Tasks8", "Activity23", "Graph", "Settings"]) &&
                t.view === "tasks" &&
                t.indicator === "tasks" &&
                !t.needs &&
                !t.totals;
            return [ok, t];
        });

        await step("the segmented control switches to Activity and Graph and back, the active fill moving", async () => {
            // the fill's x on every frame of each swap, slowed, until it rests on its tab: more than two distinct values
            // is a slide, not a jump
            const swap = (view) =>
                page(
                    h,
                    `const fill = () => document.querySelector("[data-workspace-run] [data-run-view-indicator]");
                    const tab = document.querySelector('[data-workspace-run] [data-run-view="${view}"]');
                    const xs = sampleFrames(() => { const r = fill()?.getBoundingClientRect(); return r ? Math.round(r.x) : null; });
                    tab.click();
                    const rested = await until(() => Math.round(fill()?.getBoundingClientRect().x) === Math.round(tab.getBoundingClientRect().x), ${REST_WAIT_MS});
                    xs.stop();
                    return { xs: xs.values, rested };`
                );
            const runs = [];
            for (const view of ["activity", "graph", "tasks"]) {
                const { xs, rested } = await slowed(h, () => swap(view));
                const t = await readHead(h);
                runs.push({ view, xs, rested, shown: t.view, fill: t.indicator });
            }
            const ok = runs.every((r) => r.rested && r.shown === r.view && r.fill === r.view && r.xs.length >= 3);
            return [ok, runs];
        });

        await step("Tasks: Plan review row with its time, 8 task rows with their dots (merged, working pulsing, asked pulsing, failed, waits) and state words, Final verification row (Main board)", async () => {
            // the reviewer's start, which the shared fixture leaves out to keep the Activity scenario's rows: 3m before its verdict
            const seeded = await page(
                h,
                `const E = await mod("app/view/agents/runeventstore.ts");
                const RUN = ${JSON.stringify(RUN_ID)};
                const prev = globalStore.get(E.runEventsAtom(RUN));
                const verdict = prev.find((e) => e.kind === "plan-reviewed");
                if (verdict == null) return false;
                const started = { id: "fx-wr-pr-start", runid: RUN, channelid: verdict.channelid, kind: "stage-session-started", ts: verdict.ts - ${PLAN_REVIEW_MS}, detail: JSON.stringify({ role: "plan-reviewer" }) };
                E.seedRunEvents(RUN, [...prev, started]);
                return true;`
            );
            await polishNap(SETTLE_MS);
            const t = await readTasks(h);
            await h.shot(SHOT(3, "tasks"));
            const ok =
                seeded &&
                JSON.stringify(t.order) === JSON.stringify(["planreview", ...TASK_IDS, "final"]) &&
                t.review?.word === "passed" &&
                t.review?.dot === "merged" &&
                t.review?.text.endsWith(PLAN_REVIEW_TIME) &&
                t.final?.word === FINAL_WAITS &&
                t.final?.dot === "waits" &&
                JSON.stringify(t.rows.map((r) => r.dot)) === JSON.stringify(MAIN_DOTS) &&
                t.rows.every((r) => r.pulse === PULSING.has(r.dot)) &&
                t.rows.every((r, i) => (MAIN_WORDS[i].endsWith(" ") ? r.word.startsWith(MAIN_WORDS[i]) : r.word === MAIN_WORDS[i]));
            return [ok, t];
        });

        await step("t-3 is open on arrival with its description, the lead's question, its options, the countdown and Take over", async () => {
            const a = await readAsk(h, "t-3");
            await h.shot(SHOT(8, "t3-lead-ask"));
            const ok =
                a.expanded === "true" &&
                a.lead === TASKS.find((t) => t.id === "t-3").description &&
                a.owner === "lead" &&
                /^t-3 asked the lead · lead is answering · \dm left$/.test(a.head) &&
                a.header === QUESTION_HEADER &&
                a.question === QUESTION &&
                a.options === OPTIONS.join(" · ") &&
                /^the lead answers in \dm unless you take over$/.test(a.until) &&
                a.takeOver &&
                a.optionButtons === 0 &&
                !a.tabDot;
            return [ok, a];
        });

        await step("t-1 opens to its summary, two files with counts, review passed · merged, Open agent and Open changes; Open changes opens the Changes tab", async () => {
            const b = await openTask(h, "t-1");
            const mergedTs = await taskEventTs(h, "task-merged", "t-1");
            await h.shot(SHOT(4, "t1-open"));
            const opened = await clickAt(h, `document.querySelector('[data-workspace-run-task="t-1"] [data-open-changes]')`);
            await polishNap(SETTLE_MS);
            const tabs = await page(
                h,
                `const w = ws(${LEAD});
                const changes = w.tabs.find((t) => t.kind === "changes");
                return { active: w.active ?? null, kinds: w.tabs.map((t) => t.kind), selected: changes?.selected ?? null, drawn: document.querySelector("[data-workspace-tab=changes]") != null };`
            );
            // back to the Run tab, so the steps after read it
            await clickAt(h, `document.querySelector('[data-workspace-tab="${TAB_KEY}"] [role="tab"]')`);
            await polishNap(SETTLE_MS);
            const ok =
                b.clicked &&
                b.expanded === "true" &&
                b.lead === T1_LEAD &&
                JSON.stringify(b.files) === JSON.stringify(T1_FILES) &&
                b.merged === `review passed · merged ${timeText(mergedTs)}` &&
                b.openAgent &&
                b.openChanges &&
                opened &&
                tabs.kinds.includes("changes") &&
                tabs.selected === T1_FILES[0][0] &&
                tabs.drawn;
            return [ok, { body: b, tabs }];
        });

        await step("t-1 lists asked · answered by the lead with its question", async () => {
            const b = await openTask(h, "t-1", { keepOpen: true });
            const answeredTs = await taskEventTs(h, "child-answered", "t-1");
            const ok =
                b.expanded === "true" &&
                b.asked.length === 1 &&
                b.asked[0][0] === `asked · answered by the lead ${timeText(answeredTs)}` &&
                b.asked[0][1] === ANSWERED_Q;
            return [ok, { expanded: b.expanded, asked: b.asked }];
        });

        await step("t-2 opens to the merged-and-verifying body with its running Ran step; t-5 to the reviewing body with reviewer started … ago", async () => {
            const t2 = await openTask(h, "t-2");
            const t5 = await openTask(h, "t-5");
            await h.shot(SHOT(5, "t2-t5-open"));
            const ok =
                t2.lead === VERIFYING_LEAD &&
                t2.ran?.cmd === VERIFY_CMD &&
                t2.ran.running &&
                t2.files.length === 2 &&
                t2.openChanges &&
                t5.lead === REVIEWING_LEAD &&
                t5.files.length === 2 &&
                /^reviewer started \S+ ago$/.test(t5.reviewer);
            return [ok, { t2, t5 }];
        });

        await step("t-6 opens to its failure output; t-7 to its description and depends on t-3, t-4; t-8 to its description and waits for a free worker", async () => {
            const t6 = await openTask(h, "t-6");
            const t7 = await openTask(h, "t-7");
            const t8 = await openTask(h, "t-8");
            await h.shot(SHOT(6, "t6-t8-open"));
            const desc = (id) => TASKS.find((t) => t.id === id).description;
            const ok =
                t6.failure === T6_FAIL &&
                t6.deciding === DECIDING &&
                !t6.openChanges &&
                t7.lead === desc("t-7") &&
                t7.depends === "depends on t-3, t-4" &&
                !t7.openAgent &&
                t8.lead === desc("t-8") &&
                t8.depends === "depends on t-1 · waits for a free worker";
            return [ok, { t6, t7, t8 }];
        });

        await step("t-4 opens to its worker's latest steps, read from a stubbed RunTranscriptPathCommand pointing at a fixture transcript", async () => {
            const T4 = JSON.stringify(childRunId("t-4"));
            const worker = writeTranscript(ctx.dir, `${NAME}-t4-worker`, [
                userText("Add linkshelf stats over internal/stats."),
                toolUse("toolu_t4_1", "Read", { file_path: "internal/stats/doc.go" }),
                toolResult("toolu_t4_1", "package stats"),
                toolUse("toolu_t4_2", "Read", { file_path: "internal/stats/counters.go" }),
                toolResult("toolu_t4_2", "package stats"),
                toolUse("toolu_t4_3", "Edit", { file_path: "cmd/linkshelf/stats.go", old_string: "", new_string: "package main\n" }),
                toolResult("toolu_t4_3", "The file cmd/linkshelf/stats.go has been updated."),
                toolUse("toolu_t4_4", "Bash", { command: "go build ./...", description: "build" }),
            ]);
            // only t-4's run has a transcript; a cached lookup is dropped, so the row asks again
            await page(
                h,
                `const { RpcApi } = await mod("app/store/wshclientapi.ts");
                const L = await mod("app/view/agents/runlineagestore.ts");
                RpcApi.RunTranscriptPathCommand = async (_client, data) => (data.runid === ${T4} ? ${JSON.stringify(worker)} : "");
                globalStore.set(L.runTranscriptPathsAtom, (prev) => { const next = { ...prev }; delete next[${T4}]; return next; });
                return true;`
            );
            ctx.cleanups.push((h) =>
                page(
                    h,
                    `const { RpcApi } = await mod("app/store/wshclientapi.ts");
                    const L = await mod("app/view/agents/runlineagestore.ts");
                    delete RpcApi.RunTranscriptPathCommand;
                    const ids = ${JSON.stringify(TASK_IDS.map(childRunId))};
                    globalStore.set(L.runTranscriptPathsAtom, (prev) => Object.fromEntries(Object.entries(prev).filter(([id]) => !ids.includes(id))));
                    return true;`
                )
            );
            await openTask(h, "t-4");
            const drawn = await polishWaitFor(h, `${rowSel("t-4")}?.querySelectorAll("[data-body-steps] [data-steps] > div").length === 3`, WAIT_MS);
            await polishNap(SETTLE_MS);
            const b = await openTask(h, "t-4", { keepOpen: true });
            await h.shot(SHOT(9, "t4-steps"));
            const ok =
                drawn &&
                b.expanded === "true" &&
                b.steps.length === 3 &&
                b.steps[0].includes("counters.go") &&
                b.steps[1].includes("stats.go") &&
                b.steps[2].includes("go build") &&
                b.openAgent;
            return [ok, { drawn, expanded: b.expanded, steps: b.steps }];
        });

        await step("Take over (the dag action RPCs stubbed as today's answer step stubs them) makes the question answerable inline; picking an option and sending returns t-3 to working and the tab's waiting dot goes", async () => {
            // the engine's side: a take-over moves the ask to you, an answer clears it, and the digest follows each
            await page(
                h,
                `const { RpcApi } = await mod("app/store/wshclientapi.ts");
                const L = await mod("app/view/agents/runlineagestore.ts");
                const RUN = ${JSON.stringify(RUN_ID)};
                const asks = () => globalStore.get(C.childAsksAtom)[RUN] ?? [];
                const t3Waits = (waitreason) =>
                    globalStore.set(L.runDigestsAtom, (prev) => ({ ...prev, [RUN]: { ...prev[RUN], tasks: prev[RUN].tasks.map((t) => (t.taskid === "t-3" ? { ...t, waitreason } : t)) } }));
                window.__wrActions = [];
                window.__wrAnswers = [];
                RpcApi.DagActionCommand = async (_client, data) => {
                    window.__wrActions.push(data);
                    globalStore.set(C.childAsksAtom, (prev) => ({ ...prev, [RUN]: asks().map((a) => (a.taskid === data.taskid ? { ...a, owner: "user", note: "You took this over from the lead." } : a)) }));
                    t3Waits("ask");
                };
                RpcApi.DagAsksCommand = async () => ({ asks: asks() });
                RpcApi.DagAnswerCommand = async (_client, data) => {
                    window.__wrAnswers.push(data);
                    globalStore.set(C.childAsksAtom, (prev) => ({ ...prev, [RUN]: [] }));
                    t3Waits("");
                };
                return true;`
            );
            ctx.cleanups.push((h) =>
                page(
                    h,
                    `const { RpcApi } = await mod("app/store/wshclientapi.ts");
                    delete RpcApi.DagActionCommand;
                    delete RpcApi.DagAsksCommand;
                    delete RpcApi.DagAnswerCommand;
                    delete window.__wrActions;
                    delete window.__wrAnswers;
                    return true;`
                )
            );
            const took = await clickAt(h, `${rowSel("t-3")}?.querySelector("[data-take-over]")`);
            const yours = await polishWaitFor(h, `${rowSel("t-3")}?.querySelector('[data-row-ask="you"]') != null`, WAIT_MS);
            await polishNap(SETTLE_MS);
            const taken = await readAsk(h, "t-3");
            await h.shot(SHOT(10, "t3-yours"));
            const picked = await clickAt(
                h,
                `[...(${rowSel("t-3")}?.querySelectorAll('[data-row-ask="you"] button') ?? [])].find((b) => b.innerText.includes(${JSON.stringify(OPTIONS[0])}))`
            );
            // a single-select pick sends on click; Send answer covers a bar that waits for it
            await polishNap(SETTLE_MS);
            await clickAt(h, `[...(${rowSel("t-3")}?.querySelectorAll('[data-row-ask="you"] button:not([disabled])') ?? [])].find((b) => b.innerText.trim() === "Send answer")`);
            const gone = await polishWaitFor(h, `${TAB_DOT} == null && ${rowSel("t-3")}?.querySelector("[data-row-ask]") == null`, WAIT_MS);
            await polishNap(SETTLE_MS);
            const after = await readAsk(h, "t-3");
            const sent = await h.ev(`({ actions: window.__wrActions, answers: window.__wrAnswers })`);
            await h.shot(SHOT(11, "t3-answered"));
            const ok =
                took &&
                yours &&
                sent.actions?.length === 1 &&
                sent.actions[0].action === "takeover" &&
                sent.actions[0].taskid === "t-3" &&
                taken.owner === "you" &&
                taken.word === "asking you" &&
                taken.optionButtons >= OPTIONS.length &&
                taken.tabDot &&
                picked &&
                gone &&
                sent.answers?.length === 1 &&
                sent.answers[0].taskid === "t-3" &&
                sent.answers[0].runid === RUN_ID &&
                after.owner === null &&
                after.dot === "working" &&
                after.word === "" &&
                !after.tabDot;
            return [ok, { took, yours, taken, picked, gone, after, sent }];
        });

        await step("settings: the Settings view lists the dials; + on parallelism then Save settings sends the new width (SetRunSettingsCommand stubbed) and the dag shows it", async () => {
            // the server's side: a save lands on the dag, which the view reads back through the cache. The version
            // is past the cache's, and ctx.version moves with it so the Done board's reseed stays newer. The shared
            // fixture's run is an adaptive lead, which has no scheduler to reconfigure, so this step's copy is an engine run
            ctx.version += 1;
            await page(
                h,
                `const { RpcApi } = await mod("app/store/wshclientapi.ts");
                const run = globalStore.get(WOS.getWaveObjectAtom(WOS.makeORef("run", ${JSON.stringify(RUN_ID)})));
                WOS.updateWaveObject({ updatetype: "update", otype: "run", oid: run.oid, obj: { ...run, version: ${ctx.version}, orchestration: "engine" } });
                window.__wrSaves = [];
                RpcApi.SetRunSettingsCommand = async (_client, data) => {
                    window.__wrSaves.push(data);
                    const dag = globalStore.get(WOS.getWaveObjectAtom(WOS.makeORef("dag", ${JSON.stringify(DAG_ID)})));
                    WOS.updateWaveObject({ updatetype: "update", otype: "dag", oid: dag.oid, obj: { ...dag, version: ${ctx.version}, parallelism: data.parallelism ?? dag.parallelism } });
                };
                return true;`
            );
            ctx.cleanups.push((h) =>
                page(
                    h,
                    `const { RpcApi } = await mod("app/store/wshclientapi.ts");
                    delete RpcApi.SetRunSettingsCommand;
                    delete window.__wrSaves;
                    return true;`
                )
            );
            const head = await pickView(h, "settings");
            const before = await readSettings(h);
            await h.shot(SHOT(12, "settings"));
            const stepped = await clickAt(h, `${SETTINGS}?.querySelector('[aria-label="More concurrent workers"]')`);
            await polishNap(SETTLE_MS);
            const dirty = await readSettings(h);
            const saved = await clickAt(h, `[...(${SETTINGS}?.querySelectorAll("button") ?? [])].find((b) => b.innerText.trim() === "Save settings")`);
            const landed = await polishWaitFor(h, `${SETTINGS}?.querySelector('[data-run-settings-status="saved"]') != null`, WAIT_MS);
            await polishNap(SETTLE_MS);
            const after = await readSettings(h);
            const sent = await h.ev(`window.__wrSaves`);
            await h.shot(SHOT(13, "settings-saved"));
            const ok =
                head.view === "settings" &&
                before.drawn &&
                before.width === "4" &&
                before.dagWidth === 4 &&
                before.lightRow &&
                JSON.stringify(before.approvals) === JSON.stringify(["Ask me*", "Autonomous"]) &&
                JSON.stringify(before.buttons) === JSON.stringify(["Copy run id", "Use for new runs", "Save settings"]) &&
                before.saveDisabled === true &&
                stepped &&
                dirty.width === "5" &&
                dirty.dagWidth === 4 &&
                dirty.saveDisabled === false &&
                saved &&
                landed &&
                sent?.length === 1 &&
                sent[0].runid === RUN_ID &&
                sent[0].parallelism === 5 &&
                after.dagWidth === 5 &&
                after.width === "5" &&
                after.saveDisabled === true;
            return [ok, { head: head.view, before, dirty, after, sent }];
        });

        const askLead = (question) =>
            setRoster(h, [{ ...ctx.lead, state: "asking", blockedMs: 60_000, ask: { oref: `block:${ctx.lead.blockId}`, ...question } }]);
        const askItem = (text) => ({ key: `ask:block:${ctx.lead.blockId}`, kind: "ask", action: "Answer", text });
        const ANSWER = `document.querySelector("[data-workspace-run] [data-wait-answer]")`;
        const DIALOG = `document.querySelector("[data-doc-review]")`;

        await step("answer from the card: in the lead's own pane a plan review's card reads the dialog's title and Answer opens the dialog over the surface; a question's card reads it, and Answer gives an expanded pane's place back to the transcript with its card", async () => {
            await reseed(h, ctx, { now: ctx.now });
            await pickView(h, "tasks");
            const plan = join(ctx.dir, "plan.md");
            writeFileSync(plan, "# Stats and dedupe\n\nOne task per package.\n");
            await askLead({
                askId: "fx-wr-review",
                questions: [{ header: "Plan review", question: `${plan}\n- The dedupe task names no test.`, options: [{ label: "Accept all and proceed" }, { label: "Request changes" }] }],
            });
            await setWaits(h, ctx, [askItem(REVIEW_TITLE)]);
            // the focused lead's review opens by itself once; closed, the card is the way back to it
            const auto = await polishWaitFor(h, `${DIALOG} != null`, WAIT_MS);
            await page(h, `const D = await mod("app/view/agents/docreview.ts"); globalStore.set(D.docReviewAtom, null); return true;`);
            await polishWaitFor(h, `${DIALOG} == null`, WAIT_MS);
            await polishNap(SETTLE_MS);
            const review = await cardsWhen(h, (c) => c.label.includes(REVIEW_TITLE) && c.wait?.buttons.length === 1);
            await h.shot(SHOT(17, "answer-review-card"));
            const pressed = await clickAt(h, ANSWER);
            const dialog = await polishWaitFor(h, `${DIALOG} != null`, WAIT_MS);
            const surface = await page(h, `return globalStore.get(agentsModel().surfaceAtom);`);
            await polishNap(SETTLE_MS);
            await h.shot(SHOT(18, "answer-review-dialog"));
            await page(h, `const D = await mod("app/view/agents/docreview.ts"); globalStore.set(D.docReviewAtom, null); return true;`);
            await polishWaitFor(h, `${DIALOG} == null`, WAIT_MS);

            await askLead({ askId: "fx-wr-question", questions: [{ header: "Wording", question: LEAD_Q, options: [{ label: "Mine" }, { label: "Theirs" }] }] });
            await setWaits(h, ctx, [askItem(LEAD_Q)]);
            await page(h, `W.setWorkspaceExpanded(${LEAD}, true); return true;`);
            await polishNap(SETTLE_MS);
            const question = await cardsWhen(h, (c) => c.label.includes(LEAD_Q));
            await h.shot(SHOT(19, "answer-question-card"));
            const asked = await clickAt(h, ANSWER);
            await polishNap(SETTLE_MS);
            const after = await page(
                h,
                `const center = [...document.querySelectorAll("[data-agent-center] *")].find((e) => e.children.length === 0 && e.textContent.trim() === ${JSON.stringify(LEAD_Q)});
                const r = center?.getBoundingClientRect();
                return { expanded: ws(${LEAD}).expanded, focused: globalStore.get(agentsModel().focusIdAtom) === ${LEAD}, side: globalStore.get(W.keyboardSideAtom),
                    question: r != null && r.width > 0 && getComputedStyle(center).visibility === "visible" };`
            );
            await h.shot(SHOT(20, "answer-question-open"));
            const ok =
                auto &&
                review.label.includes(REVIEW_TITLE) &&
                JSON.stringify(review.wait?.buttons) === JSON.stringify(["Answer"]) &&
                pressed &&
                dialog &&
                surface === "agent" &&
                question.label.includes(LEAD_Q) &&
                asked &&
                !after.expanded &&
                after.focused &&
                after.side == null &&
                after.question;
            await setRoster(h, [ctx.lead]);
            return [ok, { auto, review, pressed, dialog, surface, question, asked, after }];
        });

        await step("lead stopped: the card grows in saying Lead exited with Relaunch lead and Cancel run, whose it is and what is left standing, in place of the blocked wait", async () => {
            const blocked = { key: `dag-blocked:${DAG_ID}`, kind: "dag-blocked", action: "Review", taskid: "t-6", text: "importer: Pocket export failed: verify" };
            await setWaits(h, ctx, [blocked]);
            const stood = (c) => c.who == null && c.at === "t-6";
            const before = await cardsWhen(h, stood);
            await page(
                h,
                `window.__wrCard = sampleFrames(() => document.querySelector("[data-workspace-run-stopped]")?.parentElement?.parentElement?.offsetHeight ?? null);
                return true;`
            );
            await patchRun(h, ctx, { leaddown: { ts: Date.now() - 30_000, state: "exited" } });
            await polishNap(SETTLE_MS);
            const heights = await page(h, `window.__wrCard.stop(); const v = window.__wrCard.values; delete window.__wrCard; return v;`);
            await setWaits(h, ctx, [{ key: `run-stopped:${RUN_ID}`, kind: "run-stopped", action: "Relaunch lead", text: "lead exited", why: STOP_WHY }, blocked]);
            await polishNap(SETTLE_MS);
            const stopped = (c) =>
                c.who === "lead" &&
                c.stopped.head === "Lead exited" &&
                c.stopped.text.includes(STOP_WHY) &&
                c.stopped.note === "Waits on you: this run has no conductor." &&
                c.stopped.warm &&
                JSON.stringify(c.stopped.buttons) === JSON.stringify(["Relaunch lead", "Cancel run"]) &&
                c.wait == null;
            const c = await cardsWhen(h, stopped);
            await h.shot(SHOT(21, "lead-stopped"));
            return [stood(before) && heights.length >= 3 && stopped(c), { before, heights, c }];
        });

        await step("lead restarting: the card reads Lead exited · restarting, muted, with no buttons, and nothing on the page waits on you though its dag is blocked", async () => {
            await patchRun(h, ctx, { leaddown: { ts: Date.now() - 30_000, state: "exited", returning: true } });
            await setWaits(h, ctx, [{ key: `dag-blocked:${DAG_ID}`, kind: "dag-blocked", action: "Review", taskid: "t-6", text: "importer: Pocket export failed: verify" }]);
            await polishNap(SETTLE_MS);
            const ok = (c) =>
                c.who === "restarting" &&
                c.stopped.head === "Lead exited · restarting" &&
                c.stopped.buttons.length === 0 &&
                !c.stopped.warm &&
                c.wait == null &&
                !/waits on you/i.test(c.text);
            const c = await cardsWhen(h, ok);
            await h.shot(SHOT(22, "lead-restarting"));
            return [ok(c), c];
        });

        await step("worker stopped: a quick run's card reads Worker exited with Resume and Cancel run", async () => {
            await patchRun(h, ctx, {
                leaddown: null,
                dagoref: "",
                mode: "quick",
                status: "blocked",
                sessionid: "fx-wr-session",
                phases: [{ state: "failed", workerorefs: [`tab:${ctx.leadId}`], donets: Date.now() - 45_000 }],
            });
            await setWaits(h, ctx, [{ key: `run-stopped:${RUN_ID}`, kind: "run-stopped", action: "Resume", text: "worker exited", why: "Its changes so far are still in the checkout." }]);
            await polishNap(SETTLE_MS);
            const ok = (c) =>
                c.who === "worker" &&
                c.stopped.head === "Worker exited" &&
                c.stopped.warm &&
                JSON.stringify(c.stopped.buttons) === JSON.stringify(["Resume", "Cancel run"]) &&
                c.wait == null;
            const c = await cardsWhen(h, ok);
            await h.shot(SHOT(23, "worker-stopped"));
            return [ok(c), c];
        });

        await step("the lead has a failed Verify: the blocked task's card names the failing line and says the lead has it, muted, not that it waits on you, as its row does", async () => {
            await reseed(h, ctx, { now: ctx.now });
            await setWaits(h, ctx, [
                { key: `dag-blocked:${DAG_ID}`, kind: "dag-blocked", action: "Review", taskid: "t-6", leadhas: true, text: "Verify failed after importer: Pocket export merged." },
            ]);
            await polishNap(SETTLE_MS);
            const ok = (c) =>
                c.who == null && c.at === "t-6" && c.wait?.note === LEAD_HAS_NOTE && !c.wait.warm && c.wait.buttons.length === 0 && c.wait.text.includes(T6_FAIL_LINE) && c.atWord === "failed · lead has it";
            const c = await cardsWhen(h, ok);
            await h.shot(SHOT(24, "lead-has-verify"));
            await setWaits(h, ctx, []);
            return [ok(c), c];
        });

        const finalItem = { key: `dag-blocked:${DAG_ID}`, kind: "dag-blocked", action: "Review", text: FINAL_ITEM_TEXT, why: FINAL_WHY };
        await step("a failed final stage the lead has: the head goes from Verifying to Final failed by a cross-fade, the Final row names its steps, and the card opens under it saying the lead has it and why; yours, it recolors and flashes; handled, it folds away", async () => {
            const running = { state: "checking", round: 1, step: "final", endreview: { state: "reviewing", runid: "fx-wr-end-review" } };
            await reseed(h, ctx, { finished: true, layer: stagedRun({ run: { status: "executing" }, dag: { status: "finalizing" }, final: running }) });
            const atWork = await pageWhen(h, (p) => p.state === "Verifying" && p.final === "verifying · Final and End review");
            const failed = stagedRun({ run: { status: "executing" }, dag: { status: "blocked" }, final: { state: "failed", round: 1, detail: FINAL_FAIL } });
            const fade = await sampled(h, HEAD_FADE, () => reseed(h, ctx, { finished: true, layer: failed }));
            const grow = await sampled(h, CARD_HEIGHT, () => setWaits(h, ctx, [{ ...finalItem, leadhas: true }]));
            const theirs = (p) => p.owner === "lead" && p.underFinal;
            const lead = await pageWhen(h, theirs);
            await h.shot(SHOT(25, "final-failed-lead"));
            const colors = await sampled(h, `(() => { const s = getComputedStyle(${WAIT_CARD}); return s.animationName + " " + s.borderColor; })()`, () => setWaits(h, ctx, [finalItem]));
            const yours = await pageWhen(h, (p) => p.owner === "you");
            await h.shot(SHOT(26, "final-failed-yours"));
            const fold = await sampled(h, CARD_HEIGHT, () => setWaits(h, ctx, []));
            const gone = await pageWhen(h, (p) => p.owner === null);
            const ok =
                atWork.state === "Verifying" &&
                atWork.final === "verifying · Final and End review" &&
                faded(fade) &&
                grow.length >= 3 &&
                theirs(lead) &&
                lead.state === "Final failed" &&
                lead.tone === "error" &&
                lead.head.startsWith("Final failed") &&
                lead.label === FINAL_ITEM_TEXT &&
                lead.why === FINAL_WHY &&
                lead.note.startsWith("The lead has it.") &&
                lead.final === "failed · Final · lead has it" &&
                lead.finalDot === "waits" &&
                lead.cancel &&
                !/waits on you/i.test(lead.text) &&
                yours.owner === "you" &&
                yours.final === "failed · Final" &&
                yours.finalDot === "failed" &&
                colors.length >= 3 &&
                colors.some((c) => c.startsWith("changeFlash")) &&
                fold.length >= 3 &&
                gone.owner === null &&
                gone.final === "failed · Final";
            return [ok, { atWork, fade, grow, lead, colors, yours, fold, gone }];
        });

        await step("a lead wrapping up: its final stage passed and the head says so, not Done, with no finished body; Cancel run asks first, and a refusal shows in the head with a shake", async () => {
            await reseed(h, ctx, { finished: true, layer: stagedRun({ run: { status: "executing" } }) });
            const wrapping = (p) => p.state === "Lead wrapping up" && p.cancel;
            const before = await pageWhen(h, wrapping);
            await h.shot(SHOT(27, "lead-wrapping-up"));
            await page(
                h,
                `const { RpcApi } = await mod("app/store/wshclientapi.ts");
                window.__wrCancels = [];
                RpcApi.CancelRunCommand = async (_client, data) => {
                    window.__wrCancels.push(data);
                    throw new Error(${JSON.stringify(CANCEL_REFUSED)});
                };
                return true;`
            );
            ctx.cleanups.push((h) =>
                page(h, `const { RpcApi } = await mod("app/store/wshclientapi.ts"); delete RpcApi.CancelRunCommand; delete window.__wrCancels; return true;`)
            );
            const pressed = await clickAt(h, `document.querySelector("[data-workspace-run-cancel]")`);
            const CONFIRM = `[...document.querySelectorAll('[role="dialog"] button, [role="alertdialog"] button')].find((b) => /^Cancel run\\b/.test(b.innerText.trim()))`;
            const asked = await polishWaitFor(h, `${CONFIRM} != null`, WAIT_MS);
            await polishNap(SETTLE_MS);
            const early = await h.ev(`window.__wrCancels.length`);
            const shake = await sampled(
                h,
                `(() => { const e = document.querySelector("[data-workspace-run-cancel-error]"); return e ? getComputedStyle(e).transform : null; })()`,
                () => h.ev(`${CONFIRM}?.click()`)
            );
            const refused = await pageWhen(h, (p) => p.cancelError === CANCEL_REFUSED);
            const sent = await h.ev(`window.__wrCancels`);
            await h.shot(SHOT(28, "cancel-refused"));
            const ok =
                wrapping(before) &&
                before.tone === "working" &&
                before.body === null &&
                before.final === `passed · ${FINAL_SHOTS} scenarios` &&
                pressed &&
                asked &&
                early === 0 &&
                sent.length === 1 &&
                sent[0].runid === RUN_ID &&
                shake.length >= 3 &&
                refused.cancelError === CANCEL_REFUSED;
            return [ok, { before, pressed, asked, early, sent, shake, refused }];
        });

        const landItem = { key: `run-land-held:${RUN_ID}`, kind: "run-land-held", action: "Review", text: `The run's branch was not merged back: ${LAND_REASON}`, reason: LAND_REASON, why: LAND_WHY };
        await step("a held land: the head says Land held and the commits sit under what it built; the card says it lands by itself and offers Retry land, Fix with agent and Dismiss, a refused retry shows in place with a shake, Dismiss dismisses the land; one a failed final stage holds offers no Retry", async () => {
            await reseed(h, ctx, { finished: true, layer: stagedRun({ run: { completedts: ctx.now, evidence: DONE_EVIDENCE, land: { state: "held", reason: LAND_REASON, dirty: true } } }) });
            await page(
                h,
                `const { RpcApi } = await mod("app/store/wshclientapi.ts");
                window.__wrLands = [];
                window.__wrAcks = [];
                RpcApi.LandRunCommand = async (_client, data) => { window.__wrLands.push(data); return { state: "held", reason: ${JSON.stringify(LAND_REASON)} }; };
                RpcApi.AckRunCommand = async (_client, data) => { window.__wrAcks.push(data); };
                return true;`
            );
            ctx.cleanups.push((h) =>
                page(
                    h,
                    `const { RpcApi } = await mod("app/store/wshclientapi.ts");
                    const P = await mod("app/view/jarvis/petstore.ts");
                    delete RpcApi.LandRunCommand;
                    delete RpcApi.AckRunCommand;
                    delete window.__wrLands;
                    delete window.__wrAcks;
                    globalStore.set(P.petActStateAtom, {});
                    return true;`
                )
            );
            await setWaits(h, ctx, [landItem]);
            const same = (got, want) => JSON.stringify(got) === JSON.stringify(want);
            const held = await pageWhen(h, (p) => same(p.acts, LAND_ACTS) && p.state === "Land held");
            await h.shot(SHOT(29, "land-held"));
            const shake = await sampled(
                h,
                `(() => { const e = document.querySelector("[data-wait-refusal]"); return e ? getComputedStyle(e).transform : null; })()`,
                () => clickAt(h, `document.querySelector('[data-wait-act="land"]')`)
            );
            const refused = await pageWhen(h, (p) => p.refusal === "Still held");
            await h.shot(SHOT(30, "land-refused"));
            await clickAt(h, `document.querySelector('[data-wait-act="ack"]')`);
            await polishWaitFor(h, `window.__wrAcks.length > 0`, WAIT_MS);
            const sent = await h.ev(`({ lands: window.__wrLands, acks: window.__wrAcks })`);
            await setWaits(h, ctx, [{ ...landItem, text: "The run's branch was not merged back: the final stage failed", reason: "the final stage failed" }]);
            const noRetry = await pageWhen(h, (p) => same(p.acts, LAND_ACTS.slice(1)));
            const call = { channelid: CHANNEL, runid: RUN_ID };
            const ok =
                same(held.acts, LAND_ACTS) &&
                held.state === "Land held" &&
                held.tone === "warning" &&
                held.body === "evidence" &&
                held.heading.toLowerCase() === "what it built" &&
                !/what landed/i.test(held.text) &&
                !held.line.includes("landed") &&
                !held.cancel &&
                held.why === LAND_WHY &&
                shake.length >= 3 &&
                refused.refusal === "Still held" &&
                same(refused.acts, LAND_ACTS) &&
                same(sent.lands, [call]) &&
                same(sent.acks, [{ ...call, land: true }]) &&
                same(noRetry.acts, LAND_ACTS.slice(1));
            await setWaits(h, ctx, []);
            return [ok, { held, shake, refused, sent, noRetry }];
        });

        await step("a cancelled run: the head says Cancelled, the facts line names the branch it leaves, Final verification did not run, and nothing offers to cancel it again", async () => {
            const tasks = (seed) => seed.dag.tasks.map((t, i) => (i < 3 ? t : { ...t, state: "skipped", merged: false }));
            await reseed(h, ctx, {
                finished: true,
                layer: (seed) => stagedRun({ run: { status: "cancelled", landpath: join(ctx.dir, "tree") }, dag: { status: "cancelled", tasks: tasks(seed) }, final: null })(seed),
            });
            // the held land's card folds away first
            const over = (p) => p.state === "Cancelled" && p.final === "did not run" && p.owner === null;
            const p = await pageWhen(h, over);
            await h.shot(SHOT(31, "cancelled"));
            const KEPT = `branch wave/${RUN_ID} kept`;
            // the line truncates, so the branch's last letter has to sit inside it
            const shown = await page(
                h,
                `const line = document.querySelector("[data-workspace-run-line]");
                const text = line?.firstChild;
                const at = text?.data?.indexOf(${JSON.stringify(KEPT)}) ?? -1;
                if (at < 0) return false;
                const range = document.createRange();
                range.setStart(text, at);
                range.setEnd(text, at + ${KEPT.length});
                return range.getBoundingClientRect().right <= line.getBoundingClientRect().right;`
            );
            const ok = over(p) && p.tone === "muted" && p.finalDot === "waits" && shown && !p.cancel && p.body === null;
            return [ok, { ...p, shown }];
        });

        // Done board
        await step("finished run: Landed, facts line ends landed 4c1e9a2, the Spent line, every strip segment green (Done board)", async () => {
            await reseed(h, ctx, { finished: true });
            await polishNap(SETTLE_MS);
            const t = await pickView(h, "tasks");
            await h.shot(SHOT(2, "done"));
            const ok =
                t.state === "success" &&
                t.stateText === "Landed" &&
                t.line === DONE_LINE &&
                t.spend === DONE_SPEND &&
                t.strip.length === 8 &&
                t.strip.every((d) => d === "merged") &&
                !t.dot;
            return [ok, t];
        });

        await step("finished run: every row merged, Final verification passed · 6 scenarios (Done board; the fixture's final stage carries 6 shots)", async () => {
            const t = await readTasks(h);
            await h.shot(SHOT(7, "done-tasks"));
            const ok =
                t.rows.length === TASK_IDS.length &&
                t.rows.every((r) => r.dot === "merged" && !r.pulse && r.word === "") &&
                t.review?.word === "passed" &&
                t.final?.word === `passed · ${FINAL_SHOTS} scenarios` &&
                t.final?.dot === "merged";
            return [ok, t];
        });

        await step("finished run: Settings states why nothing is reconfigurable, with no dials and Use for new runs still offered (Done board)", async () => {
            await pickView(h, "settings");
            const s = await readSettings(h);
            await h.shot(SHOT(14, "done-settings"));
            const ok =
                s.drawn &&
                s.text.includes("Settings are fixed: this run is done.") &&
                s.width === "" &&
                !s.lightRow &&
                JSON.stringify(s.buttons) === JSON.stringify(["Copy run id", "Use for new runs"]);
            return [ok, s];
        });

        const putRun = (patch) => {
            ctx.version += 1;
            return page(
                h,
                `const run = globalStore.get(WOS.getWaveObjectAtom(WOS.makeORef("run", ${JSON.stringify(RUN_ID)})));
                const { report: _r, evidence: _e, ...rest } = run;
                WOS.updateWaveObject({ updatetype: "update", otype: "run", oid: run.oid, obj: { ...rest, ...${JSON.stringify(patch)}, version: ${ctx.version} } });
                return true;`
            );
        };

        // the Done board's run has no report and no evidence yet: the body reads sealing. The run then gets a filed
        // report, then evidence in place of it, each a newer version of the run object; a live run shows neither
        await step("done-body: a done run shows Sealing, then its filed report's structured face, then its sealed evidence above the task rows; a live run shows neither", async () => {
            await pickView(h, "tasks");
            const read = () =>
                h.ev(`(() => {
                    const run = document.querySelector("[data-workspace-run]");
                    const done = run?.querySelector("[data-workspace-run-done]");
                    const tasks = run?.querySelector("[data-workspace-run-tasks]");
                    return {
                        body: done?.dataset.workspaceRunDone ?? null,
                        above: done != null && tasks != null && (done.compareDocumentPosition(tasks) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0,
                        sealing: done?.querySelector("[data-workspace-run-done-sealing]")?.innerText.trim() ?? null,
                        face: done?.querySelector("[data-jarvis-run-report-face]")?.dataset.jarvisRunReportFace ?? null,
                        title: done?.querySelector("[data-jarvis-run-report]")?.innerText.includes(${JSON.stringify(DONE_REPORT_TITLE)}) ?? false,
                        lines: [...(done?.querySelectorAll("[data-evidence-lines] > span") ?? [])].map((s) => s.innerText),
                    };
                })()`);
            const sealing = await read();
            await putRun({ report: DONE_REPORT });
            await polishWaitFor(h, `document.querySelector('[data-workspace-run] [data-jarvis-run-report-face="structured"]') != null`, WAIT_MS);
            const report = await read();
            await h.shot(SHOT(15, "done-report"));
            await putRun({ evidence: DONE_EVIDENCE });
            await polishWaitFor(h, `document.querySelector("[data-workspace-run] [data-evidence-block]") != null`, WAIT_MS);
            const evidence = await read();
            await h.shot(SHOT(16, "done-evidence"));
            await reseed(h, ctx, { now: ctx.now });
            await polishNap(SETTLE_MS);
            const live = await read();
            const ok =
                sealing.body === "evidence" &&
                sealing.sealing === "Sealing this run's evidence…" &&
                report.body === "report" &&
                report.above &&
                report.face === "structured" &&
                report.title &&
                evidence.body === "evidence" &&
                evidence.above &&
                evidence.sealing === null &&
                JSON.stringify(evidence.lines) === JSON.stringify(DONE_EVIDENCE_LINES) &&
                live.body === null;
            return [ok, { sealing, report, evidence, live }];
        });

        await step("done-body: a report with no headings reads whole as markdown, its tasks as a list and its last line on the page", async () => {
            await reseed(h, ctx, { finished: true });
            await polishNap(SETTLE_MS);
            await pickView(h, "tasks");
            await putRun({ report: PLAIN_REPORT });
            await polishWaitFor(h, `document.querySelector("[data-workspace-run] [data-jarvis-run-report-face]") != null`, WAIT_MS);
            await polishNap(SETTLE_MS);
            const got = await h.ev(`(() => {
                const report = document.querySelector("[data-workspace-run] [data-jarvis-run-report]");
                const face = report?.querySelector("[data-jarvis-run-report-face]");
                return {
                    face: face?.dataset.jarvisRunReportFace ?? null,
                    items: [...(face?.querySelectorAll("li") ?? [])].map((l) => l.innerText.trim()),
                    last: report?.innerText.includes(${JSON.stringify(PLAIN_REPORT_LAST)}) ?? false,
                    labels: report?.innerText.split("Tasks:").length - 1,
                };
            })()`);
            await h.shot(SHOT(17, "done-plain-report"));
            const ok = got.face === "markdown" && got.items.length === 5 && got.items[4] === "t-5: cleanup" && got.last && got.labels === 1;
            return [ok, got];
        });

        return steps;
    },
    teardown: (h, ctx) => teardown(h, ctx, NAME),
};
