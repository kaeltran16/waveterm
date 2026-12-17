// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0
//
// The shell's side of the Cockpit's sessions, kept by the always-mounted AttentionPoller so it holds while the
// Cockpit is unmounted: every channel's runs, each run wait's escalation, the in-memory dismissals and the zoomed
// session. The rule itself is cockpitsessionmodel.ts. A surface reads what needs you from needsYouAtomFor, where a
// run's wait is only once it is the user's, and an agent's standing from standingsAtomFor; the server's raw list
// (attentionAtom) is read here alone.

import { isEngineChild } from "@/app/cockpit/palette-data";
import { globalStore } from "@/app/store/jotaiStore";
import * as WOS from "@/app/store/wos";
import { RpcApi } from "@/app/store/wshclientapi";
import { TabRpcClient } from "@/app/store/wshrpcutil";
import { jsonDeepEqual } from "@/util/util";
import { atom, type Atom, type Getter, type PrimitiveAtom } from "jotai";
import { selectAtom } from "jotai/utils";
import type { AgentsViewModel } from "./agents";
import type { AgentVM } from "./agentsviewmodel";
import type { OutwardItem } from "./attentionpopup";
import { attentionAtom } from "./attentionstore";
import { asksUser, brainstormAttention } from "./brainstormmodel";
import { brainstormsAtom, brainstormWaitOf } from "./brainstormstore";
import { knownRunVersions, mergeRunChanges } from "./channelruns";
import {
    agentStandings,
    cockpitView,
    conductorRead,
    escalationReason,
    isAgentPrompt,
    isCockpitSession,
    itemAgentId,
    itemOwner,
    itemSession,
    keepUnchangedSessions,
    leadHasTile,
    leadRead,
    observeSessions,
    promptBlock,
    promptOver,
    runWaitOf,
    sessionAsks,
    sessionState,
    stepEscalation,
    stopOver,
    waitClock,
    waitVerdict,
    type CockpitView,
    type RunRead,
    type RunWait,
    type SessionAsks,
    type SessionRow,
    type SessionSight,
    type WaitRead,
    type WaitTrack,
} from "./cockpitsessionmodel";
import { conductorsAtom } from "./conductorstore";
import { openPermissionAtom } from "./liveagents";
import { leadAgentOf, runAgentOf } from "./runlineage";
import { runDigestsAtom } from "./runlineagestore";
import { isTerminal } from "./runmodel";
import { runStopped } from "./runstopped";
import { getAgentStatusAtom } from "./session-models/agentstatusstore";
import { shellTasksByIdAtom } from "./shelltasksstore";
import { runLive, type AgentStanding } from "./statuswords";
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
// keyed by the clock a wait runs on (waitClock)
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

const runAtomOf = (id: string) => WOS.getWaveObjectAtom<Run>(WOS.makeORef("run", id));

// the server's items, without an agent's prompt the agent has reported past or a stop its run no longer has: the next
// poll drops them, and until then the list and the roster would hold an agent that moved on
const serverItemsAtom: Atom<AttentionItem[]> = steady(
    atom((get) =>
        get(attentionAtom).filter((item) => {
            if (item.kind === "run-stopped" && item.runid) {
                return !stopOver(item, get(runAtomOf(item.runid)));
            }
            const block = promptBlock(item);
            return (
                block == null ||
                !promptOver(item, get(getAgentStatusAtom(block)), get(openPermissionAtom(block)) != null)
            );
        })
    )
);

// each agent an item says is at a prompt of its own, by tab id, with when the prompt opened. The roster reads it
// (agents.tsx), so it says what the list says
export const promptedAtom: Atom<ReadonlyMap<string, number>> = atom(
    (get) =>
        new Map(
            get(serverItemsAtom).flatMap((item) => {
                const id = isAgentPrompt(item) ? itemAgentId(item, []) : undefined;
                return id != null ? [[id, item.waitingsince] as const] : [];
            })
        )
);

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
            const runOf = (id: string) => get(runAtomOf(id));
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

// a workflow scan names a run but waits on its own agent, not on the run. An unverified run is done: acknowledging it
// is the user's, and it never holds the run, so it never makes the run's conductor or lead wait on you (Hub's
// HOLDS_NO_RUN)
const NOT_RUN_WAITS = new Set(["workflow-scan", "run-unverified"]);

function isRunWait(item: AttentionItem): boolean {
    return !!item.runid && !NOT_RUN_WAITS.has(item.kind);
}

export interface WaitEntry {
    item: AttentionItem;
    runId: string;
    run: Run | undefined;
    read: WaitRead;
    // the escalation track it runs on; a stopped lead's two items share one
    clock: string;
}

