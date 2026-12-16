// auto-plan: an autonomous initiative's band, parked chunks and Plan, as its tab in Hub's pane draws them (Task 9 of
// docs/superpowers/plans/2026-12-02-autonomous-initiative-pipeline.md, boards InitE3-Both and InitE3-States; the plan
// that opened in place became the tab with the conductor dashboard, 2026-12-04). The "autonomy" briefing fixture seeds
// the rows; its plans (briefingfixtures.ts AUTONOMY_PLANS) are put in the effort detail cache, since a fixture oid never
// reaches EffortGetCommand. The writes, Pause and Make manual, are caught, so no conductor is touched.
import { lookEval, MODELS_VIEWPORT, releaseRpc, seedAutonomyRuns } from "./scenarios-shared.mjs";

const FIXTURES = `await mod("app/view/jarvis/briefingfixtures.ts")`;

const setFixture = (h, name) =>
    lookEval(h, `
        const { briefingFixtureAtom } = await mod("app/view/jarvis/briefingstore.ts");
        (await mod("app/store/jotaiStore.ts")).globalStore.set(briefingFixtureAtom, ${JSON.stringify(name)});
        await nap(700);
    `);

// puts the fixture's plans in the detail cache (on) or takes them out (off)
const seedPlans = (h, on) =>
    lookEval(h, `
        const { AUTONOMY_PLANS } = ${FIXTURES};
        const { globalStore } = await mod("app/store/jotaiStore.ts");
        const { effortDetailAtom } = await mod("app/view/jarvis/effortstore.ts");
        const cache = new Map(globalStore.get(effortDetailAtom));
        for (const e of AUTONOMY_PLANS) {
            if (${on}) cache.set("effort:" + e.oid, e);
            else cache.delete("effort:" + e.oid);
        }
        globalStore.set(effortDetailAtom, cache);
    `);

// the tab of the initiative titled "title", inside a lookEval
const TAB_OF = `const tabOf = (title) => [...document.querySelectorAll("[data-hub-initiative]")].find((t) => flat(t.querySelector("[data-workspace-initiative-title]")) === title) ?? null;`;

// opens the initiative titled `title` as Hub's tab from its row, switches it to Plan, and reads its band, parked cards
// and Plan
const openPlan = (h, title) =>
    lookEval(h, `
        ${TAB_OF}
        const title = ${JSON.stringify(title)};
        const row = () => [...document.querySelectorAll('[data-jarvis-brief-row="initiative"]')].find((el) => flat(el).includes(title));
        if (row() == null) return null;
        if (row().getAttribute("aria-pressed") !== "true") row().click();
        await until(() => row()?.getAttribute("aria-pressed") === "true" && tabOf(title)?.querySelector("[data-jarvis-autonomy-band]") != null, 4000);
        tabOf(title)?.querySelector('[data-hub-initiative-switch="plan"]')?.click();
        await until(() => tabOf(title)?.querySelector("[data-hub-plan]") != null, 3000);
        await nap(700);
        const tab = tabOf(title);
        const band = tab?.querySelector("[data-jarvis-autonomy-band]");
        const plan = tab?.querySelector("[data-hub-plan]");
        return {
            selected: row()?.getAttribute("aria-pressed") === "true",
            state: band?.dataset.jarvisAutonomyBand ?? null,
            text: flat(band?.querySelector("[data-jarvis-autonomy-band-text]")),
            go: band?.querySelector("[data-jarvis-autonomy-go]") != null,
            controls: [...(band?.querySelectorAll("[data-jarvis-autonomy-control]") ?? [])].map((b) => b.dataset.jarvisAutonomyControl),
            primary: [...(band?.querySelectorAll("[data-jarvis-autonomy-control][data-primary]") ?? [])].map((b) => b.dataset.jarvisAutonomyControl),
            lands: flat(band?.querySelector("[data-jarvis-autonomy-lands]")),
            band: flat(band),
            parked: [...(tab?.querySelectorAll("[data-hub-initiative-parked]") ?? [])].map((c) => ({
                text: flat(c),
                unblock: c.querySelector("[data-hub-initiative-unblock]") != null,
            })),
            locked: plan?.dataset.hubPlanLocked != null,
            rows: plan?.querySelectorAll('[role="listitem"]').length ?? 0,
            menus: plan?.querySelectorAll("[data-hub-plan-status]").length ?? 0,
        };
    `);

