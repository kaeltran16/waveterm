// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

import { fmtSize } from "@/app/cockpit/resmon";
import { describe, expect, it } from "vitest";
import { storageScenarios } from "./storagefixtures";
import {
    CLEAR_LEAD,
    CLEAR_TAIL,
    clearButton,
    clearPlan,
    deletePlan,
    navSummary,
    pollWanted,
    rescanEnabled,
    resultNotice,
    scanErrorText,
    scannedLabel,
    shouldAutoScan,
    storageAlerts,
    storageSections,
    storageStats,
    type StorageRowVM,
} from "./storagemodel";

// the canvas's sample machine: 2026-10-14 at 09:40, local time
const NOW = new Date(2026, 9, 14, 9, 40).getTime();
const S = storageScenarios(NOW);
const SKIPPED = ".waveterm\\worktrees\\9e473bf8";

function rows(r: StorageReportData): StorageRowVM[] {
    return storageSections(r, NOW).flatMap((s) => s.rows);
}

function row(r: StorageReportData, path: string): StorageRowVM {
    const found = rows(r).find((w) => w.path === path);
    expect(found, path).toBeDefined();
    return found;
}

function item(r: StorageReportData, shortPath: string): StorageItem {
    return r.items.find((it) => it.id === row(r, shortPath).id);
}

const text = (parts: { text: string }[]) => parts.map((p) => p.text).join("");

