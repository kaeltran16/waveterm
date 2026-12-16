// Scenario `kickoff-tab`: the kickoff in the workspace pane's Initiative tab (Task 3 of
// docs/superpowers/plans/2026-12-03-kickoff-pane.md; the boards R1 and S1-S6 of its prototype). RBS_KIT's fixture claude
// agent in the Rendered view is the conductor: its brainstorm.json carries the kickoff record for a fixture initiative.
// No initiative is made: the page answers `effortget` for the fixture's id with the step's effort and lists its summary
// in `effortlist`, so the effort sync keeps it, and a step that changes the effort sets the cached detail too. Every
// line typed to the agent is recorded and answered in the page, and `effortauto` (Hand off) is held, so no conductor or
// initiative is touched.
//
// Steps: asking (R1), answer (a click sends its label, `2` focuses the second answer), writing (S1), landing (S2),
// ready (S3, with a held and refused Hand off), handed off (S4), narrow (S5, at the 360px pane), what's left (S6, with
// a typed answer), attached by the tab's meta (a second, live agent), a reveal of a kickoff no poll has read yet (a third).

import { appendFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { focusAgent, makeTab, restoreRoster, toolUse } from "./agent-page-fixtures.mjs";
import { RBS_KIT } from "./scenarios-rendered-brainstorm.mjs";
import { bsPublishStatus, bsReveal, restoreLocalStorage } from "./scenarios-shared.mjs";

const NAME = "kickoff-tab";
const SHOT = (n, what) => `cdp-shots/${NAME}-${n}-${what}.png`;
const VIEWPORT = { width: 1600, height: 950, deviceScaleFactor: 1, mobile: false };
const PANE_PX = 600;
const NARROW_PX = 360;
const WIDTH_KEY = "agent.workspace.width";
// longer than a tab's entrance, the body's view swap and the record's height
const SETTLE_MS = 700;
// the wash a line or chunk plays (CHANGE_FLASH_MS) is caught well inside its 1.2s
const WASH_WAIT_MS = 1000;
const TURN_AGO_MS = 12_000;
const MIN = 60_000;
const { agentPage, polishWaitFor, polishNap, WAIT_MS, BS_POLL_WAIT_MS } = RBS_KIT;

const EFFORT = "5d0e7a4c-2b1f-4c3e-9a8d-7f6e5d4c3b2a";
const TITLE = "Consumer lag paging";
const KEY = `initiative:${EFFORT}`;
const LINES = {
    done: "Every consumer group pages its owning team before it drops data.",
    notdoing: "No new dashboards; no change to the platform on-call rota.",
    failedif: "A planned consumer pause pages anyone.",
};
const CHUNKS = [
    "Lag probe per consumer group",
    "Owner lookup from the service catalog",
    "Paging rules in ops/alerts",
    "Silence window for planned pauses",
];
const ADDED = "Respect silences during planned pauses";
const REFUSED = "verify: initiative has no chunks";

const FAILED_Q = {
    n: 3,
    part: "failedif",
    text: "What would make this a failure even if it works?",
    why: "Paging through planned consumer pauses is what got the last attempt turned off.",
    options: [
        { label: "A planned pause pages anyone", detail: "", pick: true },
        { label: "A page reaches the wrong team", detail: "" },
        { label: "Lag checks slow the brokers down", detail: "" },
    ],
};
const LANDING_Q = {
    n: 4,
    part: "landing",
    text: "Where should its work land?",
    why: "5 chunks, 3 of them in the paging code, and none is useful before the rest lands.",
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
            detail: "Each chunk lands as it finishes.",
            pros: ["Every chunk is in use the moment it lands."],
            cons: ["Main carries a half-built mode until the last chunk."],
        },
    ],
};
const DONE_Q = {
    n: 1,
    part: "done",
    text: "With comments stored and drawn, what finishes it?",
    why: "Chunks 1 and 2 landed the comment store and the gutter marks.",
    options: [
        { label: "A comment reaches the agent as one line it acts on", detail: "", pick: true },
        { label: "Threads with replies, resolved from the Diff surface", detail: "" },
    ],
};
// a question naming no line, asked once all four are settled
const PAST_Q = {
    n: 5,
    part: "chunks",
    text: "Should owner routing come before the lag rule?",
    why: "The rule pages nobody until owners resolve.",
    options: [
        { label: "Owner routing first", detail: "", pick: true },
        { label: "Keep the drafted order", detail: "" },
    ],
};
const OWN = "Replies are out; one line to the agent is the finish.";

const bsFile = (kickoff, over = {}) => ({
    v: 1,
    title: TITLE,
    spec: "",
    question: null,
    working: null,
    parts: [],
    history: [],
    done: false,
    check: null,
    run: null,
    kickoff: { effort: EFFORT, done: LINES.done, notdoing: LINES.notdoing, failedif: "", landing: null, ...kickoff },
    ...over,
});
const ASKING = bsFile({}, { question: FAILED_Q });
const WRITING = bsFile({ failedif: LINES.failedif }, { working: "Sizing the chunks." });
const LANDING = bsFile({ failedif: LINES.failedif }, { question: LANDING_Q });
const PAST = bsFile({ failedif: LINES.failedif, landing: "branch" }, { question: PAST_Q });
const READY = bsFile({ failedif: LINES.failedif, landing: "branch" }, { done: true });
// done, but the conductor wrote Not doing itself: the line waits on your confirm before Hand off opens
const READY_GUESS = bsFile(
    { failedif: LINES.failedif, landing: "branch" },
    { done: true, parts: [{ id: "notdoing", title: "Not doing", state: "guess", body: LINES.notdoing }] }
);
const LEFT = bsFile({ done: "", notdoing: "" }, { question: DONE_Q });

