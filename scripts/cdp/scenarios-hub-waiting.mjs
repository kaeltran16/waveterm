// hub-waiting: the Waiting tray under the toolbar's chip (board HubWaitingOpen of the Hub polish plan,
// docs/superpowers/plans/2026-12-03-hub-polish.md), on the "hub" fixture. Its unlisted blocked run is pointed at a run
// the arrange makes, so the tray's Open has a run to land on.
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
    arrangeStoppedRun,
    cancelStoppedRun,
    leaveHub,
    leaveStoppedHub,
    openHub,
    readAnswerLanding,
    showStoppedHub,
} from "./scenarios-hub-shared.mjs";
import {
    arrangeFixtureRun,
    closeWaitingTray,
    holdRpc,
    HUB_RUN,
    hubRest,
    lookEval,
    openWaitingTray,
    recordMutates,
    releaseRpc,
    REPLY_LIB,
    setInputExpr,
    takeMutates,
    teardownFixtureRun,
} from "./scenarios-shared.mjs";

const MIN_WIDTH = 1384;
const MIN_UNVERIFIED = 4;

// what the hub fixture has waiting: ten queue rows and the blocked run the server does not list
const WAITING = 11;
const STATS = "1 ask · 4 unverified · 1 check-in · 1 review · 2 blocked runs · 2 blocked chunks · oldest 3d";
const GROUPS = [
    "Asks1",
    "Unverified4Acknowledge 4",
    "Check-ins1",
    "Reviews1",
    "Blocked runs2",
    "Blocked chunks2",
];
const QUESTION = "Keep the old chart API while the new store fills?";
const ACKED = "Cockpit thumbs flake";
const PARKED = "Install on the DEV box";
const PARKED_NEEDS = "needs a person: install on the DEV box";
const FILTER = "opal";
const FILTER_INPUT = `document.querySelector("[data-jarvis-brief-filter]")`;
const ABSENT = "Nothing is waiting on you. The next gate or ask arrives here.";

const TRAY_LIB = `
    const { globalStore } = await mod("app/store/jotaiStore.ts");
    const { briefingFixtureAtom } = await mod("app/view/jarvis/briefingstore.ts");
    const { BRIEFING_FIXTURES, HUB_FIXTURE } = await mod("app/view/jarvis/briefingfixtures.ts");
    const chip = () => document.querySelector('[data-jarvis-brief-band="waiting"]');
    const trayEl = () => document.querySelector("[data-jarvis-waiting-tray]");
    const rows = () => [...(trayEl()?.querySelectorAll('[data-jarvis-brief-row="queue"]') ?? [])];
    const row = (text) => rows().find((r) => flat(r).includes(text));
    const part = (r, name) => flat(r?.querySelector("[data-jarvis-queue-" + name + "]"));
    const press = async (key, code) => {
        document.body.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, cancelable: true, key, code }));
        await nap(120);
    };
    const pressOutside = () =>
        document.querySelector("[data-jarvis-brief-scroll]").dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
`;

// the fixture over the arranged run, the project its path title lies under, and that run's open question
const seed = (h, runId) =>
    lookEval(h, `${TRAY_LIB}
        const { atoms } = await mod("app/store/global-atoms.ts");
        const { childAsksAtom } = await mod("app/view/agents/childaskstore.ts");
        const hub = BRIEFING_FIXTURES.hub;
        BRIEFING_FIXTURES.hubWaiting = {
            ...hub,
            load: JSON.parse(JSON.stringify(hub.load).replaceAll(HUB_FIXTURE.blockedRuns.unlisted, ${JSON.stringify(runId)})),
        };
        window.__hubWaitingCfg ??= globalStore.get(atoms.fullConfigAtom);
        globalStore.set(atoms.fullConfigAtom, {
            ...window.__hubWaitingCfg,
            projects: { waveterm: { path: HUB_FIXTURE.pathTitleRoot } },
        });
        const ask = (taskid, ts, question) => ({ taskid, ts, owner: "user", blockoref: "", questions: [{ question }] });
        globalStore.set(childAsksAtom, (prev) => ({
            ...prev,
            [${JSON.stringify(runId)}]: [ask("t-2", 2, "a later question"), ask("t-1", 1, ${JSON.stringify(QUESTION)})],
        }));
        globalStore.set(briefingFixtureAtom, "hubWaiting");
        await nap(500);
    `);

