// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0
//
// Pure: the words of an initiative's kept branch (Effort.keptbranch), the one Make manual left unmerged.

export type KeptBranchView = {
    text: string;
    branch: string;
    // its tree's folder, where the record names one
    where: string | null;
    // why the last merge did not land
    hold: string | null;
};

const holdText = (merge: RunLand): string => ["Merge held", merge.reason].filter(Boolean).join(": ");

export function keptBranchView(effort: Effort): KeptBranchView | null {
    const kept = effort.keptbranch;
    if (kept == null) {
        return null;
    }
    return {
        // not "has commits main lacks": one git could not read is kept too
        text: "Branch kept, not merged",
        branch: kept.branch,
        where: kept.worktree || null,
        hold: kept.merge != null ? holdText(kept.merge) : null,
    };
}
