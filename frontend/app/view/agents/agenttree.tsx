// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

import { ctrlHeldAtom } from "@/app/cockpit/ctrlheld";
import { fmtAge } from "@/app/cockpit/resmon";
import { resmonSnapshotAtom } from "@/app/cockpit/resmonstore";
import { useSettle } from "@/app/element/motionhooks";
import {
    cardVariants,
    composerReveal,
    computeEntrances,
    initialEntranceState,
    morphTransition,
    turnTransition,
} from "@/app/element/motiontokens";
import { globalStore } from "@/app/store/jotaiStore";
import { ContextMenuModel } from "@/app/store/contextmenu";
import { openTarget, peekTarget } from "@/app/view/jarvis/openref";
import { petCornerAtom } from "@/app/view/jarvis/petstore";
import { AVATAR_SURFACE_REACH_PX } from "@/app/view/jarvis/petview";
import { cn, fireAndForget, jsonDeepEqual } from "@/util/util";
import { useAtomValue } from "jotai";
import { atomFamily, selectAtom } from "jotai/utils";
import {
    ArrowRight,
    ArrowUpRight,
    Check,
    ChevronDown,
    ChevronRight,
    Compass,
    Copy,
    CopyPlus,
    ExternalLink,
    Pencil,
    Pin,
    PinOff,
    Plus,
    Radio,
    SquareTerminal,
    Terminal,
    Workflow,
    X,
} from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { agentBranchesAtom, loadAgentBranch } from "./agentbranchstore";
import { resumeRecentSession } from "./agentlaunchhero";
import { confirmCloseRun, confirmCloseSession } from "./agentactions";
import { showPane, usePaneShown } from "./agentpanes";
import type { AgentsViewModel } from "./agents";
import { stoppedView } from "./agentstateview";
import {
    doneFoldLabel,
    foldableJobs,
    placeJobs,
    rowFocusKey,
    runRowLine,
    stageRowAge,
    stageSubline,
    stageVerdictText,
    treeAgentCount,
    withJobRows,
    workerRowTone,
    type RunRowLine,
    type StageOutcome,
} from "./agenttreemodel";
import {
    brainstormAsks,
    treeLine,
    type BrainstormFile,
    type BrainstormWait,
    type BuilderCheckRecord,
} from "./brainstormmodel";
import { runStepView, runTreeText } from "./brainstormrunmodel";
import { brainstormAtom, brainstormWaitOf, shownBrainstormFile } from "./brainstormstore";
import { isUnseen } from "./canvasmodel";
import { canvasStateAtom } from "./canvasstore";
import { nextSnap, type AgentSnap } from "./cockpitevents";
import { needsYouAtomFor, runWaitAtom } from "./cockpitsessionstore";
import { plural } from "./cockpitsurfacemodel";
import { CommitTick, useCommitMark } from "./committick";
import { conductorFoldLabel, ConductorLine, ConductorWord } from "./conductorrow";
import { conductorRow } from "./conductorrowmodel";
import { conductorsAtom } from "./conductorstore";
import { JobRow } from "./jobrow";
import { conductorTabsByEffort, parkedOn } from "./jobsmodel";
import { jobsAtom, jobsFoldedAtom, toggleJobsFolded } from "./jobsstore";
import { loadRecentSessions, recentSessionsAtom } from "./recentsessionsstore";
import { renamingRowAtom } from "./rowrenameatom";
import { RuntimeMark } from "./runtimemark";
import { terminalStatus } from "./terminalstatus";
import { duplicateSession, renameSession, sessionCustomLabel, togglePin } from "./session-models/sessionsidebarmodel";
import { isTranscriptPinned, setTranscriptPinned } from "./sessionsarchivestore";
import { agentRunDone, displayAgeMs, formatAgeShort, type AgentVM } from "./agentsviewmodel";
import { docReviewAtom, parseDocReview } from "./docreview";
import type { FinalTone } from "./finalstage";
import { useFinalStageView } from "./finalstageviews";
import { LEAD_MARK_CLASS, leadMark } from "./leadcardmodel";
import {
    isEndedWorkerId,
    leadAgentOf,
    leadDisplayName,
    runAgentsOf,
    stageLabel,
    taskElapsed,
    taskStateLabel,
    unmetDeps,
    workerAsk,
    workerSubtext,
    type RunInfo,
} from "./runlineage";
import { planReviewLensTitle } from "./runtimeline";
import {
    toggleConductorCollapsed,
    toggleConductorLandedOpen,
    toggleRunCollapsed,
    toggleRunDoneOpen,
    toggleRunQueuedOpen,
    toggleTaskExtrasOpen,
    useRunDigests,
    useRunInfo,
} from "./runlineagestore";
import { openRunBeside, openRunDag } from "./runrailsections";
import { openBeside } from "./workspacestore";
import type { StoppedAgent } from "./runstopped";
import { RunWayBack } from "./runwayback";
import { useOwnRun, useStanding, type OwnRun } from "./sessionfacts";
import { FINAL_FILL, finalSlot, SEG_FILL, taskStrip, treeStripLabel } from "./runstrip";
import {
    getSubagentExpandAtom,
    toggleSubagentExpand,
} from "./session-models/agentstatusstore";
import {
    labelChanged,
    subagentExpanded,
    visibleSubagents,
    type SubagentState,
} from "./session-models/sessionviewmodel";
import { eventTimeSecs } from "./sessionstime";
import {
    isStandingBy,
    monitorExpiresAt,
    monitorSubline,
    monitorTimeLeft,
    shellTaskRowsShown,
    shellTasksLabel,
    shellTasksNoun,
    type ShellTask,
} from "./shelltasks";
import { ShellTaskPeek } from "./shelltaskpeek";
import {
    killShellTask,
    shellReadAtByIdAtom,
    shellReadPending,
    shellTaskPeekAtom,
    shellTasksByIdAtom,
} from "./shelltasksstore";
import { StatusDot } from "./statusdot";
import { taskEndWord } from "./statuswords";
import { focusSubagentAtom, openSubagent, subagentsByIdAtom } from "./subagentsstore";

const SUB_COLOR: Record<SubagentState, string> = {
    working: "var(--color-working)",
    success: "var(--color-success)",
    failure: "var(--color-error)",
    done: "var(--color-muted)",
    stopped: "var(--color-muted)",
};

function startRowRename(tabId: string): void {
    globalStore.set(renamingRowAtom, tabId);
}

// Scoped to one row on purpose: starting a rename on a second row has already moved the atom, and the
// first box unmounting must not then cancel the box that replaced it.
function endRowRename(tabId: string): void {
    if (globalStore.get(renamingRowAtom) === tabId) {
        globalStore.set(renamingRowAtom, null);
    }
}

// The inline rename editor, shared by both row kinds — a session is a tab either way, so both rename
// through the same `session:label` meta. Mounted in place of the row's name while renaming, which is
// why the seed is read on mount: this component's whole lifetime IS the edit.
function RenameBox({ tabId }: { tabId: string }) {
    const [initial] = useState(() => sessionCustomLabel(tabId));
    const [draft, setDraft] = useState(initial);
    // Enter and blur both mean commit and Escape means cancel, but removing a focused input also
    // fires blur — so without this latch, cancelling would immediately commit the draft it discarded.
    const settled = useRef(false);
    const finish = (save: boolean) => {
        if (settled.current) {
            return;
        }
        settled.current = true;
        if (save && labelChanged(draft, initial)) {
            renameSession(tabId, draft);
        }
        endRowRename(tabId);
    };
    // The row can vanish under an open box — its session closed, or the agent exited — and React does
    // not deliver blur to an unmounting input. Without this the atom would keep naming a dead tab and
    // the Escape guard in bindings.ts would go on yielding to a box nobody can see.
    useEffect(() => () => endRowRename(tabId), [tabId]);
    return (
        <input
            autoFocus
            value={draft}
            // the row itself is a click target (select/focus); a click meant for the caret is not one
            onClick={(e) => e.stopPropagation()}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
                if (e.key === "Enter") {
                    e.preventDefault();
                    finish(true);
                }
                if (e.key === "Escape") {
                    e.preventDefault();
                    finish(false);
                }
            }}
            onBlur={() => finish(true)}
            placeholder="Name this session"
            aria-label="Session name"
            className="w-full min-w-0 rounded-[5px] border border-accent bg-surface px-[5px] text-[13px] font-medium text-primary focus:outline-none"
        />
    );
}

const PULSE = "pulse-dot";

// Every row's leading mark sits in one column, so dots, icons and fold marks line up down the tree.
export function Slot({ children }: { children: React.ReactNode }) {
    return <span className="flex w-[14px] shrink-0 items-center justify-center">{children}</span>;
}

// A nested row's tree guides: one line per level above it, through that level's leading column. Agent-started
// workers nest with no depth limit, so the columns are computed rather than listed.
const ROW_PAD_PX = 11;
const LEVEL_PX = 17;
const GUIDE_PX = 18;

// the left padding that puts a row's leading column `depth` levels in
export function levelPad(depth: number): number {
    return ROW_PAD_PX + LEVEL_PX * depth;
}

export function Guides({ depth }: { depth: number }) {
    return (
        <>
            {Array.from({ length: depth }, (_, i) => (
                <span
                    key={i}
                    className="absolute inset-y-0 w-px bg-edge-strong"
                    style={{ left: GUIDE_PX + LEVEL_PX * i }}
                />
            ))}
        </>
    );
}

