// frontend/app/view/agents/sessionsarchivestore.ts
// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

// Sessions surface store: the loaded SessionActivity[] from GetSessionsActivity (one Go parser feeds
// summary + per-session lifecycle events), a pure live-roster overlay, and pure grouping/filter/feed
// helpers. Replaces the retired Activity FE extraction stack (activitystore/activityevents/discovery).

import { pushToast } from "@/app/cockpit/notificationstore";
import { ClientModel } from "@/app/store/client-model";
import { globalStore } from "@/app/store/jotaiStore";
import * as WOS from "@/app/store/wos";
import { RpcApi } from "@/app/store/wshclientapi";
import { TabRpcClient } from "@/app/store/wshrpcutil";
import { fireAndForget } from "@/util/util";
import { atom, type Atom, type PrimitiveAtom } from "jotai";
import type { AgentState, AgentVM } from "./agentsviewmodel";
import { isSessionPinned, prunePins, withSessionPin } from "./sessionspins";
import type { AgentStanding } from "./statuswords";

export const SESSIONS_WINDOW_DAYS = 30;
// the first call may parse up to 100 transcripts before it answers
const ARCHIVE_TIMEOUT_MS = 30_000;

// null = not loaded yet; [] = loaded-empty.
export const sessionsArchiveAtom = atom<SessionActivity[] | null>(null) as PrimitiveAtom<SessionActivity[] | null>;
// true = the last scan failed (so an empty list reads as an error, not "no sessions"). Mirrors usagestore.
export const sessionsErrorAtom = atom<boolean>(false) as PrimitiveAtom<boolean>;
// true = wavesrv is still indexing the window, so older sessions are missing; the surface reloads until false.
export const sessionsIncompleteAtom = atom<boolean>(false) as PrimitiveAtom<boolean>;

// the pinned row keys, held on the client object; no client or no key reads as none
export const sessionsPinnedAtom: Atom<string[]> = atom((get) => {
    const clientAtom = ClientModel.getInstance().clientAtom;
    return (clientAtom ? get(clientAtom)?.meta?.["sessions:pinned"] : null) ?? [];
});

export function setSessionsPinned(pins: string[]): void {
    const clientId = ClientModel.getInstance().clientId;
    if (clientId == null) {
        console.log("setSessionsPinned: no client id, pins not saved");
        return;
    }
    fireAndForget(() =>
        RpcApi.SetMetaCommand(TabRpcClient, {
            oref: WOS.makeORef("client", clientId),
            meta: { "sessions:pinned": pins.length ? pins : null },
        })
    );
}

// a live agent's session is its archive entry with the same transcript, as overlayLive matches them
export function sessionOfTranscript(path: string): SessionActivity | undefined {
    const want = norm(path);
    return globalStore.get(sessionsArchiveAtom)?.find((s) => !!s.transcriptpath && norm(s.transcriptpath) === want);
}

// null = unknown: no archive has loaded yet, so a pinned session cannot be told from an unpinned one
export function isTranscriptPinned(path: string): boolean | null {
    if (globalStore.get(sessionsArchiveAtom) == null) {
        return null;
    }
    const s = sessionOfTranscript(path);
    return s != null && isSessionPinned(s, globalStore.get(sessionsPinnedAtom));
}

// pin null toggles whatever the loaded archive says. The archive loads with the Sessions surface and may predate a
// new session, so a miss reloads it once
export async function setTranscriptPinned(path: string, pin: boolean | null): Promise<void> {
    let s = sessionOfTranscript(path);
    if (s == null) {
        await loadSessionsArchive();
        s = sessionOfTranscript(path);
    }
    if (s == null) {
        pushToast({
            title: "Not pinned in Sessions",
            message: "Sessions has no entry for this agent's transcript yet.",
            level: "error",
        });
        return;
    }
    const pins = globalStore.get(sessionsPinnedAtom);
    const next = withSessionPin(pins, s, pin ?? !isSessionPinned(s, pins));
    if (next !== pins) {
        setSessionsPinned(next);
    }
}

