// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0
//
// The workspace pane's Board tab ("Boards"): one row per board that drew for this agent since Arc started, never the
// board itself. A row names the board, its drawings and when it last drew, and the newest drawing's title, with Open
// on Boards; a request waiting on you shows New board from this and Keep it here, a failed turn Retry. Rows enter
// (moment 1), a request waiting on you breathes until chosen (moment 3), the drawer at work pulses (moment 7), a count
// rolls (moment 12), and the newest
// drawing's title changing under you washes once (moment 14). The row's words are boardtalkmodel.ts's boardRow.

import { useChangeFlash } from "@/app/element/motionhooks";
import { cardVariants, changeFlashClass } from "@/app/element/motiontokens";
import { globalStore } from "@/app/store/jotaiStore";
import { cn, fireAndForget } from "@/util/util";
import { useAtomValue } from "jotai";
import { AnimatePresence, motion } from "motion/react";
import { useEffect } from "react";
import { boardFormAtom } from "../boards/boardformrequest";
import { boardTalkAtom, loadBoardTalk, selectBoard } from "../boards/boardstore";
import { TEXT_BTN } from "../boards/boardtalk";
import { boardRow, type BoardRowStatus } from "../boards/boardtalkmodel";
import { briefingForm, Facts, keepBoardTurn, retryBoardTurn, useBoardInfo } from "../boards/boardview";
import { landOnBoardsFrom, openTarget } from "../jarvis/openref";
import type { AgentsViewModel } from "./agents";
import type { AgentVM } from "./agentsviewmodel";
import type { BoardRef, WorkspaceTab } from "./workspacemodel";

const CHOICE_BTN =
    "flex-none cursor-pointer rounded-md border border-edge-mid bg-surface-raised px-2.5 py-[3px] text-[12px] text-secondary hover:border-edge-strong hover:bg-surface-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent";

export function WorkspaceBoardTab({
    model,
    agent,
    tab,
}: {
    model: AgentsViewModel;
    agent: AgentVM;
    tab: Extract<WorkspaceTab, { kind: "board" }>;
}) {
    return (
        <div data-board-tab className="flex min-h-0 flex-1 flex-col gap-2 overflow-auto p-3">
            <AnimatePresence initial={false}>
                {tab.boards.map((ref) => (
                    <motion.div
                        key={ref.boardId}
                        variants={cardVariants}
                        initial="initial"
                        animate="animate"
                        className="flex flex-col"
                    >
                        <BoardTabRow model={model} agent={agent} board={ref} />
                    </motion.div>
                ))}
            </AnimatePresence>
        </div>
    );
}

function BoardTabRow({ model, agent, board }: { model: AgentsViewModel; agent: AgentVM; board: BoardRef }) {
    const { channelId, boardId } = board;
    const info = useBoardInfo(channelId, boardId).board;
    const talkValue = useAtomValue(boardTalkAtom(boardId));
    const talk = talkValue?.boardid === boardId ? talkValue : null;
    useEffect(() => {
        loadBoardTalk(channelId, boardId).catch((e) => console.warn("boards: reading the talk failed", boardId, e));
    }, [channelId, boardId]);
    const row = info != null ? boardRow(info, talk, Date.now()) : null;
    const flash = useChangeFlash(row?.newest ?? null);
    if (row == null) {
        return null;
    }
    const status = row.status;
    const needs = status?.kind === "asks";

    const openOnBoards = () =>
        fireAndForget(() => openTarget(model, { kind: "board", channelId, boardId, from: agent.id }));
    const newBoard = (turnId: string) => {
        selectBoard(channelId, boardId);
        globalStore.set(boardFormAtom, briefingForm(channelId, boardId, talk, turnId));
        landOnBoardsFrom(model, agent.id);
    };

    return (
        <div
            data-board-row={boardId}
            data-board-row-status={status?.kind ?? "idle"}
            className={cn(
                "flex flex-col gap-2 rounded-lg border p-3",
                needs ? "pulse-glow border-warning/40 bg-surface" : "border-edge-mid bg-surface-raised"
            )}
        >
            <div className="flex min-w-0 items-baseline gap-2">
                <span data-board-row-name className="min-w-0 truncate text-[13.5px] font-semibold text-primary">
                    {row.name}
                </span>
                <span data-board-row-facts className="min-w-0 flex-1 truncate text-[11.5px] text-muted">
                    <StatusLabel status={status} facts={row.facts} />
                </span>
                <button
                    type="button"
                    data-board-row-open
                    onClick={openOnBoards}
                    className={cn(TEXT_BTN, "flex-none text-[12.5px] text-accent hover:text-accenthover")}
                >
                    Open on Boards
                </button>
            </div>
            {status?.kind === "asks" ? (
                <div className="flex min-w-0 items-center gap-2 text-[12.5px]">
                    <span data-board-row-line className="min-w-0 flex-1 text-secondary">
                        "{status.text}" wants a new board
                    </span>
                    <button
                        type="button"
                        data-board-choice="new"
                        onClick={() => newBoard(status.turnId)}
                        className={CHOICE_BTN}
                    >
                        New board from this
                    </button>
                    <button
                        type="button"
                        data-board-choice="keep"
                        onClick={() => keepBoardTurn(channelId, boardId, status.turnId)}
                        className={CHOICE_BTN}
                    >
                        Keep it here
                    </button>
                </div>
            ) : status?.kind === "failed" ? (
                <div className="flex min-w-0 items-center gap-2 text-[12.5px]">
                    <span data-board-row-line className="min-w-0 flex-1 text-error-soft">
                        {status.reason || "Nothing on the board changed."}
                    </span>
                    <button
                        type="button"
                        data-board-retry={status.turnId}
                        onClick={() => retryBoardTurn(channelId, boardId, status.turnId)}
                        className={CHOICE_BTN}
                    >
                        Retry
                    </button>
                </div>
            ) : row.newest != null ? (
                <span
                    data-board-row-line
                    className={cn("self-start rounded text-[12.5px] text-ink-mid", flash && changeFlashClass)}
                >
                    Newest: {row.newest}
                </span>
            ) : null}
        </div>
    );
}

// what the row's header says beside the name: what waits on you or failed, the drawer at work, else the facts
function StatusLabel({ status, facts }: { status: BoardRowStatus | null; facts: string }) {
    switch (status?.kind) {
        case "asks":
            return <span className="font-semibold text-warning">needs you</span>;
        case "failed":
            return <span className="font-semibold text-error">couldn't draw</span>;
        case "drawing":
            return (
                <span className="inline-flex items-center gap-1.5 font-semibold text-working">
                    <span aria-hidden className="pulse-dot h-[6px] w-[6px] rounded-full bg-working" />
                    drawing
                </span>
            );
        default:
            return <Facts text={facts} />;
    }
}
