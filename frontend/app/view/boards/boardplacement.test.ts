// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it } from "vitest";
import type { SurfaceKey } from "../agents/agents";
import { drawerToastShows, type Looking } from "./boardplacement";

describe("drawerToastShows", () => {
    const AGENT = "tab-1";
    const lookingAt = (over: Partial<Looking> = {}): Looking => ({
        surface: "agent" as SurfaceKey,
        focusId: AGENT,
        renders: true,
        pane: "open",
        ...over,
    });

    it("stays quiet while the Agent surface shows that agent with its pane open or expanded", () => {
        expect(drawerToastShows(AGENT, lookingAt())).toBe(false);
        expect(drawerToastShows(AGENT, lookingAt({ pane: "expanded" }))).toBe(false);
    });

    it("shows on another surface", () => {
        expect(drawerToastShows(AGENT, lookingAt({ surface: "boards" }))).toBe(true);
    });

    it("shows while another agent is shown", () => {
        expect(drawerToastShows(AGENT, lookingAt({ focusId: "tab-2" }))).toBe(true);
    });

    it("shows when the pane is collapsed to its strip, or there is none", () => {
        expect(drawerToastShows(AGENT, lookingAt({ pane: "strip" }))).toBe(true);
        expect(drawerToastShows(AGENT, lookingAt({ pane: "none" }))).toBe(true);
    });

    it("shows when the agent shows its terminal, where no pane is drawn", () => {
        expect(drawerToastShows(AGENT, lookingAt({ renders: false }))).toBe(true);
    });

    it("always shows for a board with no agent", () => {
        expect(drawerToastShows(undefined, lookingAt({ focusId: undefined }))).toBe(true);
    });
});
