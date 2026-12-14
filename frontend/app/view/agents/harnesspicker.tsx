// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0
//
// The shared harness picker: an inline name in the composer's "Answered by" line, opening an
// Autonomy-style menu of one descriptive row per harness. Its one host is Pet Errand (consult
// operation, no disclosure); the run-worker operation and its unattended-authority disclosure remain
// for a run composer.
// The pure derivation functions live here too so the picker and the composer dispatch share one module.

import { AnchoredMenuPanel, MenuRadioRow, useAnchoredMenu } from "@/app/element/anchoredmenu";
import { turnTransition } from "@/app/element/motiontokens";
import { cn } from "@/util/util";
import { type Placement } from "@floating-ui/react";
import { useAtomValue } from "jotai";
import { ChevronDown } from "lucide-react";
import { harnessesAtom, harnessPreferenceAtom, setPreferredHarness, useEmptyCatalogRetry } from "./harnessstore";
import { RuntimeMark } from "./runtimemark";

export type HarnessOperation = "consult" | "run-worker";

export function supportsOperation(h: HarnessInfo, operation: HarnessOperation): boolean {
    return operation === "consult" ? h.consultcapable : h.runworkercapable;
}

export interface HarnessPickerItem {
    runtime: string;
    label: string;
    selected: boolean;
    selectable: boolean;
    unavailableReason?: "unsupported" | "not-installed";
    disclosure?: string;
}

export function harnessPickerItems(
    harnesses: HarnessInfo[],
    runtime: string,
    operation: HarnessOperation
): HarnessPickerItem[] {
    return harnesses.map((h) => {
        const supported = supportsOperation(h, operation);
        return {
            runtime: h.runtime,
            label: h.label,
            selected: h.runtime === runtime,
            selectable: h.installed && supported,
            unavailableReason: !supported
                ? ("unsupported" as const)
                : !h.installed
                  ? ("not-installed" as const)
                  : undefined,
            disclosure: operation === "run-worker" ? "Can edit files and run commands without approval." : undefined,
        };
    });
}

export interface HarnessPickerFace {
    label: string;
    valid: boolean;
}

// harnessPickerFace derives the chip's face from the current runtime. An empty runtime means no
// preference exists; an unknown runtime renders its id so the operator sees exactly what is saved.
export function harnessPickerFace(
    runtime: string,
    harnesses: HarnessInfo[],
    operation: HarnessOperation
): HarnessPickerFace {
    if (runtime === "") {
        return { label: "Choose harness", valid: false };
    }
    const item = harnesses.find((h) => h.runtime === runtime);
    if (item == null) {
        return { label: `Unknown: ${runtime}`, valid: false };
    }
    if (!item.installed || !supportsOperation(item, operation)) {
        return { label: item.label, valid: false };
    }
    return { label: item.label, valid: true };
}

interface HarnessPickerProps {
    operation: HarnessOperation;
    placement?: Placement;
    className?: string;
}

export function HarnessPicker({ operation, placement = "top-start", className }: HarnessPickerProps) {
    const pref = useAtomValue(harnessPreferenceAtom);
    const harnesses = useAtomValue(harnessesAtom);
    // with an empty catalog the face would read "Unknown: <runtime>" for the rest of the session
    useEmptyCatalogRetry(true, harnesses.length === 0);

    const runtime = pref.route?.runtime ?? "";
    const face = harnessPickerFace(runtime, harnesses, operation);
    const items = harnessPickerItems(harnesses, runtime, operation);
    const checked = items.findIndex((item) => item.selected);
    const menu = useAnchoredMenu(placement, checked < 0 ? null : checked);

    return (
        <>
            <button
                ref={menu.setTrigger}
                {...menu.getTriggerProps()}
                type="button"
                data-testid="harness-picker"
                data-harness-operation={operation}
                data-harness-runtime={runtime || ""}
                title="Harness — which coding agent runs this"
                className={cn(
                    "inline-flex h-5 flex-none cursor-pointer items-center gap-1 rounded-[5px] px-[5px] text-[11px] font-semibold",
                    "hover:bg-surface-hover hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent",
                    menu.open ? "bg-surface-hover text-primary" : "text-secondary",
                    className
                )}
            >
                {/* every invalid face blocks Ask the same way, so each reads amber, not only "Choose harness" */}
                {!face.valid ? <span className="h-[5px] w-[5px] flex-none rounded-full bg-warning" /> : null}
                <span className={cn("truncate", !face.valid && "text-warning-soft")}>{face.label}</span>
                {pref.saving ? (
                    <span className="font-mono text-[10.5px] font-normal text-muted">saving</span>
                ) : (
                    <ChevronDown
                        aria-hidden="true"
                        size={10}
                        strokeWidth={2.4}
                        style={turnTransition}
                        className={cn(
                            "flex-none text-muted transition-transform motion-reduce:transition-none",
                            menu.open && "rotate-180"
                        )}
                    />
                )}
            </button>
            <AnchoredMenuPanel menu={menu} label="Harness" className="w-[300px]">
                {items.map((item, index) => (
                    <MenuRadioRow
                        key={item.runtime}
                        menu={menu}
                        index={index}
                        checked={item.selected}
                        disabled={!item.selectable}
                        onPick={() => setPreferredHarness(item.runtime)}
                        data-testid={`harness-option-${item.runtime}`}
                        className="items-start gap-2.5 py-2"
                        checkClassName="mt-[3px]"
                    >
                        <RuntimeMark runtime={item.runtime} className="mt-[2px] h-4 w-4 flex-none" />
                        <span className="min-w-0 flex-1">
                            <span
                                className={cn(
                                    "block text-[12.5px] font-semibold",
                                    item.selected ? "text-accent" : "text-primary"
                                )}
                            >
                                {item.label}
                            </span>
                            {item.unavailableReason != null ? (
                                <span className="mt-[3px] block text-[11px] leading-[1.45] text-muted">
                                    {item.unavailableReason === "not-installed"
                                        ? "not installed"
                                        : "unsupported for this action"}
                                </span>
                            ) : item.disclosure != null ? (
                                <span className="mt-[3px] block text-[11px] leading-[1.45] text-muted">
                                    {item.disclosure}
                                </span>
                            ) : null}
                        </span>
                    </MenuRadioRow>
                ))}
                {pref.error != null ? (
                    <div className="mt-1 border-t border-border px-[9px] pb-1 pt-2 font-mono text-[10.5px] text-error">
                        saving failed: {pref.error}
                    </div>
                ) : null}
            </AnchoredMenuPanel>
        </>
    );
}