describe("storage (board Main)", () => {
    it("lists three sections with 14 Left over rows", () => {
        const sections = storageSections(S.storage, NOW);
        expect(sections.map((s) => [s.group, s.title, s.meta])).toEqual([
            ["left", "Left over", "its run finished, or no run owns it"],
            ["inuse", "In use", "a run is working in it"],
            ["kept", "Kept on purpose", "caches and history Arc reads"],
        ]);
        expect(sections.map((s) => s.rows.length)).toEqual([14, 1, 9]);
    });
    it("orders Left over by kind then newest, and Kept by size", () => {
        const [left, , kept] = storageSections(S.storage, NOW);
        expect(left.rows.map((w) => w.path)).toEqual([
            "wt\\7c1e4f2a",
            "arc-wt\\bd67b1fe",
            "arc-wt\\3425249d",
            "arc-wt\\009152b3",
            "arc-wt\\866e3b50",
            "arc-wt\\a6cf3f86",
            ".waveterm\\worktrees (16)",
            SKIPPED,
            "wave/f15cd1a3",
            "wave/021cb57c",
            "Temp\\arc-final-* (21)",
            "arc-final-out-* (2)",
            ".claude\\projects\\*-4b7e2a91* (3)",
            ".pi\\*-c03f9e12* (2)",
        ]);
        expect(kept.rows.map((w) => w.path)).toEqual([
            "arc-final\\target",
            "final\\target",
            "arc-final\\target-1",
            "arc-final\\target-2",
            ".claude\\projects",
            "data\\final-shots (31)",
            ".pi",
            "arc-final\\stores-* (2)",
            "final\\stores-* (1)",
        ]);
    });
    it("shows the stat tiles, the Clear button and the nav summary", () => {
        expect(storageStats(S.storage)).toEqual([
            { group: "left", label: "Left over", value: "375 MB", bytes: expect.any(Number), sub: "14 items" },
            { group: "inuse", label: "In use", value: "51 MB", bytes: expect.any(Number), sub: "1 live run" },
            {
                group: "kept",
                label: "Kept on purpose",
                value: "17.5 GB",
                bytes: expect.any(Number),
                sub: "9 items · caches and history",
            },
        ]);
        // the tile rolls bytes, so it has to be the number the shown value was formatted from
        expect(storageStats(S.storage).map((t) => fmtSize(t.bytes ?? -1))).toEqual(["375 MB", "51 MB", "17.5 GB"]);
        expect(clearButton(S.storage)).toEqual({ show: true, enabled: true, label: "Clear 326 MB left over" });
        expect(rescanEnabled(S.storage)).toBe(true);
        expect(navSummary(S.storage)).toEqual({ count: "17.9 GB", pill: "375 MB left over" });
        expect(scannedLabel(S.storage, NOW)).toBe("scanned 09:40");
        expect(resultNotice(S.storage)).toBeNull();
        expect(pollWanted(S.storage)).toBe(false);
    });
    it("tags the checkout with unique commits as skipped, with Delete anyway", () => {
        const w = row(S.storage, SKIPPED);
        expect(w.tag).toEqual({ text: "Clear skips it", tone: "muted" });
        expect(w.canDelete).toBe(true);
        expect(w.kind).toBe("checkout, old in-project layout · clean");
        expect(w.owner).toBe("Finish the user notes feature: chunks 8, 9 and 10");
        expect(w.ownerMeta).toBe("waveterm · cancelled 10-08");
        expect(w.loses).toBe("2 commits only on wave/9e473bf8");
        expect(w.losesMuted).toBe(false);
        expect(rows(S.storage).filter((x) => x.canDelete)).toHaveLength(1);
    });
    it("words the rows as the canvas does", () => {
        const landed = row(S.storage, "arc-wt\\bd67b1fe");
        expect(landed).toMatchObject({
            kind: "landing tree, emptied · not in git",
            owner: "Investigation engine leak-check escape fix",
            ownerMeta: "cyber_anomaly_detector · landed 09:31",
            size: "8 KB",
            idle: "9m",
            loses: "Nothing",
            losesMuted: true,
            tag: null,
            canDelete: false,
        });
        expect(row(S.storage, "arc-wt\\009152b3").ownerMeta).toBe("waveterm · landed 10-13");
        expect(row(S.storage, ".waveterm\\worktrees (16)")).toMatchObject({
            kind: "old in-project trees, emptied · not in git",
            owner: "16 finished runs",
            ownerMeta: "waveterm · before 10-12",
            size: "192 KB",
            idle: "3d+",
            run: null,
        });
        expect(row(S.storage, "wave/021cb57c")).toMatchObject({
            kind: "branch only, no folder",
            ownerMeta: "cyber_anomaly_detector · cancelled 09-30",
            size: "—",
            barPct: 0,
            loses: "Nothing: every commit is also on SIEM-1707_anomaly-hypothesis-system-backup-20261001",
            losesMuted: true,
        });
        expect(row(S.storage, "wave/f15cd1a3")).toMatchObject({
            kind: "branch only · held land you dismissed",
            ownerMeta: "cyber_anomaly_detector · held 10-06",
        });
        expect(row(S.storage, "Temp\\arc-final-* (21)")).toMatchObject({
            kind: "Final outputs from hand-run Finals",
            owner: "No run",
            ownerMeta: "final-verify.mjs run by hand",
            size: "208 MB",
            run: null,
        });
        expect(row(S.storage, "arc-wt\\dca34385")).toMatchObject({
            kind: "landing tree · in git",
            ownerMeta: "waveterm · executing",
            idle: "now",
            loses: "The run’s work in progress",
            run: { kind: "run", runId: "dca34385-7b2e-4c1a-9f3d-2e8b6a1c4d70" },
        });
        expect(row(S.storage, "arc-final\\target")).toMatchObject({
            kind: "Final build slot 0 · warm cargo target",
            owner: "Final stage",
            ownerMeta: "shared by every run’s Final",
            size: "4.1 GB",
            barPct: 100,
            idle: "15d",
            loses: "The next Final on slot 0 builds the app cold",
        });
        expect(row(S.storage, ".claude\\projects")).toMatchObject({ owner: "Claude Code", idle: "—" });
        expect(row(S.storage, ".pi")).toMatchObject({ owner: "pi", kind: "pi sessions and config", idle: "—" });
        expect(row(S.storage, "data\\final-shots (31)")).toMatchObject({
            kind: "Final screenshots of 31 runs · kept 30 days",
            idle: "—",
            loses: "Those runs’ Final steps stop opening their screenshots",
        });
        expect(row(S.storage, "arc-final\\stores-* (2)")).toMatchObject({ idle: "2d+", loses: "Nothing" });
    });
    it("titles a run's transcripts by its run, else by the prefix, aged from when the run finished", () => {
        expect(row(S.storage, ".claude\\projects\\*-4b7e2a91* (3)")).toMatchObject({
            kind: "agent transcripts of a finished run",
            owner: "Clear run-tree transcripts, keep Usage history",
            ownerMeta: "landed 09-28",
            run: { kind: "run", runId: "4b7e2a91-6c3d-4e8f-a1b2-c3d4e5f60718" },
            size: "9 MB",
            idle: "16d",
            loses: "Its agent replay; Usage keeps its tokens",
            losesMuted: false,
            tag: null,
            canDelete: false,
        });
        expect(row(S.storage, ".pi\\*-c03f9e12* (2)")).toMatchObject({
            owner: "c03f9e12",
            ownerMeta: "no stored run · aged by last write",
            run: null,
            size: "3 MB",
            idle: "20d",
        });
    });
});

