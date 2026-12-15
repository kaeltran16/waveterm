// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0
//
// The shell's side of the Cockpit's sessions, kept by the always-mounted AttentionPoller so it holds while the
// Cockpit is unmounted: every channel's runs, each run wait's escalation, the in-memory dismissals and the zoomed
// session. The rule itself is cockpitsessionmodel.ts; the popup and the taskbar flash read outwardAttentionAtomFor,
// so a run's wait reaches them only once it is the user's.

import { isEngineChild } from "@/app/cockpit/palette-data";
import { globalStore } from "@/app/store/jotaiStore";
import * as WOS from "@/app/store/wos";
import { RpcApi } from "@/app/store/wshclientapi";
import { TabRpcClient } from "@/app/store/wshrpcutil";
import { jsonDeepEqual } from "@/util/util";
import { atom, type Atom, type PrimitiveAtom } from "jotai";
import { selectAtom } from "jotai/utils";
import type { AgentsViewModel } from "./agents";
import type { AgentVM } from "./agentsviewmodel";
import type { OutwardItem } from "./attentionpopup";
import { attentionAtom } from "./attentionstore";
import { asksUser, brainstormAttention } from "./brainstormmodel";
import { brainstormsAtom, brainstormWaitOf } from "./brainstormstore";
import { knownRunVersions, mergeRunChanges } from "./channelruns";
import {
    cockpitView,
    conductorRead,
    escalationReason,
    isCockpitSession,
    isLiveRun,
    keepUnchangedSessions,
    leadHasTile,
    observeSessions,
    runWaitOf,
    sessionState,
    stepEscalation,
    waitVerdict,
    type CockpitView,
    type ConductorRead,
    type RunWait,
    type SessionRow,
    type SessionSight,
    type WaitTrack,
} from "./cockpitsessionmodel";
import { conductorsAtom } from "./conductorstore";
import { leadAgentOf, runAgentOf } from "./runlineage";
import { runStopped } from "./runstopped";
import { shellTasksByIdAtom } from "./shelltasksstore";
import { subagentsByIdAtom } from "./subagentsstore";

// Runs by channel, every run the server sent (engine children too, so a refresh sends only changed rows). fetchedAt is
// when the newest completed fetch of a channel began, loadedAt when the newest full refresh began (null before the
// first). A refresh replaces only the channels it fetched, so a channel seeded here and never listed survives it.
export interface CockpitRuns {
    byChannel: Record<string, Run[]>;
    fetchedAt: Record<string, number>;
    loadedAt: number | null;
}

export const cockpitRunsAtom = atom<CockpitRuns>({
    byChannel: {},
    fetchedAt: {},
    loadedAt: null,
}) as PrimitiveAtom<CockpitRuns>;
// keyed by the attention item's key
export const escalationStateAtom = atom<Record<string, WaitTrack>>({}) as PrimitiveAtom<Record<string, WaitTrack>>;
export const sessionSightAtom = atom<Record<string, SessionSight>>({}) as PrimitiveAtom<Record<string, SessionSight>>;
export const cockpitZoomAtom = atom<string | null>(null) as PrimitiveAtom<string | null>;
// the model the shell steps, so a per-run read needs no model of its own
const steppedModelAtom = atom<AgentsViewModel | null>(null) as PrimitiveAtom<AgentsViewModel | null>;

// a refresh stamps every channel's fetchedAt, so a reader of the runs alone reads these instead
const byChannelAtom = atom((get) => get(cockpitRunsAtom).byChannel);
const runsLoadedAtom = atom((get) => get(cockpitRunsAtom).loadedAt != null);

// the model the shell last stepped, for an act outside any view that needs one (a tile's open)
export function steppedModel(): AgentsViewModel | null {
    return globalStore.get(steppedModelAtom);
}

// keeps its last value while a recompute yields equal content, so a poll that changed nothing re-renders no reader
function steady<T>(a: Atom<T>): Atom<T> {
    return selectAtom(a, (v) => v, jsonDeepEqual);
}

interface RunIndex {
    // every loaded run but the engine's children
    runs: Run[];
    // a run by its id, and an engine child's id to the run that leads its dag
    byId: Map<string, Run>;
}