// the items the tab header's initiative menu offers
const menuItems = (h, title) =>
    lookEval(h, `
        ${TAB_OF}
        const { globalStore } = await mod("app/store/jotaiStore.ts");
        const { contextMenuAtom, closeContextMenu } = await mod("app/store/contextmenu.ts");
        tabOf(${JSON.stringify(title)})?.querySelector("[data-hub-initiative-menu]")?.click();
        await until(() => globalStore.get(contextMenuAtom) != null, 3000);
        const labels = globalStore.get(contextMenuAtom)?.items.map((i) => i.label).filter(Boolean) ?? [];
        closeContextMenu();
        return labels;
    `);

// the items the index row's context menu offers
const rowMenuItems = (h, title) =>
    lookEval(h, `
        const { globalStore } = await mod("app/store/jotaiStore.ts");
        const { contextMenuAtom, closeContextMenu } = await mod("app/store/contextmenu.ts");
        const row = [...document.querySelectorAll('[data-jarvis-brief-row="initiative"]')].find((el) => flat(el).includes(${JSON.stringify(title)}));
        row?.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 200, clientY: 200 }));
        await until(() => globalStore.get(contextMenuAtom) != null, 3000);
        const labels = globalStore.get(contextMenuAtom)?.items.map((i) => i.label).filter(Boolean) ?? [];
        closeContextMenu();
        return labels;
    `);

// the row's second line, the band's text and the Timeline's entries of the initiative titled `title`, whose tab is
// open, once the band's text holds `want` (or as they read when it never does)
const readWait = (h, title, want) =>
    lookEval(h, `
        ${TAB_OF}
        const title = ${JSON.stringify(title)};
        const text = () => flat(tabOf(title)?.querySelector("[data-jarvis-autonomy-band-text]"));
        await until(() => text().includes(${JSON.stringify(want)}), 4000);
        tabOf(title)?.querySelector('[data-hub-initiative-switch="timeline"]')?.click();
        const entries = () => [...(tabOf(title)?.querySelectorAll("[data-hub-timeline-entry]") ?? [])].map((e) => e.dataset.hubTimelineEntry);
        await until(() => entries().length > 0, 3000);
        const row = [...document.querySelectorAll('[data-jarvis-brief-row="initiative"]')].find((el) => flat(el).includes(title));
        return {
            band: text(),
            row: flat(row?.querySelector("[data-jarvis-autonomy-line]")),
            state: row?.querySelector("[data-jarvis-initiative-state]")?.dataset.jarvisInitiativeState ?? null,
            entries: entries(),
        };
    `);

// the fixture's initiative with no conductor, as Make manual leaves one whose branch is not on main
const KEPT_OID = "auto-plain";
const KEPT_BRANCH = "wave/init-5d1f0c3a";
const HOLD = "the checkout is on feature-x, not main";

// puts the manual initiative in the detail cache with its kept branch and the last merge's outcome (null for none)
const keepBranch = (h, merge) =>
    lookEval(h, `
        const { AUTONOMY_PLANS, AUTONOMY_FIXTURE } = ${FIXTURES};
        const { globalStore } = await mod("app/store/jotaiStore.ts");
        const { effortDetailAtom } = await mod("app/view/jarvis/effortstore.ts");
        const cache = new Map(globalStore.get(effortDetailAtom));
        cache.set("effort:${KEPT_OID}", {
            ...AUTONOMY_PLANS[0],
            oid: "${KEPT_OID}",
            title: AUTONOMY_FIXTURE.ordinary,
            autonomy: undefined,
            keptbranch: { branch: "${KEPT_BRANCH}", worktree: "C:/wt/init-5d1f0c3a", keptts: Date.now(), merge: ${JSON.stringify(merge)} ?? undefined },
        });
        globalStore.set(effortDetailAtom, cache);
    `);

const dropKept = (h) =>
    lookEval(h, `
        const { globalStore } = await mod("app/store/jotaiStore.ts");
        const { effortDetailAtom } = await mod("app/view/jarvis/effortstore.ts");
        (await mod("app/view/agents/workspacestore.ts")).closeWorkspaceTab("hub", "initiative:${KEPT_OID}");
        const cache = new Map(globalStore.get(effortDetailAtom));
        cache.delete("effort:${KEPT_OID}");
        globalStore.set(effortDetailAtom, cache);
    `);

