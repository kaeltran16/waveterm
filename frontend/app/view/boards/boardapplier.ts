// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

// Lands the drawer's answers (decision 6). wavesrv leaves each answer in the board's inbox and publishes
// board:update; this applies it, to the open canvas when the board is open, else to the file under the rev it read,
// then acks it with the shape ids it added or changed. An answer that cannot land stays in the inbox for the next
// try, so a reload or a restart loses nothing; opening a board reads its inbox again, so a board fixed and opened
// takes its waiting answers then. One answer per board is in flight at a time, oldest first. It also toasts an
// agent's briefing turn once it is answered, asks you, or fails (decision 14), unless the board is on screen
// (boardplacement.ts); your own asks get no toast. A join, and each of those outcomes, puts the board's row in its
// agent's Board tab.

import { pushToast } from "@/app/cockpit/notificationstore";
import { globalStore } from "@/app/store/jotaiStore";
import { waveEventSubscribeSingle } from "@/app/store/wps";
import { RpcApi } from "@/app/store/wshclientapi";
import { TabRpcClient } from "@/app/store/wshrpcutil";
import { fireAndForget } from "@/util/util";
import type { AgentsViewModel } from "../agents/agents";
import { paneShape, tabKey, type BoardRef } from "../agents/workspacemodel";
import { joinWorkspaceBoard, rendersNow, workspaceAtom } from "../agents/workspacestore";
import { openTarget } from "../jarvis/openref";
import { BoardFileError, parseBoardFile, serializeBoard } from "./boardmodel";
import { boardsShownAtom, drawerToastShows } from "./boardplacement";
import { boardListAtom, liveBoardApply, onLiveBoardRegistered, setOpenBoard } from "./boardstore";

const SAVE_TRIES = 3;
const TOASTED_STATES = new Set(["answered", "asks", "failed"]);

// the board's list entry, cached or read; undefined when the list can't be read
async function boardEntry(channelId: string, boardId: string): Promise<BoardInfo | undefined> {
    const find = (list: BoardListRtnData | null | undefined) => list?.boards?.find((b) => b.id === boardId);
    const cached = find(globalStore.get(boardListAtom(channelId)));
    if (cached != null) {
        return cached;
    }
    try {
        return find(await RpcApi.BoardListCommand(TabRpcClient, { channelid: channelId }));
    } catch {
        return undefined;
    }
}

// whether the board is off screen, so the toast says something nothing in view does
function toastShowsNow(model: AgentsViewModel, board: BoardRef): boolean {
    const focusId = globalStore.get(model.focusIdAtom);
    const ws = focusId != null ? globalStore.get(workspaceAtom(focusId)) : null;
    const active = ws?.tabs.find((t) => tabKey(t) === ws.active);
    return drawerToastShows(board, {
        surface: globalStore.get(model.surfaceAtom),
        onBoards: globalStore.get(boardsShownAtom),
        renders: focusId != null && rendersNow(model, focusId),
        pane: ws != null ? paneShape(ws) : "none",
        rows: active?.kind === "board" ? active.boards : [],
    });
}

// the event names the reason when wavesrv has one; else the talk does
async function failedReason(data: BoardUpdateData): Promise<string> {
    if (data.reason) {
        return data.reason;
    }
    try {
        const talk = await RpcApi.BoardTalkCommand(TabRpcClient, { channelid: data.channelid, boardid: data.boardid });
        return talk?.turns?.find((t) => t.id === data.turnid)?.reason || "no reason given";
    } catch {
        return "no reason given";
    }
}

// whether a turn drew, by the list row's rule (boardstore.go applyTalkFacts)
function drew(t: BoardTurn): boolean {
    return t.state === "answered" && (t.added ?? 0) + (t.changed ?? 0) + (t.removed ?? 0) > 0;
}