export const runIndexAtom: Atom<RunIndex> = atom((get) => {
    const runs: Run[] = [];
    const byId = new Map<string, Run>();
    for (const list of Object.values(get(byChannelAtom))) {
        const leads = new Map<string, Run>();
        for (const r of list) {
            if (!isEngineChild(r)) {
                runs.push(r);
                byId.set(r.id, r);
                if (r.dagoref) {
                    leads.set(r.dagoref, r);
                }
            }
        }
        for (const r of list) {
            const lead = r.dagoref ? leads.get(r.dagoref) : undefined;
            if (isEngineChild(r) && lead != null) {
                byId.set(r.id, lead);
            }
        }
    }
    return { runs, byId };
});

function perModel<T>(build: (model: AgentsViewModel) => Atom<T>): (model: AgentsViewModel) => Atom<T> {
    const cache = new WeakMap<AgentsViewModel, Atom<T>>();
    return (model) => {
        let a = cache.get(model);
        if (a == null) {
            a = build(model);
            cache.set(model, a);
        }
        return a;
    };
}

// every live session in roster order, dismissed ones included: a dismissed conductor still sees its runs. The lead of
// a run that can bring you a decision is one, and so is a quick run's worker once it stopped; no other agent of a run is
export const sessionsAtomFor = perModel<SessionRow[]>((model) =>
    steady(
        atom((get) => {
            const lineage = get(model.lineageAtom);
            const tasks = get(shellTasksByIdAtom);
            const subs = get(subagentsByIdAtom);
            const conductors = get(conductorsAtom);
            const agents = get(model.agentsAtom);
            const runOf = (id: string) => get(WOS.getWaveObjectAtom<Run>(WOS.makeORef("run", id)));
            const ledBy = (a: AgentVM): Run | undefined => {
                const role = lineage.roles[a.id];
                if (role == null && a.runId && runAgentOf(lineage, agents, a.runId) === a) {
                    const run = runOf(a.runId);
                    return runStopped(run)?.who === "worker" ? run : undefined;
                }
                // a relaunched run's old lead tab can live on beside the new one
                if (role?.kind !== "lead" || leadAgentOf(lineage, agents, role.runId) !== a) {
                    return undefined;
                }
                const run = runOf(role.runId);
                return leadHasTile(run, lineage.runs[role.runId]?.dag, a.state) ? run : undefined;
            };
            return agents.flatMap((agent): SessionRow[] => {
                const lead = ledBy(agent);
                if (lead == null && !isCockpitSession(agent, lineage.roles[agent.id] != null)) {
                    return [];
                }
                const initiative = conductors[agent.id];
                const bound = { ...(lead != null ? { lead } : {}), ...(initiative != null ? { initiative } : {}) };
                const state = sessionState(agent, tasks[agent.id] ?? [], subs[agent.id] ?? [], bound);
                const helpers = agents.filter((a) => a.parentTabId === agent.id && a.state !== "idle" && !a.stopped);
                return [{ agent, state, ...bound, ...(initiative != null ? { helpers: helpers.length } : {}) }];
            });
        })
    )
);

// a workflow scan names a run but waits on its own agent, not on the run
function isRunWait(item: AttentionItem): boolean {
    return !!item.runid && item.kind !== "workflow-scan";
}

export interface WaitEntry {
    item: AttentionItem;
    runId: string;
    run: Run | undefined;
    read: ConductorRead;
}

export const waitEntriesAtomFor = perModel<WaitEntry[]>((model) =>
    steady(
        atom((get) => {
            const sessions = get(sessionsAtomFor(model));
            const { byId } = get(runIndexAtom);
            const { fetchedAt, loadedAt } = get(cockpitRunsAtom);
            return get(attentionAtom)
                .filter(isRunWait)
                .map((item) => {
                    const run = byId.get(item.runid);
                    const checkedAt =
                        loadedAt == null ? null : item.channelid ? (fetchedAt[item.channelid] ?? null) : loadedAt;
                    return { item, runId: run?.id ?? item.runid, run, read: conductorRead(run, sessions, checkedAt) };
                });
        })
    )
);

// each run wait with its verdict; wait is null while pending
const waitsAtomFor = perModel<{ item: AttentionItem; wait: RunWait | null }[]>((model) =>
    steady(
        atom((get) => {
            const tracks = get(escalationStateAtom);
            return get(waitEntriesAtomFor(model)).map((e) => ({
                item: e.item,
                wait: runWaitOf(e.item, e.runId, e.run, tracks[e.item.key], e.read),
            }));
        })
    )
);

