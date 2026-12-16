// hub-plan: Hub's Initiative tab's Plan view (Task 9 of docs/superpowers/plans/2026-12-04-conductor-dashboard.md; spec
// 2026-12-04-conductor-dashboard-design.md). Board HubPlan.
//
// The manual initiative is a real effort the scenario creates in the app's own store, so every edit is read back from
// the server (EffortGetCommand), not from the cache the write fills. The conductor's initiative of step added is a
// full Effort seeded into effortDetailAtom: it is read-only, so nothing writes it. Both open as Hub's tab, on Plan.
//
// Steps: plan (board HubPlan), edit, structure, added, open-row, menu, low-menu.

import { agentPage } from "./agent-page-fixtures.mjs";

const NAME = "hub-plan";
const SHOT = (n, what) => `cdp-shots/${NAME}-${n}-${what}.png`;
const VIEWPORT = { width: 1600, height: 950, deviceScaleFactor: 1, mobile: false };
// short enough that the plan's last row sits where a menu dropping down would leave the window
const SHORT_VIEWPORT = { ...VIEWPORT, height: 600 };
const HUB_PANE = "hub";
const WAIT_MS = 10_000;
// longer than a row's slide, a notes reveal and a menu's pop
const SETTLE_MS = 700;
const MIN = 60_000;
const TITLE = "arc:design: fewer rounds to a satisfactory canvas";
const MEASURE = "Measure: rounds to an accepted canvas on sessions after the edits";
const FOLLOW_UP = "Write the follow-up note on the measured rounds";
const SCRATCH = "Scratch: try the prune-on-pick rule on one canvas";
const ADDED = "Check the canvas against the baseline sessions";
const RENAMED = "Write the follow-up note, measured rounds";
const SEEDS = [
    { label: "Edit arc:design: simplest-first only for redraws", stage: "Edits", status: "done" },
    { label: "Edit arc:design: research references before round 1", stage: "Edits", status: "skipped" },
    { label: "Edit arc:design: name the axis before redrawing", stage: "Edits", status: "done" },
    { label: "Decide: screenshot each board before handover", stage: "Edits", status: "skipped" },
    { label: MEASURE, stage: "Measure", status: "active" },
    { label: FOLLOW_UP, stage: "Measure", status: "pending" },
    { label: SCRATCH, stage: "Scratch", status: "pending" },
];
const MEASURE_NOTES = 10;
const SHOWN_NOTES = 3;
const NOTE = "Rounds fell from 3.4 to 2.1 on the sessions after the edits.";
const NOTE_EDITED = "Rounds fell from 3.4 to 2.1 on the 14 sessions after the edits.";
const STAGE_RENAMED = "Measure and follow up";
// step added: a conductor's initiative, two of its chunks taken in after hand-off
const AUTO_OID = "hub-plan-auto-0000-0000-000000000001";
const AUTO_ADDED = ["Replay the overnight transcript", "Tune the check-in threshold"];