const chunk = (label, status, notes) => ({ label, status, updatedts: 0, ...(notes ? { notes } : {}) });
const effort = (now, chunks, autonomy, notes = []) => ({
    otype: "effort",
    oid: EFFORT,
    version: 1,
    title: TITLE,
    status: "active",
    project: "waveterm",
    chunks,
    notes,
    createdts: now - 60 * MIN,
    updatedts: now,
    autonomy,
});
const kickoff = (now, agentId) => ({ state: "kickoff", conductor: `tab:${agentId}`, startedts: now - 30 * MIN });
const pending = (labels) => labels.map((l) => chunk(l, "pending"));

// answers effortget for the fixture with window.__kickoffTab.effort and lists its summary after the real efforts (the
// effort sync drops a cached effort the list doesn't name), records each line typed to the agent and answers it, and
// holds each effortauto; idempotent
const HOOK_INSTALL = `(() => {
    const c = window.TabRpcClient;
    if (!c) return false;
    if (c.__kickoffTabOrig) return true;
    c.__kickoffTabOrig = c.wshRpcCall;
    const call = c.wshRpcCall.bind(c);
    window.__kickoffTab ??= { effort: null };
    Object.assign(window.__kickoffTab, { typed: [], auto: [], release: null });
    const summary = (e) => {
        const chunks = e.chunks.map((k) => ({ label: k.label, status: k.status }));
        const active = e.chunks.find((k) => k.status === "active") ?? e.chunks.find((k) => k.status !== "done" && k.status !== "skipped");
        return {
            oref: "effort:" + e.oid,
            title: e.title,
            project: e.project,
            status: "active",
            chunks,
            done: chunks.filter((k) => k.status === "done").length,
            total: chunks.length,
            ...(active ? { activechunk: active.label } : {}),
            updatedts: e.updatedts,
            ...(e.autonomy ? { autonomy: e.autonomy } : {}),
        };
    };
    c.wshRpcCall = (command, data, opts) => {
        if (command === "effortget" && data?.effortoid === ${JSON.stringify(EFFORT)}) {
            return Promise.resolve({ effort: window.__kickoffTab.effort });
        }
        if (command === "effortlist") {
            return call(command, data, opts).then((rtn) => {
                const e = window.__kickoffTab?.effort;
                if (e == null) return rtn;
                const efforts = (rtn?.efforts ?? []).filter((s) => s.oref !== "effort:" + e.oid);
                return { ...rtn, efforts: [...efforts, summary(e)] };
            });
        }
        if (command === "agentprompt") {
            window.__kickoffTab.typed.push(data?.text ?? null);
            return Promise.resolve(null);
        }
        if (command === "effortauto") {
            window.__kickoffTab.auto.push(data);
            return new Promise((_, reject) => (window.__kickoffTab.release = reject));
        }
        return call(command, data, opts);
    };
    return true;
})()`;
const HOOK_REFUSE = `(() => {
    window.__kickoffTab?.release?.(new Error(${JSON.stringify(REFUSED)}));
    return window.__kickoffTab?.release != null;
})()`;
const HOOK_REMOVE = `(() => {
    const c = window.TabRpcClient;
    window.__kickoffTab?.release?.(new Error("verify: released"));
    if (c?.__kickoffTabOrig) {
        c.wshRpcCall = c.__kickoffTabOrig;
        delete c.__kickoffTabOrig;
    }
    delete window.__kickoffTab;
    return true;
})()`;

const TAB = `document.querySelector('aside[aria-label="Workspace"] [data-workspace-initiative]')`;
const KO = `document.querySelector("[data-kickoff-tab]")`;
const SURF = `document.querySelector("[data-cockpit-surface-wrap]")`;

const store = (h, ctx, body) =>
    agentPage(
        h,
        `const W = await mod("app/view/agents/workspacestore.ts");
        const E = await mod("app/view/jarvis/effortstore.ts");
        const id = ${JSON.stringify(ctx.agentId)};
        ${body}`
    );

// the effort the page answers with and the cached detail, together, so the tab redraws on the new one; a fresh
// updatedts so the listed summary names it as the newest. The effort:update a write publishes reloads the list, so
// the conductor's autonomy state (conductorsAtom) follows a beat behind, as it does live
const SET_EFFORT = (e) => `window.__kickoffTab.effort = { ...${JSON.stringify(e)}, updatedts: Date.now() };
    const cache = new Map(globalStore.get(E.effortDetailAtom));
    cache.set(${JSON.stringify(`effort:${EFFORT}`)}, window.__kickoffTab.effort);
    globalStore.set(E.effortDetailAtom, cache);
    (await mod("app/store/wps.ts")).handleWaveEvent({ event: "effort:update" });`;
const setEffort = (h, ctx, e) => store(h, ctx, `${SET_EFFORT(e)} return true;`);

const patchAgent = (h, ctx, patch) =>
    agentPage(h, `window.__cockpitRosterFixture?.patch(${JSON.stringify(ctx.agentId)}, ${JSON.stringify(patch)}); return true;`);
