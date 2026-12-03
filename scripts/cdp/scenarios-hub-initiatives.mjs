// hub-initiatives: Initiatives grouped by project (boards InitiativesB1, InitiativesB1States, InitiativesB1MoreOpen
// and InitiativesB1Region of the Hub polish plan, docs/superpowers/plans/2026-12-03-hub-polish.md). Step 1 opens the
// Hub on the "hub" fixture and checks the initiatives it holds; the plan's later tasks add the steps that prove
// the boards.
import { leaveHub, openHub, scrollToRegion } from "./scenarios-hub-shared.mjs";

const MIN_WIDTH = 1384;
const MIN_PROJECTS = 8;
const MIN_BUSY_MOVED = 5;
const MIN_BUSY_QUIET = 4;
const MIN_QUIET_PROJECTS = 4;
const CONDUCTOR_STATES = ["auto", "checkin", "done", "kickoff", "paused", "review", "stopped", "usage"];

export const hubInitiatives = {
    name: "hub-initiatives",
    surface: "jarvis",
    async arrange() {
        return {};
    },
    async assert(h) {
        const steps = [];
        const f = await openHub(h);
        await scrollToRegion(h, "initiatives");
        await h.shot("cdp-shots/hub-initiatives-1.png");
        const shapes = f.busyShapes;
        const holds = {
            projects: f.projects,
            busyMoved: f.busyMoved,
            busyQuiet: f.busyQuiet,
            shapes,
            openAgent: f.openAgent,
            autonomyStates: f.autonomyStates,
            opal: [f.opalMoved, f.opalQuiet],
            quietProjects: f.quietProjects,
            archived: [f.archived, f.archivedProjects, f.archivedNoProject],
        };
        steps.push({
            step: "1. the Hub opens on the hub fixture at a board width and holds the initiative shapes the boards draw",
            ok:
                f.shown &&
                f.width >= MIN_WIDTH &&
                f.bar.includes("hub") &&
                f.projects >= MIN_PROJECTS &&
                f.busyMoved >= MIN_BUSY_MOVED &&
                f.busyQuiet >= MIN_BUSY_QUIET &&
                shapes.auto &&
                shapes.blocked &&
                shapes.ticketed >= 2 &&
                shapes.ticketInTitle &&
                shapes.deferred &&
                shapes.handPaused &&
                f.openAgent &&
                CONDUCTOR_STATES.every((s) => f.autonomyStates.includes(s)) &&
                f.opalMoved === 1 &&
                f.opalQuiet === 1 &&
                f.quietProjects >= MIN_QUIET_PROJECTS &&
                f.archivedNoProject &&
                f.archivedProjects >= 3,
            detail: JSON.stringify({ shown: f.shown, width: f.width, holds }),
        });
        return steps;
    },
    async teardown(h) {
        await leaveHub(h);
    },
};

export const HUB_INITIATIVES_SCENARIOS = [hubInitiatives];
