// auto-plan: an autonomous initiative's band, parked chunks and Plan, as its tab in Hub's pane draws them (Task 9 of
// docs/superpowers/plans/2026-12-02-autonomous-initiative-pipeline.md, boards InitE3-Both and InitE3-States; the plan
// that opened in place became the tab with the conductor dashboard, 2026-12-04). The "autonomy" briefing fixture seeds
// the rows; its plans (briefingfixtures.ts AUTONOMY_PLANS) are put in the effort detail cache, since a fixture oid never
// reaches EffortGetCommand. The writes are caught, so no conductor is touched; Stop, Continue and Reopen are answered as
// wavesrv writes them.
import { agentPage, restoreRoster, setRoster } from "./agent-page-fixtures.mjs";
import { answerAuto, lookEval, MODELS_VIEWPORT, releaseRpc, REPLY_LIB, seedAutonomyRuns, takeAuto, UNCUT_LIB } from "./scenarios-shared.mjs";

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
            reopen: band?.querySelector("[data-jarvis-autonomy-reopen]") != null,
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

// the fixture's paused initiative
const PAUSED_OID = "auto-paused";
const NEXT = "Fix the pager before the sweep.";
const REFUSED = "EC-AUTO-BUSY: the initiative's branch is being merged; try again once it ends";
const REOPENED = "fixture-reopened";
const NARROW_PX = 600;

// sets Hub's pane width; null puts back the one it had before the first set
const setPaneWidth = (h, px) =>
    lookEval(h, `
        const { globalStore } = await mod("app/store/jotaiStore.ts");
        const W = await mod("app/view/agents/workspacestore.ts");
        const px = ${JSON.stringify(px)} ?? window.__autoPlanWidth;
        window.__autoPlanWidth ??= globalStore.get(W.hubWorkspaceWidthAtom);
        if (px != null) globalStore.set(W.hubWorkspaceWidthAtom, px);
        await nap(500);
    `);

