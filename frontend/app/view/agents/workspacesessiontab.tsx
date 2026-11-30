// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0
//
// The workspace pane's Session tab: Claude's /context, /usage, /cost, /status, /mcp and /skills, read-only. Opening it
// and Refresh ask the session's arc mod for a snapshot, then read wavesrv's copy until a newer one lands or
// SESSION_ANSWER_MS passes. What each section shows is sessiontabmodel's; this file draws it.

import { barFillClass, indicatorSlide } from "@/app/element/motiontokens";
import { ViewSwap } from "@/app/element/viewswap";
import { globalStore } from "@/app/store/jotaiStore";
import { RpcApi } from "@/app/store/wshclientapi";
import { TabRpcClient } from "@/app/store/wshrpcutil";
import { cn, fireAndForget } from "@/util/util";
import { useAtomValue } from "jotai";
import { RefreshCw, SquareTerminal } from "lucide-react";
import { LayoutGroup, motion } from "motion/react";
import { useEffect, useState, type ReactNode } from "react";
import type { AgentsViewModel } from "./agents";
import { sendTypedText, toastSendFailure } from "./agentsend";
import { formatReset, formatTokens, USAGE_LEVEL_FILL, usageLevel, type AgentVM } from "./agentsviewmodel";
import { pickerFlipAtom } from "./renderedmode";
import {
    categoryRows,
    contextTotals,
    engineColorClass,
    parseSessionSnapshot,
    sectionErrors,
    SESSION_ANSWER_MS,
    SESSION_SECTIONS,
    sessionView,
    type SessionSection,
    type SessionSnapshot,
    type SessionView,
} from "./sessiontabmodel";
import { tabKey, type WorkspaceTab } from "./workspacemodel";
import { openWorkspaceTab, updateWorkspaceTab } from "./workspacestore";

type SessionTabProps = {
    model: AgentsViewModel;
    agent: AgentVM;
    tab: Extract<WorkspaceTab, { kind: "session" }>;
};

// how often a taken request re-reads wavesrv's copy while it waits on the mod
const POLL_MS = 400;

const H3 = "m-0 text-[12px] font-semibold text-ink-mid";
const META = "font-mono text-[11px] text-muted";
const ROW = "flex items-center gap-[10px] text-[12.5px]";
const BUTTON =
    "inline-flex flex-none cursor-pointer items-center gap-[5px] rounded-[6px] border border-edge-strong px-[9px] py-[3px] text-[12px] text-secondary hover:bg-surface-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent";

type Request = { at: number; taken: boolean | null };
type Held = { ts: number; snapshot: SessionSnapshot | null };

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// one request per mount and per Refresh; the last snapshot wavesrv holds is drawn whatever the answer
function useSessionSnapshot(blockId: string | undefined) {
    const [req, setReq] = useState<Request | null>(null);
    const [held, setHeld] = useState<Held>({ ts: 0, snapshot: null });
    const [now, setNow] = useState(() => Date.now());
    const [asks, setAsks] = useState(0);
    useEffect(() => {
        if (!blockId) {
            return;
        }
        let live = true;
        const at = Date.now();
        setReq({ at, taken: null });
        // a poll that fails still ends the wait on time
        const deadline = setTimeout(() => live && setNow(Date.now()), SESSION_ANSWER_MS);
        const read = async (): Promise<number> => {
            const got = await RpcApi.GetClaudeSessionCommand(TabRpcClient, { blockid: blockId });
            if (live && got.ts > 0) {
                setHeld({ ts: got.ts, snapshot: parseSessionSnapshot(got.snapshot) });
            }
            return got.ts;
        };
        fireAndForget(async () => {
            // a request that fails reads as one the mod did not take; the last snapshot still draws
            let taken = false;
            try {
                taken = await RpcApi.RequestClaudeSessionCommand(TabRpcClient, { blockid: blockId });
            } catch (e) {
                console.error(`ask block ${blockId}'s session for a snapshot`, e);
            }
            if (live) {
                setReq({ at, taken });
            }
            let ts = await read();
            while (live && sessionView(at, taken, ts, Date.now()) === "waiting") {
                await sleep(POLL_MS);
                ts = live ? await read() : ts;
            }
            if (live) {
                setNow(Date.now());
            }
        });
        return () => {
            live = false;
            clearTimeout(deadline);
        };
    }, [blockId, asks]);
    const view: SessionView =
        req == null || req.taken == null ? "waiting" : sessionView(req.at, req.taken, held.ts, now);
    return { view, snapshot: held.snapshot, refresh: () => setAsks((n) => n + 1) };
}

