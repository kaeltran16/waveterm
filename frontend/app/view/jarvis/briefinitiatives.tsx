// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0
//
// Initiatives: one row per initiative under its project's heading. A row opens the initiative's tab in Hub's pane
// (hubinitiativetab.tsx) and reads selected while that tab is the one shown.

import { useChangeFlash } from "@/app/element/motionhooks";
import { cardVariants, changeFlashClass, MOTION, paneReveal } from "@/app/element/motiontokens";
import { PaneReveal } from "@/app/element/panereveal";
import { getSettingsKeyAtom } from "@/app/store/global";
import { cn } from "@/util/util";
import { useAtomValue } from "jotai";
import { ChevronRight, Infinity as ConductorMark, Pause } from "lucide-react";
import { AnimatePresence, motion, type Variants } from "motion/react";
import { Fragment, type ReactNode } from "react";
import type { AutonomyFace } from "./autonomymodel";
import type { InitiativeGroup, InitiativeGroupRow, InitiativeGroups } from "./briefinitiativegroups";
import { initiativeLineId } from "./briefmutations";
import { couldNotRead, filterSlot, keyOf, LegMissing, NoMatch, Region, REGIONS } from "./briefprimitives";
import { initiativeStats, type BriefLine } from "./briefrows";
import { BODY_LINK, CURSOR_RING, cursorAttrs, LINK_BTN, MONO_FAINT, TONE_PILL, TONE_TEXT } from "./briefstyle";
import type { InitiativeResume } from "./initiativework";
import { ticketUrl } from "./jiraticket";
import { ProgressBar } from "./progressbar";
import { TicketKeyLink } from "./ticketbarview";

// A group's reveal clips only while its height animates, so nothing hanging past a row's edge is cut off once open.
const groupReveal: Variants = {
    initial: { ...(paneReveal.initial as object), overflow: "hidden" },
    animate: { ...(paneReveal.animate as object), transitionEnd: { overflow: "visible" } },
    exit: { ...(paneReveal.exit as object), overflow: "hidden" },
};

// what a row, a heading or a divider does when the list around it changes: it slides to its new place
const REFLOW = {
    // position, not full layout: a group's reveal owns its own height animation, and a size-animating parent would
    // re-project that growth as a scale, stretching the rows it just revealed
    layout: "position",
    transition: { duration: MOTION.durMacro, ease: MOTION.easeFluid },
} as const;

// a heading's counts, the conductors' in the accent its rows wear
function Stats({ parts, conductors }: { parts: string[]; conductors: boolean }) {
    return parts.map((part, i) => (
        <Fragment key={part}>
            {i > 0 ? " · " : ""}
            <span className={cn(i === 0 && conductors && "text-accent-soft")}>{part}</span>
        </Fragment>
    ));
}

function GroupHead({ group, onToggle }: { group: InitiativeGroup; onToggle: () => void }) {
    return (
        <div
            data-jarvis-initiative-group={group.label}
            className="mb-[3px] flex items-baseline gap-2.5 border-b border-border px-[11px] pb-[5px]"
        >
            <span
                className={cn(
                    "min-w-0 truncate text-[13.5px] font-semibold",
                    group.project === "" ? "text-ink-mid" : "text-ink-hi"
                )}
            >
                {group.label}
            </span>
            <span data-jarvis-group-count className="flex-none font-mono text-[10.5px] text-ink-mid">
                {group.count}
            </span>
            <span data-jarvis-group-stats className={cn("flex-none", MONO_FAINT)}>
                <Stats parts={initiativeStats(group)} conductors={false} />
            </span>
            <span className="flex-1" />
            {group.moreLabel !== "" ? (
                <button
                    type="button"
                    data-jarvis-group-more={group.open ? "less" : "more"}
                    aria-expanded={group.open}
                    onClick={onToggle}
                    className={cn(BODY_LINK, "flex-none self-auto")}
                >
                    {group.moreLabel}
                </button>
            ) : null}
        </div>
    );
}

