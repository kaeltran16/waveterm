// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0
//
// Pure: when a Cockpit tile lets go of its zoom's morph (cockpitthumbnail.tsx).

import { morphTransition } from "@/app/element/motiontokens";
import type { CSSProperties } from "react";

// twice the morph: the way back starts two frames late, and a busy commit can push it further. A late let-go only
// delays the tile's refit; an early one would refit it in the morph's last frames.
const MORPH_FALLBACK_MS = morphTransition.duration * 1000 * 2;

// How long after an unzoom the tile holds the morph should the way back's transitionend not come: none when it already
// draws the box it returns to (a zoom undone before its morph started), else past the morph's end, for the unzooms
// that run no transition (reduced motion, or a box that computes equal to the board's though written differently).
export function morphHoldMs(drawn: CSSProperties, next: CSSProperties): number {
    return JSON.stringify(drawn) === JSON.stringify(next) ? 0 : MORPH_FALLBACK_MS;
}
