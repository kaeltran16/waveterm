// Brief polish scenarios: the initiatives and record/graph polish sweeps.
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
    HUB_PANE_SEL,
    MIN_FONT_PX,
    PEEKS_ESC,
    floorStep,
    hubRest,
    initiativeTabOf,
    pickInitiativeMenu,
    polishNap,
    polishReload,
    polishWaitFor,
    teardownFixtureRun,
} from "./scenarios-shared.mjs";

// --- brief-initiatives-polish: a staged and a flat initiative, their tabs' Plan and Timeline ---------
// Two throwaway efforts made over RPC: one staged (with an unstaged tail), one flat whose chunks hold a
// note-carrying status change, a bare one, and a long note. Each opens as its tab in Hub's pane, and every view it
// shows is swept for text under MIN_FONT_PX.
const POLISH_STAGED = "verify initiatives polish · staged";
const POLISH_FLAT = "verify initiatives polish · flat";
const POLISH_ADDED = "F4 added by the scenario";
const polishRow = (title) =>
    `[...document.querySelectorAll('[data-jarvis-brief-row="initiative"]')].find((r) => r.innerText.includes(${JSON.stringify(title)}))`;
// the initiative's Plan, inside its tab
const polishPlan = (title) => `${initiativeTabOf(title)}?.querySelector('[data-hub-plan]')`;
// a Plan row by its chunk label; its button opens the chunk in place
const polishChunk = (title, label) =>
    `[...(${polishPlan(title)}?.querySelectorAll('[role="listitem"]') ?? [])].find((r) => (r.querySelector("button[aria-expanded]")?.textContent ?? "").includes(${JSON.stringify(label)}))`;

// every element whose own text is under the floor; svg is drawn, not read
const polishSweep = (rootExpr) => `(() => {
    const root = ${rootExpr};
    if (!root) return null;
    const offenders = [];
    let seen = 0;
    for (const el of [root, ...root.querySelectorAll('*')]) {
        if (el.closest('svg')) continue;
        const own = [...el.childNodes].some((n) => n.nodeType === 3 && n.data.trim() !== '');
        if (!own) continue;
        seen++;
        if (parseFloat(getComputedStyle(el).fontSize) < ${MIN_FONT_PX}) {
            const text = [...el.childNodes].filter((n) => n.nodeType === 3).map((n) => n.data).join('').trim();
            offenders.push({ tag: el.tagName.toLowerCase(), cls: String(el.className).slice(0, 80), text: text.slice(0, 40) });
        }
    }
    return { seen, offenders: offenders.slice(0, 5), count: offenders.length };
})()`;
const sweptOk = (s) => s != null && s.seen > 0 && s.count === 0;