export function FoldChip({
    label,
    open,
    onToggle,
    ariaShow,
    ariaHide,
    turn,
}: {
    label: string;
    open: boolean;
    onToggle: () => void;
    ariaShow: string;
    ariaHide: string;
    turn?: boolean; // the chevron turns as it opens rather than swapping
}) {
    return (
        <button
            type="button"
            onClick={(e) => {
                e.stopPropagation();
                onToggle();
            }}
            aria-label={open ? ariaHide : ariaShow}
            aria-expanded={open}
            className="inline-flex h-[18px] flex-none items-center gap-[3px] rounded-[5px] border border-edge-mid bg-surface-hover pl-[3px] pr-[6px] font-mono text-[10.5px] font-semibold text-ink-mid hover:border-accent hover:text-accent-soft"
        >
            {turn ? (
                <ChevronRight
                    size={10}
                    aria-hidden
                    style={turnTransition}
                    className={cn("transition-transform motion-reduce:transition-none", open && "rotate-90")}
                />
            ) : open ? (
                <ChevronDown size={10} aria-hidden />
            ) : (
                <ChevronRight size={10} aria-hidden />
            )}
            {label}
        </button>
    );
}

// One click from anywhere on the surface to an agent's brainstorm or canvas, and closes it when that pane is the one
// showing. The click must not reach the row, which would only focus the agent in whatever mode it was left
function PaneTag({ model, id }: { model: AgentsViewModel; id: string }) {
    const canvas = useAtomValue(canvasStateAtom(id));
    const brainstorm = useAtomValue(brainstormAtom(id));
    const focused = useAtomValue(model.focusIdAtom) === id;
    const shown = usePaneShown(model, id);
    // the brainstorm's chip, in both views: in Terminal an agent with a brainstorm never shows its canvas (the
    // brainstorm pane opens its boards), and in Rendered its Canvas tab sits beside the Brainstorm tab the chip opens
    if (brainstorm != null) {
        const showing = focused && shown === "brainstorm";
        return (
            <PaneChip
                label="brainstorm"
                showing={showing}
                title={showing ? "Close the brainstorm" : "Show the brainstorm"}
                onClick={() => {
                    globalStore.set(model.focusIdAtom, id);
                    showPane(model, id, "brainstorm", !showing, Date.now());
                }}
            />
        );
    }
    if (canvas == null) {
        return null;
    }
    const showing = focused && shown === "canvas";
    return (
        <PaneChip
            label="canvas"
            showing={showing}
            title={showing ? "Close the canvas" : "Show the canvas"}
            onClick={() => {
                globalStore.set(model.focusIdAtom, id);
                showPane(model, id, "canvas", !showing, Date.now());
            }}
        >
            {isUnseen(canvas, shown === "canvas") ? (
                <span aria-label="updated since you last looked" className="h-[5px] w-[5px] rounded-full bg-accent" />
            ) : null}
        </PaneChip>
    );
}

function PaneChip({
    label,
    showing,
    title,
    onClick,
    children,
}: {
    label: string;
    showing: boolean;
    title: string;
    onClick: () => void;
    children?: React.ReactNode;
}) {
    return (
        <button
            type="button"
            aria-pressed={showing}
            onClick={(e) => {
                e.stopPropagation();
                onClick();
            }}
            title={title}
            className={cn(
                "flex flex-none cursor-pointer items-center gap-[4px] rounded-[5px] border px-[6px] py-[1px] font-mono text-[10.5px] font-semibold text-accent-soft",
                showing ? "border-accent bg-accentbg" : "border-edge-mid hover:border-edge-strong"
            )}
        >
            <span className="truncate">{label}</span>
            {children}
        </button>
    );
}

// replaces a row's branch text while the agent brainstorms (its brainstorm chip names it); a finished one links to
// the run it started, opened as the Run tab beside the agent's transcript, the click then reaching the row so the
// agent takes focus
function BrainstormTreeLine({
    model,
    agentId,
    f,
    wait,
}: {
    model: AgentsViewModel;
    agentId: string;
    f: BrainstormFile;
    wait: BrainstormWait | null;
}) {
    const info = useRunInfo(f.run);
    const view = f.run != null ? runStepView(f.run, info.run, info.loaded) : null;
    const line = treeLine(f, wait, view ? runTreeText(f.run!, view) : undefined);
    const done = line.runId != null;
    return (
        <span data-brainstorm-tree-line className="flex min-w-0 items-baseline text-[11.5px]">
            {done ? (
                <button
                    type="button"
                    onClick={(e) => {
                        if (!openRunBeside(model, agentId, line.runId!, e)) {
                            e.stopPropagation();
                        }
                    }}
                    title="Open the run"
                    className="min-w-0 cursor-pointer truncate text-left text-ink-mid hover:underline"
                >
                    {line.text}
                </button>
            ) : (
                <span className={cn("min-w-0 truncate", wait != null ? "text-warning" : "text-ink-mid")}>
                    {line.text}
                </span>
            )}
        </span>
    );
}

function AskingBadge({ n }: { n: number }) {
    return (
        <span className="whitespace-nowrap rounded-[5px] bg-askingbg px-[6px] py-[1px] font-mono text-[10.5px] font-semibold text-warning">
            {n} asking
        </span>
    );
}

function StoppedWord({ stopped }: { stopped: StoppedAgent }) {
    const { text, tone } = stoppedView(stopped);
    return (
        <span
            data-tree-run-stopped
            title={text}
            // shrinks only once the title, which has no width of its own, has given up all of its
            className={cn(
                "min-w-0 truncate font-mono text-[10.5px] font-semibold",
                tone === "warning" ? "text-warning" : "text-muted"
            )}
        >
            {text}
        </span>
    );
}

// The way back on a row, under its second line. The row has no room for Cancel run beside it, which the agent's header
// has, so a row offers that only when there is nothing to bring back.
function RowWayBack({ run }: { run: OwnRun }) {
    return (
        <div className="flex min-w-0 has-[[data-way-back]]:mt-[6px]">
            <RunWayBack {...run} cancel={run.stopped?.wayBack == null} />
        </div>
    );
}

// TaskStripBar is a run's per-task strip under its second line: a segment per task, or one bar for a long plan,
// then the final stage's slot once the stage has a row.
function TaskStripBar({ run }: { run: RunInfo }) {
    const strip = taskStrip(run.dag, run.digest);
    if (strip == null) {
        return null;
    }
    const slot = finalSlot(run.dag);
    return (
        <div role="img" aria-label={treeStripLabel(run.dag, run.digest)} className="mt-[6px] flex h-[3px] gap-[2px]">
            {strip.kind === "segments" ? (
                strip.states.map((st, i) => (
                    <span key={i} className={cn("min-w-[2px] flex-1 rounded-[1.5px]", SEG_FILL[st])} />
                ))
            ) : (
                <>
                    <span className="min-w-0 rounded-[1.5px] bg-success" style={{ flexGrow: strip.done }} />
                    <span
                        className="min-w-0 rounded-[1.5px] bg-edge-strong"
                        style={{ flexGrow: strip.total - strip.done }}
                    />
                </>
            )}
            {slot != null ? (
                <>
                    <span className="w-[4px] flex-none" />
                    {/* twice a task's segment; a long plan's bar grows by its task counts, so the slot is fixed there */}
                    <span
                        data-final-slot={slot}
                        className={cn(
                            "rounded-[1.5px]",
                            strip.kind === "segments" ? "flex-[2]" : "w-[16px] flex-none",
                            FINAL_FILL[slot]
                        )}
                    />
                </>
            ) : null}
        </div>
    );
}

const RUN_LINE_INK: Record<RunRowLine["tone"], string> = {
    muted: "text-muted",
    warning: "text-warning",
    error: "text-error",
    success: "text-success",
};

// RunSubline is a run row's second line: a chip folding its workers away, then the run's word and how far its plan is.
function RunSubline({ run, open, live, leadless }: { run: RunInfo; open: boolean; live: number; leadless?: boolean }) {
    const wait = useAtomValue(runWaitAtom(run.runId));
    const line = runRowLine(run, { live, leadless: leadless ?? false, owner: wait?.owner ?? null });
    return (
        <>
            <div className="mt-[3px] flex min-w-0 items-center gap-[6px] font-mono text-[10.5px]">
                {line.chip != null ? (
                    <FoldChip
                        label={line.chip}
                        open={open}
                        onToggle={() => toggleRunCollapsed(run.runId)}
                        ariaShow="Show workers"
                        ariaHide="Hide workers"
                    />
                ) : null}
                {line.text ? (
                    <span
                        data-tree-run-line
                        title={line.title}
                        className={cn(
                            "flex min-w-0 items-center gap-[5px] transition-colors duration-[140ms]",
                            RUN_LINE_INK[line.tone]
                        )}
                    >
                        {line.tone === "success" ? <Check size={11} aria-hidden className="flex-none" /> : null}
                        {/* one line high and wrapping, so a part with no room leaves whole instead of as "1/3 t…" */}
                        <span className="flex h-[1lh] min-w-0 flex-wrap overflow-hidden whitespace-pre">
                            <span className="max-w-full truncate">{line.text}</span>
                            {line.rest.map((part) => (
                                <span key={part}>{part}</span>
                            ))}
                        </span>
                    </span>
                ) : null}
            </div>
            {run.dag != null ? <TaskStripBar run={run} /> : null}
        </>
    );
}