export function SessionTab({ model, agent, tab }: SessionTabProps) {
    const { view, snapshot, refresh } = useSessionSnapshot(agent.blockId);
    const pick = (section: SessionSection) => updateWorkspaceTab(agent.id, tabKey(tab), { section });
    return (
        <div
            data-workspace-session
            data-session-view={view}
            data-session-section={tab.section}
            className="flex min-h-0 flex-1 flex-col overflow-y-auto"
        >
            <div className="flex flex-none items-center gap-[10px] border-b border-border px-[18px] pb-[12px] pt-[14px]">
                <SectionRow agentId={agent.id} section={tab.section} onPick={pick} />
                <span className="flex-1" />
                <button type="button" data-session-refresh onClick={refresh} className={BUTTON}>
                    <RefreshCw size={12} aria-hidden />
                    Refresh
                </button>
            </div>
            <ViewSwap swapKey={view} className="flex flex-col gap-[16px] px-[18px] pb-[20px] pt-[16px]">
                {view === "waiting" ? (
                    <div data-session-waiting className="text-[12.5px] text-muted">
                        Asking the session…
                    </div>
                ) : null}
                {view === "unanswered" ? (
                    <div
                        data-session-unanswered
                        className="flex items-center gap-[7px] rounded-[8px] border border-edge-mid bg-surface-raised px-[12px] py-[8px] text-[12.5px] text-secondary"
                    >
                        <span aria-hidden className="h-1.5 w-1.5 flex-none rounded-full bg-warning" />
                        {snapshot != null
                            ? "The session's Arc mod did not answer. Showing its last snapshot."
                            : "The session's Arc mod did not answer."}
                    </div>
                ) : null}
                <SectionBody model={model} agent={agent} section={tab.section} snapshot={snapshot} />
            </ViewSwap>
        </div>
    );
}

// the active section's marker slides between the six (moment 9)
function SectionRow({
    agentId,
    section,
    onPick,
}: {
    agentId: string;
    section: SessionSection;
    onPick: (s: SessionSection) => void;
}) {
    return (
        <div role="tablist" aria-label="Session sections" className="flex min-w-0 flex-wrap items-center gap-[2px]">
            <LayoutGroup id={`session-sections:${agentId}`}>
                {SESSION_SECTIONS.map(({ section: s, label }) => (
                    <button
                        key={s}
                        type="button"
                        role="tab"
                        aria-selected={s === section}
                        data-session-section-tab={s}
                        onClick={() => onPick(s)}
                        className={cn(
                            "relative cursor-pointer rounded-[6px] px-[9px] py-[4px] text-[12.5px] font-semibold",
                            s === section ? "text-primary" : "text-muted hover:text-secondary"
                        )}
                    >
                        {s === section ? (
                            <motion.span
                                layoutId="session-section-indicator"
                                aria-hidden
                                transition={indicatorSlide}
                                className="absolute inset-0 rounded-[6px] bg-surface-selected"
                            />
                        ) : null}
                        <span className="relative">{label}</span>
                    </button>
                ))}
            </LayoutGroup>
        </div>
    );
}

function SectionBody({
    model,
    agent,
    section,
    snapshot,
}: {
    model: AgentsViewModel;
    agent: AgentVM;
    section: SessionSection;
    snapshot: SessionSnapshot | null;
}) {
    if (section === "usage") {
        return <UsageSection model={model} usage={agent.usage} />;
    }
    if (section === "cost") {
        return <CostSection usage={agent.usage} />;
    }
    if (snapshot == null) {
        return null;
    }
    const errors = sectionErrors(snapshot.errors, section);
    return (
        <>
            {errors.map((e, i) => (
                <div key={i} data-session-error className="whitespace-pre-wrap text-[12.5px] text-error">
                    {e}
                </div>
            ))}
            {section === "context" ? (
                <ContextSection agent={agent} snapshot={snapshot} />
            ) : section === "status" ? (
                <StatusSection snapshot={snapshot} />
            ) : section === "mcp" ? (
                <McpSection agent={agent} snapshot={snapshot} />
            ) : (
                <SkillsSection agent={agent} snapshot={snapshot} />
            )}
        </>
    );
}

function pctText(n: number): string {
    return `${n < 10 ? n.toFixed(1) : Math.round(n)}%`;
}

