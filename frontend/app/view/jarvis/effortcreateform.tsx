// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0
//
// The New initiative window, in the New run window's frame. Ask me is paste-and-tick creation: one line per chunk
// in the textarea, live checkbox rows below, ticked lines become status=done at save (two RPCs — the chunk seed
// carries no status field). Autonomous sends a goal instead, and the create starts the initiative's conductor.

import { CrossFade } from "@/app/element/crossfade";
import { useLastShown } from "@/app/element/motionhooks";
import { composerReveal, errorNudge, microFade } from "@/app/element/motiontokens";
import { PaneReveal } from "@/app/element/panereveal";
import { DialogButton } from "@/app/modals/dialogbutton";
import { ModalShell } from "@/app/modals/modalshell";
import { atoms } from "@/app/store/global";
import { globalStore } from "@/app/store/jotaiStore";
import { RpcApi } from "@/app/store/wshclientapi";
import { TabRpcClient } from "@/app/store/wshrpcutil";
import { plural } from "@/app/view/agents/cockpitsurfacemodel";
import { projectListAtom } from "@/app/view/agents/projectsstore";
import { formatChordString } from "@/util/keysym";
import { cn, fireAndForget } from "@/util/util";
import { useAtomValue } from "jotai";
import { Check, X } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import {
    Fragment,
    useEffect,
    useMemo,
    useRef,
    useState,
    type Dispatch,
    type KeyboardEvent,
    type ReactNode,
    type SetStateAction,
} from "react";
import type { AgentsViewModel } from "../agents/agents";
import { APPROVAL_LABEL, EYEBROW, LauncherSegmented } from "../agents/runlauncher";
import { briefingStateAtom, stateRpcTimeoutMs } from "./briefingstore";
import { briefUndo } from "./briefundo";
import { parentChoices } from "./effortmodel";
import { setEffortDetails, type EffortDetails } from "./effortstore";
import { briefLaunchCommand } from "./initiativeworkaction";
import { openJiraSettings } from "./jiraactions";
import { fromLookupError, lookupLine, shouldLookUp, type LookupState } from "./jiralookup";
import { normalizeKey } from "./jiraticket";
import { APPROVAL_NOTE, bareOid, createInitiative, planCreate, type Approval, type FormField } from "./newinitiative";
import { openTarget } from "./openref";
import { ProjectChips } from "./projectchips";
import { TicketChip } from "./recordpicker";

export interface ParsedChunkLine {
    label: string;
    stage: string;
    checked: boolean;
}

// pure parse: one chunk per line, `Stage: chunk` groups it (split on the FIRST ": ", so a label may
// itself contain one after the stage). The preview shows stage headers, so a line that merely
// contains ": " is visible as a stage before anything is created. Ticks live in the form's state.
export function parseChunkLines(text: string): ParsedChunkLine[] {
    const lines: ParsedChunkLine[] = [];
    for (const raw of text.split("\n")) {
        const line = raw.trim();
        if (line === "") {
            continue;
        }
        const cut = line.indexOf(": ");
        const stage = cut > 0 ? line.slice(0, cut).trim() : "";
        const label = cut > 0 ? line.slice(cut + 2).trim() : line;
        lines.push({ label: label === "" ? line : label, stage: label === "" ? "" : stage, checked: false });
    }
    return lines;
}

const inputCls =
    "h-9 w-full rounded-[8px] border border-edge-mid bg-surface px-3 text-[13px] text-primary placeholder:text-muted outline-none focus:border-accent-700";
const textareaCls =
    "h-[220px] w-full rounded-[8px] border border-edge-mid bg-surface px-3 py-2.5 text-primary placeholder:text-muted outline-none focus:border-accent-700";

const LINE_TONE = { muted: "text-ink-mid", error: "text-error", faint: "text-muted", ok: "text-success" } as const;

interface EffortCreateFormProps {
    model: AgentsViewModel;
    onClose: () => void;
    // details mode: the same fields over an existing initiative; its chunks are edited in the plan
    edit?: { oref: string; details: EffortDetails };
    // a host that keeps the form mounted while closed, so ModalShell's exit plays, drives this
    open?: boolean;
}

// The form stays mounted under a closed ModalShell so its exit plays, so its state would outlive a close; a new key
// per open drops the last open's title, error and "Creating…", as unmounting it used to.
export function EffortCreateForm({ open = true, ...props }: EffortCreateFormProps) {
    const [session, setSession] = useState(0);
    const [wasOpen, setWasOpen] = useState(open);
    if (open !== wasOpen) {
        setWasOpen(open);
        if (open) {
            setSession((n) => n + 1);
        }
    }
    return <EffortCreateDialog key={session} open={open} {...props} />;
}