// opens the manual initiative's tab from its row and reads its header, and its kept branch once any hold has grown in
const openKept = (h, title) =>
    lookEval(h, `
        ${TAB_OF}
        const title = ${JSON.stringify(title)};
        const row = () => [...document.querySelectorAll('[data-jarvis-brief-row="initiative"]')].find((el) => flat(el).includes(title));
        if (tabOf(title) == null) row()?.click();
        await until(() => tabOf(title) != null, 4000);
        await nap(700);
        const tab = tabOf(title);
        if (tab == null) return null;
        const bar = tab.querySelector("[data-hub-kept-branch]");
        const hold = bar?.querySelector("[data-hub-kept-branch-hold]") ?? null;
        const merge = bar?.querySelector("[data-hub-kept-branch-merge]");
        return {
            band: tab.querySelector("[data-jarvis-autonomy-band]") != null,
            header: flat(tab.querySelector("[data-overview-branch]")),
            text: flat(bar),
            hold: hold == null ? null : flat(hold),
            holdHeight: hold?.getBoundingClientRect().height ?? 0,
            merge: merge != null && !merge.disabled,
        };
    `);

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

export const autoPlan = {
    name: "auto-plan",
    surface: "jarvis",
    // the fixture and its plans carry every state, so nothing is written to the store
    async arrange() {
        return {};
    },
    async assert(h) {
        const steps = [];
        await h.cdp("Emulation.setDeviceMetricsOverride", MODELS_VIEWPORT);
        await h.goto("jarvis");
        await setFixture(h, "autonomy");
        await seedPlans(h, true);
        await seedAutonomyRuns(h, {});
        const fx = await lookEval(h, `
            const { AUTONOMY_FIXTURE, AUTO_PLAN_FIXTURE } = ${FIXTURES};
            return { ...AUTONOMY_FIXTURE, plan: AUTO_PLAN_FIXTURE };
        `);

        // 1. the auto initiative: the band with Pause and its landing, the parked chunk as a card with Unblock, and Plan
        // read-only while the conductor drives
        const live = await openPlan(h, fx.auto);
        const parked = live?.parked.find((c) => c.text.includes(fx.parked));
        steps.push({
            step: "1. the auto initiative's tab: its row selected, the band reads Pause and its landing, the parked chunk is a card with Unblock, and Plan is read-only",
            ok:
                live?.selected === true &&
                live.state === "auto" &&
                same(live.controls, ["pause"]) &&
                live.go &&
                live.lands === "lands on the initiative branch" &&
                live.band.includes("checks in past 24 chunks") &&
                parked?.unblock === true &&
                live.locked &&
                live.rows > 0 &&
                live.menus === 0,
            detail: JSON.stringify(live),
        });
        await h.shot("cdp-shots/auto-plan-1-auto.png");

        // 2. paused: Resume, and Plan's status menus are back
        const paused = await openPlan(h, fx.paused);
        steps.push({
            step: "2. a paused initiative's band names the run that finishes and offers Resume, and every Plan row's status menu is back",
            ok:
                paused?.state === "paused" &&
                same(paused.controls, ["resume"]) &&
                same(paused.primary, ["resume"]) &&
                paused.text === `Paused by you. Run “${fx.pausedRun}” finishes; nothing new starts.` &&
                !paused.locked &&
                paused.rows > 0 &&
                paused.menus === paused.rows,
            detail: JSON.stringify(paused),
        });
        await h.shot("cdp-shots/auto-plan-2-paused.png");

        // 3. a check-in: What it added / Stop / Keep going, and What it added marks the chunks taken in after hand-off
        const checkin = await openPlan(h, fx.checkin);
        await lookEval(h, `
            document.querySelector('[data-jarvis-autonomy-control="what-it-added"]')?.click();
            await nap(400);
        `);
        const marked = await lookEval(h, `
            return [...document.querySelectorAll('[data-hub-plan] [role="listitem"][data-chunk-added]')].map((r) => flat(r));
        `);
        const ADDED = ["next 3", "next 4", "next 5", "next 6", "next 7", "next 8"];
        steps.push({
            step: "3. at a check-in the band reads the growth with What it added, Stop and Keep going; What it added marks the added chunks",
            ok:
                checkin?.state === "checkin" &&
                same(checkin.controls, ["what-it-added", "stop", "keep-going"]) &&
                same(checkin.primary, ["keep-going"]) &&
                checkin.text === "The plan grew from 6 to 12 chunks. Keep going?" &&
                marked.length === ADDED.length &&
                ADDED.every((l) => marked.some((t) => t.includes(l))),
            detail: JSON.stringify({ checkin, marked }),
        });
        await h.shot("cdp-shots/auto-plan-3-checkin.png");

        // the review and the done initiative are past their project's cap, so the group opens for them and closes after
        // (an open group is module state)
        const moreInitiatives = (which) =>
            h.ev(`document.querySelectorAll('[data-jarvis-group-more="${which}"]').forEach((b) => b.click())`);
        await moreInitiatives("more");

        // 4. review: Report and Merge, Merge primary
        const review = await openPlan(h, fx.review);
        steps.push({
            step: "4. in review the band offers Report and Merge",
            ok:
                review?.state === "review" &&
                same(review.controls, ["report", "merge"]) &&
                same(review.primary, ["merge"]),
            detail: JSON.stringify(review),
        });
        await h.shot("cdp-shots/auto-plan-4-review.png");

        // 5. a done initiative no longer has a conductor driving it: its Plan edits again, and its menu offers Pause
        const done = await openPlan(h, fx.done);
        const doneMenu = await menuItems(h, fx.done);
        await moreInitiatives("less");
        steps.push({
            step: "5. a done initiative's Plan is editable again and its header menu offers Pause",
            ok: done?.state === "done" && !done.locked && doneMenu.includes("Pause"),
            detail: JSON.stringify({ done, doneMenu }),
        });

        // 6. Pause on the auto initiative, with the RPC held: the payload names the initiative and the action
        await openPlan(h, fx.auto);
        const sent = await lookEval(h, `
            const { RpcApi } = await mod("app/store/wshclientapi.ts");
            (window.__heldRpc ??= {}).EffortAutoCommand ??= RpcApi.EffortAutoCommand;
            window.__autoPlanSent = [];
            RpcApi.EffortAutoCommand = (_client, data) => {
                window.__autoPlanSent.push(data);
                return new Promise(() => {});
            };
            document.querySelector('[data-jarvis-autonomy-band] [data-jarvis-autonomy-control="pause"]')?.click();
            await until(() => window.__autoPlanSent.length > 0, 3000);
            return window.__autoPlanSent;
        `);
        await h.shot("cdp-shots/auto-plan-6-pause.png");
        await releaseRpc(h, "EffortAutoCommand");
        // the workspace is whichever the app runs in, so only its presence is fixed
        const { workspaceid, ...request } = sent[0] ?? {};
        steps.push({
            step: "6. Pause sends EffortAutoCommand with the initiative, action pause and the workspace",
            ok: sent.length === 1 && !!workspaceid && same(request, { effortoid: fx.plan.oid, action: "pause" }),
            detail: JSON.stringify(sent),
        });

        // 7. an auto initiative whose idle conductor's tab was closed: its row and band name the live run no chunk names,
        // then, with no reload, its next wake once that run has landed; its Timeline keeps its conductor's entries. Its
        // row is past its project's cap
        await moreInitiatives("more");
        const waiting = await openPlan(h, fx.closed);
        const onRun = await readWait(h, fx.closed, fx.closedRun);
        await h.shot("cdp-shots/auto-plan-7-waiting-run.png");
        await seedAutonomyRuns(h, { closed: { status: "done", land: { state: "landed" }, completedts: Date.now() } });
        const onWake = await readWait(h, fx.closed, "next wake");
        await h.shot("cdp-shots/auto-plan-7-waiting-wake.png");
        await moreInitiatives("less");
        const WAKE = /next wake \w{3} \d+ \d{4} 09:00$/;
        steps.push({
            step: "7. with its idle conductor's tab closed, the row and band name the live run, then the next wake once it has landed, with Pause and no Go to it, and the Timeline lists the chunks the conductor added",
            ok:
                same(waiting?.controls, ["pause"]) &&
                !waiting.go &&
                onRun?.band === `Waiting, conductor tab closed: run “${fx.closedRun}”` &&
                onRun.state === "waiting" &&
                onRun.row === `tab closedwaits for run “${fx.closedRun}”` &&
                WAKE.test(onWake?.band ?? "") &&
                WAKE.test(onWake.row) &&
                [onRun, onWake].every((r) => r.entries.includes("chunks-added")),
            detail: JSON.stringify({ controls: waiting?.controls, go: waiting?.go, onRun, onWake }),
        });

        // 8. Make manual waits out the undo window: Undo sends nothing, and the commit sends leave, with the RPC caught
        await openPlan(h, fx.auto);
        const manual = await lookEval(h, `
            const { RpcApi } = await mod("app/store/wshclientapi.ts");
            const { briefUndo } = await mod("app/view/jarvis/briefundo.ts");
            (window.__heldRpc ??= {}).EffortAutoCommand ??= RpcApi.EffortAutoCommand;
            const sent = [];
            RpcApi.EffortAutoCommand = async (_client, data) => {
                sent.push(data);
                return {};
            };
            const leaveBtn = document.querySelector("[data-jarvis-autonomy-band] [data-jarvis-autonomy-leave]");
            const goBtn = document.querySelector("[data-jarvis-autonomy-band] [data-jarvis-autonomy-go]");
            // it closes a session, so it must not read like Go to it beside it
            const distinct = leaveBtn != null && goBtn != null && getComputedStyle(leaveBtn).color !== getComputedStyle(goBtn).color;
            const press = () => document.querySelector("[data-jarvis-autonomy-band] [data-jarvis-autonomy-leave]")?.click();
            const toast = () => document.querySelector("[data-jarvis-brief-toast]");
            press();
            await until(() => toast() != null, 2000);
            const offered = flat(toast());
            toast().querySelector('[data-jarvis-toast-undo="pending"]')?.click();
            await nap(300);
            await briefUndo.flushAll();
            const afterUndo = sent.length;
            press();
            await nap(200);
            await briefUndo.flushAll();
            // the first toast is still leaving, so read the one that follows it
            const toasts = () => [...document.querySelectorAll("[data-jarvis-brief-toast]")].map(flat);
            await until(() => toasts().some((t) => t.startsWith("Manual")), 2000);
            return { distinct, offered, afterUndo, sent, done: toasts().find((t) => t.startsWith("Manual")) ?? toasts().join(" | ") };
        `);
        await h.shot("cdp-shots/auto-plan-8-manual.png");
        await releaseRpc(h, "EffortAutoCommand");
        steps.push({
            step: "8. Make manual reads apart from Go to it, offers Undo and sends nothing when undone; past the window it sends leave for the initiative and names the branch it keeps",
            ok:
                manual?.distinct === true &&
                manual.offered.includes("Making manual") &&
                manual.afterUndo === 0 &&
                manual.done.startsWith("Manual · branch wave/") &&
                !manual.done.includes("undefined") &&
                same(manual.sent, [{ effortoid: fx.plan.oid, action: "leave" }]),
            detail: JSON.stringify(manual),
        });

        // 9. the menu's Pause on the auto initiative, with both writes caught: the conductor is paused, not the status
        await openPlan(h, fx.auto);
        const menuPause = await lookEval(h, `
            ${TAB_OF}
            const { RpcApi } = await mod("app/store/wshclientapi.ts");
            const sent = { auto: [], status: [] };
            for (const [command, to] of [["EffortAutoCommand", sent.auto], ["EffortMutateCommand", sent.status]]) {
                (window.__heldRpc ??= {})[command] ??= RpcApi[command];
                RpcApi[command] = async (_client, data) => {
                    to.push(data);
                    return {};
                };
            }
            const { globalStore } = await mod("app/store/jotaiStore.ts");
            const { contextMenuAtom, closeContextMenu } = await mod("app/store/contextmenu.ts");
            tabOf(${JSON.stringify(fx.auto)})?.querySelector("[data-hub-initiative-menu]")?.click();
            await until(() => globalStore.get(contextMenuAtom) != null, 3000);
            globalStore.get(contextMenuAtom)?.items.find((i) => i.label === "Pause")?.click();
            closeContextMenu();
            const toasts = () => [...document.querySelectorAll("[data-jarvis-brief-toast]")].map(flat);
            await until(() => toasts().some((t) => t.startsWith("Paused")), 3000);
            return { ...sent, toasts: toasts() };
        `);
        await h.shot("cdp-shots/auto-plan-9-menu-pause.png");
        await releaseRpc(h, "EffortAutoCommand");
        await releaseRpc(h, "EffortMutateCommand");
        const { workspaceid: menuWorkspace, ...menuRequest } = menuPause?.auto?.[0] ?? {};
        steps.push({
            step: "9. the auto initiative's menu Pause sends one pause with the initiative and the workspace, writes no status, and toasts Paused",
            ok:
                menuPause?.auto?.length === 1 &&
                !!menuWorkspace &&
                same(menuRequest, { effortoid: fx.plan.oid, action: "pause" }) &&
                menuPause.status.length === 0 &&
                menuPause.toasts.some((t) => t.startsWith("Paused")),
            detail: JSON.stringify(menuPause),
        });

        // 10 and 11. the tab's menu and the row's follow the conductor, as the band does
        const pauseItems = (labels) => labels.filter((l) => l === "Pause" || l === "Resume");
        const menusOf = async (title) => {
            await openPlan(h, title);
            return { tab: await menuItems(h, title), row: await rowMenuItems(h, title) };
        };
        const pausedMenus = await menusOf(fx.paused);
        steps.push({
            step: "10. the paused initiative's tab menu and row menu offer Resume, not Pause",
            ok: same(pauseItems(pausedMenus.tab), ["Resume"]) && same(pauseItems(pausedMenus.row), ["Resume"]),
            detail: JSON.stringify(pausedMenus),
        });
        const checkinMenus = await menusOf(fx.checkin);
        steps.push({
            step: "11. at a check-in the tab menu and the row menu offer neither Pause nor Resume, and still offer Archive",
            ok: [checkinMenus.tab, checkinMenus.row].every((m) => pauseItems(m).length === 0 && m.includes("Archive")),
            detail: JSON.stringify(checkinMenus),
        });

        // 12. a manual initiative with a kept branch: its tab names the branch with Merge, and Merge sends it, with the
        // RPC caught and answering a hold
        await keepBranch(h, null);
        const kept = await openKept(h, fx.ordinary);
        await h.shot("cdp-shots/auto-plan-12-kept.png");
        const merged = await lookEval(h, `
            const { RpcApi } = await mod("app/store/wshclientapi.ts");
            (window.__heldRpc ??= {}).EffortMergeCommand ??= RpcApi.EffortMergeCommand;
            const sent = [];
            RpcApi.EffortMergeCommand = async (_client, data) => {
                sent.push(data);
                return { state: "held", reason: ${JSON.stringify(HOLD)} };
            };
            document.querySelector("[data-hub-kept-branch] [data-hub-kept-branch-merge]")?.click();
            const toasts = () => [...document.querySelectorAll("[data-jarvis-brief-toast]")].map(flat);
            await until(() => toasts().some((t) => t.startsWith("Merge held")), 3000);
            return { sent, toasts: toasts() };
        `);
        await releaseRpc(h, "EffortMergeCommand");
        steps.push({
            step: "12. a manual initiative's tab shows its kept branch with Merge and names it in the header; Merge sends the merge for that initiative",
            ok:
                kept?.band === false &&
                kept.header === KEPT_BRANCH &&
                kept.text.includes("not merged") &&
                kept.text.includes(KEPT_BRANCH) &&
                kept.merge === true &&
                kept.hold === null &&
                same(merged?.sent, [{ effortoid: KEPT_OID }]),
            detail: JSON.stringify({ kept, merged }),
        });

        // 13. the hold arrives on the record, as the server's write brings it: its line grows under the branch
        await keepBranch(h, { state: "held", reason: HOLD });
        const held = await openKept(h, fx.ordinary);
        await h.shot("cdp-shots/auto-plan-13-held.png");
        steps.push({
            step: "13. a held merge of the kept branch shows its reason, with Merge still there to press",
            ok: held?.hold === `Merge held: ${HOLD}` && held.holdHeight > 0 && held.merge === true,
            detail: JSON.stringify(held),
        });
        return steps;
    },
    async teardown(h) {
        await releaseRpc(h, "EffortAutoCommand").catch(() => {});
        await releaseRpc(h, "EffortMutateCommand").catch(() => {});
        await releaseRpc(h, "EffortMergeCommand").catch(() => {});
        await dropKept(h).catch(() => {});
        // Hub's tabs outlive the surface, so the fixture's close before it goes
        await lookEval(
            h,
            `
            const { AUTONOMY_PLANS } = ${FIXTURES};
            const W = await mod("app/view/agents/workspacestore.ts");
            for (const e of AUTONOMY_PLANS) W.closeWorkspaceTab("hub", "initiative:" + e.oid);
        `
        ).catch(() => {});
        await seedPlans(h, false).catch(() => {});
        await seedAutonomyRuns(h, null).catch(() => {});
        await setFixture(h, null).catch(() => {});
    },
};

export const AUTO_PLAN_SCENARIOS = [autoPlan];
