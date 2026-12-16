// frontend/app/view/code/codereviewbar.tsx
// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

// The review's toolbar controls, shown only while the project has comments: how many (which opens the list),
// Send review and Clear. A review spans the project like a PR spans files, so the count is the project's total.
// After a send to an agent, Diff's sent note shows until the next comment, even with no comments left.

import { COPY_HOLD_MS, type CopyState } from "@/app/element/copyfeedback";
import { PopoverReveal } from "@/app/element/popoverreveal";
import { useEscapeClose } from "@/app/hook/useEscapeClose";
import { globalStore } from "@/app/store/jotaiStore";
import type { AgentsViewModel } from "@/app/view/agents/agents";
import type { AgentVM } from "@/app/view/agents/agentsviewmodel";
import { SentNote } from "@/app/view/agents/commentsendbar";
import { projectsAtom } from "@/app/view/agents/projectsstore";
import { cn } from "@/util/util";
import { useAtom, useAtomValue } from "jotai";
import { MessageSquare, Send, Trash2, X } from "lucide-react";
import { useCallback, useEffect, useRef, useState, type RefObject } from "react";
import { AgentPicker, dropHeldEnter, useListOpener } from "./codeagentpicker";
import { handoffProjectName, liveAgentsForProject } from "./codehandoff";
import { projectComments, reviewListRows } from "./codereview";
import {
    codeReviewOpenListAtom,
    codeReviewsAtom,
    codeSentNoteAtom,
    confirmClearReview,
    deleteComment,
    sendReview,
} from "./codereviewstore";
import { codeProjectAtom, codeWorktreesAtom, openInCode, registeredProjects } from "./codestore";
import { focusCodeEditor } from "./codeviewer";

const BUTTON =
    "flex flex-none cursor-pointer items-center gap-1 rounded-[8px] border border-border bg-surface px-2 py-1 text-[12px] text-secondary hover:text-primary";
const POPOVER =
    "absolute right-0 top-[calc(100%+6px)] z-[60] overflow-hidden rounded-[10px] border border-border bg-surface p-2 shadow-popover-md";
const SEND_LABEL: Record<CopyState, string> = { idle: "Send review", copied: "Copied", failed: "Copy failed" };

// A sent review takes the bar away, and with it the focus a closing list gave back to one of its buttons. A
// ref's cleanup is the last code to run before the button leaves the page, while it still has the focus to pass on.
function usePassesFocusOn(buttonRef: RefObject<HTMLButtonElement | null>) {
    return useCallback((button: HTMLButtonElement) => {
        buttonRef.current = button;
        return () => {
            buttonRef.current = null;
            if (document.activeElement === button) {
                focusCodeEditor();
            }
        };
    }, []);
}