describe("clearPlan (board Confirm)", () => {
    it("counts member folders, lists what it skips, and sums the clearable rows", () => {
        const plan = clearPlan(S.storage);
        expect(plan.title).toBe("Clear 326 MB left over?");
        expect(plan.lead).toBe(CLEAR_LEAD);
        expect(plan.lead).toBe("Deletes what no run needs and loses nothing:");
        expect(plan.lines).toEqual([
            "22 empty run folders",
            "2 wave branches whose commits are on other branches",
            "23 output folders of Finals run by hand",
            "5 agent transcript folders of finished runs: those runs lose their agent replay but keep their Usage",
        ]);
        expect(plan.skipped).toEqual([{ path: SKIPPED, reason: "2 commits are only on its branch." }]);
        expect(plan.tail).toBe(CLEAR_TAIL);
        expect(plan.tail).toBe("Live runs and kept items are never touched.");
        expect(plan.ids).toHaveLength(13);
        expect(plan.ids).not.toContain(row(S.storage, SKIPPED).id);
    });
    it("drops a line whose count is 0", () => {
        const onlyBranches = { ...S.storage, items: S.storage.items.filter((it) => it.kind === "branch") };
        expect(clearPlan(onlyBranches).lines).toEqual(["2 wave branches whose commits are on other branches"]);
    });
    it("clears run transcripts alone with their ids, size and folder count", () => {
        const only = { ...S.storage, items: S.storage.items.filter((it) => it.kind === "runtranscripts") };
        const plan = clearPlan(only);
        expect(plan.ids).toEqual(["runtranscripts:4b7e2a91", "runtranscripts:c03f9e12"]);
        expect(plan.title).toBe("Clear 12 MB left over?");
        expect(plan.lines).toEqual([
            "5 agent transcript folders of finished runs: those runs lose their agent replay but keep their Usage",
        ]);
    });
    it("names one folder in the singular", () => {
        const one: StorageItem = {
            id: "runtranscripts:77aa11bb",
            kind: "runtranscripts",
            group: "left",
            paths: ["C:\\h\\.claude\\projects\\C--arc-wt-77aa11bb"],
            count: 1,
            size: 1024,
            clearable: true,
        };
        expect(clearPlan({ scants: 1, items: [one] }).lines).toEqual([
            "1 agent transcript folder of a finished run: that run loses its agent replay but keeps its Usage",
        ]);
    });
});