function EffortCreateDialog({ model, onClose, edit, open }: EffortCreateFormProps & { open: boolean }) {
    const [title, setTitle] = useState(edit?.details.title ?? "");
    const [project, setProject] = useState(edit?.details.project ?? "");
    const [ticket, setTicket] = useState(edit?.details.ticket ?? "");
    const [parent, setParent] = useState(edit?.details.parent ?? "");
    const [approval, setApproval] = useState<Approval>("ask");
    const [goal, setGoal] = useState("");
    const [text, setText] = useState("");
    const [lines, setLines] = useState<ParsedChunkLine[]>([]);
    const [submitting, setSubmitting] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [problems, setProblems] = useState<Partial<Record<FormField, string>>>({});
    const shownError = useLastShown(error);
    const autonomous = edit == null && approval === "autonomous";
    // keys the errors' nudge, so a second refusal with the same message still shakes
    const [failures, setFailures] = useState(0);
    const projects = useAtomValue(projectListAtom);
    const [lookup, setLookup] = useState<LookupState>({ kind: "idle" });
    // the key last looked up (the saved one, in details mode) and a counter so only the newest lookup lands
    const lookedUp = useRef(normalizeKey(edit?.details.ticket ?? ""));
    const lookupSeq = useRef(0);
    // the initiative this window already created, whose chunk follow-up failed
    const createdOid = useRef<string | null>(null);

    // re-parse on text change, keeping ticks by label so a tick survives edits elsewhere in the list
    useEffect(() => {
        setLines((prev) => {
            const ticks = new Map(prev.map((l) => [l.label, l.checked]));
            return parseChunkLines(text).map((l) => ({ ...l, checked: ticks.get(l.label) ?? false }));
        });
    }, [text]);

    const ticked = lines.filter((l) => l.checked).length;
    const isDupe = (l: ParsedChunkLine, i: number) => lines.findIndex((x) => x.label === l.label) !== i;
    const dupes = lines.some(isDupe);
    const stages = new Set(lines.map((l) => l.stage)).size;
    const canSubmit =
        !submitting &&
        title.trim() !== "" &&
        (edit != null || (autonomous ? goal.trim() !== "" && project.trim() !== "" : !dupes));

    // saving never waits on this or depends on it: the field is plain text either way
    const lookUpTicket = (): void => {
        const key = shouldLookUp(lookedUp.current, ticket, lookup);
        if (key == null) {
            if (normalizeKey(ticket) === "" && lookedUp.current !== "") {
                lookupSeq.current++;
                lookedUp.current = "";
                setLookup({ kind: "idle" });
            }
            return;
        }
        const mine = ++lookupSeq.current;
        lookedUp.current = key;
        setTicket(key);
        setLookup({ kind: "looking", key });
        RpcApi.JiraShowCommand(TabRpcClient, { key, via: "lookup" }, { timeout: stateRpcTimeoutMs })
            .then(
                (r): LookupState => ({
                    kind: "found",
                    key,
                    summary: r.ticket.summary,
                    type: r.ticket.type,
                    status: r.ticket.status,
                }),
                (e): LookupState => fromLookupError(key, e)
            )
            .then((next) => {
                if (mine === lookupSeq.current) {
                    setLookup(next);
                }
            });
    };
    const line = lookupLine(lookup);

    const submit = async (): Promise<void> => {
        // Ctrl+Enter reaches here without the button's canSubmit gate: a second press during the create RPC
        // would create the initiative twice
        if (submitting) {
            return;
        }
        if (edit != null) {
            setProblems(title.trim() === "" ? { title: "Title is required" } : {});
            if (title.trim() === "") {
                setFailures((n) => n + 1);
                return;
            }
            setError(null);
            setSubmitting(true);
            try {
                await setEffortDetails(edit.oref, edit.details, { title, project, ticket, parent });
                briefUndo.notify("Initiative updated");
                onClose();
            } catch (e) {
                setError(e instanceof Error ? e.message : String(e));
                setFailures((n) => n + 1);
                setSubmitting(false);
            }
            return;
        }
        const plan = planCreate(
            { approval, title, project, ticket, parent, goal, lines },
            { workspaceId: globalStore.get(atoms.workspaceId), runtime: briefLaunchCommand().runtime }
        );
        if ("problems" in plan) {
            setProblems(plan.problems);
            setFailures((n) => n + 1);
            return;
        }
        setProblems({});
        setError(null);
        setSubmitting(true);
        try {
            await createInitiative(
                plan,
                createdOid.current,
                {
                    create: (data) => RpcApi.EffortCreateCommand(TabRpcClient, data, { timeout: stateRpcTimeoutMs }),
                    mutate: (effortoid, ops) =>
                        RpcApi.EffortMutateCommand(
                            TabRpcClient,
                            { effortoid, ops, author: "you" },
                            { timeout: stateRpcTimeoutMs }
                        ),
                },
                (oid) => (createdOid.current = oid)
            );
            briefUndo.notify(
                autonomous
                    ? `Started the kickoff for “${title.trim()}”`
                    : `Created “${title.trim()}” · ${plural(lines.length, "chunk")}`
            );
            onClose();
            // a kickoff is a talk with the user, so it goes where that talk is
            if (autonomous) {
                fireAndForget(() => openTarget(model, { kind: "effort", effortId: createdOid.current }));
            }
        } catch (e) {
            // a conductor that could not start leaves an ordinary initiative behind (the server removes the
            // autonomy)
            const msg = e instanceof Error ? e.message : String(e);
            setError(
                createdOid.current == null
                    ? msg
                    : `Created the initiative, but its chunks’ stages and done marks did not apply: ${msg}. Create again retries them.`
            );
            setFailures((n) => n + 1);
            setSubmitting(false);
        }
    };

    return (
        <ModalShell
            open={open}
            onClose={onClose}
            onSubmit={() => void submit()}
            className="flex w-[min(960px,94vw)] flex-col"
        >
            <div
                data-new-initiative-window
                className="flex shrink-0 items-center gap-[10px] border-b border-border py-[13px] pl-[18px] pr-3"
            >
                <h2 className="m-0 flex-1 text-[15px] font-semibold text-primary">
                    {edit != null ? "Edit initiative" : "New initiative"}
                </h2>
                <button
                    type="button"
                    aria-label="Close"
                    onClick={onClose}
                    className="flex h-7 w-7 cursor-pointer items-center justify-center rounded-[7px] text-muted hover:bg-surface-hover hover:text-primary"
                >
                    <X size={15} strokeWidth={2} />
                </button>
            </div>
            <div className="grid h-[min(420px,64vh)] min-h-0 grid-cols-[380px_minmax(0,1fr)]">
                <div className="flex min-h-0 flex-col gap-5 overflow-y-auto border-r border-border px-[18px] py-4">
                    <Field label="Project">
                        {/* the project is optional for Ask me, so pressing the picked chip again clears it */}
                        <ProjectChips
                            names={projects.map((p) => p.name)}
                            picked={project || null}
                            recent={null}
                            onPick={(name) => setProject((cur) => (cur === name ? "" : name))}
                            columns={1}
                            allowCustom
                        />
                        <FieldError field="project" message={problems.project} failures={failures} />
                    </Field>
                    {edit == null ? (
                        <Field label="Approvals">
                            <LauncherSegmented
                                label="Approvals"
                                options={["ask", "autonomous"]}
                                labels={APPROVAL_LABEL}
                                value={approval}
                                onPick={(next) => {
                                    // a refusal of the other side's fields no longer applies
                                    setApproval(next);
                                    setProblems({});
                                }}
                            />
                            <span data-new-initiative-note className="text-[11.5px] leading-[1.45] text-muted">
                                {APPROVAL_NOTE[approval]}
                            </span>
                        </Field>
                    ) : null}
                    <Field label="Ticket">
                        <input
                            data-effort-field="ticket"
                            value={ticket}
                            onChange={(e) => setTicket(e.target.value)}
                            onBlur={lookUpTicket}
                            placeholder="optional"
                            className={cn(inputCls, "font-mono text-[12px]", line?.fieldError && "border-error/60")}
                        />
                        <JiraLookupLine
                            lookup={lookup}
                            line={line}
                            onConnect={() => {
                                onClose();
                                openJiraSettings(model);
                            }}
                        />
                    </Field>
                    <Field label="Parent initiative">
                        <ParentPicker
                            value={parent}
                            selfOid={edit != null ? bareOid(edit.oref) : null}
                            onChange={setParent}
                        />
                    </Field>
                </div>
                <div className="flex min-h-0 min-w-0 flex-col gap-3 overflow-y-auto px-[18px] py-4">
                    <div className="flex flex-col">
                        <input
                            autoFocus
                            aria-label="Title"
                            value={title}
                            onChange={(e) => setTitle(e.target.value)}
                            placeholder="e.g. Scenario gate clearance"
                            className={cn(inputCls, problems.title != null && "border-error/60")}
                        />
                        <FieldError field="title" message={problems.title} failures={failures} />
                    </div>
                    {edit != null ? (
                        <span className="text-[12px] text-ink-mid">
                            Chunks are edited in the plan: double-click to rename, the status pill to change status.
                        </span>
                    ) : (
                        <>
                            <PaneReveal open={!autonomous} variants={composerReveal}>
                                <ChunkList
                                    text={text}
                                    onText={setText}
                                    lines={lines}
                                    setLines={setLines}
                                    isDupe={isDupe}
                                    dupes={dupes}
                                    stages={stages}
                                    ticked={ticked}
                                />
                            </PaneReveal>
                            <PaneReveal open={autonomous} variants={composerReveal}>
                                <div className="flex flex-col gap-3">
                                    <div className="flex flex-col">
                                        <textarea
                                            data-effort-field="goal"
                                            aria-label="What the initiative should achieve"
                                            value={goal}
                                            onChange={(e) => setGoal(e.target.value)}
                                            placeholder="What should the initiative achieve?"
                                            className={cn(
                                                textareaCls,
                                                "resize-none text-[13px] leading-[1.5]",
                                                problems.goal != null && "border-error/60"
                                            )}
                                        />
                                        <FieldError field="goal" message={problems.goal} failures={failures} />
                                    </div>
                                    <span className="font-mono text-[10.5px] text-muted">
                                        the kickoff starts from this; the conductor splits the chunks
                                    </span>
                                </div>
                            </PaneReveal>
                        </>
                    )}
                </div>
            </div>
            <div className="flex shrink-0 items-center gap-3 border-t border-border px-[18px] py-[13px]">
                <PaneReveal open={error != null} variants={composerReveal} className="min-w-0 flex-1">
                    <motion.span
                        key={failures}
                        data-effort-error="save"
                        variants={errorNudge}
                        initial="initial"
                        animate="animate"
                        className="block truncate text-[12px] text-error"
                    >
                        {shownError}
                    </motion.span>
                </PaneReveal>
                {error != null ? null : edit == null ? (
                    <span data-new-initiative-summary className="min-w-0 flex-1 truncate text-[12px] text-muted">
                        Initiative
                        {project.trim() !== "" ? (
                            <>
                                {" in "}
                                <span className="font-mono text-[11px] text-ink-hi">{project.trim()}</span>
                            </>
                        ) : null}
                        {autonomous ? " · autonomous" : ""}
                    </span>
                ) : null}
                {/* nothing applies before Save, so Edit has no line here: ml-auto keeps the buttons right */}
                <DialogButton data-effort-cancel variant="secondary" hint="esc" onClick={onClose} className="ml-auto">
                    Cancel
                </DialogButton>
                <DialogButton
                    data-effort-submit
                    variant="primary"
                    hint={formatChordString("Cmd:Enter")}
                    disabled={!canSubmit}
                    onClick={() => void submit()}
                >
                    <CrossFade swapKey={edit == null && submitting ? "busy" : "idle"}>
                        {submitLabel(edit != null, autonomous, submitting)}
                    </CrossFade>
                </DialogButton>
            </div>
        </ModalShell>
    );
}

