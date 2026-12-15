// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

// The terminal Code peek's one card: which path is open, in which mode, and its loaded file. It
// reads over the same RPCs as the Code surface but never writes a Code-surface atom; only Open in
// Code, through the router, touches that surface.

import { globalStore } from "@/app/store/jotaiStore";
import { RpcApi } from "@/app/store/wshclientapi";
import { TabRpcClient } from "@/app/store/wshrpcutil";
import { openTarget } from "@/app/view/jarvis/openref";
import { homeFromInfo } from "@/app/view/jarvis/projectpicker";
import { base64ToString } from "@/util/util";
import { atom, type PrimitiveAtom } from "jotai";
import type { AgentsViewModel } from "../agents/agents";
import { lineCountsShown, parseGitChanges } from "../agents/gitstatus";
import { classifyFile, hasNulByte, HEAD_BINARY, HEAD_TOOLARGE, MAX_VIEW_BYTES } from "./codeclassify";
import {
    initialPeekMode,
    isPartialPath,
    needsHome,
    peekModes,
    resolvePeekPath,
    uniqueSuffixMatch,
    type PeekChange,
    type PeekFile,
    type PeekGit,
    type PeekHead,
    type PeekMode,
    type PeekOpen,
} from "./codepeekmodel";

export type CodePeek = {
    blockId: string;
    bufferLine: number;
    start: number;
    raw: string;
    abs: string | null;
    line: number | null;
    mode: PeekMode;
    file: PeekFile;
};

export const codePeekAtom = atom<CodePeek | null>(null) as PrimitiveAtom<CodePeek | null>;
export const codePeekFocusedAtom = atom(false) as PrimitiveAtom<boolean>;

type PeekRequest = {
    blockId: string;
    bufferLine: number;
    start: number;
    raw: string;
    line: number | null;
    cwd: string | null;
};

// bumped by every open and close, so a load that a newer click superseded writes nothing
let loadToken = 0;

// the path is part of the anchor: a terminal link is known by its place, a reply's (the rendered view) by its path
type Anchor = Pick<CodePeek, "blockId" | "bufferLine" | "start" | "raw" | "line">;

function sameAnchor(p: Anchor, req: Anchor): boolean {
    return (
        p.blockId === req.blockId &&
        p.bufferLine === req.bufferLine &&
        p.start === req.start &&
        p.raw === req.raw &&
        p.line === req.line
    );
}

// home is fixed for the app's life, so one stat serves every peek; a failed stat is retried next time
let homePromise: Promise<string> | null = null;

function homeDir(): Promise<string> {
    homePromise ??= RpcApi.FileInfoCommand(TabRpcClient, { info: { path: "~" } }).then(homeFromInfo, (e) => {
        console.error("code peek: could not read the home folder, so ~ paths stay unresolved", e);
        homePromise = null;
        return "";
    });
    return homePromise;
}

function splitAbs(abs: string): { dir: string; base: string } {
    const i = Math.max(abs.lastIndexOf("\\"), abs.lastIndexOf("/"));
    const dir = abs.slice(0, i);
    // a file at a drive or POSIX root keeps the root's separator, or the dir would read as relative
    return { dir: dir === "" || /^[A-Za-z]:$/.test(dir) ? abs.slice(0, i + 1) : dir, base: abs.slice(i + 1) };
}

function headOf(res: CommandGitFileAtRefRtnData): PeekHead {
    if (res.missing) {
        return { kind: "absent" };
    }
    if (res.binary) {
        return { kind: "error", message: HEAD_BINARY };
    }
    if (res.toolarge) {
        return { kind: "error", message: HEAD_TOOLARGE };
    }
    return { kind: "text", text: res.content ?? "" };
}

// a numstat lookup is a nicety: when it fails the card still opens, with no stat
async function changeOf(root: string, rel: string): Promise<PeekChange | null> {
    try {
        const res = await RpcApi.GitChangesCommand(TabRpcClient, { cwd: root });
        const changes = parseGitChanges(res?.statusz ?? "", res?.numstat ?? "", res?.numstaterror);
        const hit = changes.files.find((f) => f.path === rel);
        if (!hit) {
            return null;
        }
        return lineCountsShown(changes) ? { adds: hit.adds, dels: hit.dels } : { adds: 0, dels: 0, lineCounts: false };
    } catch {
        return null;
    }
}

async function loadFile(abs: string, current: () => boolean): Promise<PeekFile | null> {
    const info = await RpcApi.FileInfoCommand(TabRpcClient, { info: { path: abs } });
    if (!current()) {
        return null;
    }
    if (info == null || info.notfound) {
        return { kind: "missing" };
    }
    const { dir, base } = splitAbs(abs);
    const at = await RpcApi.GitFileAtRefCommand(TabRpcClient, {
        cwd: dir,
        ref: "HEAD",
        path: base,
        maxbytes: MAX_VIEW_BYTES,
    });
    if (!current()) {
        return null;
    }
    const inRepo = at?.isrepo === true && !!at.root;
    const rel = inRepo ? (at.prefix ?? "") + base : base;
    const open: PeekOpen = inRepo ? { projectPath: at.root, rel, inRepo } : { projectPath: dir, rel: base, inRepo };
    if (info.isdir) {
        return { kind: "folder", open };
    }
    const size = info.size ?? 0;
    const klass = classifyFile(size, info.mimetype ?? "");
    if (klass !== "text") {
        return { kind: klass, size, open };
    }
    const data = await RpcApi.FileReadCommand(TabRpcClient, { info: { path: abs } });
    if (!current()) {
        return null;
    }
    const text = base64ToString(data?.data64 ?? "");
    if (hasNulByte(text)) {
        return { kind: "binary", size, open };
    }
    let git: PeekGit = { kind: "norepo" };
    if (inRepo) {
        const change = await changeOf(at.root, rel);
        if (!current()) {
            return null;
        }
        git = { kind: "repo", root: at.root, rel, head: headOf(at), change };
    }
    return { kind: "text", text, git, open };
}