describe("deletePlan (board DeleteOne)", () => {
    it("a checkout with its branch", () => {
        const plan = deletePlan(item(S.storage, SKIPPED));
        expect(plan.title).toBe("Delete 9e473bf8 and its branch?");
        expect(text(plan.lead)).toBe(
            "Deletes the checkout .waveterm\\worktrees\\9e473bf8 (49 MB) and the branch wave/9e473bf8. These 2 commits are on no other branch and are lost for good:"
        );
        expect(plan.lead.filter((p) => p.strong).map((p) => p.text)).toEqual([SKIPPED, "wave/9e473bf8"]);
        expect(plan.commits).toEqual([
            { sha: "ad962fe1", subject: "docs: drop the notes palette plan from this run" },
            { sha: "01a08218", subject: "docs: spec and plan for User notes in the palette" },
        ]);
        expect(plan.dirtyLine).toBeNull();
        expect(plan.cta).toBe("Delete and lose 2 commits");
    });
    it("a branch-only row", () => {
        const plan = deletePlan({
            id: "branch:p:refs/heads/wave/77aa11bb-0000-4000-8000-000000000000",
            kind: "branch",
            group: "left",
            branch: "wave/77aa11bb-0000-4000-8000-000000000000",
            onlycount: 3,
            onlycommits: [{ sha: "aaaa1111", subject: "feat: a" }],
            size: 0,
            skip: "commits",
        });
        expect(plan.title).toBe("Delete wave/77aa11bb?");
        expect(text(plan.lead)).toBe(
            "Deletes the branch wave/77aa11bb. These 3 commits are on no other branch and are lost for good:"
        );
        expect(plan.cta).toBe("Delete and lose 3 commits");
    });
    it("a dirty checkout with no unique commits", () => {
        const plan = deletePlan({
            id: "legacytree:C:\\p\\.waveterm\\worktrees\\5c5c5c5c-0000-4000-8000-000000000000",
            kind: "legacytree",
            group: "left",
            path: "C:\\p\\.waveterm\\worktrees\\5c5c5c5c-0000-4000-8000-000000000000",
            branch: "wave/5c5c5c5c-0000-4000-8000-000000000000",
            tracked: true,
            hasgit: true,
            dirty: 4,
            size: 2 * 1024 * 1024,
            skip: "dirty",
        });
        expect(plan.title).toBe("Delete 5c5c5c5c and its branch?");
        expect(text(plan.lead)).toBe(
            "Deletes the checkout .waveterm\\worktrees\\5c5c5c5c (2 MB) and the branch wave/5c5c5c5c."
        );
        expect(plan.commits).toEqual([]);
        expect(plan.dirtyLine).toBe("Its 4 uncommitted files are lost for good.");
        expect(plan.cta).toBe("Delete and lose 4 uncommitted files");
    });
    it("names both losses when a checkout has unique commits and uncommitted files", () => {
        const both = { ...item(S.storage, SKIPPED), dirty: 1, skip: "dirty" };
        expect(deletePlan(both).cta).toBe("Delete and lose 2 commits and 1 uncommitted file");
        expect(deletePlan(both).dirtyLine).toBe("Its 1 uncommitted file is lost for good.");
    });
});

