// auto-hub: Hub's rows and Waiting cards for initiatives the conductor drives (Task 8 of
// docs/superpowers/plans/2026-12-02-autonomous-initiative-pipeline.md, board Main). Everything is seeded by the
// "autonomy" briefing fixture (briefingfixtures.ts AUTONOMY_FIXTURE); the one write, Keep going, is held, so no
// conductor is touched.
import {
    closeWaitingTray,
    lookEval,
    lookHover,
    MODELS_VIEWPORT,
    openWaitingTray,
    releaseRpc,
    seedAutonomyRuns,
} from "./scenarios-shared.mjs";

const setFixture = (h, name) =>
    lookEval(h, `
        const { briefingFixtureAtom } = await mod("app/view/jarvis/briefingstore.ts");
        (await mod("app/store/jotaiStore.ts")).globalStore.set(briefingFixtureAtom, ${JSON.stringify(name)});
        await nap(700);
    `);

// the fixture's titles, read from the app so the scenario and the fixture cannot drift
const FIXTURE = `(await mod("app/view/jarvis/briefingfixtures.ts")).AUTONOMY_FIXTURE`;

export const autoHub = {
    name: "auto-hub",
    surface: "jarvis",
    // the fixture carries every state, so nothing is written to the store
    async arrange() {
        return {};
    },
    async assert(h) {
        const steps = [];
        await h.cdp("Emulation.setDeviceMetricsOverride", MODELS_VIEWPORT);
        await h.goto("jarvis");
        await setFixture(h, "autonomy");
        await seedAutonomyRuns(h, {});

        // 1. the Waiting tray holds the five initiative cards and the parked chunk, each with its buttons
        await openWaitingTray(h);
        const waiting = await lookEval(h, `
            const fx = ${FIXTURE};
            await until(() => document.querySelectorAll('[data-jarvis-brief-row="queue"]').length >= 6, 4000);
            await nap(500);
            const rows = [...document.querySelectorAll('[data-jarvis-brief-row="queue"]')];
            const card = (title) => {
                const r = rows.find((el) => flat(el).includes(title));
                if (r == null) return null;
                const kind = r.querySelector("[data-jarvis-queue-kind]");
                return {
                    text: flat(r),
                    kind: flat(kind),
                    pulse: kind?.classList.contains("pulse-glow") ?? false,
                    acts: [...r.querySelectorAll("[data-jarvis-queue-act]")].map((b) => flat(b)),
                    primary: [...r.querySelectorAll("[data-jarvis-queue-act][data-primary]")].map((b) => flat(b)),
                    conductor: r.querySelector("[data-jarvis-queue-conductor]") != null,
                };
            };
            return {
                fx,
                checkin: card(fx.checkin),
                review: card(fx.review),
                held: card(fx.held),
                parked: card(fx.parked),
                done: card(fx.done),
                stopped: card(fx.stopped),
            };
        `);
        const { fx } = waiting;
        const is = (c, kind, acts) => c != null && c.kind === kind && JSON.stringify(c.acts) === JSON.stringify(acts);
        steps.push({
            step: "1. Waiting shows the check-in, review, held, parked and done cards with their buttons",
            ok:
                is(waiting.checkin, "check-in", ["Keep going", "Stop"]) &&
                waiting.checkin.pulse &&
                is(waiting.review, "review", ["Report", "Merge"]) &&
                JSON.stringify(waiting.review.primary) === JSON.stringify(["Merge"]) &&
                is(waiting.held, "held", ["Open", "Retry"]) &&
                is(waiting.parked, "blocked chunk", ["Unblock", "Done"]) &&
                waiting.parked.conductor &&
                is(waiting.done, "done", ["Report", "Ack"]),
            detail: JSON.stringify(waiting),
        });
        await h.shot("cdp-shots/auto-hub-1-waiting.png");
        await closeWaitingTray(h);

        // 2. Initiatives: the auto row with the conductor's latest move, the paused row with the run that finishes, the
        // closed conductor's row with the run it waits for (past its project's cap, so the group opens for it and closes
        // after), and an ordinary row whose hover brings Run autonomously
        const rowsExpr = `[...document.querySelectorAll('[data-jarvis-brief-row="initiative"]')]`;
        const moreInitiatives = (which) =>
            h.ev(`document.querySelectorAll('[data-jarvis-group-more="${which}"]').forEach((b) => b.click())`);
        await moreInitiatives("more");
        const box = await lookEval(h, `
            const fx = ${FIXTURE};
            const r = ${rowsExpr}.find((el) => flat(el).includes(fx.ordinary));
            r?.scrollIntoView({ block: "center" });
            await nap(300);
            const b = r?.getBoundingClientRect();
            return b ? { x: b.left + b.width / 2, y: b.top + b.height / 2 } : null;
        `);
        if (box != null) {
            await lookHover(h, box.x, box.y);
        }
        const initiatives = await lookEval(h, `
            const fx = ${FIXTURE};
            await nap(300);
            const rows = ${rowsExpr};
            const row = (title) => {
                const r = rows.find((el) => flat(el).includes(title));
                if (r == null) return null;
                const run = r.querySelector("[data-jarvis-run-autonomously]");
                // the row's actions show and hide together
                const acts = r.querySelector("[data-jarvis-initiative-actions]");
                return {
                    state: r.querySelector("[data-jarvis-initiative-state]")?.dataset.jarvisInitiativeState ?? null,
                    line: flat(r.querySelector("[data-jarvis-autonomy-line]")),
                    run: run != null,
                    runShown: run != null && getComputedStyle(acts).opacity === "1",
                };
            };
            return { auto: row(fx.auto), paused: row(fx.paused), closed: row(fx.closed), ordinary: row(fx.ordinary) };
        `);
        const { auto, paused, closed, ordinary } = initiatives;
        steps.push({
            step: "2. an auto row reads the conductor's latest move, a paused row and a closed conductor's row the run each waits for, an ordinary row Run autonomously",
            ok:
                auto?.state === "auto" &&
                auto.line.startsWith("conductor") &&
                auto.line.includes(fx.latest) &&
                !auto.run &&
                paused?.state === "paused" &&
                paused.line.startsWith("paused by you") &&
                paused.line.endsWith(`run “${fx.pausedRun}” finishing; nothing new starts`) &&
                !paused.run &&
                closed?.state === "asleep" &&
                closed.line.startsWith("tab closed") &&
                closed.line.endsWith(`waits for run “${fx.closedRun}”`) &&
                !closed.run &&
                ordinary?.state === null &&
                ordinary.runShown,
            detail: JSON.stringify(initiatives),
        });
        await h.shot("cdp-shots/auto-hub-2-initiatives.png");

        // 2b. the auto row's last note written by an agent other than its conductor reads "agent": the note is set on
        // the fixture's own row in the page, and put back after, so no other scenario counts another row
        const otherWriter = await lookEval(h, `
            const fx = ${FIXTURE};
            const F = await mod("app/view/jarvis/briefingfixtures.ts");
            const { briefingFixtureAtom } = await mod("app/view/jarvis/briefingstore.ts");
            const { globalStore } = await mod("app/store/jotaiStore.ts");
            const orig = F.BRIEFING_FIXTURES.autonomy;
            const snap = orig.load.snapshot;
            const efforts = snap.state.efforts.map((e) =>
                e.title === fx.auto ? { ...e, lastnote: { ...e.lastnote, author: "agent", session: "agent:auto-hub-other-agent" } } : e
            );
            const reload = (fixture) => {
                F.BRIEFING_FIXTURES.autonomy = fixture;
                globalStore.set(briefingFixtureAtom, null);
                globalStore.set(briefingFixtureAtom, "autonomy");
            };
            const line = () => flat(${rowsExpr}.find((el) => flat(el).includes(fx.auto))?.querySelector("[data-jarvis-autonomy-line]"));
            reload({ ...orig, load: { ...orig.load, snapshot: { ...snap, state: { ...snap.state, efforts } } } });
            const drawn = await until(() => line().startsWith("agent"), 4000);
            const seen = line();
            reload(orig);
            const back = await until(() => line().startsWith("conductor"), 4000);
            return { drawn, seen, back };
        `);
        steps.push({
            step: "2b. an auto row whose last note another agent wrote names agent as its writer, not the conductor",
            ok: otherWriter.drawn && otherWriter.seen.includes(fx.latest) && otherWriter.back,
            detail: JSON.stringify(otherWriter),
        });
        await moreInitiatives("less");
        await h.cdp("Input.dispatchMouseEvent", { type: "mouseMoved", x: 0, y: 0 });

        // 3. Keep going on the check-in, with the RPC held: the payload names the initiative and the action
        await openWaitingTray(h);
        const sent = await lookEval(h, `
            const fx = ${FIXTURE};
            const { RpcApi } = await mod("app/store/wshclientapi.ts");
            (window.__heldRpc ??= {}).EffortAutoCommand ??= RpcApi.EffortAutoCommand;
            window.__autoHubSent = [];
            RpcApi.EffortAutoCommand = (_client, data) => {
                window.__autoHubSent.push(data);
                return new Promise(() => {});
            };
            const r = [...document.querySelectorAll('[data-jarvis-brief-row="queue"]')].find((el) => flat(el).includes(fx.checkin));
            r?.scrollIntoView({ block: "center" });
            r?.querySelector('[data-jarvis-queue-act="keep-going"]')?.click();
            await until(() => window.__autoHubSent.length > 0, 3000);
            return { oid: fx.checkinOid, sent: window.__autoHubSent };
        `);
        await h.shot("cdp-shots/auto-hub-3-keep-going.png");
        await closeWaitingTray(h);
        await releaseRpc(h, "EffortAutoCommand");
        // the workspace is whichever the app runs in, so only its presence is fixed
        const { workspaceid, ...request } = sent.sent[0] ?? {};
        steps.push({
            step: "3. Keep going sends EffortAutoCommand with the initiative, action keepgoing and the workspace",
            ok:
                sent.sent.length === 1 &&
                !!workspaceid &&
                JSON.stringify(request) === JSON.stringify({ effortoid: sent.oid, action: "keepgoing" }),
            detail: JSON.stringify(sent),
        });

        // 4. the initiative whose start the CPU gate refused: its row is queued and its band waits for CPU, and Pause
        // stays. One whose conductor's tab was closed is asleep. "waiting" is the user's word alone (W4-7).
        // Its row is past its project's cap, so the group opens for it and closes after
        const gated = await lookEval(h, `
            const fx = ${FIXTURE};
            const { AUTONOMY_PLANS } = await mod("app/view/jarvis/briefingfixtures.ts");
            const { effortDetailAtom } = await mod("app/view/jarvis/effortstore.ts");
            const { globalStore } = await mod("app/store/jotaiStore.ts");
            // a fixture oid is in no store, so its tab reads the detail cache
            const key = "effort:" + fx.gatedOid;
            const plan = AUTONOMY_PLANS.find((e) => e.oid === fx.gatedOid);
            if (plan != null) globalStore.set(effortDetailAtom, (prev) => new Map(prev).set(key, plan));
            const more = (which) => document.querySelectorAll('[data-jarvis-group-more="' + which + '"]').forEach((b) => b.click());
            more("more");
            const row = () => ${rowsExpr}.find((el) => flat(el).includes(fx.gated));
            await until(() => row() != null, 3000);
            row()?.scrollIntoView({ block: "center" });
            row()?.click();
            const band = () => document.querySelector('[data-hub-initiative="' + fx.gatedOid + '"] [data-jarvis-autonomy-band]');
            await until(() => band() != null, 4000);
            await nap(700);
            const asleep = ${rowsExpr}.find((el) => flat(el).includes(fx.asleep));
            return {
                asleep: {
                    state: asleep?.querySelector("[data-jarvis-initiative-state]")?.dataset.jarvisInitiativeState ?? null,
                    pill: flat(asleep?.querySelector("[data-jarvis-initiative-state]")),
                    line: flat(asleep?.querySelector("[data-jarvis-autonomy-line]")),
                },
                row: { state: row()?.querySelector("[data-jarvis-initiative-state]")?.dataset.jarvisInitiativeState ?? null,
                    line: flat(row()?.querySelector("[data-jarvis-autonomy-line]")) },
                band: { text: flat(band()?.querySelector("[data-jarvis-autonomy-band-text]")),
                    controls: [...(band()?.querySelectorAll("[data-jarvis-autonomy-control]") ?? [])].map((b) => b.dataset.jarvisAutonomyControl) },
            };
        `);
        await h.shot("cdp-shots/auto-hub-4-waiting-for-cpu.png");
        steps.push({
            step: "4. an auto initiative whose start was refused: its row reads queued and the conductor waiting for CPU, its band Waiting for CPU with Stop and Pause still there",
            ok:
                gated.row.state === "queued" &&
                gated.row.line.startsWith("conductor") &&
                gated.row.line.endsWith("waiting for CPU") &&
                gated.band.text === "Waiting for CPU" &&
                JSON.stringify(gated.band.controls) === JSON.stringify(["stop", "pause"]),
            detail: JSON.stringify(gated),
        });
        steps.push({
            step: "4b. an auto initiative whose conductor's tab was closed reads asleep, with when Arc wakes it",
            ok:
                gated.asleep.state === "asleep" &&
                gated.asleep.pill === "asleep" &&
                gated.asleep.line.startsWith("tab closed") &&
                gated.asleep.line.endsWith("no wake date set"),
            detail: JSON.stringify(gated.asleep),
        });
        await lookEval(h, `
            const fx = ${FIXTURE};
            const { effortDetailAtom } = await mod("app/view/jarvis/effortstore.ts");
            const { globalStore } = await mod("app/store/jotaiStore.ts");
            (await mod("app/view/agents/workspacestore.ts")).closeWorkspaceTab("hub", "initiative:" + fx.gatedOid);
            document.querySelectorAll('[data-jarvis-group-more="less"]').forEach((b) => b.click());
            globalStore.set(effortDetailAtom, (prev) => {
                const next = new Map(prev);
                next.delete("effort:" + fx.gatedOid);
                return next;
            });
        `);

        // 5. the initiative stopped before anything was built: its card (read in step 1) and its band say so, and Report
        // is the primary button of both. Its row is past its project's cap, so the group opens for it and closes after
        const band = await lookEval(h, `
            const fx = ${FIXTURE};
            const { AUTONOMY_PLANS } = await mod("app/view/jarvis/briefingfixtures.ts");
            const { effortDetailAtom } = await mod("app/view/jarvis/effortstore.ts");
            const { globalStore } = await mod("app/store/jotaiStore.ts");
            const more = (which) => document.querySelectorAll('[data-jarvis-group-more="' + which + '"]').forEach((b) => b.click());
            const plan = AUTONOMY_PLANS.find((e) => e.oid === fx.stoppedOid);
            globalStore.set(effortDetailAtom, (prev) => new Map(prev).set("effort:" + fx.stoppedOid, plan));
            more("more");
            const row = () => ${rowsExpr}.find((el) => flat(el).includes(fx.stopped));
            await until(() => row() != null, 3000);
            row()?.click();
            const band = () => document.querySelector('[data-hub-initiative="' + fx.stoppedOid + '"] [data-jarvis-autonomy-band]');
            await until(() => band() != null, 4000);
            await nap(700);
            const controls = [...(band()?.querySelectorAll("[data-jarvis-autonomy-control]") ?? [])];
            const out = {
                green: band() == null || [band(), ...band().querySelectorAll("*")].some((el) => /(^|\\s)(bg|border)-success/.test(el.getAttribute("class") ?? "")),
                text: flat(band()?.querySelector("[data-jarvis-autonomy-band-text]")),
                controls: controls.map((b) => flat(b)),
                primary: controls.filter((b) => b.dataset.primary != null).map((b) => flat(b)),
            };
            more("less");
            return out;
        `);
        await h.shot("cdp-shots/auto-hub-5-stopped.png");
        const ENDED = "topped, 0 of 3 done clauses met";
        const reportFirst = (c, acts, want) =>
            JSON.stringify(acts) === JSON.stringify(want) && JSON.stringify(c.primary) === JSON.stringify(["Report"]);
        steps.push({
            step: "5. a stopped initiative with no clause met: its waiting card and its band read Stopped, 0 of 3 done clauses met, with Report primary and Merge not, the band's Continue between them, and the band is not green",
            ok:
                waiting.stopped?.text.includes(`s${ENDED}`) &&
                reportFirst(waiting.stopped, waiting.stopped.acts, ["Report", "Merge"]) &&
                band.text.startsWith(`S${ENDED}`) &&
                reportFirst(band, band.controls, ["Report", "Continue", "Merge"]) &&
                !band.green,
            detail: JSON.stringify({ card: waiting.stopped, band }),
        });
        await lookEval(h, `
            const fx = ${FIXTURE};
            const { effortDetailAtom } = await mod("app/view/jarvis/effortstore.ts");
            const { globalStore } = await mod("app/store/jotaiStore.ts");
            (await mod("app/view/agents/workspacestore.ts")).closeWorkspaceTab("hub", "initiative:" + fx.stoppedOid);
            globalStore.set(effortDetailAtom, (prev) => {
                const next = new Map(prev);
                next.delete("effort:" + fx.stoppedOid);
                return next;
            });
        `);

        return steps;
    },
    async teardown(h) {
        await seedAutonomyRuns(h, null).catch(() => {});
        await setFixture(h, null).catch(() => {});
    },
};

export const AUTO_HUB_SCENARIOS = [autoHub];
