// hub-layout: the Hub as one column with the Behind you line (boards Hub and BehindA of the Hub polish plan,
// docs/superpowers/plans/2026-12-03-hub-polish.md), on the "hub" fixture.
import { leaveHub, openHub } from "./scenarios-hub-shared.mjs";
import { dayTime, HUB_PANE_SEL, lookEval, MODELS_VIEWPORT, timeText, UNCUT_LIB } from "./scenarios-shared.mjs";

const MIN_WIDTH = 1384;
const MIN_EARLIER_DAYS = 5;

// what the hub fixture holds behind the cursor (briefingfixtures.ts HUB_SHIPPED and the hub delta)
const FINISHED = 3;
const UNVERIFIED = 4;
const MOVED = 3;
// three initiative digests, three runs and a decision
const SINCE_ROWS = 7;
const WEEK_MS = 7 * 24 * 60 * 60 * 1000;
// a fixed 600 ms caught the day a chip replaced still leaving, with check:ts running beside
const DAY_OPEN_WAIT_MS = 5000;
const LATEST = "chose a stored state time over deriving it";
// a run finished yesterday (HUB_SHIPPED), listed under its day until the cursor is set before it
const OTHER_DAY_RUN = "r-hub-sh-day1";
// pane widths on either side of History's 420px step, and its clock column at each while every row is today's
const WIDE_PANE = 600;
const NARROW_PANE = 380;
const CLOCK_COL = { wide: 40, narrow: 34 };
const WIDTH_KEY = "hub.workspace.width";

// the line's parts by data-jarvis-behind, plus History's shape: the rest tab of Hub's pane
const BEHIND_LIB = `
    const { globalStore } = await mod("app/store/jotaiStore.ts");
    const part = (name) => document.querySelector('[data-jarvis-behind="' + name + '"]');
    const historyEl = () => document.querySelector('${HUB_PANE_SEL} [data-workspace-history] [data-jarvis-history]');
    const rows = () => [...(historyEl()?.querySelectorAll("[data-jarvis-brief-row]") ?? [])];
`;

// what the Hub should count from the hub fixture's own run dates at the page's clock. The fixture dates its rows when
// the app loads, so an app loaded before midnight holds none of today's after it.
const WANT_LIB = `
    const want = await (async () => {
        const { BRIEFING_FIXTURES } = await mod("app/view/jarvis/briefingfixtures.ts");
        const snap = BRIEFING_FIXTURES.hub.load.snapshot;
        const now = Date.now();
        const midnight = new Date(now).setHours(0, 0, 0, 0);
        const week = snap.state.projects
            .flatMap((p) => p.shipped ?? [])
            .filter((s) => s.completedts >= now - ${WEEK_MS})
            .sort((a, b) => b.completedts - a.completedts);
        const before = week.filter((s) => s.completedts < snap.actualCursor);
        const days = new Map();
        for (const s of before.filter((s) => s.completedts < midnight)) {
            const day = new Date(s.completedts).toDateString();
            days.set(day, [...(days.get(day) ?? []), s.goal]);
        }
        return {
            today: week.filter((s) => s.completedts >= midnight).length,
            week: week.length,
            earlierToday: before.filter((s) => s.completedts >= midnight).length,
            // each earlier day's run goals, newest day first
            days: [...days.values()],
            sinceDay: new Date(snap.actualCursor).toDateString() === new Date(now).toDateString() ? "today" : "yesterday",
        };
    })();
`;

// History's head, groups and day chips hold the counts the fixture's dates give
const historyCounts = (open, want) =>
    open.head.includes(`${want.today} today · ${want.week} this week`) &&
    open.groups.length === (want.earlierToday > 0 ? 2 : 1) &&
    /^Since you looked/.test(open.groups[0]) &&
    (want.earlierToday === 0 || new RegExp(`^Earlier today ?${want.earlierToday} runs?$`).test(open.groups[1])) &&
    open.chips.length === want.days.length &&
    open.chips.every((c, i) => /^\d\d-\d\d \d+$/.test(c) && c.endsWith(` ${want.days[i].length}`));

// History as it stands: its head, groups and day chips
const HISTORY_READ = `
    head: flat(historyEl()?.querySelector("[data-jarvis-history-head]")),
    groups: [...(historyEl()?.querySelectorAll("[data-jarvis-history-group]") ?? [])].map(flat),
    chips: [...(historyEl()?.querySelectorAll("[data-jarvis-history-day]") ?? [])].map(flat),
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
    const got = await lookEval(h, `${BEHIND_LIB} ${WANT_LIB}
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
            want,
            cursor: "since " + want.sinceDay + " " + two(cursor.getHours()) + ":" + two(cursor.getMinutes()),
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
            got.counts === `today ${got.want.today} · week ${got.want.week}` &&
            got.tray[0] === false &&
            got.tray[1] === true,
        detail: JSON.stringify(got),
    };
}