describe("states", () => {
    it("clearing: progress on the button, row tags, no Delete anyway, no Rescan", () => {
        expect(clearButton(S.clearing)).toEqual({ show: true, enabled: false, label: "Clearing 8 of 13…" });
        expect(rescanEnabled(S.clearing)).toBe(false);
        expect(pollWanted(S.clearing)).toBe(true);
        const all = rows(S.clearing);
        expect(all.some((w) => w.canDelete)).toBe(false);
        expect(all.filter((w) => w.tag?.text === "Cleared")).toHaveLength(7);
        expect(all.filter((w) => w.tag?.text === "Clearing…").map((w) => [w.path, w.tag.tone])).toEqual([
            ["wave/f15cd1a3", "accent"],
        ]);
        expect(row(S.clearing, SKIPPED).tag).toEqual({ text: "Clear skips it", tone: "muted" });
        expect(resultNotice(S.clearing)).toBeNull();
    });
    it("cleared: the notice names the held folder and that row says why", () => {
        expect(resultNotice(S.cleared)).toEqual({
            text: "Cleared 12 items, 326 MB freed.",
            failure: "1 couldn’t be cleared",
            failureWhy: "a process still has arc-wt\\3425249d open.",
        });
        const held = row(S.cleared, "arc-wt\\3425249d");
        expect(held.tag).toEqual({ text: "In use by a process", tone: "error" });
        expect(held.loses).toBe(
            "Couldn’t clear: a process has it open. Close the terminal or editor in it, then clear again."
        );
        expect(held.losesMuted).toBe(false);
        expect(clearButton(S.cleared)).toEqual({ show: true, enabled: true, label: "Clear again" });
        expect(storageStats(S.cleared)[0]).toMatchObject({ value: "49 MB", sub: "2 items" });
        expect(navSummary(S.cleared)).toEqual({ count: "17.6 GB", pill: "49 MB left over" });
        expect(row(S.cleared, SKIPPED).canDelete).toBe(true);
    });
    it("scanning: pending stats, no sections, no Clear, polling", () => {
        expect(storageStats(S.scanning).map((t) => [t.value, t.bytes, t.sub])).toEqual([
            ["…", null, "scanning"],
            ["…", null, "scanning"],
            ["…", null, "scanning"],
        ]);
        expect(storageSections(S.scanning, NOW)).toEqual([]);
        expect(clearButton(S.scanning).show).toBe(false);
        expect(rescanEnabled(S.scanning)).toBe(false);
        expect(pollWanted(S.scanning)).toBe(true);
        expect(scannedLabel(S.scanning, NOW)).toBe("scanning…");
        expect(navSummary(S.scanning)).toEqual({ count: "…", pill: null });
    });
    it("a Rescan with a result keeps Clear shown but disabled", () => {
        const rescan = { ...S.storage, scanning: true };
        expect(clearButton(rescan)).toEqual({ show: true, enabled: false, label: "Clear 326 MB left over" });
        expect(storageSections(rescan, NOW)).toHaveLength(3);
        expect(rows(rescan).some((w) => w.canDelete)).toBe(false);
    });
    it("error: the banner names the project and its rows are left out", () => {
        expect(S.error.errors.map(scanErrorText)).toEqual([
            "Couldn’t list the run trees of cyber_anomaly_detector: git exited 128, not a git repository. Its folders are left out until the project path is fixed.",
        ]);
        const all = rows(S.error);
        expect(all.some((w) => (w.ownerMeta + w.full).includes("cyber_anomaly_detector"))).toBe(false);
        expect(storageSections(S.error, NOW)[0].rows).toHaveLength(9);
    });
    it("clean: no Clear, an empty Left over, no pill", () => {
        expect(clearButton(S.clean).show).toBe(false);
        expect(storageSections(S.clean, NOW)[0].rows).toEqual([]);
        expect(storageStats(S.clean)[0]).toMatchObject({ value: "0 B", sub: "nothing to clear" });
        expect(navSummary(S.clean).pill).toBeNull();
    });
});

describe("auto-scan and polling", () => {
    it("scans on open only when loaded with no result and no job", () => {
        expect(shouldAutoScan(null)).toBe(false);
        expect(shouldAutoScan({ scants: 0, items: [] })).toBe(true);
        expect(shouldAutoScan(S.scanning)).toBe(false);
        expect(shouldAutoScan(S.storage)).toBe(false);
        expect(pollWanted(null)).toBe(false);
        expect(navSummary(null)).toEqual({ count: "…", pill: null });
    });
});

