// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0
//
// Initiatives: one row per initiative, the open one revealing its plan inline (with the rename field in
// its title), plus the chunk sidebar that the plan's selected chunk opens beside the regions.

import { useChangeFlash } from "@/app/element/motionhooks";
import { cardVariants, changeFlashClass, MOTION, paneReveal } from "@/app/element/motiontokens";
import { getSettingsKeyAtom } from "@/app/store/global";
import type { AgentsViewModel } from "@/app/view/agents/agents";
import { cn, fireAndForget } from "@/util/util";
import { useAtomValue } from "jotai";
import { ChevronDown, ChevronRight, Pause } from "lucide-react";
import { AnimatePresence, motion, type Variants } from "motion/react";
import type { ReactNode } from "react";
import type { AutonomyFace } from "./autonomymodel";
import type { RunMutation } from "./briefmutations";
import { couldNotRead, filterSlot, keyOf, LegMissing, MoreControl, NoMatch, Region, REGIONS } from "./briefprimitives";
import type { BriefLine, LineTarget } from "./briefrows";
import { CURSOR_RING, cursorAttrs, LINK_BTN, MONO_FAINT, SMALL_BTN, TONE_TEXT } from "./briefstyle";
import { briefUndo, noteKey } from "./briefundo";
import { ChunkSidebar } from "./chunksidebar";
import type { FeedEntry } from "./effortfeed";
import { appendChunkNote, editNote, effortDetailAtom, removeNote, type ChunkRowModel } from "./effortstore";
import type { InitiativeResume } from "./initiativework";
import { isFlatPlan, type DetailRow, type TrackerRow } from "./inlinetracker";
import { InitiativeDetail, type TrackerEdits } from "./inlinetrackerview";
import { ticketUrl } from "./jiraticket";
import { openOrPeek, openOrPeekAddress } from "./openref";
import { ProgressBar } from "./progressbar";
import { TicketBar, TicketKeyLink } from "./ticketbarview";

// The plan reveal clips only while its height animates: left clipped, it cut off the chunk and stage menus
// that drop below the card's edge.
const planReveal: Variants = {
    initial: { ...(paneReveal.initial as object), overflow: "hidden" },
    animate: { ...(paneReveal.animate as object), transitionEnd: { overflow: "visible" } },
    exit: { ...(paneReveal.exit as object), overflow: "hidden" },
};

// the conductor's latest move as the row reads it, which the opened plan's band repeats
const conductorMove = (l: BriefLine) =>
    l.autonomy?.who === "conductor" ? { text: l.autonomy.text, when: l.autonomy.when } : undefined;

export type RenameField = {
    title: string;
    onChange: (title: string) => void;
    onCommit: () => void;
    onCancel: () => void;
};

