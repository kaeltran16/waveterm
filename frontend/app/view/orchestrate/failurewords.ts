// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0
//
// Pure: how a task's stored failure kind reads. A worker killed mid-work has one story, whatever the engine called it.

export const PROCESS_EXITED = "its process exited";

// the engine's kind for a worker whose process ended without reporting, and what it stored before it had that kind
const EXIT_KINDS = new Set(["worker-exit-unreported", "unknown"]);

export function processExited(kind: string | undefined): boolean {
    return EXIT_KINDS.has(kind ?? "");
}

export function failureWords(kind: string): string {
    return processExited(kind) ? PROCESS_EXITED : kind;
}
