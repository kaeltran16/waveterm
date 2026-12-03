// hub-layout: the Hub as one column with the Behind you line (boards Hub and BehindA of the Hub polish plan,
// docs/superpowers/plans/2026-12-03-hub-polish.md). Step 1 opens the Hub on the "hub" fixture; the plan's later
// tasks add the steps that prove the board.
import { leaveHub, openHub, scrollToRegion } from "./scenarios-hub-shared.mjs";

const MIN_WIDTH = 1384;
const MIN_EARLIER_DAYS = 5;

export const hubLayout = {
    name: "hub-layout",
    surface: "jarvis",
    async arrange() {
        return {};
    },
    async assert(h) {
        const steps = [];
        const f = await openHub(h);
        await scrollToRegion(h, "behind");
        await h.shot("cdp-shots/hub-layout-1.png");
        const behind = {
            deltaKinds: f.deltaKinds,
            shippedBeforeCursor: f.shippedBeforeCursor,
            shippedAfterCursor: f.shippedAfterCursor,
            shippedEarlierDays: f.shippedEarlierDays,
        };
        steps.push({
            step: "1. the Hub opens on the hub fixture at a board width, the bar lists hub and it holds a week behind you",
            ok:
                f.shown &&
                f.width >= MIN_WIDTH &&
                f.bar.includes("hub") &&
                behind.deltaKinds.includes("effort-note") &&
                behind.deltaKinds.includes("run-created") &&
                behind.shippedBeforeCursor > 0 &&
                behind.shippedAfterCursor > 0 &&
                behind.shippedEarlierDays >= MIN_EARLIER_DAYS,
            detail: JSON.stringify({ shown: f.shown, width: f.width, bar: f.bar, behind }),
        });
        return steps;
    },
    async teardown(h) {
        await leaveHub(h);
    },
};

export const HUB_LAYOUT_SCENARIOS = [hubLayout];
