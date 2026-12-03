// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0
//
// Pure: how a background task's notification is headed, at the desk (narrationtimeline.tsx) and on the phone page, which
// bundles this file.

import type { AgentEntry } from "./agentsviewmodel";

type Notification = Extract<AgentEntry, { kind: "notification" }>;
export type NotificationSource = NonNullable<Notification["source"]>;

// each source's label, and the leading words of its summary the label already says (Claude Code writes
// "Background command "x" completed", "Monitor event: "x"", "Agent "x" finished")
const LABELS: Record<NotificationSource, { label: string; lead: RegExp }> = {
    command: { label: "Background command", lead: /^Background command\b:?\s*/ },
    monitor: { label: "Monitor", lead: /^Monitor(?: event)?\b:?\s*/ },
    subagent: { label: "Subagent", lead: /^(?:Sub)?agent\b:?\s*/i },
};

// the status word after the text, unless the text already says it ("… failed with exit code 2")
function statusWordOf(text: string, status: string | undefined): string | undefined {
    if (status == null) return undefined;
    return new RegExp(`\\b${status.replace(/\W/g, "")}\\b`, "i").test(text) ? undefined : status;
}

// a notification's label, its summary without the words the label repeats, and its status word. With no known source a
// notice reads "Background task" when it has a status and "Notice" when it is free text. A notice is headed by its first
// line.
export function noticeHead({
    source,
    summary,
    status,
    notice,
}: Pick<Notification, "source" | "summary" | "status" | "notice">): { label: string; text: string; word?: string } {
    const known = source != null ? LABELS[source] : undefined;
    const line = notice ? summary.split("\n")[0] : summary;
    const text = known ? line.replace(known.lead, "") : line;
    const label = known?.label ?? (notice && !status ? "Notice" : "Background task");
    return { label, text, word: statusWordOf(text, status) };
}
