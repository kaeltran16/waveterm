// motion-brief: the motion sweep's moments on the initiative brief's pages
// (docs/superpowers/plans/2026-11-10-motion-sweep.md, Task 6): the Behind you line's count and History's day chips,
// the record tab's disclosures, runs table and inline confirm, a Runs row's Answer, Stop and chunk label, and the
// launcher tab's launch states.
// The data is brief-peek's arrange (a project with one deferred run, reloaded into the Brief) and the briefing
// fixtures; brief-peek's teardown removes it.
import { briefPeek } from "./scenarios-brief-peek.mjs";
import {
    HUB_PANE_SEL,
    failRpc,
    holdRpc,
    hubRest,
    lookEval,
    polishNap,
    polishWaitFor,
    releaseRpc,
    setInputExpr,
    setPageRoster,
} from "./scenarios-shared.mjs";

// the Behind you line's unverified count, and the pane a History day's runs are revealed in; History is the rest tab
// of Hub's pane
const TICK = `document.querySelector('[data-jarvis-behind="unverified"] > span')`;
const HISTORY = `${HUB_PANE_SEL} [data-workspace-history] [data-jarvis-history]`;
const DAY_PANE = `document.querySelector('${HISTORY} > .overflow-hidden')`;
const BAND = `${HUB_PANE_SEL} [data-jarvis-peek-record]`;
const LAUNCHER = `${HUB_PANE_SEL} [data-workspace-launcher]`;
const RECORD_ID = "verify-motion-brief-record";
const LAUNCH_ERROR = "verify motion-brief: the launch was refused";
// long enough to clamp: the peek shows four lines and a show-full link past BODY_CLAMP_CHARS
const OBJECTIVE = `A record whose objective runs long. ${"Its body keeps going so the clamp has something to hold back. ".repeat(24)}`;
const DECISION = (n) => ({
    id: `verify-motion-brief-decision-${n}`,
    created: Date.now() - n * 60_000,
    actor: "human",
    provenance: "",
    status: "",
    links: [],
    rationale: "So the decisions disclosure has rows to reveal.",
    summary: `verify motion-brief: decision ${n}`,
});
const DETAIL = {
    id: RECORD_ID,
    ticket: "",
    objective: OBJECTIVE,
    acceptance: [],
    confidence: "",
    status: "active",
    created: 0,
    updated: 0,
    state: "",
    blockers: [],
    refs: [],
    notes: "",
    decisions: [DECISION(1), DECISION(2), DECISION(3)],
};

// rewrites the record's cached decisions, as an agent's append or a status change lands while the record is open
const setDecisions = (h, decisions) =>
    lookEval(h, `
        const { globalStore } = await mod("app/store/jotaiStore.ts");
        const { recordDetailAtom } = await mod("app/view/jarvis/jarvissubjectstore.ts");
        const all = globalStore.get(recordDetailAtom);
        globalStore.set(recordDetailAtom, { ...all, [${JSON.stringify(RECORD_ID)}]: { ...all[${JSON.stringify(RECORD_ID)}], decisions: ${JSON.stringify(decisions)} } });
    `);
const REPORT = "# Run report: motion brief\n\nDAG 1: 3/3 tasks done.\n\n## Landed\n- abc1234 t-1 the report fades\n";

// Records, for each node added under the page that `match` picks, its computed opacity and transform at insertion
// (Framer writes a mount's initial values inline before the node is attached), under window.__motionBrief[name].
const watch = (name, match) => `(() => {
    const all = (window.__motionBrief ??= {});
    all[${JSON.stringify(name)}]?.obs.disconnect();
    const seen = [];
    const match = ${match};
    const obs = new MutationObserver((muts) => {
        for (const m of muts) for (const n of m.addedNodes) {
            if (!(n instanceof Element)) continue;
            const hit = match(n);
            if (hit) {
                const cs = getComputedStyle(hit);
                seen.push({ opacity: cs.opacity, transform: cs.transform, text: (hit.textContent || '').trim().slice(0, 60) });
            }
        }
    });
    obs.observe(document.body, { childList: true, subtree: true });
    all[${JSON.stringify(name)}] = { obs, seen };
})()`;
const seen = (name) => `(() => {
    const w = window.__motionBrief?.[${JSON.stringify(name)}];
    w?.obs.disconnect();
    return w?.seen ?? [];
})()`;
// a mount watched at insertion: transparent, then settled opaque
const fadedIn = (first, settled) => first?.opacity === "0" && settled === "1";
// the opacity of what `el` picks once its fade stops moving: a fixed nap under load read a fade at 0.998. Partial
// opacity counts as moving too, for a fade motion drives from its own frames rather than a browser animation
const settledOpacity = (el) => `(async () => {
    const end = performance.now() + 3000;
    const moving = (n) => {
        const o = Number(getComputedStyle(n).opacity);
        return (o > 0 && o < 1) || n.getAnimations().some((a) => a.playState === "running");
    };
    while (performance.now() < end && (${el}) != null && moving(${el})) await new Promise((r) => requestAnimationFrame(r));
    const n = ${el};
    return n ? getComputedStyle(n).opacity : null;
})()`;
const NO_TRANSFORM = (t) => t === "none" || t === "matrix(1, 0, 0, 1, 0, 0)";

