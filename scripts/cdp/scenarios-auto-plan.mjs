// auto-plan: an opened autonomous initiative's band and chunk rows (Task 9 of
// docs/superpowers/plans/2026-12-02-autonomous-initiative-pipeline.md, boards InitE3-Both and InitE3-States). The
// "autonomy" briefing fixture seeds the rows; its plans (briefingfixtures.ts AUTONOMY_PLANS) are put in the effort
// detail cache, since a fixture oid never reaches EffortGetCommand. The writes, Pause and Make manual, are caught, so
// no conductor is touched.
import { lookEval, MODELS_VIEWPORT, releaseRpc } from "./scenarios-shared.mjs";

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

// opens the initiative titled `title` (closing any other) and reads its band and chunk rows
const openPlan = (h, title) =>
    lookEval(h, `
        const title = ${JSON.stringify(title)};
        const row = () => [...document.querySelectorAll('[data-jarvis-brief-row="initiative"]')].find((el) => flat(el).includes(title));
        if (row() == null) return null;
        if (row().getAttribute("aria-expanded") !== "true") row().click();
        await until(() => row()?.getAttribute("aria-expanded") === "true" && document.querySelector("[data-jarvis-autonomy-band]") != null, 4000);
        await nap(700);
        // a stage whose chunks are all done starts folded; unfold it so every chunk row reads
        for (const b of document.querySelectorAll('[data-jarvis-tracker-stage][aria-expanded="false"] button[aria-label="Toggle stage"]')) b.click();
        await nap(400);
        row()?.scrollIntoView({ block: "start" });
        await nap(200);
        const band = document.querySelector("[data-jarvis-autonomy-band]");
        const chunks = [...document.querySelectorAll("[data-jarvis-tracker-chunk]")].map((c) => {
            const status = c.querySelector("[data-jarvis-chunk-status]");
            return {
                label: c.dataset.jarvisTrackerChunk,
                worker: c.querySelector("[data-jarvis-chunk-worker]")?.dataset.jarvisChunkWorker ?? null,
                status: status?.dataset.jarvisChunkStatus ?? null,
                readonly: status?.hasAttribute("data-readonly") ?? false,
                menu: status?.tagName === "BUTTON",
                unblock: c.querySelector("[data-jarvis-chunk-unblock]") != null,
                added: c.hasAttribute("data-jarvis-chunk-added"),
            };
        });
        return {
            state: band?.dataset.jarvisAutonomyBand ?? null,
            text: flat(band?.querySelector("[data-jarvis-autonomy-band-text]")),
            go: band?.querySelector("[data-jarvis-autonomy-go]") != null,
            controls: [...(band?.querySelectorAll("[data-jarvis-autonomy-control]") ?? [])].map((b) => b.dataset.jarvisAutonomyControl),
            primary: [...(band?.querySelectorAll("[data-jarvis-autonomy-control][data-primary]") ?? [])].map((b) => b.dataset.jarvisAutonomyControl),
            lands: flat(band?.querySelector("[data-jarvis-autonomy-lands]")),
            band: flat(band),
            footer: [...document.querySelectorAll("[data-jarvis-initiative-action]")].map((b) => b.dataset.jarvisInitiativeAction),
            chunks,
        };
    `);

