// hub-layout: the Hub as one column with the Behind you line (boards Hub and BehindA of the Hub polish plan,
// docs/superpowers/plans/2026-12-03-hub-polish.md), on the "hub" fixture.
import { leaveHub, openHub } from "./scenarios-hub-shared.mjs";
import { lookEval, MODELS_VIEWPORT } from "./scenarios-shared.mjs";

const MIN_WIDTH = 1384;
const MIN_EARLIER_DAYS = 5;

// what the hub fixture holds behind the cursor (briefingfixtures.ts HUB_SHIPPED and the hub delta)
const FINISHED = 3;
const UNVERIFIED = 4;
const MOVED = 3;
const TODAY = 5;
const WEEK = 14;
const EARLIER_TODAY = 2;
// three initiative digests, three runs and a decision
const SINCE_ROWS = 7;
const DAY_COUNTS = [2, 2, 1, 1, 2, 1];
const LATEST = "chose a stored state time over deriving it";

// the line's parts by data-jarvis-behind, plus History's shape while it is open
const BEHIND_LIB = `
    const { globalStore } = await mod("app/store/jotaiStore.ts");
    const part = (name) => document.querySelector('[data-jarvis-behind="' + name + '"]');
    const historyEl = () => document.querySelector("[data-jarvis-history]");
    const rows = () => [...(historyEl()?.querySelectorAll("[data-jarvis-brief-row]") ?? [])];
    const press = async (key, code) => {
        document.body.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, cancelable: true, key, code }));
        await nap(120);
    };
`;

async function columnStep(h) {
    const at = [];
    for (const width of [MIN_WIDTH, MODELS_VIEWPORT.width]) {
        await h.cdp("Emulation.setDeviceMetricsOverride", { ...MODELS_VIEWPORT, width });
        at.push(
            await lookEval(h, `
                await nap(500);
                const line = document.querySelector("[data-jarvis-behind-line]");
                const box = (el) => {
                    const r = el?.getBoundingClientRect();
                    return r == null ? null : [Math.round(r.left), Math.round(r.width)];
                };
                return {
                    window: window.innerWidth,
                    line: box(line),
                    initiatives: box(document.querySelector('[data-jarvis-brief-region="initiatives"]')),
                    runs: box(document.querySelector('[data-jarvis-brief-region="sessions"]')),
                    // everything in the column, so nothing can sit beside the three
                    column: [...(line?.parentElement?.children ?? [])].map(box),
                    room: document.querySelector("[data-jarvis-brief-scroll]")?.clientWidth ?? 0,
                };
            `)
        );
        await h.shot(`cdp-shots/hub-layout-2-column-${width}.png`);
    }
    const same = (a, b) => a != null && b != null && a[0] === b[0] && a[1] === b[1];
    return {
        step: "Hub board: one column",
        ok: at.every(
            (m, i) =>
                m.window === [MIN_WIDTH, MODELS_VIEWPORT.width][i] &&
                same(m.line, m.initiatives) &&
                same(m.line, m.runs) &&
                m.column.every((c) => same(c, m.line)) &&
                // the column fills the surface but for its side padding
                m.room - m.line[1] < 60
        ),
        detail: JSON.stringify(at),
    };
}