// A parent's background shell tasks and monitors under it, nested like its subagents. A monitor, or a shell
// task with an output file, opens a peek beside the tree (a second click closes it); a shell task without
// one has nothing to show, so it is not a click target. A task of an agent with a terminal block can be
// killed from its X or right-click, except a monitor with no command (ws:), which nothing can match.
function ShellTaskRows({
    model,
    parentId,
    blockId,
    tasks,
    depth,
}: {
    model: AgentsViewModel;
    parentId: string;
    blockId: string | undefined;
    tasks: ShellTask[];
    depth: number;
}) {
    const now = useAtomValue(model.nowAtom);
    const peek = useAtomValue(shellTaskPeekAtom);
    const [anchor, setAnchor] = useState<HTMLElement | null>(null);
    const peekTask = peek?.parentId === parentId ? tasks.find((t) => t.id === peek.taskId) : undefined;
    const togglePeek = (t: ShellTask) =>
        globalStore.set(shellTaskPeekAtom, peekTask?.id === t.id ? null : { parentId, taskId: t.id });
    const kill = (t: ShellTask) => {
        if (blockId) {
            fireAndForget(() => killShellTask(parentId, blockId, t));
        }
    };
    // a monitor's peek has an Events tab that needs no output file; a ws: monitor has no command to kill by
    const peekable = (t: ShellTask) => t.kind === "monitor" || !!t.outputPath;
    const killable = (t: ShellTask) => !!blockId && (t.kind === "shell" || !!t.command);
    const onContextMenu = (e: React.MouseEvent, t: ShellTask) => {
        const items: ContextMenuItem[] = [];
        if (peekable(t)) {
            items.push({ label: peekTask?.id === t.id ? "Hide output" : "Show output", click: () => togglePeek(t) });
        }
        if (killable(t)) {
            items.push({
                label: t.kind === "monitor" ? "Stop monitor" : "Kill task",
                icon: <X size={15} />,
                danger: true,
                click: () => kill(t),
            });
        }
        if (items.length > 0) {
            ContextMenuModel.getInstance().showContextMenu(items, e);
        }
    };
    return (
        <>
            {tasks.map((t) => {
                const open = peekTask?.id === t.id;
                const monitor = t.kind === "monitor";
                const canPeek = peekable(t);
                const left = monitor ? monitorTimeLeft(t, now) : null;
                const expires = monitor ? monitorExpiresAt(t) : null;
                return (
                    <div
                        key={t.id}
                        ref={open ? setAnchor : undefined}
                        data-shell-task={t.id}
                        data-task-kind={t.kind}
                        title={t.command}
                        onClick={() => {
                            if (canPeek) {
                                togglePeek(t);
                            }
                        }}
                        onContextMenu={(e) => onContextMenu(e, t)}
                        className={cn(
                            "group relative flex items-center gap-[9px] rounded-[9px] py-[6px] pr-[11px]",
                            canPeek && "cursor-pointer",
                            open ? "bg-accentbg" : canPeek && "hover:bg-surface-hover"
                        )}
                        style={{ paddingLeft: levelPad(depth) }}
                    >
                        <Guides depth={depth} />
                        <Slot>
                            {monitor ? (
                                <Radio size={12} aria-label="Monitor" className="shrink-0 text-accent" />
                            ) : (
                                <Terminal size={12} aria-label="Shell task" className="shrink-0 text-accent" />
                            )}
                        </Slot>
                        <div className="min-w-0 flex-1">
                            <div className="truncate font-mono text-[11.5px] font-medium text-secondary">
                                {t.description}
                            </div>
                            <div data-task-sub className="mt-[3px] truncate font-mono text-[10.5px] text-muted">
                                {monitor
                                    ? monitorSubline(t, now)
                                    : `running · ${formatAgeShort(t.startedTs != null ? Math.max(0, now - t.startedTs) : undefined)}`}
                            </div>
                        </div>
                        {left != null && expires != null ? (
                            <span
                                data-monitor-left
                                title={`expires ${eventTimeSecs(expires, now)}`}
                                className="shrink-0 font-mono text-[10.5px] text-muted"
                            >
                                {left}
                            </span>
                        ) : null}
                        {killable(t) ? (
                            <button
                                type="button"
                                data-shell-task-kill
                                onClick={(e) => {
                                    e.stopPropagation();
                                    kill(t);
                                }}
                                aria-label={`${monitor ? "Stop" : "Kill"} ${t.description}`}
                                title={monitor ? "Stop monitor" : "Kill task"}
                                className="flex h-5 w-5 shrink-0 cursor-pointer items-center justify-center rounded-[5px] text-muted opacity-0 hover:bg-error/15 hover:text-error focus-visible:opacity-100 group-hover:opacity-100"
                            >
                                <X size={13} aria-hidden />
                            </button>
                        ) : null}
                    </div>
                );
            })}
            {peekTask != null && anchor != null ? (
                <ShellTaskPeek key={peekTask.id} model={model} task={peekTask} anchor={anchor} />
            ) : null}
        </>
    );
}

// pins the agent's transcript on the Sessions surface; an agent with no transcript yet has no session to pin
function sessionsPinItem(transcriptPath: string | undefined): ContextMenuItem[] {
    if (!transcriptPath) {
        return [];
    }
    // null until an archive loads: the item toggles, and the click reads the state once the archive is in
    const pinned = isTranscriptPinned(transcriptPath);
    const label = pinned == null ? "Toggle pin in Sessions" : pinned ? "Unpin in Sessions" : "Pin in Sessions";
    return [
        {
            label,
            icon: pinned ? <PinOff size={15} /> : <Pin size={15} />,
            click: () => fireAndForget(() => setTranscriptPinned(transcriptPath, pinned == null ? null : !pinned)),
        },
    ];
}