// the conductor ending its turn on the file's question, as Stop reports it: idle. The brainstorm reads it as asking; an
// agent whose own status says asking is at a prompt of its own (AskUserQuestion, a permission), whose item outranks the
// brainstorm's, so its tab would not wait on the kickoff
const turnEnded = (h, ctx) => patchAgent(h, ctx, { state: "idle", idleSince: Date.now() });

// the kickoff (or the read-only tab) as drawn
const READ = `(() => {
    const flat = (el) => (el?.innerText ?? "").replace(/\\s+/g, " ").trim();
    const tab = ${TAB};
    const ko = tab?.matches("[data-kickoff-tab]") ? tab : null;
    const line = (key) => {
        const el = ko?.querySelector('[data-kickoff-line="' + key + '"]');
        if (el == null) return null;
        return {
            state: el.getAttribute("data-kickoff-line-state"),
            check: el.querySelector('[aria-label="Settled"]') != null,
            text: flat(el.querySelector("[data-kickoff-line-text]")),
            wash: el.hasAttribute("data-kickoff-wash"),
        };
    };
    const asked = ko?.querySelector('[data-kickoff-line-state="asked"]');
    const options = [...(asked?.querySelectorAll("[data-kickoff-option-row]") ?? [])].map((r) => ({
        n: flat(r.querySelector("[data-kickoff-option] > span")),
        label: flat(r.querySelector("[data-kickoff-option-label]")),
        detail: flat(r.querySelector("[data-kickoff-option-detail]")),
        pick: flat(r.querySelector("[data-kickoff-pick]")),
        reasons: flat(r.querySelector("[data-kickoff-reasons]")),
    }));
    const chunks = [...(tab?.querySelectorAll("[data-workspace-initiative-chunk]") ?? [])].map((r) => ({
        label: flat(r.querySelector("span:nth-child(3)")),
        status: flat(r.querySelector("[data-workspace-initiative-status]")),
        kind: r.getAttribute("data-kickoff-chunk"),
    }));
    const footer = ko?.querySelector("[data-kickoff-footer]");
    const handoff = footer?.querySelector("[data-kickoff-handoff]");
    const strip = document.querySelector('[data-workspace-tab="${KEY}"]');
    return {
        kickoff: ko?.getAttribute("data-kickoff-tab") ?? null,
        badge: flat(tab?.querySelector("[data-workspace-initiative-badge]")),
        head: flat(ko?.querySelector("[data-kickoff-head]")),
        settled: flat(ko?.querySelector("[data-kickoff-settled]")),
        whatsLeft: flat(ko?.querySelector("[data-kickoff-whats-left]")),
        lines: { done: line("done"), notdoing: line("notdoing"), failedif: line("failedif"), landing: line("landing") },
        asked: asked?.getAttribute("data-kickoff-line") ?? null,
        q: flat(asked?.querySelector("[data-kickoff-q]")),
        why: flat(asked?.querySelector("[data-kickoff-q-why]")),
        options,
        own: asked?.querySelector("[data-kickoff-own]")?.getAttribute("placeholder") ?? null,
        working: flat(ko?.querySelector("[data-kickoff-working-line]")),
        elapsed: flat(ko?.querySelector("[data-kickoff-working-elapsed]")),
        step: flat(ko?.querySelector("[data-kickoff-working-step]")),
        note: flat(ko?.querySelector("[data-kickoff-handoff-note]")),
        chunkHead: flat(ko?.querySelector("[data-kickoff-chunk-head]")),
        aside: flat(ko?.querySelector("[data-kickoff-chunk-aside]")),
        chunks,
        footerLine: flat(footer?.querySelector("[data-kickoff-footer-line]")),
        footerWarn: footer?.querySelector("[data-kickoff-footer-line]")?.hasAttribute("data-warn") ?? null,
        keepTalking: footer?.querySelector("[data-kickoff-keep-talking]") != null,
        handoff: handoff ? { disabled: handoff.disabled } : null,
        error: flat(footer?.querySelector("[data-kickoff-error]")),
        dot: strip?.querySelector("[data-workspace-tab-waiting]") != null,
    };
})()`;
const read = (h) => h.ev(READ);
const held = (h) => h.ev(`window.__kickoffTab ? { typed: window.__kickoffTab.typed, auto: window.__kickoffTab.auto } : null`);
const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);

async function waitRead(h, test, ms = BS_POLL_WAIT_MS) {
    let r = await read(h);
    for (const end = Date.now() + ms; !test(r) && Date.now() < end; r = await read(h)) await polishNap(150);
    return r;
}

async function waitHeld(h, test, ms = WAIT_MS) {
    let r = await held(h);
    for (const end = Date.now() + ms; !test(r) && Date.now() < end; r = await held(h)) await polishNap(150);
    return r;
}

