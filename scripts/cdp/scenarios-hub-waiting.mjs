// hub-waiting: the Waiting tray under the toolbar's chip (board HubWaitingOpen of the Hub polish plan,
// docs/superpowers/plans/2026-12-03-hub-polish.md), on the "hub" fixture. Its unlisted blocked run is pointed at a run
// the arrange makes, so the tray's Open has a run to land on.
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { leaveHub, openHub } from "./scenarios-hub-shared.mjs";
import {
    arrangeFixtureRun,
    closeWaitingTray,
    holdRpc,
    lookEval,
    openWaitingTray,
    releaseRpc,
    RUN_SHEET,
    setInputExpr,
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
        const conductor = row("Install on the DEV box");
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
        const sheet = await until(() => ${RUN_SHEET} != null, 8000);
        return { sheet, text: flat(${RUN_SHEET}).slice(0, 200), gone: await until(() => trayEl() == null, 2000) };
    `);
    await h.shot("cdp-shots/hub-waiting-6-run-sheet.png");
    await h.ev(`document.querySelector('button[aria-label="Close detail sheet"]')?.click()`);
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
            opened.sheet &&
            opened.gone,
        detail: JSON.stringify({ acked, nav, closes, opened }),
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

export const hubWaiting = {
    name: "hub-waiting",
    surface: "jarvis",
    async arrange(h) {
        const ctx = { cwd: mkdtempSync(join(tmpdir(), "verify-hub-waiting-")) };
        try {
            await arrangeFixtureRun(h, ctx, "hub-waiting", "hub-waiting lead");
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
        steps.push(await filterStep(h));
        steps.push(await allClearStep(h));
        return steps;
    },
    async teardown(h, ctx) {
        await releaseRpc(h, "AckRunCommand").catch(() => {});
        await closeWaitingTray(h).catch(() => {});
        await unseed(h).catch(() => {});
        await leaveHub(h).catch(() => {});
        await teardownFixtureRun(h, ctx, "hub-waiting");
    },
};

export const HUB_WAITING_SCENARIOS = [hubWaiting];
