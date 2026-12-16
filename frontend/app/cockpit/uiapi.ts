// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

// The decisions behind the cockpit UI API (wsh ui): what a worker is told is selected and available, what it
// may run, and when the user is too busy to be interrupted. Pure, so it tests without the store; uiclient.ts
// reads the atoms and acts.

import type { CommandItem } from "@/app/cockpit/palette-commands";
import { SURFACE_ORDER, type SurfaceKey } from "@/app/view/agents/agents";
import type { WorkspaceTab } from "@/app/view/agents/workspacemodel";
import { parseAddress } from "@/app/view/jarvis/address";

// mirrors wshutil.RouteId_Cockpit
export const COCKPIT_ROUTE_ID = "cockpit";

// a keystroke this recent means the user is mid-thought; moving the view now would move it under their hands
export const USER_IDLE_MS = 1500;
export const BUSY_POLL_MS = 200;
// below the wsh caller's 15s timeout with room for a landing's own loads after the wait
export const BUSY_WAIT_MS = 4000;

export const BUSY_ERROR = "the user is busy (typing or in a dialog); retry shortly";
export const AWAITING_CONFIRMATION = "waiting on the user's confirmation";

const UNKNOWN_CALLER = "An agent";
const SURFACE_PREFIX = "surface:";

// setup, settings and boards sit outside the rail order but are still somewhere a worker can send the user
const SURFACES: readonly SurfaceKey[] = [...SURFACE_ORDER, "setup", "settings"];

export interface SelectionSnapshot {
    focusId: string | undefined;
    // the tab Hub's pane shows, which is the Jarvis surface's selection
    hubTab: WorkspaceTab | null;
}

// addresses in the openref dialect, so anything reported here can be handed straight back to reveal
export function selectionFor(surface: SurfaceKey, s: SelectionSnapshot): string[] {
    switch (surface) {
        case "agent":
            return s.focusId ? [`agent:${s.focusId}`] : [];
        case "jarvis":
            return jarvisSelection(s);
        default:
            return [];
    }
}

// History and the tabs Hub never opens have no address, so they are not reported
function jarvisSelection(s: SelectionSnapshot): string[] {
    const tab = s.hubTab;
    switch (tab?.kind) {
        case "run":
            return [`run:${tab.runId}`];
        case "record":
            return [`task:${tab.dossierId}`];
        case "initiative":
            return [`effort:${tab.effortId}`];
        case "launcher":
            return [`channel:${tab.channelId}`];
        default:
            return [];
    }
}

export function toUiActions(items: CommandItem[]): UiAction[] {
    return items.map((i) => ({
        id: i.key,
        label: i.title,
        group: i.group,
        ...(i.destructive ? { destructive: true } : {}),
    }));
}

// one message whether the id is misspelled, another surface's, hidden, or guarded off right now: the worker's
// next move is the same in every case
export function resolveAction(
    items: CommandItem[],
    id: string,
    surface: SurfaceKey
): { item: CommandItem } | { error: string } {
    const item = items.find((i) => i.key === id);
    if (item == null) {
        return { error: `"${id}" is not an available action on ${surface} right now; see wsh ui actions` };
    }
    return { item };
}

// null = not a surface address; the shared router (openAddress) owns every other kind
export function parseSurfaceAddress(address: string): { surface: SurfaceKey } | { error: string } | null {
    if (!address.startsWith(SURFACE_PREFIX)) {
        return null;
    }
    const key = address.slice(SURFACE_PREFIX.length) as SurfaceKey;
    if (!SURFACES.includes(key)) {
        return { error: `unknown surface "${key}"; one of ${SURFACES.join(", ")}` };
    }
    return { surface: key };
}

// the router's messages are written for a toast at the user; these two need rewording for the worker
export function revealError(address: string, reason: string, message: string): string {
    if (reason === "superseded") {
        return "superseded by a newer navigation";
    }
    if (reason === "unsupported") {
        return `unsupported address "${address}"; see wsh ui reveal --help`;
    }
    return message;
}

export function isBusy(now: number, lastKeyTs: number, modalOpen: boolean): boolean {
    return modalOpen || now - lastKeyTs < USER_IDLE_MS;
}

export interface IdleDeps {
    now: () => number;
    lastKeyTs: () => number;
    modalOpen: () => boolean;
    sleep: (ms: number) => Promise<void>;
}

// true once the user is idle; false if they stayed busy for BUSY_WAIT_MS
export async function waitUntilIdle(deps: IdleDeps): Promise<boolean> {
    const deadline = deps.now() + BUSY_WAIT_MS;
    while (isBusy(deps.now(), deps.lastKeyTs(), deps.modalOpen())) {
        if (deps.now() >= deadline) {
            return false;
        }
        await deps.sleep(BUSY_POLL_MS);
    }
    return true;
}

// the busy wait keeps a reveal from moving the view under the user's hands. An agent's canvas or brainstorm
// reveal moves nothing, it only attaches it to that agent, so it lands at once; without a caller, or with show, it
// jumps to the agent and waits like any other move.
export function revealWaitsForUser(address: string, callerBlockId: string | undefined, show?: boolean): boolean {
    const kind = parseAddress(address).kind;
    return !(callerBlockId && !show && (kind === "canvas" || kind === "brainstorm"));
}

// An agent's canvas or brainstorm reveal says so in a toast once. Arc's own hook reveals on every write, and a
// toast for each would bury the first, so a reveal of the topic the caller already has attached says nothing:
// the row's tag shows there is something new.
export function revealLeavesTrail(address: string, attached: { canvas?: string; brainstorm?: string }): boolean {
    const target = parseAddress(address);
    if (target.kind === "canvas") {
        return target.topic !== attached.canvas;
    }
    if (target.kind === "brainstorm") {
        return target.topic !== attached.brainstorm;
    }
    return true;
}

// what the caller read of a revealed brainstorm's file: its title, and for a kickoff its initiative's title, when the
// initiative record could be read
export interface RevealedFile {
    title: string;
    kickoff?: { initiative?: string };
}

// a reveal's toast names what opened, never its address: a slug the user never typed. A kickoff is its initiative's;
// a canvas has no title of its own, so its topic names it
export function revealTrail(caller: string, address: string, file?: RevealedFile): string {
    const target = parseAddress(address);
    if (target.kind === "brainstorm") {
        const title = file?.title.trim() || target.topic;
        if (file?.kickoff != null) {
            return `${caller} opened the kickoff of "${file.kickoff.initiative?.trim() || title}"`;
        }
        return `${caller} opened the brainstorm "${title}"`;
    }
    if (target.kind === "canvas") {
        return `${caller} opened the canvas "${target.topic}"`;
    }
    return `${caller}: ${address}`;
}

export function callerName(roster: readonly { blockId?: string; name: string }[], blockId: string | undefined): string {
    if (!blockId) {
        return UNKNOWN_CALLER;
    }
    return roster.find((a) => a.blockId === blockId)?.name ?? UNKNOWN_CALLER;
}