function ParentRow({
    model,
    agent,
    lead,
    conductor,
    depth = 0,
    jobs = [],
}: {
    model: AgentsViewModel;
    agent: AgentVM;
    lead?: { run: RunInfo; open: boolean; live: number };
    // a session driving an autonomous initiative, with what nests under it (AgentTreeRow "conductor")
    conductor?: { effort: EffortSummary; open: boolean; runs: number; agents: number; attn: number; runsLive: boolean };
    depth?: number;
    jobs?: Job[]; // the jobs nested under this row (placeJobs)
}) {
    const focusId = useAtomValue(model.focusIdAtom);
    const branch = useAtomValue(agentBranchesAtom)[agent.id];
    const oref = `block:${agent.blockId}`;
    // drop children that finished (success/done) so a completed fan-out doesn't linger in the tree
    const allSubs = useAtomValue(subagentsByIdAtom)[agent.id] ?? [];
    const subs = visibleSubagents(allSubs);
    const expandOverride = useAtomValue(getSubagentExpandAtom(oref));
    const expanded = subagentExpanded(subs, expandOverride);
    const selected = focusId === agent.id;
    const asking = agent.state === "asking";
    const review = asking ? parseDocReview(agent.ask) : null;
    const brainstorm = useAtomValue(brainstormAtom(agent.id));
    const brainstormFile = shownBrainstormFile(brainstorm);
    const autonomy = useAtomValue(conductorsAtom)[agent.id]?.autonomy?.state;
    const brainstormWait = brainstormAsks(useAtomValue(needsYouAtomFor(model)), agent.id)
        ? brainstormWaitOf(brainstorm, agent, autonomy)
        : null;
    const tasks = useAtomValue(shellTasksByIdAtom)[agent.id] ?? [];
    const allJobs = useAtomValue(jobsAtom);
    const parked = parkedOn(agent, allJobs);
    // standing by still counts every task: one shown as its job's row is still work the agent waits on
    const rowTasks = shellTaskRowsShown(tasks, allJobs, agent.id);
    const standing = useStanding(model, agent.id);
    // its turn has not finished while a shell task or subagent of its own runs
    const standingBy = isStandingBy(agent.state, tasks, allSubs);
    const cview =
        conductor != null
            ? conductorRow(
                  conductor.effort,
                  { standing, acting: agent.state === "working" && !standingBy, asks: asking },
                  conductor.runsLive
              )
            : null;
    // a conductor keeps its mark when it failed to start, toned error as a lead's is
    const mark =
        lead != null
            ? leadMark(lead.run, agent, standing)
            : cview != null
              ? agent.startError != null
                  ? ({ tone: "error", pulse: false } as const)
                  : cview.mark
              : null;
    const MarkIcon = cview != null ? Compass : Workflow;
    const rowTitle = lead != null ? leadDisplayName(agent, lead.run) : agent.name;
    const foldLabel = conductor != null ? conductorFoldLabel(conductor.runs, conductor.agents) : null;
    const ownRun = useOwnRun(model, agent);
    const stopped = ownRun?.stopped ?? null;
    const commit = useCommitMark(agent.blockId, agent.state === "idle" && !standingBy);
    const runDone = agentRunDone(agent, standingBy);
    // undefined until the user folds: open while a task runs, as the subagent fold defaults
    const [tasksOverride, setTasksOverride] = useState<boolean>();
    const tasksOpen = rowTasks.length > 0 && (tasksOverride ?? true);
    // a peek whose row went away (its task ended, or the fold closed) must not come back when the fold
    // reopens, nor hold Esc while nothing shows
    const peek = useAtomValue(shellTaskPeekAtom);
    const peekShown = peek?.parentId === agent.id && tasksOpen && rowTasks.some((t) => t.id === peek.taskId);
    useEffect(() => {
        if (peek?.parentId === agent.id && !peekShown) {
            globalStore.set(shellTaskPeekAtom, null);
        }
    }, [peek, peekShown, agent.id]);
    // held until a shell-task read since the Stop lands, so a just-launched task never settles first;
    // nextSnap is idempotent for the same inputs, so advancing it in render is safe
    const readPending = shellReadPending(agent, useAtomValue(shellReadAtByIdAtom)[agent.id]);
    const snapRef = useRef<AgentSnap>(undefined);
    snapRef.current = nextSnap(snapRef.current, agent.state, standingBy, readPending);
    // m4: one-shot settle when this agent is done (working/asking -> idle, or its last shell task ending)
    const settling = useSettle(agent.state === "idle" && !standingBy && !snapRef.current.held);

    const renaming = useAtomValue(renamingRowAtom) === agent.id;

    // picking the parent means its own terminal, so a subagent interior over it closes
    const select = () => {
        globalStore.set(model.focusIdAtom, agent.id);
        globalStore.set(model.focusReplyAtom, false);
        globalStore.set(focusSubagentAtom, null);
    };
    const onContextMenu = (e: React.MouseEvent) => {
        const items: ContextMenuItem[] = [
            { label: "Rename", icon: <Pencil size={15} />, click: () => startRowRename(agent.id) },
            {
                label: agent.pinned ? "Unpin" : "Pin",
                icon: agent.pinned ? <PinOff size={15} /> : <Pin size={15} />,
                click: () => togglePin(agent.id, agent.pinned === true),
            },
            ...sessionsPinItem(agent.transcriptPath),
            { label: "Duplicate", icon: <CopyPlus size={15} />, click: () => duplicateSession(model, agent.id) },
            {
                label: "Copy name",
                icon: <Copy size={15} />,
                click: () => void navigator.clipboard.writeText(agent.name),
            },
            { type: "separator" },
            {
                label: "Close agent",
                icon: <X size={15} />,
                danger: true,
                click: () => confirmCloseSession(agent, model),
            },
        ];
        ContextMenuModel.getInstance().showContextMenu(items, e);
    };

    const subsChip =
        subs.length > 0 ? (
            <FoldChip
                label={`${subs.length} ${subs.length === 1 ? "subagent" : "subagents"}`}
                open={expanded}
                onToggle={() => toggleSubagentExpand(oref, expanded)}
                ariaShow="Show subagents"
                ariaHide="Hide subagents"
            />
        ) : null;
    const tasksChip =
        rowTasks.length > 0 ? (
            <FoldChip
                label={shellTasksLabel(rowTasks)}
                open={tasksOpen}
                onToggle={() => setTasksOverride(!tasksOpen)}
                ariaShow={`Show ${shellTasksNoun(rowTasks)}`}
                ariaHide={`Hide ${shellTasksNoun(rowTasks)}`}
            />
        ) : null;
    const jobsFolded = useAtomValue(jobsFoldedAtom).has(agent.id);
    const foldable = foldableJobs(jobs).length;
    const jobsChip =
        foldable > 0 ? (
            <FoldChip
                label={plural(foldable, "job")}
                open={!jobsFolded}
                onToggle={() => toggleJobsFolded(agent.id)}
                ariaShow="Show jobs"
                ariaHide="Hide jobs"
            />
        ) : null;

    // The animating motion.div wrapper lives in AgentTree (direct AnimatePresence child, required for
    // popLayout to pop an exiting row out of flow). This is just the row body + subagent reveal.
    return (
        <>
            <div
                data-tree-agent={agent.id}
                onClick={select}
                onContextMenu={onContextMenu}
                style={{ paddingLeft: levelPad(depth) }}
                className={cn(
                    "relative flex cursor-pointer items-center gap-[9px] rounded-[9px] px-[11px] py-[9px] transition-colors duration-[140ms]",
                    // m3 attention: a static amber tint marks an asking row (the pulse lives in the dot, not the row);
                    // selection wins the background so the focused row still reads as focused.
                    selected ? "bg-accentbg" : asking || cview?.tint ? "bg-warning/[0.06]" : "hover:bg-surface-hover",
                    settling && "animate-[settle_0.5s_ease-out] motion-reduce:animate-none"
                )}
            >
                <Guides depth={depth} />
                <Slot>
                    {mark ? (
                        // a run lead keeps its mark when it failed to start; leadMark tones it error
                        <MarkIcon
                            size={13}
                            aria-hidden
                            data-tree-mark={mark.tone}
                            data-tree-start-error={agent.startError != null || undefined}
                            className={cn(LEAD_MARK_CLASS[mark.tone], mark.pulse && PULSE)}
                        >
                            {/* an svg shows a <title> child as its tooltip, not a title attribute */}
                            {agent.startError != null && <title>{agent.startError}</title>}
                        </MarkIcon>
                    ) : agent.startError != null ? (
                        <span
                            data-tree-start-error
                            title={agent.startError}
                            className="h-[7px] w-[7px] shrink-0 rounded-full bg-error"
                        />
                    ) : stopped != null ? (
                        <span data-tree-stopped-dot className="h-[7px] w-[7px] shrink-0 rounded-full bg-error" />
                    ) : runDone || commit ? (
                        <CommitTick runDone={runDone} commit={commit} yourTurn={standing === "your-turn"} />
                    ) : (
                        <StatusDot state={standing} pulse className="!h-[7px] !w-[7px]" />
                    )}
                </Slot>
                <div className="min-w-0 flex-1">
                    {/* the pane chip and state take their width from the title, which truncates, not from the
                        second line, whose chips cannot shrink */}
                    <div className="flex min-w-0 items-center gap-[6px]">
                        {renaming ? (
                            <div className="min-w-0 flex-1">
                                <RenameBox tabId={agent.id} />
                            </div>
                        ) : (
                            <>
                                <div
                                    title={rowTitle}
                                    className="min-w-0 flex-1 truncate text-[13px] font-medium text-ink-hi"
                                >
                                    {rowTitle}
                                </div>
                                {agent.pinned ? (
                                    <Pin size={11} aria-label="Pinned" className="flex-none text-muted" />
                                ) : null}
                                {/* a lead's second line holds its workers chip and progress, which need its full width;
                                    a conductor's row carries neither chip (its subagents and shell tasks still nest
                                    under it) so its title keeps the room */}
                                {lead ? subsChip : null}
                                {lead ? tasksChip : null}
                                {lead ? jobsChip : null}
                            </>
                        )}
                        {/* a conductor's pane opens from its transcript header */}
                        {conductor == null ? <PaneTag model={model} id={agent.id} /> : null}
                        {/* folded, a conductor still says what waits on you under it */}
                        {conductor != null && !conductor.open && conductor.attn > 0 ? (
                            <AskingBadge n={conductor.attn} />
                        ) : null}
                        {/* a row names its state only when it wants something; the dot already says working or idle */}
                        {review ? (
                            // opens the dialog over whatever agent is focused, so the click must not reach the row
                            <button
                                type="button"
                                onClick={(e) => {
                                    e.stopPropagation();
                                    globalStore.set(docReviewAtom, agent.id);
                                }}
                                title="Open the plan review"
                                className="flex flex-none cursor-pointer items-center gap-1 rounded-[5px] border border-warning/45 bg-askingbg px-[6px] py-[1px] font-mono text-[10.5px] font-semibold text-warning hover:border-warning"
                            >
                                review
                                <ArrowUpRight size={10} strokeWidth={2.2} aria-hidden />
                            </button>
                        ) : asking ? (
                            <span className="flex-none font-mono text-[10.5px] font-semibold text-warning">asking</span>
                        ) : stopped != null ? (
                            <StoppedWord stopped={stopped} />
                        ) : cview?.word ? (
                            <ConductorWord word={cview.word} />
                        ) : parked != null ? (
                            // its process stopped while its job runs; the job's line resumes it
                            <span
                                data-tree-parked={parked.oid}
                                title={`Parked on its job: ${parked.command}`}
                                className="flex-none font-mono text-[10.5px] font-semibold text-muted"
                            >
                                parked
                            </span>
                        ) : agent.stopped ? (
                            <span
                                data-tree-stopped
                                className="flex-none font-mono text-[10.5px] font-semibold text-muted"
                            >
                                stopped
                            </span>
                        ) : null}
                    </div>
                    {lead ? (
                        <RunSubline run={lead.run} open={lead.open} live={lead.live} />
                    ) : conductor != null && cview != null ? (
                        <div className="mt-[3px] flex min-w-0 items-center gap-[6px]">
                            {foldLabel != null ? (
                                <FoldChip
                                    label={foldLabel}
                                    open={conductor.open}
                                    onToggle={() => toggleConductorCollapsed(agent.id)}
                                    ariaShow="Show runs"
                                    ariaHide="Hide runs"
                                    turn
                                />
                            ) : null}
                            {jobsChip}
                            <ConductorLine model={model} agentId={agent.id} effort={conductor.effort} line={cview.line} />
                        </div>
                    ) : (
                        <div className="mt-[3px] flex min-w-0 items-center gap-[6px]">
                            {subsChip}
                            {tasksChip}
                            {jobsChip}
                            {brainstormFile != null ? (
                                <BrainstormTreeLine
                                    model={model}
                                    agentId={agent.id}
                                    f={brainstormFile}
                                    wait={brainstormWait}
                                />
                            ) : (
                                <span className="truncate font-mono text-[10.5px] text-muted">{branch || "—"}</span>
                            )}
                        </div>
                    )}
                    {ownRun != null ? <RowWayBack run={ownRun} /> : null}
                </div>
            </div>
            {/* subagent reveal: the children block expands/collapses via composerReveal (height+opacity).
                It is not a layout node itself, so its height animation and the row-list reflow don't fight. */}
            <AnimatePresence initial={false}>
                {expanded ? (
                    <motion.div key="subs" variants={composerReveal} initial="initial" animate="animate" exit="exit" className="overflow-hidden">
                        {subs.map((s) => (
                            <div
                                key={s.id}
                                onClick={() => {
                                    if (!s.transcriptPath) {
                                        return;
                                    }
                                    globalStore.set(model.focusIdAtom, agent.id);
                                    openSubagent(agent.id, s);
                                }}
                                className={cn(
                                    "relative flex items-center gap-[9px] rounded-[9px] py-[6px] pr-[11px] hover:bg-surface-hover",
                                    s.transcriptPath && "cursor-pointer"
                                )}
                                style={{ paddingLeft: levelPad(depth + 1) }}
                            >
                                <Guides depth={depth + 1} />
                                <Slot>
                                    <span
                                        className="h-[7px] w-[7px] shrink-0 rounded-full"
                                        style={{ background: SUB_COLOR[s.state] }}
                                    />
                                </Slot>
                                <div className="min-w-0 flex-1">
                                    <div className="truncate font-mono text-[11.5px] font-medium text-secondary">
                                        {s.type || "subagent"}
                                    </div>
                                    <div className="mt-[3px] truncate font-mono text-[10.5px] text-muted">
                                        {s.model ?? ""}
                                    </div>
                                </div>
                                {/* the dot carries a live child's state; only a failure is worth the words */}
                                {s.state === "failure" ? (
                                    <span className="whitespace-nowrap font-mono text-[10.5px] font-semibold text-error">
                                        failed
                                    </span>
                                ) : null}
                            </div>
                        ))}
                    </motion.div>
                ) : null}
            </AnimatePresence>
            <AnimatePresence initial={false}>
                {tasksOpen ? (
                    <motion.div
                        key="shell-tasks"
                        variants={composerReveal}
                        initial="initial"
                        animate="animate"
                        exit="exit"
                        className="overflow-hidden"
                    >
                        <ShellTaskRows
                            model={model}
                            parentId={agent.id}
                            blockId={agent.blockId}
                            tasks={rowTasks}
                            depth={depth + 1}
                        />
                    </motion.div>
                ) : null}
            </AnimatePresence>
        </>
    );
}

