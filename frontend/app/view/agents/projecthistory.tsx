// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

// The project Overview's History region: the last 30 days of ended sessions, with the runs they started. Rows render a
// page at a time as the list scrolls, and a run's dag is read only once its row renders.

import { PaneReveal } from "@/app/element/panereveal";
import { Skeleton, SkeletonRows } from "@/app/element/skeleton";
import { ViewSwap } from "@/app/element/viewswap";
import { globalStore } from "@/app/store/jotaiStore";
import { isEditableTarget } from "@/app/store/keybindings/dispatcher";
import * as WOS from "@/app/store/wos";
import { RpcApi } from "@/app/store/wshclientapi";
import { TabRpcClient } from "@/app/store/wshrpcutil";
import { LINK_BTN, MONO_FAINT, MONO_META, ROW_BORDER } from "@/app/view/jarvis/briefstyle";
import { openTarget } from "@/app/view/jarvis/openref";
import { landOn } from "@/app/view/jarvis/returnsurface";
import { cn, fireAndForget } from "@/util/util";
import { atom, useAtomValue } from "jotai";
import { Compass, Search } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { formatAgeShort } from "./agentsviewmodel";
import { FoldChip } from "./agenttree";
import { cockpitViewAtomFor, undismissSession } from "./cockpitsessionstore";
import { effortsAtom } from "./conductorstore";
import { bareEffortId } from "./initiativecards";
import { RegionAlert, RegionHead, RegionNote, type OverviewRegionProps } from "./overviewregion";
import {
    HISTORY_PAGE,
    HISTORY_WINDOW_DAYS,
    HISTORY_WINDOW_MS,
    historyEntries,
    historyRuns,
    pagedRuns,
    runCardId,
    sessionLine,
    type HistoryChild,
    type HistoryEntry,
    type HistoryRunItem,
} from "./projecthistorymodel";
import { projectListAtom } from "./projectsstore";
import { runtimeMeta } from "./runtimemeta";
import {
    loadSessionsArchive,
    overlayLive,
    sessionsArchiveAtom,
    sessionsErrorAtom,
    sessionTitle,
    type LiveSession,
} from "./sessionsarchivestore";
import { sessionKey } from "./sessionsruns";
import { usePaging } from "./sessionssurface";
import type { WordTone } from "./statuswords";

const MINUTE_MS = 60_000;
const WINDOW_LABEL = `last ${HISTORY_WINDOW_DAYS} days`;
// a dag changes a run row's line, never which entries there are or their order, so paging counts entries without them
const NO_DAGS: Record<string, TaskGroup | undefined> = {};

const DIAMOND: Record<WordTone, string> = {
    working: "bg-working",
    warning: "bg-warning",
    error: "bg-error",
    success: "bg-success",
    muted: "bg-muted",
};

// a run that needs a look colors its word; the rest leave the color to the diamond
const WORD_TEXT: Partial<Record<WordTone, string>> = { warning: "text-warning", error: "text-error" };

type RunsRead = { runs: Run[] | null; error: string | null };

// the project channel's top-level runs created since from, read once per channel and again on each Retry; null runs =
// still reading. from only moves forward, so a read already holds every run a later one would
function useChannelRuns(channelId: string | undefined, from: number, attempt: number): RunsRead {
    const [read, setRead] = useState<RunsRead>({ runs: null, error: null });
    useEffect(() => {
        if (!channelId) {
            setRead({ runs: [], error: null });
            return;
        }
        setRead({ runs: null, error: null });
        let live = true;
        RpcApi.ListChannelRunsCommand(TabRpcClient, { channelid: channelId, from })
            .then((rtn) => {
                if (live) {
                    setRead({ runs: rtn.runs ?? [], error: null });
                }
            })
            .catch((e) => {
                console.warn(`project overview: runs read failed for channel ${channelId}:`, e);
                if (live) {
                    setRead({ runs: [], error: e instanceof Error ? e.message : String(e) });
                }
            });
        return () => {
            live = false;
        };
    }, [channelId, attempt]);
    return read;
}

