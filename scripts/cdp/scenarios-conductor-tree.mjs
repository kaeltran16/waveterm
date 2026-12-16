// conductor-tree: a scenario of the conductor tree row plan (docs/superpowers/plans/2026-12-03-conductor-tree-row.md).
// The Agent tree from the `conductors` cockpit fixture: a conductor row with its runs and started agent nested under
// it (board Main), the row in each initiative state (board States), and the hard cases (board Cases). The roster goes
// through the dev roster (setRoster), the efforts through devmock's devMockEffortsAtom, and the fixture's dags and runs
// into the object store, as loadDevMockRoster does at boot. Conductor tabs are named as the conductor names them
// ("Conductor: <initiative title>"). The focused agent is the user's plain agent, so no conductor row reads selected.
//
// Steps: main, main-acting, main-menu, main-close, main-close-pauses, main-close-changed,
// main-close-unknown, main-landed, main-fold, main-focus-seeds, main-open-beside,
// pane-no-run-tabs, pane-file-joins, main-open, states, skipped, waits, cases-asking, cases-long, cases-leadless, gone.

import { SCENARIOS as COCKPIT_FIXTURES } from "../cockpit-fixtures/scenarios.mjs";
import { agentPage, focusAgent, restoreRoster, setRoster } from "./agent-page-fixtures.mjs";

const NAME = "conductor-tree";
const SHOT = (n, what) => `cdp-shots/${NAME}-${n}-${what}.png`;
const WAIT_MS = 10_000;
const COND = "cond-work";
const PAUSED = "cond-paused";
const FOCUS = "user-agent";
const STARTED = "cond-work-agent";
const LIVE_LEAD = "cond-work-lead";
const LANDED_LEADS = ["cond-work-landed-1", "cond-work-landed-2", "cond-work-landed-3"];
const LIVE_RUN = "Pause gate on run and worker starts";
const LIVE_WORKERS = ["Surface the gate in the run log", "Test the gate end to end"];
const USER_LEAD = "user-lead";
// the row padding agenttree.tsx's levelPad puts a row's leading column at: ROW_PAD_PX + LEVEL_PX * depth
const ROW_PAD_PX = 11;
const LEVEL_PX = 17;
const LONG = {
    title: "Detector on ClickHouse: shared AI feature layer, every entity screened",
    run: "Apply the anomaly_detector ClickHouse user via deploy.sh and record the grant",
    worker: "Grant ai_features_reader and record who holds it in the access ledger",
};

function fixture(now) {
    const f = COCKPIT_FIXTURES.conductors(now);
    const effortOf = (id) => f.efforts.find((e) => e.autonomy.conductor === `tab:${id}`);
    // a conductor's tab is named by the conductor (pkg/conductor), and cond-work starts at its prompt
    const agents = f.agents.map((a) =>
        effortOf(a.id)
            ? { ...a, name: `Conductor: ${effortOf(a.id).title}`, ...(a.id === COND ? { state: "idle" } : {}) }
            : a
    );
    return { ...f, agents, effort: effortOf(COND) };
}

// the tree's rows in order: kind, depth (from the padding the row draws at), the tab a session row is, and its text
const ROWS = `(() => {
    const flat = (el) => (el?.textContent ?? "").replace(/\\s+/g, " ").trim();
    return [...document.querySelectorAll("[data-agent-tree] [data-tree-row]")].map((w) => {
        const el = w.firstElementChild;
        const pad = parseFloat(getComputedStyle(el).paddingLeft);
        return { kind: w.dataset.treeRow, depth: Math.round((pad - ${ROW_PAD_PX}) / ${LEVEL_PX}), id: el.dataset.treeAgent ?? null, text: flat(el) };
    });
})()`;

// a conductor row as it draws: its mark, title, word or badge, fold chips, pane tag and line
const COND_ROW = (id) => `(() => {
    const flat = (el) => (el?.textContent ?? "").replace(/\\s+/g, " ").trim();
    const tone = (el) => el?.getAttribute("class")?.match(/\\btext-(muted|warning|success|accent|error)\\b/)?.[1] ?? null;
    const row = document.querySelector('[data-agent-tree] [data-tree-row="conductor"] > [data-tree-agent="${id}"]');
    if (row == null) return null;
    const mark = row.querySelector("svg[data-tree-mark]");
    const folds = [...row.querySelectorAll("button[aria-label]")].filter((b) => /^(Hide|Show) /.test(b.getAttribute("aria-label")));
    const chip = folds.find((b) => /^(Hide|Show) runs$/.test(b.getAttribute("aria-label")));
    const line = row.querySelector("[data-conductor-line]");
    const word = row.querySelector("[data-conductor-word]");
    const badge = [...row.querySelectorAll("span")].find((s) => /^\\d+ asking$/.test(flat(s)));
    return {
        mark: mark?.dataset.treeMark ?? null,
        compass: mark?.classList.contains("lucide-compass") ?? false,
        pulse: mark?.classList.contains("pulse-dot") ?? null,
        title: flat(row.querySelector(".text-ink-hi")),
        word: word ? { text: flat(word), tone: tone(word) } : null,
        badge: badge ? flat(badge) : null,
        chip: chip ? { text: flat(chip), aria: chip.getAttribute("aria-label") } : null,
        otherFolds: folds.filter((b) => b !== chip).map(flat),
        pane: row.querySelector("button[aria-pressed]") != null,
        line: line ? { text: flat(line), tone: tone(line), check: line.querySelector("svg") != null, title: line.getAttribute("title") } : null,
        tint: (row.getAttribute("class") ?? "").includes("bg-warning/[0.06]"),
    };
})()`;

