// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0
//
// The band atop an opened autonomous initiative's plan (boards InitE3-Both and InitE3-States): what the
// conductor is doing now, Go to it, the one control the state needs, where the work lands, the check-in
// threshold and what it has spent. The words and controls are autonomyBand's (autonomymodel.ts).

import { openFileInCode } from "@/app/cockpit/openfilestore";
import { StepSwap } from "@/app/element/stepswap";
import { atoms } from "@/app/store/global-atoms";
import { globalStore } from "@/app/store/jotaiStore";
import { RpcApi } from "@/app/store/wshclientapi";
import { TabRpcClient } from "@/app/store/wshrpcutil";
import type { AgentsViewModel } from "@/app/view/agents/agents";
import { fetchUsage } from "@/app/view/agents/usagestore";
import { cn, fireAndForget } from "@/util/util";
import { useAtomValue } from "jotai";
import { GitBranch, Pause, Play } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { autonomyBand, spentSoFar, type AutonomyBand, type BandControl } from "./autonomymodel";
import { stateRpcTimeoutMs } from "./briefingstore";
import { MONO_FAINT, SMALL_BTN } from "./briefstyle";
import { briefUndo } from "./briefundo";
import { mergeEffort, mergeNotice } from "./effortmerge";
import { nextWake } from "./effortmodel";
import { initiativeWaitsAtom } from "./initiativewaitsstore";
import { openAfter, openOrPeek } from "./openref";

const DAY_MS = 24 * 60 * 60 * 1000;
// how long a reopened conductor gets to reach the roster before its open is tried anyway
const REOPEN_LISTED_TIMEOUT_MS = 15_000;
const TAB_PREFIX = "tab:";

const BAND_TONE: Record<AutonomyBand["tone"], string> = {
    live: "border-accent/25 bg-accent/8",
    muted: "border-edge-mid bg-surface-raised",
    asking: "border-asking/35 bg-asking/8",
    ok: "border-success/35 bg-success/8",
};

const DOT_TONE: Record<AutonomyBand["tone"], string> = {
    live: "bg-accent",
    muted: "bg-ink-mid",
    asking: "bg-asking",
    ok: "bg-success",
};

const PRIMARY_BTN =
    "cursor-pointer rounded-[6px] border border-accent/45 bg-accentbg px-[9px] py-[3px] text-[10.5px] font-semibold text-accent-soft hover:text-accent-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent";

// quieter than SMALL_BTN at rest, red on hover like the footer's Delete
const LEAVE_BTN =
    "flex-none cursor-pointer rounded-[6px] border border-border bg-transparent px-2 py-[3px] font-mono text-[10.5px] font-semibold text-ink-mid hover:border-error/50 hover:text-error focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:cursor-default disabled:opacity-50";

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

// what the initiative has spent, scanned once per opened initiative over the days since it was created
function useSpent(oid: string, createdts: number): number | null {
    const [spent, setSpent] = useState<{ oid: string; usd: number } | null>(null);
    useEffect(() => {
        let live = true;
        const days = Math.max(1, Math.ceil((Date.now() - createdts) / DAY_MS) + 1);
        fetchUsage(days)
            .then((reply) => live && setSpent({ oid, usd: spentSoFar(reply, oid) }))
            .catch((e) => console.warn("initiative spend unavailable", e));
        return () => {
            live = false;
        };
    }, [oid, createdts]);
    return spent?.oid === oid ? spent.usd : null;
}

const listed = (model: AgentsViewModel, tabId: string) => globalStore.get(model.agentsAtom).some((a) => a.id === tabId);

// resolves once the agent in tabId is in the roster: a tab the server just opened is listed only once its first
// status arrives. it rejects on timeout, since opening an unlisted tab would call the reopened session ended
function whenListed(model: AgentsViewModel, tabId: string): Promise<void> {
    return new Promise((resolve, reject) => {
        if (listed(model, tabId)) {
            resolve();
            return;
        }
        const settle = (finish: () => void) => {
            clearTimeout(timer);
            unsub();
            finish();
        };
        const timer = setTimeout(
            () =>
                settle(() =>
                    reject(new Error("the reopened conductor has not reported yet; try Go to it again shortly"))
                ),
            REOPEN_LISTED_TIMEOUT_MS
        );
        const unsub = globalStore.sub(model.agentsAtom, () => listed(model, tabId) && settle(resolve));
    });
}

