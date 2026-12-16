// hub-initiatives: Initiatives grouped by project (boards InitiativesB1, InitiativesB1States, InitiativesB1MoreOpen
// and InitiativesB1Region of the Hub polish plan, docs/superpowers/plans/2026-12-03-hub-polish.md), on the "hub"
// fixture. Step 1 checks the initiatives it holds; the steps named by a board check what the Hub draws of them.
import { leaveHub, openHub, scrollToRegion } from "./scenarios-hub-shared.mjs";
import { lookEval, lookHover } from "./scenarios-shared.mjs";

const MIN_WIDTH = 1384;
const MIN_PROJECTS = 8;
const MIN_BUSY_MOVED = 5;
const MIN_BUSY_QUIET = 4;
const MIN_QUIET_PROJECTS = 4;
const CONDUCTOR_STATES = ["auto", "checkin", "done", "kickoff", "paused", "review", "stopped", "usage"];
// the plan's 140ms actions fade and 360ms reveals, settled
const SETTLE_MS = 700;
// a group's rows count as settled once their rects hold this many frames; past the wait they never did
const SETTLE_FRAMES = 5;
const SETTLE_WAIT_MS = 5000;
// above the app's own reveal scroll: briefsurface.tsx waits out the reveal, then up to SETTLE_CAP_MS (2s) to settle
const REVEAL_SCROLL_WAIT_MS = 4000;
// the two fills the bar used to share sit at 1.01, which reads as no track at all
const MIN_TRACK_CONTRAST = 1.15;

// what the hub fixture draws: each group's heading, its control and its rows
const GROUPS = [
    "waveterm|12|2 blocked · 5 quiet 7d+|+8 more|4",
    "atlas|2|||2",
    "harbor|2|||2",
    "lumen|2|||2",
    "opal|2|1 quiet 7d+|+1 quiet|1",
];
const HEAD = "8 conductors · 2 blocked · 1 paused · 10 quiet 7d+";
const FOLDED = "4 more projectsdotfiles 1 · vndev 1 · siem-parsers 1 · sandbox 1";
const PILLS = {
    "Hub polish: one column and the Waiting tray": "auto|accent|live",
    "Atlas rules engine": "kickoff|accent|",
    "Atlas label sync": "check-in|amber|",
    "Harbor deploy gates": "review|amber|",
    "Pause gate follow-ups": "paused|grey|bars",
    "Harbor quota guard": "usage|grey|bars",
    "Lumen retry audit": "stopped|grey|",
    "Lumen billing export": "done|green|",
};
const REST = "Usage by work attribution";
const PLAIN_TICKET = "ARC-170";