// A group's rows in their drawn order. The rows its control reveals sit in panes of their own, so they open and
// close as one reveal while the rest stay put.
function GroupRows({ group, row }: { group: InitiativeGroup; row: (r: InitiativeGroupRow) => ReactNode }) {
    const quietAt = group.quietFrom != null ? group.rows[group.quietFrom] : null;
    const list = (archived: boolean, extra: boolean) =>
        group.rows
            .filter((r) => r.archived === archived && (r.extra === true) === extra)
            .flatMap((r) => [
                r === quietAt ? (
                    <motion.div
                        key="quiet"
                        {...REFLOW}
                        data-jarvis-quiet-divider
                        className="flex items-center gap-2.5 px-[11px] pb-1 pt-2 font-mono text-[10.5px] text-ink-faint"
                    >
                        <span>quiet 7d+</span>
                        <span>{group.quiet}</span>
                        <span className="h-px flex-1 bg-edge-faint" />
                    </motion.div>
                ) : null,
                row(r),
            ]);
    return [false, true].map((archived) => {
        const extra = list(archived, true);
        return (
            <Fragment key={archived ? "archived" : "live"}>
                <AnimatePresence initial={false}>{list(archived, false)}</AnimatePresence>
                <PaneReveal open={extra.length > 0} variants={groupReveal} className="flex flex-col gap-0.5">
                    <AnimatePresence initial={false}>{extra}</AnimatePresence>
                </PaneReveal>
            </Fragment>
        );
    });
}

export function InitiativesRegion({
    groups,
    lines,
    empty,
    missing,
    only,
    onOnly,
    projects,
    filtering,
    entering,
    fresh,
    cursor,
    selected,
    resumeOf,
    onWork,
    onRunAutonomously,
    onContextMenu,
    onOpen,
    onToggleGroup,
    foldedOpen,
    onToggleFolded,
    archived,
    showArchived,
    onToggleArchived,
}: {
    groups: InitiativeGroups;
    // the drawn initiatives' lines, in the groups' order
    lines: BriefLine[];
    empty: boolean;
    // the snapshot could not read the efforts leg, so the absence of an initiative proves nothing
    missing: boolean;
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
    // the line id of the initiative whose tab Hub's pane shows
    selected: string | null;
    resumeOf: (l: BriefLine) => InitiativeResume | undefined;
    onWork: (l: BriefLine) => void;
    // a live initiative outside the conductor's mode offers it (startAutonomy)
    onRunAutonomously: (l: BriefLine) => void;
    onContextMenu: (l: BriefLine, ev: React.MouseEvent) => void;
    onOpen: (l: BriefLine, e: React.MouseEvent) => void;
    onToggleGroup: (project: string) => void;
    foldedOpen: boolean;
    onToggleFolded: () => void;
    archived: number;
    showArchived: boolean;
    onToggleArchived: () => void;
}) {
    const project = projects.picked;
    const lineOf = new Map(lines.map((l) => [l.id, l]));
    const folded = new Set(groups.folded.map((f) => f.project));
    const row = (r: InitiativeGroupRow) => {
        const l = lineOf.get(initiativeLineId(r.card.oref));
        return l == null ? null : (
            <motion.div
                key={l.id}
                {...REFLOW}
                variants={cardVariants}
                initial={entering.has(keyOf(l)) ? "initial" : false}
                animate="animate"
                exit="exit"
            >
                <InitiativeRow
                    line={l}
                    focused={cursor === l.id}
                    fresh={fresh.has(keyOf(l))}
                    selected={l.id === selected}
                    resume={resumeOf(l)}
                    onWork={() => onWork(l)}
                    onRunAutonomously={() => onRunAutonomously(l)}
                    onContextMenu={(ev) => onContextMenu(l, ev)}
                    onOpen={(e) => onOpen(l, e)}
                />
            </motion.div>
        );
    };
    return (
        <Region
            id="initiatives"
            count={groups.head.count}
            empty={empty}
            absent={missing ? couldNotRead("initiatives") : undefined}
            gap="gap-3.5"
            meta={
                // counts off a leg that failed would read as fact
                missing ? "" : <Stats parts={initiativeStats(groups.head)} conductors={groups.head.conductors > 0} />
            }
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
            <div className="flex flex-col gap-3.5">
                {missing ? <LegMissing what="initiatives" /> : null}
                {groups.head.count === 0 ? (
                    filtering || project != null ? (
                        <NoMatch />
                    ) : missing ? null : (
                        <span className="px-[11px] py-0.5 text-[12.5px] text-ink-mid">
                            {REGIONS.initiatives.absent}
                        </span>
                    )
                ) : null}
                {groups.groups.length > 0 ? (
                    <div className="flex flex-col">
                        <AnimatePresence initial={false}>
                            {groups.groups.map((g, i) => (
                                <motion.div
                                    key={g.project}
                                    variants={groupReveal}
                                    initial={folded.has(g.project) ? "initial" : false}
                                    animate="animate"
                                >
                                    <div className={cn("flex flex-col gap-0.5", i > 0 && "pt-[18px]")}>
                                        {groups.flat ? null : (
                                            <motion.div {...REFLOW}>
                                                <GroupHead group={g} onToggle={() => onToggleGroup(g.project)} />
                                            </motion.div>
                                        )}
                                        <GroupRows group={g} row={row} />
                                    </div>
                                </motion.div>
                            ))}
                        </AnimatePresence>
                    </div>
                ) : null}
                {folded.size > 0 ? (
                    <div
                        data-jarvis-folded-projects
                        className={cn("flex items-baseline gap-2.5 px-[11px] py-0.5", MONO_FAINT)}
                    >
                        <button
                            type="button"
                            aria-expanded={foldedOpen}
                            onClick={onToggleFolded}
                            className={cn(BODY_LINK, "flex-none self-auto")}
                        >
                            {foldedOpen
                                ? "Show fewer projects"
                                : `${folded.size} more project${folded.size === 1 ? "" : "s"}`}
                        </button>
                        {foldedOpen ? null : (
                            <span className="min-w-0">
                                {groups.folded.map((f) => `${f.label} ${f.count}`).join(" · ")}
                            </span>
                        )}
                    </div>
                ) : null}
                {archived > 0 ? (
                    <button
                        type="button"
                        data-jarvis-brief-archived={showArchived ? "hide" : "show"}
                        onClick={onToggleArchived}
                        className={cn(LINK_BTN, "mx-[11px]")}
                    >
                        {showArchived ? "Hide archived" : `Show ${archived} archived`}
                    </button>
                ) : null}
            </div>
        </Region>
    );
}

