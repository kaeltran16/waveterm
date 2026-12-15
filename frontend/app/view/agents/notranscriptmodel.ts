// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0
//
// What the Rendered view shows for an agent with no transcript yet: starting (with elapsed time and a peek at
// its terminal) or exited before it started a session. A run task's worker reads only as exited: its work may have
// been under way, and its task's own actions are the way on, never a restart of the launch. Pure; unit-tested in notranscriptmodel.test.ts.

import { PI_HARNESS } from "./picommands";
import { fmtDuration } from "./runcompletion";
import { runtimeMeta } from "./runtimemeta";

export const PEEK_MAX_LINES = 6;

export const WORKER_EXITED_TITLE = "Its process exited";

// mirrors pkg/blockcontroller: Status_Done and startFailedExitCode
const PROC_DONE = "done";
const START_FAILED_EXIT_CODE = -1;

// the exit lines the cmd/shell controller appends to the terminal; noise in a peek at the process's own output
const EXIT_BANNERS = [
    /^process finished with exit code = -?\d+$/,
    /^\[command exited\b.*\]$/,
    /^\[shell terminated\b.*\]$/,
];

export type NoTranscriptInput = {
    runtime?: string;
    taskWorker?: boolean; // a run's task worker, whose page offers the task's actions
    status?: {
        shellprocstatus?: string;
        shellprocexitcode?: number;
        shellprocstartts?: number;
        shellprocexitts?: number;
    };
    startError?: string;
    now: number;
    screen: string[] | null; // screenRows(blockId)
};

export type NoTranscriptView = {
    phase: "starting" | "exited";
    runtime: "claude" | "pi";
    title: string;
    elapsed: string | null;
    exit: string | null;
    after: string | null;
    restartLabel: string | null; // null: no restart
    peek: string[];
    peekLabel: string;
};

const isBlank = (row: string) => row.trim() === "";
const isBanner = (row: string) => EXIT_BANNERS.some((re) => re.test(row.trim()));

function peekRows(screen: string[] | null): string[] {
    const rows = [...(screen ?? [])];
    while (rows.length > 0 && (isBlank(rows[rows.length - 1]) || isBanner(rows[rows.length - 1]))) {
        rows.pop();
    }
    return rows.slice(-PEEK_MAX_LINES);
}

export function noTranscriptView(input: NoTranscriptInput): NoTranscriptView {
    const { status, startError, now } = input;
    const runtime = input.runtime === PI_HARNESS ? "pi" : "claude";
    const name = runtime === "pi" ? runtimeMeta(PI_HARNESS).label : "Claude";
    const exited = status?.shellprocstatus === PROC_DONE || !!startError;
    const failed = !!startError || status?.shellprocexitcode === START_FAILED_EXIT_CODE;
    const start = status?.shellprocstartts;
    const end = status?.shellprocexitts;
    const peek = peekRows(input.screen);
    const exitedTitle = input.taskWorker ? WORKER_EXITED_TITLE : `${name} exited before it started a session`;
    return {
        phase: exited ? "exited" : "starting",
        runtime,
        title: exited ? exitedTitle : `Starting ${name}`,
        elapsed: !exited && start ? fmtDuration(now - start) : null,
        exit: !exited ? null : failed ? "failed to start" : `exit ${status?.shellprocexitcode ?? 0}`,
        after: exited && !failed && start && end ? `after ${fmtDuration(end - start)}` : null,
        restartLabel: input.taskWorker ? null : `Restart ${name}`,
        peek,
        peekLabel: peek.length === 1 ? "last line" : `last ${peek.length} lines`,
    };
}