const base = RBS_KIT.scenario(NAME, { file: ASKING, noTab: true }, async (h, ctx, step) => {
    const now = Date.now();
    const write = (file) => RBS_KIT.writeFile(ctx, file);

    await step("kickoff-tab asking (R1): badge kickoff, 2 of 4 settled, Failed if asked with its why and three numbered answers, Lands on Asked last, the chunks, the footer's open lines with Hand off shut, the tab's amber dot", async () => {
        const r = await waitRead(h, (r) => r.asked === "failedif" && r.dot);
        await h.shot(SHOT(1, "asking"));
        const ok =
            r.kickoff === "asking" &&
            r.badge === "kickoff" &&
            r.head === "What the conductor is held to" &&
            r.settled === "2 of 4 settled" &&
            r.lines.done?.state === "settled" &&
            r.lines.done.check &&
            r.lines.done.text === LINES.done &&
            r.lines.notdoing?.state === "settled" &&
            r.lines.notdoing.check &&
            r.q === FAILED_Q.text &&
            r.why === FAILED_Q.why &&
            eq(r.options.map((o) => [o.n, o.label]), FAILED_Q.options.map((o, i) => [String(i + 1), o.label])) &&
            eq(r.options.map((o) => o.pick), ["Conductor’s pick", "", ""]) &&
            r.own === "Or say it in your own words" &&
            r.lines.landing?.state === "open" &&
            r.lines.landing.text === "Asked last" &&
            r.chunkHead === "4 chunks drafted · none started" &&
            eq(r.chunks.map((c) => c.label), CHUNKS) &&
            r.footerLine === "Failed if and Lands on are still open" &&
            r.footerWarn === true &&
            r.handoff?.disabled === true &&
            r.dot;
        return [ok, r];
    });

    await step("kickoff-tab answer: 2 focuses the second answer, and a click sends the first answer's label to the conductor", async () => {
        // l puts the keyboard on the pane, whose tab the digits answer
        const pressed = await agentPage(
            h,
            `const wrap = ${SURF};
            wrap.focus();
            const key = (k, code) => wrap.dispatchEvent(new KeyboardEvent("keydown", { key: k, code, bubbles: true, cancelable: true }));
            key("l", "KeyL");
            await nap(150);
            key("2", "Digit2");
            await nap(150);
            return document.activeElement?.closest?.("[data-kickoff-tab]") != null
                ? document.activeElement.getAttribute("data-kickoff-option")
                : null;`
        );
        await h.shot(SHOT(2, "answer-key"));
        await h.ev(`${KO}?.querySelector('[data-kickoff-option="0"]')?.click()`);
        const sent = await waitHeld(h, (r) => (r?.typed.length ?? 0) > 0);
        await polishNap(SETTLE_MS);
        await h.shot(SHOT(2, "answer-sent"));
        const ok = pressed === "1" && eq(sent?.typed, [FAILED_Q.options[0].label]);
        return [ok, { pressed, sent }];
    });

    await step("kickoff-tab writing (S1): Failed if settles with a wash, the conductor is sizing the chunks with its elapsed time and latest step, Lands on Asked next, a chunk added mid-step reads just added", async () => {
        await h.rpc("setmeta", { oref: `block:${ctx.blockId}`, meta: { "agent:turnstartts": Date.now() - TURN_AGO_MS } });
        appendFileSync(ctx.transcript, toolUse("toolu_ko_read", "Read", { file_path: "ops/alerts/pager.yaml" }) + "\n");
        await patchAgent(h, ctx, { state: "working" });
        write(WRITING);
        const washed = await agentPage(
            h,
            `return until(() => document.querySelector('[data-kickoff-line="failedif"][data-kickoff-wash]') != null, ${BS_POLL_WAIT_MS});`
        );
        await h.shot(SHOT(3, "writing-settled"));
        // the settled count's old digit stays in the DOM while it ticks out
        const r = await waitRead(h, (r) => r.working !== "" && r.step !== "" && r.elapsed !== "" && r.settled === "3 of 4 settled");
        const fresh = await store(
            h,
            ctx,
            `${SET_EFFORT(effort(now, pending([...CHUNKS, ADDED]), kickoff(now, ctx.agentId)))}
            const row = () => document.querySelector('[data-kickoff-chunk="fresh"]');
            const seen = await until(() => row() != null, ${WASH_WAIT_MS});
            return { seen, label: flat(row()?.querySelector("span:nth-child(3)")), status: flat(row()?.querySelector("[data-workspace-initiative-status]")) };`
        );
        await h.shot(SHOT(3, "writing-added"));
        const ok =
            washed &&
            r.kickoff === "writing" &&
            r.settled === "3 of 4 settled" &&
            r.lines.failedif?.state === "settled" &&
            r.lines.failedif.text === LINES.failedif &&
            r.working === "The conductor is sizing the chunks" &&
            /\d/.test(r.elapsed) &&
            r.step.includes("pager.yaml") &&
            r.lines.landing?.text === "Asked next" &&
            r.footerLine === "Lands on is still open" &&
            r.footerWarn === false &&
            fresh.seen &&
            fresh.label === ADDED &&
            fresh.status === "just added";
        return [ok, { washed, ...r, fresh }];
    });

    await step("kickoff-tab landing (S2): Lands on asked, each option with its detail and its + and − reasons, no box for your own words", async () => {
        await turnEnded(h, ctx);
        write(LANDING);
        const r = await waitRead(h, (r) => r.asked === "landing");
        await polishNap(SETTLE_MS);
        await h.shot(SHOT(4, "landing"));
        const ok =
            r.kickoff === "asking" &&
            r.q === LANDING_Q.text &&
            eq(r.options.map((o) => o.detail), LANDING_Q.options.map((o) => o.detail)) &&
            r.options.every((o, i) => o.reasons.includes(`+ ${LANDING_Q.options[i].pros[0]}`) && o.reasons.includes(`− ${LANDING_Q.options[i].cons[0]}`)) &&
            eq(r.options.map((o) => o.pick), ["Conductor’s pick", ""]) &&
            r.own === null &&
            r.footerLine === "Lands on is still open";
        return [ok, r];
    });

    await step("kickoff-tab past the lines: all four settled, a question naming no line draws under them with its why, answers and your own words, and the tab still waits", async () => {
        write(PAST);
        const r = await waitRead(h, (r) => r.q === PAST_Q.text && r.settled === "4 of 4 settled");
        await polishNap(SETTLE_MS);
        await h.shot(SHOT(4, "past-lines"));
        const ok =
            r.kickoff === "asking" &&
            r.settled === "4 of 4 settled" &&
            Object.values(r.lines).every((l) => l?.state === "settled") &&
            r.asked === null &&
            r.why === PAST_Q.why &&
            eq(r.options.map((o) => o.label), PAST_Q.options.map((o) => o.label)) &&
            r.own != null &&
            r.dot;
        return [ok, r];
    });

    await step("kickoff-tab ready with a guess: the conductor's own line reads as its guess with That's right and Edit, 3 of 4 settled, the footer names what Hand off waits on, and That's right settles it", async () => {
        await patchAgent(h, ctx, { state: "idle", idleSince: Date.now() });
        write(READY_GUESS);
        // the count ticks down from the step before's 4, so wait for it to land
        const r = await waitRead(
            h,
            (r) => r.kickoff === "ready" && r.lines.notdoing?.state === "guess" && r.settled === "3 of 4 settled"
        );
        const guess = await h.ev(`(() => {
            const row = ${KO}?.querySelector('[data-kickoff-line="notdoing"]');
            return {
                note: (row?.querySelector("[data-kickoff-guess]")?.innerText ?? "").trim(),
                buttons: [...(row?.querySelectorAll("button") ?? [])].map((b) => b.innerText.trim()),
            };
        })()`);
        await polishNap(SETTLE_MS);
        await h.shot(SHOT(5, "ready-guess"));
        const before = (await held(h))?.typed.length ?? 0;
        await h.ev(`${KO}?.querySelector('[data-kickoff-line="notdoing"] button[aria-pressed]')?.click()`);
        const sent = await waitHeld(h, (x) => (x?.typed.length ?? 0) > before);
        const line = sent?.typed[before];
        // the settle is this step's own: the ready step after it checks the record from the earlier answer alone
        await h.ev(`window.__kickoffTab.typed.length = ${before}`);
        const ok =
            r.settled === "3 of 4 settled" &&
            guess.note !== "" &&
            eq(guess.buttons, ["That’s right", "Edit"]) &&
            r.footerLine === "Confirm 1 guess" &&
            r.footerWarn === true &&
            r.handoff?.disabled === true &&
            line === "brainstorm: settle confirm notdoing";
        return [ok, { settled: r.settled, notdoing: r.lines.notdoing, guess, footerLine: r.footerLine, handoff: r.handoff, line }];
    });

    await step("kickoff-tab ready (S3): All 4 settled, the hand-off note, check-in at 10, the footer's line with Keep talking and Hand off open; a held Hand off refused shows its reason", async () => {
        await patchAgent(h, ctx, { state: "idle", idleSince: Date.now() });
        write(READY);
        const r = await waitRead(h, (r) => r.kickoff === "ready" && r.keepTalking && r.handoff?.disabled === false);
        await polishNap(SETTLE_MS);
        await h.shot(SHOT(5, "ready"));
        await h.ev(`${KO}?.querySelector("[data-kickoff-handoff]")?.click()`);
        const sent = await waitHeld(h, (x) => (x?.auto.length ?? 0) > 0);
        const refused = await h.ev(HOOK_REFUSE);
        const after = await waitRead(h, (x) => x.error !== "", WAIT_MS);
        await h.shot(SHOT(5, "ready-refused"));
        const ok =
            r.settled === "All 4 settled" &&
            r.note.startsWith("Hand off saves these four lines as the kickoff file.") &&
            r.aside === "check-in at 10" &&
            /^\S.* · conductor · lands on the initiative branch$/.test(r.footerLine) &&
            r.keepTalking &&
            r.handoff?.disabled === false &&
            refused &&
            eq(sent?.auto, [
                { effortoid: EFFORT, action: "handoff", landing: "branch", done: LINES.done, notdoing: LINES.notdoing, failedif: LINES.failedif },
            ]) &&
            eq(sent?.typed, [FAILED_Q.options[0].label]) &&
            after.error === REFUSED;
        return [ok, { ...r, sent, after: { error: after.error } }];
    });

    await step("kickoff-tab handed off (S4): badge autonomous, no waiting dot on the tab though the done kickoff file stays, Held to folded to the done line opens to all four lines, kickoff.md opens a File tab, the running chunk's notes", async () => {
        const kickoffMd = join(ctx.dir, "kickoff.md");
        writeFileSync(kickoffMd, `# ${TITLE}\n\nDone when: ${LINES.done}\n`);
        const chunks = [
            chunk(CHUNKS[0], "active", [
                { ts: now - 5 * MIN, text: "Started an autonomous run: small, one package." },
                { ts: now - 2 * MIN, text: "Worker asked how often to probe; answered every 30s, from the done line." },
            ]),
            ...pending([...CHUNKS.slice(1), ADDED]),
        ];
        const auto = {
            state: "auto",
            conductor: `tab:${ctx.agentId}`,
            landing: "branch",
            kickoff: kickoffMd,
            ...LINES,
            handoffts: now - 6 * MIN,
            startedts: now - 30 * MIN,
        };
        // the brainstorm file stays the done kickoff (conductor skill): only the initiative's state says it moved on
        await patchAgent(h, ctx, { state: "idle", idleSince: Date.now() });
        await setEffort(h, ctx, effort(now, chunks, auto));
        // the handoff adds the Conductor tab in front (conductor-tab covers it); this step reads the Initiative tab
        const joined = await polishWaitFor(h, `document.querySelector('[data-workspace-tab="conductor:${EFFORT}"]') != null`, WAIT_MS);
        await store(h, ctx, `W.activateWorkspaceTab(id, ${JSON.stringify(KEY)}); return true;`);
        const drawn = await polishWaitFor(h, `${TAB}?.querySelector("[data-kickoff-held]") != null`, WAIT_MS);
        const calm = await waitRead(h, (r) => !r.dot, WAIT_MS);
        await h.ev(`${TAB}?.querySelector("[data-kickoff-held-toggle]")?.click()`);
        await polishNap(SETTLE_MS);
        const f = await h.ev(`(() => {
            const flat = (el) => (el?.innerText ?? "").replace(/\\s+/g, " ").trim();
            const tab = ${TAB};
            const rows = [...(tab?.querySelectorAll("[data-workspace-initiative-chunk]") ?? [])];
            const open = rows.find((r) => r.querySelector('button[aria-expanded="true"]') != null);
            return {
                kickoff: tab?.hasAttribute("data-kickoff-tab") ?? null,
                badge: flat(tab?.querySelector("[data-workspace-initiative-badge]")),
                lead: flat(tab?.querySelector("[data-kickoff-held-lead]")),
                expanded: tab?.querySelector("[data-kickoff-held-toggle]")?.getAttribute("aria-expanded") ?? null,
                lines: [...(tab?.querySelectorAll("[data-kickoff-held-line]") ?? [])].map((l) => l.getAttribute("data-kickoff-held-line")),
                openChunk: open ? Number(open.getAttribute("data-workspace-initiative-chunk")) : null,
                notes: open?.querySelectorAll("[data-workspace-initiative-notes] > div").length ?? 0,
            };
        })()`);
        await h.shot(SHOT(6, "handed-off"));
        await h.ev(`${TAB}?.querySelector("[data-kickoff-file]")?.click()`);
        await polishNap(SETTLE_MS);
        const tabs = await store(h, ctx, `const ws = globalStore.get(W.workspaceAtom(id)); return { active: ws.active, keys: ws.tabs.map((t) => t.kind === "file" ? "file:" + t.path : t.kind) };`);
        await h.shot(SHOT(6, "kickoff-file"));
        await store(h, ctx, `W.closeWorkspaceTab(id, ${JSON.stringify(`file:${kickoffMd}`)}); W.activateWorkspaceTab(id, ${JSON.stringify(KEY)}); return true;`);
        const ok =
            joined &&
            drawn &&
            !calm.dot &&
            f.kickoff === false &&
            f.badge === "autonomous" &&
            f.lead === LINES.done &&
            f.expanded === "true" &&
            eq(f.lines, ["Done when", "Not doing", "Failed if", "Lands on"]) &&
            f.openChunk === 1 &&
            f.notes === 2 &&
            tabs.active === `file:${kickoffMd}`;
        return [ok, { joined, drawn, dot: calm.dot, ...f, tabs }];
    });

    await step("kickoff-tab narrow (S5): at the 360px pane the labels stack over their text, the head reads Held to, the footer wraps, nothing clipped", async () => {
        await setEffort(h, ctx, effort(now, pending(CHUNKS), kickoff(now, ctx.agentId)));
        await turnEnded(h, ctx);
        write(ASKING);
        await store(h, ctx, `globalStore.set(W.workspaceWidthAtom, ${NARROW_PX}); return true;`);
        await waitRead(h, (r) => r.asked === "failedif");
        // past the pane's width tween, so the container's breakpoint holds
        await polishNap(SETTLE_MS);
        const r = await read(h);
        const g = await h.ev(`(() => {
            const ko = ${KO};
            const box = ko?.getBoundingClientRect();
            const done = ko?.querySelector('[data-kickoff-line="done"]');
            const label = done?.firstElementChild?.getBoundingClientRect();
            const text = done?.querySelector("[data-kickoff-line-text]")?.getBoundingClientRect();
            const footer = ko?.querySelector("[data-kickoff-footer]");
            const scroller = footer?.previousElementSibling;
            const clipped = [...(ko?.querySelectorAll("button, [data-kickoff-line-text], [data-kickoff-q], textarea") ?? [])]
                .map((el) => el.getBoundingClientRect())
                .filter((b) => b.width > 0 && (b.left < box.left - 1 || b.right > box.right + 1)).length;
            return {
                width: Math.round(box?.width ?? 0),
                stacked: label != null && text != null && label.bottom <= text.top + 1,
                wrap: footer ? getComputedStyle(footer).flexWrap : null,
                overflowX: scroller ? scroller.scrollWidth - scroller.clientWidth : -1,
                clipped,
            };
        })()`);
        await h.shot(SHOT(7, "narrow"));
        await store(h, ctx, `globalStore.set(W.workspaceWidthAtom, ${PANE_PX}); return true;`);
        const ok =
            g.width > 0 &&
            g.width <= NARROW_PX &&
            g.stacked &&
            r.head === "Held to" &&
            g.wrap === "wrap" &&
            g.overflowX <= 0 &&
            g.clipped === 0 &&
            r.footerLine === "Failed if and Lands on are still open";
        return [ok, { ...g, head: r.head, footerLine: r.footerLine }];
    });

    await step("kickoff-tab what's left (S6): 0 of 4 settled, the what-is-left line, 2 of 4 chunks done, the removed chunk struck as removed, every line open; your own words send as the answer", async () => {
        const startedts = now - 30 * MIN;
        const chunks = [
            chunk("Comment store in wavesrv", "done"),
            chunk("Gutter marks on the Diff surface", "done"),
            chunk("Send a comment to the agent", "pending"),
            chunk("Replies and resolve", "pending"),
        ];
        const notes = [{ ts: startedts + MIN, text: "chunk removed: Comment export to markdown · not needed for the finish" }];
        await setEffort(h, ctx, effort(now, chunks, { ...kickoff(now, ctx.agentId), startedts }, notes));
        write(LEFT);
        await waitRead(h, (r) => r.asked === "done" && r.whatsLeft !== "");
        // past the settled count's roll
        await polishNap(SETTLE_MS);
        const r = await read(h);
        await h.shot(SHOT(8, "whats-left"));
        const typedBefore = (await held(h))?.typed.length ?? 0;
        await h.ev(`(() => {
            const ta = ${KO}?.querySelector("[data-kickoff-own]");
            if (!ta) return false;
            Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value").set.call(ta, ${JSON.stringify(OWN)});
            ta.dispatchEvent(new Event("input", { bubbles: true }));
            ta.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", code: "Enter", bubbles: true, cancelable: true }));
            return true;
        })()`);
        const sent = await waitHeld(h, (x) => (x?.typed.length ?? 0) > typedBefore);
        const gone = r.chunks.find((c) => c.kind === "gone");
        const ok =
            r.settled === "0 of 4 settled" &&
            r.whatsLeft === "A kickoff for what is left: 2 of 4 chunks are already done." &&
            r.chunkHead === "2 of 4 chunks done · the conductor takes the rest" &&
            gone?.label === "Comment export to markdown" &&
            gone?.status === "removed" &&
            r.chunks.length === 5 &&
            r.lines.notdoing?.text === "Not asked yet" &&
            r.lines.failedif?.text === "Not asked yet" &&
            r.lines.landing?.text === "Asked last" &&
            r.footerLine === "All four lines are still open" &&
            sent?.typed[typedBefore] === OWN;
        return [ok, { ...r, sent }];
    });

    // Does not need the server's attach at a turn's end (pkg/conductor/kickoffform.go), so it would pass without it: the
    // step writes the tab meta itself, and the tab has no session:conductor. It guards the window's half of that path,
    // which the server's write depends on. Last, since it gives up the fixture roster: only the live one takes its
    // brainstorm from the tab's meta
    await step("kickoff-tab attached by the tab's meta: a live conductor with no brainstorm shows no kickoff; once its tab meta names the file, with no reveal, the Initiative tab opens on the question with Hand off", async () => {
        write(ASKING);
        const t = await makeTab(h, ctx, { label: `${NAME}-meta`, blockMeta: { view: "term", controller: null, "cmd:cwd": ctx.cwd } });
        const own = { agentId: t.tabId, blockId: t.blockId, cwd: ctx.cwd };
        await setEffort(h, ctx, effort(now, pending(CHUNKS), kickoff(now, own.agentId)));
        await restoreRoster(h);
        await bsPublishStatus(h, own);
        const live = await agentPage(
            h,
            `return until(() => globalStore.get(agentsModel().baseRosterAtom).some((a) => a.id === ${JSON.stringify(own.agentId)}), ${WAIT_MS});`
        );
        await focusAgent(h, own.agentId);
        const attachedPath = () =>
            agentPage(
                h,
                `const B = await mod("app/view/agents/brainstormstore.ts");
                return B.getBrainstorm(${JSON.stringify(own.agentId)})?.path ?? null;`
            );
        await polishNap(SETTLE_MS);
        const before = { attached: await attachedPath(), kickoff: (await read(h)).kickoff };
        await h.shot(SHOT(9, "meta-before"));
        await h.rpc("setmeta", { oref: `tab:${own.agentId}`, meta: { "session:brainstorm": ctx.file } });
        const r = await waitRead(h, (r) => r.asked === "failedif" && r.handoff != null);
        await polishNap(SETTLE_MS);
        await h.shot(SHOT(9, "meta-after"));
        const after = await attachedPath();
        await store(h, own, `W.closeWorkspaceTab(id, ${JSON.stringify(KEY)}); return true;`);
        const ok =
            live &&
            before.attached === null &&
            before.kickoff === null &&
            after != null &&
            r.kickoff === "asking" &&
            r.q === FAILED_Q.text &&
            eq(r.options.map((o) => o.label), FAILED_Q.options.map((o) => o.label)) &&
            r.handoff?.disabled === true;
        return [ok, { live, before, after, kickoff: r.kickoff, q: r.q, options: r.options.map((o) => o.label), handoff: r.handoff }];
    });

    // the reveal attaches the file and shows it at once, before any poll has read it: only a read first tells it the file
    // is a kickoff, whose way in is the Initiative tab
    await step("kickoff-tab reveal of a kickoff not yet read: the Initiative tab opens and no Brainstorm tab, and the toast names the kickoff of the initiative", async () => {
        write(ASKING);
        const t = await makeTab(h, ctx, { label: `${NAME}-reveal`, blockMeta: { view: "term", controller: null, "cmd:cwd": ctx.cwd } });
        const own = { agentId: t.tabId, blockId: t.blockId, cwd: ctx.cwd };
        await bsPublishStatus(h, own);
        const live = await agentPage(
            h,
            `return until(() => globalStore.get(agentsModel().baseRosterAtom).some((a) => a.id === ${JSON.stringify(own.agentId)}), ${WAIT_MS});`
        );
        await focusAgent(h, own.agentId);
        let revealError = null;
        try {
            await bsReveal(h, own, ctx.topic);
        } catch (e) {
            revealError = String(e?.message ?? e);
        }
        const tabs = () =>
            store(h, own, `return globalStore.get(W.workspaceAtom(id)).tabs.map((t) => (t.kind === "initiative" ? "initiative:" + t.effortId : t.kind));`);
        const opened = await polishWaitFor(h, `${TAB} != null`, WAIT_MS);
        await polishNap(SETTLE_MS);
        const after = await tabs();
        const toast = await h.ev(`[...document.querySelectorAll("[data-notification-toast]")].map((t) => t.innerText).join(" | ")`);
        await h.shot(SHOT(10, "reveal-unread"));
        await store(h, own, `W.closeWorkspaceTab(id, ${JSON.stringify(KEY)}); return true;`);
        const ok =
            live &&
            revealError == null &&
            opened &&
            after.includes(`initiative:${EFFORT}`) &&
            !after.includes("brainstorm") &&
            toast.includes(`opened the kickoff of "${TITLE}"`);
        return [ok, { live, revealError, opened, tabs: after, toast }];
    });
});

