// hub-waiting: the Waiting tray (board HubWaitingOpen of the Hub polish plan,
// docs/superpowers/plans/2026-12-03-hub-polish.md). Step 1 opens the Hub on the "hub" fixture and checks the queue
// it holds; the plan's later tasks add the steps that prove the tray.
import { leaveHub, openHub, scrollToRegion } from "./scenarios-hub-shared.mjs";

const MIN_WIDTH = 1384;
const MIN_UNVERIFIED = 4;

export const hubWaiting = {
    name: "hub-waiting",
    surface: "jarvis",
    async arrange() {
        return {};
    },
    async assert(h) {
        const steps = [];
        const f = await openHub(h);
        await scrollToRegion(h, "waiting");
        await h.shot("cdp-shots/hub-waiting-1.png");
        const queue = {
            unverified: f.unverified,
            reasonCopy: f.unverifiedReasonCopy,
            pathTitle: f.unverifiedPathTitle,
            ask: f.kinds.ask,
            blockedChunks: f.kinds["chunk-blocked"],
            conductorBlockedLatest: f.conductorBlockedLatest,
        };
        steps.push({
            step: "1. the Hub opens on the hub fixture at a board width and its queue holds unverified, ask and blocked rows",
            ok:
                f.shown &&
                f.width >= MIN_WIDTH &&
                f.bar.includes("hub") &&
                queue.unverified >= MIN_UNVERIFIED &&
                queue.reasonCopy &&
                queue.pathTitle &&
                queue.ask >= 1 &&
                queue.blockedChunks >= 2 &&
                queue.conductorBlockedLatest,
            detail: JSON.stringify({ shown: f.shown, width: f.width, queue, kinds: f.kinds }),
        });
        return steps;
    },
    async teardown(h) {
        await leaveHub(h);
    },
};

export const HUB_WAITING_SCENARIOS = [hubWaiting];