// the talk's answers that drew before this one. wavesrv marks a turn answered before its answer lands, so the
// answer's own turn and later ones are left out
async function drawnBefore(answer: BoardAnswer): Promise<number> {
    const talk = await RpcApi.BoardTalkCommand(TabRpcClient, { channelid: answer.channelid, boardid: answer.boardid });
    const turns = talk?.turns ?? [];
    const own = turns.findIndex((t) => t.id === answer.turnid);
    return turns.slice(0, own < 0 ? turns.length : own).filter(drew).length;
}

// the talk's drawn answers already on the board, for a load's wrapEarlier. An answer sits in the board's inbox from
// before its turn reads answered until its ack, so one still there has not landed. Not a turn's shapeids: an ack that
// failed, or an answer that only removed shapes, leaves none on a landed turn. The talk is read first, so an answer
// acked between the reads counts as landed, as it is
export async function landedDrawings(channelId: string, boardId: string): Promise<number> {
    const ref = { channelid: channelId, boardid: boardId };
    const talk = await RpcApi.BoardTalkCommand(TabRpcClient, ref);
    const inbox = await RpcApi.BoardAnswerInboxCommand(TabRpcClient, ref);
    const waiting = new Set((inbox ?? []).map((a) => a.turnid));
    return (talk?.turns ?? []).filter((t) => drew(t) && !waiting.has(t.id)).length;
}

// read, apply, save under the rev read; a save that lost to another writer re-reads and reapplies
async function saveToFile(answer: BoardAnswer, drawerDrawings: number): Promise<string[]> {
    const ref = { channelid: answer.channelid, boardid: answer.boardid };
    // loaded on the first answer: the shell mounts this at boot, and Excalidraw's runtime is ~2 MB
    const { landAnswer } = await import("./boardconvert");
    for (let i = 0; i < SAVE_TRIES; i++) {
        const read = await RpcApi.BoardReadCommand(TabRpcClient, ref);
        if (read?.info?.loaderror) {
            throw new BoardFileError(read.info.loaderror);
        }
        const file = parseBoardFile(read.data);
        const { scene, shapeIds } = landAnswer(file, answer, Date.now(), drawerDrawings);
        // already on the file (its ack failed, or the canvas saved it): ack it again without a save
        if (scene === file) {
            return shapeIds;
        }
        const saved = await RpcApi.BoardSaveCommand(TabRpcClient, {
            ...ref,
            data: serializeBoard(scene),
            baserev: read.rev,
        });
        if (!saved?.conflict) {
            return shapeIds;
        }
    }
    throw new Error(`the board changed under ${SAVE_TRIES} saves in a row`);
}