const unseed = (h) =>
    lookEval(h, `${TRAY_LIB}
        const { atoms } = await mod("app/store/global-atoms.ts");
        if (window.__hubWaitingCfg !== undefined) globalStore.set(atoms.fullConfigAtom, window.__hubWaitingCfg);
        delete window.__hubWaitingCfg;
        // the acknowledged row is hidden for as long as the page lives
        globalStore.set((await mod("app/view/jarvis/briefundo.ts")).settledChunksAtom, new Map());
        globalStore.set((await mod("app/view/jarvis/chunkunblockstore.ts")).unblockFieldsAtom, new Map());
        globalStore.set((await mod("app/view/jarvis/effortstore.ts")).effortDetailAtom, (prev) => {
            const next = new Map(prev);
            next.delete("effort:" + HUB_FIXTURE.autoOid);
            return next;
        });
        globalStore.set(briefingFixtureAtom, null);
        delete BRIEFING_FIXTURES.hubWaiting;
        delete BRIEFING_FIXTURES.hubWaitingUnlisted;
    `);

async function openStep(h) {
    const closed = await lookEval(h, `${TRAY_LIB}
        return { chip: flat(chip()), expanded: chip()?.getAttribute("aria-expanded"), tray: trayEl() != null };
    `);
    await openWaitingTray(h);
    const open = await lookEval(h, `${TRAY_LIB}
        const c = chip().getBoundingClientRect();
        // the popover is the tray's parent: its border counts in the board's 760px
        const t = trayEl()?.parentElement.getBoundingClientRect();
        const unverified = rows().filter((r) => part(r, "kind") === "unverified");
        const conductor = row(${JSON.stringify(PARKED)});
        return {
            expanded: chip().getAttribute("aria-expanded"),
            width: Math.round(t?.width ?? 0),
            under: t != null && Math.abs(t.left - c.left) < 1 && t.top > c.bottom && t.top - c.bottom < 16,
            inWindow: t != null && t.right <= window.innerWidth && t.bottom <= window.innerHeight,
            head: flat(trayEl()?.querySelector("[data-jarvis-waiting-head]")),
            groups: [...(trayEl()?.querySelectorAll("[data-jarvis-waiting-group]") ?? [])].map(flat),
            rows: rows().length,
            reasons: unverified.map((r) => part(r, "reason")),
            pathTitle: unverified.map((r) => part(r, "title")).find((t) => t.includes(HUB_FIXTURE.pathTitleRest)) ?? "",
            root: HUB_FIXTURE.pathTitleRoot,
            rest: HUB_FIXTURE.pathTitleRest,
            conductor: {
                mark: conductor?.querySelector("[data-jarvis-queue-conductor]") != null,
                where: part(conductor, "where"),
                auto: HUB_FIXTURE.auto,
            },
            plainMark: row("Backfill statusts on old runs")?.querySelector("[data-jarvis-queue-conductor]") != null,
            question: part(row("Port the usage charts"), "reason"),
        };
    `);
    await h.shot("cdp-shots/hub-waiting-2-open.png");
    await h.ev(`[...document.querySelectorAll('[data-jarvis-waiting-tray] [data-jarvis-brief-row]')].pop()?.scrollIntoView({ block: "end" })`);
    await h.shot("cdp-shots/hub-waiting-3-blocked.png");
    // the server lists the other blocked run, so it says the server's reason; unlisted, it has no open ask and no line
    const unlisted = await lookEval(h, `${TRAY_LIB}
        const fx = BRIEFING_FIXTURES.hubWaiting;
        BRIEFING_FIXTURES.hubWaitingUnlisted = { ...fx, attention: fx.attention.filter((a) => a.kind !== "dag-blocked") };
        globalStore.set(briefingFixtureAtom, "hubWaitingUnlisted");
        await until(() => part(row("Opal backoff rerun"), "reason") === "", 3000);
        await nap(500);
        const out = {
            asked: part(row("Port the usage charts"), "reason"),
            other: part(row("Opal backoff rerun"), "reason"),
            where: part(row("Opal backoff rerun"), "where"),
            chip: flat(chip()),
        };
        globalStore.set(briefingFixtureAtom, "hubWaiting");
        await until(() => part(row("3 consecutive failures"), "reason") !== "", 3000);
        return out;
    `);
    return {
        step: "HubWaitingOpen",
        ok:
            closed.chip === `${WAITING} waiting` &&
            closed.expanded === "false" &&
            !closed.tray &&
            open.expanded === "true" &&
            open.width === 760 &&
            open.under &&
            open.inWindow &&
            open.head === `Waiting on you${WAITING}${STATS}` &&
            JSON.stringify(open.groups) === JSON.stringify(GROUPS) &&
            open.rows === WAITING &&
            open.reasons.length === MIN_UNVERIFIED &&
            open.reasons.every((r) => r !== "" && !/^Not verified|Once read/.test(r)) &&
            open.pathTitle.endsWith(` ${open.rest}`) &&
            !open.pathTitle.includes(open.root) &&
            open.conductor.mark &&
            open.conductor.where.startsWith(open.conductor.auto) &&
            open.conductor.where.includes("latest 2h · the installer needs the signing key") &&
            !open.plainMark &&
            open.question === QUESTION &&
            unlisted.asked === QUESTION &&
            unlisted.other === "" &&
            unlisted.where.startsWith("orchestrator · ") &&
            unlisted.chip === `${WAITING} waiting`,
        detail: JSON.stringify({ closed, open, unlisted }),
    };
}