// the region as drawn: its groups top to bottom, and a row's parts
const LIB = `
    const { globalStore } = await mod("app/store/jotaiStore.ts");
    const fxm = await mod("app/view/jarvis/briefingfixtures.ts");
    const fx = fxm.HUB_FIXTURE;
    const region = () => document.querySelector('[data-jarvis-brief-region="initiatives"]');
    const rows = () => [...(region()?.querySelectorAll('[data-jarvis-brief-row="initiative"]') ?? [])];
    const title = (r) => flat(r?.querySelector("[data-jarvis-initiative-title]"));
    const row = (t) => rows().find((r) => title(r) === t);
    const heads = () => [...(region()?.querySelectorAll("[data-jarvis-initiative-group]") ?? [])];
    const headOf = (p) => heads().find((g) => g.dataset.jarvisInitiativeGroup === p);
    const more = (p) => headOf(p)?.querySelector("[data-jarvis-group-more]");
    const archivedBtn = () => region()?.querySelector("[data-jarvis-brief-archived]");
    const foldedLine = () => region()?.querySelector("[data-jarvis-folded-projects]");
    // the rows drawn between a heading and the next
    const rowsOf = (head) => {
        const next = heads()[heads().indexOf(head) + 1];
        const after = (a, b) => (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0;
        return rows().filter((r) => after(head, r) && (next == null || after(r, next)));
    };
    const groups = () =>
        heads().map((g) =>
            [
                g.dataset.jarvisInitiativeGroup,
                flat(g.querySelector("[data-jarvis-group-count]")),
                flat(g.querySelector("[data-jarvis-group-stats]")),
                flat(g.querySelector("[data-jarvis-group-more]")),
                rowsOf(g).length,
            ].join("|")
        );
    const headText = () => flat(region()?.querySelector("button[aria-pressed]"));
    const press = async (key, code) => {
        document.body.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, cancelable: true, key, code }));
        await nap(120);
    };
    const colour = (cls, prop) => {
        const probe = document.createElement("span");
        probe.className = cls;
        document.body.append(probe);
        const c = getComputedStyle(probe)[prop];
        probe.remove();
        return c;
    };
    const tones = {
        accent: colour("text-accent-soft", "color"),
        amber: colour("text-asking", "color"),
        green: colour("text-success", "color"),
        grey: colour("text-ink-mid", "color"),
    };
    const toneOf = (el) => Object.keys(tones).find((k) => el != null && tones[k] === getComputedStyle(el).color) ?? null;
    const box = (r) => {
        const b = r.getBoundingClientRect();
        return { w: Math.round(b.width * 10) / 10, h: Math.round(b.height * 10) / 10 };
    };
    const read = (r) => {
        if (r == null) return null;
        const pill = r.querySelector("[data-jarvis-initiative-state]");
        const acts = r.querySelector("[data-jarvis-initiative-actions]");
        const word = r.querySelector("[data-jarvis-initiative-word]");
        return {
            box: box(r),
            word: flat(word),
            wordTone: flat(word) !== "" ? toneOf(word) : null,
            age: flat(r.querySelector("[data-jarvis-initiative-age]")),
            next: flat(r.querySelector("[data-jarvis-initiative-next]")),
            pill:
                pill == null
                    ? null
                    : [pill.dataset.jarvisInitiativeState, toneOf(pill), pill.querySelector("svg") ? "bars" : pill.querySelector("span") ? "live" : ""].join("|"),
            line: flat(r.querySelector("[data-jarvis-autonomy-line]")),
            mark: r.querySelector("[data-jarvis-initiative-conductor]") != null,
            acts: [...(acts?.querySelectorAll("button") ?? [])].map(flat),
            shown: acts != null && getComputedStyle(acts).opacity === "1",
            text: flat(r),
        };
    };
    // the hovered actions cover the state and age words, on a fill equal to the row's own
    const covers = (r) => {
        const acts = r.querySelector("[data-jarvis-initiative-actions]");
        const a = acts.getBoundingClientRect();
        const state = r.querySelector("[data-jarvis-initiative-word]").getBoundingClientRect();
        const age = r.querySelector("[data-jarvis-initiative-age]").getBoundingClientRect();
        return (
            a.left <= state.left && a.right >= age.right && a.top <= age.top && a.bottom >= age.bottom &&
            getComputedStyle(acts).backgroundColor === getComputedStyle(r).backgroundColor
        );
    };
    const seedPlan = async (oref) => {
        const { effortDetailAtom } = await mod("app/view/jarvis/effortstore.ts");
        const e = fxm.BRIEFING_FIXTURES.hub.load.snapshot.state.efforts.find((x) => x.oref === oref);
        const oid = oref.slice("effort:".length);
        const plan = { ...e, otype: "effort", oid, version: 1, meta: {}, createdts: e.updatedts, events: [] };
        globalStore.set(effortDetailAtom, new Map(globalStore.get(effortDetailAtom)).set(oref, plan));
    };
    // the rows a group's control implies: its count, less the N of a closed "+N more"
    const impliedRows = (p) => {
        const count = Number(flat(headOf(p)?.querySelector("[data-jarvis-group-count]")));
        const hidden = more(p)?.dataset.jarvisGroupMore === "more" ? Number(flat(more(p)).match(/\\d+/)?.[0] ?? 0) : 0;
        return count - hidden;
    };
    // each row's rect and its reveal pane's, which grows or shrinks around it
    const rowRects = (p) =>
        JSON.stringify(rowsOf(headOf(p)).flatMap((r) => [r, r.parentElement?.parentElement].map((el) => {
            const b = el?.getBoundingClientRect();
            return b == null ? null : [b.top, b.height];
        })));
    // settled: the group draws the rows its control implies, and they hold still for SETTLE_FRAMES frames.
    // A timer of its own bounds the wait, since a page that paints no frame never calls back.
    const settleGroup = async (p) => {
        const deadline = nap(${SETTLE_WAIT_MS}).then(() => false);
        const frame = () => Promise.race([deadline, new Promise((r) => requestAnimationFrame(() => r(true)))]);
        let prev = rowRects(p);
        let held = 0;
        while (held < ${SETTLE_FRAMES} && (await frame())) {
            const cur = rowRects(p);
            held = rowsOf(headOf(p)).length === impliedRows(p) && cur === prev ? held + 1 : 0;
            prev = cur;
        }
        return held >= ${SETTLE_FRAMES};
    };
    const toggleMore = async (p, want) => {
        if (more(p)?.dataset.jarvisGroupMore === want) {
            more(p).click();
            await until(() => more(p)?.dataset.jarvisGroupMore !== want, ${SETTLE_WAIT_MS});
        }
        return settleGroup(p);
    };
`;