describe("storage row text", () => {
    const BRANCH = "wave/5c5c5c5c-0000-4000-8000-000000000000";
    const one = (over: Partial<StorageItem>): StorageRowVM =>
        storageSections(
            { scants: 1, items: [{ id: "x", kind: "runtree", group: "left", size: 0, ...over }] },
            NOW
        ).flatMap((s) => s.rows)[0];

    describe("kind line", () => {
        it("names a run tree by its suffix and says whether git and tracking are there", () => {
            const tree = (suffix?: string) => one({ suffix, hasgit: true, tracked: true }).kind;
            expect(tree()).toBe("landing tree · in git");
            expect(tree("-final")).toBe("final tree · in git");
            expect(tree("-t-3")).toBe("lane tree · in git");
            expect(tree("-x")).toBe("run tree · in git");
        });
        it("says an old in-project tree without a .git is emptied", () => {
            expect(one({ kind: "legacytree", hasgit: false, tracked: false }).kind).toBe(
                "old in-project tree, emptied · not in git"
            );
            expect(one({ kind: "legacytree", hasgit: true, dirty: 2 }).kind).toBe(
                "checkout, old in-project layout · 2 uncommitted files"
            );
        });
        it("calls a branch a dismissed held land only when it is held and dismissed", () => {
            const branch = (runlandstate: string, runlanddismissed: boolean) =>
                one({ kind: "branch", runlandstate, runlanddismissed }).kind;
            expect(branch("held", true)).toBe("branch only · held land you dismissed");
            expect(branch("held", false)).toBe("branch only, no folder");
            expect(branch("landed", true)).toBe("branch only, no folder");
        });
        it("describes each Final kind", () => {
            expect(one({ kind: "finalslot", group: "kept", slot: 2 }).kind).toBe(
                "Final build slot 2 · warm cargo target"
            );
            expect(one({ kind: "finalstores", group: "kept" }).kind).toBe("dev-app stores of past Finals");
        });
        it("names the harness behind a transcripts row", () => {
            expect(one({ kind: "transcripts", group: "kept", harness: "pi" }).kind).toBe("pi sessions and config");
            expect(one({ kind: "transcripts", group: "kept", harness: "claude" }).kind).toBe(
                "Claude Code session transcripts"
            );
        });
    });

    describe("owner meta", () => {
        it("gives the Final-stage and transcripts kinds their fixed line", () => {
            expect(one({ kind: "finalstores", group: "kept" }).ownerMeta).toBe("dropped by the next Final on the slot");
            expect(one({ kind: "finalshots", group: "kept" }).ownerMeta).toBe("swept at 30 days");
            expect(one({ kind: "transcripts", group: "kept" }).ownerMeta).toBe("read by Usage and Sessions");
        });
        it("joins the project and the run's state with a middle dot, as a string", () => {
            const owned = { runid: "r1", runstatus: "done", runts: NOW };
            expect(one({ ...owned, projectname: "arc" }).ownerMeta).toBe("arc · finished 09:40");
            expect(one({ ...owned }).ownerMeta).toBe("finished 09:40");
        });
        it("adds no run state to a row no run owns", () => {
            expect(one({ projectname: "arc", runstatus: "cancelled", runts: NOW }).ownerMeta).toBe("arc");
        });
    });

    describe("what clearing loses", () => {
        it("says why an item was not cleared, with a fallback reason", () => {
            expect(one({ clearstate: "skipped", clearerror: "a file is open" }).loses).toBe(
                "Not cleared: a file is open"
            );
            expect(one({ clearstate: "skipped" }).loses).toBe("Not cleared: it changed since the scan");
        });
        it("names the slot whose next Final builds cold, and what a transcripts clear costs", () => {
            expect(one({ kind: "finalslot", group: "kept", slot: 2 }).loses).toBe(
                "The next Final on slot 2 builds the app cold"
            );
            expect(one({ kind: "transcripts", group: "kept" }).loses).toBe(
                "Usage history and Sessions for those sessions"
            );
        });
        it("calls an unreadable item unknown rather than nothing", () => {
            expect(one({ skip: "unreadable" }).loses).toBe("Unknown: its run or git state couldn’t be read");
        });
        it("counts uncommitted files and unique commits", () => {
            expect(one({ dirty: 3 }).loses).toBe("3 uncommitted files");
            expect(one({ onlycount: 2, dirty: 1, branch: BRANCH }).loses).toBe(
                "2 commits only on wave/5c5c5c5c and 1 uncommitted file"
            );
        });
    });

    describe("path label", () => {
        const UUID = "1a2b3c4d-0000-4000-8000-000000000000";
        it.each([
            ["runtree", "C:\\L\\arc-work\\wt\\1a2b3c4d-t-1", 0, "wt\\1a2b3c4d-t-1"],
            ["runtree", `C:\\L\\arc-wt\\${UUID}-final`, 0, "arc-wt\\1a2b3c4d-final"],
            ["finalslot", "C:\\L\\arc-work\\final\\target", 0, "final\\target"],
            ["finalslot", "C:\\L\\arc-final\\target-2", 0, "arc-final\\target-2"],
            ["finalstores", "C:\\L\\arc-work\\final", 2, "final\\stores-* (2)"],
            ["finalstores", "C:\\L\\arc-final", 3, "arc-final\\stores-* (3)"],
        ])("names a %s at %s by the folder it sits in", (kind, path, count, label) => {
            expect(one({ kind, path, count, group: "kept" }).path).toBe(label);
        });
    });

    describe("sort order within a section", () => {
        const ids = (items: Partial<StorageItem>[]) =>
            storageSections(
                {
                    scants: 1,
                    items: items.map((it, i) => ({ id: `i${i}`, kind: "runtree", group: "left", size: 0, ...it })),
                },
                NOW
            ).flatMap((s) => s.rows.map((r) => r.id));

        it("lists Kept by size, largest first, whatever order they arrive in", () => {
            expect(
                ids([
                    { group: "kept", size: 10 },
                    { group: "kept", size: 30 },
                    { group: "kept", size: 20 },
                ])
            ).toEqual(["i1", "i2", "i0"]);
        });
        it("lists In use by newest, ignoring the kind order Left over uses", () => {
            expect(
                ids([
                    { group: "inuse", kind: "runtree", modts: 100 },
                    { group: "inuse", kind: "branch", modts: 300 },
                    { group: "inuse", kind: "legacytree", modts: 200 },
                ])
            ).toEqual(["i1", "i2", "i0"]);
        });
    });
});