export const briefInitiativesPolish = {
    name: "brief-initiatives-polish",
    surface: "jarvis",
    async arrange(h) {
        const ctx = { oids: [] };
        // a throw past this point still returns ctx, so teardown removes whatever was already made
        try {
            const staged = await h.rpc("effortcreate", {
                title: POLISH_STAGED,
                chunks: [{ label: "S1" }, { label: "S2" }, { label: "U1" }],
            });
            ctx.staged = staged.effortoid;
            ctx.oids.push(ctx.staged);
            await h.rpc("effortmutate", {
                effortoid: ctx.staged,
                author: "you",
                ops: [
                    { op: "setChunkStage", chunk: "S1", stage: "Stage one" },
                    { op: "setChunkStage", chunk: "S2", stage: "Stage one" },
                ],
            });
            const flat = await h.rpc("effortcreate", {
                title: POLISH_FLAT,
                chunks: [{ label: "F1" }, { label: "F2" }, { label: "F3" }],
            });
            ctx.flat = flat.effortoid;
            ctx.oids.push(ctx.flat);
            await h.rpc("effortmutate", {
                effortoid: ctx.flat,
                author: "you",
                ops: [
                    {
                        op: "setChunkStatus",
                        chunk: "F1",
                        status: "done",
                        note: "Landed the first slice. The rest waits on review. Nothing else moved.",
                    },
                    { op: "setChunkStatus", chunk: "F2", status: "active" },
                    {
                        op: "appendNote",
                        chunk: "F2",
                        note:
                            "Started on the second slice. " +
                            "It touches the feed model, the view and the scenario, and each of those reads the others. ".repeat(12),
                    },
                ],
            });
        } catch (e) {
            ctx.arrangeError = String(e?.message ?? e);
        }
        return ctx;
    },
    async assert(h, ctx) {
        const steps = [];
        const rec = (step, ok, detail) => steps.push({ step, ok, detail });
        if (ctx.arrangeError != null) {
            rec("0. the two initiatives were made", false, ctx.arrangeError);
            return steps;
        }
        await h.goto("jarvis");
        // a briefing fixture another scenario left on hides the live data, and only a reload clears it
        const fixtureOn = await h.ev(
            `[...document.querySelectorAll('[data-briefing-fixture]')].some((b) => b.className.includes('bg-accentbg'))`
        );
        if (fixtureOn) await polishReload(h);
        const both = `!!${polishRow(POLISH_STAGED)} && !!${polishRow(POLISH_FLAT)}`;
        // the Brief may hold a snapshot from before the efforts existed; one reload picks them up
        if (!(await polishWaitFor(h, both, 8000))) {
            await polishReload(h);
        }
        const rows = await polishWaitFor(h, both, 15000);
        rec("0. both initiatives show on the Brief", rows, JSON.stringify({ staged: ctx.staged, flat: ctx.flat }));
        if (!rows) return steps;

        // 1. the staged initiative opens its tab on Plan (a manual initiative's view)
        await h.ev(`${polishRow(POLISH_STAGED)}?.click()`);
        const stagedUp = await polishWaitFor(h, `!!${polishPlan(POLISH_STAGED)}`, 5000);
        await polishNap(400);
        const stagedSweep = await h.ev(polishSweep(initiativeTabOf(POLISH_STAGED)));
        await h.shot("cdp-shots/brief-initiatives-polish-1-staged.png");
        rec(
            "1. a staged initiative's row opens its tab on Plan, and nothing in it is under 10.5px",
            stagedUp && sweptOk(stagedSweep),
            JSON.stringify({ stagedUp, sweep: stagedSweep })
        );

        // 2. the flat initiative's Plan draws every chunk and "+ Add chunk"
        await h.ev(`${polishRow(POLISH_FLAT)}?.click()`);
        await polishWaitFor(h, `!!${polishPlan(POLISH_FLAT)}`, 5000);
        await polishNap(400);
        const flat = await h.ev(`(() => {
            const d = ${polishPlan(POLISH_FLAT)};
            if (!d) return null;
            return {
                chunks: d.querySelectorAll('[role="listitem"]').length,
                add: d.querySelector('[data-jarvis-add-chunk]') != null,
            };
        })()`);
        const flatSweep = await h.ev(polishSweep(initiativeTabOf(POLISH_FLAT)));
        await h.shot("cdp-shots/brief-initiatives-polish-2-flat.png");
        rec(
            "2. a flat initiative's Plan draws all 3 chunks and + Add chunk, nothing under 10.5px",
            flat != null && flat.chunks === 3 && flat.add && sweptOk(flatSweep),
            JSON.stringify({ flat, sweep: flatSweep })
        );

        // 2b. that "+ Add chunk" adds to stage "" at the end (the add is a real write on a throwaway effort)
        let added = null;
        if (flat?.add) {
            await h.ev(`${polishPlan(POLISH_FLAT)}?.querySelector('[data-jarvis-add-chunk]')?.click()`);
            await polishNap(200);
            await h.ev(`(async () => {
                const input = ${polishPlan(POLISH_FLAT)}?.querySelector('input[aria-label="New chunk label"]');
                if (!input) return false;
                // Hub's window-level Enter takes a key no field holds
                input.focus();
                const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
                set.call(input, ${JSON.stringify(POLISH_ADDED)});
                input.dispatchEvent(new Event('input', { bubbles: true }));
                await new Promise((r) => setTimeout(r, 150));
                input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
                return true;
            })()`);
            for (let waited = 0; waited < 5000 && added == null; waited += 250) {
                await polishNap(250);
                const { effort } = (await h.rpc("effortget", { effortoid: ctx.flat })) ?? {};
                const chunks = effort?.chunks ?? [];
                const at = chunks.findIndex((c) => c.label === POLISH_ADDED);
                if (at >= 0) added = { at, of: chunks.length, stage: chunks[at].stage ?? "" };
            }
        }
        rec(
            "2b. + Add chunk on a flat initiative adds the chunk at the end, to stage \"\"",
            added != null && added.stage === "" && added.at === added.of - 1,
            JSON.stringify(added)
        );

        // 3. a closed chunk opens in place on Plan (F2, the active one, is open from the start with its long note)
        await h.ev(`${polishChunk(POLISH_FLAT, "F3")}?.querySelector("button[aria-expanded]")?.click()`);
        const chunkOpen = await polishWaitFor(
            h,
            `${polishChunk(POLISH_FLAT, "F3")}?.querySelector('button[aria-expanded="true"]') != null`,
            3000
        );
        await polishNap(400);
        const openSweep = await h.ev(polishSweep(initiativeTabOf(POLISH_FLAT)));
        await h.shot("cdp-shots/brief-initiatives-polish-3-chunk.png");
        rec(
            "3. a chunk opens in place on Plan, nothing under 10.5px",
            chunkOpen && sweptOk(openSweep),
            JSON.stringify({ chunkOpen, sweep: openSweep })
        );

        // 4. the header menu's Open activity turns the tab to its Timeline
        await pickInitiativeMenu(h, POLISH_FLAT, "Open activity");
        const TAB = `document.querySelector('${HUB_PANE_SEL} [data-hub-initiative-view="timeline"]')`;
        const tabUp = await polishWaitFor(h, `!!${TAB}`, 5000);
        await polishNap(300);
        const tabSweep = await h.ev(polishSweep(TAB));
        await h.shot("cdp-shots/brief-initiatives-polish-4-activity.png");
        rec(
            "4. Open activity turns the initiative's tab to its Timeline, nothing under 10.5px",
            tabUp && sweptOk(tabSweep),
            JSON.stringify({ tabUp, sweep: tabSweep })
        );
        steps.push(await floorStep(h, `4b. no visible text in the initiative's tab is under ${MIN_FONT_PX}px`, TAB));
        return steps;
    },
    async teardown(h, ctx) {
        await hubRest(h).catch(() => {});
        for (const effortoid of ctx.oids ?? []) {
            await h.rpc("effortdelete", { effortoid }).catch(() => {});
        }
        await h.goto("cockpit");
    },
};

