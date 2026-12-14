// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0
//
// Ambient attribution render bits: task tag chips (row-level), over engine D's real edges. Confidence is
// encoded the way the U3 graph encodes it — informing edges dash, weaker buckets recede — so a provisional
// edge never reads as canonical. A tag opens its record through the router, Ctrl peeking it.

import { openOrPeek } from "@/app/view/jarvis/openref";
import { edgeLabel } from "@/app/view/jarvis/recordband";
import { cn, fireAndForget } from "@/util/util";
import { useAtomValue } from "jotai";
import { useEffect, type MouseEvent } from "react";
import type { AgentsViewModel } from "./agents";
import { type AmbientRef, type AmbientTag } from "./ambient";
import { ambientProviderAtom, ensureAmbient } from "./ambientstore";

// Bucket -> chip weight. Mirrors jarvisgraphderive.attributionStyle's three steps, expressed as tokens
// rather than raw opacity: a chip is text, so its ink never drops below muted (the contrast floor) and
// the edge carries the weaker steps.
function chipTone(tag: AmbientTag): string {
    switch (tag.bucket) {
        case "strong":
            return "border-edge-strong text-secondary";
        case "medium":
            return "border-edge-mid text-muted";
        default:
            return "border-edge-faint text-muted";
    }
}

function openRecord(model: AgentsViewModel, e: MouseEvent, dossierId: string) {
    fireAndForget(() => openOrPeek(model, { kind: "record", dossierId }, e));
}

function tagTitle(tag: AmbientTag): string {
    return `${tag.label} · ${edgeLabel(tag)}`;
}

type AmbientViewProps = AmbientRef & { model: AgentsViewModel };

export function AmbientTags({ model, oref, links }: AmbientViewProps) {
    const provider = useAtomValue(ambientProviderAtom);
    useEffect(ensureAmbient, []);
    const tags = provider.tagsFor({ oref, links });
    if (tags.length === 0) {
        return null;
    }
    return (
        <span className="flex flex-wrap items-center gap-1">
            {tags.map((t) => (
                <button
                    key={t.taskId}
                    type="button"
                    title={`${tagTitle(t)} · open the record`}
                    onClick={(e) => openRecord(model, e, t.taskId)}
                    className={cn(
                        "cursor-pointer rounded-[4px] border px-1.5 py-px font-mono text-[10.5px] uppercase tracking-[.06em] hover:border-accent hover:text-primary",
                        t.state === "informing" ? "border-dashed" : "border-solid",
                        chipTone(t)
                    )}
                >
                    {t.label}
                </button>
            ))}
        </span>
    );
}