// A run with no lead in the roster: a plan-path run before its first judgment event, one whose lead session was closed,
// or one still landing once every tab of it is. Its workers nest under it the way they would under a lead. Having no
// session of its own to focus, a click folds its workers: it sits where its lead did, and a click that left the
// surface read as the close gone wrong. Opening the run and closing the tabs left under its folds are its menu.
function RunRow({
    model,
    run,
    open,
    live,
    depth = 0,
}: {
    model: AgentsViewModel;
    run: RunInfo;
    open: boolean;
    live: number;
    depth?: number;
}) {
    const onContextMenu = (e: React.MouseEvent) => {
        const tabIds = runAgentsOf(
            globalStore.get(model.lineageAtom),
            globalStore.get(model.agentsAtom),
            run.runId
        ).map((a) => a.id);
        const closes: ContextMenuItem[] = [
            { type: "separator" },
            {
                label: "Close run",
                icon: <X size={15} />,
                danger: true,
                click: () => confirmCloseRun(run, tabIds),
            },
        ];
        const items: ContextMenuItem[] = [
            {
                label: "Open run",
                icon: <ExternalLink size={15} />,
                // a menu item's click carries no event, so Ctrl is read from the held flag
                click: () => {
                    const target = { kind: "run", runId: run.runId } as const;
                    fireAndForget(() =>
                        globalStore.get(ctrlHeldAtom) ? peekTarget(model, target) : openTarget(model, target)
                    );
                },
            },
            // a landing run outlives its tabs, and closing a run is closing those
            ...(tabIds.length > 0 ? closes : []),
        ];
        ContextMenuModel.getInstance().showContextMenu(items, e);
    };
    return (
        <div
            data-tree-run={run.runId}
            onClick={() => toggleRunCollapsed(run.runId)}
            onContextMenu={onContextMenu}
            style={{ paddingLeft: levelPad(depth) }}
            className="relative flex cursor-pointer items-center gap-[9px] rounded-[9px] px-[11px] py-[9px] transition-colors duration-[140ms] hover:bg-surface-hover"
        >
            <Guides depth={depth} />
            <Slot>
                <Workflow size={13} aria-hidden className={LEAD_MARK_CLASS[leadMark(run, undefined).tone]} />
            </Slot>
            <div className="min-w-0 flex-1">
                <div className="flex min-w-0 items-center gap-[6px]">
                    <div title={run.title} className="min-w-0 flex-1 truncate text-[13px] font-medium text-ink-hi">
                        {run.title}
                    </div>
                    {run.stopped != null ? <StoppedWord stopped={run.stopped} /> : null}
                </div>
                <RunSubline run={run} open={open} live={live} leadless />
                <RowWayBack
                    run={{ runId: run.runId, channelId: run.channelId, stopped: run.stopped ?? null, liveCount: live }}
                />
            </div>
        </div>
    );
}

// A task's worker under its run. A done task's worker opens as its read-only transcript, whether or not its tab
// is still in the roster, so the run's history stays readable after its sessions close. The task's other tabs (its
// reviewer, an earlier attempt) are nested rows under it, named by their own session and opening their own tab.
function WorkerRow({
    model,
    run,
    task,
    agent,
    gate,
    nested,
    extras,
    focusKey,
    depth = 0,
}: {
    model: AgentsViewModel;
    run: RunInfo;
    task: TaskNode;
    agent?: AgentVM;
    gate?: string; // a done lane tip's merge gate line while it waits to merge
    nested?: boolean;
    extras?: { count: number; open: boolean };
    focusKey: string | undefined; // rowFocusKey: with its tab reaped, a task past its worker opens that worker's transcript
    depth?: number; // its run's own depth: 1 while the run nests under a conductor
}) {
    const level = (nested ? 2 : 1) + depth;
    const focusId = useAtomValue(model.focusIdAtom);
    const now = useAtomValue(model.nowAtom);
    const standing = useStanding(model, agent?.id);
    // the task's state and question belong to its worker's row, not to the tabs nested under it
    const done = !nested && task.state === "done" && gate == null;
    const tone = nested ? undefined : workerRowTone(task);
    const ask = done || nested ? undefined : workerAsk(run.digest, task.id);
    const selected = focusKey != null && focusId === focusKey;
    const waits = done || nested ? undefined : unmetDeps(run.dag, task);
    const asksYou = !done && ask?.owner !== "lead" && (ask?.owner === "you" || agent?.state === "asking");
    const sub = workerSubtext({
        taskId: task.id,
        // a question's age is how long it has waited; otherwise the worker's own elapsed time, not its last activity
        age: !nested && !ask ? taskElapsed(task, now) : agent ? formatAgeShort(displayAgeMs(agent, now)) : "",
        ask,
        outcome: done ? taskEndWord(task).text : undefined,
        waits,
        state: nested ? undefined : (gate ?? taskStateLabel(task, now)),
    });
    const title = nested ? agent?.name || task.id : task.label || task.id;

    // a row with no session to open, such as a task that failed before one existed, opens its Task tab beside the run
    // lead's transcript and focuses the lead; with no lead pane to show it (no lead tab, Terminal view, Ctrl held), the
    // run's DAG at it
    const opens = focusKey != null || !nested;
    const openTask = (e: React.MouseEvent) => {
        const lineage = globalStore.get(model.lineageAtom);
        const lead = leadAgentOf(lineage, globalStore.get(model.agentsAtom), run.runId);
        if (lead != null && openBeside(model, lead.id, { kind: "task", runId: run.runId, taskId: task.id }, e)) {
            globalStore.set(model.focusIdAtom, lead.id);
            globalStore.set(model.focusReplyAtom, false);
            return;
        }
        openRunDag(model, run, task.id, e);
    };
    const select = (e: React.MouseEvent) => {
        if (focusKey == null) {
            if (!nested) {
                openTask(e);
            }
            return;
        }
        globalStore.set(model.focusIdAtom, focusKey);
        globalStore.set(model.focusReplyAtom, false);
    };
    const onContextMenu = (e: React.MouseEvent) => {
        if (agent == null) {
            return;
        }
        const items: ContextMenuItem[] = [
            { label: "Close agent", icon: <X size={15} />, danger: true, click: () => confirmCloseSession(agent) },
        ];
        ContextMenuModel.getInstance().showContextMenu(items, e);
    };

    return (
        <div
            onClick={select}
            onContextMenu={onContextMenu}
            style={{ paddingLeft: levelPad(level) }}
            className={cn(
                "relative flex items-center gap-[9px] rounded-[9px] py-[7px] pr-[11px] transition-colors duration-[140ms]",
                opens && "cursor-pointer",
                selected ? "bg-accentbg" : asksYou ? "bg-warning/[0.06]" : opens && "hover:bg-surface-hover"
            )}
        >
            <Guides depth={level} />
            <Slot>
                {done ? (
                    // a check, not a dot: dots mean a live session, so a merged task's worker must not read as one
                    <Check size={11} aria-hidden className="text-success" />
                ) : tone != null ? (
                    <span
                        className={cn(
                            "h-[7px] w-[7px] shrink-0 rounded-full",
                            tone === "error" ? "bg-error" : "bg-warning"
                        )}
                    />
                ) : waits || gate != null ? (
                    <span className="h-[7px] w-[7px] shrink-0 rounded-full border border-muted" />
                ) : (task.state === "verifying" || task.state === "reviewing") && !nested ? (
                    <StatusDot state="working" pulse className="!h-[7px] !w-[7px]" />
                ) : agent == null ? (
                    <span className="h-[7px] w-[7px] shrink-0 rounded-full bg-muted" />
                ) : (
                    <StatusDot state={standing} pulse className="!h-[7px] !w-[7px]" />
                )}
            </Slot>
            <div className="min-w-0 flex-1">
                <div title={title} className="truncate text-[12.5px] font-medium text-ink-hi">
                    {title}
                </div>
                <div className="mt-[3px] flex min-w-0 items-center gap-[6px]">
                    {extras != null && extras.count > 0 ? (
                        <FoldChip
                            label={`${extras.count} ${extras.count === 1 ? "session" : "sessions"}`}
                            open={extras.open}
                            onToggle={() => toggleTaskExtrasOpen(run.runId, task.id)}
                            ariaShow="Show reviewer and earlier sessions"
                            ariaHide="Hide reviewer and earlier sessions"
                        />
                    ) : null}
                    <span
                        className={cn(
                            "truncate font-mono text-[10.5px]",
                            asksYou || tone === "warning"
                                ? "text-warning"
                                : tone === "error"
                                  ? "text-error"
                                  : "text-muted"
                        )}
                    >
                        {sub}
                    </span>
                </div>
            </div>
            {agent != null ? <PaneTag model={model} id={agent.id} /> : null}
            {ask?.owner === "lead" ? (
                <span className="flex items-center gap-[3px] whitespace-nowrap font-mono text-[10.5px] font-medium text-muted">
                    <ArrowRight size={10} aria-hidden />
                    lead
                </span>
            ) : asksYou ? (
                <span className="whitespace-nowrap font-mono text-[10.5px] font-semibold text-warning">asking</span>
            ) : null}
        </div>
    );
}

