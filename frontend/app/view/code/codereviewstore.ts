// frontend/app/view/code/codereviewstore.ts
// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

// Review comments, module-scoped so they survive the surface unmounting, and persisted so they survive a
// restart the way drafts do. Keyed by the Code project's path rather than its name: a worktree browsed
// outside the registry has no name of its own, and two checkouts of one repository hold different files.

import { globalStore } from "@/app/store/jotaiStore";
import { modalsModel } from "@/app/store/modalmodel";
import { RpcApi } from "@/app/store/wshclientapi";
import { TabRpcClient } from "@/app/store/wshrpcutil";
import type { AgentVM } from "@/app/view/agents/agentsviewmodel";
import { atom, type PrimitiveAtom } from "jotai";
import {
    addComment,
    clearProject,
    projectComments,
    reanchor,
    removeComment,
    reviewHandoffLine,
    reviewMarkdown,
    selectionLines,
    type ReviewComment,
} from "./codereview";
import {
    codeDraftsAtom,
    codeFileAtom,
    codeProjectAtom,
    codeReviewsAtom,
    codeViewModeAtom,
    draftKey,
} from "./codestore";
import { showsSourceEditor } from "./codeviewmode";

export interface CommentDraft {
    path: string;
    startLine: number;
    endLine: number;
    anchor: string;
}

export { codeReviewsAtom };
export const codeCommentDraftAtom = atom<CommentDraft | null>(null) as PrimitiveAtom<CommentDraft | null>;
// a draft names its file by relative path only: another checkout of the same repository has that path too, and
// would take the draft (anchor and lines read from this one's file) as its own
globalStore.sub(codeProjectAtom, () => globalStore.set(codeCommentDraftAtom, null));
// The open list: one of the review bar's two, or the path bar's Send to agent ("agent"). One value for all
// three, so opening any of them closes the others.
export const codeReviewOpenListAtom = atom<"comments" | "send" | "agent" | null>(null) as PrimitiveAtom<
    "comments" | "send" | "agent" | null
>;
// What the last send handed to an agent, per project path, until the next comment there. Not persisted: it
// says what just happened, as Diff's sent note does.
export const codeSentNoteAtom = atom<Record<string, { count: number; to: string; at: number }>>({}) as PrimitiveAtom<
    Record<string, { count: number; to: string; at: number }>
>;
// A comment asked for outside the source editor: the view switches to Source, and the viewer starts the
// comment once the editor has mounted and its caret can be read (consumePendingComment).
export const codeCommentPendingAtom = atom<boolean>(false) as PrimitiveAtom<boolean>;

// The viewer lends the store the editor's selection, or the caret as an empty one, the way codestore's
// caret readers work: the store never touches Monaco.
type EditorSelection = { startLine: number; endLine: number; endColumn: number };
let readSelection: () => EditorSelection | null = () => null;
export function setCommentSelectionReader(read: () => EditorSelection | null): void {
    readSelection = read;
}

export function reviewKey(): string | null {
    return globalStore.get(codeProjectAtom)?.path ?? null;
}

// The open file's lines as the buffer holds them, unsaved edits included; null without a text file.
export function openFileLines(): { path: string; lines: string[] } | null {
    const project = globalStore.get(codeProjectAtom);
    const file = globalStore.get(codeFileAtom);
    if (project == null || file.kind !== "text") {
        return null;
    }
    const text = globalStore.get(codeDraftsAtom).get(draftKey(project, file.path))?.text ?? file.text;
    return { path: file.path, lines: text.split(/\r?\n/) };
}

export function startComment(): void {
    const open = openFileLines();
    if (open == null) {
        return;
    }
    if (!showsSourceEditor(globalStore.get(codeViewModeAtom), open.path)) {
        globalStore.set(codeViewModeAtom, "source");
        globalStore.set(codeCommentPendingAtom, true);
        return;
    }
    const sel = readSelection();
    if (sel == null) {
        return;
    }
    const { startLine, endLine } = selectionLines(sel);
    globalStore.set(codeCommentDraftAtom, {
        path: open.path,
        startLine,
        endLine,
        anchor: open.lines[startLine - 1] ?? "",
    });
}

