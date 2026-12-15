// The /judge views (.superpowers/design/mini-judge, and the verdict as edits in .superpowers/design/judge-verdict):
// judge-working (the Judging board), judge-verdict (the C3-PlanDiff, C3-Disagrees and C3-NoEdits boards),
// judge-terminal (the Judge view over the Terminal center, opened and closed by Shift+J in either view) and judge-card (the cards in the Rendered transcript, the
// Main and C3-Card boards). One fixture claude agent each (RBS_KIT, no brainstorm). The judge's records come from a judgelist stub on TabRpcClient, as scenarios-brainstorm-judge.mjs stubs
// brainstormjudgestop; a step changes them and publishes the real judge:update for the agent's block, which is what
// re-lists them. judgesend, judgestart and agentprompt are recorded and answered in the page, since no judge runs. A verdict landing
// in Rendered is staged on the composer (the Send-NextMessage board).

import { assistantText, userText } from "./agent-page-fixtures.mjs";
import { RBS_KIT } from "./scenarios-rendered-brainstorm.mjs";
import { dayTime, timeText } from "./scenarios-shared.mjs";

const { scenario, agentPage, polishWaitFor, polishNap, RV, WAIT_MS } = RBS_KIT;

const PANE = `document.querySelector('aside[aria-label="Workspace"]')`;
const JUDGE = `document.querySelector("[data-judge-pane]")`;
const CENTER_JUDGE = `document.querySelector('[data-agent-center] [data-judge-pane="center"]')`;
const SWITCH = `document.querySelector('[role="group"][aria-label="Show terminal or judge"]')`;
const BOX = `${RV}?.querySelector("[data-rendered-composer]")`;
const SHOT = (name, what) => `cdp-shots/${name}-${what}.png`;
// the stub's first answer, then a beat for the store to take it
const LIST_SETTLE_MS = 300;