async function lineStep(h) {
    const got = await lookEval(h, `${BEHIND_LIB}
        const { briefTrayOpenAtom } = await mod("app/view/jarvis/briefbehind.tsx");
        const { BRIEFING_FIXTURES } = await mod("app/view/jarvis/briefingfixtures.ts");
        const cursor = new Date(BRIEFING_FIXTURES.hub.load.snapshot.actualCursor);
        const two = (n) => String(n).padStart(2, "0");
        const probe = document.createElement("span");
        probe.className = "text-asking";
        document.body.append(probe);
        const amber = getComputedStyle(probe).color;
        probe.remove();
        const before = globalStore.get(briefTrayOpenAtom);
        const out = {
            cursor: "since today " + two(cursor.getHours()) + ":" + two(cursor.getMinutes()),
            since: flat(part("since")),
            finished: flat(part("finished")),
            unverified: flat(part("unverified")),
            amber: part("unverified") != null && getComputedStyle(part("unverified")).color === amber,
            moved: flat(part("moved")),
            latest: flat(part("latest")),
            counts: flat(part("counts")),
        };
        part("unverified")?.click();
        await nap(100);
        out.tray = [before, globalStore.get(briefTrayOpenAtom)];
        globalStore.set(briefTrayOpenAtom, false);
        return out;
    `);
    await h.shot("cdp-shots/hub-layout-3-line.png");
    return {
        step: "Behind you line",
        ok:
            got.since === got.cursor &&
            got.finished === `${FINISHED} runs finished` &&
            got.unverified === `${UNVERIFIED} unverified` &&
            got.amber &&
            got.moved === `${MOVED} initiatives moved` &&
            /^latest \d\d:\d\d/.test(got.latest) &&
            got.latest.endsWith(LATEST) &&
            got.counts === `today ${TODAY} · week ${WEEK}` &&
            got.tray[0] === false &&
            got.tray[1] === true,
        detail: JSON.stringify(got),
    };
}

async function historyStep(h) {
    const open = await lookEval(h, `${BEHIND_LIB}
        part("history")?.click();
        await until(() => historyEl() != null, 3000);
        await nap(600);
        // the popover is the list's parent: its border counts in the board's 440px
        const r = historyEl()?.parentElement.getBoundingClientRect();
        const groups = [...(historyEl()?.querySelectorAll("[data-jarvis-history-group]") ?? [])].map(flat);
        const chips = [...(historyEl()?.querySelectorAll("[data-jarvis-history-day]") ?? [])].map(flat);
        return {
            width: Math.round(r?.width ?? 0),
            inWindow: r != null && r.left >= 0 && r.right <= window.innerWidth && r.bottom <= window.innerHeight,
            head: flat(historyEl()?.querySelector("[data-jarvis-history-head]")),
            markSeen: historyEl()?.querySelector("[data-jarvis-history-head] [data-jarvis-brief-mark-seen]") != null,
            groups,
            chips,
            rows: rows().length,
            unverified: rows().filter((x) => /unverified$/.test(flat(x))).length,
        };
    `);
    await h.shot("cdp-shots/hub-layout-4-history.png");
    const day = await lookEval(h, `${BEHIND_LIB}
        const before = rows().length;
        historyEl()?.querySelector("[data-jarvis-history-day]")?.click();
        await nap(600);
        const opened = rows().slice(before).map(flat);
        historyEl()?.querySelectorAll("[data-jarvis-history-day]")[2]?.click();
        await nap(600);
        return { opened, next: rows().slice(before).map(flat) };
    `);
    await h.shot("cdp-shots/hub-layout-5-history-day.png");
    // j past the last row and k back to the first: the cursor sits in History at every press
    const nav = await lookEval(h, `${BEHIND_LIB}
        const at = () => {
            const all = [...document.querySelectorAll('[data-jarvis-brief-cursor="true"]')];
            return all.length === 1 ? rows().indexOf(all[0]) : "cursors: " + all.length;
        };
        const total = rows().length;
        const walk = [at()];
        for (let i = 0; i < total; i++) { await press("j", "KeyJ"); walk.push(at()); }
        for (let i = 0; i < 2; i++) { await press("k", "KeyK"); walk.push(at()); }
        return { total, walk };
    `);
    await h.shot("cdp-shots/hub-layout-6-history-cursor.png");
    const closed = await lookEval(h, `${BEHIND_LIB}
        await press("Escape", "Escape");
        await nap(600);
        const cursor = document.querySelector('[data-jarvis-brief-cursor="true"]');
        return {
            gone: historyEl() == null,
            onHub: document.querySelector('[data-jarvis-region="brief"]') != null,
            cursorBack: cursor?.closest("[data-jarvis-brief-region]") != null,
        };
    `);
    const last = nav.total - 1;
    const walked = [...Array.from({ length: nav.total }, (_, i) => i), last, last - 1, last - 2];
    return {
        step: "BehindA: History open",
        ok:
            open.width === 440 &&
            open.inWindow &&
            open.head.includes(`${TODAY} today · ${WEEK} this week`) &&
            open.markSeen &&
            open.groups.length === 2 &&
            /^Since you looked ?\d\d:\d\d$/.test(open.groups[0]) &&
            new RegExp(`^Earlier today ?${EARLIER_TODAY} runs$`).test(open.groups[1]) &&
            open.chips.length === DAY_COUNTS.length &&
            open.chips.every((c, i) => /^\d\d-\d\d \d+$/.test(c) && c.endsWith(` ${DAY_COUNTS[i]}`)) &&
            open.rows === SINCE_ROWS + EARLIER_TODAY &&
            day.opened.length === DAY_COUNTS[0] &&
            day.opened.some((r) => r.includes("Cockpit thumbs flake")) &&
            day.next.length === DAY_COUNTS[2] &&
            day.next[0].includes("Vault sync retry") &&
            JSON.stringify(nav.walk) === JSON.stringify(walked) &&
            closed.gone &&
            closed.onHub &&
            closed.cursorBack,
        detail: JSON.stringify({ open, day, nav, closed }),
    };
}