// closes the conductor of the initiative's fixture (or puts it back), with a wake on its last chunk, and redraws
async function closeConductor(h, oid, closed) {
    await seedPlans(h, false);
    await setFixture(h, null);
    await lookEval(h, `
        const { AUTONOMY_PLANS, BRIEFING_FIXTURES } = ${FIXTURES};
        const plan = AUTONOMY_PLANS.find((e) => e.oid === ${JSON.stringify(oid)});
        const summary = BRIEFING_FIXTURES.autonomy.load.snapshot.state.efforts.find((e) => e.oref === "effort:" + plan.oid);
        const wakets = ${closed} ? new Date(2099, 0, 5, 9, 0).getTime() : undefined;
        for (const e of [plan, summary]) {
            e.autonomy = { ...e.autonomy, conductor: ${closed} ? undefined : "tab:fixture-conductor", workspace: ${closed} ? "fixture-ws" : undefined };
            e.chunks.at(-1).wakets = wakets;
        }
    `);
    await setFixture(h, "autonomy");
    await seedPlans(h, true);
}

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
        const fx = await lookEval(h, `
            const { AUTONOMY_FIXTURE, AUTO_PLAN_FIXTURE } = ${FIXTURES};
            return { ...AUTONOMY_FIXTURE, plan: AUTO_PLAN_FIXTURE };
        `);

        // 1. the auto initiative: the band with Pause, who works each chunk, the parked chunk's Unblock, and status
        // read-only while the conductor drives
        const live = await openPlan(h, fx.auto);
        const chunk = (label) => live?.chunks.find((c) => c.label === label);
        const others = live?.chunks.filter((c) => c.label !== fx.parked) ?? [];
        const parked = chunk(fx.parked);
        const workers = {
            kickoff: chunk(fx.plan.kickoff)?.worker,
            fork: chunk(fx.plan.fork)?.worker,
            building: live?.chunks.find((c) => c.worker?.startsWith("run 8e1f"))?.worker,
            reviewing: live?.chunks.find((c) => c.worker?.startsWith("run 77a0"))?.worker,
            added: fx.plan.added.map((l) => chunk(l)?.worker),
        };
        steps.push({
            step: "1. the auto initiative's band reads Pause and its landing, and the footer has none; chunks name who works them; the parked one offers Unblock; status is read-only",
            ok:
                live?.state === "auto" &&
                same(live.controls, ["pause"]) &&
                live.footer.length > 0 &&
                !live.footer.includes("pause") &&
                live.go &&
                live.lands === "lands on the initiative branch" &&
                live.band.includes("checks in past 24 chunks") &&
                workers.kickoff === "kickoff" &&
                workers.fork === "fork" &&
                workers.building === "run 8e1f · building" &&
                workers.reviewing === "run 77a0 · reviewing" &&
                workers.added.every((w) => /^added \d\d:\d\d$/.test(w ?? "")) &&
                parked?.unblock === true &&
                parked.worker === "parked" &&
                others.length > 0 &&
                others.every((c) => c.readonly && !c.menu && !c.unblock),
            detail: JSON.stringify({ live, workers }),
        });
        await h.shot("cdp-shots/auto-plan-1-auto.png");

        // 2. paused: Resume, and the status menus are back
        const paused = await openPlan(h, fx.paused);
        steps.push({
            step: "2. a paused initiative's band offers Resume and the footer no Pause or Resume, and its chunk status menus are back",
            ok:
                paused?.state === "paused" &&
                same(paused.controls, ["resume"]) &&
                paused.footer.length > 0 &&
                !paused.footer.includes("pause") &&
                same(paused.primary, ["resume"]) &&
                paused.text.startsWith("Paused by you.") &&
                paused.chunks.length > 0 &&
                paused.chunks.every((c) => c.menu && !c.readonly),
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
            return [...document.querySelectorAll("[data-jarvis-tracker-chunk][data-jarvis-chunk-added]")].map((c) => c.dataset.jarvisTrackerChunk);
        `);
        steps.push({
            step: "3. at a check-in the band reads the growth with What it added, Stop and Keep going; What it added marks the added chunks",
            ok:
                checkin?.state === "checkin" &&
                same(checkin.controls, ["what-it-added", "stop", "keep-going"]) &&
                same(checkin.primary, ["keep-going"]) &&
                checkin.text === "The plan grew from 6 to 12 chunks. Keep going?" &&
                same(marked, ["next 3", "next 4", "next 5", "next 6", "next 7", "next 8"]),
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

        // 5. a done initiative no longer has a conductor driving it, so the footer's Pause is back
        const done = await openPlan(h, fx.done);
        await moreInitiatives("less");
        steps.push({
            step: "5. a done initiative's footer offers Pause again",
            ok: done?.state === "done" && done.footer.includes("pause"),
            detail: JSON.stringify(done),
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

        // 7. the auto initiative once its idle conductor's tab is closed: its row and band say when it next wakes
        await closeConductor(h, fx.plan.oid, true);
        const waiting = await openPlan(h, fx.auto);
        const row = await lookEval(h, `
            return flat([...document.querySelectorAll('[data-jarvis-brief-row="initiative"]')].find((el) => flat(el).includes(${JSON.stringify(fx.auto)})));
        `);
        await h.shot("cdp-shots/auto-plan-7-waiting.png");
        await closeConductor(h, fx.plan.oid, false);
        steps.push({
            step: "7. with its idle conductor's tab closed, the row and band read waiting and the next wake, with Pause and no Go to it",
            ok:
                /next wake \w{3} \d+ \d{4} 09:00$/.test(waiting?.text ?? "") &&
                same(waiting.controls, ["pause"]) &&
                !waiting.go &&
                row.includes("waiting") &&
                row.includes("next wake"),
            detail: JSON.stringify({ text: waiting?.text, controls: waiting?.controls, go: waiting?.go, row }),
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
        return steps;
    },
    async teardown(h) {
        await releaseRpc(h, "EffortAutoCommand").catch(() => {});
        // the open plan is kept across surfaces, so close it before its fixture goes
        await h
            .ev(`document.querySelector('[data-jarvis-brief-row="initiative"][aria-expanded="true"]')?.click()`)
            .catch(() => {});
        await seedPlans(h, false).catch(() => {});
        await setFixture(h, null).catch(() => {});
    },
};

export const AUTO_PLAN_SCENARIOS = [autoPlan];