// moves a real pointer onto a row's title, which is what brings its hover
async function hoverRow(h, name) {
    const at = await lookEval(h, `${LIB}
        const r = row(${JSON.stringify(name)});
        r?.scrollIntoView({ block: "center" });
        await nap(300);
        const b = r?.getBoundingClientRect();
        return b ? { x: b.left + 200, y: b.top + b.height / 2 } : null;
    `);
    if (at != null) await lookHover(h, at.x, at.y);
    return lookEval(h, `${LIB}
        await nap(${SETTLE_MS});
        const r = row(${JSON.stringify(name)});
        return { ...read(r), covers: covers(r) };
    `);
}
const unhover = (h) => lookHover(h, 0, 0);

async function groupedStep(h) {
    const got = await lookEval(h, `${LIB}
        await until(() => heads().length > 0, 5000);
        await nap(400);
        return { groups: groups(), head: headText(), folded: flat(foldedLine()), archived: flat(archivedBtn()) };
    `);
    return {
        step: "InitiativesB1",
        ok:
            JSON.stringify(got.groups) === JSON.stringify(GROUPS) &&
            got.head === "Initiatives24" + HEAD &&
            got.folded === FOLDED &&
            got.archived === "Show 8 archived",
        detail: JSON.stringify(got),
    };
}