export const kickoffTab = {
    ...base,
    async arrange(h) {
        await h.cdp("Emulation.setDeviceMetricsOverride", VIEWPORT);
        // before the agent exists: auto-open offers the Initiative tab as soon as the poller reads the kickoff, and that
        // tab's first load must already meet the fixture (the conductor is filled in once the agent has an id)
        const hooked = await h.ev(`${HOOK_INSTALL} && (window.__kickoffTab.effort = ${JSON.stringify(effort(Date.now(), pending(CHUNKS), kickoff(Date.now(), "")))}, true)`);
        const ctx = await base.arrange(h);
        if (ctx.arrangeError != null) return ctx;
        try {
            const now = Date.now();
            if (!hooked) throw new Error("no TabRpcClient to hold the RPCs on");
            ctx.prevWidth = await store(
                h,
                ctx,
                `return { atom: globalStore.get(W.workspaceWidthAtom), stored: localStorage.getItem(${JSON.stringify(WIDTH_KEY)}) };`
            );
            await turnEnded(h, ctx);
            await store(
                h,
                ctx,
                `${SET_EFFORT(effort(now, pending(CHUNKS), kickoff(now, ctx.agentId)))}
                globalStore.set(W.workspaceWidthAtom, ${PANE_PX});
                W.openWorkspaceTab(id, { kind: "initiative", effortId: ${JSON.stringify(EFFORT)} });
                return true;`
            );
            if (!(await polishWaitFor(h, `${KO} != null`, WAIT_MS))) {
                const diag = await store(
                    h,
                    ctx,
                    `const B = await mod("app/view/agents/brainstormstore.ts");
                    const e = globalStore.get(E.effortDetailAtom).get(${JSON.stringify(`effort:${EFFORT}`)});
                    const s = B.getBrainstorm(id);
                    const ws = globalStore.get(W.workspaceAtom(id));
                    return JSON.stringify({ effort: e ? e.autonomy : "none", bs: s ? { path: s.path, kickoff: s.file?.kickoff ?? null, err: s.error } : null, tabs: ws.tabs.map((t) => t.kind), active: ws.active, dom: (${TAB}?.innerText ?? "no tab").slice(0, 200) });`
                );
                throw new Error(`the Initiative tab never drew the kickoff: ${diag}`);
            }
        } catch (e) {
            ctx.arrangeError = String(e?.message ?? e);
        }
        return ctx;
    },
    async teardown(h, ctx) {
        const step = async (what, fn) => {
            try {
                await fn();
            } catch (e) {
                console.error(`${NAME} teardown: ${what} failed: ${e?.message ?? e}`);
            }
        };
        await step("release the held RPCs", () => h.ev(HOOK_REMOVE));
        if (ctx.agentId) {
            await step("close the tabs and restore the pane width", () =>
                store(
                    h,
                    ctx,
                    `const M = await mod("app/view/agents/workspacemodel.ts");
                    for (const t of [...globalStore.get(W.workspaceAtom(id)).tabs]) W.closeWorkspaceTab(id, M.tabKey(t));
                    const cache = new Map(globalStore.get(E.effortDetailAtom));
                    cache.delete(${JSON.stringify(`effort:${EFFORT}`)});
                    globalStore.set(E.effortDetailAtom, cache);
                    ${
                        ctx.prevWidth != null
                            ? `globalStore.set(W.workspaceWidthAtom, ${JSON.stringify(ctx.prevWidth.atom)});
                    ${restoreLocalStorage(WIDTH_KEY, ctx.prevWidth.stored)};`
                            : ""
                    }
                    return true;`
                )
            );
        }
        await base.teardown(h, ctx);
        await step("clear the viewport", () => h.cdp("Emulation.clearDeviceMetricsOverride", {}));
    },
};