// A session the engine started to judge the whole run, under the run like a task's worker and named by its stage.
// a finished stage's dot, by verdict. passed draws a check instead, like a merged task's worker
const STAGE_OUTCOME_DOT: Record<Exclude<StageOutcome, "passed">, string> = {
    unverified: "bg-warning",
    failed: "bg-error",
    accepted: "bg-muted",
    amended: "bg-muted",
};

// a builder check's or judge's record, drawn as a stage's verdict: an answered one is its session's work done
const CHECK_OUTCOME: Record<BuilderCheckRecord["state"], StageOutcome | undefined> = {
    reading: undefined,
    answered: "passed",
    failed: "failed",
    stopped: "unverified",
};

// `verdict` words the second line when the stage's own words differ from its outcome's, as a builder check's do
function StageRow({
    model,
    agent,
    stageRole,
    outcome,
    verdict,
    lens,
    round,
    depth = 0,
}: {
    model: AgentsViewModel;
    agent: AgentVM;
    stageRole: string;
    outcome?: StageOutcome;
    verdict?: string;
    lens?: string;
    round?: number;
    depth?: number; // its run's own depth: 1 while the run nests under a conductor
}) {
    const focusId = useAtomValue(model.focusIdAtom);
    const now = useAtomValue(model.nowAtom);
    const standing = useStanding(model, agent.id);
    const selected = focusId === agent.id;
    const select = () => {
        globalStore.set(model.focusIdAtom, agent.id);
        globalStore.set(model.focusReplyAtom, false);
    };
    const onContextMenu = (e: React.MouseEvent) => {
        const items: ContextMenuItem[] = [
            { label: "Close agent", icon: <X size={15} />, danger: true, click: () => confirmCloseSession(agent) },
        ];
        ContextMenuModel.getInstance().showContextMenu(items, e);
    };
    return (
        <div
            data-tree-agent={agent.id}
            data-tree-stage={stageRole}
            onClick={select}
            // an ended session has no tab left to close
            onContextMenu={isEndedWorkerId(agent.id) ? undefined : onContextMenu}
            style={{ paddingLeft: levelPad(1 + depth) }}
            className={cn(
                "relative flex cursor-pointer items-center gap-[9px] rounded-[9px] py-[7px] pr-[11px] transition-colors duration-[140ms]",
                selected ? "bg-accentbg" : "hover:bg-surface-hover"
            )}
        >
            <Guides depth={1 + depth} />
            <Slot>
                {outcome === "passed" ? (
                    <Check size={11} aria-hidden className="text-success" />
                ) : outcome ? (
                    <span className={cn("h-[7px] w-[7px] shrink-0 rounded-full", STAGE_OUTCOME_DOT[outcome])} />
                ) : (
                    <StatusDot state={standing} pulse className="!h-[7px] !w-[7px]" />
                )}
            </Slot>
            <div className="min-w-0 flex-1">
                <div className="truncate text-[12.5px] font-medium text-ink-hi">
                    {lens ? `${stageLabel(stageRole)} · ${planReviewLensTitle(lens)}` : stageLabel(stageRole)}
                </div>
                <div className="mt-[3px] truncate font-mono text-[10.5px] text-muted">
                    {stageSubline(verdict ?? stageVerdictText(outcome), stageRowAge(agent, now), round)}
                </div>
            </div>
        </div>
    );
}

const FINAL_SUB_INK: Record<FinalTone, string> = {
    wait: "text-muted",
    run: "text-accent-soft",
    pass: "text-muted",
    fail: "text-error",
    warn: "text-warning",
};

// The run's final stage, under the run like a task's worker: there from the moment the plan's tasks are over,
// before any verifier session exists. Once the current round's verifier is in the roster the row is that session.
function FinalRow({
    model,
    run,
    agent,
    focusKey,
    depth = 0,
}: {
    model: AgentsViewModel;
    run: RunInfo;
    agent?: AgentVM;
    focusKey: string; // rowFocusKey: the verifier's session once it is in the roster, else the stage itself
    depth?: number; // its run's own depth: 1 while the run nests under a conductor
}) {
    const focusId = useAtomValue(model.focusIdAtom);
    const now = useAtomValue(model.nowAtom);
    const view = useFinalStageView(run.dag, run.runId, run.channelId, now);
    const selected = focusId === focusKey;
    const select = () => {
        globalStore.set(model.focusIdAtom, focusKey);
        globalStore.set(model.focusReplyAtom, false);
    };
    const onContextMenu = (e: React.MouseEvent) => {
        if (agent == null) {
            return;
        }
        const items: ContextMenuItem[] = [
            { label: "Close agent", icon: <X size={15} />, danger: true, click: () => confirmCloseSession(agent) },
        ];
        ContextMenuModel.getInstance().showContextMenu(items, e);
    };
    return (
        <div
            data-final-row
            data-final-tone={view.tone}
            onClick={select}
            onContextMenu={onContextMenu}
            style={{ paddingLeft: levelPad(1 + depth) }}
            className={cn(
                "relative flex cursor-pointer items-center gap-[9px] rounded-[9px] py-[7px] pr-[11px] transition-colors duration-[140ms]",
                selected ? "bg-accentbg" : "hover:bg-surface-hover"
            )}
        >
            <Guides depth={1 + depth} />
            <Slot>
                {view.tone === "pass" ? (
                    <Check size={11} aria-hidden className="text-success" />
                ) : view.tone === "run" ? (
                    <StatusDot state="working" pulse className="!h-[7px] !w-[7px]" />
                ) : view.tone === "wait" ? (
                    <span className="h-[7px] w-[7px] shrink-0 rounded-full border border-muted" />
                ) : (
                    <span className={cn("h-[7px] w-[7px] shrink-0 rounded-full", FINAL_FILL[view.tone])} />
                )}
            </Slot>
            <div className="min-w-0 flex-1">
                <div className="truncate text-[12.5px] font-medium text-ink-hi">{stageLabel("verifier")}</div>
                <div className={cn("mt-[3px] truncate font-mono text-[10.5px]", FINAL_SUB_INK[view.tone])}>
                    {view.subline}
                </div>
            </div>
        </div>
    );
}

// The fold holding a run's done workers or its not-yet-started tasks, or a conductor's landed runs.
function FoldRow({
    glyph,
    label,
    open,
    onToggle,
    depth = 0,
}: {
    glyph: React.ReactNode;
    label: string;
    open: boolean;
    onToggle: () => void;
    depth?: number; // its run's own depth: 1 while the run nests under a conductor
}) {
    return (
        <div
            onClick={onToggle}
            style={{ paddingLeft: levelPad(1 + depth) }}
            className="relative flex cursor-pointer items-center gap-[9px] rounded-[9px] py-[6px] pr-[11px] font-mono text-[10.5px] text-ink-mid hover:bg-surface-hover hover:text-secondary"
        >
            <Guides depth={1 + depth} />
            <Slot>{glyph}</Slot>
            {label}
            <span className="ml-auto flex text-muted">
                {open ? <ChevronDown size={10} aria-hidden /> : <ChevronRight size={10} aria-hidden />}
            </span>
        </div>
    );
}

