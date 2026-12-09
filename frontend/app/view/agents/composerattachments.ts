// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0
//
// Attachments on the New run goal and the Rendered composer: a pasted file is persisted to a wavesrv temp file via
// WriteTempFileCommand, a file picked in the native dialog is referenced where it is, and either reaches the run or
// the agent as a path in its goal or prompt text. Pure helpers below are unit-tested (composerattachments.test.ts); the useComposerAttachments hook
// is impure (RPC + object URLs).

import { RpcApi } from "@/app/store/wshclientapi";
import { TabRpcClient } from "@/app/store/wshrpcutil";
import { fireAndForget } from "@/util/util";
import base64 from "base64-js";
import { atom, useAtomValue, useStore, type createStore, type PrimitiveAtom } from "jotai";
import { useCallback, useEffect, useMemo, type ClipboardEvent } from "react";
import { ATTACHMENTS_HEADER, classifyKind, type AttachmentKind } from "./attachmentsblock";

export const MAX_ATTACHMENT_BYTES = 10 * 1024 * 1024; // 10 MB; base64 inflates ~33%, bounding the RPC payload

export type AttachmentStatus = "uploading" | "ready" | "error";

export interface Attachment {
    id: string;
    name: string;
    kind: AttachmentKind;
    status: AttachmentStatus;
    size?: number; // unknown for a picked file, which is never read
    path?: string; // absolute path: the temp copy once uploaded, or the picked file itself
    previewUrl?: string; // object URL for image thumbnails
    error?: string; // why it failed, shown on the chip
}

// at the cap is allowed; strictly over is rejected before any RPC.
export function isOversize(size: number): boolean {
    return size > MAX_ATTACHMENT_BYTES;
}

// Appends a trailing "read these files" block listing every ready attachment's absolute path. Returns
// `text` unchanged when nothing is ready; when the base text is blank, returns just the block.
export function appendAttachments(text: string, atts: Attachment[]): string {
    const ready = atts.filter((a) => a.status === "ready" && a.path);
    if (ready.length === 0) {
        return text;
    }
    const block = ATTACHMENTS_HEADER + "\n" + ready.map((a) => `- ${a.path}`).join("\n");
    return text.trim() ? `${text}\n\n${block}` : block;
}

// Picked files are referenced in place, so they are ready at once and carry no size cap. A path already
// attached is skipped, and so is a repeat within the same pick.
export function attachmentsFromPaths(paths: string[], existing: Attachment[]): Attachment[] {
    const seen = new Set(existing.map((a) => a.path).filter((p) => p != null));
    const out: Attachment[] = [];
    for (const path of paths) {
        if (!path || seen.has(path)) {
            continue;
        }
        seen.add(path);
        const name =
            path
                .replace(/[\\/]+$/, "")
                .split(/[\\/]/)
                .pop() || path;
        out.push({ id: crypto.randomUUID(), name, kind: classifyKind({ name, type: "" }), status: "ready", path });
    }
    return out;
}

// Why a launch must wait on its attachments, or null. appendAttachments lists only ready ones, so starting past
// an upload in flight or a failed one would drop that file from the goal without a word.
export function attachmentBlocker(atts: Attachment[]): string | null {
    if (atts.some((a) => a.status === "uploading")) {
        return "Attaching…";
    }
    if (atts.some((a) => a.status === "error")) {
        return "Retry or remove the failed attachment";
    }
    return null;
}

export interface UseComposerAttachments {
    attachments: Attachment[];
    addPaths: (paths: string[]) => void;
    remove: (id: string) => void;
    retry: (id: string) => void;
    onPaste: (e: ClipboardEvent) => void;
    // after a landed send: takes out the chips it carried, so one added while it was in flight stays
    clear: (ids: readonly string[]) => void;
}

type Store = ReturnType<typeof createStore>;

// the chips, and the pasted files behind them, kept for retry() and not part of the serializable chip
export interface Tray {
    atom: PrimitiveAtom<Attachment[]>;
    files: Map<string, File>;
}

const newTray = (): Tray => ({ atom: atom<Attachment[]>([]), files: new Map() });

const blockTrays = new Map<string, Tray>();

// a terminal block's tray, kept beside its draft (agentcomposer.tsx) for the same reason: the Rendered view remounts
// per agent and would drop a tray held in the component
export function blockTray(blockId: string): Tray {
    let t = blockTrays.get(blockId);
    if (t == null) {
        t = newTray();
        blockTrays.set(blockId, t);
    }
    return t;
}

