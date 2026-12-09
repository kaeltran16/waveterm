// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0
//
// Cockpit-native preferences persisted to localStorage (the atomWithStorage convention established
// by railstore.ts). The Settings surface edits these; the cockpit reads them on boot.

import { atomWithStorage } from "jotai/utils";
import { SURFACE_ORDER, type SurfaceKey } from "./agents";

// Which surface opens on launch. Defaults to the cockpit overview (matches prior hardcoded behavior).
export const DEFAULT_STARTUP_SURFACE: SurfaceKey = "cockpit";

export const startupSurfaceAtom = atomWithStorage<SurfaceKey>("cockpit.startup.surface", DEFAULT_STARTUP_SURFACE);

// A persisted "activity" (the retired surface) coerces to "sessions", its successor; any other key the
// shell does not render (a retired "radar") falls back to the default. Callers that seed surfaceAtom from
// the stored value must route through this so a stale key never renders a blank surface.
export function coerceStartupSurface(k: string): SurfaceKey {
    if (k === "activity") {
        return "sessions";
    }
    // read per call, not at module load: agents.tsx imports this module, so SURFACE_ORDER is not initialized then
    const known = new Set<string>([...SURFACE_ORDER, "settings", "setup"]);
    return known.has(k) ? (k as SurfaceKey) : DEFAULT_STARTUP_SURFACE;
}

// Surfaces offered as a startup choice: the numbered workflow set minus "agent" (it needs a live
// agent to be meaningful). "settings" is naturally absent — it was never in SURFACE_ORDER.
export function startupSurfaceOptions(): SurfaceKey[] {
    return SURFACE_ORDER.filter((k) => k !== "agent");
}

const FONT_SIZE_MIN = 6;
const FONT_SIZE_MAX = 48;

// Parse a font-size input to an integer within range, or null when the input isn't a usable number
// (so the caller can skip the config write instead of persisting garbage).
export function coerceFontSize(raw: string): number | null {
    const n = Number(raw);
    if (raw.trim() === "" || Number.isNaN(n)) {
        return null;
    }
    return Math.min(FONT_SIZE_MAX, Math.max(FONT_SIZE_MIN, Math.floor(n)));
}

const SCROLLBACK_MIN = 0;
const SCROLLBACK_MAX = 100000;

// Parse a scrollback input to an integer within range, or null when unusable (so the caller can skip
// the config write instead of persisting garbage). Mirrors coerceFontSize.
export function coerceScrollback(raw: string): number | null {
    const n = Number(raw);
    if (raw.trim() === "" || Number.isNaN(n)) {
        return null;
    }
    return Math.min(SCROLLBACK_MAX, Math.max(SCROLLBACK_MIN, Math.floor(n)));
}

// Decide whether a stat result is a valid vault target. Returns an error message to surface, or null
// when the folder is safe to save. Callers skip the stat (and this check) for an empty path — clearing
// the override is valid and falls back to the default vault dir.
export function vaultPathError(info: { notfound?: boolean; isdir?: boolean }): string | null {
    if (info.notfound) {
        return "Folder not found";
    }
    if (!info.isdir) {
        return "Not a folder";
    }
    return null;
}