// each listed run's dag, read from the object store (loaded on first read)
function useDags(runs: Run[]): Record<string, TaskGroup | undefined> {
    const key = runs
        .map((r) => r.dagoref)
        .filter(Boolean)
        .join(",");
    const dagsAtom = useMemo(
        () =>
            atom((get) => {
                const out: Record<string, TaskGroup | undefined> = {};
                for (const id of key.split(",").filter(Boolean)) {
                    out[id] = get(WOS.getWaveObjectAtom<TaskGroup>(WOS.makeORef("dag", id)));
                }
                return out;
            }),
        [key]
    );
    return useAtomValue(dagsAtom);
}

// "/" anywhere in the modal but a field focuses the search box
function useSlashFocus(sectionRef: React.RefObject<HTMLElement>, inputRef: React.RefObject<HTMLInputElement>) {
    useEffect(() => {
        const root = sectionRef.current?.closest("[data-project-overview]");
        if (root == null) {
            return;
        }
        const onKey = (e: Event) => {
            const k = e as KeyboardEvent;
            if (k.key !== "/" || k.ctrlKey || k.metaKey || k.altKey || isEditableTarget(k.target as Element)) {
                return;
            }
            k.preventDefault();
            inputRef.current?.focus();
        };
        root.addEventListener("keydown", onKey);
        return () => root.removeEventListener("keydown", onKey);
    }, [sectionRef, inputRef]);
}

export function ProjectHistory({ model, project, path, close }: OverviewRegionProps) {
    const base = useAtomValue(sessionsArchiveAtom);
    const sessionsFailed = useAtomValue(sessionsErrorAtom);
    const roster = useAtomValue(model.agentsAtom);
    const lineage = useAtomValue(model.lineageAtom);
    const now = useAtomValue(model.nowAtom);
    const channelId = useAtomValue(projectListAtom).find((r) => r.name === project)?.channel?.oid;
    const [attempt, setAttempt] = useState(0);
    // ages and the window move by the minute, not by the 1 s clock
    const minute = Math.floor(now / MINUTE_MS) * MINUTE_MS;
    const runsRead = useChannelRuns(channelId, minute - HISTORY_WINDOW_MS, attempt);
    const [query, setQuery] = useState("");
    const sectionRef = useRef<HTMLElement>(null);
    const inputRef = useRef<HTMLInputElement>(null);
    useSlashFocus(sectionRef, inputRef);

    useEffect(() => {
        fireAndForget(loadSessionsArchive);
    }, []);

    const runs = useMemo(() => historyRuns(runsRead.runs ?? [], minute), [runsRead.runs, minute]);
    const sessions = useMemo(() => (base ? overlayLive(base, roster) : []), [base, roster]);
    const effortList = useAtomValue(effortsAtom);
    const efforts = useMemo(() => Object.fromEntries(effortList.map((e) => [bareEffortId(e.oref), e])), [effortList]);
    const all = useMemo(
        () => historyEntries(sessions, runs, NO_DAGS, path, minute, "", efforts),
        [sessions, runs, path, minute, efforts]
    );
    const filtered = useMemo(
        () => (query.trim() ? historyEntries(sessions, runs, NO_DAGS, path, minute, query, efforts) : all),
        [all, sessions, runs, path, minute, query, efforts]
    );
    const sessionCount = all.reduce(
        (n, e) =>
            n +
            (e.kind === "session"
                ? 1
                : e.kind === "conductor"
                  ? e.children.filter((c) => c.kind === "session").length
                  : 0),
        0
    );
    // a conductor's entry opens on a click and stays folded otherwise: it can hold a month of workers
    const [openGroups, setOpenGroups] = useState<ReadonlySet<string>>(new Set());
    const toggleGroup = (key: string) =>
        setOpenGroups((prev) => {
            const next = new Set(prev);
            if (!next.delete(key)) {
                next.add(key);
            }
            return next;
        });
    const loading = base == null || runsRead.runs == null;
    // the sentinel mounts only once loading ends; a zero total until then makes the pager observe it when it does
    const { count, setCount, sentinelRef } = usePaging(HISTORY_PAGE, loading ? 0 : filtered.length);
    useEffect(() => setCount(HISTORY_PAGE), [query, project, setCount]);
    const dags = useDags(pagedRuns(filtered, count, runs));
    const shown = useMemo(
        () => historyEntries(sessions, runs, dags, path, minute, query, efforts),
        [sessions, runs, dags, path, minute, query, efforts]
    );

    const openSession = (s: LiveSession) => {
        globalStore.set(model.sessionsSelAtom, sessionKey(s));
        landOn(model.surfaceAtom, "sessions");
        close();
    };
    // the run's Cockpit tile while it has one; else its sheet on the Hub
    const openRun = (runId: string) => {
        const tile = runCardId(globalStore.get(cockpitViewAtomFor(model)), lineage, roster, runId);
        if (tile != null) {
            if (tile.idle) {
                undismissSession(tile.id);
            }
            globalStore.set(model.cursorIdAtom, tile.id);
            globalStore.set(model.surfaceAtom, "cockpit");
        } else {
            fireAndForget(() => openTarget(model, { kind: "run", runId }));
        }
        close();
    };
    const openSessions = () => {
        landOn(model.surfaceAtom, "sessions");
        close();
    };

    return (
        <section ref={sectionRef} aria-label="History" className="flex min-h-0 flex-1 flex-col gap-1.5">
            <RegionHead
                label="History"
                count={loading ? null : `${sessionCount} ${sessionCount === 1 ? "session" : "sessions"}`}
                aside={<span className={MONO_FAINT}>{WINDOW_LABEL}</span>}
            />
            {sessionsFailed ? (
                <RegionAlert onRetry={() => fireAndForget(loadSessionsArchive)}>Could not read sessions.</RegionAlert>
            ) : null}
            {runsRead.error != null ? (
                <RegionAlert onRetry={() => setAttempt((n) => n + 1)}>
                    Could not read runs, so sessions show without them.{" "}
                    <span className="font-mono text-[11px] text-muted">{runsRead.error}</span>
                </RegionAlert>
            ) : null}
            {/* the reads landing trade the skeleton for the rows, so they fade in */}
            <ViewSwap swapKey={loading ? "loading" : "rows"} className="flex min-h-0 flex-1 flex-col gap-1.5">
                {loading ? (
                    <HistorySkeleton />
                ) : (
                    <>
                        {all.length > 0 ? (
                            <HistorySearch inputRef={inputRef} query={query} setQuery={setQuery} />
                        ) : null}
                        {all.length === 0 && !sessionsFailed ? (
                            <RegionNote>
                                No sessions in {project} in the {WINDOW_LABEL}.
                            </RegionNote>
                        ) : null}
                        {all.length > 0 && shown.length === 0 ? (
                            <RegionNote>No sessions match “{query.trim()}”.</RegionNote>
                        ) : null}
                        <div data-history-list className="flex min-h-0 flex-1 flex-col overflow-y-auto">
                            {shown.slice(0, count).map((e) => (
                                <HistoryRow
                                    key={e.key}
                                    entry={e}
                                    now={minute}
                                    open={openGroups.has(e.key)}
                                    onToggle={() => toggleGroup(e.key)}
                                    openSession={openSession}
                                    openRun={openRun}
                                />
                            ))}
                            <div ref={sentinelRef} aria-hidden="true" />
                        </div>
                    </>
                )}
            </ViewSwap>
            <button type="button" onClick={openSessions} className={cn(LINK_BTN, "mt-2")}>
                older sessions in Sessions ↗
            </button>
        </section>
    );
}