function ContextSection({ agent, snapshot }: { agent: AgentVM; snapshot: SessionSnapshot }) {
    const b = snapshot.usage.context.breakdown;
    const totals = contextTotals(snapshot, agent.usage?.contextpct);
    const rows = categoryRows(b?.categories, totals.window);
    const firstApart = rows.findIndex((r) => r.apart);
    return (
        <>
            <div data-session-context-total className="flex items-baseline gap-[8px]">
                <span className="text-[15px] font-semibold text-primary">
                    {totals.tokens != null ? formatTokens(totals.tokens) : "–"}
                </span>
                <span className={META}>of {formatTokens(totals.window)}</span>
                {totals.pct != null ? <span className="text-[12.5px] text-secondary">{totals.pct}%</span> : null}
            </div>
            {b?.gridRows?.length ? (
                <div data-session-grid className="flex flex-col gap-[3px]">
                    {b.gridRows.map((row, i) => (
                        <div key={i} className="flex gap-[3px]">
                            {row.map((cell, j) => (
                                <span
                                    key={j}
                                    title={`${cell.categoryName} · ${formatTokens(cell.tokens)}`}
                                    className={cn(
                                        "h-[10px] w-[10px] rounded-[2px]",
                                        cell.isFilled ? engineColorClass(cell.color) : "border border-edge-strong"
                                    )}
                                />
                            ))}
                        </div>
                    ))}
                </div>
            ) : null}
            {rows.length > 0 ? (
                <div data-session-categories className="flex flex-col gap-[5px]">
                    {rows.map((r, i) => (
                        <div
                            key={r.name}
                            data-session-category={r.name}
                            className={cn(
                                ROW,
                                i === firstApart && "mt-[6px] border-t border-border pt-[8px]",
                                r.apart && "text-muted"
                            )}
                        >
                            <span aria-hidden className={cn("h-[8px] w-[8px] flex-none rounded-[2px]", r.colorClass)} />
                            <span className="min-w-0 flex-1 truncate">{r.name}</span>
                            <span className={META}>{formatTokens(r.tokens)}</span>
                            <span className={cn(META, "w-[44px] text-right")}>{pctText(r.share)}</span>
                        </div>
                    ))}
                </div>
            ) : null}
            {b?.memoryFiles?.length ? (
                <Block title="Memory files">
                    {b.memoryFiles.map((f) => (
                        <button
                            key={f.path}
                            type="button"
                            data-session-memory-file={f.path}
                            title={f.path}
                            onClick={() => openWorkspaceTab(agent.id, { kind: "file", path: f.path, line: null })}
                            className={cn(ROW, "cursor-pointer rounded-[6px] text-left hover:text-primary")}
                        >
                            <span className="min-w-0 flex-1 truncate font-mono text-[12px] text-accent-soft">
                                {f.path}
                            </span>
                            <span className={META}>{f.type}</span>
                            <span className={META}>{formatTokens(f.tokens)}</span>
                        </button>
                    ))}
                </Block>
            ) : null}
        </>
    );
}

function UsageSection({ model, usage }: { model: AgentsViewModel; usage: AgentUsage | undefined }) {
    const now = useAtomValue(model.nowAtom);
    return (
        <div data-session-usage className="flex flex-col gap-[14px]">
            <UsageBar label="Five-hour" pct={usage?.fivehourpct} reset={usage?.fivehourreset} now={now} />
            <UsageBar label="Week" pct={usage?.weekpct} reset={usage?.weekreset} now={now} />
        </div>
    );
}

function UsageBar({ label, pct, reset, now }: { label: string; pct?: number; reset?: number; now: number }) {
    return (
        <div data-session-usage-window={label} className="flex flex-col gap-[6px]">
            <div className={ROW}>
                <span className="flex-1 text-secondary">{label}</span>
                {pct != null ? (
                    <>
                        <span className="text-primary">{Math.round(pct)}%</span>
                        {reset != null ? <span className={META}>resets in {formatReset(reset, now)}</span> : null}
                    </>
                ) : (
                    <span className="text-muted">not reported</span>
                )}
            </div>
            {pct != null ? (
                <div className="h-[6px] overflow-hidden rounded-full bg-edge-mid">
                    <div
                        className={cn("h-full rounded-full", USAGE_LEVEL_FILL[usageLevel(pct)], barFillClass)}
                        style={{ width: `${Math.min(100, Math.max(0, pct))}%` }}
                    />
                </div>
            ) : null}
        </div>
    );
}

function CostSection({ usage }: { usage: AgentUsage | undefined }) {
    return (
        <div data-session-cost className="flex items-baseline gap-[8px]">
            {usage?.costusd != null ? (
                <span className="text-[15px] font-semibold text-primary">${usage.costusd.toFixed(2)}</span>
            ) : (
                <span className="text-[12.5px] text-muted">not reported</span>
            )}
            <span className={META}>estimate</span>
        </div>
    );
}