async function actStep(h) {
    await holdRpc(h, "AckRunCommand");
    const acked = await lookEval(h, `${TRAY_LIB}
        row(${JSON.stringify(ACKED)})?.querySelector('[data-jarvis-queue-act="ack-run"]')?.click();
        const gone = await until(() => row(${JSON.stringify(ACKED)}) == null, 2000);
        await nap(400);
        return { gone, open: trayEl() != null, chip: flat(chip()), rows: rows().length };
    `);
    await releaseRpc(h, "AckRunCommand");
    await h.shot("cdp-shots/hub-waiting-4-acknowledged.png");
    // j past the last row and k back: the cursor sits in the tray at every press
    const nav = await lookEval(h, `${TRAY_LIB}
        const at = () => {
            const all = [...document.querySelectorAll('[data-jarvis-brief-cursor="true"]')];
            return all.length === 1 ? rows().indexOf(all[0]) : "cursors: " + all.length;
        };
        const walk = [at()];
        for (let i = 0; i < rows().length; i++) { await press("j", "KeyJ"); walk.push(at()); }
        for (let i = 0; i < 2; i++) { await press("k", "KeyK"); walk.push(at()); }
        return { total: rows().length, walk };
    `);
    await h.shot("cdp-shots/hub-waiting-5-cursor.png");
    const closes = await lookEval(h, `${TRAY_LIB}
        const gone = () => until(() => trayEl() == null, 2000);
        await press("Escape", "Escape");
        const escape = { gone: await gone(), onHub: document.querySelector('[data-jarvis-region="brief"]') != null };
        document.querySelector('[data-jarvis-behind="unverified"]')?.click();
        const fromLine = await until(() => trayEl() != null, 2000);
        await nap(500);
        // a press inside is not one outside
        trayEl().dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
        await nap(500);
        const inside = trayEl() != null;
        pressOutside();
        return { escape, fromLine, inside, outside: await gone() };
    `);
    await openWaitingTray(h);
    const opened = await lookEval(h, `${TRAY_LIB}
        row("Port the usage charts")?.querySelector('[data-jarvis-queue-act="open"]')?.click();
        const tab = await until(() => ${HUB_RUN} != null, 8000);
        return { tab, text: flat(${HUB_RUN}).slice(0, 200), gone: await until(() => trayEl() == null, 2000) };
    `);
    await h.shot("cdp-shots/hub-waiting-6-run-tab.png");
    await hubRest(h);
    await h.ev("new Promise((r) => setTimeout(r, 600))");
    const last = nav.total - 1;
    const walked = [...Array.from({ length: nav.total }, (_, i) => i), last, last - 1, last - 2];
    return {
        step: "tray acts",
        ok:
            acked.gone &&
            acked.open &&
            acked.chip === `${WAITING - 1} waiting` &&
            acked.rows === WAITING - 1 &&
            JSON.stringify(nav.walk) === JSON.stringify(walked) &&
            closes.escape.gone &&
            closes.escape.onHub &&
            closes.fromLine &&
            closes.inside &&
            closes.outside &&
            opened.tab &&
            opened.gone,
        detail: JSON.stringify({ acked, nav, closes, opened }),
    };
}