async function nothingNewStep(h) {
    const got = await lookEval(h, `${BEHIND_LIB}
        const { briefingFixtureAtom } = await mod("app/view/jarvis/briefingstore.ts");
        globalStore.set(briefingFixtureAtom, "empty");
        await until(() => part("nothing") != null, 5000);
        await nap(400);
        return {
            nothing: flat(part("nothing")),
            finished: part("finished") != null,
            latest: part("latest") != null,
            counts: flat(part("counts")),
            history: flat(part("history")),
        };
    `);
    await h.shot("cdp-shots/hub-layout-7-nothing-new.png");
    return {
        step: "Behind you line, nothing new",
        ok:
            got.nothing === "nothing new since you last looked" &&
            !got.finished &&
            !got.latest &&
            /^today \d+ · week \d+$/.test(got.counts) &&
            got.history === "History",
        detail: JSON.stringify(got),
    };
}

export const hubLayout = {
    name: "hub-layout",
    surface: "jarvis",
    async arrange() {
        return {};
    },
    async assert(h) {
        const steps = [];
        const f = await openHub(h);
        await h.shot("cdp-shots/hub-layout-1.png");
        const behind = {
            deltaKinds: f.deltaKinds,
            shippedBeforeCursor: f.shippedBeforeCursor,
            shippedAfterCursor: f.shippedAfterCursor,
            shippedEarlierDays: f.shippedEarlierDays,
        };
        steps.push({
            step: "1. the Hub opens on the hub fixture at a board width, the bar lists hub and it holds a week behind you",
            ok:
                f.shown &&
                f.width >= MIN_WIDTH &&
                f.bar.includes("hub") &&
                behind.deltaKinds.includes("effort-note") &&
                behind.deltaKinds.includes("run-created") &&
                behind.shippedBeforeCursor > 0 &&
                behind.shippedAfterCursor > 0 &&
                behind.shippedEarlierDays >= MIN_EARLIER_DAYS,
            detail: JSON.stringify({ shown: f.shown, width: f.width, bar: f.bar, behind }),
        });
        steps.push(await columnStep(h));
        steps.push(await lineStep(h));
        steps.push(await historyStep(h));
        steps.push(await nothingNewStep(h));
        return steps;
    },
    async teardown(h) {
        await leaveHub(h);
    },
};

export const HUB_LAYOUT_SCENARIOS = [hubLayout];
