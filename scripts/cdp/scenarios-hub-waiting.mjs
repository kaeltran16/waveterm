// hub-waiting: the Waiting tray under the toolbar's chip (board HubWaitingOpen of the Hub polish plan,
// docs/superpowers/plans/2026-12-03-hub-polish.md), on the "hub" fixture. Its blocked run is pointed at a run the arrange
// makes, so the tray's Open has a run to land on. The last step reads the live list: an agent at a prompt and a kickoff
// are in it, and what a lead has is not.
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { agentPage, closeTabs, makeLiveAgent, publishStatus } from "./agent-page-fixtures.mjs";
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
// the tray act steps wait on what they look for this long: 2 s failed with the machine at full load
const TRAY_WAIT_MS = 15000;

// what the hub fixture has waiting. Its other blocked run is its lead's, so the list leaves it out
const WAITING = 10;
const STATS = "1 ask · 4 unverified · 1 check-in · 1 review · 1 blocked run · 2 blocked chunks · oldest 3d";
const GROUPS = [
    "Asks1",
    "Unverified4Acknowledge 4",
    "Check-ins1",
    "Reviews1",
    "Blocked runs1",
    "Blocked chunks2",
];
const BLOCKED = "3 consecutive failures";
const LEADS_OWN = "Port the usage charts";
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

// the fixture over the arranged run, and the project its path title lies under
const seed = (h, { channelId, runId }) =>
    lookEval(h, `${TRAY_LIB}
        const { atoms } = await mod("app/store/global-atoms.ts");
        const hub = BRIEFING_FIXTURES.hub;
        BRIEFING_FIXTURES.hubWaiting = {
            ...hub,
            attention: hub.attention.map((a) => a.runid === HUB_FIXTURE.blockedRuns.listed ? { ...a, channelid: ${JSON.stringify(channelId)}, runid: ${JSON.stringify(runId)} } : a),
        };
        window.__hubWaitingCfg ??= globalStore.get(atoms.fullConfigAtom);
        globalStore.set(atoms.fullConfigAtom, {
            ...window.__hubWaitingCfg,
            projects: { waveterm: { path: HUB_FIXTURE.pathTitleRoot } },
        });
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
        delete BRIEFING_FIXTURES.hubWaitingRecord;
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
            blocked: part(row(${JSON.stringify(BLOCKED)}), "reason"),
            leadsOwn: row(${JSON.stringify(LEADS_OWN)}) != null,
        };
    `);
    await h.shot("cdp-shots/hub-waiting-2-open.png");
    await h.ev(`[...document.querySelectorAll('[data-jarvis-waiting-tray] [data-jarvis-brief-row]')].pop()?.scrollIntoView({ block: "end" })`);
    await h.shot("cdp-shots/hub-waiting-3-blocked.png");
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
            open.blocked.startsWith("5 of 9 tasks done.") &&
            !open.leadsOwn,
        detail: JSON.stringify({ closed, open }),
    };
}