// the file a partial path means when it is missing at the cwd. A failed listing is a nicety lost: the card stays on
// the honest missing state
async function findPartialPath(raw: string, dir: string | null, current: () => boolean): Promise<string | null> {
    if (dir == null || !isPartialPath(raw)) {
        return null;
    }
    try {
        const list = await RpcApi.GitListFilesCommand(TabRpcClient, { cwd: dir });
        // a cut list may hide another file ending the same way, so its one hit is not unique
        const rel = current() && !list?.truncated ? uniqueSuffixMatch(raw, list?.files ?? []) : null;
        return rel == null ? null : resolvePeekPath(rel, dir, "");
    } catch {
        return null;
    }
}

export async function togglePeek(req: PeekRequest): Promise<void> {
    const prev = globalStore.get(codePeekAtom);
    if (prev != null && sameAnchor(prev, req)) {
        closePeek();
        return;
    }
    await loadPeek(req);
}

// a second open of the open anchor keeps its card: a workspace File tab reopens its peek, it never closes it
export async function openPeek(req: PeekRequest): Promise<void> {
    const prev = globalStore.get(codePeekAtom);
    if (prev != null && sameAnchor(prev, req)) {
        return;
    }
    await loadPeek(req);
}

async function loadPeek(req: PeekRequest): Promise<void> {
    const token = ++loadToken;
    const current = () => loadToken === token;
    const home = needsHome(req.raw, req.cwd) ? await homeDir() : "";
    if (!current()) {
        return;
    }
    const abs = resolvePeekPath(req.raw, req.cwd, home);
    const { cwd: _cwd, ...anchor } = req;
    let peek: CodePeek = {
        ...anchor,
        abs,
        mode: initialPeekMode(abs ?? req.raw),
        file: abs == null ? { kind: "nocwd" } : { kind: "loading" },
    };
    globalStore.set(codePeekAtom, peek);
    if (abs == null) {
        return;
    }
    let file: PeekFile | null;
    try {
        file = await loadFile(abs, current);
        const dir = resolvePeekPath(".", req.cwd, home);
        const found = file?.kind === "missing" ? await findPartialPath(req.raw, dir, current) : null;
        if (found != null) {
            peek = { ...peek, abs: found };
            file = await loadFile(found, current);
        }
    } catch (e) {
        file = current() ? { kind: "error", message: e instanceof Error ? e.message : String(e) } : null;
    }
    if (file != null && current()) {
        globalStore.set(codePeekAtom, { ...peek, file });
    }
}

export function closePeek(): void {
    loadToken++;
    globalStore.set(codePeekAtom, null);
    globalStore.set(codePeekFocusedAtom, false);
}

type PeekPlace = Pick<CodePeek, "blockId" | "raw">;

const samePlace = (a: PeekPlace, b: PeekPlace) => a.blockId === b.blockId && a.raw === b.raw;

const peekHolders = new Set<PeekPlace>();

// a view showing the card at that place and path, until it calls the returned release. The Agent surface and the
// Cockpit zoom can show one at once, so the card closes only as the last of them leaves, and never another place's
export function holdPeekAt({ blockId, raw }: PeekPlace): () => void {
    const held: PeekPlace = { blockId, raw };
    peekHolders.add(held);
    return () => {
        peekHolders.delete(held);
        const peek = globalStore.get(codePeekAtom);
        if (peek != null && samePlace(peek, held) && ![...peekHolders].some((h) => samePlace(h, held))) {
            closePeek();
        }
    };
}

export function setPeekMode(mode: PeekMode): void {
    const peek = globalStore.get(codePeekAtom);
    if (peek == null || !peekModes(peek.abs ?? peek.raw, peek.file)[mode].enabled) {
        return;
    }
    globalStore.set(codePeekAtom, { ...peek, mode });
}

export async function openPeekInCode(model: AgentsViewModel): Promise<void> {
    const peek = globalStore.get(codePeekAtom);
    if (peek == null || !("open" in peek.file)) {
        return;
    }
    const { projectPath, rel } = peek.file.open;
    const res = await openTarget(model, {
        kind: "code",
        projectPath,
        rel,
        ...(peek.line != null ? { line: peek.line } : {}),
    });
    // a click that moved the card meanwhile owns it now, so only the card that was opened closes
    const now = globalStore.get(codePeekAtom);
    if (res.ok && now != null && sameAnchor(now, peek)) {
        closePeek();
    }
}