// A background terminal row: no agent chrome (no model / subagents) — a glyph, the name, and under it what
// its shell is running (read off the Resource Manager poll), so a dev server or docker stack shows at a glance.
// a row's read of the 2s Resource Manager poll, kept while equal, so a poll re-renders only the rows it changed
const terminalReadAtom = atomFamily((blockId: string | undefined) =>
    selectAtom(
        resmonSnapshotAtom,
        (snap) => {
            const status = terminalStatus(snap?.groups.find((g) => g.ownerid === blockId));
            return { status, age: status?.running && status.since > 0 ? fmtAge(status.since, snap.ts) : null };
        },
        jsonDeepEqual
    )
);

function TerminalRow({ model, terminal }: { model: AgentsViewModel; terminal: AgentVM }) {
    const { status, age } = useAtomValue(terminalReadAtom(terminal.blockId));
    const ports = status?.running ? status.ports : [];
    const focusId = useAtomValue(model.focusIdAtom);
    const selected = focusId === terminal.id;
    const renaming = useAtomValue(renamingRowAtom) === terminal.id;
    const select = () => {
        globalStore.set(model.focusIdAtom, terminal.id);
        globalStore.set(model.focusReplyAtom, false);
    };
    // The same actions an agent row offers, minus the agent-only wording: a terminal duplicates into a
    // fresh shell in the same cwd (buildDuplicateBlockMeta copies only launch keys). Rename matters
    // more here than on an agent row — a terminal has no ai-title to name it, so without a rename it
    // is stuck forever on the launch-time label it shares with every other shell in the repo.
    const onContextMenu = (e: React.MouseEvent) => {
        const items: ContextMenuItem[] = [
            { label: "Rename", icon: <Pencil size={15} />, click: () => startRowRename(terminal.id) },
            { label: "Duplicate", icon: <CopyPlus size={15} />, click: () => duplicateSession(model, terminal.id) },
            {
                label: "Copy name",
                icon: <Copy size={15} />,
                click: () => void navigator.clipboard.writeText(terminal.name),
            },
            { type: "separator" },
            {
                label: "Close terminal",
                icon: <X size={15} />,
                danger: true,
                click: () => confirmCloseSession(terminal),
            },
        ];
        ContextMenuModel.getInstance().showContextMenu(items, e);
    };
    return (
        <div
            data-tree-terminal={terminal.id}
            onClick={select}
            onContextMenu={onContextMenu}
            className={cn(
                "relative flex cursor-pointer items-center gap-[9px] rounded-[9px] px-[11px] py-[9px] transition-colors duration-[140ms]",
                selected ? "bg-accentbg" : "hover:bg-surface-hover"
            )}
        >
            <span className={cn(status && "mt-[3px] self-start")}>
                <Slot>
                    <SquareTerminal size={13} aria-hidden className="text-muted" />
                </Slot>
            </span>
            <div className="min-w-0 flex-1">
                {renaming ? (
                    <RenameBox tabId={terminal.id} />
                ) : (
                    <div className="flex min-w-0 items-center gap-[6px]">
                        <div
                            title={terminal.name}
                            className="min-w-0 flex-1 truncate text-[13px] font-medium text-ink-hi"
                        >
                            {terminal.name}
                        </div>
                        {ports.length > 0 ? (
                            <span
                                title={`Listening on ${ports.map((p) => `:${p}`).join(", ")}`}
                                className="flex-none rounded-[5px] bg-accentbg px-[6px] py-[1px] font-mono text-[10.5px] font-semibold text-accent-soft"
                            >
                                :{ports[0]}
                                {ports.length > 1 ? ` +${ports.length - 1}` : ""}
                            </span>
                        ) : null}
                    </div>
                )}
                {status ? (
                    <div className="mt-[3px] flex min-w-0 items-center gap-[6px] font-mono text-[10.5px]">
                        <span
                            aria-hidden
                            className={cn(
                                "h-[7px] w-[7px] flex-none rounded-full",
                                status.running ? "bg-success" : "border border-muted"
                            )}
                        />
                        {status.running ? (
                            <>
                                <span title={status.command} className="min-w-0 truncate text-ink-mid">
                                    {status.command}
                                </span>
                                {age != null ? <span className="flex-none text-muted">{age}</span> : null}
                            </>
                        ) : (
                            <span className="text-muted">idle</span>
                        )}
                    </div>
                ) : null}
            </div>
            <PaneTag model={model} id={terminal.id} />
        </div>
    );
}

// the tree is 248px wide: a few recent sessions fit under an empty AGENTS group, the hero lists the rest
const RECENT_IN_TREE = 3;

// With no agents the AGENTS group says so and offers the ways to start one: the New agent modal, or one of
// the most recent sessions resumed as the hero resumes it.
function EmptyAgents({ model }: { model: AgentsViewModel }) {
    const sessions = useAtomValue(recentSessionsAtom);
    useEffect(() => {
        fireAndForget(loadRecentSessions);
    }, []);
    const recent = (sessions ?? []).slice(0, RECENT_IN_TREE);
    return (
        <div data-tree-empty className="flex flex-col gap-[2px]">
            <div className="px-[11px] pb-[4px] pt-[6px] text-[12.5px] text-muted">No agents</div>
            <button
                type="button"
                data-tree-new-agent
                onClick={() => globalStore.set(model.newAgentOpenAtom, true)}
                className="flex cursor-pointer items-center gap-[9px] rounded-[9px] px-[11px] py-[7px] text-left text-[13px] font-medium text-accent hover:bg-surface-hover"
            >
                <Slot>
                    <Plus size={13} aria-hidden />
                </Slot>
                New agent
            </button>
            {recent.length > 0 ? (
                <div className="px-[11px] pb-[4px] pt-[10px] font-mono text-[10.5px] font-semibold uppercase tracking-[.1em] text-muted">
                    Recent
                </div>
            ) : null}
            {recent.map((s) => (
                <button
                    key={s.id}
                    type="button"
                    data-tree-recent={s.id}
                    title={`Resume in ${s.projectname || "its project"}`}
                    onClick={() => resumeRecentSession(model, s)}
                    className="flex cursor-pointer items-center gap-[9px] rounded-[9px] px-[11px] py-[7px] text-left hover:bg-surface-hover"
                >
                    <Slot>
                        <RuntimeMark
                            runtime={s.runtime}
                            className="text-center text-[11px] leading-none text-muted"
                            imageClassName="h-[13px] w-[13px]"
                        />
                    </Slot>
                    <div className="min-w-0 flex-1">
                        <div className="truncate text-[12.5px] text-ink-hi">{s.task || "(untitled session)"}</div>
                        <div className="truncate font-mono text-[10.5px] text-muted">{s.projectname}</div>
                    </div>
                </button>
            ))}
        </div>
    );
}

// a job's row key, the same wherever its row moves, so the move animates instead of remounting
const jobRowKey = (job: Job) => `job-${job.oid}`;
const runRowKey = (runId: string) => `run-${runId}`;
const JOB_MOVE = { layout: morphTransition };