async function actStep(h) {
    await holdRpc(h, "AckRunCommand");
    const acked = await lookEval(h, `${TRAY_LIB}
        row(${JSON.stringify(ACKED)})?.querySelector('[data-jarvis-queue-act="ack-run"]')?.click();
        const gone = await until(() => row(${JSON.stringify(ACKED)}) == null, ${TRAY_WAIT_MS});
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
        const gone = () => until(() => trayEl() == null, ${TRAY_WAIT_MS});
        await press("Escape", "Escape");
        const escape = { gone: await gone(), onHub: document.querySelector('[data-jarvis-region="brief"]') != null };
        document.querySelector('[data-jarvis-behind="unverified"]')?.click();
        const fromLine = await until(() => trayEl() != null, ${TRAY_WAIT_MS});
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
        row(${JSON.stringify(BLOCKED)})?.querySelector('[data-jarvis-queue-act="open"]')?.click();
        const tab = await until(() => ${HUB_RUN} != null, 8000);
        return { tab, text: flat(${HUB_RUN}).slice(0, 200), gone: await until(() => trayEl() == null, ${TRAY_WAIT_MS}) };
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

// a record that says it is blocked asks nobody: it is drawn under the sentence, and the chip stays clear
async function recordStep(h) {
    await lookEval(h, `${TRAY_LIB}
        const { empty, normal } = BRIEFING_FIXTURES;
        const [work] = normal.load.snapshot.state.projects;
        const snapshot = { ...empty.load.snapshot, state: { ...empty.load.snapshot.state, projects: [{ ...work, active: work.active.filter((a) => a.kind === "blocker"), shipped: [], delta: [] }] } };
        BRIEFING_FIXTURES.hubWaitingRecord = { ...empty, load: { ...empty.load, snapshot } };
        globalStore.set(briefingFixtureAtom, "hubWaitingRecord");
        await until(() => flat(chip()) === "all clear", 5000);
    `);
    await openWaitingTray(h);
    const got = await lookEval(h, `${TRAY_LIB}
        await until(() => rows().length === 1, 3000);
        return {
            chip: flat(chip()),
            count: flat(trayEl()?.querySelector("[data-jarvis-waiting-count]")),
            stats: flat(trayEl()?.querySelector("[data-jarvis-waiting-stats]")),
            absent: flat(trayEl()).includes(${JSON.stringify(ABSENT)}),
            groups: [...(trayEl()?.querySelectorAll("[data-jarvis-waiting-group]") ?? [])].map(flat),
            rows: rows().map(flat),
        };
    `);
    await h.shot("cdp-shots/hub-waiting-8b-record.png");
    await closeWaitingTray(h);
    return {
        step: "a blocked record is listed and not counted",
        ok:
            got.chip === "all clear" &&
            got.count === "0" &&
            got.stats === "" &&
            got.absent &&
            JSON.stringify(got.groups) === JSON.stringify(["Blocked records1"]) &&
            got.rows.length === 1,
        detail: JSON.stringify(got),
    };
}

const STOPPED_HEAD = "2 stopped · 1 failed · 2 asks";

// DEV_ATTENTION_ITEMS_KEY in frontend/app/view/agents/attentionstore.ts
const DEV_ITEMS_KEY = "wave:dev-attention-items";
const PERMISSION = "Allow this command? git status";
const KICKOFF_TITLE = "Verify hub-waiting averages";
const KICKOFF_TOPIC = "verify-hub-waiting";
const FINAL_FAILED = "verify hub-waiting: the final stage failed on the merged result";
const KICKOFF_FILE = {
    v: 1,
    title: KICKOFF_TITLE,
    spec: "",
    question: null,
    working: null,
    parts: [],
    history: [],
    done: true,
    check: null,
    run: null,
    kickoff: {
        effort: "verify-hub-waiting-effort",
        done: "Averages show per month.",
        notdoing: "No charts.",
        failedif: "A month is left out.",
        landing: "branch",
    },
};

// the items the server's list gains, read at once rather than at the next poll
const listItems = (h, items) =>
    agentPage(
        h,
        `const { loadAttention } = await mod("app/view/agents/attentionstore.ts");
        localStorage.setItem(${JSON.stringify(DEV_ITEMS_KEY)}, ${JSON.stringify(JSON.stringify(items))});
        await loadAttention();
        return true;`
    );

// two live agents with no process: one at a permission prompt, the other a conductor whose kickoff is ready to hand off
async function arrangeLive(h, ctx) {
    const dir = join(ctx.cwd, ".superpowers", "brainstorm", KICKOFF_TOPIC);
    mkdirSync(dir, { recursive: true });
    const file = join(dir, "brainstorm.json");
    writeFileSync(file, JSON.stringify(KICKOFF_FILE));
    ctx.live = { tabIds: [] };
    ctx.live.permission = await makeLiveAgent(h, ctx.live, "hub-waiting-permission");
    ctx.live.kickoff = await makeLiveAgent(h, ctx.live, "hub-waiting-conductor", { "session:brainstorm": file });
}

async function liveListStep(h, ctx) {
    const { permission, kickoff } = ctx.live;
    const read = () => lookEval(h, `${TRAY_LIB}
        const one = (text) => {
            const r = row(text);
            return r == null ? null : {
                kind: part(r, "kind"),
                reason: part(r, "reason"),
                where: part(r, "where"),
                acts: [...r.querySelectorAll("[data-jarvis-queue-act]")].map(flat),
            };
        };
        return {
            chip: Number(/^\\d+/.exec(flat(chip()))?.[0] ?? 0),
            count: Number(flat(trayEl()?.querySelector("[data-jarvis-waiting-count]"))),
            rows: rows().length,
            permission: one(${JSON.stringify(PERMISSION)}),
            kickoff: one(${JSON.stringify(KICKOFF_TITLE)}),
            final: one(${JSON.stringify(FINAL_FAILED)}),
        };
    `);
    await h.goto("jarvis");
    await openWaitingTray(h);
    const before = await read();
    await h.rpc("agentpermission", {
        oref: `block:${permission.blockId}`,
        toolname: "Bash",
        toolinput: JSON.stringify({ command: "git status" }),
        toolkey: "hub-waiting-bash",
        hassuggestions: true,
    });
    // the kickoff is the user's once the conductor's turn ends
    await publishStatus(h, ctx.live, kickoff.blockId, { state: "idle", hook: "Stop" });
    await listItems(h, [
        {
            kind: "agent-permission",
            key: `permission:block:${permission.blockId}`,
            oref: `tab:${permission.tabId}`,
            source: "agent",
            text: PERMISSION,
            action: "Answer",
            phaseidx: 0,
            waitingsince: Date.now(),
        },
        {
            kind: "dag-blocked",
            key: "dag-blocked:verify-hub-waiting",
            channelid: ctx.channelId,
            runid: ctx.runId,
            source: "verify hub-waiting",
            text: FINAL_FAILED,
            action: "Review",
            phaseidx: 0,
            waitingsince: Date.now(),
            leadhas: true,
        },
    ]);
    await lookEval(h, `${TRAY_LIB} await until(() => row(${JSON.stringify(PERMISSION)}) != null && row(${JSON.stringify(KICKOFF_TITLE)}) != null, 15000); await nap(500);`);
    const after = await read();
    await h.shot("cdp-shots/hub-waiting-11-live-list.png");
    // each opens where it is answered
    const open = async (text, shot) => {
        await h.goto("jarvis");
        await openWaitingTray(h);
        await lookEval(h, `${TRAY_LIB}
            await until(() => row(${JSON.stringify(text)}) != null, 5000);
            row(${JSON.stringify(text)})?.querySelector('[data-jarvis-queue-act]')?.click();
            await until(() => document.querySelector("[data-agent-header]") != null, 8000);
            await nap(900);
        `);
        await h.shot(`cdp-shots/hub-waiting-12-${shot}.png`);
        return agentPage(h, `
            const model = agentsModel();
            return { surface: globalStore.get(model.surfaceAtom), agent: globalStore.get(model.focusIdAtom), initiative: [...document.querySelectorAll("[data-workspace-tab]")].some((t) => t.checkVisibility() && /^Initiative/.test((t.textContent || "").trim())) };
        `);
    };
    const opened = { permission: await open(PERMISSION, "permission"), kickoff: await open(KICKOFF_TITLE, "kickoff") };
    return {
        step: "the live tray lists an agent's permission prompt and a kickoff that waits, the chip counts both, and neither has the final stage its lead has; each opens at its agent",
        ok:
            after.chip === before.chip + 2 &&
            after.count === after.chip &&
            after.rows === before.rows + 2 &&
            after.permission?.kind === "ask" &&
            after.permission.where.includes("hub-waiting-permission") &&
            after.permission.acts.join() === "Answer" &&
            after.kickoff?.kind === "brainstorm" &&
            after.kickoff.reason === "Ready to hand off" &&
            after.kickoff.acts.join() === "Open" &&
            after.final == null &&
            opened.permission.surface === "agent" &&
            opened.permission.agent === permission.tabId &&
            !opened.permission.initiative &&
            opened.kickoff.surface === "agent" &&
            opened.kickoff.agent === kickoff.tabId &&
            opened.kickoff.initiative,
        detail: JSON.stringify({ before, after, opened, ids: { permission: permission.tabId, kickoff: kickoff.tabId } }),
    };
}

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
        await seed(h, ctx);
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
        steps.push(await recordStep(h));
        steps.push(await stoppedRunStep(h, ctx));
        steps.push(await answerStep(h));
        await leaveStoppedHub(h, ctx);
        ctx.asker = null;
        await arrangeLive(h, ctx);
        steps.push(await liveListStep(h, ctx));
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
        await listItems(h, []).catch((e) => console.error(`hub-waiting teardown: ${e?.message ?? e}`));
        await h.ev(`localStorage.removeItem(${JSON.stringify(DEV_ITEMS_KEY)})`).catch(() => {});
        if (ctx.live) await closeTabs(h, ctx.live);
        await teardownFixtureRun(h, ctx, "hub-waiting");
    },
};

export const HUB_WAITING_SCENARIOS = [hubWaiting];