// the boards' samples (.superpowers/design/judge-verdict): C3-PlanDiff's 10:10 partly verdict, C3-Disagrees' 09:38
// one, and C3-NoEdits' agrees verdict whose edits all keep
const SUBJECT = "What I found";
// today, since a time from another day carries its date
const JUDGED_TS = dayTime(0, 10, 10);
const AT = "10:10";
// the other-day steps' verdict
const YESTERDAY_TS = dayTime(-1, 14, 2);
const TOKENS = 29_000;
const cl = (status, claim, evidence) => ({ status, claim, evidence });
const PICK_LEAD = "In the only case the session found, the conductor did not forget anything. Its tab had been deleted.";
const PICK = `## Pick

**${PICK_LEAD}** The "Cockpit polish follow-ups" conductor (tab 65ee6875) did the kickoff, started both runs and ended its turn at 09:34:08. Then two tabs were deleted (\`DeleteBlock\` at 09:37:44 and 09:41:55), and \`waveapp.log\` says its conductor is gone.

**What I would do instead:**

1. Rebuild and install the app with 94d19a285. The log showing the failure is the packaged app's, built without the fix.
2. Unstick initiative 753665bc: Pause first, then Resume starts a new conductor with the two landed lines it missed.

**Auto-close of dispatched tabs mostly exists already.** \`pkg/orchestrate/leadclose.go\` closes a run's lead tab and its child tabs, so ask which tabs stayed open before building anything.`;
const VERDICT = {
    stance: "partly",
    headline: "Partly: B lacks evidence",
    why: "The agent concedes it has no transcript of a conductor losing track after a chat, yet B builds read/send tracking and a reminder system on that unseen failure; the only real case was a deleted tab, which 94d19a285 fixes once the installed app is rebuilt.",
    pick: { text: PICK, direction: "different" },
    edits: [
        { kind: "change", text: "A. Queue worker notices", note: "Hold until a transcript shows a notice dropped mid-turn.", claims: [
            cl("unverified", "A notice injected mid-turn tends to get dropped by the conductor", "No transcript shows it; the agent itself says no conductor chat session exists"),
            cl("held", "Worker notices are sent right away, mid-turn, not queued like run lines", "agentworker/lifecycle.go settleLocked: deliverNotice(parentBlock,...) when agentLive"),
        ] },
        { kind: "drop", text: "B. Re-check open work", note: "Read/send tracking and reminders, built against a failure nobody has seen.", claims: [
            cl("held", "A line leaves the queue as soon as it is typed, and nothing checks it was acted on", "conductor/deliver.go deliverLocked: sendLine then drop; no follow-up anywhere"),
        ] },
        { kind: "change", text: "C. Close finished worker tabs", note: "Only if workers stay open: close a worker's tab once its chunk is ticked done or skipped. No new TTL or sweep.", claims: [
            cl("held", "Worker tabs close one hour after their last activity; run tabs close themselves", "agentworker/lifecycle.go stoppedTabTTL = time.Hour in sweepStopped"),
            cl("held", "A brainstorm/design worker stops after every turn, so closing on turn end would cut it off", "lifecycle.go settleLocked calls stopLocked right after delivering the notice"),
        ] },
        { kind: "add", text: "Rebuild and install the app with 94d19a285", note: "The failing log is the packaged app's, built before the fix.", claims: [
            cl("unverified", "94d19a285 fixes closing from now on", "The commit is dated 10:04, but the log showing the failure is the installed app's and runs to 09:47"),
        ] },
        { kind: "add", text: "Pause, then Resume initiative 753665bc", note: "Resume refuses a record still in auto; the new conductor gets the two landed lines it missed.", claims: [
            cl("held", "The two landed lines still wait in Pending and the initiative stays auto", "wsh effort show 753665bc --json: state auto, pending holds both 'run ... landed' lines"),
            cl("held", "Cockpit polish will not recover by itself, even with 94d19a285", "pkg/effortauto/effortauto.go:44 allows Resume only from paused"),
        ] },
        { kind: "add", text: "Ask which tabs stayed open before building", note: "This incident's conductor started no workers.", claims: [
            cl("held", "wsh agents list shows only one run still going", "Session's wsh agents list: 4dc1a3ae plus the agent's own tab"),
        ] },
    ],
    claims: [
        cl("unverified", "The tab was closed at 09:37", "waveapp.log has DeleteBlock at both 09:37:44 and 09:41:55; nothing says which one was the conductor's block"),
        cl("held", "Only one real conductor session exists; it ran the kickoff, started two runs and its tab closed before the runs landed", "Session 7761c4cb ends 09:34:08 after starting runs 25de64b5/baeae05c"),
    ],
    alternative: {
        name: "No new conductor machinery yet: rebuild, Pause then Resume, then ask for a real case",
        argument: "The one failure on record is fully explained by the deleted tab, and it needs only a rebuild with 94d19a285 plus one Pause then Resume on 753665bc; no code change. B adds read/send tracking on workers, a new line kind, dedupe per outcome and a skill row, all against a failure nobody has seen.",
    },
};
const NO_EVIDENCE_TEXT = "Once Stop returns the child is reaped (tunnel.go wait/supervise), so the size is already fixed and a poll adds nothing";
const DISAGREES = {
    stance: "disagrees",
    headline: "Disagrees: no race",
    why: "Stop sets stopped, kills the child, then blocks on done, which closes only after cmd.Wait has reaped the child and supervise has returned without reporting Down.",
    pick: { text: "Verdict: the checks after `tun.Stop()` cannot flake under CPU load. Recommend no change to them.", direction: "different" },
    edits: [
        { kind: "drop", text: "Confirm whether Stop waits for the child to exit", note: "Already answered: it waits.", claims: [
            cl("wrong", "Stop may return before the killed child is fully dead, so a last beat can land after afterStop", "tunnel.go Stop blocks on <-t.done; supervise closes done only after wait() returns"),
            cl("held", "On Windows the kill is asynchronous", "TerminateProcess only starts termination, but cmd.Wait waits on the process handle before Stop can return"),
        ] },
        { kind: "drop", text: "If it doesn't, make Stop wait", note: "Nothing to fix: Stop already waits.", claims: [
            cl("wrong", "At line 261 the first state after Stop could be a TunnelDown from the killed child's exit", "tunnel.go Stop sets stopped=true under mu before killLocked"),
        ] },
        { kind: "drop", text: "Otherwise, poll until the beat size holds still across two beats", note: "Would hide a regression in Stop's waiting behind test tolerance.", claims: [
            cl("wrong", "", NO_EVIDENCE_TEXT),
        ] },
        { kind: "keep", text: "Don't lengthen the sleep", note: "The sleep is only a window for catching a regression.", claims: [
            cl("held", "Lengthening the sleep doesn't fix anything", "no timing race exists after Stop; the sleep is only a regression window"),
        ] },
        { kind: "add", text: "If the test still flakes, look at the pre-Stop 5 s waits", note: "Commit f36538efb already turned the first-beat check into a poll." },
    ],
    claims: [
        cl("held", "The negative checks after Stop can't fail from slowness alone; load only risks a false pass", "tunnel_test.go:264-275: these lines compare snapshots over a sleep"),
    ],
    alternative: { name: "Leave the post-Stop block unchanged", argument: "Stop's contract is already synchronous: kill, reap through cmd.Wait, supervise exits, then TunnelOff." },
};
const NO_EDITS_LINE = "No edits: its own pick lands on the same plan.";
const AGREES = {
    stance: "agrees",
    headline: "Agrees: the gate holds",
    why: "The fixes hold: the replay reproduces all 32 sampled alarms and cuts novelty by two thirds.",
    pick: { text: "Gate novelty by entity class on the tenant's own newness rate.", direction: "same" },
    edits: [
        { kind: "keep", text: "Gate novelty by entity class", claims: [cl("held", "The replay cuts novelty by two thirds", "The replay's output matches")] },
        { kind: "keep", text: "Replay the bench before shipping" },
    ],
    claims: [],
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
const DISAGREES_TS = dayTime(0, 9, 38);
const disagrees = (ctx, id) =>
    done(ctx, id, { verdict: DISAGREES, judgedts: DISAGREES_TS, askedts: DISAGREES_TS + 60_000, subject: "Yes, but only in one place." });
const agrees = (ctx, id) => done(ctx, id, { verdict: AGREES });

// answers judgelist from window.__judgeRecords for the fixture's block, and records judgesend, judgestart and agentprompt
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
                if (command === "judgesend" || command === "judgestart" || command === "agentprompt") {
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

// the verdict's parts in the order the tab draws them (C3-PlanDiff): chip and why, the actions, the edits box (the
// claim count over it, then its head bar and rows), the claims under the whole proposal, the alternative, the pick
const VERDICT_PARTS = [
    "data-judge-chip",
    "data-judge-why",
    "data-judge-send",
    "data-judge-again",
    "data-judge-note",
    "data-judge-claim-count",
    "data-judge-subject",
    "data-judge-direction",
    "data-judge-diffstat",
    "data-judge-edit",
    "data-judge-whole",
    "data-judge-alternative",
    "data-judge-pick",
];
// a verdict body's parts under root: its rows with their claims, the whole-proposal claims and the pick's fold
const READ_BODY = `(root) => {
    const flat = (el) => (el?.innerText ?? "").replace(/\\s+/g, " ").trim();
    const claimOf = (c) => ({
        status: c.getAttribute("data-judge-claim"),
        text: flat(c.querySelector("[data-judge-claim-text]")),
        evidence: flat(c.querySelector("[data-judge-claim-evidence]")),
    });
    const body = root?.querySelector("[data-judge-verdict]");
    return {
        chip: flat(body?.querySelector("[data-judge-chip]")),
        stance: body?.querySelector("[data-judge-chip]")?.getAttribute("data-judge-chip") ?? null,
        why: flat(body?.querySelector("[data-judge-why]")),
        subject: flat(body?.querySelector("[data-judge-subject]")),
        direction: flat(body?.querySelector("[data-judge-direction]")),
        diffstat: body?.querySelector("[data-judge-diffstat]")?.getAttribute("data-judge-diffstat") ?? null,
        count: flat(body?.querySelector("[data-judge-claim-count]")),
        edits: [...(body?.querySelectorAll("[data-judge-edit]") ?? [])].map((r) => ({
            kind: r.getAttribute("data-judge-edit"),
            sign: flat(r.querySelector("[data-judge-edit-sign]")),
            text: flat(r.querySelector("[data-judge-edit-text]")),
            action: flat(r.querySelector("[data-judge-edit-action]")),
            note: flat(r.querySelector("[data-judge-edit-note]")),
            open: r.getAttribute("data-open"),
            toggle: flat(r.querySelector("[data-judge-edit-toggle]")),
            claims: [...r.querySelectorAll("[data-judge-claim]")].map(claimOf),
        })),
        whole: [...(body?.querySelectorAll("[data-judge-whole] [data-judge-claim]") ?? [])].map(claimOf),
        noEdits: flat(body?.querySelector("[data-judge-no-edits]")),
        alternative: flat(body?.querySelector("[data-judge-alternative]")),
        pick: body?.querySelector("[data-judge-pick]")?.getAttribute("data-judge-pick") ?? null,
        pickLead: flat(body?.querySelector("[data-judge-pick-lead]")),
        pickText: body?.querySelector("[data-judge-pick-text]")?.innerText ?? null,
        buttons: [...(body?.querySelectorAll("[data-judge-send], [data-judge-again]") ?? [])].map(flat),
        sendDisabled: body?.querySelector("[data-judge-send]")?.disabled ?? null,
        note: body?.querySelector("[data-judge-note]") != null ? flat(body.querySelector("[data-judge-note]")) : null,
    };
}`;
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
            ...(${READ_BODY})(pane),
            order,
            failed: flat(pane?.querySelector("[data-judge-failed] [data-judge-reason]")),
            failedButtons: [...(pane?.querySelectorAll("[data-judge-failed] button:not([data-judge-subject])") ?? [])].map(flat),
        };
    })()`);

const calls = (h) => h.ev(`window.__judgeCalls ?? []`);
const sends = (c) => c.filter((x) => x.command === "judgesend").map((x) => x.data);
const prompts = (c) => c.filter((x) => x.command === "agentprompt").map((x) => x.data);

// the Send-NextMessage board's line, typed into the composer
const TYPED = "Go with the judge: rebuild first, then Pause and Resume 753665bc. Skip B for now.";
// a slash command, which reads what follows it as its arguments, so it never carries the verdict
const SLASH = "/compact";

// the composer's staged verdict and its hint
const readBox = (h) =>
    h.ev(`(() => {
        const flat = (el) => (el?.innerText ?? "").replace(/\\s+/g, " ").trim();
        const box = ${BOX};
        const chip = box?.querySelector("[data-judge-staged]");
        return {
            chip: flat(chip),
            stance: chip?.getAttribute("data-judge-staged") ?? null,
            headline: flat(chip?.querySelector("[data-judge-staged-headline]")),
            remove: chip?.querySelector("[data-judge-unstage]")?.getAttribute("aria-label") ?? null,
            hint: flat(box?.querySelector("[data-composer-hint]")),
            value: box?.querySelector("textarea")?.value ?? null,
        };
    })()`);

const typeBox = (h, text) =>
    h.ev(`(() => {
        const ta = ${BOX}?.querySelector("textarea");
        if (!ta) return false;
        ta.focus();
        Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value").set.call(ta, ${JSON.stringify(text)});
        ta.dispatchEvent(new Event("input", { bubbles: true }));
        return true;
    })()`);

const pressEnter = (h) =>
    h.ev(`(() => {
        const ta = ${BOX}?.querySelector("textarea");
        if (!ta) return false;
        ta.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", code: "Enter", bubbles: true, cancelable: true }));
        return true;
    })()`);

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

    await step("the landed verdict in the tab in C3-PlanDiff's order: chip and why, the actions, the edits box (+3 −1 ~2, rows A and Rebuild open), two claims under the whole proposal, the alternative, the pick folded to its lead", async () => {
        const tabClicked = await h.ev(`(() => { const b = document.querySelector('[data-workspace-tab="judge"] button[role="tab"]'); b?.click(); return !!b; })()`);
        const shown = await polishWaitFor(h, `${JUDGE}?.querySelector("[data-judge-verdict]") != null`, WAIT_MS);
        // the dot's room closes over its exit tween, so it leaves the page a beat after the click
        await polishWaitFor(h, `document.querySelector('[data-workspace-tab="judge"] [data-workspace-tab-unseen]') == null`, WAIT_MS);
        const v = await readVerdict(h);
        const w = await ws(h, ctx);
        await h.shot(SHOT("judge-verdict", "pane"));
        const ok =
            tabClicked &&
            shown &&
            w.judgeDot === false &&
            eq(v.order, VERDICT_PARTS) &&
            v.stance === "partly" &&
            v.chip === VERDICT.headline &&
            v.why === VERDICT.why &&
            v.count === "3 unverified · 8 held" &&
            v.subject === `The agent's proposal at ${AT}: ${SUBJECT}` &&
            v.direction === "Different direction" &&
            v.diffstat === "+3 −1 ~2" &&
            eq(v.edits.map((e) => e.kind), ["change", "drop", "change", "add", "add", "add"]) &&
            eq(v.edits.map((e) => e.text), VERDICT.edits.map((e) => e.text)) &&
            eq(v.edits.map((e) => e.action), ["Change", "Drop", "Change", "Add", "Add", "Add"]) &&
            eq(v.edits.map((e) => e.open), ["true", "false", "false", "true", "false", "false"]) &&
            eq(v.edits.map((e) => e.claims.length), [2, 0, 0, 1, 0, 0]) &&
            v.edits[0].toggle === "1 unverified · 1 held" &&
            eq(v.whole.map((c) => c.status), ["unverified", "held"]) &&
            v.alternative === `${VERDICT.alternative.name}. ${VERDICT.alternative.argument}` &&
            v.pick === "folded" &&
            v.pickLead === PICK_LEAD &&
            v.pickText == null;
        return [ok, { tabClicked, shown, ws: w, verdict: v }];
    });

    await step("the verdict that landed in Rendered is staged: the composer shows the Judge's verdict chip with the headline and Enter sends both, and the tab shows Send now and Goes with your next message (Send-NextMessage)", async () => {
        const b = await readBox(h);
        const v = await readVerdict(h);
        await h.shot(SHOT("judge-verdict", "staged"));
        const ok =
            b.chip === `Judge's verdict ${VERDICT.headline}` &&
            b.headline === VERDICT.headline &&
            b.stance === "partly" &&
            b.remove === "Don't send the verdict" &&
            b.hint === "Enter sends both" &&
            eq(v.buttons, ["Send now", "Judge again"]) &&
            v.note === "Goes with your next message";
        return [ok, { box: b, buttons: v.buttons, note: v.note }];
    });

    await step("a row's toggle closes its claims and opens them again (C3-PlanDiff)", async () => {
        const TOGGLE = `${JUDGE}?.querySelectorAll("[data-judge-edit]")[0]?.querySelector("[data-judge-edit-toggle]")`;
        const ROW_CLAIMS = `${JUDGE}?.querySelectorAll("[data-judge-edit]")[0]?.querySelectorAll("[data-judge-claim]").length`;
        const closedClick = await h.ev(`(() => { const b = ${TOGGLE}; b?.click(); return !!b; })()`);
        const closed = await polishWaitFor(h, `${ROW_CLAIMS} === 0 && ${TOGGLE}?.getAttribute("aria-expanded") === "false"`, WAIT_MS);
        await h.shot(SHOT("judge-verdict", "row-closed"));
        const openClick = await h.ev(`(() => { const b = ${TOGGLE}; b?.click(); return !!b; })()`);
        const opened = await polishWaitFor(h, `${ROW_CLAIMS} === 2 && ${TOGGLE}?.getAttribute("aria-expanded") === "true"`, WAIT_MS);
        return [closedClick && closed && openClick && opened, { closedClick, closed, openClick, opened }];
    });

    await step("the pick's fold opens the whole pick rendered as markdown, no literal ## or ** (C3-PlanDiff)", async () => {
        const clicked = await click(h, "[data-judge-pick-fold]");
        const opened = await polishWaitFor(
            h,
            `${JUDGE}?.querySelector('[data-judge-pick="open"] [data-judge-pick-text]') != null && ${JUDGE}?.querySelector("[data-judge-pick-lead]") == null`,
            WAIT_MS
        );
        const md = await h.ev(`(() => {
            const t = ${JUDGE}?.querySelector("[data-judge-pick-text]");
            return { text: t?.innerText ?? "", strong: t?.querySelectorAll("strong").length ?? 0, items: t?.querySelectorAll("li").length ?? 0, code: t?.querySelectorAll("code").length ?? 0 };
        })()`);
        await h.shot(SHOT("judge-verdict", "pick-open"));
        const foldClicked = await click(h, "[data-judge-pick-fold]");
        const folded = await polishWaitFor(h, `${JUDGE}?.querySelector('[data-judge-pick="folded"] [data-judge-pick-lead]') != null`, WAIT_MS);
        const ok =
            clicked &&
            opened &&
            md.text.includes(PICK_LEAD) &&
            !md.text.includes("##") &&
            !md.text.includes("**") &&
            md.strong >= 3 &&
            md.items === 2 &&
            md.code >= 2 &&
            foldClicked &&
            folded;
        return [ok, { clicked, opened, md, foldClicked, folded }];
    });

    await step("the chip's remove unstages the verdict: the tab returns to Send to agent and The agent has not seen this; Send to agent then calls judgesend without text and the note reads Sent to the agent", async () => {
        const removed = await h.ev(`(() => { const b = ${BOX}?.querySelector("[data-judge-unstage]"); b?.click(); return !!b; })()`);
        const gone = await polishWaitFor(h, `${BOX}?.querySelector("[data-judge-staged]") == null`, WAIT_MS);
        const unsent = await polishWaitFor(h, `(${JUDGE}?.querySelector("[data-judge-note]")?.innerText ?? "").trim() === "The agent has not seen this"`, WAIT_MS);
        const b = await readBox(h);
        const before = await readVerdict(h);
        await h.shot(SHOT("judge-verdict", "unstaged"));
        const clicked = await click(h, "[data-judge-send]");
        const noted = await polishWaitFor(h, `(${JUDGE}?.querySelector("[data-judge-note]")?.innerText ?? "").trim() === "Sent to the agent"`, WAIT_MS);
        const after = await readVerdict(h);
        const c = await calls(h);
        await h.shot(SHOT("judge-verdict", "sent"));
        const ok =
            removed &&
            gone &&
            unsent &&
            b.hint !== "Enter sends both" &&
            eq(before.buttons, ["Send to agent", "Judge again"]) &&
            clicked &&
            noted &&
            after.sendDisabled === true &&
            eq(sends(c), [{ blockid: ctx.blockId, id: "j1" }]);
        return [ok, { removed, gone, unsent, box: b, before: before.buttons, clicked, noted, calls: c }];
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

    await step("a second verdict landing is staged; a slash command sent from the box goes alone through agentprompt, with no Enter sends both while it is typed, and the verdict stays staged with Send now", async () => {
        await setRecords(h, ctx, [done(ctx), picking(ctx, "j5")]);
        await setRecords(h, ctx, [done(ctx), done(ctx, "j5")]);
        const staged = await polishWaitFor(h, `${BOX}?.querySelector("[data-judge-staged]") != null`, WAIT_MS);
        const typed = await typeBox(h, SLASH);
        const filled = await polishWaitFor(h, `${BOX}?.querySelector("textarea")?.value === ${JSON.stringify(SLASH)}`, WAIT_MS);
        // the hint leaves through its exit animation
        const hintGone = await polishWaitFor(h, `${BOX}?.querySelector("[data-composer-hint]") == null`, WAIT_MS);
        const b = await readBox(h);
        await h.shot(SHOT("judge-verdict", "slash-typed"));
        const entered = await pressEnter(h);
        const emptied = await polishWaitFor(h, `${BOX}?.querySelector("textarea")?.value === ""`, WAIT_MS);
        const c = await calls(h);
        const after = await readBox(h);
        const v = await readVerdict(h);
        await h.shot(SHOT("judge-verdict", "slash-sent"));
        const ok =
            staged &&
            typed &&
            filled &&
            hintGone &&
            b.value === SLASH &&
            b.hint !== "Enter sends both" &&
            entered &&
            emptied &&
            eq(prompts(c), [{ blockid: ctx.blockId, text: SLASH, person: true }]) &&
            eq(sends(c), [{ blockid: ctx.blockId, id: "j1" }]) &&
            after.chip === `Judge's verdict ${VERDICT.headline}` &&
            eq(v.buttons, ["Send now", "Judge again"]);
        return [ok, { staged, typed, filled, hintGone, box: b, entered, emptied, calls: c, after, buttons: v.buttons }];
    });

    await step("typing a line and pressing Enter sends the staged verdict through judgesend with the typed text, records the typed text as sent, and the chip leaves the composer (Send-NextMessage)", async () => {
        const typed = await typeBox(h, TYPED);
        const filled = await polishWaitFor(h, `${BOX}?.querySelector("textarea")?.value === ${JSON.stringify(TYPED)}`, WAIT_MS);
        await h.shot(SHOT("judge-verdict", "typed"));
        const entered = await pressEnter(h);
        const gone = await polishWaitFor(
            h,
            `${BOX}?.querySelector("[data-judge-staged]") == null && ${BOX}?.querySelector("textarea")?.value === ""`,
            WAIT_MS
        );
        const c = await calls(h);
        const sent = await agentPage(
            h,
            `const S = await mod("app/view/agents/agentsend.ts");
            return globalStore.get(S.sentPromptsAtom(${JSON.stringify(ctx.blockId)})).map((p) => p.text);`
        );
        await h.shot(SHOT("judge-verdict", "sent-both"));
        const ok =
            typed &&
            filled &&
            entered &&
            gone &&
            eq(sends(c), [
                { blockid: ctx.blockId, id: "j1" },
                { blockid: ctx.blockId, id: "j5", text: TYPED },
            ]) &&
            sent.at(-1) === TYPED;
        return [ok, { typed, filled, entered, gone, calls: c, sent }];
    });

    await step("the 09:38 disagrees verdict: three Drop rows, a Keep row, an Add row with no claims, +1 −3, and a claim with no text showing its evidence alone (C3-Disagrees)", async () => {
        await setRecords(h, ctx, [done(ctx), disagrees(ctx, "j2")]);
        const shown = await polishWaitFor(h, `${JUDGE}?.querySelector('[data-judge-chip="disagrees"]') != null`, WAIT_MS);
        const v = await readVerdict(h);
        await h.shot(SHOT("judge-verdict", "disagrees"));
        const add = v.edits[4];
        const bare = v.edits[2]?.claims[0];
        const ok =
            shown &&
            eq(v.order, VERDICT_PARTS) &&
            v.subject === "The agent's proposal at 09:38: Yes, but only in one place." &&
            v.diffstat === "+1 −3" &&
            v.count === "3 wrong · 3 held" &&
            eq(v.edits.map((e) => e.kind), ["drop", "drop", "drop", "keep", "add"]) &&
            eq(v.edits.map((e) => e.action), ["Drop", "Drop", "Drop", "Keep", "Add"]) &&
            eq(v.edits.map((e) => e.open), ["true", "true", "true", "false", null]) &&
            add.toggle === "" &&
            add.claims.length === 0 &&
            add.note === DISAGREES.edits[4].note &&
            bare?.status === "wrong" &&
            bare.text === "" &&
            bare.evidence === NO_EVIDENCE_TEXT &&
            v.whole.length === 1;
        return [ok, { shown, verdict: v }];
    });

    await step("an agrees verdict whose edits all keep: Same direction, no edits, no action labels, the no-edits line, no whole-proposal section (C3-NoEdits)", async () => {
        await setRecords(h, ctx, [done(ctx), disagrees(ctx, "j2"), agrees(ctx, "j3")]);
        const shown = await polishWaitFor(h, `${JUDGE}?.querySelector('[data-judge-chip="agrees"]') != null`, WAIT_MS);
        const v = await readVerdict(h);
        await h.shot(SHOT("judge-verdict", "no-edits"));
        const ok =
            shown &&
            v.direction === "Same direction" &&
            v.diffstat === "no edits" &&
            eq(v.edits.map((e) => e.kind), ["keep", "keep"]) &&
            eq(v.edits.map((e) => e.action), ["", ""]) &&
            v.noEdits === NO_EDITS_LINE &&
            v.whole.length === 0 &&
            !v.order.includes("data-judge-whole");
        return [ok, { shown, verdict: v }];
    });

    await step("a verdict on yesterday's message names its day: The agent's proposal at Dec 14 14:02", async () => {
        const want = `The agent's proposal at ${timeText(YESTERDAY_TS)}: ${SUBJECT}`;
        await setRecords(h, ctx, [done(ctx, "j6", { judgedts: YESTERDAY_TS, askedts: YESTERDAY_TS + 60_000 })]);
        const shown = await polishWaitFor(h, `${JUDGE}?.querySelector('[data-judge-chip="partly"]') != null`, WAIT_MS);
        const v = await readVerdict(h);
        await h.shot(SHOT("judge-verdict", "yesterday"));
        return [shown && v.subject === want, { shown, want, subject: v.subject }];
    });

    await step("a failed judge shows its reason and Judge again in the tab", async () => {
        await setRecords(h, ctx, [done(ctx), failed(ctx, "j4")]);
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
const judgeMode = (h, ctx) =>
    agentPage(
        h,
        `const J = await mod("app/view/agents/judgestore.ts");
        return globalStore.get(J.judgeModeAtom(${JSON.stringify(ctx.agentId)}));`
    );

// CDP's modifier bits: Ctrl 2, Shift 8
const SHIFT = 8;
const CTRL_SHIFT = 2 | SHIFT;
// keys reach the surface's bindings only from outside a field, so each press starts from the surface itself
async function pressKey(h, { key, code, keyCode, text, modifiers }) {
    await h.ev(`(() => {
        document.activeElement?.blur?.();
        document.querySelector("[data-cockpit-surface-wrap]")?.focus();
        return true;
    })()`);
    await h.cdp("Input.dispatchKeyEvent", { type: "keyDown", key, code, text, windowsVirtualKeyCode: keyCode, modifiers });
    await h.cdp("Input.dispatchKeyEvent", { type: "keyUp", key, code, windowsVirtualKeyCode: keyCode, modifiers });
}
const SHIFT_J = { key: "J", code: "KeyJ", keyCode: 74, text: "J", modifiers: SHIFT };
const CHORD = { key: "B", code: "KeyB", keyCode: 66, modifiers: CTRL_SHIFT };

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

    await step("in Terminal the landed verdict shows Send to agent, not Send now, even staged as a Rendered landing would stage it: Terminal has no composer", async () => {
        const read = () =>
            h.ev(`(() => {
                const body = ${CENTER_JUDGE}?.querySelector("[data-judge-verdict]");
                return {
                    send: (body?.querySelector("[data-judge-send]")?.innerText ?? "").trim(),
                    note: (body?.querySelector("[data-judge-note]")?.innerText ?? "").trim(),
                };
            })()`);
        const landed = await read();
        const stage = (id) =>
            agentPage(
                h,
                `const J = await mod("app/view/agents/judgestore.ts");
                globalStore.set(J.stagedJudgeAtom(${JSON.stringify(ctx.agentId)}), ${JSON.stringify(id)});
                return globalStore.get(J.stagedJudgeAtom(${JSON.stringify(ctx.agentId)}));`
            );
        const staged = await stage("j1");
        await polishNap(LIST_SETTLE_MS);
        const after = await read();
        await stage(null);
        const unsent = { send: "Send to agent", note: "The agent has not seen this" };
        return [eq(landed, unsent) && staged === "j1" && eq(after, unsent), { landed, staged, after }];
    });

    await step("in Terminal Shift+J closes the Judge view back to the terminal, and Shift+J opens it again", async () => {
        await pressKey(h, SHIFT_J);
        const gone = await polishWaitFor(h, `${CENTER_JUDGE} == null`, WAIT_MS);
        const term = await terminalShown(h, ctx);
        const off = await pressed(h);
        await pressKey(h, SHIFT_J);
        const back = await polishWaitFor(h, `${CENTER_JUDGE} != null`, WAIT_MS);
        const on = await pressed(h);
        await h.shot(SHOT("judge-terminal", "shift-j"));
        return [gone && term && off === "Terminal" && back && on === "Judge", { gone, terminal: term, off, back, on }];
    });

    // the pane as Terminal left it, which the flip must not change
    let before = null;
    await step("Ctrl+Shift+B with the Judge view on flips to Rendered without opening or closing the judge", async () => {
        before = await ws(h, ctx);
        await pressKey(h, CHORD);
        const rendered = await polishWaitFor(h, `${RV} != null`, WAIT_MS);
        await polishNap(LIST_SETTLE_MS);
        const after = await ws(h, ctx);
        const mode = await judgeMode(h, ctx);
        const same = eq([after.tabs, after.active], [before.tabs, before.active]);
        await h.shot(SHOT("judge-terminal", "chord-rendered"));
        return [rendered && same && mode === "judge", { rendered, same, mode, before, after }];
    });

    // the verdict landing in Terminal opened the Judge tab for Rendered, so the flip shows it
    await step("in Rendered Shift+J closes the Judge tab beside the transcript, and Shift+J opens it again", async () => {
        const start = await ws(h, ctx);
        await pressKey(h, SHIFT_J);
        const closed = await polishWaitFor(h, `${PANE}?.querySelector("[data-judge-pane]") == null && ${RV} != null`, WAIT_MS);
        const shut = await ws(h, ctx);
        await pressKey(h, SHIFT_J);
        const opened = await polishWaitFor(h, `${PANE}?.querySelector("[data-judge-pane]") != null && ${RV} != null`, WAIT_MS);
        const end = await ws(h, ctx);
        await h.shot(SHOT("judge-terminal", "shift-j-rendered"));
        return [
            start.active === "judge" && closed && !shut.tabs.includes("judge") && opened && end.active === "judge",
            { start, closed, shut, opened, end },
        ];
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
const EARLIER = "Earlier proposal: wait for the replay";
const CARD_TRANSCRIPT = [
    userText("where are we?", { ts: iso(YESTERDAY_TS - 5 * MINUTE) }),
    assistantText(EARLIER, { ts: iso(YESTERDAY_TS) }),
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

        await step("the card's verdict is compact: rows with sign, text, note and action, no claim toggles, no whole-proposal claims, the pick folded; the staged verdict reads Send now, a sent one's Send is disabled (C3-Card)", async () => {
            const read = () => h.ev(`(${READ_BODY})(${CARD("j1")})`);
            const extra = () =>
                h.ev(`(() => {
                    const c = ${CARD("j1")};
                    return {
                        toggles: c?.querySelectorAll("[data-judge-edit-toggle]").length ?? null,
                        claims: c?.querySelectorAll("[data-judge-claim]").length ?? null,
                        whole: c?.querySelector("[data-judge-whole]") != null,
                    };
                })()`);
            await showCard(h, "j1");
            const v = await read();
            const x = await extra();
            await setRecords(h, ctx, [done(ctx, "j1", { sentts: Date.now() })]);
            const disabled = await polishWaitFor(h, `${CARD("j1")}?.querySelector("[data-judge-send]")?.disabled === true`, WAIT_MS);
            await showCard(h, "j1");
            await h.shot(SHOT("judge-card", "compact-sent"));
            const ok =
                v.subject === `Proposal at ${AT}: ${SUBJECT}` &&
                v.direction === "" &&
                v.diffstat === "+3 −1 ~2" &&
                eq(v.edits.map((e) => e.sign), ["~", "−", "~", "+", "+", "+"]) &&
                eq(v.edits.map((e) => e.text), VERDICT.edits.map((e) => e.text)) &&
                eq(v.edits.map((e) => e.note), VERDICT.edits.map((e) => e.note)) &&
                eq(v.edits.map((e) => e.action), ["Change", "Drop", "Change", "Add", "Add", "Add"]) &&
                x.toggles === 0 &&
                x.claims === 0 &&
                !x.whole &&
                v.pick === "folded" &&
                v.pickText == null &&
                v.note === null &&
                eq(v.buttons, ["Send now", "Judge again"]) &&
                v.sendDisabled === false &&
                disabled;
            return [ok, { card: v, extra: x, disabled }];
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

        await step("a card on yesterday's message names its day, folded ('Dec 14 14:02: ...') and open ('Proposal at Dec 14 14:02: ...')", async () => {
            const at = timeText(YESTERDAY_TS);
            const earlier = done(ctx, "j0", { judgedts: YESTERDAY_TS, askedts: YESTERDAY_TS + MINUTE, judgedtext: EARLIER, subject: "wait for the replay" });
            await setRecords(h, ctx, [earlier, second(ctx, "j2")]);
            const folded = await polishWaitFor(h, cardMode("j0", "folded"), WAIT_MS);
            await polishNap(LIST_SETTLE_MS);
            await showCard(h, "j0");
            const f = await readCard(h, "j0");
            await h.shot(SHOT("judge-card", "yesterday-folded"));
            await clickIn(h, CARD("j0"), "[data-judge-card-fold]");
            const opened = await polishWaitFor(h, `${CARD("j0")}?.querySelector("[data-judge-verdict]") != null`, WAIT_MS);
            await polishNap(LIST_SETTLE_MS * 2);
            await showCard(h, "j0");
            const v = await h.ev(`(${READ_BODY})(${CARD("j0")})`);
            await h.shot(SHOT("judge-card", "yesterday-open"));
            const ok = folded && f.text.includes(`${at}: wait for the replay`) && opened && v.subject === `Proposal at ${at}: wait for the replay`;
            return [ok, { at, folded, text: f?.text, opened, subject: v?.subject }];
        });
    },
    { transcript: CARD_TRANSCRIPT }
);

export const JUDGE_SCENARIOS = [judgeWorking, judgeVerdict, judgeTerminal, judgeCard];