// where the open tab's band puts its text and its buttons
const bandLayout = (h, title) =>
    lookEval(h, `
        ${UNCUT_LIB}
        ${BAND_OF(title)}
        const el = band();
        const box = el.getBoundingClientRect();
        const text = el.querySelector("[data-jarvis-autonomy-band-text]");
        const buttons = [...el.querySelectorAll("button")].map((b) => b.getBoundingClientRect());
        return {
            px: Math.round(tabOf(${JSON.stringify(title)}).getBoundingClientRect().width),
            text: flat(text),
            whole: uncut(text),
            under: buttons.every((b) => b.top >= text.getBoundingClientRect().bottom),
            inside: buttons.every((b) => b.left >= box.left && b.right <= box.right && b.bottom <= box.bottom),
            buttons: buttons.length,
        };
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

// the cached plan of `oid` with its autonomy changed
const patchAutonomy = (h, oid, over) =>
    lookEval(h, `
        const { globalStore } = await mod("app/store/jotaiStore.ts");
        const { effortDetailAtom } = await mod("app/view/jarvis/effortstore.ts");
        const e = globalStore.get(effortDetailAtom).get("effort:" + ${JSON.stringify(oid)});
        globalStore.set(effortDetailAtom, (prev) => new Map(prev).set("effort:" + e.oid, { ...e, autonomy: { ...e.autonomy, ...${JSON.stringify(over)} } }));
    `);

// the open tab's band, inside a lookEval
const BAND_OF = (title) => `${TAB_OF} const band = () => tabOf(${JSON.stringify(title)})?.querySelector("[data-jarvis-autonomy-band]") ?? null;
    const controls = () => [...(band()?.querySelectorAll("[data-jarvis-autonomy-control]") ?? [])].map((b) => b.dataset.jarvisAutonomyControl);
    const look = () => ({ state: band()?.dataset.jarvisAutonomyBand ?? null, text: flat(band()?.querySelector("[data-jarvis-autonomy-band-text]")), controls: controls(), muted: band()?.classList.contains("bg-surface-raised") ?? null });`;

// presses a band control twice in a row and reads the band once it is in `state`
const pressControl = (h, title, control, state) =>
    lookEval(h, `
        ${BAND_OF(title)}
        const press = () => band()?.querySelector('[data-jarvis-autonomy-control="${control}"]')?.click();
        press();
        await nap(50);
        press();
        await until(() => band()?.dataset.jarvisAutonomyBand === ${JSON.stringify(state)} && controls().length > 0, 4000);
        await nap(700);
        return look();
    `);

// opens the band's Continue field, reads it, types `text`, presses Enter twice and reads the field and the band
// once the send is `refused`, or once it took and the band is back in auto. A null text sends what the field still holds
const continueWith = (h, title, text, refused = false) =>
    lookEval(h, `
        ${BAND_OF(title)}
        ${REPLY_LIB}
        band()?.querySelector('[data-jarvis-autonomy-control="continue"]')?.click();
        await until(() => readReply(band()).focused, 3000);
        await nap(500);
        const opened = { ...readReply(band()), controls: controls() };
        if (!opened.open) return { opened, field: opened, band: look() };
        if (${text != null}) typeReply(band(), ${JSON.stringify(text)});
        await nap(50);
        pressReply(band(), "Enter");
        await nap(50);
        if (replyOf(band()) != null) pressReply(band(), "Enter");
        // the last refusal's line is still leaving as the next send goes out, so each outcome waits for its own signs
        const taken = () => band()?.dataset.jarvisAutonomyBand === "auto" && replyOf(band()) == null && controls().includes("pause");
        await until(() => (${refused} ? readReply(band()).error !== "" : taken()), 8000);
        await nap(700);
        return { opened, field: readReply(band()), band: look() };
    `);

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
            step: "1. the auto initiative's tab: its row selected, the band offers Stop and Pause and reads its landing, the parked chunk is a card with Unblock, and Plan is read-only",
            ok:
                live?.selected === true &&
                live.state === "auto" &&
                same(live.controls, ["stop", "pause"]) &&
                live.primary.length === 0 &&
                live.go &&
                !live.reopen &&
                live.lands === "lands on the initiative branch" &&
                live.band.includes("checks in past 24 chunks") &&
                parked?.unblock === true &&
                live.locked &&
                live.rows > 0 &&
                live.menus === 0,
            detail: JSON.stringify(live),
        });
        await h.shot("cdp-shots/auto-plan-1-auto.png");

        // 2. paused: Stop and Resume, and Plan's status menus are back
        const paused = await openPlan(h, fx.paused);
        steps.push({
            step: "2. a paused initiative's band names the run that finishes and offers Stop and Resume, and every Plan row's status menu is back",
            ok:
                paused?.state === "paused" &&
                same(paused.controls, ["stop", "resume"]) &&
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

        // 4. review: Report, Continue and Merge, Merge primary
        const review = await openPlan(h, fx.review);
        steps.push({
            step: "4. in review the band offers Report, Continue and Merge",
            ok:
                review?.state === "review" &&
                same(review.controls, ["report", "continue", "merge"]) &&
                same(review.primary, ["merge"]),
            detail: JSON.stringify(review),
        });
        await h.shot("cdp-shots/auto-plan-4-review.png");

        // 5. a done initiative no longer has a conductor driving it: its Plan edits again, and its menu offers Pause
        const done = await openPlan(h, fx.done);
        const doneMenu = await menuItems(h, fx.done);
        await moreInitiatives("less");
        steps.push({
            step: "5. a done initiative's band offers Report and Continue, its Plan is editable again and its header menu offers Pause",
            ok: done?.state === "done" && same(done.controls, ["report", "continue"]) && !done.locked && doneMenu.includes("Pause"),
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
            step: "7. with its idle conductor's tab closed, the row and band name the live run, then the next wake once it has landed, with Stop and Pause, and Reopen in Go to it's place, and the Timeline lists the chunks the conductor added",
            ok:
                same(waiting?.controls, ["stop", "pause"]) &&
                !waiting.go &&
                waiting.reopen &&
                onRun?.band === `Waiting, conductor tab closed: run “${fx.closedRun}”` &&
                onRun.state === "waiting" &&
                onRun.row === `tab closedwaits for run “${fx.closedRun}”` &&
                WAKE.test(onWake?.band ?? "") &&
                WAKE.test(onWake.row) &&
                [onRun, onWake].every((r) => r.entries.includes("chunks-added")),
            detail: JSON.stringify({ controls: waiting?.controls, go: waiting?.go, reopen: waiting?.reopen, onRun, onWake }),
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

        // 14. Stop from auto and from paused: one request each, though pressed twice, and the band reads Stopped with
        // Continue alone. Paused in the kickoff there is nothing to report against, so Resume is all it offers
        const stopSent = (oid) => [{ effortoid: oid, action: "stop", inWorkspace: true }];
        await answerAuto(h);
        await openPlan(h, fx.auto);
        const stopAuto = { band: await pressControl(h, fx.auto, "stop", "stopped"), sent: await takeAuto(h) };
        await h.shot("cdp-shots/auto-plan-14-stopped.png");
        await patchAutonomy(h, PAUSED_OID, { pausedfrom: "kickoff" });
        const inKickoff = await openPlan(h, fx.paused);
        await patchAutonomy(h, PAUSED_OID, { pausedfrom: "auto" });
        await openPlan(h, fx.paused);
        const stopPaused = { band: await pressControl(h, fx.paused, "stop", "stopped"), sent: await takeAuto(h) };
        const stopped = (r, oid) => r.band.state === "stopped" && r.band.text.startsWith("Stopped. ") && same(r.band.controls, ["continue"]) && same(r.sent, stopSent(oid));
        steps.push({
            step: "14. Stop, pressed twice, sends one stop with the workspace from auto and from paused, and the band reads Stopped with Continue; paused in the kickoff it offers Resume alone",
            ok: stopped(stopAuto, fx.plan.oid) && stopped(stopPaused, PAUSED_OID) && same(inKickoff?.controls, ["resume"]),
            detail: JSON.stringify({ stopAuto, stopPaused, inKickoff: inKickoff?.controls }),
        });

        // 15. Continue on the initiative step 14 stopped, refused once: its reason is drawn beside the kept line, and the
        // second send, of what the field still holds, puts the band back in auto
        await openPlan(h, fx.auto);
        await answerAuto(h, { refuse: [REFUSED] });
        const refused = await continueWith(h, fx.auto, NEXT, true);
        await h.shot("cdp-shots/auto-plan-15-continue-refused.png");
        const resent = await continueWith(h, fx.auto, null);
        await h.shot("cdp-shots/auto-plan-15-continued.png");
        const asked = (oid, next) => ({ effortoid: oid, action: "continue", next, inWorkspace: true });
        const sentStopped = await takeAuto(h);
        const backInAuto = (r, text) =>
            r.band.state === "auto" && same(r.band.controls, ["stop", "pause"]) && !r.band.muted && !r.field.open && !/stopped/i.test(r.band.text) && !r.band.text.includes(text);
        const timeline = await lookEval(h, `
            ${TAB_OF}
            const tab = () => tabOf(${JSON.stringify(fx.auto)});
            tab()?.querySelector('[data-hub-initiative-switch="timeline"]')?.click();
            const cards = () => [...(tab()?.querySelectorAll("[data-hub-timeline-card]") ?? [])].map(flat);
            await until(() => cards().length > 1, 3000);
            return cards();
        `);
        steps.push({
            step: "15. on a stopped initiative Continue opens a field in its own place; a refused one shows the reason and keeps the line, and the next sends it, one request a press, and the band is back in auto; the Timeline tells both, the line with the second",
            ok:
                refused.opened.focused &&
                refused.opened.inside &&
                refused.opened.send === "Continue" &&
                refused.opened.controls.length === 0 &&
                refused.field.text === NEXT &&
                refused.field.error === REFUSED &&
                refused.field.focused &&
                refused.band.state === "stopped" &&
                backInAuto(resent, "final report") &&
                same(sentStopped, [asked(fx.plan.oid, NEXT), asked(fx.plan.oid, NEXT)]) &&
                timeline[0]?.includes("Continued") &&
                timeline[0].includes(NEXT) &&
                timeline[1]?.includes("Stopped"),
            detail: JSON.stringify({ refused, resent, sentStopped, timeline: timeline.slice(0, 3) }),
        });

        // 16. Continue on a review and on a done initiative: the report's words and buttons go with it
        await moreInitiatives("more");
        await answerAuto(h);
        await openPlan(h, fx.review);
        const fromReview = await continueWith(h, fx.review, NEXT);
        await openPlan(h, fx.done);
        const fromDone = await continueWith(h, fx.done, NEXT);
        await h.shot("cdp-shots/auto-plan-16-done-continued.png");
        const sentFinished = await takeAuto(h);
        await releaseRpc(h, "EffortAutoCommand");
        steps.push({
            step: "16. Continue on a reviewed and on a done initiative sends its line, and the band is back in auto with no report",
            ok:
                same(fromReview.opened.controls, ["report", "merge"]) &&
                backInAuto(fromReview, "chunks landed") &&
                same(fromDone.opened.controls, ["report"]) &&
                backInAuto(fromDone, "Done line moved") &&
                same(sentFinished, [asked("auto-review", NEXT), asked("auto-done", NEXT)]),
            detail: JSON.stringify({ fromReview, fromDone, sentFinished }),
        });

        // 17. at 600px the text keeps its line whole and the buttons wrap under it, none past the band's edge: the closed
        // conductor's band, whose text is the longest, and the review's, which has the most buttons
        await seedPlans(h, true);
        await seedAutonomyRuns(h, {});
        await setPaneWidth(h, NARROW_PX);
        const narrow = {};
        for (const title of [fx.closed, fx.review]) {
            await openPlan(h, title);
            narrow[title] = await bandLayout(h, title);
            await h.shot(`cdp-shots/auto-plan-17-narrow-${title === fx.closed ? "closed" : "review"}.png`);
        }
        await setPaneWidth(h, null);
        steps.push({
            step: "17. in a 600px pane the closed and the reviewed initiative's bands show their text whole, with every button under it and inside the band",
            ok: Object.values(narrow).every((b) => b.px <= NARROW_PX && b.whole && b.under && b.inside && b.buttons >= 4),
            detail: JSON.stringify(narrow),
        });

        // 18. Reopen on the closed conductor: one request, the app stays until the reopened tab reports, then lands on it
        await answerAuto(h, { reopenAs: REOPENED });
        await openPlan(h, fx.closed);
        const before = await lookEval(h, `
            ${BAND_OF(fx.closed)}
            const { globalStore } = await mod("app/store/jotaiStore.ts");
            const press = () => band()?.querySelector("[data-jarvis-autonomy-reopen]")?.click();
            press();
            await nap(50);
            press();
            await until(() => band()?.querySelector("[data-jarvis-autonomy-go]") != null, 4000);
            return { go: band()?.querySelector("[data-jarvis-autonomy-go]") != null, reopen: band()?.querySelector("[data-jarvis-autonomy-reopen]") != null, hub: band() != null };
        `);
        await h.shot("cdp-shots/auto-plan-18-reopening.png");
        await setRoster(h, [{ id: REOPENED, name: "Conductor: " + fx.closed, task: fx.closed, state: "idle", agent: "claude", model: "", activity: "" }]);
        const landed = await lookEval(h, `
            const tree = () => document.querySelector('[data-tree-agent="${REOPENED}"]');
            await until(() => tree()?.offsetParent != null, 8000);
            return { row: tree()?.offsetParent != null };
        `);
        const focus = await agentPage(h, `const m = agentsModel(); return { id: globalStore.get(m.focusIdAtom), surface: globalStore.get(m.surfaceAtom) };`);
        await h.shot("cdp-shots/auto-plan-18-reopened.png");
        const sentReopen = await takeAuto(h);
        await releaseRpc(h, "EffortAutoCommand");
        steps.push({
            step: "18. Reopen on a closed conductor sends one reopen with the workspace, Go to it takes its place, and the app lands on the reopened tab once it is in the roster",
            ok:
                before.hub &&
                before.go &&
                !before.reopen &&
                landed.row &&
                focus.surface === "agent" &&
                focus.id === REOPENED &&
                same(sentReopen, [{ effortoid: fx.closedOid, action: "reopen", inWorkspace: true }]),
            detail: JSON.stringify({ before, landed, focus, sentReopen }),
        });
        await h.goto("jarvis");

        // 19. stopped with the conductor's tab closed, no run live and no line owed: nothing opens a conductor, so the
        // band says none writes the report, beside the two ways on
        await seedPlans(h, true);
        await seedAutonomyRuns(h, { closed: { status: "done", land: { state: "landed" }, completedts: Date.now() } });
        await patchAutonomy(h, fx.closedOid, { state: "stopped", stoppedts: Date.now() });
        await moreInitiatives("more");
        const unreported = await openPlan(h, fx.closed);
        await h.shot("cdp-shots/auto-plan-19-stopped-closed.png");
        await moreInitiatives("less");
        steps.push({
            step: "19. a stopped initiative whose conductor's tab is closed, with nothing due to open one, says no conductor is open to write the report, with Reopen and Continue",
            ok:
                unreported?.state === "stopped" &&
                unreported.text === "Stopped. No conductor is open to write its final report." &&
                unreported.reopen &&
                !unreported.go &&
                same(unreported.controls, ["continue"]),
            detail: JSON.stringify(unreported),
        });
        return steps;
    },
    async teardown(h) {
        await releaseRpc(h, "EffortAutoCommand").catch(() => {});
        await releaseRpc(h, "EffortMutateCommand").catch(() => {});
        await releaseRpc(h, "EffortMergeCommand").catch(() => {});
        await dropKept(h).catch(() => {});
        await setPaneWidth(h, null).catch(() => {});
        await restoreRoster(h).catch(() => {});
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
