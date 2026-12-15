// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0
//
// The branch Make manual kept, on the initiative's tab with its Merge. The words are keptBranchView's
// (keptbranchmodel.ts); the merge is the one every other place sends (effortmerge.ts).

import { cardVariants, foldLineReveal } from "@/app/element/motiontokens";
import { cn, fireAndForget } from "@/util/util";
import { GitBranch } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { useState } from "react";
import { SMALL_BTN } from "./briefstyle";
import { briefUndo } from "./briefundo";
import { mergeEffort, mergeNotice } from "./effortmerge";
import { keptBranchView, type KeptBranchView } from "./keptbranchmodel";

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

// it arrives with Make manual and leaves once its merge lands (moments 1, 2)
export function KeptBranch({ effort }: { effort: Effort }) {
    const view = keptBranchView(effort);
    return (
        <AnimatePresence initial={false}>
            {view != null ? (
                <motion.div
                    variants={cardVariants}
                    initial="initial"
                    animate="animate"
                    exit="exit"
                    className="flex-none"
                >
                    <KeptBranchBar oid={effort.oid} title={effort.title} view={view} />
                </motion.div>
            ) : null}
        </AnimatePresence>
    );
}

function KeptBranchBar({ oid, title, view }: { oid: string; title: string; view: KeptBranchView }) {
    const [busy, setBusy] = useState(false);
    const merge = () => {
        setBusy(true);
        fireAndForget(async () => {
            try {
                // a merge that holds is not a failed call: the bar shows why
                briefUndo.notify(mergeNotice(await mergeEffort(oid), title));
            } catch (e) {
                briefUndo.error(`Merge · ${message(e)}`);
            } finally {
                setBusy(false);
            }
        });
    };
    return (
        <div
            data-hub-kept-branch={view.branch}
            className="flex flex-col rounded-[8px] border border-edge-mid bg-surface-raised px-[11px] py-[9px]"
        >
            <div className="flex min-w-0 items-center gap-[9px]">
                <GitBranch size={12} aria-hidden className="flex-none text-ink-mid" />
                <span className="flex-none text-[12.5px] text-secondary">{view.text}</span>
                <span
                    title={view.where ?? view.branch}
                    className="min-w-0 flex-1 truncate font-mono text-[10.5px] text-muted"
                >
                    {view.branch}
                </span>
                <button
                    type="button"
                    disabled={busy}
                    data-hub-kept-branch-merge
                    title="Merges the branch into main, after its last plan's Check and Verify if a planned run landed on it"
                    onClick={merge}
                    className={cn(SMALL_BTN, "flex-none font-mono disabled:cursor-default disabled:opacity-50")}
                >
                    {busy ? "Merging…" : "Merge"}
                </button>
            </div>
            {/* a hold grows its line under the branch (moment 6) */}
            <AnimatePresence initial={false}>
                {view.hold != null ? (
                    <motion.div
                        variants={foldLineReveal}
                        initial="initial"
                        animate="animate"
                        exit="exit"
                        className="overflow-hidden pl-[21px]"
                    >
                        <p
                            data-hub-kept-branch-hold
                            title={view.hold}
                            className="line-clamp-3 pt-[5px] text-[12px] text-warning-soft"
                        >
                            {view.hold}
                        </p>
                    </motion.div>
                ) : null}
            </AnimatePresence>
        </div>
    );
}