export const waitEntriesAtomFor = perModel<WaitEntry[]>((model) =>
    steady(
        atom((get) => {
            const sessions = get(sessionsAtomFor(model));
            const { byId } = get(runIndexAtom);
            const { fetchedAt, loadedAt } = get(cockpitRunsAtom);
            const readLead = (runId: string) => {
                const lead = leadAgentOf(get(model.lineageAtom), get(model.agentsAtom), runId);
                return leadRead(lead, get(shellTasksByIdAtom)[lead?.id] ?? [], get(subagentsByIdAtom)[lead?.id] ?? []);
            };
            return get(serverItemsAtom)
                .filter(isRunWait)
                .map((item) => {
                    const run = byId.get(item.runid);
                    const runId = run?.id ?? item.runid;
                    const checkedAt =
                        loadedAt == null ? null : item.channelid ? (fetchedAt[item.channelid] ?? null) : loadedAt;
                    const conductor = conductorRead(run, sessions, checkedAt);
                    return { item, runId, run, ...waitClock(item, run, conductor, () => readLead(runId), checkedAt) };
                });
        })
    )
);

// the run waits that are decided; a pending one is in none of the lists
const waitsAtomFor = perModel<RunWait[]>((model) =>
    steady(
        atom((get) => {
            const tracks = get(escalationStateAtom);
            return get(waitEntriesAtomFor(model))
                .map((e) => runWaitOf(e.item, e.runId, e.run, tracks[e.clock], e.read))
                .filter((w) => w != null);
        })
    )
);