function submitLabel(editing: boolean, autonomous: boolean, submitting: boolean): string {
    if (editing) {
        return "Save changes";
    }
    if (submitting) {
        return autonomous ? "Starting…" : "Creating…";
    }
    return autonomous ? "Start kickoff" : "Create initiative";
}

function Field({ label, children }: { label: string; children: ReactNode }) {
    return (
        <div className="flex flex-col gap-2">
            <span className={EYEBROW}>{label}</span>
            {children}
        </div>
    );
}

// a refusal under its field, nudged in (moment 13); the strip collapses still reading it
function FieldError({ field, message, failures }: { field: FormField; message?: string; failures: number }) {
    const shown = useLastShown(message ?? null);
    return (
        <PaneReveal open={message != null} variants={composerReveal}>
            <motion.span
                key={failures}
                data-effort-error={field}
                variants={errorNudge}
                initial="initial"
                animate="animate"
                className="block pt-1 text-[11px] text-error"
            >
                {shown}
            </motion.span>
        </PaneReveal>
    );
}

function JiraLookupLine({
    lookup,
    line,
    onConnect,
}: {
    lookup: LookupState;
    line: ReturnType<typeof lookupLine>;
    onConnect: () => void;
}) {
    return (
        <AnimatePresence mode="wait" initial={false}>
            {lookup.kind === "idle" ? null : (
                <motion.div
                    key={lookup.kind}
                    data-jira-lookup={lookup.kind}
                    variants={microFade}
                    initial="initial"
                    animate="animate"
                    exit="exit"
                    className="-mt-1"
                >
                    {lookup.kind === "found" ? (
                        <div className="flex items-center gap-[9px] rounded-[7px] bg-surface px-[11px] py-[9px]">
                            <Check className="h-[13px] w-[13px] flex-none text-success" strokeWidth={2.4} aria-hidden />
                            <span className="min-w-0 flex-1 truncate text-[12.5px] text-secondary">
                                {lookup.summary}
                            </span>
                            <span className="flex-none text-[11.5px] text-muted">
                                {lookup.type} · {lookup.status}
                            </span>
                        </div>
                    ) : line != null ? (
                        <span className={cn("text-[12px] leading-normal", LINE_TONE[line.tone])}>
                            {line.text}
                            {line.connect ? (
                                <>
                                    {" "}
                                    <button
                                        type="button"
                                        data-jira-connect
                                        onClick={onConnect}
                                        className="cursor-pointer text-accent-soft hover:text-accent"
                                    >
                                        Connect Jira
                                    </button>
                                </>
                            ) : null}
                        </span>
                    ) : null}
                </motion.div>
            )}
        </AnimatePresence>
    );
}

