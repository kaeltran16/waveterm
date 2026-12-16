// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0
//
// Pure: the decisions the transcript feed (narrationtimeline.tsx) draws by. Which host inputs lay the feed out again,
// when a turn's fold draws open, which rows play their entry fade, how a background task's status is toned, and when a
// prompt reads as code.

import type { TimelineMark } from "./permissionmodel";
import type { SubagentVM } from "./session-models/sessionviewmodel";
import type { TranscriptContext } from "./transcriptcontext";
import type { LayoutOpts } from "./transcriptlayout";

// The layout options a host's props give, and a key that changes only when the layout they give can. ctx feeds the
// layout only through its role (a run brief), its conductor binding (a kickoff prompt) and whether the transcript's start
// is missing; marks only through where each falls; subagents only through which ones run. So a host's fresh ctx, marks
// array or subagent list does not lay the feed out again, and a field added here is in the key by construction.
export function layoutInputs(
    ctx: TranscriptContext | undefined,
    marks: TimelineMark[] | undefined,
    subagents: SubagentVM[] | undefined
): { opts: Pick<LayoutOpts, "ctx" | "marks" | "runningSubagents">; key: string } {
    const layoutCtx: TranscriptContext = {
        role: ctx?.role,
        conductorOf: ctx?.conductorOf,
        startMissing: ctx?.startMissing,
        quickRunId: ctx?.quickRunId,
    };
    const running = (subagents ?? []).filter((s) => s.state === "working" && s.toolUseId).map((s) => s.toolUseId!);
    return {
        opts: { ctx: layoutCtx, marks, runningSubagents: new Set(running) },
        key: JSON.stringify([layoutCtx, (marks ?? []).map((m) => m.afterEntry), running]),
    };
}

// A turn that mounts finished starts folded. A live one, or one that just finished under a mounted feed (finishing), is
// not settled yet: it draws open for one render, which clips the pane before it collapses, since an exiting pane keeps
// the props it last rendered with.
export function foldSettledAtMount(turn: { live: boolean; finishing: boolean }): boolean {
    return !turn.finishing && !turn.live;
}

// Whether a turn that is not settled settles now. A finished turn holds open while the reader is up the transcript
// (the cursor walked up, a step opened, scrolled by hand), so what they read neither closes nor moves under them; it
// settles once they follow again. A host that passes no reader state settles it as soon as it ends.
export function foldSettles(turn: { live: boolean; following?: boolean }): boolean {
    return !turn.live && turn.following !== false;
}

// Whether a turn's work draws open: a find is active (unfold), the turn is live (even once settled, since an interrupted
// turn can fold for a moment before its interruption lands), it has not settled, or the reader toggled it open.
export function foldOpen(turn: { unfold: boolean; live: boolean; settled: boolean; toggled: boolean }): boolean {
    return turn.unfold || turn.live || !turn.settled || turn.toggled;
}

export interface FadePass {
    // whether the row plays its entry fade in this render
    entering: (id: string) => boolean;
    // records the rows this render drew; call once React commits it
    commit: () => void;
}

// A row plays its entry fade once. Nothing fades on the feed's first render, and a row a turn takes in (its first step,
// or the live turn's start) is redrawn inside it and must not fade again. A render records the rows it drew only when
// committed, so a render React discards records nothing.
export function entryFades(): { pass: (mounted: boolean) => FadePass } {
    const drawn = new Set<string>();
    return {
        pass: (mounted) => {
            const seen: string[] = [];
            return {
                entering: (id) => {
                    seen.push(id);
                    return mounted && !drawn.has(id);
                },
                commit: () => seen.forEach((id) => drawn.add(id)),
            };
        },
    };
}

const COMPLETED = "completed";
const FAILED = "failed";
const RUNNING = "running";

// A background task's status in its tone: failed in the error tone, completed (or no status) in success, any other end
// (stopped, killed) or a running one in warning.
export function statusTone(status: string | undefined): string {
    const s = status ?? COMPLETED;
    return s === FAILED ? "text-error" : s === COMPLETED ? "text-success" : "text-warning";
}

// A notice's tones. Its icon stays muted while it runs or when it went well, so it takes a tone only for a failure or a
// stop; its status word is muted when completed and toned otherwise.
export function noticeTones(status: string | undefined, word: string | undefined): { icon?: string; word?: string } {
    return {
        icon: status != null && status !== COMPLETED && status !== RUNNING ? statusTone(status) : undefined,
        word: word != null && word !== COMPLETED ? statusTone(word) : undefined,
    };
}

// A prompt that is one JSON document (a pasted payload) reads as code, not as prose.
export function isJsonDocument(text: string): boolean {
    if (!/^[[{]/.test(text)) return false;
    try {
        JSON.parse(text);
        return true;
    } catch {
        return false;
    }
}