async function historyStep(h) {
    const open = await lookEval(h, `${BEHIND_LIB} ${WANT_LIB}
        part("history")?.click();
        await until(() => historyEl() != null, 3000);
        await nap(600);
        const r = historyEl()?.getBoundingClientRect();
        return {
            want,
            pressed: part("history")?.getAttribute("aria-pressed") ?? null,
            inWindow: r != null && r.width > 0 && r.left >= 0 && r.right <= window.innerWidth && r.top < window.innerHeight,
            markSeen: historyEl()?.querySelector("[data-jarvis-history-head] [data-jarvis-brief-mark-seen]") != null,
            ${HISTORY_READ}
            rows: rows().length,
            unverified: rows().filter((x) => /unverified$/.test(flat(x))).length,
        };
    `);
    await h.shot("cdp-shots/hub-layout-4-history.png");
    const day = await lookEval(h, `${BEHIND_LIB}
        const before = rows().length;
        // a day's rows are in once the list holds as many as its chip counts, the day it replaced gone
        const openDay = async (i) => {
            const chip = historyEl()?.querySelectorAll("[data-jarvis-history-day]")[i];
            chip?.click();
            const n = Number(flat(chip).split(" ").pop());
            await until(() => rows().length - before === n, ${DAY_OPEN_WAIT_MS});
            return rows().slice(before).map(flat);
        };
        const opened = await openDay(0);
        return { opened, next: await openDay(2) };
    `);
    await h.shot("cdp-shots/hub-layout-5-history-day.png");
    return {
        step: "BehindA: History, the pane's tab",
        ok:
            open.pressed === "true" &&
            open.inWindow &&
            open.markSeen &&
            historyCounts(open, open.want) &&
            /^Since you looked ?\d\d:\d\d$/.test(open.groups[0]) &&
            open.rows === SINCE_ROWS + open.want.earlierToday &&
            day.opened.length === open.want.days[0].length &&
            open.want.days[0].some((goal) => day.opened.some((r) => r.includes(goal))) &&
            day.next.length === open.want.days[2].length &&
            day.next[0].includes(open.want.days[2][0]),
        detail: JSON.stringify({ open, day }),
    };
}

// the since rows' time cells at a pane width
const readTimes = (h, width) =>
    lookEval(h, `${BEHIND_LIB} ${UNCUT_LIB}
        const { hubWorkspaceWidthAtom } = await mod("app/view/agents/workspacestore.ts");
        globalStore.set(hubWorkspaceWidthAtom, ${width});
        await until(() => Math.abs((historyEl()?.getBoundingClientRect().width ?? 0) - ${width}) <= 4, 3000);
        await nap(400);
        return rows().map((row) => {
            const cell = row.firstElementChild;
            return {
                title: flat(row),
                time: flat(cell),
                width: Math.round(cell.getBoundingClientRect().width),
                scroll: cell.scrollWidth,
                client: cell.clientWidth,
                uncut: cell.textContent === "" || uncut(cell),
            };
        });
    `);

const restoreOtherDay = (h) =>
    lookEval(h, `
        const prev = window.__hubLayoutPrev;
        if (prev == null) return false;
        const { globalStore } = await mod("app/store/jotaiStore.ts");
        const { BRIEFING_FIXTURES } = await mod("app/view/jarvis/briefingfixtures.ts");
        const { hubWorkspaceWidthAtom } = await mod("app/view/agents/workspacestore.ts");
        BRIEFING_FIXTURES.hub.load = prev.load;
        globalStore.set(hubWorkspaceWidthAtom, prev.width);
        if (prev.stored == null) localStorage.removeItem("${WIDTH_KEY}");
        else localStorage.setItem("${WIDTH_KEY}", prev.stored);
        delete window.__hubLayoutPrev;
        return true;
    `);