// each run's most urgent open wait: one that is yours before one the conductor has, then the server's rank
const runWaitsAtomFor = perModel<Record<string, RunWait>>((model) =>
    atom((get) => {
        const byRun: Record<string, RunWait> = {};
        for (const { wait } of get(waitsAtomFor(model))) {
            const held = wait != null ? byRun[wait.runId] : null;
            if (wait != null && (held == null || (held.owner !== "you" && wait.owner === "you"))) {
                byRun[wait.runId] = wait;
            }
        }
        return byRun;
    })
);

export const cockpitViewAtomFor = perModel<CockpitView>((model) =>
    selectAtom(
        atom((get) =>
            cockpitView({
                sessions: get(sessionsAtomFor(model)),
                runs: get(runIndexAtom).runs,
                waits: get(runWaitsAtomFor(model)),
                dags: Object.fromEntries(Object.values(get(model.lineageAtom).runs).map((r) => [r.runId, r.dag])),
                sights: get(sessionSightAtom),
                loaded: get(runsLoadedAtom),
                now: get(model.structuralNowAtom),
            })
        ),
        (view, prev?: CockpitView) => keepUnchangedSessions(prev, view),
        jsonDeepEqual
    )
);

// the header's Hub link: live loaded runs, and loaded runs with a wait that is yours (never one its conductor has)
export const hubRunCountsAtomFor = perModel<{ live: number; waits: number }>((model) =>
    steady(
        atom((get) => {
            const { runs, byId } = get(runIndexAtom);
            const waiting = new Set<string>();
            for (const { wait } of get(waitsAtomFor(model))) {
                if (wait?.owner === "you" && byId.has(wait.runId)) {
                    waiting.add(wait.runId);
                }
            }
            return { live: runs.filter(isLiveRun).length, waits: waiting.size };
        })
    )
);

const runWaitAtoms = new Map<string, Atom<RunWait | null>>();

export function runWaitAtom(runId: string): Atom<RunWait | null> {
    let a = runWaitAtoms.get(runId);
    if (a == null) {
        a = atom((get) => {
            const model = get(steppedModelAtom);
            return model == null ? null : (get(runWaitsAtomFor(model))[runId] ?? null);
        });
        runWaitAtoms.set(runId, a);
    }
    return a;
}

// the un-overlaid roster: the overlay already reads an asking brainstorm as "asking", which asksUser would refuse
const brainstormItemsAtomFor = perModel<AttentionItem[]>((model) =>
    atom((get) => {
        const brainstorms = get(brainstormsAtom);
        const conductors = get(conductorsAtom);
        const items: AttentionItem[] = [];
        for (const agent of get(model.baseRosterAtom)) {
            const b = brainstorms[agent.id];
            const wait = brainstormWaitOf(b, agent, conductors[agent.id]?.autonomy?.state);
            if (wait != null && asksUser(wait, agent)) {
                items.push(brainstormAttention({ agentId: agent.id, agentName: agent.name, topic: b.topic }, wait));
            }
        }
        return items;
    })
);

// Server items first, so their rank wins, then brainstorms. A run's wait is in it only once it is the user's, so it
// enters the list, and pops and flashes, exactly once: when it escalates.
export const outwardAttentionAtomFor = perModel<OutwardItem[]>((model) =>
    steady(
        atom((get) => {
            const yours = new Map<string, RunWait>();
            for (const { item, wait } of get(waitsAtomFor(model))) {
                if (wait?.owner === "you") {
                    yours.set(item.key, wait);
                }
            }
            const server = get(attentionAtom).flatMap((i): OutwardItem[] => {
                if (!isRunWait(i)) {
                    return [i];
                }
                const wait = yours.get(i.key);
                return wait ? [{ ...i, escalated: escalationReason(wait) }] : [];
            });
            return [...server, ...get(brainstormItemsAtomFor(model))];
        })
    )
);

function setSight(agentId: string, dismissedAt: number | null): void {
    globalStore.set(sessionSightAtom, (prev) => ({
        ...prev,
        [agentId]: { prompted: true, state: null, ...prev[agentId], dismissedAt, quiet: false },
    }));
}