// the page helpers every step uses: the plan as drawn, a row by its label, input typing, the open menu's items
const PLAN_LIB = `
    const plan = () => document.querySelector("[data-hub-plan]");
    const rows = () => [...(plan()?.querySelectorAll('[role="listitem"]') ?? [])];
    const rowOf = (label) => rows().find((r) => flat(r.querySelector("button[aria-expanded], div")).includes(label));
    const groupOf = (label) => rowOf(label)?.closest("[data-overview-group]")?.dataset.overviewGroup ?? null;
    const type = (el, value) => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(el, value);
        el.dispatchEvent(new Event("input", { bubbles: true }));
    };
    const key = (el, k) => el.dispatchEvent(new KeyboardEvent("keydown", { key: k, code: k, bubbles: true, cancelable: true }));
    // as a person types: into the focused field (Hub's own Enter binding takes a key no field holds), and Enter after
    // React has drawn what they typed (the same tick's Enter reads the draft before it)
    const typeEnter = async (el, value) => {
        el.focus();
        type(el, value);
        await nap(150);
        key(el, "Enter");
    };
    const menuOf = async (label) => {
        rowOf(label)?.querySelector("[data-hub-plan-status]")?.click();
        await until(() => document.querySelector("[data-jarvis-tracker-menu]") != null, 3000);
        return document.querySelector("[data-jarvis-tracker-menu]");
    };
    const pick = async (label, item) => {
        const menu = await menuOf(label);
        const b = [...(menu?.querySelectorAll("button") ?? [])].find((x) => flat(x) === item && !x.disabled);
        b?.click();
        await nap(200);
        return b != null;
    };
    const server = async (oid) => {
        const { RpcApi } = await mod("app/store/wshclientapi.ts");
        const { TabRpcClient } = await mod("app/store/wshrpcutil.ts");
        return (await RpcApi.EffortGetCommand(TabRpcClient, { effortoid: oid })).effort;
    };
    const untilServer = async (oid, test) => {
        const end = Date.now() + ${WAIT_MS};
        let e = null;
        while (Date.now() < end) {
            e = await server(oid);
            if (test(e)) return { ok: true, e };
            await nap(250);
        }
        return { ok: false, e };
    };
    // a delete waits out its undo window; flushing lands it now
    const flush = async () => (await mod("app/view/jarvis/briefundo.ts")).briefUndo.flushAll();
    const tabOf = async (effortId) => {
        const W = await mod("app/view/agents/workspacestore.ts");
        return globalStore.get(W.workspaceAtom(${JSON.stringify(HUB_PANE)})).tabs.find((t) => t.kind === "initiative" && t.effortId === effortId) ?? null;
    };
`;
const page = (h, body) => agentPage(h, `${PLAN_LIB} ${body}`);

// the manual initiative: staged chunks with their statuses, and the Measure chunk's notes
const createEffort = (h) =>
    page(
        h,
        `const { RpcApi } = await mod("app/store/wshclientapi.ts");
        const { TabRpcClient } = await mod("app/store/wshrpcutil.ts");
        const seeds = ${JSON.stringify(SEEDS)};
        const { effortoid } = await RpcApi.EffortCreateCommand(TabRpcClient, {
            title: ${JSON.stringify(TITLE)},
            project: "waveterm",
            chunks: seeds.map((s) => ({ label: s.label })),
        });
        const ops = [
            ...seeds.map((s) => ({ op: "setChunkStage", chunk: s.label, stage: s.stage })),
            ...seeds.filter((s) => s.status !== "pending").map((s) => ({ op: "setChunkStatus", chunk: s.label, status: s.status })),
            ...Array.from({ length: ${MEASURE_NOTES} }, (_, i) => ({
                op: "appendNote",
                chunk: ${JSON.stringify(MEASURE)},
                note: "Measure note " + (i + 1) + ": rounds read off the canvas sessions.",
            })),
        ];
        const { effort } = await RpcApi.EffortMutateCommand(TabRpcClient, { effortoid, ops, author: "you" });
        // the server notes each status and stage change on the chunk too, so the trail is counted, not assumed
        return { effortoid, notes: effort.chunks.find((c) => c.label === ${JSON.stringify(MEASURE)}).notes.length };`
    );

function autoEffort(now) {
    const chunk = (label, status) => ({ label, status, updatedts: now });
    const handoffts = now - 240 * MIN;
    return {
        otype: "effort",
        oid: AUTO_OID,
        version: 1,
        meta: {},
        title: "Conductor context: follow-ups",
        project: "waveterm",
        status: "active",
        chunks: [
            chunk("Measure the conductor transcript", "done"),
            chunk(AUTO_ADDED[0], "active"),
            chunk("Write the conductor guide", "pending"),
            chunk(AUTO_ADDED[1], "pending"),
        ],
        events: AUTO_ADDED.map((label, i) => ({ ts: handoffts + (i + 1) * 30 * MIN, kind: "chunk-added", label })),
        autonomy: { state: "auto", harness: "claude", landing: "branch", handoffts, conductor: "tab:hub-plan-conductor", baseline: 2 },
        createdts: now - 300 * MIN,
        updatedts: now,
    };
}

