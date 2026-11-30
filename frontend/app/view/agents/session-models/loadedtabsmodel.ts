// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0
//
// Which of the workspace's tabs the cockpit loads. A workspace keeps hundreds of tabs, most of them exited agents the
// roster hides, so boot loads only the ones the backend's seed names; a tab created later, or one that joins (its
// block reports a status, or the app focuses it), loads as it appears.

export interface CockpitSeedState {
    bootTabIds: ReadonlySet<string>; // the workspace's tab list when the cockpit booted
    seededTabIds: ReadonlySet<string>; // the tabs of that list the backend named
}

/** Pure: the workspace's tabs, in its order, that the cockpit loads. Before the seed lands only joined tabs do. */
export function loadedTabIds(
    wsTabIds: readonly string[],
    seed: CockpitSeedState | null,
    joined: ReadonlySet<string>
): string[] {
    return wsTabIds.filter(
        (tabId) => joined.has(tabId) || (seed != null && (seed.seededTabIds.has(tabId) || !seed.bootTabIds.has(tabId)))
    );
}