function StatusSection({ snapshot }: { snapshot: SessionSnapshot }) {
    const started = snapshot.usage.startedAt;
    const facts: [string, string][] = [
        ["Model", snapshot.model],
        ["Claude Code", snapshot.version],
        ["Directory", snapshot.cwd],
        ["Session start", started > 0 ? new Date(started).toLocaleString() : ""],
    ];
    return (
        <div data-session-status className="flex flex-col gap-[6px]">
            {facts.map(([k, v]) => (
                <div key={k} className={ROW}>
                    <span className="w-[110px] flex-none text-muted">{k}</span>
                    <span className="min-w-0 flex-1 truncate font-mono text-[12px] text-secondary" title={v}>
                        {v || "not reported"}
                    </span>
                </div>
            ))}
        </div>
    );
}

// the TUI's own dialog: the flip is set here, since a bare /mcp no longer reads as a picker and /skills never did
function OpenInTerminal({ agent, command }: { agent: AgentVM; command: string }) {
    const open = () => {
        const blockId = agent.blockId;
        if (blockId == null) {
            return;
        }
        const flip = pickerFlipAtom(agent.id);
        globalStore.set(flip, Date.now());
        fireAndForget(async () => {
            try {
                await sendTypedText(blockId, command);
            } catch (e) {
                globalStore.set(flip, null);
                toastSendFailure("Message not sent", e);
            }
        });
    };
    return (
        <button type="button" data-session-open-terminal onClick={open} className={BUTTON}>
            <SquareTerminal size={12} aria-hidden />
            Open in terminal
        </button>
    );
}

function McpSection({ agent, snapshot }: { agent: AgentVM; snapshot: SessionSnapshot }) {
    return (
        <Block title="MCP servers" action={<OpenInTerminal agent={agent} command="/mcp" />}>
            {snapshot.mcp.length === 0 ? <span className="text-[12.5px] text-muted">No MCP servers.</span> : null}
            {snapshot.mcp.map((s) => (
                <div key={s.name} data-session-mcp={s.name} className="flex flex-col gap-[4px]">
                    <div className={ROW}>
                        <span
                            aria-hidden
                            className={cn(
                                "h-[6px] w-[6px] flex-none rounded-full",
                                s.connected ? "bg-success" : "bg-ink-faint"
                            )}
                        />
                        <span className="min-w-0 flex-1 truncate text-primary">{s.name}</span>
                        <span className={META} title={s.message}>
                            {s.connected ? "connected" : (s.reason ?? "not connected")}
                        </span>
                    </div>
                    {s.tools.map((t) => (
                        <div key={t.name} className={cn(ROW, "pl-[16px] text-muted")}>
                            <span className="min-w-0 flex-1 truncate font-mono text-[12px]">{t.name}</span>
                            <span className={META}>{formatTokens(t.tokens)}</span>
                            <span className={cn(META, "w-[56px] text-right")}>{t.loaded ? "loaded" : "deferred"}</span>
                        </div>
                    ))}
                </div>
            ))}
        </Block>
    );
}

function SkillsSection({ agent, snapshot }: { agent: AgentVM; snapshot: SessionSnapshot }) {
    return (
        <Block title="Skills" action={<OpenInTerminal agent={agent} command="/skills" />}>
            {snapshot.skills.length === 0 ? <span className="text-[12.5px] text-muted">No skills.</span> : null}
            {snapshot.skills.map((s) => (
                <div
                    key={s.name}
                    data-session-skill={s.name}
                    data-skill-state={s.state}
                    title={s.description}
                    className={cn(ROW, s.state !== "on" && "text-muted")}
                >
                    <span className="min-w-0 flex-1 truncate font-mono text-[12px]">{s.name}</span>
                    <span className={META}>{s.plugin ?? s.source}</span>
                    <span className={META}>{s.tokens != null ? formatTokens(s.tokens) : "–"}</span>
                    <span className={cn(META, "w-[120px] text-right", s.state === "on" && "text-secondary")}>
                        {s.state}
                    </span>
                </div>
            ))}
        </Block>
    );
}

function Block({ title, action, children }: { title: string; action?: ReactNode; children: ReactNode }) {
    return (
        <div className="flex flex-col gap-[8px]">
            <div className="flex items-center gap-[10px]">
                <h3 className={cn(H3, "flex-1")}>{title}</h3>
                {action}
            </div>
            <div className="flex flex-col gap-[6px]">{children}</div>
        </div>
    );
}