const ROW_ACT =
    "flex flex-none cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-[6px] border px-[9px] py-[3px] font-mono text-[10.5px] font-semibold text-accent-soft hover:text-accent-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent";

// Work on / Go to it and Run autonomously. They float over the state and age columns on the row's own fill and show
// by opacity, so they reserve no column, the row never reflows under the cursor, and a hidden one can still be
// tabbed to. min-w covers both columns when Go to it stands alone.
function RowActions({
    resume,
    focused,
    onWork,
    onRunAutonomously,
}: {
    resume: InitiativeResume;
    focused: boolean;
    onWork: () => void;
    onRunAutonomously: () => void;
}) {
    const go = resume.kind === "go";
    const act = (fn: () => void) => (e: React.MouseEvent) => {
        e.stopPropagation();
        fn();
    };
    return (
        <span
            data-jarvis-initiative-actions
            className={cn(
                "absolute right-7 top-[5px] flex min-w-[148px] items-center justify-end gap-1.5 bg-inherit pl-3.5 opacity-0 transition-opacity duration-[140ms] group-focus-within:opacity-100 group-hover:opacity-100 motion-reduce:transition-none",
                focused && "opacity-100"
            )}
        >
            {go ? null : (
                <button
                    type="button"
                    data-jarvis-run-autonomously
                    title="Start a kickoff; then the conductor works it alone"
                    onClick={act(onRunAutonomously)}
                    className={cn(ROW_ACT, "border-accent/35 bg-surface-raised")}
                >
                    <ConductorMark size={12} strokeWidth={2.2} aria-hidden className="flex-none text-accent" />
                    Run autonomously
                </button>
            )}
            <button
                type="button"
                data-jarvis-work-on={resume.kind}
                title={go ? "Go to the agent open on this initiative (w)" : "Work on this in a new agent (w)"}
                onClick={act(onWork)}
                className={cn(
                    ROW_ACT,
                    go
                        ? "border-success/45 bg-success/12 text-success hover:text-success"
                        : "border-accent/45 bg-accentbg"
                )}
            >
                {go ? "Go to it" : "Work on"}
            </button>
        </span>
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

// a row's second line, lined up under the title past the progress column
const SECOND_LINE = cn("flex min-w-0 items-baseline gap-2 pl-[105px] pr-[150px]", MONO_FAINT);

// the line under an autonomous initiative's title: the conductor's latest move, or who paused it and when
function AutonomyLine({ face }: { face: AutonomyFace }) {
    return (
        <div data-jarvis-autonomy-line className={cn(SECOND_LINE, "text-ink-mid")}>
            <span className={cn("flex-none", face.who === "conductor" && "text-accent-soft")}>{face.who}</span>
            {face.when !== "" ? <span className="flex-none">{face.when}</span> : null}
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
    selected,
    resume,
    onOpen,
    onWork,
    onRunAutonomously,
    onContextMenu,
}: {
    line: BriefLine;
    focused: boolean;
    fresh: boolean;
    // its tab is the one Hub's pane shows
    selected: boolean;
    // what Work on does; absent on an archived initiative, which is one line with no actions
    resume?: InitiativeResume;
    onOpen: (e: React.MouseEvent) => void;
    onWork: () => void;
    onRunAutonomously: () => void;
    onContextMenu?: (e: React.MouseEvent) => void;
}) {
    const p = line.progress ?? { done: 0, total: 0, pct: 0 };
    const site = useAtomValue(getSettingsKeyAtom("jira:site"));
    const ticket = line.ticket ?? "";
    const auto = line.autonomy;
    // the conductor moving the initiative to another state washes the word once
    const stateFlash = useChangeFlash(auto?.state);
    const settledTone = auto != null && line.stateTone !== "ok" ? "accent" : "success";
    return (
        <div
            role="button"
            tabIndex={-1}
            aria-pressed={selected}
            aria-label={`Open ${line.title}`}
            data-jarvis-brief-row="initiative"
            {...cursorAttrs(focused)}
            onClick={onOpen}
            onContextMenu={onContextMenu}
            className={cn(
                "group relative flex cursor-pointer flex-col gap-[3px] border px-[11px]",
                auto != null ? "py-2" : "py-[7px]",
                selected
                    ? "rounded-[9px] border-border bg-surface-selected"
                    : auto != null
                      ? "rounded-[9px] border-accent/28 bg-surface-raised hover:bg-surface-hover"
                      : // an opaque fill, which the floating actions inherit
                        "rounded-[9px] border-transparent border-b-edge-faint bg-background hover:bg-surface-hover",
                focused && CURSOR_RING,
                fresh && "fresh-mark"
            )}
        >
            <div className="flex min-w-0 items-center gap-[13px]">
                <span className="flex w-[92px] flex-none items-center gap-[7px]">
                    <ProgressBar
                        pct={p.pct}
                        tone={line.stateTone === "asking" ? "asking" : settledTone}
                        // the default track is all but the selected row's fill, so an empty bar would vanish
                        className={cn("h-1 min-w-0 flex-1 rounded-[2px]", selected && "bg-edge-strong")}
                    />
                    <span className="flex-none font-mono text-[10.5px] text-ink-mid">
                        {p.done}/{p.total}
                    </span>
                </span>
                {auto != null ? (
                    <ConductorMark
                        size={14}
                        strokeWidth={2.2}
                        aria-hidden
                        data-jarvis-initiative-conductor
                        className="-mr-[5px] flex-none text-accent-soft"
                    />
                ) : null}
                <span
                    data-jarvis-initiative-title
                    title={line.title}
                    className={cn(
                        "min-w-0 truncate text-[13px]",
                        auto != null ? "font-medium text-primary" : "text-ink-hi"
                    )}
                >
                    {line.title}
                </span>
                {ticket !== "" ? (
                    <TicketKeyLink
                        ticketKey={ticket}
                        url={ticketUrl(site, ticket)}
                        className="flex-none font-mono text-[11px]"
                        plainClassName="flex-none font-mono text-[11px] text-ink-mid"
                    />
                ) : null}
                <span className="flex-1" />
                {auto != null ? (
                    <span className="flex w-24 flex-none justify-end">
                        <span
                            data-jarvis-initiative-state={auto.state}
                            className={cn(
                                "flex items-center gap-1.5 rounded-full border px-[9px] py-px font-mono text-[10.5px] font-semibold",
                                TONE_PILL[auto.tone],
                                stateFlash && changeFlashClass
                            )}
                        >
                            <AutonomyMark mark={auto.mark} />
                            {auto.state}
                        </span>
                    </span>
                ) : (
                    <span
                        data-jarvis-initiative-word
                        className={cn(
                            "w-[84px] flex-none truncate text-right font-mono text-[11px] font-semibold",
                            TONE_TEXT[line.stateTone]
                        )}
                    >
                        {line.state}
                    </span>
                )}
                <span data-jarvis-initiative-age className="w-9 flex-none text-right font-mono text-[11px] text-muted">
                    {line.age}
                </span>
                <ChevronRight size={12} aria-hidden className="flex-none text-muted" />
            </div>
            {auto != null ? (
                <AutonomyLine face={auto} />
            ) : resume != null && (resume.open !== "" || line.note !== "") ? (
                <div data-jarvis-initiative-next className={SECOND_LINE}>
                    {resume.open !== "" ? (
                        <span className="flex flex-none items-center gap-[5px] text-success">
                            <span className="h-1.5 w-1.5 rounded-full bg-success" />
                            {resume.open}
                        </span>
                    ) : (
                        <span className="flex-none text-ink-faint">next</span>
                    )}
                    <span title={line.note} className="min-w-0 truncate">
                        {line.note}
                    </span>
                </div>
            ) : null}
            {/* a conductor's row has nothing to start */}
            {auto == null && resume != null ? (
                <RowActions resume={resume} focused={focused} onWork={onWork} onRunAutonomously={onRunAutonomously} />
            ) : null}
        </div>
    );
}