export function InitiativesRegion({
    model,
    lines,
    empty,
    missing,
    meta,
    only,
    onOnly,
    projects,
    filtering,
    entering,
    fresh,
    cursor,
    openInitiative,
    rename,
    resumeOf,
    onWork,
    onRunAutonomously,
    onContextMenu,
    onOpen,
    edits,
    detail,
    onSelectChunk,
    onToggleStage,
    mutateError,
    loadError,
    onRetryLoad,
    sidebarOpen,
    more,
    expanded,
    onToggleMore,
    archived,
    showArchived,
    onToggleArchived,
}: {
    model: AgentsViewModel;
    lines: BriefLine[];
    empty: boolean;
    // the snapshot could not read the efforts leg, so the absence of an initiative proves nothing
    missing: boolean;
    // what is not moving: paused and quiet counts (initiativesMeta)
    meta: string;
    only: boolean;
    onOnly: () => void;
    // the project filter; options holds every project an initiative names, picked null for all
    projects: {
        options: string[];
        // each chip's count label (projectCountLabels)
        labels: { all: string; byProject: Map<string, string> };
        picked: string | null;
        onPick: (p: string | null) => void;
    };
    filtering: boolean;
    entering: Set<string>;
    fresh: Set<string>;
    cursor: string | undefined;
    openInitiative: string | null;
    // the open row's title field while it is being renamed
    rename: RenameField | null;
    resumeOf: (l: BriefLine) => InitiativeResume | undefined;
    onWork: (l: BriefLine) => void;
    // a live initiative outside the conductor's mode offers it (startAutonomy)
    onRunAutonomously: (l: BriefLine) => void;
    onContextMenu: (l: BriefLine, ev: React.MouseEvent) => void;
    onOpen: (l: BriefLine) => void;
    edits: TrackerEdits | null;
    detail: DetailRow[];
    onSelectChunk: (id: string) => void;
    onToggleStage: (id: string, open: boolean) => void;
    mutateError: string | null;
    // the open initiative's plan failed to load: drawn with a Retry in place of the loading line
    loadError: string | null;
    onRetryLoad: () => void;
    // the sidebar shows the mutate error itself while it is open
    sidebarOpen: boolean;
    more: number;
    expanded: boolean;
    onToggleMore: () => void;
    archived: number;
    showArchived: boolean;
    onToggleArchived: () => void;
}) {
    const project = projects.picked;
    return (
        <Region
            id="initiatives"
            count={lines.length}
            empty={empty}
            absent={missing ? couldNotRead("initiatives") : undefined}
            gap="gap-[9px]"
            meta={meta}
            only={only}
            onOnly={onOnly}
            filter={
                projects.options.length > 1
                    ? filterSlot({
                          label: "Show initiatives of project",
                          noun: "project",
                          tag: "data-jarvis-initiative-project",
                          options: [
                              { value: null, label: "all", count: projects.labels.all },
                              ...projects.options.map((p) => ({
                                  value: p,
                                  label: p || "no project",
                                  count: projects.labels.byProject.get(p),
                              })),
                          ],
                          value: project,
                          onChange: projects.onPick,
                      })
                    : undefined
            }
        >
            <div className="flex flex-col">
                {missing ? <LegMissing what="initiatives" /> : null}
                {lines.length === 0 ? (
                    filtering || project != null ? (
                        <NoMatch />
                    ) : missing ? null : (
                        <span className="px-[11px] py-[7px] text-[12.5px] text-ink-mid">
                            {REGIONS.initiatives.absent}
                        </span>
                    )
                ) : null}
                <AnimatePresence initial={false}>
                    {lines.map((l) => (
                        <motion.div
                            key={l.id}
                            // position, not full layout: the pane below owns its own height
                            // animation, and a size-animating parent would re-project that
                            // growth as a scale — stretching the rows it just revealed.
                            layout="position"
                            variants={cardVariants}
                            initial={entering.has(keyOf(l)) ? "initial" : false}
                            animate="animate"
                            exit="exit"
                            transition={{
                                duration: MOTION.durMacro,
                                ease: MOTION.easeFluid,
                            }}
                            // each row's layout transform is its own stacking context, so a
                            // plan menu hanging past the card would paint under the rows
                            // after it; the open card is lifted above them
                            className={l.id === openInitiative ? "relative z-10" : undefined}
                        >
                            <InitiativeRow
                                line={l}
                                focused={cursor === l.id}
                                fresh={fresh.has(keyOf(l))}
                                expanded={l.id === openInitiative}
                                resume={resumeOf(l)}
                                onWork={() => onWork(l)}
                                onRunAutonomously={resumeOf(l) != null ? () => onRunAutonomously(l) : undefined}
                                onContextMenu={(ev) => onContextMenu(l, ev)}
                                onOpen={() => onOpen(l)}
                                titleSlot={
                                    l.id === openInitiative && rename != null ? (
                                        <input
                                            autoFocus
                                            data-jarvis-rename-input
                                            value={rename.title}
                                            onChange={(e) => rename.onChange(e.target.value)}
                                            onBlur={rename.onCommit}
                                            onKeyDown={(e) => {
                                                if (e.key === "Enter") {
                                                    e.currentTarget.blur();
                                                } else if (e.key === "Escape") {
                                                    e.stopPropagation();
                                                    rename.onCancel();
                                                }
                                            }}
                                            onClick={(e) => e.stopPropagation()}
                                            className="min-w-0 flex-1 rounded-[6px] border border-accent/60 bg-background px-[7px] py-0.5 text-[13px] text-ink-hi outline-none"
                                        />
                                    ) : undefined
                                }
                            />
                            {/* the plan reveal: height+opacity on the macro duration, and NOT a
                                                            layout node, so the reveal and the list's reflow don't fight. */}
                            <AnimatePresence initial={false}>
                                {l.id === openInitiative ? (
                                    <motion.div
                                        key="detail"
                                        variants={planReveal}
                                        initial="initial"
                                        animate="animate"
                                        exit="exit"
                                    >
                                        {edits != null ? (
                                            <>
                                                {l.target != null && "oref" in l.target ? (
                                                    <TicketBar oref={l.target.oref} />
                                                ) : null}
                                                <InitiativeDetail
                                                    model={model}
                                                    latest={conductorMove(l)}
                                                    rows={detail}
                                                    cursor={cursor}
                                                    edits={edits}
                                                    onSelectChunk={onSelectChunk}
                                                    onToggleStage={onToggleStage}
                                                />
                                            </>
                                        ) : loadError != null ? (
                                            <p
                                                data-jarvis-initiative-detail="error"
                                                className="flex items-baseline gap-2 px-3 py-2 text-[12px] text-error"
                                            >
                                                <span className="min-w-0">
                                                    Couldn't load this initiative's plan: {loadError}
                                                </span>
                                                <button
                                                    type="button"
                                                    data-jarvis-plan-retry
                                                    onClick={onRetryLoad}
                                                    className={LINK_BTN}
                                                >
                                                    Retry
                                                </button>
                                            </p>
                                        ) : (
                                            <p
                                                data-jarvis-initiative-detail="loading"
                                                className="px-3 py-2 text-[12px] text-muted"
                                            >
                                                {detail[0]?.kind === "pending" ? detail[0].message : ""}
                                            </p>
                                        )}
                                        {mutateError != null && !sidebarOpen ? (
                                            <p className="px-3 pb-2 text-[11px] text-error">{mutateError}</p>
                                        ) : null}
                                    </motion.div>
                                ) : null}
                            </AnimatePresence>
                        </motion.div>
                    ))}
                </AnimatePresence>
                <MoreControl n={more} expanded={expanded} onToggle={onToggleMore} />
                {archived > 0 ? (
                    <button
                        type="button"
                        data-jarvis-brief-archived={showArchived ? "hide" : "show"}
                        onClick={onToggleArchived}
                        className={cn(LINK_BTN, "mt-1")}
                    >
                        {showArchived ? "Hide archived" : `Show ${archived} archived`}
                    </button>
                ) : null}
            </div>
        </Region>
    );
}