async function statesStep(h) {
    await lookEval(h, `${LIB} await toggleMore(fx.busyProject, "more");`);
    const rest = await lookEval(h, `${LIB} return read(row(${JSON.stringify(REST)}));`);
    const hover = await hoverRow(h, REST);
    await h.shot("cdp-shots/hub-initiatives-3-states-hover.png");
    const fx = await lookEval(h, `return (await mod("app/view/jarvis/briefingfixtures.ts")).HUB_FIXTURE;`);
    const open = await hoverRow(h, fx.openAgent);
    await h.shot("cdp-shots/hub-initiatives-3-states-agent-open.png");
    await unhover(h);
    const got = await lookEval(h, `${LIB}
        await nap(400);
        const pills = Object.fromEntries(Object.keys(${JSON.stringify(PILLS)}).map((t) => [t, read(row(t))]));
        const still = {
            blocked: read(row(fx.blocked)),
            deferred: read(row(fx.deferred)),
            paused: read(row(fx.handPaused)),
            inTitle: read(row(fx.ticketInTitle)),
        };
        // j/k to the row under test: the ring lands on drawn rows in their drawn order
        const at = () => rows().findIndex((r) => r.dataset.jarvisBriefCursor === "true");
        const walk = [];
        for (let i = 0; i < rows().length + 5 && at() !== 0; i++) await press("k", "KeyK");
        for (let i = 0; i < rows().length; i++) { walk.push(at()); if (title(rows()[at()]) === ${JSON.stringify(REST)}) break; await press("j", "KeyJ"); }
        await nap(400);
        const cursor = read(rows()[at()]);
        return { pills, still, walk, cursor, cursorTitle: title(rows()[at()]) };
    `);
    await h.shot("cdp-shots/hub-initiatives-3-states-cursor.png");
    // the row's Rename opens the initiative's tab and puts the field in its header's title, the row left as it was
    const renaming = await lookEval(h, `${LIB}
        const r = row(fx.blocked);
        await seedPlan("effort:hub-time-in-state");
        r.scrollIntoView({ block: "center" });
        await nap(200);
        const b = r.getBoundingClientRect();
        r.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, button: 2, clientX: b.left + 40, clientY: b.top + 10 }));
        const { contextMenuAtom, closeContextMenu } = await mod("app/store/contextmenu.ts");
        await until(() => globalStore.get(contextMenuAtom) != null, 3000);
        const item = globalStore.get(contextMenuAtom)?.items.find((i) => i.label === "Rename");
        closeContextMenu();
        item?.click();
        await until(() => document.querySelector("[data-hub-initiative] [data-jarvis-rename-input]") != null, 3000);
        await nap(${SETTLE_MS});
        const input = document.querySelector("[data-hub-initiative] [data-jarvis-rename-input]");
        const r2 = row(fx.blocked);
        return { value: input?.value ?? null, word: flat(r2?.querySelector("[data-jarvis-initiative-word]")), title: title(r2) };
    `);
    await h.shot("cdp-shots/hub-initiatives-3-states-renaming.png");
    const opened = await lookEval(h, `${LIB}
        document.querySelector("[data-jarvis-rename-input]")?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
        await until(() => row(fx.blocked) != null, 3000);
        await nap(300);
        const r = row(fx.blocked);
        const out = {
            selected: r.getAttribute("aria-pressed"),
            fill: getComputedStyle(r).backgroundColor === colour("bg-surface-selected", "backgroundColor"),
            tab: document.querySelector('[data-hub-initiative="hub-time-in-state"]') != null,
        };
        return out;
    `);
    await h.shot("cdp-shots/hub-initiatives-3-states-opened.png");
    const archived = await lookEval(h, `${LIB}
        archivedBtn().click();
        await nap(${SETTLE_MS});
        const r = row("Memory vault migration");
        r?.scrollIntoView({ block: "center" });
        const out = read(r);
        archivedBtn().click();
        await toggleMore(fx.busyProject, "less");
        return out;
    `);
    const { still, pills } = got;
    return {
        step: "InitiativesB1States",
        ok:
            rest.word === "" &&
            rest.age === "4d" &&
            rest.next === "nextLink a run to its chunk" &&
            rest.text.includes(PLAIN_TICKET) &&
            !rest.shown &&
            hover.shown &&
            hover.covers &&
            hover.acts.join() === "Run autonomously,Work on" &&
            JSON.stringify(hover.box) === JSON.stringify(rest.box) &&
            open.shown &&
            open.covers &&
            open.acts.join() === "Go to it" &&
            open.next === "open · claudeNest workers under their lead" &&
            got.cursorTitle === REST &&
            got.cursor.shown &&
            got.walk.every((n, i) => n === i) &&
            still.blocked.word === "1 blocked" &&
            still.blocked.wordTone === "amber" &&
            still.deferred.word === "deferred" &&
            still.deferred.wordTone === "grey" &&
            still.paused.word === "paused" &&
            still.paused.wordTone === "grey" &&
            // the key is in the title, so the row says it once
            still.inTitle.text.split("ARC-204").length === 2 &&
            Object.entries(PILLS).every(([t, want]) => pills[t]?.pill === want && pills[t].mark && pills[t].line !== "" && pills[t].acts.length === 0) &&
            renaming.value === fx.blocked &&
            renaming.word === "1 blocked" &&
            renaming.title === fx.blocked &&
            opened.selected === "true" &&
            opened.fill &&
            opened.tab &&
            archived?.word === "archived" &&
            archived.age === "9d" &&
            archived.next === "" &&
            archived.acts.length === 0 &&
            archived.box.h < rest.box.h,
        detail: JSON.stringify({ rest, hover, open, got, renaming, opened, archived }),
    };
}

async function moreOpenStep(h) {
    const got = await lookEval(h, `${LIB}
        const before = rowsOf(headOf(fx.busyProject)).map(title);
        more(fx.busyProject).click();
        // part way through, the revealed rows are still growing in
        await nap(120);
        const growing = rowsOf(headOf(fx.busyProject)).at(-1)?.parentElement?.parentElement?.getBoundingClientRect().height ?? 0;
        await nap(${SETTLE_MS});
        const full = rowsOf(headOf(fx.busyProject)).at(-1)?.parentElement?.parentElement?.getBoundingClientRect().height ?? 0;
        const drawn = rowsOf(headOf(fx.busyProject));
        const divider = region().querySelector("[data-jarvis-quiet-divider]");
        const quietAt = drawn.findIndex((r) => (divider.compareDocumentPosition(r) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0);
        return { before, after: drawn.map(title), control: flat(more(fx.busyProject)), divider: flat(divider), quietAt, growing, full };
    `);
    await scrollToRegion(h, "initiatives");
    await h.shot("cdp-shots/hub-initiatives-4-more-open.png");
    const closed = await lookEval(h, `${LIB}
        const settled = await toggleMore(fx.busyProject, "less");
        return { rows: rowsOf(headOf(fx.busyProject)).map(title), control: flat(more(fx.busyProject)), settled };
    `);
    return {
        step: "InitiativesB1MoreOpen",
        ok:
            got.after.length === 12 &&
            got.before.every((t, i) => got.after[i] === t) &&
            got.control === "Show less" &&
            got.divider === "quiet 7d+5" &&
            got.quietAt === 7 &&
            got.growing < got.full &&
            closed.rows.length === 4 &&
            closed.control === "+8 more",
        detail: JSON.stringify({ got, closed }),
    };
}