export function consumePendingComment(): void {
    if (!globalStore.get(codeCommentPendingAtom)) {
        return;
    }
    globalStore.set(codeCommentPendingAtom, false);
    startComment();
}

export function cancelComment(): void {
    globalStore.set(codeCommentDraftAtom, null);
}

export function saveComment(note: string): void {
    const draft = globalStore.get(codeCommentDraftAtom);
    const key = reviewKey();
    globalStore.set(codeCommentDraftAtom, null);
    const trimmed = note.trim();
    if (draft == null || key == null || trimmed === "") {
        return;
    }
    globalStore.set(codeReviewsAtom, (r) => addComment(r, key, { id: crypto.randomUUID(), ...draft, note: trimmed }));
    const notes = globalStore.get(codeSentNoteAtom);
    if (notes[key] != null) {
        const next = { ...notes };
        delete next[key];
        globalStore.set(codeSentNoteAtom, next);
    }
}

// an agent may have shifted the open file since the comments were made; other files are sent as stored
function reanchored(comments: readonly ReviewComment[]): ReviewComment[] {
    const open = openFileLines();
    return comments.map((c) => (open != null && c.path === open.path ? { ...c, ...reanchor(c, open.lines) } : c));
}

export async function sendReview(
    target: AgentVM | null,
    projectName: string
): Promise<{ ok: true } | { ok: false; message: string }> {
    const key = reviewKey();
    const comments = key == null ? [] : projectComments(globalStore.get(codeReviewsAtom), key);
    if (key == null || comments.length === 0) {
        return { ok: false, message: "There are no comments to send." };
    }
    const markdown = reviewMarkdown(projectName, key, reanchored(comments));
    try {
        if (target != null) {
            const { path } = await RpcApi.CodeReviewWriteCommand(TabRpcClient, { project: projectName, markdown });
            await RpcApi.AgentPromptCommand(TabRpcClient, { blockid: target.blockId!, text: reviewHandoffLine(path) });
        } else {
            if (navigator.clipboard == null) {
                throw new Error("the clipboard is unavailable");
            }
            await navigator.clipboard.writeText(markdown);
        }
    } catch (e) {
        const reason = e instanceof Error ? e.message : String(e);
        return { ok: false, message: `${target != null ? "Could not send" : "Could not copy"} the review: ${reason}` };
    }
    // a copy is a look, not a handoff: the review stays until an agent has it
    if (target != null) {
        // only what was sent: a comment added while the send was in flight stays
        globalStore.set(codeReviewsAtom, (r) => comments.reduce((acc, c) => removeComment(acc, key, c.id), r));
        globalStore.set(codeSentNoteAtom, (n) => ({
            ...n,
            [key]: { count: comments.length, to: target.name, at: Date.now() },
        }));
    }
    return { ok: true };
}

export function deleteComment(id: string): void {
    const key = reviewKey();
    if (key != null) {
        globalStore.set(codeReviewsAtom, (r) => removeComment(r, key, id));
    }
}

export function confirmClearReview(): void {
    const project = globalStore.get(codeProjectAtom);
    const count = project == null ? 0 : projectComments(globalStore.get(codeReviewsAtom), project.path).length;
    if (project == null || count === 0) {
        return;
    }
    modalsModel.pushModal("ConfirmModal", {
        title: "Clear review",
        message: `Discard ${count === 1 ? "the 1 comment" : `all ${count} comments`} in ${project.name}? This cannot be undone.`,
        confirmLabel: "Clear",
        destructive: true,
        onConfirm: () => globalStore.set(codeReviewsAtom, (r) => clearProject(r, project.path)),
    });
}
