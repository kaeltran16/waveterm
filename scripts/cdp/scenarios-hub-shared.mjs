// Opens the Hub on the "hub" briefing fixture (briefingfixtures.ts HUB_FIXTURE) for the four hub scenarios
// (hub-layout, hub-waiting, hub-initiatives, hub-runs), and reads back the shape the fixture has to hold. The facts
// are computed in the app from the fixture itself, through the same projection the Hub reads, so a scenario step
// that wants "four unverified rows" fails here if the fixture lost them rather than passing on an empty Hub.
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import {
    assistantText,
    closeTabs,
    makeTab,
    pinDefaultView,
    restoreDefaultView,
    userText,
    writeTranscript,
} from "./agent-page-fixtures.mjs";
import { channelRuns, CREATE_TIMEOUT_MS, fstWriteRun, lookEval, MODELS_VIEWPORT } from "./scenarios-shared.mjs";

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
        // what the fixture's snapshot calls a run, which its row never reads
        const orchestrators = (status) => snap.state.projects
            .flatMap((p) => p.active ?? [])
            .filter((a) => a.kind === "run" && a.mode === "orchestrator" && a.detail === "status: " + status).length;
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
            blockedRuns: orchestrators("blocked"),
            blockedRunListed: queue.some((q) => q.runId === fx.blockedRuns.listed),
            blockedRunUnlisted: !queue.some((q) => q.runId === fx.blockedRuns.unlisted),
            executingOrchestrator: orchestrators("executing"),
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

export const RUN_STOPPED_WORKER = "worker exited";

// A real quick run, stored as one whose worker exited and left no tab: Open and a row's click have a run to load.
// deferstart spawns nothing, and no agent ever worked it. The lead that asks a question gets a real tab with no
// controller and a transcript, since an agent's page draws its ask only under a session.
export async function arrangeStoppedRun(h, ctx, label) {
    const wslist = await h.rpc("workspacelist", null);
    ctx.channelId ??= (await h.rpc("createchannel", { name: `verify-${label}`, projectpath: ctx.cwd })).oid;
    const made = await h.rpc("createrun", {
        channelid: ctx.channelId,
        workspaceid: wslist[0].workspacedata.oid,
        goal: "Tidy the README badges",
        runtime: "claude",
        mode: "quick",
        deferstart: true,
    }, { timeout: CREATE_TIMEOUT_MS });
    ctx.stoppedRunId = made.run.id;
    await fstWriteRun(h, ctx.stoppedRunId, (run) => ({
        ...run,
        status: "blocked",
        sessionid: "fx-no-such-session",
        phases: [{ ...run.phases[0], state: "failed", workerorefs: [], donets: Date.now() - 12 * 60_000 }],
    }));
    ctx.asker = await makeTab(h, ctx, { label: "hub-asking-lead", blockMeta: { view: "term", controller: null } });
    ctx.asker.transcript = writeTranscript(ctx.cwd, "asking-lead", [
        userText("Merge the retry lanes.", { cwd: ctx.cwd }),
        assistantText("Both lanes edit the same README line, so I need your call.", { cwd: ctx.cwd }),
    ]);
    await pinDefaultView(h, "rendered");
}

export async function cancelStoppedRun(h, ctx) {
    if (!ctx.stoppedRunId) return;
    const run = (await channelRuns(h, ctx.channelId)).find((r) => r.id === ctx.stoppedRunId);
    if (run?.status !== "cancelled") await h.rpc("cancelrun", { channelid: ctx.channelId, runid: ctx.stoppedRunId });
}

// The Hub on the "hub-stopped" fixture: its Run objects in the page's object cache, its asking leads on the page's
// roster, its stopped quick run the real one above, and its plan review's plan a file that exists.
export async function showStoppedHub(h, ctx) {
    const plan = join(ctx.cwd, "tenant-rename.md");
    writeFileSync(plan, "# Tenant rename\n\n### Task 1: Rename the column\n\nKeep the old one for a release.\n");
    return lookEval(h, `
        const WOS = await mod("app/store/wos.ts");
        const { globalStore } = await mod("app/store/jotaiStore.ts");
        const { devMockAgentsAtom } = await mod("app/view/agents/devmock.ts");
        const { briefingFixtureAtom } = await mod("app/view/jarvis/briefingstore.ts");
        const fxm = await mod("app/view/jarvis/briefingfixtures.ts");
        const fx = fxm.HUB_STOPPED;
        // the fixture, with the real run, tab, block and plan in place of its own
        const asker = ${JSON.stringify(ctx.asker)};
        const real = (v) => JSON.parse(
            JSON.stringify(v)
                .replaceAll("blk-" + fx.question.agent, asker.blockId)
                .replaceAll(fx.question.agent, asker.tabId)
                .replaceAll(fx.workerGone.oid, ${JSON.stringify(ctx.stoppedRunId)})
                .replaceAll(JSON.stringify(fx.planPath).slice(1, -1), ${JSON.stringify(JSON.stringify(plan).slice(1, -1))})
        );
        for (const obj of real(fxm.HUB_STOPPED_RUNS.filter((r) => r.oid !== fx.workerGone.oid))) {
            WOS.updateWaveObject({ updatetype: "update", otype: "run", oid: obj.oid, obj });
        }
        fxm.BRIEFING_FIXTURES.hubStoppedReal = real(fxm.BRIEFING_FIXTURES["hub-stopped"]);
        globalStore.set(
            devMockAgentsAtom,
            real(fxm.HUB_STOPPED_AGENTS).map((a) => (a.id === asker.tabId ? { ...a, transcriptPath: asker.transcript } : a))
        );
        globalStore.set(briefingFixtureAtom, "hubStoppedReal");
        await until(() => flat(document.body).includes(fx.leadDown.title), 6000);
        await nap(600);
        return fx;
    `);
}

export async function leaveStoppedHub(h, ctx) {
    await lookEval(h, `
        const { globalStore } = await mod("app/store/jotaiStore.ts");
        const fxm = await mod("app/view/jarvis/briefingfixtures.ts");
        globalStore.set((await mod("app/view/agents/docreview.ts")).docReviewAtom, null);
        globalStore.set((await mod("app/view/jarvis/briefingstore.ts")).briefingFixtureAtom, null);
        globalStore.set((await mod("app/view/agents/devmock.ts")).devMockAgentsAtom, null);
        delete fxm.BRIEFING_FIXTURES.hubStoppedReal;
    `);
    if (ctx.asker == null) return;
    await restoreDefaultView(h);
    await closeTabs(h, ctx);
}

// where an Answer landed: the review dialog over the surface under it, or the asking agent's page with its options
export const readAnswerLanding = (h, title) =>
    lookEval(h, `
        const panel = () => document.querySelector("[data-doc-review]")?.closest('[role="dialog"]');
        const options = () => [...document.querySelectorAll("[data-ask-option]")].filter((o) => o.checkVisibility());
        await until(() => panel() != null || options().length > 0, 6000);
        await nap(700);
        return {
            review: flat(panel()?.querySelector("[data-doc-review]")),
            onHub: document.querySelector('[data-jarvis-region="brief"]') != null,
            runTab: document.querySelector('[data-jarvis-region="brief"] [data-workspace-run]') != null,
            options: options().map(flat),
            header: flat(document.querySelector("[data-agent-header]")).includes(${JSON.stringify(title)}),
        };
    `);

// puts a region on screen when the Hub draws it, so the shot shows the section the scenario is about
export const scrollToRegion = (h, region) =>
    h.ev(`document.querySelector('[data-jarvis-brief-region="${region}"]')?.scrollIntoView({ block: "start" })`);