// Unblock on a chunk the conductor parked opens its initiative's tab on the answer field, typing straight into it, and
// writes nothing until that is sent. The fixture holds summaries only, so the initiative's full Effort is seeded.
async function unblockStep(h) {
    await lookEval(h, `${TRAY_LIB}
        const { effortDetailAtom } = await mod("app/view/jarvis/effortstore.ts");
        const summary = BRIEFING_FIXTURES.hub.load.snapshot.state.efforts.find((e) => e.oref === "effort:" + HUB_FIXTURE.autoOid);
        const chunks = summary.chunks.map((c) => ({
            label: c.label,
            status: c.status,
            updatedts: summary.updatedts,
            notes: c.blocked == null ? [] : [{ ts: c.blocked.since, text: "marked blocked · " + c.blocked.needs }, c.blocked.latest],
        }));
        globalStore.set(effortDetailAtom, (prev) => new Map(prev).set(summary.oref, {
            otype: "effort", oid: HUB_FIXTURE.autoOid, version: 1, meta: {}, title: summary.title, project: summary.project, status: "active",
            chunks, events: [], autonomy: summary.autonomy, createdts: summary.updatedts, updatedts: summary.updatedts,
        }));
    `);
    await recordMutates(h);
    await openWaitingTray(h);
    const got = await lookEval(h, `${TRAY_LIB} ${REPLY_LIB}
        row(${JSON.stringify(PARKED)})?.querySelector('[data-jarvis-queue-act="unblock-chunk"]')?.click();
        const card = () => document.querySelector('[data-hub-initiative="' + HUB_FIXTURE.autoOid + '"] [data-hub-initiative-parked]');
        const landed = await until(() => readReply(card()).focused, 8000);
        const trayGone = await until(() => trayEl() == null, 2000);
        await nap(600);
        return { landed, trayGone, chip: flat(chip()), ...readReply(card(), card()?.querySelector("[data-chunk-unblock-needs]")) };
    `);
    await h.shot("cdp-shots/hub-waiting-7-unblock.png");
    const writes = await takeMutates(h);
    await releaseRpc(h, "EffortMutateCommand");
    await lookEval(h, `${REPLY_LIB} const el = document.querySelector("[data-hub-initiative-parked]"); if (replyOf(el)) pressReply(el, "Escape");`);
    await hubRest(h);
    return {
        step: "a parked chunk's Unblock lands on its open answer field",
        ok:
            got.landed &&
            got.trayGone &&
            got.focused &&
            got.needs === PARKED_NEEDS &&
            got.needsAbove &&
            got.inside &&
            got.text === "" &&
            // nothing is settled until the answer goes out
            got.chip === `${WAITING - 1} waiting` &&
            writes.length === 0,
        detail: JSON.stringify({ got, writes }),
    };
}

async function filterStep(h) {
    const got = await lookEval(h, `${TRAY_LIB}
        const full = flat(chip());
        ${setInputExpr(FILTER_INPUT, FILTER)};
        await nap(600);
        const out = { full, openedByFilter: trayEl() != null };
        chip().click();
        await until(() => trayEl() != null, 2000);
        await nap(600);
        out.count = flat(trayEl().querySelector("[data-jarvis-waiting-count]"));
        out.rows = rows().map(flat);
        out.chip = flat(chip());
        return out;
    `);
    await h.shot("cdp-shots/hub-waiting-7-filtered.png");
    await closeWaitingTray(h);
    await h.ev(setInputExpr(FILTER_INPUT, ""));
    const n = got.rows.length;
    return {
        step: "tray filtered",
        ok:
            !got.openedByFilter &&
            n > 0 &&
            n < WAITING - 1 &&
            got.count === `${n} of ${WAITING - 1}` &&
            got.rows.every((r) => r.toLowerCase().includes(FILTER)) &&
            got.chip === got.full &&
            got.chip === `${WAITING - 1} waiting`,
        detail: JSON.stringify(got),
    };
}