// opens the initiative as Hub's tab on Plan; the cache is filled first, so the tab draws without its own load
const showPlan = (h, effortId, over = {}) =>
    page(
        h,
        `const W = await mod("app/view/agents/workspacestore.ts");
        const E = await mod("app/view/jarvis/effortstore.ts");
        if (!globalStore.get(E.effortDetailAtom).has("effort:" + ${JSON.stringify(effortId)})) await E.loadEffortDetail("effort:" + ${JSON.stringify(effortId)});
        W.openWorkspaceTab(${JSON.stringify(HUB_PANE)}, { kind: "initiative", effortId: ${JSON.stringify(effortId)}, view: "plan", ...${JSON.stringify(over)} });
        return until(() => plan()?.dataset.hubPlan === ${JSON.stringify(effortId)}, ${WAIT_MS});`
    );

const settle = (h) => agentPage(h, `await nap(${SETTLE_MS}); return true;`);

export const HUB_PLAN_SCENARIOS = [
    {
        name: NAME,
        surface: "jarvis",
        async arrange(h) {
            const ctx = {};
            try {
                await h.cdp("Emulation.setDeviceMetricsOverride", VIEWPORT);
                await h.goto("jarvis");
                ({ effortoid: ctx.oid, notes: ctx.notes } = await createEffort(h));
                if (!(await showPlan(h, ctx.oid, { open: SEEDS.findIndex((s) => s.label === MEASURE) + 1 }))) {
                    throw new Error("Hub's tab never drew the Plan of the created initiative");
                }
            } catch (e) {
                ctx.arrangeError = String(e?.message ?? e);
            }
            return ctx;
        },
        async assert(h, ctx) {
            const steps = [];
            const rec = (step, ok, detail) => steps.push({ step, ok, detail: typeof detail === "string" ? detail : JSON.stringify(detail) });
            if (ctx.arrangeError != null) {
                rec(`${NAME}: arrange`, false, ctx.arrangeError);
                return steps;
            }
            const step = async (name, fn) => {
                try {
                    const [ok, detail] = await fn();
                    rec(name, ok, detail);
                } catch (err) {
                    rec(name, false, `threw: ${err?.message ?? err}`);
                }
            };
            const oid = ctx.oid;
            const total = ctx.notes;

            await step("plan: a manual initiative on Plan groups In progress / Next / Done, the open chunk shows its newest notes and the earlier-notes fold, which unfolds in place; Run autonomously and every row's status menu show", async () => {
                await settle(h);
                const read = () =>
                    page(
                        h,
                        `const open = rows().find((r) => r.querySelector('button[aria-expanded="true"]') != null);
                        return {
                            groups: [...plan().querySelectorAll("[data-overview-group]")].map((g) => g.dataset.overviewGroup + ":" + g.querySelectorAll('[role="listitem"]').length),
                            open: open ? flat(open.querySelector("button[aria-expanded]")) : null,
                            notes: open ? open.querySelectorAll("[data-hub-plan-note]").length : 0,
                            earlier: flat(open?.querySelector("[data-hub-plan-earlier]")) || null,
                            composer: open?.querySelector("[data-hub-plan-note-input]") != null,
                            statusMenus: plan().querySelectorAll("[data-hub-plan-status]").length,
                            run: plan().querySelector("[data-hub-plan-run-autonomously]") != null,
                            add: plan().querySelector("[data-jarvis-add-chunk]") != null,
                        };`
                    );
                const folded = await read();
                await h.shot(SHOT(1, "plan"));
                await page(h, `rows().find((r) => r.querySelector('button[aria-expanded="true"]'))?.querySelector("[data-hub-plan-earlier]")?.click(); return true;`);
                await settle(h);
                const unfolded = await read();
                await h.shot(SHOT(1, "plan-unfolded"));
                await page(h, `rows().find((r) => r.querySelector('button[aria-expanded="true"]'))?.querySelector("[data-hub-plan-earlier]")?.click(); return true;`);
                const ok =
                    folded.groups.join(",") === "In progress:1,Next:2,Done:4" &&
                    folded.open?.includes(MEASURE) &&
                    folded.notes === SHOWN_NOTES &&
                    total > SHOWN_NOTES + 1 &&
                    folded.earlier === `${total - SHOWN_NOTES} earlier notes` &&
                    folded.composer &&
                    folded.statusMenus === SEEDS.length &&
                    folded.run &&
                    folded.add &&
                    unfolded.notes === total;
                return [ok, { total, folded, unfolded }];
            });

            await step("edit: a status change moves its chunk to In progress, Add chunk adds one, the chunk-move key and Move up move the open chunk (it stays open), a note is added then edited; each read back from the server", async () => {
                const status = await page(
                    h,
                    `await pick(${JSON.stringify(FOLLOW_UP)}, "active");
                    const s = await untilServer(${JSON.stringify(oid)}, (e) => e.chunks.find((c) => c.label === ${JSON.stringify(FOLLOW_UP)})?.status === "active");
                    const moved = await until(() => groupOf(${JSON.stringify(FOLLOW_UP)}) === "In progress", 3000);
                    return { server: s.ok, moved };`
                );
                const added = await page(
                    h,
                    `plan().querySelector("[data-jarvis-add-chunk]")?.click();
                    await until(() => plan().querySelector('input[aria-label="New chunk label"]') != null, 2000);
                    const input = plan().querySelector('input[aria-label="New chunk label"]');
                    await typeEnter(input, ${JSON.stringify(ADDED)});
                    const s = await untilServer(${JSON.stringify(oid)}, (e) => e.chunks.some((c) => c.label === ${JSON.stringify(ADDED)}));
                    const drawn = await until(() => rowOf(${JSON.stringify(ADDED)}) != null, 3000);
                    return { server: s.ok, drawn, last: s.e?.chunks.at(-1)?.label, stage: s.e?.chunks.find((c) => c.label === ${JSON.stringify(ADDED)})?.stage };`
                );
                const moved = await page(
                    h,
                    `document.activeElement?.blur();
                    const before = (await server(${JSON.stringify(oid)})).chunks.map((c) => c.label).indexOf(${JSON.stringify(MEASURE)});
                    window.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", code: "ArrowDown", altKey: true, bubbles: true, cancelable: true }));
                    const down = await untilServer(${JSON.stringify(oid)}, (e) => e.chunks.map((c) => c.label).indexOf(${JSON.stringify(MEASURE)}) === before + 1);
                    await nap(${SETTLE_MS});
                    const openAfterKey = (await tabOf(${JSON.stringify(oid)}))?.open;
                    await pick(${JSON.stringify(MEASURE)}, "Move up");
                    const up = await untilServer(${JSON.stringify(oid)}, (e) => e.chunks.map((c) => c.label).indexOf(${JSON.stringify(MEASURE)}) === before);
                    await nap(${SETTLE_MS});
                    const openAfterUp = (await tabOf(${JSON.stringify(oid)}))?.open;
                    return { before, down: down.ok, up: up.ok, openAfterKey, openAfterUp, stillOpen: rowOf(${JSON.stringify(MEASURE)})?.querySelector('button[aria-expanded="true"]') != null };`
                );
                await h.shot(SHOT(2, "edit"));
                const note = await page(
                    h,
                    `const input = rowOf(${JSON.stringify(MEASURE)})?.querySelector("[data-hub-plan-note-input]");
                    const notes = (e) => e.chunks.find((c) => c.label === ${JSON.stringify(MEASURE)})?.notes ?? [];
                    await typeEnter(input, ${JSON.stringify(NOTE)});
                    const add = await untilServer(${JSON.stringify(oid)}, (e) => notes(e).some((n) => n.text.endsWith(${JSON.stringify(NOTE)})));
                    // the server keeps its own move notes, so the note is followed by its stamp, not the trail's length
                    const ts = notes(add.e ?? { chunks: [] }).find((n) => n.text.endsWith(${JSON.stringify(NOTE)}))?.ts;
                    await until(() => flat(rowOf(${JSON.stringify(MEASURE)})?.querySelector("[data-hub-plan-note]")).includes(${JSON.stringify(NOTE)}), 3000);
                    rowOf(${JSON.stringify(MEASURE)})?.querySelector("[data-hub-plan-note] [data-hub-plan-note-edit]")?.click();
                    await until(() => plan().querySelector("[data-hub-plan-note-edit-input]") != null, 2000);
                    const edit = plan().querySelector("[data-hub-plan-note-edit-input]");
                    await typeEnter(edit, ${JSON.stringify(NOTE_EDITED)});
                    const edited = await untilServer(${JSON.stringify(oid)}, (e) => notes(e).find((n) => n.ts === ts)?.text.endsWith(${JSON.stringify(NOTE_EDITED)}) === true);
                    const drawn = await until(() => flat(rowOf(${JSON.stringify(MEASURE)})?.querySelector("[data-hub-plan-note]")).includes(${JSON.stringify(NOTE_EDITED)}), 3000);
                    return { added: add.ok, edited: edited.ok, drawn, ts };`
                );
                await settle(h);
                await h.shot(SHOT(2, "edit-note"));
                const measureAt = SEEDS.findIndex((s) => s.label === MEASURE) + 1;
                const ok =
                    status.server &&
                    status.moved &&
                    added.server &&
                    added.drawn &&
                    added.last === ADDED &&
                    added.stage === "Scratch" &&
                    moved.down &&
                    moved.up &&
                    moved.openAfterKey === measureAt + 1 &&
                    moved.openAfterUp === measureAt &&
                    moved.stillOpen &&
                    note.added &&
                    note.edited &&
                    note.drawn;
                return [ok, { status, added, moved, note }];
            });

            await step("structure: a note deletes; a chunk renames, moves to another stage and deletes; a stage renames and deletes; each read back from the server", async () => {
                const r = await page(
                    h,
                    `const chunk = (e, l) => e.chunks.find((c) => c.label === l);
                    // first, while the edited note is still among the newest shown: the edits below add the server's
                    // own notes above it
                    const notes = (e) => chunk(e, ${JSON.stringify(MEASURE)})?.notes ?? [];
                    const noteLine = () => [...(rowOf(${JSON.stringify(MEASURE)})?.querySelectorAll("[data-hub-plan-note]") ?? [])].find((n) => flat(n).includes(${JSON.stringify(NOTE_EDITED)}));
                    const shownBefore = noteLine() != null;
                    noteLine()?.querySelector("[data-hub-plan-note-delete]")?.click();
                    const noteHidden = shownBefore && (await until(() => noteLine() == null, 3000));
                    await flush();
                    const noteDeleted = await untilServer(${JSON.stringify(oid)}, (e) => !notes(e).some((n) => n.text.includes(${JSON.stringify(NOTE_EDITED)})));

                    await pick(${JSON.stringify(FOLLOW_UP)}, "Rename");
                    await until(() => plan().querySelector("[data-hub-plan-rename]") != null, 2000);
                    let input = plan().querySelector("[data-hub-plan-rename]");
                    await typeEnter(input, ${JSON.stringify(RENAMED)});
                    const renamed = await untilServer(${JSON.stringify(oid)}, (e) => chunk(e, ${JSON.stringify(RENAMED)}) != null && chunk(e, ${JSON.stringify(FOLLOW_UP)}) == null);
                    await until(() => rowOf(${JSON.stringify(RENAMED)}) != null, 3000);

                    await pick(${JSON.stringify(RENAMED)}, "Edits");
                    const restaged = await untilServer(${JSON.stringify(oid)}, (e) => chunk(e, ${JSON.stringify(RENAMED)})?.stage === "Edits");

                    await pick(${JSON.stringify(MEASURE)}, "Rename stage");
                    await until(() => plan().querySelector("[data-hub-plan-rename]") != null, 2000);
                    input = plan().querySelector("[data-hub-plan-rename]");
                    await typeEnter(input, ${JSON.stringify(STAGE_RENAMED)});
                    const stageRenamed = await untilServer(${JSON.stringify(oid)}, (e) => chunk(e, ${JSON.stringify(MEASURE)})?.stage === ${JSON.stringify(STAGE_RENAMED)});

                    await pick(${JSON.stringify(SCRATCH)}, "Delete stage");
                    await until(() => rowOf(${JSON.stringify(SCRATCH)}) == null, 3000);
                    await flush();
                    const stageDeleted = await untilServer(${JSON.stringify(oid)}, (e) => chunk(e, ${JSON.stringify(SCRATCH)}) == null && chunk(e, ${JSON.stringify(ADDED)}) == null);

                    await pick(${JSON.stringify(RENAMED)}, "Delete chunk");
                    const hidden = await until(() => rowOf(${JSON.stringify(RENAMED)}) == null, 3000);
                    await flush();
                    const chunkDeleted = await untilServer(${JSON.stringify(oid)}, (e) => chunk(e, ${JSON.stringify(RENAMED)}) == null);
                    return {
                        renamed: renamed.ok, restaged: restaged.ok, stageRenamed: stageRenamed.ok, stageDeleted: stageDeleted.ok,
                        hidden, chunkDeleted: chunkDeleted.ok, noteHidden, noteDeleted: noteDeleted.ok,
                        labels: chunkDeleted.e?.chunks.map((c) => c.label + "@" + (c.stage ?? "")),
                    };`
                );
                await settle(h);
                await h.shot(SHOT(3, "structure"));
                const ok = r.renamed && r.restaged && r.stageRenamed && r.stageDeleted && r.hidden && r.chunkDeleted && r.noteHidden && r.noteDeleted;
                return [ok, r];
            });

            await step("added: a conductor's initiative with showAdded marks the chunks it added since hand-off; while it drives no edit control shows and the chunk-move key does nothing", async () => {
                const effort = autoEffort(Date.now());
                await page(
                    h,
                    `const E = await mod("app/view/jarvis/effortstore.ts");
                    const next = new Map(globalStore.get(E.effortDetailAtom));
                    next.set("effort:" + ${JSON.stringify(AUTO_OID)}, ${JSON.stringify(effort)});
                    globalStore.set(E.effortDetailAtom, next);
                    return true;`
                );
                const drawn = await showPlan(h, AUTO_OID, { open: 2, showAdded: true });
                await settle(h);
                const r = await page(
                    h,
                    `const J = await mod("app/view/jarvis/jarvisstore.ts");
                    return {
                        locked: plan()?.dataset.hubPlanLocked != null,
                        added: rows().filter((r) => r.dataset.chunkAdded != null).map((r) => flat(r.querySelector("button[aria-expanded], div"))),
                        statusMenus: plan().querySelectorAll("[data-hub-plan-status]").length,
                        composer: plan().querySelector("[data-hub-plan-note-input]") != null,
                        add: plan().querySelector("[data-jarvis-add-chunk]") != null,
                        run: plan().querySelector("[data-hub-plan-run-autonomously]") != null,
                        mover: globalStore.get(J.chunkMoveAtom) != null,
                    };`
                );
                await h.shot(SHOT(4, "added"));
                const ok =
                    drawn &&
                    r.locked &&
                    r.added.length === AUTO_ADDED.length &&
                    AUTO_ADDED.every((l) => r.added.some((t) => t.includes(l))) &&
                    r.statusMenus === 0 &&
                    !r.composer &&
                    !r.add &&
                    !r.run &&
                    !r.mover;
                return [ok, { drawn, r }];
            });

            await step("open-row: the initiative's row in Hub's index opens its tab (Plan, it being manual) with the row selected; its chunk address opens Plan with that chunk rendered open", async () => {
                const r = await page(
                    h,
                    `const W = await mod("app/view/agents/workspacestore.ts");
                    const B = await mod("app/view/jarvis/briefingstore.ts");
                    const O = await mod("app/view/jarvis/openref.ts");
                    W.closeWorkspaceTab(${JSON.stringify(HUB_PANE)}, "initiative:" + ${JSON.stringify(oid)});
                    W.closeWorkspaceTab(${JSON.stringify(HUB_PANE)}, "initiative:" + ${JSON.stringify(AUTO_OID)});
                    B.refreshBriefing();
                    const row = () => [...document.querySelectorAll('[data-jarvis-brief-row="initiative"]')].find((x) => x.innerText.includes(${JSON.stringify(TITLE)}));
                    const listed = await until(() => row() != null, ${WAIT_MS});
                    row()?.click();
                    const active = () => globalStore.get(W.workspaceAtom(${JSON.stringify(HUB_PANE)})).active;
                    const opened = await until(() => active() === "initiative:" + ${JSON.stringify(oid)} && plan()?.dataset.hubPlan === ${JSON.stringify(oid)}, ${WAIT_MS});
                    await nap(${SETTLE_MS});
                    const selected = row()?.getAttribute("aria-pressed") === "true";
                    const view = document.querySelector("[data-hub-initiative-view]")?.dataset.hubInitiativeView ?? null;
                    const chunk = ${JSON.stringify(SEEDS[0].label)};
                    const landed = await O.openTarget(agentsModel(), { kind: "effort", effortId: ${JSON.stringify(oid)}, chunk });
                    const chunkOpen = await until(() => rowOf(chunk)?.querySelector('button[aria-expanded="true"]') != null, ${WAIT_MS});
                    return { listed, opened, selected, view, landed, chunkOpen, tab: await tabOf(${JSON.stringify(oid)}) };`
                );
                await settle(h);
                await h.shot(SHOT(5, "open-row"));
                const ok = r.listed && r.opened && r.selected && r.view === "plan" && r.landed?.ok === true && r.chunkOpen && r.tab?.view === "plan";
                return [ok, r];
            });

            await step("menu: the tab header's menu renames the initiative in place, opens its Details, and asks before Delete", async () => {
                const renamed = `${TITLE} (renamed)`;
                const r = await page(
                    h,
                    `const { contextMenuAtom, closeContextMenu } = await mod("app/store/contextmenu.ts");
                    const head = () => document.querySelector('[data-hub-initiative=${JSON.stringify(oid)}]');
                    const pickItem = async (label) => {
                        head()?.querySelector("[data-hub-initiative-menu]")?.click();
                        await until(() => globalStore.get(contextMenuAtom) != null, 3000);
                        const items = globalStore.get(contextMenuAtom)?.items.map((i) => i.label).filter(Boolean) ?? [];
                        const item = globalStore.get(contextMenuAtom)?.items.find((i) => i.label === label);
                        closeContextMenu();
                        item?.click?.();
                        return items;
                    };
                    const items = await pickItem("Rename");
                    const shown = await until(() => head()?.querySelector("[data-jarvis-rename-input]") != null, 3000);
                    await typeEnter(head().querySelector("[data-jarvis-rename-input]"), ${JSON.stringify(renamed)});
                    const saved = await untilServer(${JSON.stringify(oid)}, (e) => e?.title === ${JSON.stringify(renamed)});
                    const drawn = await until(() => head()?.querySelector("[data-workspace-initiative-title]")?.textContent === ${JSON.stringify(renamed)}, ${WAIT_MS});
                    await pickItem("Details");
                    const details = await until(() => document.querySelector("[data-new-initiative-window]")?.textContent.includes("Edit initiative"), 3000);
                    // the form opens on the initiative's details: its title field holds the new name
                    const field = [...document.querySelectorAll("input")].some((i) => i.value === ${JSON.stringify(renamed)});
                    document.querySelector("[data-effort-cancel]")?.click();
                    await until(() => document.querySelector("[data-new-initiative-window]") == null, 3000);
                    await pickItem("Delete");
                    const confirmed = await until(() => head()?.querySelector("[data-jarvis-delete-confirm]") != null, 3000);
                    const confirm = flat(head()?.querySelector("[data-jarvis-delete-confirm]"));
                    [...(head()?.querySelectorAll("[data-jarvis-delete-confirm] button") ?? [])].find((b) => flat(b) === "Cancel")?.click();
                    const cancelled = await until(() => head()?.querySelector("[data-jarvis-delete-confirm]") == null, 3000);
                    const kept = (await server(${JSON.stringify(oid)}))?.status != null;
                    return { items, shown, saved: saved.ok, drawn, details, field, confirmed, confirm, cancelled, kept };`
                );
                await settle(h);
                await h.shot(SHOT(6, "menu"));
                const ok =
                    r.shown && r.saved && r.drawn && r.details && r.field &&
                    r.confirmed && r.confirm.startsWith("Delete this initiative") && r.cancelled && r.kept;
                return [ok, r];
            });

            await step("low-menu: the status menu of the plan's last row, at the foot of a short window, opens upward: every status in it inside the window and none under the footer", async () => {
                await h.cdp("Emulation.setDeviceMetricsOverride", SHORT_VIEWPORT);
                try {
                    await settle(h);
                    const r = await page(
                        h,
                        `const last = rows().filter((x) => x.querySelector("[data-hub-plan-status]")).at(-1);
                        last?.scrollIntoView({ block: "end" });
                        await nap(300);
                        const button = last?.querySelector("[data-hub-plan-status]");
                        button?.click();
                        const opened = await until(() => document.querySelector("[data-jarvis-tracker-menu]") != null, 3000);
                        await nap(${SETTLE_MS});
                        const menu = document.querySelector("[data-jarvis-tracker-menu]");
                        const items = [...(menu?.querySelectorAll("button") ?? [])].slice(0, 6).map((b) => {
                            const box = b.getBoundingClientRect();
                            const hit = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
                            return { label: flat(b), inside: box.top >= 0 && box.bottom <= innerHeight, onTop: hit != null && menu.contains(hit) };
                        });
                        const buttonBottom = Math.round(button?.getBoundingClientRect().bottom ?? 0);
                        button?.click();
                        await until(() => document.querySelector("[data-jarvis-tracker-menu]") == null, 3000);
                        return { opened, items, buttonBottom, height: innerHeight };`
                    );
                    await h.shot(SHOT(7, "low-menu"));
                    // the button near the foot proves the window had no room below for the menu
                    const ok = r.opened && r.height - r.buttonBottom < 250 && r.items.length === 6 && r.items.every((i) => i.inside && i.onTop);
                    return [ok, r];
                } finally {
                    await h.cdp("Emulation.setDeviceMetricsOverride", VIEWPORT);
                }
            });

            return steps;
        },
        async teardown(h, ctx) {
            const step = async (what, fn) => {
                try {
                    await fn();
                } catch (e) {
                    console.error(`${NAME} teardown: ${what} failed: ${e?.message ?? e}`);
                }
            };
            await step("close the tabs and drop the seeded initiative", () =>
                page(
                    h,
                    `const W = await mod("app/view/agents/workspacestore.ts");
                    const E = await mod("app/view/jarvis/effortstore.ts");
                    await flush();
                    for (const id of ${JSON.stringify([ctx.oid, AUTO_OID].filter(Boolean))}) W.closeWorkspaceTab(${JSON.stringify(HUB_PANE)}, "initiative:" + id);
                    const cache = new Map(globalStore.get(E.effortDetailAtom));
                    cache.delete("effort:" + ${JSON.stringify(AUTO_OID)});
                    globalStore.set(E.effortDetailAtom, cache);
                    return true;`
                )
            );
            if (ctx.oid != null) {
                await step("delete the created initiative", () =>
                    page(
                        h,
                        `const E = await mod("app/view/jarvis/effortstore.ts");
                        await E.setEffortStatus("effort:" + ${JSON.stringify(ctx.oid)}, "archived");
                        await E.deleteEffort("effort:" + ${JSON.stringify(ctx.oid)});
                        return true;`
                    )
                );
            }
            await step("clear the viewport", () => h.cdp("Emulation.clearDeviceMetricsOverride", {}));
            await step("go home", () => h.goto("cockpit"));
        },
    },
];
