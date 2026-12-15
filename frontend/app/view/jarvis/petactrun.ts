// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0
//
// How an act runs. The impure half of the pair whose pure half is petacts.ts: that module decides what is
// offered, this one is the only place an act touches the network or a surface.
//
// Every failure lands on the act that caused it (design §9). Never a toast: a silently-failed button is
// worse than no button, because it also spends the attention the panel exists to earn.

import { globalStore } from "@/app/store/jotaiStore";
import { RpcApi } from "@/app/store/wshclientapi";
import { TabRpcClient } from "@/app/store/wshrpcutil";
import type { AgentsViewModel } from "@/app/view/agents/agents";
import { loadAttention } from "@/app/view/agents/attentionstore";
import { fixLand } from "./landfix";
import { isPeekableAddress, openAddress, openOrPeekAddress, type OpenGesture } from "./openref";
import { closePeek } from "./peekstore";
import type { PetAct, PetActState } from "./petacts";
import { petErrandAtom, setActState } from "./petstore";

// The same budget the Channels surface gives a consult (CONSULT_RPC_TIMEOUT_MS in channelactions.ts): the
// backend's consultTimeout is 120s and the rpc layer's 5s default would kill the stream long before a reply
// lands. Duplicated rather than imported so the errand does not pull the whole channel-actions module in.
const ERRAND_TIMEOUT_MS = 130_000;

// A land re-runs Check and Verify before it merges: orchestrate.LandTimeout (45 min) plus the margin
// `wsh runs land` gives it.
export const LAND_TIMEOUT_MS = 45 * 60_000 + 10_000;
// orchestrate.LandState_Landed
export const LAND_STATE_LANDED = "landed";
const STILL_HELD: PetActState = { status: "error", text: "Still held" };

function errText(e: unknown): string {
    return e instanceof Error ? e.message : String(e);
}

// An escort closes the peek only once the landing succeeds: an overlay anchored to the creature, left open over
// a surface it just navigated away from, is stranded — but a landing that cannot open leaves the user where
// they were, and its failure is set on the act, which only an open peek shows. A Ctrl+click peeks instead, into
// this same popup, so the popup stays and a failed load is the peek's own toast. A target that cannot peek (a
// canvas) opens under Ctrl too, so it takes the escort's path and closes the popup.
async function escort(
    model: AgentsViewModel,
    act: Extract<PetAct, { verb: "open" }>,
    gesture?: OpenGesture
): Promise<void> {
    const target = act.target;
    if (ctrlPeeks(act, gesture)) {
        await openOrPeekAddress(model, target.ref, gesture);
        return;
    }
    const result = await openAddress(model, target.ref, undefined, (r) => {
        if ("reason" in r) {
            setActState(act.id, { status: "error", text: r.message });
        }
    });
    if (result.ok) {
        closePeek();
    }
}

// An ack settles its row in place, so the peek stays open; the reload drops the row now instead of on the
// next 10s poll.
async function ack(act: Extract<PetAct, { verb: "ack" }>): Promise<void> {
    setActState(act.id, { status: "running" });
    try {
        await RpcApi.AckRunCommand(TabRpcClient, { channelid: act.channelId, runid: act.runId, land: act.land });
        setActState(act.id, { status: "done" });
        await loadAttention();
    } catch (e) {
        setActState(act.id, { status: "error", text: errText(e) });
    }
}

// A land that holds again is not a failed call: the row stays, and the reload brings its new reason.
async function land(act: Extract<PetAct, { verb: "land" }>): Promise<void> {
    setActState(act.id, { status: "running" });
    try {
        const result = await RpcApi.LandRunCommand(
            TabRpcClient,
            { channelid: act.channelId, runid: act.runId },
            { timeout: LAND_TIMEOUT_MS }
        );
        setActState(act.id, result?.state === LAND_STATE_LANDED ? { status: "done" } : STILL_HELD);
        await loadAttention();
    } catch (e) {
        setActState(act.id, { status: "error", text: errText(e) });
    }
}

// The launch lands on its agent, so the peek closes as an escort's does, and only once it started.
async function fix(model: AgentsViewModel, act: Extract<PetAct, { verb: "fix-land" }>): Promise<void> {
    setActState(act.id, { status: "running" });
    try {
        await fixLand(model, act.runId);
        setActState(act.id, { status: "done" });
        closePeek();
    } catch (e) {
        setActState(act.id, { status: "error", text: errText(e) });
    }
}

export async function runAct(model: AgentsViewModel, act: PetAct, gesture?: OpenGesture): Promise<void> {
    if (act.verb === "ack") {
        await ack(act);
        return;
    }
    if (act.verb === "land") {
        await land(act);
        return;
    }
    if (act.verb === "fix-land") {
        await fix(model, act);
        return;
    }
    await escort(model, act, gesture);
}

// only an escort leaves the peek, and not when Ctrl turns it into a peek; the caller drops focus-return for it
// and nothing else
export function actNavigates(act: PetAct, gesture?: { ctrlKey: boolean }): boolean {
    return act.verb === "open" && !ctrlPeeks(act, gesture);
}

function ctrlPeeks(act: Extract<PetAct, { verb: "open" }>, gesture?: { ctrlKey: boolean }): boolean {
    return gesture?.ctrlKey === true && isPeekableAddress(act.target.ref);
}

// The errand reuses the Channels surface's consult path exactly (channelactions.ts): post the question as a
// channel message, then stream the runtime's reply. Two consequences that make it the right seam — the
// question and its answer persist as channel messages, so closing the panel loses nothing; and it is not
// tier-gated, because the identical gesture is ungated on that surface and a panel stricter than the
// surface it mirrors would be incoherent.
//
// It needs a channel because CommandConsultData does, and a creature in window chrome has none of its own —
// the same per-channel hole the pet design named. The caller supplies the active channel.
export async function sendErrand(channelId: string, runtime: string, prompt: string): Promise<void> {
    const consultId = crypto.randomUUID();
    globalStore.set(petErrandAtom, { prompt, runtime, text: "", status: "streaming" });
    let acc = "";
    try {
        await RpcApi.PostChannelMessageCommand(TabRpcClient, {
            channelid: channelId,
            kind: "consult",
            author: "you",
            text: prompt,
            reforef: `consult:${consultId}`,
        });
        const gen = RpcApi.ConsultCommand(
            TabRpcClient,
            { channelid: channelId, runtime, prompt, consultid: consultId },
            { timeout: ERRAND_TIMEOUT_MS }
        );
        for await (const chunk of gen) {
            acc += chunk?.text ?? "";
            globalStore.set(petErrandAtom, { prompt, runtime, text: acc, status: "streaming" });
        }
        globalStore.set(petErrandAtom, { prompt, runtime, text: acc, status: "done" });
    } catch (e) {
        // the backend still posts a consult-reply carrying the error, so the channel keeps the full record
        globalStore.set(petErrandAtom, { prompt, runtime, text: acc || errText(e), status: "error" });
    }
}