async function allClearStep(h) {
    await lookEval(h, `${TRAY_LIB}
        globalStore.set(briefingFixtureAtom, "empty");
        await until(() => flat(chip()) === "all clear", 5000);
    `);
    await openWaitingTray(h);
    const got = await lookEval(h, `${TRAY_LIB}
        return { chip: flat(chip()), tray: flat(trayEl()), rows: rows().length };
    `);
    await h.shot("cdp-shots/hub-waiting-8-all-clear.png");
    await closeWaitingTray(h);
    return {
        step: "all clear",
        ok: got.chip === "all clear" && got.tray.includes(ABSENT) && got.rows === 0,
        detail: JSON.stringify(got),
    };
}

const STOPPED_HEAD = "2 stopped · 1 failed · 2 asks";

async function stoppedRunStep(h, ctx) {
    const fx = await showStoppedHub(h, ctx);
    await openWaitingTray(h);
    const got = await lookEval(h, `${TRAY_LIB}
        const fx = ${JSON.stringify(fx)};
        await until(() => trayEl()?.querySelectorAll("[data-way-back]").length >= 4, 4000);
        await nap(300);
        const read = (r) => ({
            kind: part(r, "kind"),
            title: part(r, "title"),
            reason: part(r, "reason"),
            where: part(r, "where"),
            buttons: [...(r?.querySelectorAll("button") ?? [])].map(flat),
        });
        const all = rows().map(read);
        const t = trayEl()?.parentElement.getBoundingClientRect();
        return {
            stats: flat(trayEl()?.querySelector("[data-jarvis-waiting-stats]")),
            groups: [...(trayEl()?.querySelectorAll("[data-jarvis-waiting-group]") ?? [])].map(flat),
            lead: all.filter((r) => r.where.includes(fx.leadDown.title)),
            worker: all.filter((r) => r.where.includes(fx.workerGone.title)),
            inside: [...(trayEl()?.querySelectorAll("[data-way-back]") ?? [])].every(
                (b) => b.getBoundingClientRect().right <= t.right
            ),
        };
    `);
    await h.shot("cdp-shots/hub-waiting-9-stopped.png");
    const [stopped, failed] = got.lead;
    return {
        step: "stopped run",
        ok:
            got.stats.startsWith(STOPPED_HEAD) &&
            JSON.stringify(got.groups) === JSON.stringify(["Stopped runs2", "Failed1", "Asks2"]) &&
            // its failed task stays beside it, and no second row says only that the run is blocked
            got.lead.length === 2 &&
            stopped.kind === "stopped" &&
            stopped.title === "lead exited" &&
            stopped.reason.startsWith("2 of 5 tasks done.") &&
            stopped.buttons.join() === "Relaunch lead,Cancel run" &&
            failed.buttons.join() === "Retry" &&
            got.worker.length === 1 &&
            got.worker[0].buttons.join() === "Resume,Cancel run" &&
            got.inside,
        detail: JSON.stringify(got),
    };
}