export function BriefChunkPane({
    model,
    initiative,
    selectedChunk,
    planChunks,
    feed,
    readingNote,
    setReadingNote,
    error,
    onPrev,
    onNext,
    onClose,
    openLine,
    runMutation,
    edits,
}: {
    model: AgentsViewModel;
    initiative: string;
    // the selected chunk of the open initiative's plan, null with no sidebar
    selectedChunk: Extract<TrackerRow, { kind: "chunk" }> | null;
    planChunks: ChunkRowModel[];
    feed: FeedEntry[];
    readingNote: Set<string>;
    setReadingNote: (update: Set<string> | ((cur: Set<string>) => Set<string>)) => void;
    error: string | null;
    onPrev: (() => void) | null;
    onNext: (() => void) | null;
    onClose: () => void;
    openLine: (target: LineTarget, e?: React.MouseEvent) => void;
    runMutation: RunMutation;
    edits: TrackerEdits | null;
}) {
    const efforts = useAtomValue(effortDetailAtom);
    const site = useAtomValue(getSettingsKeyAtom("jira:site"));
    const key = (selectedChunk != null ? efforts.get(selectedChunk.oref)?.ticket : undefined)?.trim() ?? "";
    const ticket = key !== "" ? { key, url: ticketUrl(site, key) } : null;
    return (
        <AnimatePresence initial={false}>
            {selectedChunk != null ? (
                <ChunkSidebar
                    key="chunk-sidebar"
                    model={model}
                    chunkId={selectedChunk.id}
                    initiative={initiative}
                    label={selectedChunk.row.label}
                    stage={selectedChunk.row.stage}
                    flat={isFlatPlan(planChunks)}
                    status={selectedChunk.row.status}
                    position={{
                        n: planChunks.findIndex((c) => c.label === selectedChunk.row.label) + 1,
                        total: planChunks.length,
                    }}
                    feed={feed}
                    expanded={readingNote}
                    now={Date.now()}
                    handle={`wsh effort chunk note ${selectedChunk.oref.replace(/^effort:/, "")} "${selectedChunk.row.label}" --note ""`}
                    ticket={ticket}
                    error={error}
                    onPrev={onPrev}
                    onNext={onNext}
                    onToggle={(key) =>
                        setReadingNote((cur) => {
                            const next = new Set(cur);
                            if (!next.delete(key)) {
                                next.add(key);
                            }
                            return next;
                        })
                    }
                    onClose={onClose}
                    onActivity={(e) => openLine({ oref: selectedChunk.oref }, e)}
                    onAddNote={(text) =>
                        runMutation(() => appendChunkNote(selectedChunk.oref, selectedChunk.row.label, text))
                    }
                    onSetStatus={(status) => edits?.onSetStatus(selectedChunk.row.label, status)}
                    onEditNote={(entry, text) =>
                        entry.noteAt != null &&
                        runMutation(() => editNote(selectedChunk.oref, entry.chunk, entry.noteAt!, entry.ts, text))
                    }
                    onDeleteNote={(entry) => {
                        if (entry.noteAt == null) {
                            return;
                        }
                        const note = { at: entry.noteAt, ts: entry.ts, text: entry.text };
                        setReadingNote(new Set());
                        briefUndo.schedule([noteKey(selectedChunk.oref, entry.chunk, entry.ts)], "Note deleted", () =>
                            removeNote(selectedChunk.oref, planChunks, entry.chunk, note)
                        );
                    }}
                    onOpenSession={(c, e) =>
                        fireAndForget(() =>
                            c.sessionTab !== ""
                                ? openOrPeek(model, { kind: "agent", tabId: c.sessionTab }, e)
                                : openOrPeekAddress(model, "run:" + c.runOid, e)
                        )
                    }
                />
            ) : null}
        </AnimatePresence>
    );
}