// last looked three evenings back, so runs of two other days sit among today's in Since you looked
async function otherDayStep(h) {
    const day = await lookEval(h, `${BEHIND_LIB}
        const { hubWorkspaceWidthAtom } = await mod("app/view/agents/workspacestore.ts");
        const { BRIEFING_FIXTURES } = await mod("app/view/jarvis/briefingfixtures.ts");
        const load = BRIEFING_FIXTURES.hub.load;
        window.__hubLayoutPrev = { load, width: globalStore.get(hubWorkspaceWidthAtom), stored: localStorage.getItem("${WIDTH_KEY}") };
        const run = load.snapshot.state.projects.flatMap((p) => p.shipped ?? []).find((s) => s.runoid === "${OTHER_DAY_RUN}");
        return { ts: run.completedts, goal: run.goal };
    `);
    const today = { wide: await readTimes(h, WIDE_PANE), narrow: await readTimes(h, NARROW_PANE) };
    await lookEval(h, `
        const { globalStore } = await mod("app/store/jotaiStore.ts");
        const { briefingFixtureAtom } = await mod("app/view/jarvis/briefingstore.ts");
        const { BRIEFING_FIXTURES } = await mod("app/view/jarvis/briefingfixtures.ts");
        const { load } = window.__hubLayoutPrev;
        BRIEFING_FIXTURES.hub.load = { ...load, snapshot: { ...load.snapshot, actualCursor: ${dayTime(-3, 18, 0)} } };
        globalStore.set(briefingFixtureAtom, "empty");
        await nap(100);
        globalStore.set(briefingFixtureAtom, "hub");
        await until(() => document.querySelector("[data-jarvis-history-group='Since you looked']") != null, 5000);
    `);
    const wide = await readTimes(h, WIDE_PANE);
    await h.shot("cdp-shots/hub-layout-6-other-day-wide.png");
    const narrow = await readTimes(h, NARROW_PANE);
    await h.shot("cdp-shots/hub-layout-6-other-day-narrow.png");
    await restoreOtherDay(h);
    const want = timeText(day.ts);
    const dated = (list) => list.find((r) => r.title.includes(day.goal));
    const whole = (list) => list.every((r) => r.uncut && r.scroll <= r.client);
    return {
        step: "Since you looked, a row from another day: its date, uncut in the wide and the narrow pane; a list of today's keeps its clock column",
        ok:
            today.wide.length > 0 &&
            today.wide.every((r) => r.width === CLOCK_COL.wide) &&
            today.narrow.every((r) => r.width === CLOCK_COL.narrow) &&
            dated(wide)?.time === want &&
            dated(narrow)?.time === want &&
            wide.some((r) => /^\d\d:\d\d$/.test(r.time)) &&
            whole(wide) &&
            whole(narrow),
        detail: JSON.stringify({ want, today: [today.wide[0], today.narrow[0]], wide, narrow }),
    };
}

// the page's Date back to the real one, after midnightStep moved it
const restoreClock = (h) =>
    lookEval(h, `
        if (window.__hubLayoutRealDate == null) return false;
        window.Date = window.__hubLayoutRealDate;
        delete window.__hubLayoutRealDate;
        return true;
    `);

// the page's clock at 00:30 after the day the fixture was dated on, as an app loaded the evening before reads it: the
// counts and History hold the fixture's runs on their own days, none of them today's
async function midnightStep(h) {
    let got;
    try {
        got = await lookEval(h, `${BEHIND_LIB}
            const { briefingFixtureAtom } = await mod("app/view/jarvis/briefingstore.ts");
            const { BRIEFING_FIXTURES } = await mod("app/view/jarvis/briefingfixtures.ts");
            const Real = Date;
            const at = new Real(BRIEFING_FIXTURES.hub.load.snapshot.queryStartedAt);
            at.setDate(at.getDate() + 1);
            at.setHours(0, 30, 0, 0);
            const shift = at.getTime() - Real.now();
            window.__hubLayoutRealDate = Real;
            window.Date = class extends Real {
                constructor(...args) {
                    if (args.length === 0) super(Real.now() + shift);
                    else super(...args);
                }
                static now() {
                    return Real.now() + shift;
                }
            };
            ${WANT_LIB}
            globalStore.set(briefingFixtureAtom, "empty");
            await nap(100);
            globalStore.set(briefingFixtureAtom, "hub");
            await until(() => flat(part("counts")) === "today " + want.today + " · week " + want.week, 5000);
            if (historyEl() == null) part("history")?.click();
            await until(() => historyEl()?.querySelector("[data-jarvis-history-head]") != null, 5000);
            await nap(600);
            return {
                clock: new Date().toString(),
                want,
                counts: flat(part("counts")),
                ${HISTORY_READ}
            };
        `);
        await h.shot("cdp-shots/hub-layout-6-midnight.png");
    } finally {
        await restoreClock(h);
    }
    return {
        step: "the page's clock at 00:30 the next day: today's count and History's groups and days come from the runs' own dates",
        ok:
            / 00:3\d:/.test(got.clock) &&
            got.want.today === 0 &&
            got.want.earlierToday === 0 &&
            got.counts === `today ${got.want.today} · week ${got.want.week}` &&
            historyCounts(got, got.want),
        detail: JSON.stringify(got),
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
        steps.push(await otherDayStep(h));
        steps.push(await midnightStep(h));
        steps.push(await nothingNewStep(h));
        return steps;
    },
    async teardown(h) {
        await restoreClock(h);
        await restoreOtherDay(h);
        await leaveHub(h);
    },
};

export const HUB_LAYOUT_SCENARIOS = [hubLayout];