// the button, the row's own click and Enter each end on the question
async function answerStep(h) {
    const fx = await lookEval(h, `${TRAY_LIB} return (await mod("app/view/jarvis/briefingfixtures.ts")).HUB_STOPPED;`);
    const landed = {};
    const open = async (how, title, act) => {
        await h.goto("jarvis");
        await openWaitingTray(h);
        const label = await lookEval(h, `${TRAY_LIB}
            await until(() => row(${JSON.stringify(title)}) != null, 4000);
            const r = row(${JSON.stringify(title)});
            const label = flat(r?.querySelector("[data-jarvis-queue-act]"));
            ${act}
            return label;
        `);
        landed[how] = { label, ...(await readAnswerLanding(h, title)) };
        await h.shot(`cdp-shots/hub-waiting-10-answer-${how}.png`);
        await lookEval(h, `${TRAY_LIB}
            globalStore.set((await mod("app/view/agents/docreview.ts")).docReviewAtom, null);
            await nap(400);
        `);
    };
    await open("button", fx.review.title, `r?.querySelector("[data-jarvis-queue-act]")?.click();`);
    await open("row", fx.question.title, `r?.click();`);
    await open(
        "enter",
        fx.question.title,
        `for (let i = 0; i < rows().length && !r.matches('[data-jarvis-brief-cursor="true"]'); i++) await press("j", "KeyJ");
         await press("Enter", "Enter");`
    );
    const review = landed.button;
    const onQuestion = (l) =>
        l.label === "Answer" && !l.onHub && l.header && fx.askOptions.every((o) => l.options.some((t) => t.includes(o)));
    return {
        step: "answer from the tray",
        ok:
            review.label === "Answer" &&
            review.review.includes("The plan review failed twice") &&
            review.onHub &&
            !review.runTab &&
            onQuestion(landed.row) &&
            onQuestion(landed.enter),
        detail: JSON.stringify(landed),
    };
}

export const hubWaiting = {
    name: "hub-waiting",
    surface: "jarvis",
    async arrange(h) {
        const ctx = { cwd: mkdtempSync(join(tmpdir(), "verify-hub-waiting-")) };
        try {
            await arrangeFixtureRun(h, ctx, "hub-waiting", "hub-waiting lead");
            await arrangeStoppedRun(h, ctx, "hub-waiting");
        } catch (e) {
            ctx.arrangeError = String(e?.message ?? e);
        }
        return ctx;
    },
    async assert(h, ctx) {
        const steps = [];
        const f = await openHub(h);
        const queue = {
            unverified: f.unverified,
            reasonCopy: f.unverifiedReasonCopy,
            pathTitle: f.unverifiedPathTitle,
            ask: f.kinds.ask,
            blockedChunks: f.kinds["chunk-blocked"],
            conductorBlockedLatest: f.conductorBlockedLatest,
        };
        steps.push({
            step: "1. the Hub opens on the hub fixture at a board width and its queue holds unverified, ask and blocked rows",
            ok:
                ctx.arrangeError == null &&
                f.shown &&
                f.width >= MIN_WIDTH &&
                f.bar.includes("hub") &&
                queue.unverified >= MIN_UNVERIFIED &&
                queue.reasonCopy &&
                queue.pathTitle &&
                queue.ask >= 1 &&
                queue.blockedChunks >= 2 &&
                queue.conductorBlockedLatest,
            detail: ctx.arrangeError ?? JSON.stringify({ shown: f.shown, width: f.width, queue, kinds: f.kinds }),
        });
        await seed(h, ctx.runId);
        const regions = await h.ev(
            `[...document.querySelectorAll("[data-jarvis-brief-region]")].map((s) => s.dataset.jarvisBriefRegion)`
        );
        await h.shot("cdp-shots/hub-waiting-1.png");
        steps.push({
            step: "no Waiting section",
            ok: JSON.stringify(regions) === JSON.stringify(["initiatives", "sessions"]),
            detail: JSON.stringify(regions),
        });
        steps.push(await openStep(h));
        steps.push(await actStep(h));
        steps.push(await unblockStep(h));
        steps.push(await filterStep(h));
        steps.push(await allClearStep(h));
        steps.push(await stoppedRunStep(h, ctx));
        steps.push(await answerStep(h));
        return steps;
    },
    async teardown(h, ctx) {
        await releaseRpc(h, "AckRunCommand").catch(() => {});
        await releaseRpc(h, "EffortMutateCommand").catch(() => {});
        await closeWaitingTray(h).catch(() => {});
        await unseed(h).catch(() => {});
        await leaveStoppedHub(h, ctx).catch(() => {});
        await cancelStoppedRun(h, ctx).catch((e) => console.error(`hub-waiting teardown: ${e?.message ?? e}`));
        await leaveHub(h).catch(() => {});
        await teardownFixtureRun(h, ctx, "hub-waiting");
    },
};

export const HUB_WAITING_SCENARIOS = [hubWaiting];