const rows = (h) => h.ev(ROWS);
const condRow = (h, id = COND) => h.ev(COND_ROW(id));
const waitFor = (h, test) =>
    agentPage(h, `return until(() => { const rows = ${ROWS}; const cond = ${COND_ROW(COND)}; return (${test})(rows, cond); }, ${WAIT_MS});`);

// the rows a top-level row holds: everything after it until the next depth-0 row
function under(all, id) {
    const i = all.findIndex((r) => r.id === id && r.depth === 0);
    if (i < 0) return null;
    const end = all.findIndex((r, j) => j > i && r.depth === 0);
    return all.slice(i + 1, end < 0 ? undefined : end);
}

const putObjects = (h, objs) =>
    agentPage(
        h,
        `for (const o of ${JSON.stringify(objs)}) WOS.updateWaveObject({ updatetype: "update", otype: o.otype, oid: o.oid, obj: o });
        return true;`
    );

const setEfforts = (h, efforts) =>
    agentPage(
        h,
        `const D = await mod("app/view/agents/devmock.ts");
        globalStore.set(D.devMockEffortsAtom, ${JSON.stringify(efforts)});
        return true;`
    );

// the fixture roster with some tabs changed (or dropped, given null)
const roster = (h, f, over = {}) =>
    setRoster(
        h,
        f.agents.filter((a) => over[a.id] !== null).map((a) => (over[a.id] ? { ...a, ...over[a.id] } : a))
    );

const clearStartErrors = (h, f) =>
    agentPage(
        h,
        `const K = await mod("app/view/agents/agentcontrollerstore.ts");
        for (const b of ${JSON.stringify((f?.agents ?? []).map((a) => a.blockId))}) globalStore.set(K.getStartErrorAtom(b), undefined);
        return true;`
    );

const clickRow = (h, sel) =>
    agentPage(h, `const el = document.querySelector(${JSON.stringify(sel)}); el?.click(); return el != null;`);
const CHIP = `[data-agent-tree] [data-tree-agent="${COND}"] button[aria-label$=" runs"]`;
const LANDED = `[data-agent-tree] [data-tree-row="landed"] > div`;

// Opens the conductor's close dialog with the server's close check answered in the page: each answer once, the last one
// again ({ error } refuses it). The closes it sends are recorded, not sent, since the fixture's tabs are in no store,
// and the fixture's runs go into the loaded runs, where the dialog finds the live one. Returns the dialog's message.
const openClose = (h, f, answers) =>
    agentPage(
        h,
        `const { RpcApi } = await mod("app/store/wshclientapi.ts");
        const { WorkspaceService } = await mod("app/store/services.ts");
        const { cockpitRunsAtom } = await mod("app/view/agents/cockpitsessionstore.ts");
        const { confirmCloseSession } = await mod("app/view/agents/agentactions.ts");
        const answers = ${JSON.stringify(answers)};
        const closed = (window.__condTreeClosed = []);
        RpcApi.ConductorCloseCheckCommand = async () => {
            const a = answers.length > 1 ? answers.shift() : answers[0];
            if (a.error) throw new Error(a.error);
            return a;
        };
        RpcApi.AgentsCloseCommand = async (_c, d) => void closed.push(d.tab);
        WorkspaceService.CloseTab = async (_ws, id) => void closed.push(id);
        globalStore.set(cockpitRunsAtom, (prev) => ({ ...prev, byChannel: { ...prev.byChannel, ${JSON.stringify(NAME)}: ${JSON.stringify(f.runs)} } }));
        const model = agentsModel();
        confirmCloseSession(globalStore.get(model.agentsAtom).find((a) => a.id === "${COND}"), model);
        const message = () => document.body.innerText.match(/End the session for.*/)?.[0] ?? null;
        await until(() => message() != null, ${WAIT_MS});
        return message();`
    );
// confirms the open dialog and waits for what `done` (over the message and the closes sent) looks for
const confirmClose = (h, done) =>
    agentPage(
        h,
        `const message = () => document.body.innerText.match(/End the session for.*/)?.[0] ?? null;
        [...document.querySelectorAll("button")].find((b) => b.textContent.trim().startsWith("Close conductor"))?.click();
        const ok = await until(() => (${done})(message(), window.__condTreeClosed), ${WAIT_MS});
        return { ok, message: message(), closed: window.__condTreeClosed };`
    );
// puts the calls and the runs back and drops a dialog still open
const endClose = (h) =>
    agentPage(
        h,
        `const { RpcApi } = await mod("app/store/wshclientapi.ts");
        const { WorkspaceService } = await mod("app/store/services.ts");
        const { cockpitRunsAtom } = await mod("app/view/agents/cockpitsessionstore.ts");
        const { modalsModel } = await mod("app/store/modalmodel.ts");
        while (modalsModel.isModalOpen("ConfirmModal")) modalsModel.popModal();
        delete RpcApi.ConductorCloseCheckCommand;
        delete RpcApi.AgentsCloseCommand;
        delete WorkspaceService.CloseTab;
        delete window.__condTreeClosed;
        globalStore.set(cockpitRunsAtom, (prev) => {
            const { ${JSON.stringify(NAME)}: _fixture, ...byChannel } = prev.byChannel;
            return { ...prev, byChannel };
        });
        return true;`
    );