async function revealStep(h) {
    // a run row's chunk link and a waiting chunk both land through the router's chunk target
    const reveal = (oid, chunk) =>
        lookEval(h, `${LIB}
            const O = await mod("app/view/jarvis/openref.ts");
            // the app's one AgentsViewModel, above the nav rail
            const nav = document.querySelector("nav");
            const fiber = nav && Object.keys(nav).find((k) => k.startsWith("__reactFiber$"));
            let model = null;
            for (let f = fiber ? nav[fiber] : null; f && model == null; f = f.return) if (f.memoizedProps?.model?.pendingLaunchesAtom) model = f.memoizedProps.model;
            await seedPlan("effort:${oid}");
            const result = await O.openTarget(model, { kind: "effort", effortId: ${JSON.stringify(oid)}, chunk: ${JSON.stringify(chunk)} });
            const openChunk = () => [...document.querySelectorAll('[data-hub-initiative="${oid}"] [data-hub-plan] button[aria-expanded="true"]')].map(flat)[0] ?? null;
            const cursorRow = () => rows().find((r) => r.dataset.jarvisBriefCursor === "true");
            await until(() => openChunk() != null && cursorRow() != null, 4000);
            const inView = (r) => {
                const b = r?.getBoundingClientRect();
                const scroll = document.querySelector("[data-jarvis-brief-scroll]").getBoundingClientRect();
                return b != null && b.top >= scroll.top && b.bottom <= scroll.bottom;
            };
            await until(() => inView(cursorRow()), ${REVEAL_SCROLL_WAIT_MS});
            const at = cursorRow();
            return {
                landed: result?.ok === true,
                chunk: openChunk(),
                cursor: title(at),
                selected: at?.getAttribute("aria-pressed") ?? null,
                inView: inView(at),
                control: flat(more(fx.busyProject)),
                folded: flat(foldedLine()),
            };
        `);
    const grouped = await reveal("hub-usage-attr", "Link a run to its chunk");
    const folded = await reveal("hub-dotfiles", "next 1");
    await h.shot("cdp-shots/hub-initiatives-5-reveal.png");
    const after = await lookEval(h, `${LIB}
        const W = await mod("app/view/agents/workspacestore.ts");
        for (const id of ["hub-usage-attr", "hub-dotfiles", "hub-time-in-state"]) W.closeWorkspaceTab("hub", "initiative:" + id);
        await nap(${SETTLE_MS});
        await toggleMore(fx.busyProject, "less");
        foldedLine().querySelector("button").click();
        await nap(${SETTLE_MS});
        return groups();
    `);
    return {
        step: "5. a chunk landing on an initiative behind +N more or the folded projects opens its tab on Plan with the chunk open, reveals its row selected and lands the cursor on it",
        ok:
            grouped.landed &&
            grouped.chunk?.includes("Link a run to its chunk") &&
            grouped.cursor === REST &&
            grouped.selected === "true" &&
            grouped.inView &&
            grouped.control === "Show less" &&
            folded.landed &&
            folded.chunk?.includes("next 1") &&
            folded.cursor === "Shell profile split" &&
            folded.selected === "true" &&
            folded.inView &&
            folded.folded === "Show fewer projects" &&
            JSON.stringify(after) === JSON.stringify(GROUPS),
        detail: JSON.stringify({ grouped, folded, after }),
    };
}

