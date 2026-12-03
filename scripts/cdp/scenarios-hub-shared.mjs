// Opens the Hub on the "hub" briefing fixture (briefingfixtures.ts HUB_FIXTURE) for the four hub scenarios
// (hub-layout, hub-waiting, hub-initiatives, hub-runs), and reads back the shape the fixture has to hold. The facts
// are computed in the app from the fixture itself, through the same projection the Hub reads, so a scenario step
// that wants "four unverified rows" fails here if the fixture lost them rather than passing on an empty Hub.
import { lookEval, MODELS_VIEWPORT } from "./scenarios-shared.mjs";

const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;

// a fixture stays on after the scenario, so the dev app's next scenario would start on it: teardown puts the live
// data and the live archived list back
export async function leaveHub(h) {
    await lookEval(h, `
        const { briefingFixtureAtom } = await mod("app/view/jarvis/briefingstore.ts");
        const { loadArchivedEfforts } = await mod("app/view/jarvis/effortstore.ts");
        (await mod("app/store/jotaiStore.ts")).globalStore.set(briefingFixtureAtom, null);
        await loadArchivedEfforts().catch(() => {});
    `);
}

export async function openHub(h) {
    await h.cdp("Emulation.setDeviceMetricsOverride", MODELS_VIEWPORT);
    await h.goto("jarvis");
    return await lookEval(h, `
        const { globalStore } = await mod("app/store/jotaiStore.ts");
        const { briefingFixtureAtom } = await mod("app/view/jarvis/briefingstore.ts");
        const { archivedEffortsAtom } = await mod("app/view/jarvis/effortstore.ts");
        const fxm = await mod("app/view/jarvis/briefingfixtures.ts");
        const bm = await mod("app/view/jarvis/briefingmodel.ts");
        const fx = fxm.HUB_FIXTURE;
        globalStore.set(briefingFixtureAtom, "hub");
        const shown = await until(() => flat(document.body).includes(fx.auto), 6000);
        await nap(600);
        // the archived list is the app's own load, which the mount ran before the fixture was chosen
        globalStore.set(archivedEffortsAtom, fxm.HUB_ARCHIVED);
        await nap(300);

        const fix = fxm.BRIEFING_FIXTURES.hub;
        const snap = fix.load.snapshot;
        const week = snap.queryStartedAt - ${SEVEN_DAYS_MS};
        const model = bm.projectBriefing({
            state: snap.state,
            agents: fix.agents,
            actualCursor: snap.actualCursor,
            queryStartedAt: snap.queryStartedAt,
            sevenDaysAgo: week,
        });
        const queue = bm.buildAttentionQueue({
            attention: fix.attention,
            efforts: model.efforts,
            blockers: model.blockers,
            agents: fix.agents,
        });
        const kinds = {};
        for (const q of queue) kinds[q.wireKind] = (kinds[q.wireKind] ?? 0) + 1;

        const efforts = snap.state.efforts;
        const inProject = (p) => efforts.filter((e) => e.project === p);
        const moved = (e) => e.updatedts > week;
        const busy = inProject(fx.busyProject);
        const projects = [...new Set(efforts.map((e) => e.project))];
        const autonomyStates = [...new Set(efforts.map((e) => e.autonomy?.state).filter(Boolean))].sort();
        const opal = inProject(fx.opalProject);
        const runs = model.activeRuns;
        const startOfToday = new Date(snap.queryStartedAt).setHours(0, 0, 0, 0);
        const shippedDays = new Set(
            model.shipped.filter((s) => s.completedTs < startOfToday).map((s) => new Date(s.completedTs).toDateString())
        );
        const unverified = queue.filter((q) => q.wireKind === "run-unverified");
        return {
            shown,
            width: window.innerWidth,
            bar: [...document.querySelectorAll("[data-briefing-fixture]")].map((b) => b.dataset.briefingFixture),
            kinds,
            unverified: unverified.length,
            unverifiedReasonCopy: unverified.some(
                (q) => q.why.startsWith("Not verified: ") && q.why.includes("Once read, acknowledge it with")
            ),
            unverifiedPathTitle: unverified.some((q) => q.title.includes(fx.pathTitleRoot) || q.source.includes(fx.pathTitleRoot)),
            conductorBlockedLatest: queue.some((q) => q.chunk?.parked === true && q.chunk.latest != null),
            projects: projects.length,
            busyMoved: busy.filter(moved).length,
            busyQuiet: busy.filter((e) => !moved(e)).length,
            busyShapes: {
                auto: busy.some((e) => e.autonomy?.state === "auto"),
                blocked: busy.some((e) => e.chunks.some((c) => c.status === "blocked")),
                ticketed: busy.filter((e) => e.ticket).length,
                ticketInTitle: busy.some((e) => e.ticket && e.title.includes(e.ticket)),
                deferred: busy.some((e) => e.chunks.some((c) => c.status === "deferred")),
                handPaused: busy.some((e) => e.status === "paused" && e.autonomy == null),
            },
            openAgent: fix.agents.some((a) => a.effortId != null && efforts.some((e) => e.oref === "effort:" + a.effortId)),
            autonomyStates,
            opalMoved: opal.filter(moved).length,
            opalQuiet: opal.filter((e) => !moved(e)).length,
            quietProjects: projects.filter((p) => inProject(p).every((e) => !moved(e))).length,
            archived: fxm.HUB_ARCHIVED.length,
            archivedProjects: new Set(fxm.HUB_ARCHIVED.map((e) => e.project || "")).size,
            archivedNoProject: fxm.HUB_ARCHIVED.some((e) => !e.project),
            blockedRuns: runs.filter((r) => r.mode === "orchestrator" && r.status === "blocked").length,
            blockedRunListed: queue.some((q) => q.runId === fx.blockedRuns.listed),
            blockedRunUnlisted: !queue.some((q) => q.runId === fx.blockedRuns.unlisted),
            executingOrchestrator: runs.filter((r) => r.mode === "orchestrator" && r.status === "executing").length,
            linkedChunkUnstaged: efforts.some(
                (e) =>
                    e.oref === "effort:" + fx.linkedRun.effortOid &&
                    e.chunks.some((c) => c.label === fx.linkedRun.chunk && !c.stage && c.workrefs?.some((w) => w.oref === "run:" + fx.linkedRun.oid))
            ),
            directAgents: model.directAgents.length,
            directAgentsWithTask: model.directAgents.filter((a) => a.task !== "" && a.task !== a.name).length,
            oldQuickRuns: runs.filter((r) => r.mode === "quick" && r.ts < week).length,
            deltaKinds: [...new Set(model.delta.map((d) => d.kind))].sort(),
            shippedBeforeCursor: model.shipped.filter((s) => s.completedTs >= startOfToday && s.completedTs < snap.actualCursor).length,
            shippedAfterCursor: model.shipped.filter((s) => s.completedTs >= snap.actualCursor && s.fresh).length,
            shippedEarlierDays: shippedDays.size,
        };
    `);
}

// puts a region on screen when the Hub draws it, so the shot shows the section the scenario is about
export const scrollToRegion = (h, region) =>
    h.ev(`document.querySelector('[data-jarvis-brief-region="${region}"]')?.scrollIntoView({ block: "start" })`);