function BandMark({ band }: { band: AutonomyBand }) {
    if (band.mark === "live") {
        return <span className="h-1.5 w-1.5 flex-none rounded-full bg-accent ring-[3px] ring-accent/20" />;
    }
    if (band.mark === "paused") {
        return <Pause size={9} aria-hidden className="flex-none text-ink-mid" />;
    }
    if (band.mark === "dot") {
        return <span className={cn("h-1.5 w-1.5 flex-none rounded-full", DOT_TONE[band.tone])} />;
    }
    return null;
}

export function AutonomyBandView({
    model,
    effort,
    latest,
    onWhatItAdded,
}: {
    model: AgentsViewModel;
    effort: Effort;
    // the conductor's latest move as the initiative's row reads it
    latest?: { text: string; when: string };
    onWhatItAdded: () => void;
}) {
    const a = effort.autonomy!;
    const spent = useSpent(effort.oid, effort.createdts);
    const [busy, setBusy] = useState(false);
    const waits = useAtomValue(
        useMemo(() => initiativeWaitsAtom(model, effort.oid, a.conductor), [model, effort.oid, a.conductor])
    );
    const band = autonomyBand(a, {
        latest,
        waits,
        wake: nextWake(effort.chunks ?? []),
        total: effort.chunks?.length ?? 0,
        spent,
        now: Date.now(),
    });
    const conductorTab = a.conductor?.startsWith(TAB_PREFIX) ? a.conductor.slice(TAB_PREFIX.length) : null;

    const send = (label: string, call: () => Promise<unknown>) => {
        setBusy(true);
        fireAndForget(async () => {
            try {
                await call();
            } catch (e) {
                briefUndo.error(`${label} · ${message(e)}`);
            } finally {
                setBusy(false);
            }
        });
    };
    const auto = (action: string, label: string) => () =>
        send(label, () =>
            // the workspace lets Resume start a new conductor when the last one's tab was closed
            RpcApi.EffortAutoCommand(
                TabRpcClient,
                { effortoid: effort.oid, action, workspaceid: globalStore.get(atoms.workspaceId) },
                { timeout: stateRpcTimeoutMs }
            )
        );
    // a conductor whose tab was closed is reopened in its own session first
    const goToConductor = (tabId: string, e: React.MouseEvent) => {
        if (listed(model, tabId)) {
            fireAndForget(() => openOrPeek(model, { kind: "agent", tabId }, e));
            return;
        }
        // the open is taken at the click, so whatever the user opens while the conductor reopens wins over it
        send("Reopen the conductor", () =>
            openAfter(model, async () => {
                const rtn = await RpcApi.EffortAutoCommand(
                    TabRpcClient,
                    { effortoid: effort.oid, action: "reopen", workspaceid: globalStore.get(atoms.workspaceId) },
                    { timeout: stateRpcTimeoutMs }
                );
                const conductor = rtn?.effort?.autonomy?.conductor ?? "";
                if (!conductor.startsWith(TAB_PREFIX)) {
                    throw new Error("the initiative has no conductor to reopen");
                }
                const reopened = conductor.slice(TAB_PREFIX.length);
                // the same tab is one the server still has open: nothing new to wait for
                if (reopened !== tabId) {
                    await whenListed(model, reopened);
                }
                return { kind: "agent", tabId: reopened };
            })
        );
    };
    // it closes the conductor's tab, so it waits out the undo window first
    const leave = () =>
        briefUndo.schedule([], `Making manual · ${effort.title}`, async () => {
            await RpcApi.EffortAutoCommand(
                TabRpcClient,
                { effortoid: effort.oid, action: "leave" },
                { timeout: stateRpcTimeoutMs }
            );
            briefUndo.notify(
                a.branch
                    ? `Manual · branch ${a.branch} kept${a.worktree ? ` at ${a.worktree}` : ""}`
                    : `Manual · ${effort.title}`
            );
        });
    const act: Record<BandControl["kind"], () => void> = {
        pause: auto("pause", "Pause"),
        resume: auto("resume", "Resume"),
        stop: auto("stop", "Stop"),
        "keep-going": auto("keepgoing", "Keep going"),
        "what-it-added": onWhatItAdded,
        report: () => a.report && fireAndForget(() => openFileInCode(model, a.report!)),
        // a merge that holds is not a failed call: the band turns to the hold and says why
        merge: () =>
            send("Merge", async () => briefUndo.notify(mergeNotice(await mergeEffort(effort.oid), effort.title))),
    };

    return (
        <div
            data-jarvis-autonomy-band={a.state}
            className={cn(
                "mb-2 ml-1 flex flex-col gap-[5px] rounded-[8px] border px-[11px] py-[9px]",
                BAND_TONE[band.tone]
            )}
        >
            <div className="flex min-w-0 items-center gap-[9px]">
                <span className="flex w-3 flex-none justify-center">
                    <BandMark band={band} />
                </span>
                <span
                    data-jarvis-autonomy-band-text
                    title={band.text}
                    className="min-w-0 flex-1 truncate text-[12.5px] text-secondary"
                >
                    {band.text}
                </span>
                {band.when !== "" ? (
                    <span className="flex-none font-mono text-[10.5px] text-muted">{band.when}</span>
                ) : null}
                {/* set apart from the everyday controls: it closes a live session once the undo window passes */}
                <button
                    type="button"
                    disabled={busy}
                    data-jarvis-autonomy-leave
                    title="Leave conductor mode: the conductor's tab closes, its workers keep running"
                    onClick={leave}
                    className={LEAVE_BTN}
                >
                    Make manual
                </button>
                <span aria-hidden className="h-3.5 w-px flex-none bg-edge-strong" />
                {conductorTab != null ? (
                    <button
                        type="button"
                        data-jarvis-autonomy-go
                        disabled={busy}
                        title="Go to the conductor's session; reopened if its tab was closed"
                        onClick={(e) => goToConductor(conductorTab, e)}
                        className={cn(SMALL_BTN, "flex-none font-mono disabled:cursor-default disabled:opacity-50")}
                    >
                        Go to it
                    </button>
                ) : null}
                {/* the control swapping steps forward, as a sequence does (moment 10) */}
                <StepSwap stepKey={a.state} dir={1} className="flex flex-none items-center gap-[6px]">
                    {band.controls.map((c) => (
                        <button
                            key={c.kind}
                            type="button"
                            disabled={busy && c.kind !== "report" && c.kind !== "what-it-added"}
                            data-jarvis-autonomy-control={c.kind}
                            data-primary={c.primary ? "" : undefined}
                            onClick={act[c.kind]}
                            className={cn(
                                c.primary ? PRIMARY_BTN : SMALL_BTN,
                                "flex items-center gap-[5px] font-mono disabled:cursor-default disabled:opacity-50"
                            )}
                        >
                            {c.kind === "pause" ? <Pause size={10} aria-hidden /> : null}
                            {c.kind === "resume" ? <Play size={9} aria-hidden className="fill-current" /> : null}
                            {c.label}
                        </button>
                    ))}
                </StepSwap>
            </div>
            {band.lands != null || band.meta.length > 0 ? (
                <div className={cn("flex min-w-0 items-center gap-3 pl-[21px]", MONO_FAINT)}>
                    {band.lands != null ? (
                        <span data-jarvis-autonomy-lands className="flex flex-none items-center gap-[5px]">
                            <GitBranch size={11} aria-hidden />
                            {band.lands}
                        </span>
                    ) : null}
                    {band.meta.map((m) => (
                        <span key={m} className="flex-none">
                            {m}
                        </span>
                    ))}
                </div>
            ) : null}
        </div>
    );
}