async function regionStep(h) {
    const archived = await lookEval(h, `${LIB}
        archivedBtn().click();
        await nap(${SETTLE_MS});
        const last = heads().at(-1);
        const opal = rowsOf(headOf(fx.opalProject)).map((r) => read(r).word);
        last.scrollIntoView({ block: "center" });
        return { groups: groups(), last: last.dataset.jarvisInitiativeGroup, opal, head: headText(), button: flat(archivedBtn()) };
    `);
    await h.shot("cdp-shots/hub-initiatives-6-archived.png");
    const pick = (label) =>
        lookEval(h, `${LIB}
            region().querySelector("[data-jarvis-initiative-project]").click();
            const { contextMenuAtom, closeContextMenu } = await mod("app/store/contextmenu.ts");
            await until(() => globalStore.get(contextMenuAtom) != null, 3000);
            const item = globalStore.get(contextMenuAtom)?.items.find((i) => i.label === ${JSON.stringify(label)});
            closeContextMenu();
            item?.click();
            await nap(${SETTLE_MS});
            const face = region().querySelector("[data-jarvis-initiative-project]");
            return {
                heads: heads().length,
                rows: rows().map(title),
                head: headText(),
                face: flat(face),
                on: getComputedStyle(face).backgroundColor === colour("bg-accentbg", "backgroundColor"),
                button: flat(archivedBtn()),
            };
        `);
    await lookEval(h, `${LIB} archivedBtn().click(); await nap(${SETTLE_MS});`);
    const one = await pick("opal");
    await scrollToRegion(h, "initiatives");
    await h.shot("cdp-shots/hub-initiatives-6-one-project.png");
    const filter = (text) =>
        lookEval(h, `${LIB}
            const input = document.querySelector("[data-jarvis-brief-filter]");
            Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value").set.call(input, ${JSON.stringify(text)});
            input.dispatchEvent(new Event("input", { bubbles: true }));
            await nap(${SETTLE_MS});
            return { text: flat(region()), rows: rows().length };
        `);
    const noMatch = await filter("zzz no such initiative");
    await h.shot("cdp-shots/hub-initiatives-6-no-match.png");
    await filter("");
    await pick("all");
    const fixture = (name, archivedList) =>
        lookEval(h, `${LIB}
            const { briefingFixtureAtom } = await mod("app/view/jarvis/briefingstore.ts");
            const { archivedEffortsAtom } = await mod("app/view/jarvis/effortstore.ts");
            const hub = fxm.BRIEFING_FIXTURES.hub;
            const partial = fxm.BRIEFING_FIXTURES.partial.load.snapshot;
            // the hub's rows under the partial fixture's failed legs: that fixture holds no initiative of its own
            fxm.BRIEFING_FIXTURES.hubPartial = {
                ...hub,
                load: { ...hub.load, snapshot: { ...hub.load.snapshot, complete: false, state: { ...hub.load.snapshot.state, sources: partial.state.sources } } },
            };
            globalStore.set(archivedEffortsAtom, ${archivedList});
            globalStore.set(briefingFixtureAtom, ${JSON.stringify(name)});
            await nap(${SETTLE_MS});
            const amber = region().querySelector("[data-jarvis-brief-missing]");
            const first = rows()[0];
            return {
                text: flat(region()),
                head: headText(),
                button: flat(archivedBtn()),
                amber: flat(amber),
                amberTone: toneOf(amber),
                amberFirst: amber != null && first != null && (amber.compareDocumentPosition(first) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0,
                rows: rows().length,
            };
        `);
    const empty = await fixture("empty", "fxm.HUB_ARCHIVED");
    await h.shot("cdp-shots/hub-initiatives-6-empty.png");
    const failed = await fixture("hubPartial", "fxm.HUB_ARCHIVED");
    await scrollToRegion(h, "initiatives");
    await h.shot("cdp-shots/hub-initiatives-6-failed.png");
    await fixture("hub", "fxm.HUB_ARCHIVED");
    await lookEval(h, `${LIB} delete fxm.BRIEFING_FIXTURES.hubPartial;`);
    return {
        step: "InitiativesB1Region",
        ok:
            archived.last === "no project" &&
            archived.groups.at(-1) === "no project|4|4 archived|+1 more|3" &&
            archived.groups[0] === "waveterm|14|2 blocked · 5 quiet 7d+ · 2 archived|+8 more|6" &&
            archived.opal.join() === ",archived" &&
            archived.head === "Initiatives32" + HEAD + " · 8 archived" &&
            archived.button === "Hide archived" &&
            one.heads === 0 &&
            one.rows.join() === "Opal ingest backoff,Opal schema docs" &&
            one.head === "Initiatives21 quiet 7d+" &&
            one.face === "projectopal" &&
            one.on &&
            one.button === "Show 1 archived" &&
            noMatch.rows === 0 &&
            noMatch.text.includes("Nothing here matches the filter.") &&
            empty.rows === 0 &&
            empty.text.includes("No initiative is active.") &&
            empty.button === "Show 8 archived" &&
            failed.amber === "Couldn't read initiatives in this snapshot." &&
            failed.amberTone === "amber" &&
            failed.amberFirst &&
            failed.rows > 0 &&
            failed.head === "Initiatives24",
        detail: JSON.stringify({ archived, one, noMatch, empty, failed }),
    };
}