// Ask me's writing: today's chunk list, one per line, with the tick-what's-done preview below
function ChunkList({
    text,
    onText,
    lines,
    setLines,
    isDupe,
    dupes,
    stages,
    ticked,
}: {
    text: string;
    onText: (text: string) => void;
    lines: ParsedChunkLine[];
    setLines: Dispatch<SetStateAction<ParsedChunkLine[]>>;
    isDupe: (l: ParsedChunkLine, i: number) => boolean;
    dupes: boolean;
    stages: number;
    ticked: number;
}) {
    return (
        <div className="flex flex-col gap-1.5">
            <textarea
                aria-label="Chunks, one per line"
                value={text}
                onChange={(e) => onText(e.target.value)}
                placeholder={"Phase 1: WAF posture scan\nPhase 1: Rule diff vs prod\nPhase 2: N1 box upgrade"}
                spellCheck={false}
                className={cn(textareaCls, "min-h-[110px] resize-y font-mono text-[11.5px] leading-[1.7]")}
            />
            <span className="font-mono text-[10.5px] text-muted">
                Stage: chunk to group · ticked lines save as already done
            </span>
            {lines.length > 0 ? (
                <>
                    <div className="flex items-center gap-2">
                        <span className={cn("font-mono text-[10.5px]", dupes ? "text-error" : "text-ink-mid")}>
                            {dupes
                                ? "duplicate chunk labels"
                                : `${lines.length} chunks · ${stages} stage${stages === 1 ? "" : "s"} · ${ticked} done`}
                        </span>
                        <span className="flex-1" />
                        <span className="font-mono text-[10.5px] text-muted">tick what's already done</span>
                    </div>
                    <div className="flex max-h-[170px] flex-col overflow-y-auto rounded-[7px] border border-edge-faint bg-surface px-2 py-1.5">
                        {lines.map((l, i) => (
                            <Fragment key={l.label + ":" + i}>
                                {/* a header on every stage change, including the first unstaged
                                                line after a staged run (design L1672) */}
                                {l.stage !== (i === 0 ? "" : lines[i - 1].stage) ? (
                                    <StageHeader label={l.stage || "unstaged"} />
                                ) : null}
                                <button
                                    type="button"
                                    data-chunk-tick
                                    aria-pressed={l.checked}
                                    onClick={() =>
                                        setLines((prev) =>
                                            prev.map((x, j) => (j === i ? { ...x, checked: !x.checked } : x))
                                        )
                                    }
                                    className="flex w-full cursor-pointer items-center gap-2 rounded-[4px] px-1 py-[3px] text-left hover:bg-surface-hover"
                                >
                                    <span
                                        className={cn(
                                            "flex h-[13px] w-[13px] flex-none items-center justify-center rounded-[3px] border text-background",
                                            l.checked ? "border-success bg-success" : "border-edge-strong"
                                        )}
                                    >
                                        {l.checked ? (
                                            <Check className="h-[11px] w-[11px]" strokeWidth={3} aria-hidden />
                                        ) : null}
                                    </span>
                                    <span
                                        className={cn(
                                            "min-w-0 flex-1 truncate font-mono text-[11.5px]",
                                            l.checked ? "text-ink-mid line-through" : "text-primary"
                                        )}
                                    >
                                        {l.label}
                                    </span>
                                    {isDupe(l, i) ? (
                                        <span className="flex-none font-mono text-[10.5px] text-error">duplicate</span>
                                    ) : null}
                                </button>
                            </Fragment>
                        ))}
                    </div>
                </>
            ) : null}
        </div>
    );
}

