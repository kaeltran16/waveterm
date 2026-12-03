// hub-runs: Runs at full width with time in state and the chunk link (boards RunsPolished and
// RunsPolishedStaleOpen of the Hub polish plan, docs/superpowers/plans/2026-12-03-hub-polish.md). Step 1 opens the
// Hub on the "hub" fixture and checks the runs it holds; the plan's later tasks add the steps that prove the boards.
import { leaveHub, openHub, scrollToRegion } from "./scenarios-hub-shared.mjs";

const MIN_WIDTH = 1384;
const MIN_DIRECT_AGENTS = 3;
const OLD_QUICK_RUNS = 2;

export const hubRuns = {
    name: "hub-runs",
    surface: "jarvis",
    async arrange() {
        return {};
    },
    async assert(h) {
        const steps = [];
        const f = await openHub(h);
        await scrollToRegion(h, "sessions");
        await h.shot("cdp-shots/hub-runs-1.png");
        const runs = {
            blocked: f.blockedRuns,
            listed: f.blockedRunListed,
            unlisted: f.blockedRunUnlisted,
            executing: f.executingOrchestrator,
            linkedChunkUnstaged: f.linkedChunkUnstaged,
            directAgents: f.directAgents,
            withTask: f.directAgentsWithTask,
            oldQuick: f.oldQuickRuns,
        };
        steps.push({
            step: "1. the Hub opens on the hub fixture at a board width and holds the runs the boards draw",
            ok:
                f.shown &&
                f.width >= MIN_WIDTH &&
                f.bar.includes("hub") &&
                runs.blocked === 2 &&
                runs.listed &&
                runs.unlisted &&
                runs.executing === 1 &&
                runs.linkedChunkUnstaged &&
                runs.directAgents >= MIN_DIRECT_AGENTS &&
                runs.withTask >= MIN_DIRECT_AGENTS &&
                runs.oldQuick === OLD_QUICK_RUNS,
            detail: JSON.stringify({ shown: f.shown, width: f.width, runs }),
        });
        return steps;
    },
    async teardown(h) {
        await leaveHub(h);
    },
};

export const HUB_RUNS_SCENARIOS = [hubRuns];