// takes the chips out of the tray and revokes their thumbnails
export function removeFromTray(store: Store, tray: Tray, ids: readonly string[]): void {
    const gone = new Set(ids);
    for (const a of store.get(tray.atom)) {
        if (gone.has(a.id) && a.previewUrl) {
            URL.revokeObjectURL(a.previewUrl);
        }
    }
    store.set(tray.atom, (cur) => cur.filter((a) => !gone.has(a.id)));
    for (const id of ids) {
        tray.files.delete(id);
    }
}

// The native file dialog: the picked paths, [] on cancel; throws when the dialog cannot open. The dynamic import
// keeps non-Tauri contexts clean, as newprojectmodal's folder picker does.
export async function pickFilePaths(): Promise<string[]> {
    const { open } = await import("@tauri-apps/plugin-dialog");
    const picked = await open({ multiple: true, title: "Attach files" });
    if (picked == null) {
        return [];
    }
    return Array.isArray(picked) ? picked : [picked];
}

// Owns attachment state and its two sources: paste (a temp copy) and picked paths (referenced in place). With a
// block the tray is the block's (blockTray) and outlives the mount; without one it is this mount's.
export function useComposerAttachments(blockId?: string): UseComposerAttachments {
    const store = useStore();
    const tray = useMemo(() => (blockId != null ? blockTray(blockId) : newTray()), [blockId]);
    const attachments = useAtomValue(tray.atom);
    const setAttachments = useCallback(
        (fn: (cur: Attachment[]) => Attachment[]) => store.set(tray.atom, fn),
        [store, tray]
    );

    const update = useCallback(
        (id: string, patch: Partial<Attachment>) => {
            setAttachments((cur) => cur.map((a) => (a.id === id ? { ...a, ...patch } : a)));
        },
        [setAttachments]
    );

    const persist = useCallback(
        async (id: string, file: File) => {
            try {
                const buf = await file.arrayBuffer();
                const data64 = base64.fromByteArray(new Uint8Array(buf));
                const path = await RpcApi.WriteTempFileCommand(TabRpcClient, { filename: file.name, data64 });
                update(id, { status: "ready", path });
            } catch (e) {
                update(id, { status: "error", error: `Could not save ${file.name}: ${String(e)}` });
            }
        },
        [update]
    );

    const add = useCallback(
        (files: FileList | File[]) => {
            for (const file of Array.from(files)) {
                const id = crypto.randomUUID();
                const kind = classifyKind(file);
                if (isOversize(file.size)) {
                    const error = `${file.name} is over ${MAX_ATTACHMENT_BYTES / (1024 * 1024)} MB`;
                    setAttachments((cur) => [
                        ...cur,
                        { id, name: file.name, kind, status: "error", size: file.size, error },
                    ]);
                    continue; // rejected before any RPC
                }
                const previewUrl = kind === "image" ? URL.createObjectURL(file) : undefined;
                tray.files.set(id, file);
                setAttachments((cur) => [
                    ...cur,
                    { id, name: file.name, kind, status: "uploading", size: file.size, previewUrl },
                ]);
                fireAndForget(() => persist(id, file));
            }
        },
        [persist, setAttachments, tray]
    );

    const addPaths = useCallback(
        (paths: string[]) => {
            setAttachments((cur) => [...cur, ...attachmentsFromPaths(paths, cur)]);
        },
        [setAttachments]
    );

    const clear = useCallback((ids: readonly string[]) => removeFromTray(store, tray, ids), [store, tray]);
    const remove = useCallback((id: string) => clear([id]), [clear]);

    const retry = useCallback(
        (id: string) => {
            const file = tray.files.get(id);
            if (!file) {
                return;
            }
            update(id, { status: "uploading", error: undefined });
            fireAndForget(() => persist(id, file));
        },
        [persist, update, tray]
    );

    // this mount's own tray goes with it, thumbnails and all; a block's stays beside its draft
    useEffect(() => {
        if (blockId != null) {
            return;
        }
        return () => {
            for (const a of store.get(tray.atom)) {
                if (a.previewUrl) {
                    URL.revokeObjectURL(a.previewUrl);
                }
            }
        };
    }, [blockId, store, tray]);

    // only intercept when the clipboard carries files; plain text paste is left untouched.
    const onPaste = useCallback(
        (e: ClipboardEvent) => {
            const files = filesFromClipboard(e);
            if (files.length > 0) {
                e.preventDefault();
                add(files);
            }
        },
        [add]
    );

    return { attachments, addPaths, remove, retry, onPaste, clear };
}

function filesFromClipboard(e: ClipboardEvent): File[] {
    const cd = e.clipboardData;
    if (!cd) {
        return [];
    }
    if (cd.files && cd.files.length > 0) {
        return Array.from(cd.files);
    }
    // fallback: some sources expose files only via items
    return Array.from(cd.items ?? [])
        .filter((i) => i.kind === "file")
        .map((i) => i.getAsFile())
        .filter((f): f is File => f != null);
}