// each run's most urgent open wait: one that is yours before one its lead or conductor has, then the server's rank
const runWaitsAtomFor = perModel<Record<string, RunWait>>((model) =>
    atom((get) => {
        const byRun: Record<string, RunWait> = {};
        for (const wait of get(waitsAtomFor(model))) {
            const held = byRun[wait.runId];
            if (held == null || (held.owner !== "you" && wait.owner === "you")) {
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
                asks: get(sessionAsksAtomFor(model)),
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

// the agents with no tile, each with the state its own report and background work give it. A lead at its prompt is woken
// by its run's plan only until the run ends
const othersAtomFor = perModel<Pick<SessionRow, "agent" | "state">[]>((model) =>
    atom((get) => {
        const tiled = new Set(get(sessionsAtomFor(model)).map((s) => s.agent.id));
        const lineage = get(model.lineageAtom);
        const agents = get(model.agentsAtom);
        const tasks = get(shellTasksByIdAtom);
        const subs = get(subagentsByIdAtom);
        return agents
            .filter((a) => !tiled.has(a.id))
            .map((agent) => {
                const role = lineage.roles[agent.id];
                const leads = role?.kind === "lead" && leadAgentOf(lineage, agents, role.runId) === agent;
                const run = leads ? get(runAtomOf(role.runId)) : undefined;
                const lead = run != null && !isTerminal(run.status) ? run : undefined;
                return { agent, state: sessionState(agent, tasks[agent.id] ?? [], subs[agent.id] ?? [], { lead }) };
            });
    })
);

// every roster agent's standing by id, the one word every surface reads (STANDING_WORDS in statuswords.ts)
export const standingsAtomFor = perModel<Record<string, AgentStanding>>((model) =>
    steady(atom((get) => agentStandings(get(cockpitViewAtomFor(model)), get(othersAtomFor(model)))))
);

// the header's Hub link: loaded runs live by Hub's rule, and loaded runs with a wait that is yours (never one its lead or conductor
// has)
export const hubRunCountsAtomFor = perModel<{ live: number; waits: number }>((model) =>
    steady(
        atom((get) => {
            const { runs, byId } = get(runIndexAtom);
            const waiting = new Set<string>();
            for (const wait of get(waitsAtomFor(model))) {
                if (wait.owner === "you" && byId.has(wait.runId)) {
                    waiting.add(wait.runId);
                }
            }
            const now = get(model.structuralNowAtom);
            return { live: runs.filter((r) => runLive(r, now, waiting.has(r.id))).length, waits: waiting.size };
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

// what a run's line reads: its wait, its digest and its dag, loaded from the object store
export function readRun(get: Getter, run: Run): RunRead {
    return {
        wait: get(runWaitAtom(run.id)),
        digest: get(runDigestsAtom)[run.id],
        dag: run.dagoref ? get(WOS.getWaveObjectAtom<TaskGroup>(WOS.makeORef("dag", run.dagoref))) : undefined,
    };
}

interface AgentItem {
    agentId: string;
    item: AttentionItem;
}

// The un-overlaid roster: the overlay already reads an asking brainstorm as "asking", which asksUser would refuse. An
// agent has one item, and its own question or prompt comes first.
const brainstormItemsAtomFor = perModel<AgentItem[]>((model) =>
    atom((get) => {
        const brainstorms = get(brainstormsAtom);
        const conductors = get(conductorsAtom);
        const roster = get(model.baseRosterAtom);
        const asked = new Set(get(serverItemsAtom).map((i) => itemAgentId(i, roster)));
        const items: AgentItem[] = [];
        for (const agent of roster) {
            const b = brainstorms[agent.id];
            const wait = brainstormWaitOf(b, agent, conductors[agent.id]?.autonomy?.state);
            if (wait != null && asksUser(wait, agent) && !asked.has(agent.id)) {
                const of = { agentId: agent.id, agentName: agent.name, topic: b.topic, since: agent.idleSince };
                const item = brainstormAttention(of, wait);
                items.push({ agentId: agent.id, item });
            }
        }
        return items;
    })
);

// What needs you, the one list every surface reads: server items first, so their rank wins, then brainstorms. A run's
// wait is in it only once it is the user's, so it enters the list, and pops and flashes, exactly once: when it
// escalates.
export const needsYouAtomFor = perModel<OutwardItem[]>((model) =>
    steady(
        atom((get) => {
            const yours = new Map(
                get(waitsAtomFor(model))
                    .filter((w) => w.owner === "you")
                    .map((w) => [w.key, w])
            );
            const server = get(serverItemsAtom).flatMap((i): OutwardItem[] => {
                if (!isRunWait(i)) {
                    return [i];
                }
                const wait = yours.get(i.key);
                if (wait == null) {
                    return [];
                }
                return [wait.why != null ? { ...wait.item, escalated: escalationReason(wait) } : i];
            });
            return [...server, ...get(brainstormItemsAtomFor(model)).map((b) => b.item)];
        })
    )
);

interface TileWait {
    item: OutwardItem;
    askerId: string | undefined;
}

// what needs you at each session, by tab id, with the agent that asks it: its own items, those of the agents it started
// at any depth, and its initiative's check-in
const askedWaitsAtomFor = perModel<Record<string, TileWait[]>>((model) =>
    steady(
        atom((get) => {
            const agents = get(model.agentsAtom);
            const sessions = get(sessionsAtomFor(model));
            const brainstorms = new Map(get(brainstormItemsAtomFor(model)).map((b) => [b.item.key, b.agentId]));
            const waits: Record<string, TileWait[]> = {};
            for (const item of get(needsYouAtomFor(model))) {
                const askerId = brainstorms.get(item.key) ?? itemAgentId(item, agents);
                const id = itemSession(item, askerId, sessions, agents);
                if (id != null) {
                    (waits[id] ??= []).push({ item, askerId });
                }
            }
            return waits;
        })
    )
);

export const tileWaitsAtomFor = perModel<Record<string, OutwardItem[]>>((model) =>
    steady(
        atom((get) =>
            Object.fromEntries(
                Object.entries(get(askedWaitsAtomFor(model))).map(([id, waits]) => [id, waits.map((w) => w.item)])
            )
        )
    )
);

// the prompt each session is stopped at and its agents that wait on you, by tab id
const sessionAsksAtomFor = perModel<Record<string, SessionAsks>>((model) =>
    atom((get) => {
        const agents = get(model.agentsAtom);
        return Object.fromEntries(
            Object.entries(get(askedWaitsAtomFor(model))).flatMap(([id, waits]) => {
                const asks = sessionAsks(id, waits, agents);
                return asks != null ? [[id, asks] as const] : [];
            })
        );
    })
);

// the nav's two badges, which add up to the list: the Cockpit counts what its tiles show, Hub every other item
export const navBadgesAtomFor = perModel<{ cockpit: number; hub: number }>((model) =>
    steady(
        atom((get) => {
            const cockpit = Object.values(get(tileWaitsAtomFor(model))).flat().length;
            return { cockpit, hub: get(needsYouAtomFor(model)).length - cockpit };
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

// One step of the shell: sessions observed (quiet ones dismissed), the escalation of every open run wait a clock
// decides, and the channel of each such wait that needs its run read again fetched at once, so the wait is decided after
// that fetch.
export function stepCockpit(model: AgentsViewModel, now: number = Date.now()): void {
    if (globalStore.get(steppedModelAtom) !== model) {
        globalStore.set(steppedModelAtom, model);
    }
    const sessions = globalStore.get(sessionsAtomFor(model));
    const asks = Object.entries(globalStore.get(sessionAsksAtomFor(model)));
    const asking = new Set(asks.filter(([, a]) => a.worker != null).map(([id]) => id));
    globalStore.set(sessionSightAtom, (prev) =>
        observeSessions(
            prev,
            sessions.map((s) => s.agent),
            now,
            asking
        )
    );
    const entries = globalStore.get(waitEntriesAtomFor(model)).filter((e) => itemOwner(e.item) == null);
    const tracks = stepEscalation(
        globalStore.get(escalationStateAtom),
        Object.fromEntries(entries.map((e) => [e.clock, e.read])),
        now
    );
    globalStore.set(escalationStateAtom, tracks);
    for (const e of entries) {
        const needsRead = e.read.kind === "unknown" || e.read.kind === "handed";
        if (needsRead && e.item.channelid && waitVerdict(tracks[e.clock], e.read) == null) {
            void fetchChannelRuns(e.item.channelid);
        }
    }
}
