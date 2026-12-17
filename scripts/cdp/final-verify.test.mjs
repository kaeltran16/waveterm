import { execFile, execFileSync, spawn } from "node:child_process";
import { copyFileSync, existsSync, fstatSync, mkdirSync, mkdtempSync, openSync, readFileSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { createServer as createHttpServer } from "node:http";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { basename, delimiter, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { WebSocketServer } from "ws";
import { SCRATCH, scratchDir } from "../scratchroot.mjs";
import {
    BUILD_SLOTS,
    EXIT_UNVERIFIED,
    acquireBuildSlot,
    acquireTreeLock,
    buildLockPath,
    checkLogEntry,
    closeMainWindow,
    finalManifest,
    finalOutcome,
    inUse,
    parseFinalArgs,
    pickPort,
    pickVitePort,
    prebuiltExe,
    releaseDevApp,
    runIdOf,
    stubClaudeEnv,
    sweepStaleStores,
    tauriSourceKey,
    timingLine,
    unlinkBuildJunctions,
    writeExeStamp,
    writeFinalManifest,
} from "./final-verify.mjs";

const SCRIPT = fileURLToPath(new URL("./final-verify.mjs", import.meta.url));

function listen(port, host = "127.0.0.1") {
    return new Promise((resolve, reject) => {
        const srv = createServer();
        srv.once("error", reject);
        srv.listen(port, host, () => resolve(srv));
    });
}

async function freePort() {
    const probe = await listen(0);
    const port = probe.address().port;
    await close(probe);
    return port;
}

const close = (srv) => new Promise((r) => srv.close(r));

// removing a dir a just-exited child used: windows can refuse the first delete of a file the child held, and
// verify runs these while workers build, so the hook needs the same load allowance as the tests
const CHILD_DIR_RM = { recursive: true, force: true, maxRetries: 3 };
const CHILD_DIR_RM_TIMEOUT_MS = 30_000;
// the CLI's wait loops otherwise sleep 1s between checks, which every stage test below would pay after its fake exits
const TEST_POLL_MS = 50;

// the CLI exits at its first check, yet under a loaded verify the child once took over 30 s just to start (the
// child, not the CLI: ~0.4 s at most beside a full local run). the kill comes well before the test's own timeout,
// so a stall fails as one and not as a bare vitest timeout
const NO_OUT_CHILD_MS = 60_000;
// any other stage with a fake dev app: the fake's boot is bounded by EXITING_FAKE_BOOT_MS, and the child's own start
// once took over 30 s under a loaded verify, so the 30 s this once had let vitest time the test out before the kill,
// and afterEach then could not remove the dir the still-running child held. a passing child exits as its stage ends
const STAGE_CHILD_MS = 60_000;
// a test's timeout over its child's kill: room for the checks after the child exits, so a stall fails as a killed
// child and not as a bare vitest timeout
const AFTER_CHILD_MS = 30_000;
// a stage that waits for a build slot waits out the whole other stage, so it needs two stages' time, which ran past
// 30 s under a full vitest run on a loaded machine. a passing child exits as soon as its stage ends
const TWO_STAGE_CHILD_MS = 60_000;
// boot budget for a fake dev app that exits on its own: the wait ends at the fake's exit, so this only bounds a start
// slowed by a loaded machine (3 s once ran out under a full vitest run). stays well under STAGE_CHILD_MS
const EXITING_FAKE_BOOT_MS = "20000";

// spawn the real CLI: the engine only sees the exit code and the last stdout line. Never in this process's cwd: the
// CLI unlinks the build junctions in its cwd, which in a run tree are the ones Setup made for the merged result's build
function run(env, args = [], cwd, timeout = STAGE_CHILD_MS) {
    const scratch = cwd ? undefined : mkdtempSync(join(tmpdir(), "final-verify-cwd-"));
    return new Promise((resolve) => {
        // no meter: its go build would run cold under each test's own LOCALAPPDATA, where go keeps its build cache
        const opts = { env: { ...env, ARC_FINAL_POLL_MS: String(TEST_POLL_MS), ARC_FINAL_METER: "off" }, cwd: cwd ?? scratch, timeout };
        execFile(process.execPath, [SCRIPT, ...args], opts, (err, stdout) => {
            if (scratch) rmSync(scratch, CHILD_DIR_RM);
            const lines = stdout.trim().split(/\r?\n/);
            resolve({ code: err ? err.code : 0, killed: Boolean(err?.killed), last: lines[lines.length - 1] });
        });
    });
}

function alive(pid) {
    try {
        process.kill(pid, 0);
        return true;
    } catch {
        return false;
    }
}

describe("pickPort", () => {
    it("skips a port another process holds", async () => {
        const held = await listen(0);
        const port = held.address().port;
        try {
            expect(await pickPort(port)).toBeGreaterThan(port);
        } finally {
            await close(held);
        }
    });

    it("returns the start port when it is free", async () => {
        const probe = await listen(0);
        const port = probe.address().port;
        await close(probe);
        expect(await pickPort(port)).toBe(port);
    });
});

describe("inUse", () => {
    // vite on windows listens on ::1 alone
    it.each(["127.0.0.1", "::1"])("sees a listener on %s", async (host) => {
        const held = await listen(0, host);
        try {
            expect(await inUse(held.address().port)).toBe(true);
        } finally {
            await close(held);
        }
    });

    // a port just let go can be handed to another process before the probe; the OS never hands out port 1
    it("is false for a port nobody listens on", async () => {
        expect(await inUse(1)).toBe(false);
    });
});

// each test points LOCALAPPDATA at its own dir, so it never shares the build lock or a store with a real final stage
describe("final-verify.mjs", () => {
    let dir;
    afterEach(() => {
        if (dir) rmSync(dir, CHILD_DIR_RM);
        dir = undefined;
    }, CHILD_DIR_RM_TIMEOUT_MS);

    it("is unverified when ARC_FINAL_OUT is not set", async () => {
        const env = { ...process.env };
        delete env.ARC_FINAL_OUT;
        const r = await run(env, [], undefined, NO_OUT_CHILD_MS);
        expect(r.killed, `the CLI was still running after ${NO_OUT_CHILD_MS / 1000} s`).toBe(false);
        expect(r.code).toBe(EXIT_UNVERIFIED);
        expect(r.last).toBe("ARC_FINAL_OUT is not set");
    }, NO_OUT_CHILD_MS + AFTER_CHILD_MS);

    // the tree it runs in has a dist/bin junction: the CLI unlinks it there, and never touches the repo's own
    it("is unverified when the dev app never answers CDP, and stops the process it started", async () => {
        dir = mkdtempSync(join(tmpdir(), "final-verify-"));
        const pidFile = join(dir, "dev.pid");
        const fakeDev = join(dir, "fake-dev.cjs");
        writeFileSync(fakeDev, `require("fs").writeFileSync(${JSON.stringify(pidFile)}, String(process.pid));\nsetInterval(() => {}, 1000);\n`);
        const tree = join(dir, "tree");
        const target = join(dir, "main-bin");
        mkdirSync(target);
        writeFileSync(join(target, "keep.txt"), "x");
        mkdirSync(join(tree, "dist"), { recursive: true });
        symlinkSync(target, join(tree, "dist", "bin"), "junction");

        const r = await run(
            {
                ...process.env,
                LOCALAPPDATA: join(dir, "localappdata"),
                ARC_FINAL_OUT: join(dir, "out"),
                ARC_FINAL_BOOT_MS: "3000",
                ARC_FINAL_DEV_CMD: `node "${fakeDev}"`,
                ARC_FINAL_VITE_PORT: String(await freePort()),
            },
            [],
            tree
        );

        expect(r.killed).toBe(false);
        expect(r.code).toBe(EXIT_UNVERIFIED);
        expect(r.last).toMatch(/^dev app did not answer on :\d+$/);
        expect(existsSync(pidFile)).toBe(true);
        expect(alive(Number(readFileSync(pidFile, "utf8")))).toBe(false);
        expect(existsSync(join(tree, "dist", "bin"))).toBe(false);
        expect(existsSync(join(target, "keep.txt"))).toBe(true);
    }, STAGE_CHILD_MS + AFTER_CHILD_MS);

    // a dev app is running on the vite port most of the time here: the final one takes another port, and builds
    // and stores everything where the running one cannot see it
    it("starts the dev app on its own vite port, target dir, store and no global install", async () => {
        dir = mkdtempSync(join(tmpdir(), "final-verify-"));
        const out = join(dir, "out");
        const envFile = join(dir, "env.json");
        const fakeDev = join(dir, "fake-dev.cjs");
        // stands in for the dev app: records its env and writes a log into the store it was given
        writeFileSync(
            fakeDev,
            `const fs = require("fs"), path = require("path");
fs.writeFileSync(${JSON.stringify(envFile)}, JSON.stringify(process.env));
const data = path.join(process.env.ARC_DEV_DATA_DIR, "data");
fs.mkdirSync(data, { recursive: true });
fs.writeFileSync(path.join(data, "waveapp.log"), "boot log");
`
        );
        const held = await listen(0, "::1");
        const heldPort = held.address().port;
        try {
            const r = await run(
                {
                    ...process.env,
                    LOCALAPPDATA: join(dir, "localappdata"),
                    ARC_FINAL_OUT: out,
                    ARC_FINAL_BOOT_MS: EXITING_FAKE_BOOT_MS,
                    ARC_FINAL_DEV_CMD: `node "${fakeDev}"`,
                    ARC_FINAL_VITE_PORT: String(heldPort),
                },
                [],
                dir
            );
            expect(r.killed, `the CLI was still running after ${STAGE_CHILD_MS / 1000} s`).toBe(false);
            expect(r.code).toBe(EXIT_UNVERIFIED);
            expect(r.last).toMatch(/^dev app exited with code 0 before answering on :\d+$/);
        } finally {
            await close(held);
        }

        const cfg = JSON.parse(readFileSync(join(out, "tauri.final.json"), "utf8"));
        const port = Number(new URL(cfg.build.devUrl).port);
        expect(port).toBeGreaterThan(heldPort);
        expect(cfg.build.beforeDevCommand).toContain(`--port ${port} --strictPort`);

        const env = JSON.parse(readFileSync(envFile, "utf8"));
        const base = join(dir, "localappdata", "arc-work", "final");
        expect(env.CARGO_TARGET_DIR).toBe(join(base, "target"));
        // wavesrv binds <store>/data/wave.sock, and windows caps a unix socket path at 108 bytes: measured on the
        // real base, since this test's base sits under a longer temp dir
        expect(dirname(env.ARC_DEV_DATA_DIR)).toBe(join(base, "stores"));
        const realBase = scratchDir(SCRATCH.final);
        expect(join(realBase, "stores", basename(env.ARC_DEV_DATA_DIR), "data", "wave.sock").length).toBeLessThan(108);
        expect(existsSync(env.ARC_DEV_DATA_DIR)).toBe(false);
        expect(readFileSync(join(out, "waveapp.log"), "utf8")).toBe("boot log");
        expect(env.ARC_DEV_NO_GLOBAL_INSTALL).toBe("1");
        // the profile lives in the store, so dropping the store drops it
        expect(env.WEBVIEW2_USER_DATA_FOLDER).toBe(join(env.ARC_DEV_DATA_DIR, "webview2-profile"));
        expect(existsSync(join(out, "webview2-profile"))).toBe(false);
    }, STAGE_CHILD_MS + AFTER_CHILD_MS);

    // runs final-verify with a fake dev app that records CLAUDE_CONFIG_DIR, its store, whether the dir existed, and the
    // `claude` it would start when that is one in the store. Each run has its own dir, LOCALAPPDATA and tree, so several
    // can run at once
    const claudeDirs = [];
    afterEach(() => {
        for (const d of claudeDirs.splice(0)) rmSync(d, CHILD_DIR_RM);
    }, CHILD_DIR_RM_TIMEOUT_MS);
    async function runRecordingClaudeDir(args, callerEnv) {
        const dir = mkdtempSync(join(tmpdir(), "final-verify-"));
        claudeDirs.push(dir);
        const envFile = join(dir, "env.json");
        const fakeDev = join(dir, "fake-dev.cjs");
        writeFileSync(
            fakeDev,
            `const fs = require("fs"), path = require("path"), c = process.env.CLAUDE_CONFIG_DIR, store = process.env.ARC_DEV_DATA_DIR;
const claude = process.env.PATH.split(path.delimiter).map((d) => path.join(d, "claude.exe")).find((f) => fs.existsSync(f)) ?? "";
const standIn = claude.startsWith(store) ? claude : null;
fs.writeFileSync(${JSON.stringify(envFile)}, JSON.stringify({ dir: c ?? null, store, exists: c ? fs.existsSync(c) : false, standIn }));
`
        );
        const r = await run(
            {
                ...callerEnv,
                LOCALAPPDATA: join(dir, "localappdata"),
                ARC_FINAL_OUT: join(dir, "out"),
                ARC_FINAL_BOOT_MS: EXITING_FAKE_BOOT_MS,
                ARC_FINAL_DEV_CMD: `node "${fakeDev}"`,
                ARC_FINAL_VITE_PORT: String(await freePort()),
            },
            args,
            dir
        );
        expect(r.killed, `the CLI was still running after ${STAGE_CHILD_MS / 1000} s`).toBe(false);
        expect(r.code).toBe(EXIT_UNVERIFIED);
        return JSON.parse(readFileSync(envFile, "utf8"));
    }

    it("with --isolate-claude-config, gives the dev app a claude config dir inside its store; without, passes the caller's through unchanged", async () => {
        const callerDir = join(tmpdir(), "caller-claude");
        const withCallerDir = { ...process.env, CLAUDE_CONFIG_DIR: callerDir };
        const withoutCallerDir = { ...process.env };
        delete withoutCallerDir.CLAUDE_CONFIG_DIR;
        const [isolated, passed, unset] = await Promise.all([
            runRecordingClaudeDir(["--isolate-claude-config", "settings-claude-apikey"], withCallerDir),
            runRecordingClaudeDir([], withCallerDir),
            runRecordingClaudeDir([], withoutCallerDir),
        ]);
        expect(isolated.dir).toBe(join(isolated.store, "claude"));
        expect(isolated.exists).toBe(true);
        expect(isolated.standIn).toBeNull();
        expect(passed.dir).toBe(callerDir);
        expect(unset.dir).toBeNull();
    }, STAGE_CHILD_MS + AFTER_CHILD_MS);
});

describe("parseFinalArgs", () => {
    it.each([
        ["no flag", ["a", "b"], { isolateClaudeConfig: false, stubClaude: false }],
        ["--isolate-claude-config between names", ["a", "--isolate-claude-config", "b"], { isolateClaudeConfig: true, stubClaude: false }],
        ["--stub-claude, which isolates too", ["a", "b", "--stub-claude"], { isolateClaudeConfig: true, stubClaude: true }],
        ["both", ["--stub-claude", "--isolate-claude-config", "a", "b"], { isolateClaudeConfig: true, stubClaude: true }],
    ])("passes on the scenarios alone: %s", (_what, argv, flags) => {
        expect(parseFinalArgs(argv)).toEqual({ scenarios: ["a", "b"], ...flags });
    });
});

// the build is handed in: the final stage itself proves that the stand-in compiles and runs
describe("stubClaudeEnv", () => {
    const store = join(tmpdir(), "stub-store");
    const standInDir = join(store, "stub-claude");
    const callerPath = ["first", "second"].join(delimiter);

    it.each(["Path", "PATH"])("puts the stand-in built in the store first on the app's one %s", (name) => {
        const caller = { HOME: "home", [name]: callerPath };
        const built = [];
        const app = { ...caller, ...stubClaudeEnv(store, caller, (exe) => built.push(exe)) };
        expect(app).toEqual({ HOME: "home", [name]: [standInDir, callerPath].join(delimiter) });
        expect(built).toEqual([join(standInDir, "claude.exe")]);
    });

    it("throws when the build fails, so the app never starts on the real claude", () => {
        const build = () => {
            throw new Error("go build failed");
        };
        expect(() => stubClaudeEnv(store, { PATH: callerPath }, build)).toThrow("go build failed");
    });
});

// the line a transcript or run log is measured from: which part of a stage took its time
describe("timingLine", () => {
    const GB = 2 ** 30;
    const phase = (name, cpuSec, peakWorkingSet, agentCpuSec = 0, agentPeakWorkingSet = 0) => ({
        phase: name,
        cpuSec,
        peakWorkingSet,
        agentCpuSec,
        agentPeakWorkingSet,
    });
    const metered = { phases: [phase("slot", 0, 0), phase("prep", 119.6, 2.1 * GB), phase("setup", 3, GB)] };
    it.each([
        ["names each phase in whole seconds", { slot: 0, prep: 41_400, app: 32_600, verify: 22_000 }, undefined,
            "final-verify timing: slot wait 0s, prep 41s, app 33s, verify 22s"],
        ["leaves out a phase the stage never reached", { slot: 1_000, prep: 5_000 }, undefined,
            "final-verify timing: slot wait 1s, prep 5s"],
        // setup is the meter's own phase, kept out of the line; app has no report, so it shows its time alone
        ["adds the app's cpu and peak memory to each metered phase", { slot: 0, prep: 41_000, app: 3_000 }, metered,
            "final-verify timing: slot wait 0s 0cpu-s 0.0GB, prep 41s 120cpu-s 2.1GB, app 3s"],
        ["closes with the agents' polled totals: cpu summed, memory the highest peak", { app: 3_000, verify: 9_000 },
            { phases: [phase("app", 4, GB, 2, 0.5 * GB), phase("verify", 6, GB, 10.4, 0.3 * GB)] },
            "final-verify timing: app 3s 4cpu-s 1.0GB, verify 9s 6cpu-s 1.0GB; agents (polled) 12cpu-s 0.5GB"],
        ["says why the meter is missing", { slot: 0 }, { error: "go build failed: x" },
            "final-verify timing: slot wait 0s; meter unavailable: go build failed: x"],
    ])("%s", (_, timing, meter, want) => {
        expect(timingLine(timing, meter)).toBe(want);
    });
});

describe("checkLogEntry", () => {
    it("carries the meter's phases under the stage's start, tree, run and scenarios", () => {
        const phases = [{ phase: "slot", ms: 10 }];
        expect(checkLogEntry({ start: Date.UTC(2026, 11, 17, 3, 4, 5), root: "C:\\t", runId: null, scenarios: ["a"], report: { phases, meterCpuSec: 0.2 } })).toEqual({
            start: "2026-12-17T03:04:05.000Z",
            tree: "C:\\t",
            runId: null,
            scenarios: ["a"],
            phases,
            meterCpuSec: 0.2,
        });
    });
});

describe("runIdOf", () => {
    const id = "0f34227c-1111-4222-8333-444455556666";
    let trees;
    afterEach(() => trees && rmSync(trees, { recursive: true, force: true }));
    it.each([
        ["a run's own tree, by its prefix marker", "0f34227c", id],
        ["a task tree, by the same marker", "0f34227c-t-2", id],
        ["a tree named by the full run id", `${id}-t-1`, id],
        ["a tree whose marker is missing", "abcdef12", null],
        ["a folder that is no run's", "scratch", null],
    ])("%s", (_, name, want) => {
        trees = mkdtempSync(join(tmpdir(), "run-trees-"));
        writeFileSync(join(trees, "0f34227c.run"), id);
        expect(runIdOf(join(trees, name), trees)).toBe(want);
    });

    it("is null for a tree outside the run trees", () => {
        expect(runIdOf(join(tmpdir(), "0f34227c"), join(tmpdir(), "elsewhere"))).toBeNull();
    });
});

// a final stage runs the exe it builds in its slot's cargo target dir, so stages overlap only on different slots
describe("final-verify.mjs build slots", () => {
    let dir;
    afterEach(() => {
        if (dir) rmSync(dir, CHILD_DIR_RM);
        dir = undefined;
    }, CHILD_DIR_RM_TIMEOUT_MS);

    // a dev app that logs its start and end to a shared file, records its env in its out dir and exits after holdMs
    function fakeDevEnv(name, logFile, holdMs) {
        const fakeDev = join(dir, "fake-dev.cjs");
        writeFileSync(
            fakeDev,
            `const fs = require("fs"), path = require("path");
fs.appendFileSync(${JSON.stringify(logFile)}, "start\\n");
fs.writeFileSync(path.join(process.env.ARC_FINAL_OUT, "env.json"), JSON.stringify(process.env));
setTimeout(() => fs.appendFileSync(${JSON.stringify(logFile)}, "end\\n"), ${holdMs});
`
        );
        return {
            ...process.env,
            LOCALAPPDATA: join(dir, "localappdata"),
            ARC_FINAL_OUT: join(dir, name),
            ARC_FINAL_BOOT_MS: EXITING_FAKE_BOOT_MS,
            ARC_FINAL_DEV_CMD: `node "${fakeDev}"`,
        };
    }

    function makeBase() {
        dir = mkdtempSync(join(tmpdir(), "final-lock-"));
        const base = join(dir, "localappdata", "arc-work", "final");
        mkdirSync(base, { recursive: true });
        return base;
    }

    // the base a pre-change copy of the script, still in a run tree branched before arc-work, builds in and locks on
    const legacyBase = () => join(dir, "localappdata", "arc-final");

    // takes every free slot, as that many running stages would: pre-change copies, so the stage under test must
    // compute the same lock for each slot to wait for them
    async function holdSlots(base, count) {
        const held = [];
        for (let i = 0; i < count; i++) held.push((await acquireBuildSlot(base, 0)).lock);
        return held;
    }

    // each in its own tree, as the engine's stages are: one tree runs one stage at a time
    async function runTwo(logFile) {
        const stages = await Promise.all(
            ["out-a", "out-b"].map((name) => {
                const tree = join(dir, `tree-${name}`);
                mkdirSync(tree);
                return run(fakeDevEnv(name, logFile, 1500), [], tree, TWO_STAGE_CHILD_MS);
            })
        );
        for (const r of stages) {
            expect(r.killed, `a stage was still running after ${TWO_STAGE_CHILD_MS / 1000} s: it stalled`).toBe(false);
            expect(r.code).toBe(EXIT_UNVERIFIED);
            expect(r.last).toMatch(/^dev app exited with code 0 before answering on :\d+$/);
        }
        return readFileSync(logFile, "utf8").trim().split(/\r?\n/);
    }

    it("runs two final stages at once, each on its own target dir, stores, ports and vite cache", async () => {
        const base = makeBase();
        expect(await runTwo(join(dir, "dev.log"))).toEqual(["start", "start", "end", "end"]);

        const read = (name, file) => JSON.parse(readFileSync(join(dir, name, file), "utf8"));
        const [a, b] = ["out-a", "out-b"].map((name) => ({
            env: read(name, "env.json"),
            devUrl: read(name, "tauri.final.json").build.devUrl,
        }));
        expect(a.env.CARGO_TARGET_DIR).not.toBe(b.env.CARGO_TARGET_DIR);
        expect(dirname(a.env.ARC_DEV_DATA_DIR)).not.toBe(dirname(b.env.ARC_DEV_DATA_DIR));
        expect(a.env.WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS).not.toBe(b.env.WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS);
        expect(a.devUrl).not.toBe(b.devUrl);
        // node_modules is a junction to the main checkout's, so its .vite cache is shared with every dev app on the
        // machine: one re-optimizing mid-boot swaps react's chunks under another and loads two copies of react
        expect(a.env.ARC_VITE_CACHE_DIR).not.toBe(b.env.ARC_VITE_CACHE_DIR);
        for (const { env } of [a, b]) {
            expect(dirname(env.ARC_VITE_CACHE_DIR)).toBe(base);
            expect(env.ARC_VITE_CACHE_DIR).not.toContain("node_modules");
        }
    }, TWO_STAGE_CHILD_MS + AFTER_CHILD_MS);

    it("runs two final stages one after the other when one slot is free", async () => {
        makeBase();
        const first = await acquireBuildSlot(legacyBase(), 0);
        const held = await holdSlots(legacyBase(), BUILD_SLOTS - 1);
        await close(first.lock);
        try {
            expect(await runTwo(join(dir, "dev.log"))).toEqual(["start", "end", "start", "end"]);
        } finally {
            await Promise.all(held.map(close));
        }
    }, TWO_STAGE_CHILD_MS + AFTER_CHILD_MS);

    it("is unverified when other final stages keep every slot past the wait", async () => {
        makeBase();
        const held = await holdSlots(legacyBase(), BUILD_SLOTS);
        try {
            expect(await acquireBuildSlot(legacyBase(), 0)).toBeNull();
            const r = await run({ ...fakeDevEnv("out", join(dir, "dev.log"), 0), ARC_FINAL_LOCK_WAIT_MS: "500" }, [], dir);
            expect(r.killed, `the CLI was still running after ${STAGE_CHILD_MS / 1000} s`).toBe(false);
            expect(r.code).toBe(EXIT_UNVERIFIED);
            expect(r.last).toBe("other final stages held every build slot for 1s");
            expect(existsSync(join(dir, "dev.log"))).toBe(false);
        } finally {
            await Promise.all(held.map(close));
        }
    }, STAGE_CHILD_MS + AFTER_CHILD_MS);

    // its scenarios write the tree's cockpit fixture and cdp-shots: a second stage there deleted the first's fixture
    it("is unverified while another stage runs in the same tree, and starts no dev app", async () => {
        const base = makeBase();
        const tree = join(dir, "tree");
        mkdirSync(tree);
        const held = await acquireTreeLock(base, tree);
        try {
            const r = await run(fakeDevEnv("out", join(dir, "dev.log"), 0), [], tree);
            expect(r.killed, `the CLI was still running after ${STAGE_CHILD_MS / 1000} s`).toBe(false);
            expect(r.code).toBe(EXIT_UNVERIFIED);
            expect(r.last).toBe(`another final-verify is running in ${tree}; run one at a time per tree`);
            expect(existsSync(join(dir, "dev.log"))).toBe(false);
        } finally {
            await close(held);
        }
    }, STAGE_CHILD_MS + AFTER_CHILD_MS);

    it("is free once the stage holding it is killed", async () => {
        const base = makeBase();
        const holder = spawn(process.execPath, [
            "-e",
            `require("net").createServer().listen(${JSON.stringify(buildLockPath(base))}, () => console.log("held"));`,
        ]);
        await new Promise((resolve) => holder.stdout.once("data", resolve));
        expect(await acquireBuildSlot(base, 0, 1)).toBeNull();
        holder.kill("SIGKILL");
        await new Promise((resolve) => holder.once("exit", resolve));

        const held = await acquireBuildSlot(base, 5000, 1);
        expect(held).toEqual({ slot: 0, lock: expect.anything() });
        await close(held.lock);
    }, 30_000);

    // run dca34385: a worker started its own dev app with slot 0's target dir, so the next stage on slot 0 got the lock
    // and cargo then could not replace the exe that app ran
    // any running image under the exe's name holds it. cmd.exe, not node: windows scans a freshly copied exe on its
    // first launch, ~4s for node's 90 MB against ~0.2s for cmd's. /k on an open stdin pipe keeps it running, and the
    // image is mapped by the time spawn resolves
    it.skipIf(process.platform !== "win32")("skips a slot whose exe a dev app started without the lock is running", async () => {
        const base = makeBase();
        const exe = join(base, "target", "debug", "wave-tauri.exe");
        mkdirSync(dirname(exe), { recursive: true });
        copyFileSync(process.env.COMSPEC, exe);
        const app = spawn(exe, ["/d", "/k"]);
        await new Promise((resolve, reject) => {
            app.once("spawn", resolve);
            app.once("error", reject);
        });
        try {
            const held = await acquireBuildSlot(base, 0);
            expect(held.slot).toBe(1);
            await close(held.lock);
        } finally {
            app.kill("SIGKILL");
            await new Promise((resolve) => app.once("exit", resolve));
        }
        const held = await acquireBuildSlot(base, 0);
        expect(held.slot).toBe(0);
        await close(held.lock);
    }, 30_000);
});

describe("pickVitePort", () => {
    it("skips a port a dev app holds on ::1 alone", async () => {
        const held = await listen(0, "::1");
        const port = held.address().port;
        try {
            expect(await pickVitePort(port)).toBeGreaterThan(port);
        } finally {
            await close(held);
        }
    });
});

describe("unlinkBuildJunctions", () => {
    let dir;
    afterEach(() => {
        if (dir) rmSync(dir, { recursive: true, force: true });
        dir = undefined;
    });

    it("removes the build-output links and leaves what they point at", () => {
        dir = mkdtempSync(join(tmpdir(), "final-junctions-"));
        const main = join(dir, "main");
        const tree = join(dir, "tree");
        for (const rel of ["dist/bin", "src-tauri/target"]) {
            mkdirSync(join(main, rel), { recursive: true });
            writeFileSync(join(main, rel, "keep.txt"), "x");
            mkdirSync(join(tree, rel, ".."), { recursive: true });
            symlinkSync(join(main, rel), join(tree, rel), "junction");
        }
        mkdirSync(join(tree, "node_modules"));

        unlinkBuildJunctions(tree);

        for (const rel of ["dist/bin", "src-tauri/target"]) {
            expect(existsSync(join(tree, rel))).toBe(false);
            expect(existsSync(join(main, rel, "keep.txt"))).toBe(true);
        }
        expect(existsSync(join(tree, "node_modules"))).toBe(true);
    });

    it("leaves a real directory alone", () => {
        dir = mkdtempSync(join(tmpdir(), "final-junctions-"));
        mkdirSync(join(dir, "dist", "bin"), { recursive: true });
        writeFileSync(join(dir, "dist", "bin", "wavesrv.x64.exe"), "x");
        unlinkBuildJunctions(dir);
        expect(existsSync(join(dir, "dist", "bin", "wavesrv.x64.exe"))).toBe(true);
    });
});

// a worker's tree reuses the exe its slot built in another tree only when nothing that exe is built from differs
describe("tauriSourceKey", () => {
    let dir;
    afterEach(() => {
        if (dir) rmSync(dir, { recursive: true, force: true });
        dir = undefined;
    });

    function makeTree(name) {
        const tree = join(dir, name);
        mkdirSync(join(tree, "src-tauri", "src"), { recursive: true });
        writeFileSync(join(tree, "src-tauri", "src", "main.rs"), "fn main() {}");
        writeFileSync(join(tree, "README.md"), "readme");
        execFileSync("git", ["init", "-q"], { cwd: tree });
        execFileSync("git", ["add", "."], { cwd: tree });
        return tree;
    }

    it("is the same for two trees at different paths with the same src-tauri and config", () => {
        dir = mkdtempSync(join(tmpdir(), "final-key-"));
        expect(tauriSourceKey(makeTree("a"), "{}")).toBe(tauriSourceKey(makeTree("b"), "{}"));
    });

    it("changes with a src-tauri edit, a new untracked src-tauri file or the config, and not with files outside", () => {
        dir = mkdtempSync(join(tmpdir(), "final-key-"));
        const tree = makeTree("a");
        const base = tauriSourceKey(tree, "{}");
        expect(tauriSourceKey(tree, '{"port":1}')).not.toBe(base);
        writeFileSync(join(tree, "README.md"), "changed");
        expect(tauriSourceKey(tree, "{}")).toBe(base);
        writeFileSync(join(tree, "src-tauri", "src", "extra.rs"), "");
        const withUntracked = tauriSourceKey(tree, "{}");
        expect(withUntracked).not.toBe(base);
        writeFileSync(join(tree, "src-tauri", "src", "main.rs"), "fn main() { }");
        expect(tauriSourceKey(tree, "{}")).not.toBe(withUntracked);
    });
});

describe("prebuiltExe", () => {
    let dir;
    afterEach(() => {
        if (dir) rmSync(dir, { recursive: true, force: true });
        dir = undefined;
    });

    function makeSlot() {
        dir = mkdtempSync(join(tmpdir(), "final-slot-"));
        const exe = join(dir, "debug", "wave-tauri.exe");
        mkdirSync(dirname(exe), { recursive: true });
        writeFileSync(exe, "exe");
        return exe;
    }

    it("is the exe only for the key its stamp records", () => {
        const exe = makeSlot();
        expect(prebuiltExe(dir, "k1")).toBeNull();
        writeExeStamp(dir, "k1");
        expect(prebuiltExe(dir, "k1")).toBe(exe);
        expect(prebuiltExe(dir, "k2")).toBeNull();
    });

    // an older copy of final-verify rebuilds slot 0's exe without knowing about the stamp
    it("is null once the exe was rebuilt after its stamp", () => {
        const exe = makeSlot();
        writeExeStamp(dir, "k1");
        const later = new Date(statSync(exe).mtimeMs + 60_000);
        utimesSync(exe, later, later);
        expect(prebuiltExe(dir, "k1")).toBeNull();
    });

    it("is null when the exe is gone", () => {
        const exe = makeSlot();
        writeExeStamp(dir, "k1");
        rmSync(exe);
        expect(prebuiltExe(dir, "k1")).toBeNull();
    });
});

describe("sweepStaleStores", () => {
    let dir;
    afterEach(() => {
        if (dir) rmSync(dir, { recursive: true, force: true });
        dir = undefined;
    });

    it("drops every store a killed or half-cleaned stage left", () => {
        dir = mkdtempSync(join(tmpdir(), "final-stores-"));
        for (const id of ["aaaa1111", "bbbb2222"]) {
            mkdirSync(join(dir, id, "data", "db"), { recursive: true });
            writeFileSync(join(dir, id, "data", "db", "waveterm.db"), "x");
        }

        sweepStaleStores(dir);

        expect(existsSync(join(dir, "aaaa1111"))).toBe(false);
        expect(existsSync(join(dir, "bbbb2222"))).toBe(false);
    });

    it("is a no-op when no stage has made a store yet", () => {
        dir = mkdtempSync(join(tmpdir(), "final-stores-"));
        expect(() => sweepStaleStores(join(dir, "missing"))).not.toThrow();
    });
});

describe("finalOutcome", () => {
    const exited = { state: "exited" };
    const alive = { state: "alive" };
    const unclosed = { state: "unclosed", reason: "could not close the main window: no page" };

    // the close is not tried after a failed run, so there is no close result to read
    it.each([[1], [2], [EXIT_UNVERIFIED]])("keeps the scenarios' exit code %i whatever the close showed", (code) => {
        for (const close of [undefined, exited, alive, unclosed]) {
            expect(finalOutcome(code, close)).toEqual({ code });
        }
    });

    it("passes when the scenarios passed and the app exited by itself", () => {
        expect(finalOutcome(0, exited)).toEqual({ code: 0 });
    });

    it("fails, and is not unverified, when the app stayed alive after its main window was closed", () => {
        expect(finalOutcome(0, alive)).toEqual({
            code: 1,
            line: "the dev app stayed alive after its main window was closed",
        });
    });

    it("is unverified with the reason when the main window could not be closed", () => {
        expect(finalOutcome(0, unclosed)).toEqual({ code: EXIT_UNVERIFIED, line: unclosed.reason });
    });
});

describe("closeMainWindow", () => {
    it("is unclosed when nothing answers on the port", async () => {
        const r = await closeMainWindow(await freePort());
        expect(r.state).toBe("unclosed");
        expect(r.reason).toMatch(/^could not close the main window: cannot reach CDP on :\d+/);
    });

    it("is unclosed when the app has no cockpit page to attach to", async () => {
        // a host whose only page is the hidden popup's
        const popup = [{ type: "page", url: "http://localhost:5174/popup.html" }];
        const srv = createHttpServer((_req, res) => res.end(JSON.stringify(popup)));
        await new Promise((resolve) => srv.listen(0, resolve));
        try {
            const r = await closeMainWindow(srv.address().port);
            expect(r.state).toBe("unclosed");
            expect(r.reason).toMatch(/^could not close the main window: no page target on :\d+/);
        } finally {
            srv.closeAllConnections();
            await close(srv);
        }
    });

    // a CDP host with one cockpit page; onClose(srv, wss) answers the close invoke's Runtime.evaluate: a value to reply
    // with, or undefined to never reply
    async function fakeCdpHost(onClose) {
        const srv = createHttpServer((req, res) => {
            const ws = `ws://127.0.0.1:${srv.address().port}/page`;
            res.end(JSON.stringify([{ type: "page", url: "http://localhost:5174/", webSocketDebuggerUrl: ws }]));
        });
        const wss = new WebSocketServer({ server: srv });
        wss.on("connection", (ws) =>
            ws.on("message", (data) => {
                const { id, method } = JSON.parse(data);
                if (method !== "Runtime.evaluate") return ws.send(JSON.stringify({ id, result: {} }));
                const value = onClose(srv, wss);
                if (value !== undefined) ws.send(JSON.stringify({ id, result: { result: { value } } }));
            })
        );
        await new Promise((resolve) => srv.listen(0, resolve));
        const stop = async () => {
            for (const ws of wss.clients) ws.terminate();
            wss.close();
            srv.closeAllConnections();
            if (srv.listening) await close(srv);
        };
        return { port: srv.address().port, stop };
    }

    it("is exited when the app stops answering after the close", async () => {
        const host = await fakeCdpHost((srv, wss) => {
            for (const ws of wss.clients) ws.terminate();
            srv.closeAllConnections();
            srv.close();
        });
        try {
            expect(await closeMainWindow(host.port, 5000, TEST_POLL_MS)).toEqual({ state: "exited" });
        } finally {
            await host.stop();
        }
    });

    it("is alive when the app keeps answering past the wait", async () => {
        const host = await fakeCdpHost(() => undefined);
        try {
            expect(await closeMainWindow(host.port, 300, TEST_POLL_MS)).toEqual({ state: "alive" });
        } finally {
            await host.stop();
        }
    });

    it("is unclosed with the invoke's error when the close is rejected", async () => {
        const host = await fakeCdpHost(() => "window not found");
        try {
            expect(await closeMainWindow(host.port, 5000, TEST_POLL_MS)).toEqual({
                state: "unclosed",
                reason: "could not close the main window: window not found",
            });
        } finally {
            await host.stop();
        }
    });
});

describe("releaseDevApp", () => {
    let dir;
    afterEach(() => {
        if (dir) rmSync(dir, { recursive: true, force: true });
        dir = undefined;
    });

    // the dev app as main() spawns it: stdin an open pipe, output to a log fd, and a build lock held beside it
    async function startDev() {
        dir = mkdtempSync(join(tmpdir(), "final-release-"));
        const logPath = join(dir, "dev-app.log");
        const log = openSync(logPath, "a");
        const dev = spawn(process.execPath, ["-e", `console.log("up"); setInterval(() => {}, 1000);`], {
            stdio: ["pipe", log, log],
        });
        await new Promise((resolve) => dev.once("spawn", resolve));
        const lock = await listen(0);
        return { dev, lock, log, logPath };
    }

    // A closed fd's number can be handed to another open in this worker before the check runs, so a stat that
    // succeeds is a failure only when it is still the log file.
    function expectLogClosed(log, logPath) {
        const file = statSync(logPath, { bigint: true });
        let open;
        try {
            open = fstatSync(log, { bigint: true });
        } catch (err) {
            expect(err.code).toBe("EBADF");
            return;
        }
        expect(open.dev === file.dev && open.ino === file.ino).toBe(false);
    }

    it("resolves only after the dev app exited and its stdin, lock and log are closed", async () => {
        const { dev, lock, log, logPath } = await startDev();
        const closed = [];
        dev.once("exit", () => closed.push("exit"));
        dev.stdin.once("close", () => closed.push("stdin"));

        await releaseDevApp(dev, lock, log);

        expect(closed.sort()).toEqual(["exit", "stdin"]);
        expect(alive(dev.pid)).toBe(false);
        expect(lock.listening).toBe(false);
        expectLogClosed(log, logPath);
    }, 30_000);

    // the "exited before answering" path: the dev app is gone before the release starts
    it("resolves for a dev app that already exited and a lock already closed", async () => {
        const { dev, lock, log, logPath } = await startDev();
        dev.kill("SIGKILL");
        await new Promise((resolve) => dev.once("exit", resolve));
        await close(lock);

        await releaseDevApp(dev, lock, log);

        expect(dev.stdin.closed).toBe(true);
        expectLogClosed(log, logPath);
    }, 30_000);
});

describe("finalManifest", () => {
    it("prefixes every file, and each file's step key, with cdp-shots/ and keeps the rest of the entry", () => {
        const steps = [{ step: "a", state: "pass" }];
        expect(
            finalManifest([
                { name: "runs", files: ["runs.png", "nested/open.png"], filesteps: { "nested/open.png": 0 }, steps },
                { name: "empty", files: [], steps: [] },
            ])
        ).toEqual([
            {
                name: "runs",
                files: ["cdp-shots/runs.png", "cdp-shots/nested/open.png"],
                filesteps: { "cdp-shots/nested/open.png": 0 },
                steps,
            },
            { name: "empty", files: [], steps: [] },
        ]);
    });
});

describe("writeFinalManifest", () => {
    let dir;
    afterEach(() => {
        if (dir) rmSync(dir, { recursive: true, force: true });
        dir = undefined;
    });

    it("writes the prefixed manifest at the top of the out dir", () => {
        dir = mkdtempSync(join(tmpdir(), "final-manifest-"));
        const shots = join(dir, "cdp-shots");
        const out = join(dir, "out");
        mkdirSync(shots);
        mkdirSync(out);
        writeFileSync(join(shots, "shots.json"), JSON.stringify([{ name: "runs", files: ["runs.png"], steps: [] }]));

        writeFinalManifest(shots, out);

        expect(JSON.parse(readFileSync(join(out, "shots.json"), "utf8"))).toEqual([
            { name: "runs", files: ["cdp-shots/runs.png"], steps: [] },
        ]);
    });

    it("writes nothing when verify never wrote a manifest", () => {
        dir = mkdtempSync(join(tmpdir(), "final-manifest-"));
        const out = join(dir, "out");
        mkdirSync(out);

        writeFinalManifest(join(dir, "cdp-shots"), out);

        expect(existsSync(join(out, "shots.json"))).toBe(false);
    });

    it("writes nothing and does not throw when the manifest is unreadable", () => {
        dir = mkdtempSync(join(tmpdir(), "final-manifest-"));
        const shots = join(dir, "cdp-shots");
        const out = join(dir, "out");
        mkdirSync(shots);
        mkdirSync(out);
        writeFileSync(join(shots, "shots.json"), "{not json");

        expect(() => writeFinalManifest(shots, out)).not.toThrow();
        expect(existsSync(join(out, "shots.json"))).toBe(false);
    });
});