const SEARCH_BOX =
    "mb-1 mt-0.5 flex h-[30px] items-center gap-2 rounded-[8px] border border-edge-mid bg-surface px-2.5";

// the search box's slot, then session rows built from the row's own classes: each bar sits in a line of the real text
// size, so the lines keep the loaded height whatever the font's line box is
function HistorySkeleton() {
    return (
        <>
            <div aria-hidden="true" className={SEARCH_BOX} />
            <SkeletonRows className="min-h-0 flex-1">
                {(i) => (
                    <div key={i} className={cn("flex flex-col gap-[3px] py-[9px]", ROW_BORDER)}>
                        <span className="flex items-baseline gap-2">
                            <SkeletonText className="flex-1 text-[13px]" bar={i % 3 === 0 ? "w-3/4" : "w-1/2"} />
                            <SkeletonText className={MONO_FAINT} bar="w-[18px]" />
                        </span>
                        <SkeletonText className={MONO_META} bar="w-[150px]" />
                    </div>
                )}
            </SkeletonRows>
        </>
    );
}

function SkeletonText({ className, bar }: { className: string; bar: string }) {
    return (
        <span className={cn("relative block", className)}>
            {" "}
            <Skeleton className={cn("absolute inset-y-[3px] left-0", bar)} />
        </span>
    );
}