// only a complete scan of the window can say a pinned session left it
export function shouldPrunePins(loadOk: boolean, incomplete: boolean): boolean {
    return loadOk && !incomplete;
}

let loading: Promise<void> | null = null;
// a call during an in-flight load; that load runs once more when it ends, so what changed meanwhile is shown
let reloadPending = false;

// settles once the archive holds data as fresh as the call: a call during a load waits for the load and its re-run
export function loadSessionsArchive(): Promise<void> {
    if (loading != null) {
        reloadPending = true;
        return loading;
    }
    loading = (async () => {
        try {
            do {
                reloadPending = false;
                await loadArchiveOnce();
            } while (reloadPending);
        } finally {
            loading = null;
        }
    })();
    return loading;
}

async function loadArchiveOnce(): Promise<void> {
    const sent = globalStore.get(sessionsPinnedAtom);
    try {
        const rtn = await RpcApi.GetSessionsActivityCommand(
            TabRpcClient,
            // a pinned session older than the window is returned too
            { windowdays: SESSIONS_WINDOW_DAYS, all: true, pinned: sent },
            { timeout: ARCHIVE_TIMEOUT_MS }
        );
        const sessions = rtn.sessions ?? [];
        globalStore.set(sessionsArchiveAtom, sessions);
        globalStore.set(sessionsIncompleteAtom, !!rtn.incomplete);
        globalStore.set(sessionsErrorAtom, false);
        if (shouldPrunePins(true, !!rtn.incomplete)) {
            const pins = globalStore.get(sessionsPinnedAtom);
            const kept = prunePins(pins, sessions, sent);
            if (kept !== pins) {
                setSessionsPinned(kept);
            }
        }
    } catch {
        // surface the failure distinctly instead of an indistinguishable empty list. Keep any last-good
        // data; mark loaded (null -> []) so the surface shows the error banner, not a permanent skeleton.
        globalStore.set(sessionsErrorAtom, true);
        globalStore.set(sessionsArchiveAtom, (prev) => prev ?? []);
        // stop the incomplete poll; Retry on the error banner reloads
        globalStore.set(sessionsIncompleteAtom, false);
    }
}

export type SessionStatusFilter = "all" | "live" | "done" | "needs";

export interface LiveSession extends SessionActivity {
    live: boolean;
    liveId?: string; // roster tabId when live (jump target)
    // its agent's, when live
    name?: string;
    standing?: AgentStanding;
    needsAttention: boolean;
}

// a live session goes by its agent's name, as every other surface lists it; an ended one by its first prompt
export function sessionTitle(s: Pick<LiveSession, "name" | "task">): string {
    return s.name || s.task || "(untitled session)";
}

function norm(p: string): string {
    return p.replace(/\\/g, "/").toLowerCase();
}

// what an agent's own state says of it before its standing is known
const STATE_STANDING: Record<AgentState, AgentStanding> = { asking: "asking", working: "working", idle: "idle" };

export type Standings = Record<string, AgentStanding>;

type LiveFields = Pick<LiveSession, "live" | "liveId" | "name" | "standing" | "needsAttention">;

export function liveFieldsOf(agent: AgentVM, standings: Standings): LiveFields {
    const standing = standings[agent.id] ?? STATE_STANDING[agent.state];
    return { live: true, liveId: agent.id, name: agent.name, standing, needsAttention: standing === "asking" };
}

// Overlay the live roster onto the scanned sessions: match on transcript path, strip the synthetic
// "finished" event for live sessions, and compute needsAttention (live+asking, or ended waiting).
export function overlayLive(base: SessionActivity[], roster: AgentVM[], standings: Standings = {}): LiveSession[] {
    const liveByPath = new Map<string, LiveFields>();
    for (const a of roster) {
        if (a.transcriptPath) {
            liveByPath.set(norm(a.transcriptPath), liveFieldsOf(a, standings));
        }
    }
    return base.map((s) => {
        const hit = s.transcriptpath ? liveByPath.get(norm(s.transcriptpath)) : undefined;
        if (hit == null) {
            return { ...s, live: false, needsAttention: s.status === "waiting" };
        }
        return { ...s, events: s.events.filter((e) => e.type !== "finished"), ...hit };
    });
}