export function CodeReviewBar({ model }: { model: AgentsViewModel }) {
    const project = useAtomValue(codeProjectAtom);
    const reviews = useAtomValue(codeReviewsAtom);
    const registry = useAtomValue(projectsAtom);
    const worktrees = useAtomValue(codeWorktreesAtom);
    const agents = useAtomValue(model.agentsAtom);
    const notes = useAtomValue(codeSentNoteAtom);
    const [openList, setOpenList] = useAtom(codeReviewOpenListAtom);
    const open = openList === "send";
    const listOpen = openList === "comments";
    const [error, setError] = useState<string | null>(null);
    const [copyState, setCopyState] = useState<CopyState>("idle");
    const sendRef = useRef<HTMLButtonElement>(null);
    const listRef = useRef<HTMLButtonElement>(null);
    const attachSend = usePassesFocusOn(sendRef);
    const attachList = usePassesFocusOn(listRef);
    const close = () => setOpenList(null);
    useEscapeClose(open, close, sendRef);
    useEscapeClose(listOpen, close, listRef);
    const keepListOpener = useListOpener(listOpen);
    // module-scoped so Alt+Shift+M can open the send list, which would otherwise reopen on the way back to Code
    useEffect(() => () => globalStore.set(codeReviewOpenListAtom, null), []);

    const comments = project == null ? [] : projectComments(reviews, project.path);
    const count = comments.length;
    const hidden = project == null || count === 0;
    // the bar stays mounted while it draws nothing: a popover left open would keep its Escape and its backdrop
    // live with nothing on screen, and reappear open with the next comment
    useEffect(() => {
        // Send to agent may be open when a sent review takes the bar away: that list is not the bar's to close
        if (hidden && (open || listOpen)) {
            close();
        }
    }, [hidden]);
    const note = project == null ? undefined : notes[project.path];
    const sent = note != null ? <SentNote {...note} className="h-auto px-0" /> : null;
    if (hidden) {
        return sent;
    }
    const projectName = handoffProjectName(
        project,
        registeredProjects(registry),
        worktrees.find((wt) => wt.ismain)?.path ?? null
    );
    const targets = liveAgentsForProject(agents, projectName);

    const send = async (target: AgentVM | null) => {
        close();
        const res = await sendReview(target, projectName);
        setError("message" in res ? res.message : null);
        if (target == null) {
            setCopyState(res.ok ? "copied" : "failed");
            window.setTimeout(() => setCopyState("idle"), COPY_HOLD_MS);
        }
    };

    const openRow = (path: string, line: number) => {
        close();
        void openInCode(model, { projectPath: project.path, rel: path, line });
    };

    const toggleList = () => {
        if (listOpen) {
            close();
            return;
        }
        keepListOpener();
        setOpenList("comments");
    };

    return (
        <div className="flex flex-none items-center gap-1.5">
            {sent}
            <div className="relative">
                <button
                    ref={attachList}
                    type="button"
                    data-code-review-count={count}
                    title={`${count} review comment${count === 1 ? "" : "s"} in this project`}
                    onKeyDown={dropHeldEnter} // the focus stays here, so a held Enter would toggle the list
                    onClick={toggleList}
                    className="flex flex-none cursor-pointer items-center gap-1 rounded-[6px] px-1 py-0.5 text-[12px] text-accent-soft hover:bg-accent/10"
                >
                    <MessageSquare size={13} strokeWidth={1.8} />
                    {count}
                </button>
                {listOpen ? <div className="fixed inset-0 z-50" onClick={close} /> : null}
                <PopoverReveal open={listOpen} origin="top right" className={cn(POPOVER, "w-[320px]")}>
                    <div data-code-review-list className="max-h-[46vh] overflow-y-auto">
                        {reviewListRows(comments).map((row) => (
                            <div
                                key={row.id}
                                data-code-review-row={row.label}
                                className="flex items-start gap-1 rounded-[6px] hover:bg-accent/10"
                            >
                                <button
                                    type="button"
                                    onClick={() => openRow(row.path, row.line)}
                                    className="flex min-w-0 flex-1 cursor-pointer flex-col items-start px-2 py-1 text-left"
                                >
                                    <span className="max-w-full truncate font-mono text-[10.5px] text-muted">
                                        {row.label}
                                    </span>
                                    <span className="max-w-full truncate text-[11.5px] text-secondary">{row.note}</span>
                                </button>
                                <button
                                    type="button"
                                    aria-label="Delete comment"
                                    title="Delete comment"
                                    onClick={() => deleteComment(row.id)}
                                    className="mr-1 mt-1 flex-none cursor-pointer rounded-[4px] p-0.5 text-muted hover:text-error"
                                >
                                    <X size={12} strokeWidth={2} />
                                </button>
                            </div>
                        ))}
                    </div>
                </PopoverReveal>
            </div>
            <div className="relative">
                <button
                    ref={attachSend}
                    type="button"
                    data-code-review-send
                    title="Send the review (Alt+Shift+M)"
                    onKeyDown={dropHeldEnter} // closing the list puts the focus back here, so a held Enter would reopen it
                    onClick={() => {
                        setError(null);
                        setOpenList(open ? null : "send");
                    }}
                    className={cn(
                        BUTTON,
                        copyState === "copied" && "text-accent-soft",
                        copyState === "failed" && "text-error"
                    )}
                >
                    <Send size={13} strokeWidth={1.8} />
                    <span>{SEND_LABEL[copyState]}</span>
                </button>
                {open ? <div className="fixed inset-0 z-50" onClick={close} /> : null}
                <PopoverReveal open={open} origin="top right" className={cn(POPOVER, "w-[260px]")}>
                    <AgentPicker
                        targets={targets}
                        onPick={(t) => void send(t)}
                        emptyLabel="Copy review"
                        onEmpty={() => void send(null)}
                    />
                </PopoverReveal>
            </div>
            <button
                type="button"
                data-code-review-clear
                title="Clear every comment in this project"
                aria-label="Clear review"
                onClick={confirmClearReview}
                className={BUTTON}
            >
                <Trash2 size={13} strokeWidth={1.8} />
            </button>
            {error != null ? (
                <span role="alert" className="max-w-[240px] truncate text-[11.5px] text-error" title={error}>
                    {error}
                </span>
            ) : null}
        </div>
    );
}
