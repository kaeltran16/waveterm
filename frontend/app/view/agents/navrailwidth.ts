// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0
//
// Step 4 of the design's narrow-window collapse order. It lives with the nav rail rather than in
// jarvislayout.ts because the nav rail is global chrome shared by every surface — collapsing it from inside
// one surface would be the wrong layer. Jarvis needs no wiring for it: its own ResizeObserver just measures
// a wider surface once this fires.

export const NAV_NARROW_WINDOW_PX = 900;

// the labelled rail's ten items with its padding (677.5px measured in the app): a shorter rail draws Settings under the
// hints footer, while the icon-only rail fits
export const NAV_LABELLED_HEIGHT_PX = 680;

// railHeight is the rail's own measured height (between the app bar and the hints footer), not the window's
export function navRailCollapsed(windowWidth: number, railHeight: number): boolean {
    // 0 is the unmeasured first frame, not the smallest possible window
    const narrow = windowWidth > 0 && windowWidth < NAV_NARROW_WINDOW_PX;
    const short = railHeight > 0 && railHeight < NAV_LABELLED_HEIGHT_PX;
    return narrow || short;
}