describe("deletePlan wording", () => {
    const CHECKOUT = "C:\\arc-wt\\5c5c5c5c-0000-4000-8000-000000000000";
    const BRANCH = "wave/5c5c5c5c-0000-4000-8000-000000000000";
    const plan = (over: Partial<StorageItem>) =>
        deletePlan({ id: "x", kind: "runtree", group: "left", size: 2 * 1024 * 1024, ...over });

    it("marks the branch name strong in a branch-only lead", () => {
        const p = plan({ kind: "branch", branch: BRANCH });
        expect(p.lead).toStrictEqual([
            { text: "Deletes the branch " },
            { text: "wave/5c5c5c5c", strong: true },
            { text: "." },
        ]);
    });
    it("treats a branch row as branch-only even when it carries a path", () => {
        const p = plan({ kind: "branch", branch: BRANCH, path: CHECKOUT });
        expect(p.title).toBe("Delete wave/5c5c5c5c?");
        expect(text(p.lead)).toBe("Deletes the branch wave/5c5c5c5c.");
    });
    it("treats a row without a path as branch-only whatever its kind", () => {
        const p = plan({ kind: "runtree", branch: BRANCH });
        expect(p.title).toBe("Delete wave/5c5c5c5c?");
        expect(text(p.lead)).toBe("Deletes the branch wave/5c5c5c5c.");
    });
    it("deletes only the checkout when it has no branch", () => {
        const p = plan({ path: CHECKOUT });
        expect(p.title).toBe("Delete 5c5c5c5c?");
        expect(text(p.lead)).toBe("Deletes the checkout arc-wt\\5c5c5c5c (2 MB).");
    });
    it("says this commit for one unique commit and these N commits for more", () => {
        expect(text(plan({ branch: BRANCH, onlycount: 1 }).lead)).toBe(
            "Deletes the branch wave/5c5c5c5c. This commit is on no other branch and is lost for good:"
        );
        expect(text(plan({ branch: BRANCH, onlycount: 2 }).lead)).toBe(
            "Deletes the branch wave/5c5c5c5c. These 2 commits are on no other branch and are lost for good:"
        );
    });
});

describe("storageAlerts", () => {
    it("shows a failed scan or clear before the per-project errors", () => {
        const r: StorageReportData = { ...S.error, joberror: "scan failed: open C:\runs: access denied" };
        expect(storageAlerts(r).map((a) => a.text)).toEqual([
            "Scan failed: open C:\runs: access denied",
            ...S.error.errors.map(scanErrorText),
        ]);
    });
    it("is empty when nothing failed", () => {
        expect(storageAlerts(S.clean)).toEqual([]);
    });
});