export function dismissSession(agentId: string): void {
    setSight(agentId, Date.now());
}

export function undismissSession(agentId: string): void {
    setSight(agentId, null);
}

const inFlight = new Map<string, Promise<void>>();

interface ChannelFetch {
    channelId: string;
    startedAt: number;
    runIds: string[];
    changed: Run[];
}

// one channel's runs by difference; null when the fetch failed, which keeps what the channel had
async function fetchChanges(channelId: string): Promise<ChannelFetch | null> {
    const startedAt = Date.now();
    const held = globalStore.get(cockpitRunsAtom).byChannel[channelId] ?? [];
    try {
        const rtn = await RpcApi.GetChannelRunChangesCommand(TabRpcClient, {
            channelid: channelId,
            known: knownRunVersions(held),
        });
        return { channelId, startedAt, runIds: rtn.runids ?? [], changed: rtn.runs ?? [] };
    } catch (err) {
        console.warn(`cockpit: loading runs failed for channel ${channelId}`, err);
        return null;
    }
}

// a channel whose runs did not move keeps its list, and byChannel keeps its identity while none moved. A read started
// before the one the channel holds is skipped: a poll waiting on a slow channel would otherwise roll it back.
function applyFetches(prev: CockpitRuns, fetches: ChannelFetch[]): CockpitRuns {
    let byChannel = prev.byChannel;
    const fetchedAt = { ...prev.fetchedAt };
    for (const f of fetches) {
        if (f.startedAt < (fetchedAt[f.channelId] ?? -Infinity)) {
            continue;
        }
        const held = byChannel[f.channelId] ?? [];
        const merged = mergeRunChanges(held, f.runIds, f.changed);
        if (merged !== held) {
            byChannel = { ...byChannel, [f.channelId]: merged };
        }
        fetchedAt[f.channelId] = f.startedAt;
    }
    return { ...prev, byChannel, fetchedAt };
}

export function fetchChannelRuns(channelId: string): Promise<void> {
    const running = inFlight.get(channelId);
    if (running != null) {
        return running;
    }
    const load = fetchChanges(channelId)
        .then((f) => {
            if (f != null) {
                globalStore.set(cockpitRunsAtom, (prev) => applyFetches(prev, [f]));
            }
        })
        .finally(() => inFlight.delete(channelId));
    inFlight.set(channelId, load);
    return load;
}

// every listed channel's runs in one write: a write per channel re-derived every reader once per channel, hundreds
// of times a poll. A failed channel list changes nothing.
export async function refreshCockpitRuns(): Promise<void> {
    const startedAt = Date.now();
    let channels: Channel[];
    try {
        channels = (await RpcApi.GetChannelsCommand(TabRpcClient)).channels ?? [];
    } catch (err) {
        console.warn("cockpit: loading the channel list failed", err);
        return;
    }
    const fetches = (await Promise.all(channels.map((c) => fetchChanges(c.oid)))).filter((f) => f != null);
    globalStore.set(cockpitRunsAtom, (prev) => ({ ...applyFetches(prev, fetches), loadedAt: startedAt }));
}

// One step of the shell: sessions observed (quiet ones dismissed), every open run wait's escalation advanced, and the
// channel of each wait whose run is not loaded fetched at once, so the wait is decided after that fetch.
export function stepCockpit(model: AgentsViewModel, now: number = Date.now()): void {
    if (globalStore.get(steppedModelAtom) !== model) {
        globalStore.set(steppedModelAtom, model);
    }
    const sessions = globalStore.get(sessionsAtomFor(model));
    globalStore.set(sessionSightAtom, (prev) =>
        observeSessions(
            prev,
            sessions.map((s) => s.agent),
            now
        )
    );
    const entries = globalStore.get(waitEntriesAtomFor(model));
    const tracks = stepEscalation(
        globalStore.get(escalationStateAtom),
        Object.fromEntries(entries.map((e) => [e.item.key, e.read])),
        now
    );
    globalStore.set(escalationStateAtom, tracks);
    for (const e of entries) {
        if (e.read.kind === "unknown" && e.item.channelid && waitVerdict(tracks[e.item.key], e.read) == null) {
            void fetchChannelRuns(e.item.channelid);
        }
    }
}
