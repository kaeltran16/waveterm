// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

// Entry of the phone page's transcript bundle (pkg/remotemode/web/static/projectors.js, built by
// scripts/sync-remote-web.mjs): the claude and pi projectors, the desk's transcript layout, and the small formatters its
// rows use, so the phone names and groups steps as Rendered does. Import only pure modules: no React, store or RPC code,
// and not codex or opencode. Each file this reaches is in the sources list of sync:remoteweb in Taskfile.yml.

import type { AgentEntry } from "./agentsviewmodel";
import { projectPiTranscript } from "./pitranscriptprojection";
import { footList, waitingPrompts, type FootItem } from "./queuedprompts";
import { projectTranscript } from "./transcriptprojection";
import { parseTranscriptLines } from "./transcriptrecords";

export { formatTokens } from "./agentsviewmodel";
export { capText, moreLinesLabel } from "./bodycap";
export { noticeHead } from "./noticehead";
export { fmtDuration } from "./runcompletion";
export { shellRunLines, shellRunMarks } from "./shellrunmodel";
export { formatDuration } from "./tooldetail";
export { actionCommand, layoutTranscript, stepRows, stepTitle } from "./transcriptlayout";
export { extractSubagentSpawns } from "./transcriptprojection";

export function projectFor(runtime: string, lines: string[]): AgentEntry[] {
    if (runtime === "claude") {
        return projectTranscript(lines);
    }
    if (runtime === "pi") {
        return projectPiTranscript(lines);
    }
    return [];
}

/** The messages waiting in claude's own queue, as the desk's foot lists them. Pi writes no queue to its transcript. */
export function queuedPrompts(lines: string[]): FootItem[] {
    return footList(waitingPrompts(parseTranscriptLines(lines)));
}
