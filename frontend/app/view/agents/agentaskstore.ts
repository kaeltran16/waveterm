// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

import { globalStore } from "@/app/store/jotaiStore";
import { waveEventSubscribeSingle } from "@/app/store/wps";
import { RpcApi } from "@/app/store/wshclientapi";
import { TabRpcClient } from "@/app/store/wshrpcutil";
import { fireAndForget } from "@/util/util";
import { atom, type PrimitiveAtom } from "jotai";
import { loadAttention } from "./attentionstore";

// keyed by block ORef string ("block:<uuid>"); null = no pending ask
const agentAskAtoms = new Map<string, PrimitiveAtom<AgentAskData>>();

// Ask ids whose answer has been sent but not yet confirmed by the agent's clear; the answer bar locks
// on these so a second click cannot re-send. It lives beside the ask atoms rather than on the view
// model because the two events that release the lock — the clear, and the server putting the ask back
// because the answer never landed — both arrive here.
export const sentAskIdsAtom = atom<Set<string>>(new Set<string>()) as PrimitiveAtom<Set<string>>;

function forgetSentAsk(askId: string) {
    const next = new Set(globalStore.get(sentAskIdsAtom));
    if (next.delete(askId)) {
        globalStore.set(sentAskIdsAtom, next);
    }
}

// orefs a live agent:ask has named. An empty atom does not say none came: a live clear leaves it empty too, and a
// retained raise read before that clear must not bring the question back
const liveAskOrefs = new Set<string>();

// Set once the subscription is up: reads a block's retained agent:ask the first time its atom is created, since the
// broker never sends it again and a reload would otherwise lose the open question. Unset before boot,
// so creating an atom stays pure there.
let seedAsk: ((oref: string, askAtom: PrimitiveAtom<AgentAskData>) => void) | null = null;

function readRetainedAsk(oref: string, askAtom: PrimitiveAtom<AgentAskData>) {
    fireAndForget(async () => {
        try {
            const events = await RpcApi.EventReadHistoryCommand(TabRpcClient, {
                event: "agent:ask",
                scope: oref,
                maxitems: 1,
            });
            const retained = events?.[events.length - 1]?.data as AgentAskData | undefined;
            if (retained == null || retained.cleared || liveAskOrefs.has(oref)) {
                return;
            }
            globalStore.set(askAtom, retained);
        } catch (err) {
            console.warn(`reading the retained agent:ask of ${oref} failed`, err);
        }
    });
}

export function getAgentAskAtom(oref: string): PrimitiveAtom<AgentAskData> {
    let askAtom = agentAskAtoms.get(oref);
    if (!askAtom) {
        askAtom = atom(null) as PrimitiveAtom<AgentAskData>;
        agentAskAtoms.set(oref, askAtom);
        if (!liveAskOrefs.has(oref)) {
            seedAsk?.(oref, askAtom);
        }
    }
    return askAtom;
}

let subscribed = false;
export function setupAgentAskSubscription() {
    if (subscribed) {
        return;
    }
    subscribed = true;
    seedAsk = readRetainedAsk;
    // atoms made before the subscription existed are seeded now
    for (const [oref, askAtom] of agentAskAtoms) {
        seedAsk(oref, askAtom);
    }
    waveEventSubscribeSingle({
        eventType: "agent:ask",
        handler: (event) => {
            const data = event.data as AgentAskData;
            if (data?.oref == null) {
                return;
            }
            liveAskOrefs.add(data.oref);
            const askAtom = getAgentAskAtom(data.oref);
            if (!data.cleared) {
                globalStore.set(askAtom, data);
                // a raise carrying a note is the server putting this ask back under its original id
                // because the typed answer never reached the agent (agentask.AnswerUnconfirmedNote).
                // The human has to answer it again, so release the lock the first answer took.
                if (data.note) {
                    forgetSentAsk(data.askid);
                }
                return;
            }
            forgetSentAsk(data.askid);
            // clear only the ask the event names. A clear for an ask this block has already replaced
            // (a late duplicate, a persisted event redelivered on reconnect) must not blank the
            // question currently on screen.
            if (globalStore.get(askAtom)?.askid === data.askid) {
                globalStore.set(askAtom, null);
            }
            // the nav-rail badges are a server-computed list on a 10s poll: without this an answered
            // question kept a "needs you" count for up to ten seconds after its card was gone.
            void loadAttention();
        },
    });
    // closing an agent's terminal retires its pending ask, but that happens server-side inside the
    // attention gather (pkg/jarvis/attention.go) — so ask for a recount instead of waiting out the poll.
    waveEventSubscribeSingle({
        eventType: "blockclose",
        handler: () => void loadAttention(),
    });
}
