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
const TODAY = 5;
const WEEK = 14;
const EARLIER_TODAY = 2;
// three initiative digests, three runs and a decision
const SINCE_ROWS = 7;
const DAY_COUNTS = [2, 2, 1, 1, 2, 1];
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
        const r = historyEl()?.getBoundingClientRect();
        const groups = [...(historyEl()?.querySelectorAll("[data-jarvis-history-group]") ?? [])].map(flat);
        const chips = [...(historyEl()?.querySelectorAll("[data-jarvis-history-day]") ?? [])].map(flat);
        return {
            pressed: part("history")?.getAttribute("aria-pressed") ?? null,
            inWindow: r != null && r.width > 0 && r.left >= 0 && r.right <= window.innerWidth && r.top < window.innerHeight,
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
    return {
        step: "BehindA: History, the pane's tab",
        ok:
            open.pressed === "true" &&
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
            day.next[0].includes("Vault sync retry"),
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
        steps.push(await nothingNewStep(h));
        return steps;
    },
    async teardown(h) {
        await restoreOtherDay(h);
        await leaveHub(h);
    },
};

export const HUB_LAYOUT_SCENARIOS = [hubLayout];