// memo: a surface switch re-renders AgentSurface in the same commit that flips it to display:none, and a
// render there has motion measure every layout="position" row at (0,0) and start sliding it there, so
// returning within the ~400ms tween shows the whole list shrinking back into place.
export const AgentTree = memo(function AgentTree({ model }: { model: AgentsViewModel }) {
    const agents = useAtomValue(model.agentsAtom);
    const terminals = useAtomValue(model.terminalsAtom);
    const lineage = useAtomValue(model.lineageAtom);
    const treeRows = useAtomValue(model.treeRowsAtom);
    const jobs = useAtomValue(jobsAtom);
    const conductors = useAtomValue(conductorsAtom);
    const jobsFolded = useAtomValue(jobsFoldedAtom);
    const placed = useMemo(
        () => placeJobs(jobs, new Set(agents.map((a) => a.id)), conductorTabsByEffort(conductors)),
        [jobs, agents, conductors]
    );
    const rows = useMemo(() => withJobRows(treeRows, placed, jobsFolded), [treeRows, placed, jobsFolded]);
    // the avatar at bottom-left sits over the tree's foot: the list ends with its reach of room
    const avatarOverTree = useAtomValue(petCornerAtom) === "bottom-left";
    // the project group only earns a row when several projects are live: with one, its name and count
    // just restate the header, so suppressing it reads the tree at two levels instead of three. Counts
    // come off the unfiltered rows, and the lone group's attention moves to the header with it.
    const total = treeAgentCount(rows);
    const groupRows = rows.filter((r) => r.kind === "group");
    const multiProject = groupRows.length > 1;
    const visibleRows = multiProject ? rows : rows.filter((r) => r.kind !== "group");
    const headerAttn = multiProject ? 0 : groupRows.reduce((n, r) => n + (r.kind === "group" ? r.attn : 0), 0);

    useRunDigests(Object.values(lineage.runs));

    // resolve each agent's real branch for its row (cached per cwd-source; see agentbranchstore.ts)
    useEffect(() => {
        for (const a of agents) {
            void loadAgentBranch(a.id, a.transcriptPath, a.blockId);
        }
    }, [agents.map((a) => `${a.id}:${a.transcriptPath ?? ""}:${a.blockId ?? ""}`).join(",")]);

    // no-cascade guard (single constant key — the surface has one roster): mounting or switching to the
    // surface seeds silently, so only agents/terminals that arrive after mount fade in. See motiontokens.ts.
    const runIds = rows.flatMap((r) => (r.kind === "run" ? [runRowKey(r.run.runId)] : []));
    const rowIds = [...agents.map((a) => a.id), ...terminals.map((t) => t.id), ...jobs.map(jobRowKey), ...runIds];
    const entranceRef = useRef(initialEntranceState());
    const { animate: entranceIds } = computeEntrances(entranceRef.current, "agents", rowIds);
    const idsKey = rowIds.join(",");
    useLayoutEffect(() => {
        entranceRef.current = computeEntrances(entranceRef.current, "agents", rowIds).state;
    }, [idsKey]);

    return (
        <div data-agent-tree className="flex w-[248px] shrink-0 flex-col border-r border-border bg-surface">
            <div className="border-b border-edge-faint px-[16px] pb-[12px] pt-[16px]">
                <div className="flex items-center justify-between">
                    <h3 className="font-mono text-[10.5px] font-bold uppercase tracking-[.1em] text-ink-mid">Agents</h3>
                    <div className="flex items-center gap-[6px]">
                        {headerAttn > 0 ? <AskingBadge n={headerAttn} /> : null}
                        <span className="font-mono text-[10.5px] font-semibold text-muted">{total}</span>
                    </div>
                </div>
            </div>
            <div
                className="min-h-0 flex-1 overflow-y-auto p-[8px]"
                style={avatarOverTree ? { paddingBottom: AVATAR_SURFACE_REACH_PX + 20 } : undefined}
            >
                <AnimatePresence mode="popLayout" initial={false}>
                    {agents.length === 0 ? (
                        <motion.div key="agents-empty" layout="position">
                            <EmptyAgents model={model} />
                        </motion.div>
                    ) : null}
                    {visibleRows.map((r) => {
                        if (r.kind === "group") {
                            return (
                                <motion.div
                                    key={`g-${r.project}`}
                                    layout="position"
                                    className="flex items-center gap-[8px] px-[11px] pb-[6px] pt-[14px]"
                                >
                                    <span className="truncate font-mono text-[10.5px] font-bold uppercase tracking-[.1em] text-muted">
                                        {r.project}
                                    </span>
                                    <div className="h-px flex-1 bg-edge-mid" />
                                    {r.attn > 0 ? <AskingBadge n={r.attn} /> : null}
                                    <span className="font-mono text-[10.5px] font-semibold text-muted">{r.count}</span>
                                </motion.div>
                            );
                        }
                        // an agent's row keeps the agent's key wherever it moves (a worker folding into done, an
                        // agent nesting once its run loads), so the move animates instead of remounting
                        let key: string;
                        let body: React.ReactNode;
                        switch (r.kind) {
                            case "parent":
                                key = r.agent.id;
                                body = (
                                    <ParentRow
                                        model={model}
                                        agent={r.agent}
                                        depth={r.depth}
                                        jobs={placed.byAgent.get(r.agent.id)}
                                    />
                                );
                                break;
                            case "check":
                                key = r.agent.id;
                                body = (
                                    <StageRow
                                        model={model}
                                        agent={r.agent}
                                        stageRole={r.stageRole}
                                        outcome={CHECK_OUTCOME[r.state]}
                                        verdict={r.state}
                                        depth={r.depth}
                                    />
                                );
                                break;
                            case "conductor":
                                key = r.agent.id;
                                body = (
                                    <ParentRow
                                        model={model}
                                        agent={r.agent}
                                        conductor={{
                                            effort: r.effort,
                                            open: r.open,
                                            runs: r.runs,
                                            agents: r.agents,
                                            attn: r.attn,
                                            runsLive: r.runsLive,
                                        }}
                                        jobs={placed.byAgent.get(r.agent.id)}
                                    />
                                );
                                break;
                            case "landed":
                                key = `landed-${r.conductorId}`;
                                body = (
                                    <FoldRow
                                        glyph={<Check size={11} aria-hidden className="text-success" />}
                                        label={`${r.count} ${r.count === 1 ? "run" : "runs"} landed`}
                                        open={r.open}
                                        onToggle={() => toggleConductorLandedOpen(r.conductorId)}
                                    />
                                );
                                break;
                            case "lead":
                                key = r.agent.id;
                                body = (
                                    <ParentRow
                                        model={model}
                                        agent={r.agent}
                                        lead={{ run: r.run, open: r.open, live: r.live }}
                                        depth={r.depth}
                                        jobs={placed.byAgent.get(r.agent.id)}
                                    />
                                );
                                break;
                            case "run":
                                key = runRowKey(r.run.runId);
                                body = <RunRow model={model} run={r.run} open={r.open} live={r.live} depth={r.depth} />;
                                break;
                            case "worker":
                                key = r.agent?.id ?? `task-${r.run.runId}-${r.task.id}`;
                                body = (
                                    <WorkerRow
                                        model={model}
                                        run={r.run}
                                        task={r.task}
                                        agent={r.agent}
                                        gate={r.gate}
                                        nested={r.nested}
                                        focusKey={rowFocusKey(r)}
                                        depth={r.depth}
                                        extras={
                                            r.nested ? undefined : { count: r.extras ?? 0, open: r.extrasOpen ?? false }
                                        }
                                    />
                                );
                                break;
                            case "stage":
                                key = r.agent.id;
                                body = (
                                    <StageRow
                                        model={model}
                                        agent={r.agent}
                                        stageRole={r.stageRole}
                                        outcome={r.outcome}
                                        lens={r.lens}
                                        round={r.round}
                                        depth={r.depth}
                                    />
                                );
                                break;
                            case "final":
                                // the stage's own key before a verifier stands for it, then the session's
                                key = r.agent?.id ?? `final-${r.run.runId}`;
                                body = (
                                    <FinalRow
                                        model={model}
                                        run={r.run}
                                        agent={r.agent}
                                        focusKey={rowFocusKey(r)}
                                        depth={r.depth}
                                    />
                                );
                                break;
                            case "done":
                                key = `done-${r.run.runId}`;
                                body = (
                                    <FoldRow
                                        glyph={
                                            r.failedReviews > 0 ? (
                                                <span
                                                    data-fold-failed
                                                    className={cn(
                                                        "h-[7px] w-[7px] shrink-0 rounded-full",
                                                        STAGE_OUTCOME_DOT.failed
                                                    )}
                                                />
                                            ) : (
                                                <Check size={11} aria-hidden className="text-success" />
                                            )
                                        }
                                        label={doneFoldLabel(r)}
                                        open={r.open}
                                        onToggle={() => toggleRunDoneOpen(r.run.runId, r.open, r.count)}
                                        depth={r.depth}
                                    />
                                );
                                break;
                            case "job":
                                key = jobRowKey(r.job);
                                body = <JobRow model={model} job={r.job} depth={r.depth} />;
                                break;
                            case "queued":
                                key = `queued-${r.run.runId}`;
                                body = (
                                    <FoldRow
                                        glyph={
                                            <span className="h-[7px] w-[7px] shrink-0 rounded-full border border-muted" />
                                        }
                                        label={`${r.count} queued`}
                                        open={r.open}
                                        onToggle={() => toggleRunQueuedOpen(r.run.runId)}
                                        depth={r.depth}
                                    />
                                );
                                break;
                        }
                        // layout="position" so a subagent expand doesn't scale-distort the row — only its
                        // position animates on reflow. Must be the direct AnimatePresence child: popLayout
                        // measures it via ref to pop an exiting row out of flow (else its space lingers).
                        return (
                            <motion.div
                                key={key}
                                data-tree-row={r.kind}
                                data-job-under={r.kind === "job" ? r.under : undefined}
                                layout="position"
                                // a job's row moving to the agent that will hear its line reads as the same row
                                transition={r.kind === "job" ? JOB_MOVE : undefined}
                                variants={cardVariants}
                                initial={entranceIds.has(key) ? "initial" : false}
                                animate="animate"
                                exit="exit"
                            >
                                {body}
                            </motion.div>
                        );
                    })}
                </AnimatePresence>
            </div>
            {terminals.length > 0 ? (
                <div data-tree-terminals className="flex shrink-0 flex-col border-t border-edge-faint">
                    <div className="flex items-center gap-[8px] px-[19px] pb-[6px] pt-[12px]">
                        <span className="truncate font-mono text-[10.5px] font-bold uppercase tracking-[.1em] text-muted">
                            Terminals
                        </span>
                        <div className="h-px flex-1 bg-edge-mid" />
                        <span className="font-mono text-[10.5px] font-semibold text-muted">{terminals.length}</span>
                    </div>
                    {/* fixed height for ~4 two-line terminal rows (56px each), so the agents list above keeps a stable size */}
                    <div className="h-[232px] overflow-y-auto px-[8px] pb-[8px]">
                        <AnimatePresence mode="popLayout" initial={false}>
                            {terminals.map((t) => (
                                <motion.div
                                    key={t.id}
                                    layout="position"
                                    variants={cardVariants}
                                    initial={entranceIds.has(t.id) ? "initial" : false}
                                    animate="animate"
                                    exit="exit"
                                >
                                    <TerminalRow model={model} terminal={t} />
                                </motion.div>
                            ))}
                        </AnimatePresence>
                    </div>
                </div>
            ) : null}
        </div>
    );
});
