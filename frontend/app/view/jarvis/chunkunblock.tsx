// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0
//
// Unblock on a chunk the conductor parked: the card's button opens an answer field under it, since an unblock that
// says nothing sends the conductor back to the question it parked on. Hub's and the conductor overview's cards share it.

import { composerReveal } from "@/app/element/motiontokens";
import { PaneReveal } from "@/app/element/panereveal";
import { ErrorLine } from "@/app/view/agents/brainstormui";
import { fireAndForget } from "@/util/util";
import { useAtomValue } from "jotai";
import { chunkKey } from "./briefundo";
import {
    closeUnblock,
    openUnblock,
    parkedFor,
    sendUnblock,
    typeUnblock,
    unblockFieldsAtom,
    type UnblockUndo,
} from "./chunkunblockstore";
import { ReplyField } from "./replyfield";

// open: the card's Unblock button gives way to the field's own
export function useUnblock(effortOid: string, label: string): { open: boolean; start: () => void } {
    const oref = "effort:" + effortOid;
    const open = useAtomValue(unblockFieldsAtom).has(chunkKey(oref, label));
    return { open, start: () => openUnblock(oref, label) };
}

// needs draws what the chunk was parked for above the field, for a card that does not already say it
export function UnblockField({
    effort,
    label,
    needs,
    undo,
}: {
    effort: Effort;
    label: string;
    needs?: boolean;
    undo: UnblockUndo;
}) {
    const oref = "effort:" + effort.oid;
    const field = useAtomValue(unblockFieldsAtom).get(chunkKey(oref, label));
    const why = needs ? parkedFor(effort, label) : "";
    return (
        <PaneReveal open={field != null} variants={composerReveal}>
            <div data-chunk-unblock className="flex flex-col gap-[6px] pt-[7px]">
                {why ? (
                    <div
                        data-chunk-unblock-needs
                        className="text-[12.5px] leading-[1.5] break-words whitespace-pre-wrap text-foreground"
                    >
                        {why}
                    </div>
                ) : null}
                <ReplyField
                    label={`Answer for “${label}”`}
                    placeholder="Your answer, or leave it empty…"
                    send="Unblock"
                    busy={field?.busy ?? false}
                    text={field?.text ?? ""}
                    onText={(text) => typeUnblock(oref, label, text)}
                    onSend={(text) => fireAndForget(() => sendUnblock(effort, label, text, undo))}
                    onCancel={() => closeUnblock(oref, label)}
                />
                <ErrorLine error={field?.error ?? null} attrs={{ "data-chunk-unblock-error": "" }} />
            </div>
        </PaneReveal>
    );
}