function HistorySearch({
    inputRef,
    query,
    setQuery,
}: {
    inputRef: React.RefObject<HTMLInputElement>;
    query: string;
    setQuery: (q: string) => void;
}) {
    return (
        <label className={SEARCH_BOX}>
            <Search size={13} aria-hidden className="flex-none text-muted" />
            <input
                ref={inputRef}
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                aria-label="Search this project's history"
                placeholder="Search this project's history"
                className="min-w-0 flex-1 border-0 bg-transparent text-[12.5px] text-primary outline-none placeholder:text-muted"
            />
            <span className="rounded-[4px] border border-edge-mid px-[5px] font-mono text-[10.5px] text-ink-faint">
                /
            </span>
        </label>
    );
}

function HistoryRow({
    entry,
    now,
    open,
    onToggle,
    openSession,
    openRun,
}: {
    entry: HistoryEntry;
    now: number;
    // a conductor entry's fold
    open: boolean;
    onToggle: () => void;
    openSession: (s: LiveSession) => void;
    openRun: (runId: string) => void;
}) {
    if (entry.kind === "run") {
        return <RunRow run={entry.run} now={now} nested={false} onOpen={() => openRun(entry.run.runId)} />;
    }
    if (entry.kind === "conductor") {
        return (
            <ConductorRows
                entry={entry}
                now={now}
                open={open}
                onToggle={onToggle}
                openSession={openSession}
                openRun={openRun}
            />
        );
    }
    const s = entry.session;
    const rt = runtimeMeta(s.runtime);
    return (
        <>
            <button
                type="button"
                data-history-session={sessionKey(s)}
                onClick={() => openSession(s)}
                className={cn(
                    "flex w-full cursor-pointer flex-col gap-[3px] py-[9px] text-left hover:bg-surface-hover",
                    ROW_BORDER
                )}
            >
                <span className="flex w-full items-baseline gap-2">
                    <span className="min-w-0 flex-1 truncate text-[13px] text-primary">{sessionTitle(s)}</span>
                    <span className={MONO_FAINT}>{formatAgeShort(now - s.lastactivets)}</span>
                </span>
                <span className={cn("flex items-center gap-1.5", MONO_META)}>
                    <span aria-hidden className={cn("h-1.5 w-1.5 flex-none rounded-[2px] bg-current", rt.text)} />
                    {sessionLine(s)}
                </span>
            </button>
            {/* a session's runs showing up while the list is up (the archive's session data changing under it) open
                under it rather than shoving the rows below down in one frame; a retried runs read remounts the list
                through its skeleton, and nothing re-reads runs when one starts */}
            <PaneReveal open={entry.runs.length > 0} className="flex-none">
                {entry.runs.map((r) => (
                    <RunRow key={r.key} run={r} now={now} nested onOpen={() => openRun(r.runId)} />
                ))}
            </PaneReveal>
        </>
    );
}

const counted = (n: number, noun: string) => (n > 0 ? `${n} ${noun}${n === 1 ? "" : "s"}` : "");

// what a conductor entry folds, by kind: "2 sessions · 1 run · 3 workers"
function foldLabel(children: HistoryChild[]): string {
    const n = (pick: (c: HistoryChild) => boolean) => children.filter(pick).length;
    return [
        counted(
            n((c) => c.kind === "session" && !c.worker),
            "session"
        ),
        counted(
            n((c) => c.kind === "run"),
            "run"
        ),
        counted(
            n((c) => c.kind === "session" && c.worker),
            "worker"
        ),
    ]
        .filter(Boolean)
        .join(" · ");
}