// the New initiative button names its shortcut in its title, not in its face
async function newButtonStep(h) {
    const got = await lookEval(h, `
        const b = document.querySelector("[data-jarvis-new-initiative]");
        return { text: flat(b), title: b?.getAttribute("title") ?? "" };
    `);
    return {
        step: "6. the New initiative button reads without ⇧N and its title names the shortcut",
        ok: got.text === "New initiative" && got.title.includes("⇧N"),
        detail: JSON.stringify(got),
    };
}

// the form is cancelled, so no initiative is made in the dev app's store
async function chunkPreviewStep(h) {
    const got = await lookEval(h, `
        const area = () => document.querySelector('textarea[aria-label="Chunks, one per line"]');
        const summary = () =>
            [...(area()?.parentElement?.querySelectorAll("span") ?? [])].map(flat).find((t) => /^\\d+ chunks? · \\d+ stages? · \\d+ done$/.test(t)) ?? null;
        const typeChunks = async (value, count) => {
            Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, "value").set.call(area(), value);
            area().dispatchEvent(new Event("input", { bubbles: true }));
            await until(() => document.querySelectorAll("[data-chunk-tick]").length === count && summary() != null, 3000);
            return summary();
        };
        document.querySelector("[data-jarvis-new-initiative]").click();
        await until(() => area() != null, 3000);
        const one = await typeChunks("Only chunk", 1);
        const two = await typeChunks("Phase 1: First chunk\\nPhase 2: Second chunk", 2);
        document.querySelector("[data-effort-cancel]").click();
        const closed = await until(() => area() == null, 3000);
        return { one, two, closed };
    `);
    return {
        step: "7. the New initiative preview counts 1 chunk · 1 stage, and 2 chunks · 2 stages",
        ok: got.one === "1 chunk · 1 stage · 0 done" && got.two === "2 chunks · 2 stages · 0 done" && got.closed,
        detail: JSON.stringify(got),
    };
}

// the create is answered in the page, so no initiative is made in the dev app's store
async function createToastStep(h) {
    const name = "One chunk initiative";
    const got = await lookEval(h, `
        const { RpcApi } = await mod("app/store/wshclientapi.ts");
        const real = RpcApi.EffortCreateCommand;
        const toast = () => flat(document.querySelector('[data-jarvis-brief-toast]'));
        const type = (el, proto, value) => {
            Object.getOwnPropertyDescriptor(proto, "value").set.call(el, value);
            el.dispatchEvent(new Event("input", { bubbles: true }));
        };
        RpcApi.EffortCreateCommand = async () => ({ effortoid: "hub-one-chunk" });
        try {
            document.querySelector("[data-jarvis-new-initiative]").click();
            const title = () => document.querySelector('input[aria-label="Title"]');
            await until(() => title() != null, 3000);
            type(title(), window.HTMLInputElement.prototype, ${JSON.stringify(name)});
            type(document.querySelector('textarea[aria-label="Chunks, one per line"]'), window.HTMLTextAreaElement.prototype, "Only chunk");
            const submit = () => document.querySelector("[data-effort-submit]");
            // the preview's row says the line is parsed: Create is enabled by the title alone
            await until(() => document.querySelectorAll("[data-chunk-tick]").length === 1 && !submit().disabled, 3000);
            submit().click();
            await until(() => toast().includes(${JSON.stringify(name)}), 3000);
            return { toast: toast() };
        } finally {
            RpcApi.EffortCreateCommand = real;
        }
    `);
    await h.shot("cdp-shots/hub-initiatives-7-create-toast.png");
    return {
        step: "8. creating an initiative with one chunk toasts 1 chunk, not 1 chunks",
        ok: got.toast === `Created “${name}” · 1 chunk`,
        detail: JSON.stringify(got),
    };
}