// Work on / Go to it. In flow at a fixed width and shown by opacity, so the row never reflows under the
// cursor, and a hidden button can still be tabbed to.
function WorkOnButton({ resume, focused, onWork }: { resume: InitiativeResume; focused: boolean; onWork: () => void }) {
    const go = resume.kind === "go";
    return (
        <button
            type="button"
            data-jarvis-work-on={resume.kind}
            title={go ? "Go to the agent open on this initiative (w)" : "Work on this in a new agent (w)"}
            onClick={(e) => {
                e.stopPropagation();
                onWork();
            }}
            className={cn(
                "flex w-[84px] flex-none cursor-pointer items-center justify-center gap-1.5 rounded-[6px] border py-[3px] font-mono text-[10.5px] font-semibold opacity-0 group-hover:opacity-100 focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent",
                go
                    ? "border-success/45 bg-success/12 text-success"
                    : "border-accent/45 bg-accentbg text-accent-soft hover:text-accent-50",
                focused && "opacity-100"
            )}
        >
            {go ? "Go to it" : "Work on"}
            <span className="rounded-[4px] border border-current/35 px-1 text-[10.5px] leading-[15px]">w</span>
        </button>
    );
}

// Run autonomously's column: every live row holds it, so the meta and state columns line up row to row
const RUN_AUTO_SLOT = "w-[124px] flex-none";

// Run autonomously, on a row the conductor does not drive. Shown like Work on: by hover or the cursor.
function RunAutonomouslyButton({ focused, onRun }: { focused: boolean; onRun: () => void }) {
    return (
        <button
            type="button"
            data-jarvis-run-autonomously
            title="Start a kickoff; then the conductor works it alone"
            onClick={(e) => {
                e.stopPropagation();
                onRun();
            }}
            className={cn(
                SMALL_BTN,
                RUN_AUTO_SLOT,
                "whitespace-nowrap font-mono opacity-0 group-hover:opacity-100 focus-visible:opacity-100",
                focused && "opacity-100"
            )}
        >
            Run autonomously
        </button>
    );
}

// the state word of an initiative the conductor drives: a live dot while it works, pause bars while it waits
function AutonomyMark({ mark }: { mark: AutonomyFace["mark"] }) {
    if (mark === "live") {
        return <span className="h-1.5 w-1.5 flex-none rounded-full bg-accent ring-[3px] ring-accent/20" />;
    }
    if (mark === "paused") {
        return <Pause size={9} aria-hidden className="flex-none" />;
    }
    return null;
}

// the line under an autonomous initiative's title: the conductor's latest move, or who paused it and when
function AutonomyLine({ face }: { face: AutonomyFace }) {
    return (
        <div
            data-jarvis-autonomy-line
            className={cn("flex min-w-0 items-baseline gap-2 pl-[105px] pr-[110px]", MONO_FAINT)}
        >
            <span className={cn("flex-none", face.who === "conductor" ? "text-accent-soft" : "text-ink-mid")}>
                {face.who}
            </span>
            {face.when !== "" ? <span className="flex-none text-ink-mid">{face.when}</span> : null}
            <span title={face.text} className="min-w-0 truncate">
                {face.text}
            </span>
        </div>
    );
}