// an autonomous initiative's conductor entry: its title and chunks, then, opened, its conductor sessions, the workers
// they started and the runs it stamped, newest first
function ConductorRows({
    entry,
    now,
    open,
    onToggle,
    openSession,
    openRun,
}: {
    entry: Extract<HistoryEntry, { kind: "conductor" }>;
    now: number;
    open: boolean;
    onToggle: () => void;
    openSession: (s: LiveSession) => void;
    openRun: (runId: string) => void;
}) {
    return (
        <>
            <div
                data-history-conductor={entry.effortOid}
                onClick={onToggle}
                className={cn(
                    "flex w-full cursor-pointer items-start gap-2.5 py-[9px] hover:bg-surface-hover",
                    ROW_BORDER
                )}
            >
                <Compass size={14} aria-hidden className="mt-[2px] flex-none text-accent-soft" />
                <span className="flex min-w-0 flex-1 flex-col gap-[3px]">
                    <span className="flex w-full items-baseline gap-2">
                        <span className="min-w-0 flex-1 truncate text-[13px] font-semibold text-primary">
                            {entry.title}
                        </span>
                        <span className={MONO_FAINT}>{formatAgeShort(now - entry.ts)}</span>
                    </span>
                    <span className={cn("flex items-center gap-1.5", MONO_META)}>
                        <span>
                            <span className="text-accent-soft">conductor</span>
                            {entry.chunks ? ` · ${entry.chunks}` : null}
                        </span>
                        <FoldChip
                            label={foldLabel(entry.children)}
                            open={open}
                            onToggle={onToggle}
                            ariaShow="Show the initiative's sessions, runs and workers"
                            ariaHide="Hide the initiative's sessions, runs and workers"
                            turn
                        />
                    </span>
                </span>
            </div>
            <PaneReveal open={open} className="flex-none">
                {entry.children.map((c) =>
                    c.kind === "run" ? (
                        <RunRow key={c.key} run={c.run} now={now} nested onOpen={() => openRun(c.run.runId)} />
                    ) : (
                        <ChildSessionRow key={c.key} child={c} now={now} onOpen={() => openSession(c.session)} />
                    )
                )}
            </PaneReveal>
        </>
    );
}

// a conductor session or a worker under its initiative's entry; a conductor session's prompt only repeats the entry's
// title, so it reads as what it is
function ChildSessionRow({
    child,
    now,
    onOpen,
}: {
    child: Extract<HistoryChild, { kind: "session" }>;
    now: number;
    onOpen: () => void;
}) {
    const s = child.session;
    const rt = runtimeMeta(s.runtime);
    return (
        <button
            type="button"
            data-history-session={sessionKey(s)}
            data-history-nested=""
            onClick={onOpen}
            className={cn(
                "flex w-full cursor-pointer items-center gap-2.5 py-[7px] pl-[15px] text-left hover:bg-surface-hover",
                ROW_BORDER
            )}
        >
            <span
                aria-hidden
                className="-mt-3.5 h-[18px] w-[9px] flex-none rounded-bl-[4px] border-b border-l border-edge-strong"
            />
            <span aria-hidden className={cn("h-1.5 w-1.5 flex-none rounded-[2px] bg-current", rt.text)} />
            <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                <span className="truncate text-[12.5px] text-secondary">
                    {child.worker ? sessionTitle(s) : "Conductor session"}
                </span>
                <span className={MONO_META}>
                    {child.worker ? <span className="text-secondary">worker · </span> : null}
                    {sessionLine(s)}
                </span>
            </span>
            <span className={MONO_FAINT}>{formatAgeShort(now - s.lastactivets)}</span>
        </button>
    );
}

function RunRow({
    run,
    now,
    nested,
    onOpen,
}: {
    run: HistoryRunItem;
    now: number;
    nested: boolean;
    onOpen: () => void;
}) {
    return (
        <button
            type="button"
            data-history-run={run.runId}
            data-history-nested={nested ? "" : undefined}
            onClick={onOpen}
            className={cn(
                "flex w-full cursor-pointer items-center gap-2.5 py-[7px] text-left hover:bg-surface-hover",
                ROW_BORDER,
                nested && "pl-[15px]"
            )}
        >
            {nested ? (
                <span
                    aria-hidden
                    className="-mt-3.5 h-[18px] w-[9px] flex-none rounded-bl-[4px] border-b border-l border-edge-strong"
                />
            ) : null}
            <span aria-hidden className={cn("h-[7px] w-[7px] flex-none rotate-45 rounded-[1px]", DIAMOND[run.tone])} />
            <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                <span className="truncate text-[12.5px] text-secondary">{run.title}</span>
                <span className={MONO_META}>
                    <span className="text-accent-soft">run</span>
                    {" · "}
                    <span data-history-run-word className={run.warn ? undefined : WORD_TEXT[run.tone]}>
                        {run.word}
                    </span>
                    {run.count ? ` · ${run.count}` : null}
                    {run.warn ? <span className="text-error">{` · ${run.warn}`}</span> : null}
                </span>
            </span>
            <span className={MONO_FAINT}>{formatAgeShort(now - run.ts)}</span>
        </button>
    );
}
