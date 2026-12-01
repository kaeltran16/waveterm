// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

// When the drawer's toast for an agent's request shows: unless you are looking at that agent's workspace. Every drawn
// board itself opens on the Boards surface (openref.ts).

import type { SurfaceKey } from "../agents/agents";
import type { PaneShape } from "../agents/workspacemodel";

// what the cockpit shows now: the surface, the agent it shows, whether that agent renders, and its pane's shape
export type Looking = { surface: SurfaceKey; focusId: string | undefined; renders: boolean; pane: PaneShape };

export function drawerToastShows(agentTabId: string | undefined, looking: Looking): boolean {
    const inView = looking.pane === "open" || looking.pane === "expanded";
    return !(agentTabId && looking.surface === "agent" && looking.focusId === agentTabId && looking.renders && inView);
}