// --- brief-peeks-polish: the record tab and the graph peek on the brief scale ----------------------
// docs/superpowers/specs/2026-09-29-brief-peeks-polish-design.md. A record whose objective is over 400 characters:
// its tab titles by the first sentence and clamps the rest; the graph peek focused on it prints the objective
// neither in its header nor on the canvas, and keeps Open record on screen. A profile with no such record gets one
// from a deferred run (run creation captures a dossier from the goal); the dossier stays in the vault afterwards,
// as run-sheet-polish's does, since no RPC deletes one.
const PEEKS_LONG = 400;
const PEEKS_GOAL =
    "verify brief-peeks-polish: do nothing, make no file changes, stop immediately. " +
    "This goal is long on purpose, so the record it captures has an objective the peek must clamp. ".repeat(6);
const PEEKS_RECORD = `document.querySelector('${HUB_PANE_SEL} [data-jarvis-peek-record]')`;
const PEEKS_GRAPH = `document.querySelector('[data-jarvis-graph-peek]')`;
const PEEKS_OPEN = `[...(${PEEKS_GRAPH}?.querySelectorAll('button') ?? [])].find((b) => /^open record$/i.test((b.innerText || '').trim()))`;

export const briefPeeksPolish = {
    name: "brief-peeks-polish",
    surface: "jarvis",
    async arrange(h) {
        const ctx = {};
        const long = (d) => (d.objective ?? "").trim().length > PEEKS_LONG;
        // a throw past this point still returns ctx, so teardown removes whatever was already made
        try {
            let found = ((await h.rpc("listtaskdossiers", null))?.dossiers ?? []).find(long);
            if (found == null) {
                ctx.cwd = mkdtempSync(join(tmpdir(), "verify-brief-peeks-polish-"));
                const wslist = await h.rpc("workspacelist", null);
                const ch = await h.rpc("createchannel", { name: "verify-brief-peeks-polish", projectpath: ctx.cwd });
                ctx.channelId = ch.oid;
                const created = await h.rpc("createrun", {
                    channelid: ctx.channelId,
                    workspaceid: wslist[0].workspacedata.oid,
                    goal: PEEKS_GOAL,
                    runtime: "claude",
                    mode: "orchestrator",
                    deferstart: true,
                });
                ctx.runId = created.run.id;
                found = ((await h.rpc("listtaskdossiers", null))?.dossiers ?? []).find(
                    (d) => (d.objective ?? "").trim() === PEEKS_GOAL.trim()
                );
            }
            if (found == null) throw new Error("no record has an objective over 400 characters, and seeding made none");
            ctx.recordId = found.id;
            ctx.objective = found.objective.trim();
        } catch (e) {
            ctx.arrangeError = String(e?.message ?? e);
        }
        return ctx;
    },
    async assert(h, ctx) {
        const steps = [];
        const rec = (step, ok, detail) => steps.push({ step, ok, detail });
        if (ctx.arrangeError != null) {
            rec("0. a record with an objective over 400 characters", false, ctx.arrangeError);
            return steps;
        }
        // narrow columns defeat by-name clicks, and verify.mjs clears any earlier override
        await h.cdp("Emulation.setDeviceMetricsOverride", { width: 1600, height: 950, deviceScaleFactor: 1, mobile: false });
        await h.goto("jarvis");
        await h.ev(PEEKS_ESC);
        await polishNap(400);

        const opened = await h.ev(`(async () => {
            for (let i = 0; i < 20 && typeof window.__openAddress !== "function"; i++) {
                await new Promise((r) => setTimeout(r, 250));
            }
            if (typeof window.__openAddress !== "function") return "no __openAddress hook";
            await window.__openAddress(${JSON.stringify(`task:${ctx.recordId}`)});
            return "ok";
        })()`);
        const shown = await polishWaitFor(h, `!!${PEEKS_RECORD}?.querySelector('[data-jarvis-peek-body]')`, 6000);
        rec("1. the long record opens as its tab in Hub's pane, with a body", opened === "ok" && shown, `opened=${opened} record=${ctx.recordId}`);
        if (!shown) return steps;
        await h.shot("cdp-shots/brief-peeks-polish-1-record.png");

        const text = (sel) => `(${PEEKS_RECORD}?.querySelector('${sel}')?.innerText ?? '').replace(/\\s+/g, ' ').trim()`;
        const split = await h.ev(`({ title: ${text("[data-jarvis-peek-title]")}, body: ${text("[data-jarvis-peek-body]")} })`);
        rec(
            "2. the record tab's title is not its body",
            split.title !== "" && split.title !== split.body,
            JSON.stringify({ title: split.title.slice(0, 80), body: split.body.slice(0, 80) })
        );
        const clamped = await h.ev(polishSweep(PEEKS_RECORD));
        rec("3. nothing in the record tab is under 10.5px", sweptOk(clamped), JSON.stringify(clamped));

        const toggled = await h.ev(`(() => {
            const b = ${PEEKS_RECORD}?.querySelector('[data-jarvis-peek-body-toggle]');
            if (!b) return false;
            b.click();
            return true;
        })()`);
        await polishNap(300);
        const expanded = await h.ev(polishSweep(PEEKS_RECORD));
        rec(
            "4. the long objective has a show-full link, and nothing is under 10.5px with it open",
            toggled === true && sweptOk(expanded),
            JSON.stringify({ toggled, expanded })
        );

        await h.ev(`${PEEKS_RECORD}?.querySelector('[data-jarvis-peek-open-graph]')?.click()`);
        const focused = await polishWaitFor(h, `!!${PEEKS_OPEN}`, 8000);
        const panel = focused
            ? ""
            : await h.ev(`(${PEEKS_GRAPH}?.innerText ?? 'no graph peek').replace(/\\s+/g, ' ').slice(0, 160)`);
        rec("5. the map button opens the graph peek with the record selected", focused, panel);
        if (!focused) return steps;
        await polishNap(800);
        await h.shot("cdp-shots/brief-peeks-polish-2-graph.png");

        // the canvas element holds no text node, so the sweep passes over it
        const graphSweep = await h.ev(polishSweep(PEEKS_GRAPH));
        rec("6. nothing in the graph peek is under 10.5px", sweptOk(graphSweep), JSON.stringify(graphSweep));

        const probe = JSON.stringify(ctx.objective.replace(/\s+/g, " ").slice(0, 40));
        const graph = await h.ev(`(() => {
            const root = ${PEEKS_GRAPH};
            const flat = (el) => (el?.innerText ?? '').replace(/\\s+/g, ' ');
            const pane = root.querySelector('[data-jarvis-graph-canvas]');
            const r = ${PEEKS_OPEN}.getBoundingClientRect();
            return {
                header: flat(root.firstElementChild).includes(${probe}),
                pane: pane != null,
                card: flat(pane).includes(${probe}),
                openInView: r.height > 0 && r.top >= 0 && r.bottom <= window.innerHeight,
            };
        })()`);
        rec("7. the graph header prints no objective", graph.header === false, JSON.stringify(graph));
        rec("8. the side panel's Open record button is inside the viewport", graph.openInView === true, JSON.stringify(graph));
        rec("9. the canvas draws no selection card", graph.pane === true && graph.card === false, JSON.stringify(graph));
        return steps;
    },
    async teardown(h, ctx) {
        await h.ev(PEEKS_ESC).catch(() => {});
        await polishNap(300);
        await h.ev(PEEKS_ESC).catch(() => {});
        await hubRest(h).catch(() => {});
        // cwd is made first, so a seed that threw before createrun returned still has its channel and dir removed
        if (ctx.cwd != null) await teardownFixtureRun(h, ctx, "brief-peeks-polish");
    },
};