// clicks `button`, then samples the pane `pane` picks every frame until its reveal has settled
const paneFrames = (button, pane) => `(async () => {
    ${button}?.click();
    const seen = [];
    const end = performance.now() + 700;
    while (performance.now() < end) {
        const el = ${pane};
        if (el) seen.push({ opacity: Number(getComputedStyle(el).opacity), height: Math.round(el.getBoundingClientRect().height) });
        await new Promise((r) => requestAnimationFrame(r));
    }
    return { first: seen[0], mid: seen.some((s) => s.opacity > 0 && s.opacity < 1), last: seen.at(-1), gone: ${pane} == null };
})()`;
const grew = (f) => f.mid && f.last?.opacity === 1 && f.first?.height < f.last.height;

async function behindSteps(h, rec) {
    const fixture = (name) => h.ev(`document.querySelector('[data-briefing-fixture="${name}"]')?.click()`);
    await fixture("initiatives");
    const shown = await polishWaitFor(h, `(${TICK})?.textContent === "2"`, 6000);
    await polishNap(900);

    // 1. the line's unverified count: another queue rolls it 2 -> 4, the old value leaving while the new arrives
    await h.ev(watch("tick", `(n) => { const t = ${TICK}; return t != null && n.parentElement === t ? n : null; }`));
    await fixture("hub");
    await polishNap(700);
    const tick = await h.ev(seen("tick"));
    const settled = await h.ev(`({ text: ${TICK}?.textContent ?? null, spans: ${TICK}?.querySelectorAll("span.inline-block").length ?? 0 })`);
    rec(
        "1. the Behind you line's unverified count rolls from 2 to 4",
        shown && tick.some((t) => t.text === "4" && t.opacity === "0") && settled.text === "4" && settled.spans === 1,
        { shown, tick, settled }
    );

    // 2. a History day chip grows its runs in from transparent
    const day = await h.ev(paneFrames(`document.querySelector('${HISTORY} [data-jarvis-history-day]')`, DAY_PANE));
    await h.shot("cdp-shots/motion-brief-history.png");
    rec("2. a History day chip grows its runs in", grew(day), { day });

    // 3. reduced motion: the count lands as plain text
    await h.cdp("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "reduce" }] });
    await polishNap(300);
    await fixture("initiatives");
    await polishNap(300);
    const count = await h.ev(`({ text: ${TICK}?.textContent ?? null, children: ${TICK}?.children.length ?? null })`);
    await h.cdp("Emulation.setEmulatedMedia", { features: [] });
    await polishNap(300);
    rec("3. under reduced motion the count lands as plain text", count.text === "2" && count.children === 0, { count });
}

async function peekSteps(h, rec) {
    // the record's runs held loading, so the read landing is a swap the record tab is on screen for
    await holdRpc(h, "ResolveFocusScopeCommand");
    const hook = await polishWaitFor(h, `typeof window.__recordPeekFor === 'function'`, 5000);
    if (hook) await h.ev(`window.__recordPeekFor(${JSON.stringify(RECORD_ID)}, { detail: ${JSON.stringify(DETAIL)} })`);
    const ready = hook && (await polishWaitFor(h, `document.querySelector('${BAND} [data-jarvis-peek-runs-loading]') != null`, 6000));
    await polishNap(500);

    // 4. the runs read landing: the table's height follows the skeleton down to the absence line, which fades in
    const TABLE = `document.querySelector('${BAND} [data-view-swap]')?.parentElement?.parentElement`;
    const before = await h.ev(`Math.round(${TABLE}?.getBoundingClientRect().height ?? 0)`);
    await h.ev(watch("runs", `(n) => n.matches('${BAND} [data-view-swap="absent"]') ? n : null`));
    await releaseRpc(h, "ResolveFocusScopeCommand");
    const midHeight = await lookEval(h, `
        const S = await mod("app/view/jarvis/jarvissubjectstore.ts");
        await S.reloadRecordScope(${JSON.stringify(RECORD_ID)}).catch(() => {});
        await nap(90);
        return Math.round(${TABLE}?.getBoundingClientRect().height ?? 0);
    `).catch((e) => String(e?.message ?? e));
    await polishNap(700);
    const runs = await h.ev(seen("runs"));
    const after = await h.ev(`(() => {
        const swap = document.querySelector('${BAND} [data-view-swap]');
        return {
            swap: swap?.dataset.viewSwap ?? null,
            opacity: swap ? getComputedStyle(swap).opacity : null,
            height: Math.round(${TABLE}?.getBoundingClientRect().height ?? 0),
        };
    })()`);
    rec(
        "4. the runs read landing shrinks the table from the skeleton to the absence line and fades that line in",
        ready &&
            fadedIn(runs[0], after.opacity) &&
            after.swap === "absent" &&
            before > after.height &&
            typeof midHeight === "number" &&
            midHeight < before &&
            midHeight > after.height,
        { ready, before, midHeight, after, runs }
    );

    // 5. Show the full objective: the clamp lifts and the body's height grows to the whole text over the macro
    const BODY_BOX = `document.querySelector('${BAND} [data-jarvis-peek-body]')?.parentElement?.parentElement`;
    const clamped = await h.ev(`Math.round(${BODY_BOX}?.getBoundingClientRect().height ?? 0)`);
    const grow = await h.ev(`(async () => {
        document.querySelector('${BAND} [data-jarvis-peek-body-toggle]')?.click();
        await new Promise((r) => setTimeout(r, 100));
        const mid = Math.round(${BODY_BOX}?.getBoundingClientRect().height ?? 0);
        await new Promise((r) => setTimeout(r, 600));
        return { mid, full: Math.round(${BODY_BOX}?.getBoundingClientRect().height ?? 0) };
    })()`);
    rec(
        "5. showing the full objective grows its height from the clamp to the whole text, passing through between",
        clamped > 0 && grow.full > clamped && grow.mid > clamped && grow.mid < grow.full,
        { clamped, grow }
    );

    // 6. the decisions disclosure reveals from transparent, and on close fades while still attached, then leaves
    const PANE = `document.querySelector('${BAND} [data-jarvis-peek-decision-log]')?.parentElement`;
    await h.ev(watch("log", `(n) => n.closest?.('[data-workspace-pane]') && n.querySelector(':scope > [data-jarvis-peek-decision-log]') ? n : null`));
    await h.ev(`document.querySelector('${BAND} [data-jarvis-peek-decisions]')?.click()`);
    await polishNap(600);
    const opened = await h.ev(seen("log"));
    const openOpacity = await h.ev(`(() => { const p = ${PANE}; return p ? getComputedStyle(p).opacity : null; })()`);
    await h.shot("cdp-shots/motion-brief-decisions.png");
    const closed = await h.ev(`(async () => {
        const pane = ${PANE};
        document.querySelector('${BAND} [data-jarvis-peek-decisions]')?.click();
        await new Promise((r) => setTimeout(r, 100));
        const mid = { attached: pane?.isConnected ?? false, opacity: pane ? Number(getComputedStyle(pane).opacity) : null };
        await new Promise((r) => setTimeout(r, 600));
        return { mid, goneAfter: pane != null && !pane.isConnected };
    })()`);
    rec(
        "6. the decisions log reveals from opacity 0 to 1, and closing fades it out attached before removing it",
        fadedIn(opened[0], openOpacity) &&
            closed.mid.attached &&
            closed.mid.opacity > 0 &&
            closed.mid.opacity < 1 &&
            closed.goneAfter,
        { opened, openOpacity, closed }
    );

    // 6b-6d. the open log's own moments, on the record's cached detail rewritten in place, since no RPC rewrites a
    // decision's status on demand
    await h.ev(`document.querySelector('${BAND} [data-jarvis-peek-decisions]')?.click()`);
    await polishWaitFor(h, `!!document.querySelector('${BAND} [data-jarvis-decision-add]')`, 3000);
    await polishNap(600);
    const card = (id) => `document.querySelector('${BAND} [data-jarvis-decision="${id}"]')?.parentElement`;
    await h.ev(watch("decision", `(n) => n.firstElementChild?.matches('[data-jarvis-decision]') && n.closest('[data-workspace-pane] [data-jarvis-peek-record]') ? n : null`));
    await setDecisions(h, [...DETAIL.decisions, DECISION(4)]);
    await polishNap(700);
    const entered = await h.ev(seen("decision"));
    const enteredSettled = await h.ev(settledOpacity(card(DECISION(4).id)));
    rec(
        "6b. a decision logged while the log is open enters as a card from opacity 0, and only that one",
        entered.length === 1 && fadedIn(entered[0], enteredSettled),
        { entered, enteredSettled }
    );

    await h.ev(watch("superseded", `(n) => n.matches('[data-crossfade="superseded"]') && n.closest('[data-workspace-pane] [data-jarvis-peek-record]') ? n : null`));
    await setDecisions(h, [{ ...DECISION(1), status: "superseded" }, DECISION(2), DECISION(3), DECISION(4)]);
    await polishNap(700);
    const label = await h.ev(seen("superseded"));
    const chip = `document.querySelector('${BAND} [data-jarvis-decision="${DECISION(1).id}"] [data-crossfade="superseded"]')`;
    const labelSettled = await h.ev(settledOpacity(chip));
    const labelText = await h.ev(`(${chip}?.textContent ?? '').trim()`);
    rec(
        "6c. a decision superseded while open cross-fades its status label in",
        label.length > 0 && Number(label[0].opacity) < 1 && labelSettled === "1" && labelText === "superseded",
        { label, labelSettled, labelText }
    );

    const FORM_PANE = `document.querySelector('${BAND} [data-jarvis-decision-form]')?.parentElement`;
    await h.ev(watch("form", `(n) => n.firstElementChild?.matches('[data-jarvis-decision-form]') ? n : null`));
    await h.ev(`document.querySelector('${BAND} [data-jarvis-decision-add]')?.click()`);
    await polishNap(700);
    const formIn = await h.ev(seen("form"));
    const formSettled = await h.ev(settledOpacity(FORM_PANE));
    const formOut = await h.ev(`(async () => {
        const pane = ${FORM_PANE};
        [...(pane?.querySelectorAll('button') ?? [])].find((b) => b.textContent.trim() === 'Cancel')?.click();
        await new Promise((r) => setTimeout(r, 60));
        const mid = { attached: pane?.isConnected ?? false, opacity: pane ? Number(getComputedStyle(pane).opacity) : null };
        await new Promise((r) => setTimeout(r, 700));
        return { mid, goneAfter: pane != null && !pane.isConnected, addBack: document.querySelector('${BAND} [data-jarvis-decision-add]') != null };
    })()`);
    rec(
        "6d. + Add decision grows the form in from opacity 0, and Cancel folds it away mid-fade",
        fadedIn(formIn[0], formSettled) &&
            formOut.mid.attached &&
            formOut.mid.opacity > 0 &&
            formOut.mid.opacity < 1 &&
            formOut.goneAfter &&
            formOut.addBack,
        { formIn, formSettled, formOut }
    );
    await setDecisions(h, DETAIL.decisions);
    await h.ev(`document.querySelector('${BAND} [data-jarvis-peek-decisions]')?.click()`);
    await polishNap(600);

    // 7. a terminal pick's confirm arrives washed once, so it reads as the answer to the click
    const flash = await h.ev(`(async () => {
        document.querySelector('${BAND} [data-jarvis-peek-status="archived"]')?.click();
        await new Promise((r) => setTimeout(r, 120));
        const c = document.querySelector('${BAND} [data-jarvis-peek-confirm]');
        const during = c ? getComputedStyle(c).animationName : null;
        await new Promise((r) => setTimeout(r, 1500));
        return { during, after: c ? getComputedStyle(c).animationName : null, still: c?.isConnected ?? false };
    })()`);
    rec(
        "7. the inline confirm arrives with the change-flash wash, which ends after its hold",
        flash.during === "changeFlash" && flash.after === "none" && flash.still,
        flash
    );
    await h.ev(
        `[...(document.querySelector('${BAND} [data-jarvis-peek-confirm]')?.querySelectorAll('button') ?? [])].find((b) => b.textContent.trim() === 'Cancel')?.click()`
    );
    await hubRest(h);
    await polishWaitFor(h, `!document.querySelector('${BAND}')`, 3000);
}

// 7b. the run report's raw markdown, mounted over the page: it fades in where the structured face was
async function reportStep(h, rec) {
    const report = await lookEval(h, `
        unmountAll();
        const host = await mount("app/view/jarvis/runreportview.tsx", "RunReportView", { model: null, run: { report: ${JSON.stringify(REPORT)} } }, { style: "width:720px;max-height:80vh;overflow:auto;" });
        await until(() => host.querySelector('[data-jarvis-run-report-face="structured"]') != null, 4000);
        const faces = [];
        let on = true;
        const tick = () => {
            faces.push(host.querySelectorAll("[data-jarvis-run-report-face]").length);
            if (on) requestAnimationFrame(tick);
        };
        requestAnimationFrame(tick);
        let first = null;
        const obs = new MutationObserver((muts) => {
            for (const m of muts) for (const n of m.addedNodes) {
                if (first == null && n instanceof Element && n.matches('[data-jarvis-run-report-face="raw"]')) first = getComputedStyle(n).opacity;
            }
        });
        obs.observe(host, { childList: true, subtree: true });
        button(host, /^raw markdown$/)?.click();
        await nap(700);
        obs.disconnect();
        on = false;
        const raw = host.querySelector('[data-jarvis-run-report-face="raw"]');
        const out = { first, settled: raw ? getComputedStyle(raw).opacity : null, most: Math.max(...faces), pre: raw?.querySelector("pre") != null };
        unmountAll();
        return out;
    `);
    rec(
        "7b. the report's raw markdown fades in where the structured face was, the two never on screen together",
        fadedIn({ opacity: report.first }, report.settled) && report.pre && report.most === 1,
        report
    );
}

// the arranged run's Runs row, found by the line its RunRowView draws
const RUN_ROW = (runId) => `[...document.querySelectorAll('[data-jarvis-brief-region="sessions"] [data-jarvis-brief-row="session"]')].find((r) => {
    const k = Object.keys(r).find((k) => k.startsWith("__reactFiber$"));
    for (let f = k ? r[k] : null; f; f = f.return) if (f.memoizedProps?.line?.runOid) return f.memoizedProps.line.runOid === ${JSON.stringify(runId)};
    return false;
})`;
const ASKER_ID = "fx-motion-brief-asker";
const FX_EFFORT = "fx-motion-brief-effort";
const FX_EFFORT_TITLE = "verify motion-brief initiative";
// page-side lib for the run row steps: the run's cached wave object and a writer that patches it in place
const RUN_LIB = (runId) => `
    const { globalStore } = await mod("app/store/jotaiStore.ts");
    const WOS = await mod("app/store/wos.ts");
    const ref = WOS.makeORef("run", ${JSON.stringify(runId)});
    const patch = (fn) => WOS.setObjectValue(fn(WOS.getObjectValue(ref)));
    const row = () => ${RUN_ROW(runId)};
    const btn = (re) => [...(row()?.querySelectorAll("button") ?? [])].find((b) => re.test((b.textContent || "").trim()));
    // every frame until the button leaves or the time runs out: whether it was attached part way through its fade
    const sampleExit = async (el, ms) => {
        const out = [];
        const end = performance.now() + ms;
        while (performance.now() < end && el?.isConnected) {
            out.push(Number(getComputedStyle(el).opacity));
            await new Promise((r) => requestAnimationFrame(r));
        }
        return { mid: out.some((o) => o > 0 && o < 1), samples: out.length, goneAfter: el != null && !el.isConnected };
    };
`;

async function runRowSteps(h, rec, ctx) {
    if (ctx.arrangeError != null || ctx.runId == null) {
        rec("8. a run row's Stop fades out and back in", false, ctx.arrangeError ?? "arrange made no run");
        return;
    }
    // the arranged run is live data: the fixture behindSteps picked would hide it
    await lookEval(h, `
        const { briefingFixtureAtom, refreshBriefing } = await mod("app/view/jarvis/briefingstore.ts");
        (await mod("app/store/jotaiStore.ts")).globalStore.set(briefingFixtureAtom, null);
        refreshBriefing();
    `);
    const found = await polishWaitFor(h, `${RUN_ROW(ctx.runId)}?.querySelector('button[title="Stop this session"]') != null`, 20000);
    await h.ev(`${RUN_ROW(ctx.runId)}?.scrollIntoView({ block: "center" })`);
    await polishNap(600);

    // 8. the run ending takes Stop out with a fade, attached part way; the run back in planning fades it in from 0
    const stopOut = await lookEval(h, `${RUN_LIB(ctx.runId)}
        const stop = btn(/^Stop$/);
        patch((r) => ({ ...r, status: "cancelled" }));
        return await sampleExit(stop, 800);
    `);
    await h.ev(watch("stop", `(n) => n.matches?.('button[title="Stop this session"]') && ${RUN_ROW(ctx.runId)}?.contains(n) ? n : null`));
    await lookEval(h, `${RUN_LIB(ctx.runId)} patch((r) => ({ ...r, status: "planning" }));`);
    await polishNap(500);
    const stopAdds = await h.ev(seen("stop"));
    const stopSettled = await h.ev(settledOpacity(`${RUN_ROW(ctx.runId)}?.querySelector('button[title="Stop this session"]')`));
    rec(
        "8. a run ending fades its Stop out while still attached, then removes it; back in planning, Stop fades in from 0",
        found && stopOut.mid && stopOut.goneAfter && fadedIn(stopAdds[0], stopSettled),
        { found, stopOut, stopAdds, stopSettled }
    );

    // 9. the run's worker starting to ask brings Answer in from 0; the ask answered fades it out attached, then removes it
    const asker = (state) => ({
        id: ASKER_ID,
        name: "motion-brief asker",
        task: "the arranged run's worker",
        project: "verify-motion-brief",
        agent: "claude",
        model: "sonnet",
        state,
        runId: ctx.runId,
        blockId: "fx-blk-motion-brief-asker",
    });
    await h.ev(watch("answer", `(n) => n.matches?.('button') && n.textContent.trim() === 'Answer' && ${RUN_ROW(ctx.runId)}?.contains(n) ? n : null`));
    await lookEval(h, `${RUN_LIB(ctx.runId)}
        patch((r) => ({ ...r, phases: (r.phases?.length ? r.phases : [{}]).map((p, i) => (i === 0 ? { ...p, workerorefs: ["tab:${ASKER_ID}"] } : p)) }));
    `);
    await setPageRoster(h, [asker("asking")]);
    await polishNap(500);
    const answerAdds = await h.ev(seen("answer"));
    const answerSettled = await h.ev(
        settledOpacity(`[...(${RUN_ROW(ctx.runId)}?.querySelectorAll("button") ?? [])].find((b) => b.textContent.trim() === "Answer")`)
    );
    await h.shot("cdp-shots/motion-brief-run-answer.png");
    const answerOut = await lookEval(h, `${RUN_LIB(ctx.runId)}
        const answer = btn(/^Answer$/);
        const D = await mod("app/view/agents/devmock.ts");
        globalStore.set(D.devMockAgentsAtom, ${JSON.stringify([asker("working")])});
        return await sampleExit(answer, 800);
    `);
    rec(
        "9. the run's worker asking fades Answer in from 0; the ask ending fades it out while still attached, then removes it",
        fadedIn(answerAdds[0], answerSettled) && answerOut.mid && answerOut.goneAfter,
        { answerAdds, answerSettled, answerOut }
    );

    // 10. the run moving to another chunk washes its chunk label once, and the wash ends after its hold
    const flash = await lookEval(h, `${RUN_LIB(ctx.runId)}
        const { briefEffortIndexAtom } = await mod("app/view/jarvis/jarvisstore.ts");
        // the Brief republishes the index whenever its projection recomputes (any roster or snapshot change), so the
        // fixture effort is put back each time it is dropped, until restoreRunRow stops it
        const entry = { oref: "effort:${FX_EFFORT}", title: ${JSON.stringify(FX_EFFORT_TITLE)}, chunkStages: {}, ticket: "" };
        const hold = () => {
            const cur = globalStore.get(briefEffortIndexAtom);
            if (cur.get(${JSON.stringify(FX_EFFORT)}) !== entry) globalStore.set(briefEffortIndexAtom, new Map(cur).set(${JSON.stringify(FX_EFFORT)}, entry));
        };
        window.__motionBriefIndexHold?.();
        window.__motionBriefIndexHold = globalStore.sub(briefEffortIndexAtom, hold);
        hold();
        patch((r) => ({ ...r, effortref: { effortoid: ${JSON.stringify(FX_EFFORT)}, chunklabel: "mb-a" } }));
        const chunk = () => row()?.querySelector("button[data-jarvis-run-chunk]");
        // the hold the wash lasts, read from the token module so the step follows it
        const { CHANGE_FLASH_MS } = await mod("app/element/motiontokens.ts");
        await until(() => chunk() != null, 3000);
        // waits, not naps: under a Final's load a late render or a late wash timer outlasts a fixed nap. Each
        // records how long it took, so a failure says which one ran out
        const anim = () => (chunk() ? getComputedStyle(chunk()).animationName : null);
        const since = (t) => Math.round(performance.now() - t);
        const WASH_WAIT_MS = CHANGE_FLASH_MS + 3000;
        // the link itself is a change; let its wash end so the move is the one measured
        const linked = performance.now();
        // its wash class lands a render after the label does: seen first, so "none" is its end and not its start
        await until(() => anim() === "changeFlash", 1000);
        await until(() => anim() === "none", WASH_WAIT_MS);
        const before = { text: flat(chunk()), animation: anim(), waited: since(linked) };
        const moved = performance.now();
        patch((r) => ({ ...r, effortref: { effortoid: ${JSON.stringify(FX_EFFORT)}, chunklabel: "mb-b" } }));
        await until(() => flat(chunk()) === "mb-b", 3000);
        const relabelled = since(moved);
        // the wash class lands in the render after the relabel, from useChangeFlash's effect
        await until(() => anim() === "changeFlash", 1000);
        const during = { text: flat(chunk()), animation: anim(), relabelled, washed: since(moved) };
        await until(() => anim() === "none", WASH_WAIT_MS);
        return { before, during, after: anim(), ended: since(moved) };
    `);
    await h.shot("cdp-shots/motion-brief-run-chunk.png");
    rec(
        "10. the run moving from one chunk to another washes the chunk label with changeFlash, then the wash ends",
        flash.before.animation === "none" &&
            flash.before.text === "mb-a" &&
            flash.during.text === "mb-b" &&
            flash.during.animation === "changeFlash" &&
            flash.after === "none",
        flash
    );
    await restoreRunRow(h, ctx);
}

// the run's wave object back from the server, the roster back to live, the brief's effort index without the fixture
async function restoreRunRow(h, ctx) {
    if (ctx.runId == null) return;
    await lookEval(h, `
        const { globalStore } = await mod("app/store/jotaiStore.ts");
        const WOS = await mod("app/store/wos.ts");
        const D = await mod("app/view/agents/devmock.ts");
        const { briefEffortIndexAtom } = await mod("app/view/jarvis/jarvisstore.ts");
        window.__motionBriefIndexHold?.();
        delete window.__motionBriefIndexHold;
        globalStore.set(D.devMockAgentsAtom, null);
        const index = new Map(globalStore.get(briefEffortIndexAtom));
        if (index.delete(${JSON.stringify(FX_EFFORT)})) globalStore.set(briefEffortIndexAtom, index);
        await WOS.reloadWaveObject(WOS.makeORef("run", ${JSON.stringify(ctx.runId)}));
    `);
}

async function launcherSteps(h, rec, ctx) {
    if (ctx.arrangeError != null || ctx.channelId == null) {
        rec("11. the project's launcher opens as a tab in Hub's pane", false, ctx.arrangeError ?? "arrange made no project");
        return;
    }
    // the router opens a project with a run on that run, so the launcher tab is opened directly
    await lookEval(h, `
        const { openHubTab } = await mod("app/view/jarvis/jarvisstore.ts");
        openHubTab({ kind: "launcher", channelId: ${JSON.stringify(ctx.channelId)} });
    `);
    const onLauncher = await polishWaitFor(h, `document.querySelector('${LAUNCHER} [data-jarvis-launch-goal]') != null`, 8000);
    await polishNap(500);
    rec("11. the project's launcher opens as a tab in Hub's pane", onLauncher, { onLauncher });
    await h.shot("cdp-shots/motion-brief-launcher.png");

    // 12. a refused launch: the error strip reveals and the line nudges once, then rests
    await lookEval(h, `
        const { globalStore } = await mod("app/store/jotaiStore.ts");
        const C = await mod("app/view/agents/runconfigstore.ts");
        globalStore.set(C.routeTouchedAtom, true);
        globalStore.set(C.runRouteAtom, { runtime: "claude" });
    `);
    await h.ev(setInputExpr(`document.querySelector('${LAUNCHER} [data-jarvis-launch-goal]')`, "verify motion-brief: refused"));
    await failRpc(h, "CreateRunCommand", LAUNCH_ERROR);
    const RUN_BTN = `document.querySelector('${LAUNCHER} [data-jarvis-launch-goal]')?.nextElementSibling`;
    await h.ev(watch("error", `(n) => n.closest?.('[data-workspace-launcher]') && n.querySelector('[data-jarvis-brief-sheet-state="error"]') ? n : null`));
    const nudge = await h.ev(`(async () => {
        const btn = ${RUN_BTN};
        const disabled = btn?.disabled ?? null;
        btn?.click();
        const samples = [];
        for (let i = 0; i < 10; i++) {
            await new Promise((r) => setTimeout(r, 30));
            const p = document.querySelector('${LAUNCHER} [data-jarvis-brief-sheet-state="error"]');
            if (p) samples.push(getComputedStyle(p).transform);
        }
        return { disabled, samples };
    })()`);
    await polishNap(500);
    const errorAdds = await h.ev(seen("error"));
    const rest = await h.ev(`(() => {
        const p = document.querySelector('${LAUNCHER} [data-jarvis-brief-sheet-state="error"]');
        return {
            text: (p?.textContent || '').trim(),
            transform: p ? getComputedStyle(p).transform : null,
            strip: p ? getComputedStyle(p.parentElement).opacity : null,
            button: (${RUN_BTN}?.textContent || '').trim(),
        };
    })()`);
    await releaseRpc(h, "CreateRunCommand");
    rec(
        "12. a refused launch reveals the error strip from 0 and nudges the line along x once, then it rests",
        nudge.disabled === false &&
            fadedIn(errorAdds[0], rest.strip) &&
            nudge.samples.some((t) => !NO_TRANSFORM(t)) &&
            rest.text.includes(LAUNCH_ERROR) &&
            NO_TRANSFORM(rest.transform) &&
            rest.button === "Run ⏎",
        { nudge, errorAdds, rest }
    );
    await h.shot("cdp-shots/motion-brief-launch-error.png");

    // 13. a retry: Run cross-fades to Starting..., and the old error strip collapses attached before it leaves
    await holdRpc(h, "CreateRunCommand");
    await h.ev(watch("starting", `(n) => n.matches('[data-crossfade="starting"]') ? n : null`));
    const retry = await h.ev(`(async () => {
        const strip = document.querySelector('${LAUNCHER} [data-jarvis-brief-sheet-state="error"]')?.parentElement;
        ${RUN_BTN}?.click();
        await new Promise((r) => setTimeout(r, 60));
        const mid = { attached: strip?.isConnected ?? false, opacity: strip ? Number(getComputedStyle(strip).opacity) : null };
        await new Promise((r) => setTimeout(r, 500));
        const label = document.querySelector('[data-crossfade="starting"]');
        return {
            mid,
            goneAfter: strip != null && !strip.isConnected,
            button: (${RUN_BTN}?.textContent || '').trim(),
            label: label ? getComputedStyle(label).opacity : null,
        };
    })()`);
    const starting = await h.ev(seen("starting"));
    rec(
        "13. a retry cross-fades Run to Starting… and collapses the old error while it is still attached",
        fadedIn(starting[0], retry.label) &&
            retry.button === "Starting…" &&
            retry.mid.attached &&
            retry.mid.opacity > 0 &&
            retry.mid.opacity < 1 &&
            retry.goneAfter,
        { starting, retry }
    );
    await releaseRpc(h, "CreateRunCommand");
}

export const motionBrief = {
    name: "motion-brief",
    surface: "jarvis",
    async arrange(h) {
        return briefPeek.arrange(h);
    },
    async assert(h, ctx) {
        const steps = [];
        const rec = (step, ok, detail) => steps.push({ step, ok, detail: JSON.stringify(detail) });
        await h.goto("jarvis");
        await polishNap(700);
        await behindSteps(h, rec);
        await peekSteps(h, rec);
        await reportStep(h, rec);
        await runRowSteps(h, rec, ctx);
        await launcherSteps(h, rec, ctx);
        return steps;
    },
    async teardown(h, ctx) {
        const step = async (what, fn) => {
            try {
                await fn();
            } catch (e) {
                console.error(`motion-brief teardown: ${what} failed: ${e?.message ?? e}`);
            }
        };
        await step("reset the media emulation", () => h.cdp("Emulation.setEmulatedMedia", { features: [] }));
        await step("release the launch", () => releaseRpc(h, "CreateRunCommand"));
        await step("put the run row back", () => restoreRunRow(h, ctx));
        await step("close Hub's tabs", () => hubRest(h));
        await step("return the brief to its normal fixture", () =>
            h.ev(`document.querySelector('[data-briefing-fixture="normal"]')?.click()`)
        );
        await briefPeek.teardown(h, ctx);
    },
};
