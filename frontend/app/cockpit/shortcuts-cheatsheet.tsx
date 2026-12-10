// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

// Centered modal listing every registered binding, generated from bindingsAtom. Its sections are the dispatcher's
// layers, top first, so the sheet reads in the order a key is resolved; within a layer the current surface's own
// group leads, and each row names its group, since one layer holds several surfaces' keys.
// Opens on `?` (navigate posture) or via the command palette "Keyboard shortcuts" entry.

import { cheatsheetGroupOrder } from "@/app/cockpit/palette-commands";
import { ModalShell } from "@/app/modals/modalshell";
import { bindingsAtom } from "@/app/store/keybindings/store";
import { LAYERS } from "@/app/store/keybindings/types";
import { globalStore } from "@/app/store/jotaiStore";
import type { AgentsViewModel } from "@/app/view/agents/agents";
import { REGION_LABEL } from "@/app/view/jarvis/briefstyle";
import { formatChord } from "@/util/keysym";
import { cn } from "@/util/util";
import { atom, useAtomValue } from "jotai";
import { useMemo, useState } from "react";

export const cheatsheetOpenAtom = atom(false);

function keyChips(keys: string) {
    return formatChord(keys); // "Ctrl:Shift:Tab" -> ["^","⇧","Tab"]; "g p" -> ["g","p"]
}

export function ShortcutsCheatSheet({ model }: { model: AgentsViewModel }) {
    const open = useAtomValue(cheatsheetOpenAtom);
    const bindings = useAtomValue(bindingsAtom);
    const surface = useAtomValue(model.surfaceAtom);
    const [query, setQuery] = useState("");
    const close = () => globalStore.set(cheatsheetOpenAtom, false);

    const groups = useMemo(() => {
        const q = query.trim().toLowerCase();
        const filtered = q
            ? bindings.filter((b) => b.label.toLowerCase().includes(q) || b.keys.toLowerCase().includes(q))
            : bindings;
        return LAYERS.map((layer) => {
            const inLayer = filtered.filter((b) => b.layer === layer);
            const order = cheatsheetGroupOrder([...new Set(inLayer.map((b) => b.group))], surface);
            return [layer, order.flatMap((g) => inLayer.filter((b) => b.group === g))] as const;
        }).filter(([, items]) => items.length > 0);
    }, [bindings, query, surface]);

    return (
        <ModalShell open={open} onClose={close} className="flex flex-col w-[min(680px,93vw)] max-h-[74vh]" topClass="pt-[10vh]">
            {open ? (
                <>
                <div className="flex shrink-0 items-center justify-between border-b border-border px-4 py-[13px]">
                    <input
                        autoFocus
                        value={query}
                        onChange={(e) => setQuery(e.target.value)}
                        placeholder="Filter shortcuts…"
                        className="flex-1 bg-transparent text-[14px] text-primary outline-none placeholder:text-muted"
                    />
                    <span className="ml-3 shrink-0 rounded-[5px] border border-edge-mid px-[7px] py-0.5 font-mono text-[10.5px] text-muted">
                        esc
                    </span>
                </div>
                <div className="min-h-0 flex-1 overflow-y-auto px-4 py-3">
                    {groups.map(([layer, items]) => (
                        <div key={layer} data-cheatsheet-group={layer} className="mb-4">
                            <div className={cn(REGION_LABEL, "mb-1 text-muted")}>
                                {layer}
                            </div>
                            {items.map((b) => (
                                <div
                                    key={b.id}
                                    data-cheatsheet-binding={b.id}
                                    className="flex items-center justify-between py-[5px] text-[13px]"
                                >
                                    <span className="text-secondary">
                                        {b.label}
                                        <span className="ml-2 font-mono text-[10.5px] text-muted">{b.group}</span>
                                    </span>
                                    <span className="flex items-center gap-1">
                                        {keyChips(b.keys).map((k, i) => (
                                            <span
                                                key={i}
                                                className={cn(
                                                    "rounded-[5px] border border-edge-mid px-[6px] py-0.5 font-mono text-[10.5px] text-primary"
                                                )}
                                            >
                                                {k}
                                            </span>
                                        ))}
                                    </span>
                                </div>
                            ))}
                        </div>
                    ))}
                </div>
                </>
            ) : null}
        </ModalShell>
    );
}