export function InitiativeRow({
    line,
    focused,
    fresh,
    expanded,
    titleSlot,
    resume,
    onOpen,
    onWork,
    onRunAutonomously,
    onContextMenu,
}: {
    line: BriefLine;
    focused: boolean;
    fresh: boolean;
    expanded: boolean;
    // the rename input replaces the title in place, keeping the progress, meta and state columns
    titleSlot?: ReactNode;
    // where the initiative was left and what Work on does; absent on an archived initiative
    resume?: InitiativeResume;
    onOpen: () => void;
    onWork?: () => void;
    // offered on a live initiative the conductor does not drive
    onRunAutonomously?: () => void;
    onContextMenu?: (e: React.MouseEvent) => void;
}) {
    const p = line.progress ?? { done: 0, total: 0, pct: 0 };
    const site = useAtomValue(getSettingsKeyAtom("jira:site"));
    const ticket = line.ticket ?? "";
    const auto = line.autonomy;
    // the conductor moving the initiative to another state washes the word once
    const stateFlash = useChangeFlash(auto?.state);
    return (
        <div
            role="button"
            tabIndex={-1}
            aria-expanded={expanded}
            aria-label={expanded ? `Collapse ${line.title}` : `Open ${line.title}`}
            data-jarvis-brief-row="initiative"
            {...cursorAttrs(focused)}
            onClick={onOpen}
            onContextMenu={onContextMenu}
            className={cn(
                "group relative flex cursor-pointer flex-col gap-[3px] border px-[11px] py-[7px]",
                expanded
                    ? "rounded-t-[10px] border-border bg-surface-selected"
                    : "rounded-[9px] border-transparent border-b-edge-faint hover:bg-surface-hover",
                focused && CURSOR_RING,
                fresh && "fresh-mark"
            )}
        >
            <div className="flex min-w-0 items-center gap-[13px]">
                <span className="flex w-[92px] flex-none items-center gap-[7px]">
                    <ProgressBar
                        pct={p.pct}
                        tone={line.stateTone === "asking" ? "asking" : "success"}
                        className="h-1 min-w-0 flex-1 rounded-[2px]"
                    />
                    <span className="flex-none font-mono text-[10.5px] text-ink-mid">
                        {p.done}/{p.total}
                    </span>
                </span>
                {titleSlot ?? (
                    <span
                        title={line.note ? `${line.title} — ${line.note}` : line.title}
                        className="min-w-0 flex-1 truncate text-[13px] text-ink-hi"
                    >
                        {line.title}
                        {line.note ? <span className="text-ink-mid"> — {line.note}</span> : null}
                    </span>
                )}
                <span
                    data-jarvis-brief-meta
                    className="w-[190px] flex-none truncate text-right font-mono text-[11px] text-ink-mid"
                >
                    {ticket !== "" && line.meta.startsWith(ticket) ? (
                        <>
                            <TicketKeyLink ticketKey={ticket} url={ticketUrl(site, ticket)} />
                            {line.meta.slice(ticket.length)}
                        </>
                    ) : (
                        line.meta
                    )}
                </span>
                <span
                    data-jarvis-initiative-state={auto != null ? auto.state : undefined}
                    className={cn(
                        "flex w-[76px] flex-none items-center justify-end gap-1.5 truncate text-right font-mono text-[11px] font-semibold",
                        TONE_TEXT[line.stateTone],
                        stateFlash && changeFlashClass
                    )}
                >
                    {auto != null ? <AutonomyMark mark={auto.mark} /> : null}
                    {line.state}
                </span>
                {auto == null && onRunAutonomously != null ? (
                    <RunAutonomouslyButton focused={focused} onRun={onRunAutonomously} />
                ) : null}
                {auto != null ? (
                    // the conductor works it, so there is nothing to start or Work on; the columns keep their width
                    <>
                        <span className={RUN_AUTO_SLOT} />
                        <span className="w-[84px] flex-none" />
                    </>
                ) : resume != null && onWork != null ? (
                    <WorkOnButton resume={resume} focused={focused} onWork={onWork} />
                ) : null}
                {expanded ? (
                    <ChevronDown size={12} aria-hidden className="flex-none text-muted" />
                ) : (
                    <ChevronRight size={12} aria-hidden className="flex-none text-muted" />
                )}
            </div>
            {auto != null ? (
                <AutonomyLine face={auto} />
            ) : resume != null ? (
                // lined up under the title, past the progress column
                <div className={cn("flex min-w-0 items-baseline gap-2 pl-[105px] pr-[110px]", MONO_FAINT)}>
                    <span
                        className={cn(
                            "flex flex-none items-center gap-[5px]",
                            resume.kind === "go" ? "text-success" : "text-ink-mid"
                        )}
                    >
                        <span
                            className={cn(
                                "h-1.5 w-1.5 rounded-full",
                                resume.kind === "go" ? "bg-success" : "bg-ink-faint"
                            )}
                        />
                        {resume.status}
                    </span>
                    {resume.kind === "work" && resume.when !== "" ? (
                        <>
                            <span className="flex-none text-ink-mid">{resume.when}</span>
                            <span title={resume.note} className="min-w-0 truncate">
                                {resume.note}
                            </span>
                        </>
                    ) : null}
                </div>
            ) : null}
        </div>
    );
}