export function filterByProject(list: LiveSession[], project: string): LiveSession[] {
    return project === "all" ? list : list.filter((session) => session.projectname === project);
}

export function filterByStatus(list: LiveSession[], f: SessionStatusFilter): LiveSession[] {
    if (f === "all") {
        return list;
    }
    if (f === "live") {
        return list.filter((s) => s.live);
    }
    if (f === "done") {
        return list.filter((s) => !s.live && s.status === "done");
    }
    return list.filter((s) => s.needsAttention); // "needs"
}

export function resolveSelectedSession(list: LiveSession[], selection: string): LiveSession | undefined {
    return selection === "all" ? undefined : list.find((session) => `${session.runtime}:${session.id}` === selection);
}

export interface RecencyGroup<T = LiveSession> {
    key: "pinned" | "live" | "today" | "earlier";
    label: string;
    items: T[];
    total: number; // the group's full count, whatever pageGroups cut from items
}

type Recent = { live: boolean; lastactivets: number };

export function groupByRecency<T extends Recent>(
    list: T[],
    now: number,
    isPinned?: (item: T) => boolean
): RecencyGroup<T>[] {
    const startOfToday = new Date(now).setHours(0, 0, 0, 0);
    const pinned: T[] = [];
    const live: T[] = [];
    const today: T[] = [];
    const earlier: T[] = [];
    for (const s of list) {
        if (isPinned?.(s)) {
            pinned.push(s);
        } else if (s.live) {
            live.push(s);
        } else if (s.lastactivets >= startOfToday) {
            today.push(s);
        } else {
            earlier.push(s);
        }
    }
    const desc = (a: T, b: T) => b.lastactivets - a.lastactivets;
    pinned.sort(desc);
    live.sort(desc);
    today.sort(desc);
    earlier.sort(desc);
    return (
        [
            { key: "pinned", label: "Pinned", items: pinned, total: pinned.length },
            { key: "live", label: "Live now", items: live, total: live.length },
            { key: "today", label: "Today", items: today, total: today.length },
            { key: "earlier", label: "Earlier", items: earlier, total: earlier.length },
        ] as RecencyGroup<T>[]
    ).filter((g) => g.items.length > 0);
}

// the first `count` items across the groups in order; a group with none of them is dropped
export function pageGroups<T>(groups: RecencyGroup<T>[], count: number): RecencyGroup<T>[] {
    const out: RecencyGroup<T>[] = [];
    let left = count;
    for (const g of groups) {
        if (left <= 0) {
            break;
        }
        const items = g.items.slice(0, left);
        left -= items.length;
        out.push({ ...g, items });
    }
    return out;
}

export interface MergedItem {
    key: string;
    type: string;
    ts: number;
    text: string;
    sessionKey: string; // `${runtime}:${id}` — selection target
    sessionTitle: string;
    project: string;
    runtime: string;
}

export function mergedFeed(list: LiveSession[], label: (s: LiveSession) => string = sessionTitle): MergedItem[] {
    const items: MergedItem[] = [];
    for (const s of list) {
        const sessionKey = `${s.runtime}:${s.id}`;
        for (let i = 0; i < s.events.length; i++) {
            const e = s.events[i];
            items.push({
                key: `${sessionKey}#${i}`,
                type: e.type,
                ts: e.ts,
                text: e.text,
                sessionKey,
                sessionTitle: label(s),
                project: s.projectname,
                runtime: s.runtime,
            });
        }
    }
    items.sort((a, b) => b.ts - a.ts);
    return items;
}

// mergedFeed is newest first, so its head is the newest `count` events
export function pageFeed(items: MergedItem[], count: number): MergedItem[] {
    return items.slice(0, count);
}

export function totalEvents(list: LiveSession[]): number {
    return list.reduce((n, s) => n + s.events.length, 0);
}
