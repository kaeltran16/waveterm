import { globSync, readFileSync } from "node:fs";
import { basename, matchesGlob, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import config, { TEST_EXCLUDES } from "./vitest.config";

const UNSCANNED_DIRS = new Set(["node_modules", "target", "dist"]);

function realSpawningTests(): string[] {
    const files = globSync("**/*.test.{ts,tsx,js,mjs}", {
        exclude: (p) => {
            const name = basename(p);
            return name.startsWith(".") || UNSCANNED_DIRS.has(name);
        },
    });
    return files
        .map((f) => f.replaceAll("\\", "/"))
        .filter((f) => {
            const src = readFileSync(f, "utf8");
            return /["']node:child_process["']/.test(src) && !/vi\.mock\(["']node:child_process["']/.test(src);
        });
}

describe("Vitest worktree isolation", () => {
    it("excludes Wave runtime worktrees", () => {
        expect(TEST_EXCLUDES).toContain("**/.waveterm/worktrees/**");
    });

    it("excludes the gitignored .superpowers scratch dir", () => {
        expect(TEST_EXCLUDES).toContain("**/.superpowers/**");
    });

    it("gives a test 30 s and a hook 120 s, the margins a loaded full run needs for those that spawn git or node", () => {
        expect(config.test?.testTimeout).toBe(30_000);
        expect(config.test?.hookTimeout).toBe(120_000);
    });

    // run 61c4ae80's final Verify hung 10 min: a child another worker thread started inherited the pipe of a git
    // spawnSync, which then waited on that unrelated child's exit
    it("runs every test file that starts a real process in a forked process, never a worker thread", () => {
        const forkGlobs = (config.test?.poolMatchGlobs ?? []).filter(([, pool]) => pool === "forks").map(([g]) => g);
        const spawning = realSpawningTests();
        expect(spawning).toContain("scripts/bench/blindreview.test.mjs");
        // vitest matches the absolute path
        const inThreads = spawning.filter(
            (f) => !forkGlobs.some((g) => matchesGlob(resolve(f).replaceAll("\\", "/"), g))
        );
        expect(inThreads).toEqual([]);
    });
});
