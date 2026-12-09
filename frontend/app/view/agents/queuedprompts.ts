// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0
//
// The messages waiting on an agent, drawn at the foot of the Rendered transcript: Claude Code's own queue, read from
// the transcript's queue-operation records, or for pi, the box's sends it has not taken. A box message sent mid-turn
// is typed into the terminal, so it waits there.

import type { AgentEntry } from "./agentsviewmodel";
import type { TranscriptRecord } from "./transcriptrecords";

// a prompt waiting in Claude Code's own queue; no text when claude recorded none (one typed during a compaction)
export type WaitingPrompt = { key: string; text?: string; ts?: number };

// a message the person sent from the box, by when it was sent
export type SentPrompt = { text: string; ts: number };

// how far a content-less enqueue may sit from the box send it stands for; a send is typed into the terminal at once
export const SEND_TO_ENQUEUE_MS = 5000;

export type FootItem = {
    key: string;
    text: string;
    // a slash command draws as its command row
    command?: { name: string; args?: string };
};

const NOTIFICATION_PREFIX = "<task-notification>";

type Queued = { key: string; content?: string; ts?: number };

function drawable(content: unknown): content is string {
    return typeof content === "string" && content.trim() !== "" && !content.trimStart().startsWith(NOTIFICATION_PREFIX);
}

// a user record's text: what a queued prompt's content equals once claude takes it; empty for a tool result
function promptText(content: unknown): string {
    if (typeof content === "string") {
        return content;
    }
    if (!Array.isArray(content)) {
        return "";
    }
    return content
        .filter((b) => b?.type === "text" && typeof b.text === "string")
        .map((b) => b.text)
        .join("\n");
}

// Claude Code's queue as its records leave it: enqueue adds, remove takes the message it names, popAll takes all. A
// dequeue names none, so it takes the prompt claude writes next: the queued message with that text, else one with no
// recorded text, else nothing (its enqueue came before the records). Until that prompt lands it takes the oldest. A
// prompt whose text is still queued takes it even with no dequeue left to answer. An enqueue with no content waits
// with no text; a task notification or a blank one holds a place but draws nothing.
export function waitingPrompts(records: readonly TranscriptRecord[]): WaitingPrompt[] {
    let queue: Queued[] = [];
    // dequeues whose prompt has not landed yet
    let taking = 0;
    // a key that survives the retained window sliding: the enqueue's time, and how many came at that time before it
    const atTime = new Map<string, number>();
    for (const r of records) {
        const rec = r as {
            type?: unknown;
            operation?: unknown;
            content?: unknown;
            timestamp?: unknown;
            message?: { content?: unknown };
        } | null;
        if (rec?.type === "user") {
            const text = promptText(rec.message?.content);
            if (text === "") {
                continue;
            }
            let at = queue.findIndex((q) => q.content === text);
            if (taking > 0) {
                taking--;
                if (at < 0) {
                    at = queue.findIndex((q) => q.content === undefined);
                }
            }
            if (at >= 0) {
                queue.splice(at, 1);
            }
            continue;
        }
        if (rec?.type !== "queue-operation") {
            continue;
        }
        const content = typeof rec.content === "string" ? rec.content : undefined;
        switch (rec.operation) {
            case "enqueue": {
                const stamp = String(rec.timestamp);
                const n = atTime.get(stamp) ?? 0;
                atTime.set(stamp, n + 1);
                const ts = typeof rec.timestamp === "string" ? Date.parse(rec.timestamp) : NaN;
                queue.push({ key: `cc:${stamp}:${n}`, content, ...(Number.isFinite(ts) ? { ts } : {}) });
                continue;
            }
            case "remove": {
                const at = queue.findIndex((q) => q.content === content);
                if (at >= 0) {
                    queue.splice(at, 1);
                }
                continue;
            }
            case "dequeue":
                taking++;
                continue;
            case "popAll":
                queue = [];
                taking = 0;
                continue;
        }
    }
    queue.splice(0, taking);
    return queue
        .filter((q) => q.content === undefined || drawable(q.content))
        .map((q) => ({
            key: q.key,
            ...(q.content === undefined ? {} : { text: q.content }),
            ...(q.ts == null ? {} : { ts: q.ts }),
        }));
}

function parseSlash(text: string): { name: string; args?: string } | undefined {
    const t = text.trim();
    if (!t.startsWith("/")) {
        return undefined;
    }
    const space = t.search(/\s/);
    if (space < 0) {
        return { name: t };
    }
    return { name: t.slice(0, space), args: t.slice(space).trim() };
}

// The box send each content-less enqueue stands for: the latest one not yet taken sent in the window before it. Matched
// from the newest enqueue back, since a send that runs at once (the /compact a compaction started with) is never queued
// and so must lose to the later send that was.
function sentTexts(waiting: readonly WaitingPrompt[], sent: readonly SentPrompt[]): Map<string, string> {
    const taken = new Set<SentPrompt>();
    const texts = new Map<string, string>();
    const newestFirst = [...sent].reverse();
    for (const w of [...waiting].reverse()) {
        if (w.text != null || w.ts == null) {
            continue;
        }
        const hit = newestFirst.find((s) => !taken.has(s) && s.ts <= w.ts! && w.ts! - s.ts <= SEND_TO_ENQUEUE_MS);
        if (hit != null) {
            taken.add(hit);
            texts.set(w.key, hit.text);
        }
    }
    return texts;
}

// The foot list: Claude Code's waiting prompts, in the order they were sent. One claude recorded no text for takes the
// text of the box send it stands for, and draws nothing when no send explains it.
export function footList(waiting: readonly WaitingPrompt[], sent: readonly SentPrompt[] = []): FootItem[] {
    const filled = sentTexts(waiting, sent);
    const items: FootItem[] = [];
    for (const w of waiting) {
        const text = w.text ?? filled.get(w.key);
        if (text == null) {
            continue;
        }
        const command = parseSlash(text);
        items.push(command != null ? { key: w.key, text, command } : { key: w.key, text });
    }
    return items;
}

// A pi agent's foot: pi writes no queue to its transcript, so it is the box's own sends while the agent works, each
// until a pi user entry containing its text lands at or after it. A send from before the agent's last prompt boundary
// (`since`) is gone, answered or not: the turn it waited on has ended.
export function piFootList(
    sent: readonly SentPrompt[],
    entries: readonly AgentEntry[],
    working: boolean,
    since: number | null
): FootItem[] {
    if (!working) {
        return [];
    }
    const users = entries.filter((e): e is Extract<AgentEntry, { kind: "user" }> => e.kind === "user" && e.ts != null);
    const atTime = new Map<number, number>();
    const items: FootItem[] = [];
    for (const s of sent) {
        const n = atTime.get(s.ts) ?? 0;
        atTime.set(s.ts, n + 1);
        if ((since != null && s.ts < since) || users.some((u) => u.ts! >= s.ts && u.text.includes(s.text))) {
            continue;
        }
        const key = `pi:${s.ts}:${n}`;
        const command = parseSlash(s.text);
        items.push(command != null ? { key, text: s.text, command } : { key, text: s.text });
    }
    return items;
}