// an empty bar has no fill, so its track is all that says a bar is there
async function selectedTrackStep(h) {
    const got = await lookEval(h, `${LIB}
        const name = "Atlas rules engine";
        await seedPlan("effort:hub-atlas-kickoff");
        row(name).scrollIntoView({ block: "center" });
        row(name).click();
        await until(() => row(name)?.getAttribute("aria-pressed") === "true", 3000);
        await nap(${SETTLE_MS});
        const r = row(name);
        const track = [...r.querySelectorAll("div")].find((d) => flat(d.nextElementSibling) === "0/1");
        const luminance = (c) => {
            const [red, green, blue] = c.match(/[\\d.]+/g).slice(0, 3).map((v) => {
                const s = Number(v) / 255;
                return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
            });
            return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
        };
        const fill = getComputedStyle(r).backgroundColor;
        const colourOfTrack = track == null ? null : getComputedStyle(track).backgroundColor;
        const [lo, hi] = [fill, colourOfTrack ?? fill].map(luminance).sort((a, b) => a - b);
        return {
            selected: r.getAttribute("aria-pressed"),
            fill,
            track: colourOfTrack,
            width: track?.getBoundingClientRect().width ?? 0,
            contrast: (hi + 0.05) / (lo + 0.05),
        };
    `);
    await h.shot("cdp-shots/hub-initiatives-8-selected-track.png");
    await lookEval(h, `
        const W = await mod("app/view/agents/workspacestore.ts");
        W.closeWorkspaceTab("hub", "initiative:hub-atlas-kickoff");
    `);
    return {
        step: "9. the selected row with 0 done draws a track its fill does not swallow",
        ok: got.selected === "true" && got.width > 0 && got.contrast >= MIN_TRACK_CONTRAST,
        detail: JSON.stringify(got),
    };
}

export const hubInitiatives = {
    name: "hub-initiatives",
    surface: "jarvis",
    async arrange() {
        return {};
    },
    async assert(h) {
        const steps = [];
        const f = await openHub(h);
        await scrollToRegion(h, "initiatives");
        await h.shot("cdp-shots/hub-initiatives-1.png");
        const shapes = f.busyShapes;
        const holds = {
            projects: f.projects,
            busyMoved: f.busyMoved,
            busyQuiet: f.busyQuiet,
            shapes,
            openAgent: f.openAgent,
            autonomyStates: f.autonomyStates,
            opal: [f.opalMoved, f.opalQuiet],
            quietProjects: f.quietProjects,
            archived: [f.archived, f.archivedProjects, f.archivedNoProject],
        };
        steps.push({
            step: "1. the Hub opens on the hub fixture at a board width and holds the initiative shapes the boards draw",
            ok:
                f.shown &&
                f.width >= MIN_WIDTH &&
                f.bar.includes("hub") &&
                f.projects >= MIN_PROJECTS &&
                f.busyMoved >= MIN_BUSY_MOVED &&
                f.busyQuiet >= MIN_BUSY_QUIET &&
                shapes.auto &&
                shapes.blocked &&
                shapes.ticketed >= 2 &&
                shapes.ticketInTitle &&
                shapes.deferred &&
                shapes.handPaused &&
                f.openAgent &&
                CONDUCTOR_STATES.every((s) => f.autonomyStates.includes(s)) &&
                f.opalMoved === 1 &&
                f.opalQuiet === 1 &&
                f.quietProjects >= MIN_QUIET_PROJECTS &&
                f.archivedNoProject &&
                f.archivedProjects >= 3,
            detail: JSON.stringify({ shown: f.shown, width: f.width, holds }),
        });
        steps.push(await groupedStep(h));
        steps.push(await statesStep(h));
        steps.push(await moreOpenStep(h));
        steps.push(await revealStep(h));
        steps.push(await regionStep(h));
        steps.push(await newButtonStep(h));
        steps.push(await chunkPreviewStep(h));
        steps.push(await createToastStep(h));
        steps.push(await selectedTrackStep(h));
        return steps;
    },
    async teardown(h) {
        await leaveHub(h);
    },
};

export const HUB_INITIATIVES_SCENARIOS = [hubInitiatives];