export function startBoardApplier(model: AgentsViewModel): () => void {
    // an answer is taken once; one that fails to land is let go, so the next inbox read retries it
    const taken = new Set<string>();
    const chains = new Map<string, Promise<void>>();
    // a turn's state is published more than once (a delivery, then its ack); each is toasted once
    const toasted = new Set<string>();
    let stopped = false;

    // a board tied to an agent opens from it, so Boards offers Back to it
    const openAction = (channelId: string, boardId: string, agentTabId: string | undefined) => ({
        label: "Open",
        run: () =>
            fireAndForget(() =>
                openTarget(model, { kind: "board", channelId, boardId, ...(agentTabId ? { from: agentTabId } : {}) })
            ),
    });

    // true once the answer is on the board
    async function land(answer: BoardAnswer): Promise<boolean> {
        if (stopped) {
            return false;
        }
        let shapeIds: string[];
        try {
            const drawerDrawings = await drawnBefore(answer);
            const live = liveBoardApply(answer.boardid);
            shapeIds = live != null ? await live(answer, drawerDrawings) : await saveToFile(answer, drawerDrawings);
        } catch (e) {
            // a board that won't open keeps its answers, silently: the surface shows why it won't open
            console.warn("boards: an answer could not land; it stays in the inbox", answer.boardid, answer.id, e);
            return false;
        }
        try {
            await RpcApi.BoardAnswerAckCommand(TabRpcClient, {
                channelid: answer.channelid,
                boardid: answer.boardid,
                answerid: answer.id,
                turnid: answer.turnid,
                shapeids: shapeIds,
            });
        } catch (e) {
            // the answer is on the board; taken stays set, so this session does not land it twice
            console.warn("boards: acking a landed answer failed", answer.boardid, answer.id, e);
        }
        return true;
    }

    function take(answer: BoardAnswer): void {
        if (stopped || taken.has(answer.id)) {
            return;
        }
        taken.add(answer.id);
        const prev = chains.get(answer.boardid) ?? Promise.resolve();
        chains.set(
            answer.boardid,
            prev.then(async () => {
                if (!(await land(answer))) {
                    taken.delete(answer.id);
                }
            })
        );
    }

    function readInbox(data: CommandBoardInboxData): void {
        RpcApi.BoardAnswerInboxCommand(TabRpcClient, data)
            .then((answers) => (answers ?? []).forEach(take))
            .catch((e) => console.warn("boards: reading the answer inbox failed", data, e));
    }

    async function toastBriefing(data: BoardUpdateData): Promise<void> {
        const board = await boardEntry(data.channelid, data.boardid);
        const ref = { channelId: data.channelid, boardId: data.boardid };
        // a row comes back for Retry, or after its tab was closed between the briefing and its outcome
        if (board?.agenttabid) {
            joinWorkspaceBoard(board.agenttabid, ref);
        }
        if (!toastShowsNow(model, ref)) {
            return;
        }
        // a toast still names something when the list can't be read
        const name = board?.name || `board ${data.boardid}`;
        const action = openAction(data.channelid, data.boardid, board?.agenttabid);
        if (data.state === "answered") {
            pushToast({
                title: `The drawer drew on ${name}`,
                message: `From ${data.from}'s briefing`,
                level: "info",
                action,
            });
        } else if (data.state === "asks") {
            pushToast({
                title: `The drawer asks you on ${name}`,
                message: `Does ${data.from}'s briefing belong on a new board?`,
                level: "info",
                action,
            });
        } else {
            const reason = await failedReason(data);
            pushToast({ title: `The drawer couldn't draw on ${name}`, message: reason, level: "error", action });
        }
    }

    function onTalk(data: BoardUpdateData): void {
        if (!data.from || !data.boardid) {
            return;
        }
        const key = `${data.boardid}:${data.turnid}:${data.state}`;
        if (!TOASTED_STATES.has(data.state ?? "")) {
            // the turn runs again (Retry), so its next outcome toasts again
            TOASTED_STATES.forEach((state) => toasted.delete(`${data.boardid}:${data.turnid}:${state}`));
            return;
        }
        if (toasted.has(key)) {
            return;
        }
        toasted.add(key);
        fireAndForget(() => toastBriefing(data));
    }

    const unsubscribe = waveEventSubscribeSingle({
        eventType: "board:update",
        handler: (event) => {
            const data = event.data as BoardUpdateData;
            if (stopped || data == null) {
                return;
            }
            if (data.what === "answer") {
                readInbox({ channelid: data.channelid, boardid: data.boardid });
            } else if (data.what === "talk") {
                onTalk(data);
            } else if (data.what === "join" && data.boardid && data.agenttabid) {
                // the join can come before the turn's list and talk updates; the row loads its board itself
                joinWorkspaceBoard(data.agenttabid, { channelId: data.channelid, boardId: data.boardid });
                // Boards then opens on it too, but never swaps the board you are reading there
                if (globalStore.get(model.surfaceAtom) !== "boards") {
                    setOpenBoard(data.channelid, data.boardid);
                }
            }
        },
    });
    const unlisten = onLiveBoardRegistered((channelid, boardid) => readInbox({ channelid, boardid }));
    readInbox({});
    return () => {
        stopped = true;
        unsubscribe();
        unlisten();
    };
}
