// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0
//
// Continue on a stopped or finished initiative: the button opens a field for what to do next, and sending it, empty or
// not, puts the initiative back in auto. Hub's band, the report's footer and the final review card share it. The fields
// are held here by initiative, since Hub unmounts on a surface switch and a line half typed has to survive it.

import { composerReveal } from "@/app/element/motiontokens";
import { PaneReveal } from "@/app/element/panereveal";
import { atoms } from "@/app/store/global-atoms";
import { globalStore } from "@/app/store/jotaiStore";
import { RpcApi } from "@/app/store/wshclientapi";
import { TabRpcClient } from "@/app/store/wshrpcutil";
import { ErrorLine } from "@/app/view/agents/brainstormui";
import { fireAndForget } from "@/util/util";
import { atom, useAtomValue, type PrimitiveAtom } from "jotai";
import { canContinue } from "./autonomymodel";
import { stateRpcTimeoutMs } from "./briefingstore";
import { ReplyField } from "./replyfield";

type Field = { text: string; busy: boolean; error: string | null };

const fieldsAtom = atom<ReadonlyMap<string, Field>>(new Map()) as PrimitiveAtom<ReadonlyMap<string, Field>>;

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

function setField(oid: string, field: Field | null): void {
    const next = new Map(globalStore.get(fieldsAtom));
    if (field == null) {
        next.delete(oid);
    } else {
        next.set(oid, field);
    }
    globalStore.set(fieldsAtom, next);
}

async function sendContinue(oid: string, text: string): Promise<void> {
    const field = globalStore.get(fieldsAtom).get(oid);
    if (field == null || field.busy) {
        return;
    }
    setField(oid, { ...field, busy: true, error: null });
    try {
        await RpcApi.EffortAutoCommand(
            TabRpcClient,
            {
                effortoid: oid,
                action: "continue",
                next: text || undefined,
                // a continue starts a new conductor when the last one's tab was closed
                workspaceid: globalStore.get(atoms.workspaceId),
            },
            { timeout: stateRpcTimeoutMs }
        );
    } catch (e) {
        setField(oid, { ...field, busy: false, error: message(e) });
        return;
    }
    setField(oid, null);
}

// open: the Continue button gives way to the field's own
export function useContinue(effort: Effort): { open: boolean; start: () => void } {
    const open = useAtomValue(fieldsAtom).has(effort.oid);
    return { open, start: () => setField(effort.oid, { text: "", busy: false, error: null }) };
}

export function ContinueField({ effort }: { effort: Effort }) {
    const { oid, autonomy } = effort;
    const field = useAtomValue(fieldsAtom).get(oid);
    const open = field != null && autonomy != null && canContinue(autonomy);
    return (
        <PaneReveal open={open} variants={composerReveal}>
            <div data-effort-continue className="flex flex-col gap-[6px] pt-[7px]">
                <ReplyField
                    label={`What to do next on “${effort.title}”`}
                    placeholder="What to do next, or leave it empty…"
                    send="Continue"
                    busy={field?.busy ?? false}
                    text={field?.text ?? ""}
                    onText={(text) => field != null && setField(oid, { ...field, text })}
                    onSend={(text) => fireAndForget(() => sendContinue(oid, text))}
                    onCancel={() => setField(oid, null)}
                />
                <ErrorLine error={field?.error ?? null} attrs={{ "data-effort-continue-error": "" }} />
            </div>
        </PaneReveal>
    );
}