export const CONDUCTOR_TREE_SCENARIOS = [
    {
        name: NAME,
        surface: "agent",
        async arrange(h) {
            const ctx = {};
            try {
                await h.goto("agent");
                const f = fixture(Date.now());
                ctx.f = f;
                await agentPage(
                    h,
                    `const D = await mod("app/view/agents/devmock.ts");
                    const S = await mod("app/view/agents/runlineagestore.ts");
                    if (!("__condTreeEffortsPrev" in window)) window.__condTreeEffortsPrev = globalStore.get(D.devMockEffortsAtom);
                    if (!("__condTreeFoldsPrev" in window)) window.__condTreeFoldsPrev = globalStore.get(S.treeFoldsAtom);
                    return true;`
                );
                // dags before runs, and both before the roster, so the lineage reads them from the first frame
                await putObjects(h, [...f.dags, ...f.runs]);
                await setEfforts(h, f.efforts);
                // focused before the roster lands, so the surface never lands on a conductor and mounts its terminal
                await focusAgent(h, FOCUS);
                await roster(h, f);
                await focusAgent(h, FOCUS);
                // wavesrv refuses a fixture block's controller start, and that start error would tone a row's mark
                // error; the refusal arrives a moment after the surface mounts the focused agent's terminal
                await agentPage(h, `await nap(1500); return true;`);
                await clearStartErrors(h, f);
                const shown = await waitFor(
                    h,
                    `(rows, cond) => cond != null && cond.mark !== "error" && rows.some((r) => r.id === ${JSON.stringify(LIVE_LEAD)} && r.kind === "lead")`
                );
                if (!shown) {
                    throw new Error(`the conductor and its live run did not reach the tree: ${JSON.stringify(await rows(h))}`);
                }
            } catch (e) {
                ctx.arrangeError = String(e?.message ?? e);
            }
            return ctx;
        },
        async assert(h, ctx) {
            const steps = [];
            const rec = (step, ok, detail) => steps.push({ step, ok, detail });
            if (ctx.arrangeError != null) {
                rec("arrange the conductors fixture", false, ctx.arrangeError);
                return steps;
            }
            const { f } = ctx;
            const e = f.effort;
            const chunks = `${e.done}/${e.total} chunks`;
            const condTitle = `Conductor: ${e.title}`;

            // main
            await agentPage(h, `await nap(400); return true;`);
            const main = { cond: await condRow(h), rows: await rows(h) };
            await h.shot(SHOT(1, "main"));
            const nested = under(main.rows, COND) ?? [];
            const at = (pred) => nested.findIndex(pred);
            const leadAt = at((r) => r.id === LIVE_LEAD);
            const workersAt = LIVE_WORKERS.map((w) => at((r) => r.kind === "worker" && r.text.startsWith(w)));
            const startedAt = at((r) => r.id === STARTED);
            const landedAt = at((r) => r.kind === "landed");
            rec(
                "main: cond-work at its prompt with its live run and started agent at work reads an accent, still compass, `Conductor: <title>`, chip `4 runs` open and `{done}/{total} chunks` whose tooltip names the active chunk; under it the live run (depth 1), its two workers (depth 2), the started agent (depth 1), `3 runs landed` (depth 1), in that order; the user's run and agent at depth 0",
                main.cond?.compass &&
                    main.cond.mark === "accent" &&
                    main.cond.pulse === false &&
                    main.cond.title === condTitle &&
                    main.cond.chip?.text === "4 runs" &&
                    main.cond.chip.aria === "Hide runs" &&
                    main.cond.line?.text === chunks &&
                    main.cond.line.tone === "muted" &&
                    main.cond.line.title?.startsWith(e.activechunk) &&
                    leadAt >= 0 &&
                    nested[leadAt].depth === 1 &&
                    workersAt.every((i) => i > leadAt && nested[i].depth === 2) &&
                    startedAt > Math.max(...workersAt) &&
                    nested[startedAt].depth === 1 &&
                    landedAt === nested.length - 1 &&
                    nested[landedAt].depth === 1 &&
                    nested[landedAt].text === "3 runs landed" &&
                    main.rows.some((r) => r.id === USER_LEAD && r.depth === 0) &&
                    main.rows.some((r) => r.id === FOCUS && r.depth === 0),
                JSON.stringify(main)
            );

            // main-acting
            await roster(h, f, { [COND]: { state: "working" } });
            const actingOk = await waitFor(h, `(_rows, cond) => cond?.pulse === true`);
            const acting = await condRow(h);
            await h.shot(SHOT(2, "main-acting"));
            rec(
                "main-acting: cond-work working pulses its accent compass",
                actingOk && acting?.mark === "accent" && acting.pulse === true,
                JSON.stringify(acting)
            );
            await roster(h, f);

            // main-menu
            const menu = await agentPage(
                h,
                `const { contextMenuAtom, closeContextMenu } = await mod("app/store/contextmenu.ts");
                const row = document.querySelector('[data-agent-tree] [data-tree-agent="${COND}"]');
                if (!row) return { why: "no row" };
                row.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 60, clientY: 60 }));
                await until(() => globalStore.get(contextMenuAtom) != null, 2000);
                const labels = (globalStore.get(contextMenuAtom)?.items ?? []).map((i) => i.label).filter(Boolean);
                closeContextMenu();
                return { labels };`
            );
            rec(
                "main-menu: right-clicking the conductor row offers the plain agent row's menu (Rename, Pin, Close agent)",
                ["Rename", "Pin", "Close agent"].every((l) => menu?.labels?.includes(l)),
                JSON.stringify(menu)
            );

            // main-close
            await roster(h, f, { [STARTED]: { state: "idle", stopped: true } });
            await waitFor(h, `(rows) => rows.some((r) => r.id === ${JSON.stringify(STARTED)})`);
            const RUNS_ON = { outcome: "runs-on", state: "auto" };
            const PAUSES = { outcome: "pauses", state: "auto" };
            const RUNS_ON_LINE = `The initiative keeps running. Arc opens a conductor again for run “${LIVE_RUN}”.`;
            const PAUSES_LINE = "It is at work, so closing it pauses the initiative. Resume continues it.";
            const asked = await openClose(h, f, [RUNS_ON]);
            await h.shot(SHOT(11, "main-close"));
            const closing = await confirmClose(h, `(_message, closed) => closed.includes("${COND}")`);
            await endClose(h);
            rec(
                "main-close: closing the conductor at its prompt names its 3 finished runs and 1 finished agent and says the initiative keeps running and which live run opens a conductor again; it closes the finished ones and then its own tab, and leaves the live run",
                asked?.includes("3 finished runs and 1 finished agent") &&
                    asked.endsWith(RUNS_ON_LINE) &&
                    closing?.closed.at(-1) === COND &&
                    closing.closed[0] === STARTED &&
                    LANDED_LEADS.every((id) => closing.closed.includes(id)) &&
                    !closing.closed.includes(LIVE_LEAD),
                JSON.stringify({ asked, closing })
            );

            // main-close-pauses
            const pauses = await openClose(h, f, [PAUSES]);
            await h.shot(SHOT(12, "main-close-pauses"));
            await endClose(h);
            rec(
                "main-close-pauses: closing a conductor at work says it pauses the initiative and that Resume continues it",
                pauses?.includes(PAUSES_LINE),
                JSON.stringify(pauses)
            );

            // main-close-changed
            const before = await openClose(h, f, [RUNS_ON, PAUSES]);
            const changed = await confirmClose(h, `(message) => message?.includes(${JSON.stringify(PAUSES_LINE)})`);
            await h.shot(SHOT(13, "main-close-changed"));
            await endClose(h);
            rec(
                "main-close-changed: a conductor that starts a turn while its dialog is open gets the dialog again at the confirm, with the pausing line, and nothing is closed",
                before?.endsWith(RUNS_ON_LINE) && changed?.ok && changed.closed.length === 0,
                JSON.stringify({ before, changed })
            );

            // main-close-unknown
            const unknown = await openClose(h, f, [{ error: "the store is busy" }]);
            await h.shot(SHOT(14, "main-close-unknown"));
            await endClose(h);
            rec(
                "main-close-unknown: a close check that fails says Arc could not tell, and why",
                unknown?.includes("Arc could not tell what this does to the initiative: the store is busy."),
                JSON.stringify(unknown)
            );
            await roster(h, f);

            // main-landed
            const landedDepths = (all) => LANDED_LEADS.map((id) => all.find((r) => r.id === id)?.depth ?? null);
            await clickRow(h, LANDED);
            const openedOk = await waitFor(
                h,
                `(rows) => ${JSON.stringify(LANDED_LEADS)}.every((id) => rows.some((r) => r.id === id))`
            );
            const opened = await rows(h);
            await h.shot(SHOT(3, "main-landed"));
            await clickRow(h, LANDED);
            const closedOk = await waitFor(
                h,
                `(rows) => !${JSON.stringify(LANDED_LEADS)}.some((id) => rows.some((r) => r.id === id))`
            );
            const openedUnder = under(opened, COND) ?? [];
            const landedRowAt = openedUnder.findIndex((r) => r.kind === "landed");
            rec(
                "main-landed: clicking `3 runs landed` lists the three landed runs at depth 1 under it; clicking again hides them",
                openedOk &&
                    closedOk &&
                    JSON.stringify(landedDepths(opened)) === JSON.stringify([1, 1, 1]) &&
                    LANDED_LEADS.every((id) => openedUnder.findIndex((r) => r.id === id) > landedRowAt),
                JSON.stringify({ opened: openedUnder, closed: under(await rows(h), COND) })
            );

            // main-fold
            await clickRow(h, CHIP);
            // the rows fade out before they leave the DOM, longer on a busy machine
            const foldOk = await waitFor(
                h,
                `(rows, cond) => cond?.chip?.aria === "Show runs" && !rows.some((r) => r.id === ${JSON.stringify(LIVE_LEAD)} || r.id === ${JSON.stringify(STARTED)} || r.text === "3 runs landed")`
            );
            const folded = { cond: await condRow(h), under: under(await rows(h), COND) };
            await h.shot(SHOT(4, "main-fold"));
            await clickRow(h, CHIP);
            await waitFor(h, `(_rows, cond) => cond?.chip?.aria === "Hide runs"`);
            rec(
                "main-fold: clicking the chip hides every row under the conductor and its aria reads `Show runs`",
                foldOk && folded.cond?.chip?.aria === "Show runs" && folded.under?.length === 0,
                JSON.stringify(folded)
            );

            // main-open
            const oid = e.oref.replace(/^effort:/, "");
            const open = await agentPage(
                h,
                `const E = await mod("app/view/jarvis/effortstore.ts");
                const J = await mod("app/view/jarvis/jarvissubjectstore.ts");
                const model = agentsModel();
                const oref = ${JSON.stringify(e.oref)};
                window.__condTreeSubjectPrev = { persisted: globalStore.get(J.persistedSubjectAtom) };
                const cache = new Map(globalStore.get(E.effortDetailAtom));
                cache.set(oref, { otype: "effort", oid: ${JSON.stringify(oid)}, version: 1, title: ${JSON.stringify(e.title)}, project: "waveterm", status: "active", chunks: [], createdts: Date.now(), updatedts: Date.now() });
                globalStore.set(E.effortDetailAtom, cache);
                // in Terminal view the conductor has no pane to open the tab beside, so the line opens the Brief
                const R = await mod("app/view/agents/renderedmode.ts");
                window.__condTreeViewPrev = globalStore.get(R.viewModeAtom(${JSON.stringify(COND)}));
                globalStore.set(R.viewModeAtom(${JSON.stringify(COND)}), "terminal");
                const before = globalStore.get(model.focusIdAtom);
                document.querySelector('[data-agent-tree] [data-tree-agent="${COND}"] [data-conductor-line]')?.click();
                const opened = await until(() => globalStore.get(model.surfaceAtom) === "jarvis", ${WAIT_MS});
                const W = await mod("app/view/agents/workspacestore.ts");
                return { opened, hubTab: globalStore.get(W.workspaceAtom("hub")).active, before, after: globalStore.get(model.focusIdAtom) };`
            );
            await h.shot(SHOT(5, "main-open"));
            await agentPage(
                h,
                `const E = await mod("app/view/jarvis/effortstore.ts");
                const J = await mod("app/view/jarvis/jarvissubjectstore.ts");
                const prev = window.__condTreeSubjectPrev;
                if (prev) {
                    globalStore.set(J.persistedSubjectAtom, prev.persisted);
                    delete window.__condTreeSubjectPrev;
                }
                // the line opened the initiative as a tab in Hub's pane
                (await mod("app/view/agents/workspacestore.ts")).closeWorkspaceTab("hub", ${JSON.stringify(`initiative:${oid}`)});
                const cache = new Map(globalStore.get(E.effortDetailAtom));
                cache.delete(${JSON.stringify(e.oref)});
                globalStore.set(E.effortDetailAtom, cache);
                globalStore.set(agentsModel().surfaceAtom, "agent");
                return true;`
            );
            // main-focus-seeds: in Rendered view the handed-off conductor's first focus opens its Conductor tab, the
            // Initiative tab behind it; closed, they stay closed on the next focus. main-open-beside: then the line opens
            // the Initiative tab again beside the transcript
            const beside = await agentPage(
                h,
                `const R = await mod("app/view/agents/renderedmode.ts");
                const W = await mod("app/view/agents/workspacestore.ts");
                const model = agentsModel();
                const cond = ${JSON.stringify(COND)};
                const key = ${JSON.stringify(`initiative:${oid}`)};
                const conductorKey = ${JSON.stringify(`conductor:${oid}`)};
                const pane = () => globalStore.get(W.workspaceAtom(cond));
                const active = () => pane().active;
                W.forgetFinishedRows([cond]);
                W.closeWorkspaceTab(cond, conductorKey);
                W.closeWorkspaceTab(cond, key);
                globalStore.set(R.viewModeAtom(cond), "rendered");
                document.querySelector('[data-agent-tree] [data-tree-agent="' + cond + '"]')?.click();
                const seeded = await until(() => active() === conductorKey, ${WAIT_MS});
                const seededTabs = pane().tabs.map((t) => t.kind);
                W.closeWorkspaceTab(cond, conductorKey);
                W.closeWorkspaceTab(cond, key);
                globalStore.set(model.focusIdAtom, ${JSON.stringify(FOCUS)});
                await nap(300);
                document.querySelector('[data-agent-tree] [data-tree-agent="' + cond + '"]')?.click();
                await nap(600);
                const reseeded = pane().tabs.some((t) => t.kind === "conductor" || t.kind === "initiative");
                document.querySelector('[data-agent-tree] [data-tree-agent="' + cond + '"] [data-conductor-line]')?.click();
                const tabbed = await until(() => active() === key, ${WAIT_MS});
                await nap(400);
                return { seeded, seededTabs, reseeded, tabbed, focus: globalStore.get(model.focusIdAtom), surface: globalStore.get(model.surfaceAtom), tabShown: document.querySelector("[data-workspace-initiative]") != null };`
            );
            await h.shot(SHOT(5, "main-open-beside"));
            // pane-no-run-tabs: the conductor's pane, seeded again, refuses a pushed Run tab, and openBeside with one
            // lands on the run's lead row instead. pane-file-joins: a File tab joins after the Conductor and Initiative
            // tabs, closable
            const paneRun = f.runs.find((r) => r.effortref?.effortoid && r.title === e.activechunk);
            const PANE_TABS = `[...document.querySelectorAll("[data-workspace-tab]")].map((el) => ({ key: el.dataset.workspaceTab, close: el.querySelector("[data-workspace-tab-close]") != null }))`;
            const noRun = await agentPage(
                h,
                `const W = await mod("app/view/agents/workspacestore.ts");
                const model = agentsModel();
                const cond = ${JSON.stringify(COND)};
                const run = { kind: "run", runId: ${JSON.stringify(paneRun?.oid)}, view: "tasks" };
                W.forgetFinishedRows([cond]);
                globalStore.set(model.focusIdAtom, ${JSON.stringify(FOCUS)});
                await nap(300);
                document.querySelector('[data-agent-tree] [data-tree-agent="' + cond + '"]')?.click();
                await until(() => globalStore.get(W.workspaceAtom(cond)).tabs[0]?.kind === "conductor", ${WAIT_MS});
                // the closed tabs slide out before they leave the DOM, longer on a busy machine
                await until(() => ${PANE_TABS}.length === 2, ${WAIT_MS});
                const before = ${PANE_TABS};
                const shown = globalStore.get(W.workspaceAtom(cond)).active;
                W.pushWorkspaceTab(cond, run);
                await nap(300);
                const pushed = ${PANE_TABS};
                const opened = W.openBeside(model, cond, run);
                const focused = await until(() => globalStore.get(model.focusIdAtom) === ${JSON.stringify(LIVE_LEAD)}, ${WAIT_MS});
                // the surface's swap to the lead settles before the shot
                await nap(800);
                return { before, shown, pushed, opened, focused, store: globalStore.get(W.workspaceAtom(cond)).tabs.map((t) => t.kind) };`
            );
            await h.shot(SHOT(5, "pane-no-run-tabs"));
            const initiativeKey = `initiative:${oid}`;
            const conductorKey = `conductor:${oid}`;
            rec(
                "pane-no-run-tabs: cond-work in Rendered view shows its pane with the Conductor tab first and active and the Initiative tab second, neither with a close control; a pushed Run tab adds none, and openBeside with its live run's tab adds none and focuses that run's lead row",
                noRun?.before?.[0]?.key === conductorKey &&
                    noRun.before[0].close === false &&
                    noRun.shown === conductorKey &&
                    noRun.before[1]?.key === initiativeKey &&
                    noRun.before[1].close === false &&
                    noRun.pushed[0]?.key === conductorKey &&
                    !noRun.pushed.some((t) => t.key.startsWith("run:")) &&
                    !noRun.store.includes("run") &&
                    noRun.opened === true &&
                    noRun.focused === true,
                JSON.stringify(noRun)
            );
            const fileJoins = await agentPage(
                h,
                `const W = await mod("app/view/agents/workspacestore.ts");
                const cond = ${JSON.stringify(COND)};
                document.querySelector('[data-agent-tree] [data-tree-agent="' + cond + '"]')?.click();
                await until(() => globalStore.get(agentsModel().focusIdAtom) === cond, ${WAIT_MS});
                W.pushWorkspaceTab(cond, { kind: "file", path: "README.md", line: null });
                await until(() => document.querySelector('[data-workspace-tab="file:README.md"]') != null, ${WAIT_MS});
                // the refocused pane's tabs settle in before the shot
                await nap(800);
                return ${PANE_TABS};`
            );
            await h.shot(SHOT(5, "pane-file-joins"));
            await agentPage(
                h,
                `const W = await mod("app/view/agents/workspacestore.ts");
                W.closeWorkspaceTab(${JSON.stringify(COND)}, "file:README.md");
                return true;`
            );
            rec(
                "pane-file-joins: a pushed File tab sits after the Conductor and Initiative tabs, which stay first with no close, and the File tab has one",
                fileJoins?.length === 3 &&
                    fileJoins[0].key === conductorKey &&
                    fileJoins[0].close === false &&
                    fileJoins[1].key === initiativeKey &&
                    fileJoins[1].close === false &&
                    fileJoins[2].key === "file:README.md" &&
                    fileJoins[2].close === true,
                JSON.stringify(fileJoins)
            );
            await agentPage(
                h,
                `const R = await mod("app/view/agents/renderedmode.ts");
                const W = await mod("app/view/agents/workspacestore.ts");
                W.closeWorkspaceTab(${JSON.stringify(COND)}, ${JSON.stringify(`conductor:${oid}`)});
                W.closeWorkspaceTab(${JSON.stringify(COND)}, ${JSON.stringify(`initiative:${oid}`)});
                globalStore.set(R.viewModeAtom(${JSON.stringify(COND)}), window.__condTreeViewPrev);
                delete window.__condTreeViewPrev;
                return true;`
            );
            await focusAgent(h, FOCUS);
            await clearStartErrors(h, f);
            rec(
                "main-focus-seeds: in Rendered view the handed-off conductor's first focus opens its Conductor tab with the Initiative tab second, and once closed a later focus leaves them closed",
                beside?.seeded === true && beside.seededTabs.join(",") === "conductor,initiative" && beside.reseeded === false,
                JSON.stringify(beside)
            );
            rec(
                "main-open-beside: in Rendered view clicking the chunk line focuses the conductor and opens its Initiative tab beside the transcript, staying on the Agent surface",
                beside?.tabbed === true && beside.tabShown && beside.focus === COND && beside.surface === "agent",
                JSON.stringify(beside)
            );
            rec(
                "main-open: in Terminal view clicking the chunk line opens the initiative as a tab in Hub's pane and leaves the focused agent unchanged",
                open?.opened === true &&
                    open.hubTab === `initiative:${oid}` &&
                    open.before === FOCUS &&
                    open.after === FOCUS,
                JSON.stringify(open)
            );

            // lean: a shell task of the conductor's own nests under it but puts no chip on its row, nor does a pane tag
            await agentPage(
                h,
                `const T = await mod("app/view/agents/shelltasksstore.ts");
                globalStore.set(T.shellTasksByIdAtom, (prev) => ({ ...prev,
                    [${JSON.stringify(COND)}]: [{ id: "ct1", kind: "shell", description: "wsh agents wait 8d46a073" }] }));
                return true;`
            );
            const taskShown = await agentPage(
                h,
                `return until(() => document.querySelector('[data-agent-tree] [data-shell-task="ct1"]') != null, ${WAIT_MS});`
            );
            await agentPage(h, `await nap(300); return true;`);
            const lean = { cond: await condRow(h), taskShown };
            await h.shot(SHOT(6, "lean"));
            await agentPage(
                h,
                `const T = await mod("app/view/agents/shelltasksstore.ts");
                globalStore.set(T.shellTasksByIdAtom, (prev) => { const { [${JSON.stringify(COND)}]: _, ...rest } = prev; return rest; });
                return true;`
            );
            rec(
                "lean: with a shell task of its own, the conductor row shows its full title, the `4 runs` chip and no other fold chip or pane tag, while the task still lists under it",
                lean.cond?.title === condTitle &&
                    lean.cond.chip?.text === "4 runs" &&
                    lean.cond.otherFolds.length === 0 &&
                    lean.cond.pane === false &&
                    lean.taskShown === true,
                JSON.stringify(lean)
            );

            // states: each autonomy state's mark, word, line and tint, cond-work at its prompt with its live run: a kickoff
            // there is your turn, so its mark is amber and still
            const withState = (autonomy, over = {}) =>
                f.efforts.map((x) => (x === e ? { ...x, ...over, autonomy: { ...x.autonomy, ...autonomy } } : x));
            const states = [
                ["kickoff", {}, {}, { mark: "warning", word: null, line: "kickoff", lineTone: "muted" }],
                ["auto", {}, {}, { mark: "accent", word: null, line: chunks, lineTone: "muted" }],
                [
                    "checkin",
                    { baseline: 12 },
                    {},
                    {
                        mark: "warning",
                        word: { text: "check-in", tone: "warning" },
                        line: `plan grew from 12 to ${e.total} chunks`,
                        lineTone: "warning",
                        tint: true,
                    },
                ],
                ["paused", {}, {}, { mark: "muted", word: null, line: chunks, lineTone: "muted" }],
                ["usage", {}, {}, { mark: "muted", word: null, line: chunks, lineTone: "muted" }],
                ["stopped", {}, {}, { mark: "muted", word: null, line: chunks, lineTone: "muted" }],
                ["review", {}, {}, { mark: "muted", word: null, line: chunks, lineTone: "muted" }],
                [
                    "done",
                    {},
                    { done: e.total, activechunk: "" },
                    { mark: "success", word: null, line: `${e.total}/${e.total} chunks done`, lineTone: "success", check: true },
                ],
            ];
            const seen = [];
            for (const [i, [state, autonomy, over, want]] of states.entries()) {
                await setEfforts(h, withState({ state, ...autonomy }, over));
                await waitFor(h, `(_rows, cond) => cond?.line?.text === ${JSON.stringify(want.line)}`);
                await agentPage(h, `await nap(300); return true;`);
                const got = await condRow(h);
                await h.shot(SHOT(6, `states-${i + 1}-${state}`));
                const ok =
                    got?.mark === want.mark &&
                    got.pulse === false &&
                    JSON.stringify(got.word) === JSON.stringify(want.word) &&
                    got.line?.text === want.line &&
                    got.line.tone === want.lineTone &&
                    got.line.check === (want.check ?? false) &&
                    got.tint === (want.tint ?? false);
                seen.push({ state, ok, got });
            }
            await setEfforts(h, f.efforts);
            rec(
                "states: kickoff, auto, checkin, paused, usage, stopped, review, done each show the States board's mark tone and line, a word only at check-in (tinted; done green with its check)",
                seen.every((s) => s.ok),
                JSON.stringify(seen)
            );

            // skipped: a skipped chunk is out of the count, so a plan finished by skipping reads whole
            const chunkStates = ["done", "done", "done", "skipped"].map((status, i) => ({ id: `c-${i}`, label: `chunk ${i}`, status }));
            await setEfforts(h, withState({ state: "auto" }, { chunks: chunkStates, done: 3, total: 4 }));
            await waitFor(h, `(_rows, cond) => cond?.line?.text === "3/3 chunks"`);
            const skipped = await condRow(h);
            await h.shot(SHOT(6, "skipped"));
            await setEfforts(h, f.efforts);
            rec(
                "skipped: with three chunks done and one skipped the line reads 3/3 chunks",
                skipped?.line?.text === "3/3 chunks",
                JSON.stringify(skipped)
            );

            // waits: cond-work's start was refused for CPU. With nothing of it at work its line says so; with its started
            // agent or itself at work it reads its chunks
            const gatewait = { resource: "cpu", project: "c:\\\\arc", role: "worker", ts: Date.now() - 4 * 60_000 };
            await setEfforts(h, withState({ state: "auto", gatewait }));
            const helped = await waitFor(h, `(_rows, cond) => cond?.line?.text === ${JSON.stringify(chunks)}`);
            await roster(h, f, { [STARTED]: { state: "idle" } });
            const waitsOk = await waitFor(h, `(_rows, cond) => cond?.line?.text === "waiting for CPU"`);
            await agentPage(h, `await nap(300); return true;`);
            const waits = await condRow(h);
            await h.shot(SHOT(6, "waits"));
            await roster(h, f, { [COND]: { state: "working" } });
            const waitsActing = await waitFor(h, `(_rows, cond) => cond?.pulse === true && cond.line?.text === ${JSON.stringify(chunks)}`);
            const atWork = await condRow(h);
            await roster(h, f);
            await setEfforts(h, f.efforts);
            rec(
                "waits: with a start refused for CPU, cond-work reads its chunks while its started agent works, `waiting for CPU` with its chunk count in the tooltip once nothing does, and its chunks again while it works",
                helped &&
                    waitsOk && waits?.line?.tone === "muted" && waits.line.title?.startsWith(chunks) && waits.word === null && waitsActing,
                JSON.stringify({ helped, waits, atWork })
            );

            // cases-asking: folded with a worker under it asking
            await roster(h, f, { "cond-work-w4": { state: "asking" } });
            await clickRow(h, CHIP);
            const askOk = await waitFor(h, `(_rows, cond) => cond?.chip?.aria === "Show runs" && cond.badge != null`);
            const asking = await condRow(h);
            await h.shot(SHOT(7, "cases-asking"));
            await clickRow(h, CHIP);
            await waitFor(h, `(_rows, cond) => cond?.chip?.aria === "Hide runs"`);
            await roster(h, f);
            rec(
                "cases-asking: folded with a worker under it asking shows `1 asking` beside the title",
                askOk && asking?.badge === "1 asking" && asking.chip?.aria === "Show runs",
                JSON.stringify(asking)
            );

            // cases-long: long initiative, run and worker names, three levels deep, inside the 248 px tree
            const liveRun = f.runs.find((r) => r.effortref?.effortoid && r.title === e.activechunk);
            const liveDag = f.dags.find((d) => d.runid === liveRun?.oid);
            const bump = (o, v) => ({ ...o, version: o.version + v });
            await putObjects(h, [
                bump({ ...liveDag, tasks: liveDag.tasks.map((t) => (t.label === LIVE_WORKERS[0] ? { ...t, label: LONG.worker } : t)) }, 1),
                bump({ ...liveRun, title: LONG.run, goal: LONG.run }, 1),
            ]);
            await setEfforts(h, f.efforts.map((x) => (x === e ? { ...x, title: LONG.title } : x)));
            await roster(h, f, { [COND]: { name: `Conductor: ${LONG.title}` } });
            await waitFor(h, `(rows) => rows.some((r) => r.kind === "worker" && r.text.startsWith(${JSON.stringify(LONG.worker)}))`);
            await agentPage(h, `await nap(400); return true;`);
            const long = await agentPage(
                h,
                `const tree = document.querySelector("[data-agent-tree]");
                const scroller = tree.querySelector(".overflow-y-auto");
                const right = tree.getBoundingClientRect().right;
                const title = (el) => el?.querySelector(".text-ink-hi");
                const rows = [...tree.querySelectorAll("[data-tree-row]")].map((w) => w.firstElementChild);
                const pick = [
                    rows.find((el) => el.dataset.treeAgent === ${JSON.stringify(COND)}),
                    rows.find((el) => el.dataset.treeAgent === ${JSON.stringify(LIVE_LEAD)}),
                    rows.find((el) => flat(title(el)).startsWith(${JSON.stringify(LONG.worker)})),
                ];
                return {
                    treeWidth: tree.getBoundingClientRect().width,
                    overflow: scroller.scrollWidth - scroller.clientWidth,
                    titles: pick.map((el) => {
                        const t = title(el);
                        return t ? { text: flat(t), truncated: t.scrollWidth > t.clientWidth, inside: t.getBoundingClientRect().right <= right, pad: parseFloat(getComputedStyle(el).paddingLeft) } : null;
                    }),
                };`
            );
            await h.shot(SHOT(8, "cases-long"));
            await putObjects(h, [bump(liveDag, 2), bump(liveRun, 2)]);
            await setEfforts(h, f.efforts);
            await roster(h, f);
            rec(
                "cases-long: a long initiative title and long run and worker names truncate inside the 248 px tree, three levels deep, with no horizontal overflow",
                long?.treeWidth === 248 &&
                    long.overflow === 0 &&
                    long.titles.every((t) => t?.truncated && t.inside) &&
                    JSON.stringify(long.titles.map((t) => Math.round((t.pad - ROW_PAD_PX) / LEVEL_PX))) === "[0,1,2]",
                JSON.stringify(long)
            );

            // cases-leadless
            const leadless = under(await rows(h), PAUSED);
            await agentPage(
                h,
                `document.querySelector('[data-agent-tree] [data-tree-agent="${PAUSED}"]')?.scrollIntoView({ block: "center" }); await nap(200); return true;`
            );
            await h.shot(SHOT(9, "cases-leadless"));
            rec(
                "cases-leadless: cond-paused lists its leadless run at depth 1 with `no lead yet`",
                leadless?.[0]?.kind === "run" && leadless[0].depth === 1 && leadless[0].text.includes("no lead yet"),
                JSON.stringify(leadless)
            );

            // gone: with cond-work out of the roster its runs are top-level rows
            await roster(h, f, { [COND]: null });
            const goneOk = await waitFor(h, `(rows) => !rows.some((r) => r.id === ${JSON.stringify(COND)}) && rows.some((r) => r.id === ${JSON.stringify(LIVE_LEAD)} && r.depth === 0)`);
            const gone = await rows(h);
            await h.shot(SHOT(10, "gone"));
            await roster(h, f);
            rec(
                "gone: with cond-work removed from the roster its runs are top-level rows",
                goneOk &&
                    [LIVE_LEAD, ...LANDED_LEADS].every((id) => gone.some((r) => r.id === id && r.kind === "lead" && r.depth === 0)) &&
                    !gone.some((r) => r.kind === "landed" && r.text === "3 runs landed"),
                JSON.stringify(gone)
            );
            return steps;
        },
        async teardown(h, ctx) {
            try {
                const f = ctx.f;
                await agentPage(
                    h,
                    `const D = await mod("app/view/agents/devmock.ts");
                    const S = await mod("app/view/agents/runlineagestore.ts");
                    if ("__condTreeEffortsPrev" in window) {
                        globalStore.set(D.devMockEffortsAtom, window.__condTreeEffortsPrev);
                        delete window.__condTreeEffortsPrev;
                    }
                    if ("__condTreeFoldsPrev" in window) {
                        globalStore.set(S.treeFoldsAtom, window.__condTreeFoldsPrev);
                        delete window.__condTreeFoldsPrev;
                    }
                    for (const o of ${JSON.stringify([...(f?.runs ?? []), ...(f?.dags ?? [])].map((o) => [o.otype, o.oid]))}) {
                        WOS.updateWaveObject({ updatetype: "delete", otype: o[0], oid: o[1] });
                    }
                    return true;`
                );
                // a fixture session focused on the Agent surface keeps the start error wavesrv's refusal of its block
                // left, which reads it idle in a later arrange
                await clearStartErrors(h, f);
                await endClose(h);
            } catch (e) {
                console.error(`${NAME}: clearing the fixture state failed: ${e?.message ?? e}`);
            }
            await restoreRoster(h);
        },
    },
];