const PARENT_ROWS = 6;

// Type to filter the live initiatives by title or ticket, modelled on RecordPicker. The value is the bare
// oid; the briefing's efforts are read here because the New form mounts outside the Brief.
function ParentPicker({
    value,
    selfOid,
    onChange,
}: {
    value: string;
    selfOid: string | null;
    onChange: (oid: string) => void;
}) {
    const efforts = useAtomValue(briefingStateAtom).snapshot?.state.efforts;
    const [q, setQ] = useState("");
    const [open, setOpen] = useState(false);
    const matches = useMemo(() => parentChoices(efforts ?? [], q, selfOid, PARENT_ROWS), [efforts, q, selfOid]);
    const oid = bareOid(value);
    if (oid !== "") {
        const chosen = efforts?.find((c) => bareOid(c.oref) === oid);
        return (
            <div data-effort-parent-chosen={oid} className={cn(inputCls, "flex items-center gap-2")}>
                <span className="min-w-0 flex-1 truncate">{chosen?.title ?? oid}</span>
                <button
                    type="button"
                    data-effort-parent-clear
                    aria-label="Clear parent initiative"
                    onClick={() => onChange("")}
                    className="flex-none cursor-pointer text-muted hover:text-primary"
                >
                    <X className="h-3 w-3" aria-hidden />
                </button>
            </div>
        );
    }
    const pick = (oref: string) => {
        onChange(bareOid(oref));
        setQ("");
        setOpen(false);
    };
    // stopped here because ModalShell listens on window: the form would otherwise close with its Escape
    const onKeyDown = (e: KeyboardEvent) => {
        if (e.key === "Escape") {
            e.stopPropagation();
            setQ("");
            setOpen(false);
        } else if (e.key === "Enter" && !e.ctrlKey && !e.metaKey && open && matches.length > 0) {
            e.preventDefault();
            pick(matches[0].oref);
        }
    };
    return (
        <div className="flex flex-col gap-1">
            <input
                data-effort-field="parent"
                value={q}
                onChange={(e) => {
                    setQ(e.target.value);
                    setOpen(true);
                }}
                onFocus={() => setOpen(true)}
                onBlur={() => setOpen(false)}
                onKeyDown={onKeyDown}
                placeholder="optional · type a title or ticket"
                aria-label="Parent initiative"
                className={inputCls}
            />
            {open ? (
                matches.length === 0 ? (
                    <span className="px-1 font-mono text-[10.5px] text-muted">
                        {efforts == null ? "Initiatives load with the Brief" : "No initiative matches"}
                    </span>
                ) : (
                    <div data-effort-parent-list className="flex flex-col gap-px">
                        {matches.map((c) => (
                            <button
                                key={c.oref}
                                type="button"
                                data-effort-parent-row={bareOid(c.oref)}
                                // mousedown, so the pick lands before the input's blur closes the list
                                onMouseDown={(e) => {
                                    e.preventDefault();
                                    pick(c.oref);
                                }}
                                className="flex cursor-pointer items-center gap-2 rounded-[7px] px-2 py-1 text-left transition-colors duration-[140ms] hover:bg-surface-hover"
                            >
                                <span className="min-w-0 flex-1 truncate text-[11.5px] text-secondary">{c.title}</span>
                                <TicketChip ticket={c.ticket} />
                            </button>
                        ))}
                    </div>
                )
            ) : null}
        </div>
    );
}

function StageHeader({ label }: { label: string }) {
    return (
        <div className="px-1 pb-0.5 pt-1.5 font-mono text-[10.5px] font-bold uppercase tracking-[.08em] text-ink-mid">
            {label}
        </div>
    );
}
