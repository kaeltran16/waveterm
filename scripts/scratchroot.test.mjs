import { mkdtempSync, rmSync, statSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LEGACY, legacyScratchDir, SCRATCH, scratchDir, scratchTempDir, userCacheDir } from "./scratchroot.mjs";

const realPlatform = process.platform;

function usePlatform(platform) {
    Object.defineProperty(process, "platform", { value: platform });
}

afterEach(() => {
    usePlatform(realPlatform);
    vi.unstubAllEnvs();
});

// as os.UserCacheDir resolves it, which pkg/wavebase/scratch.go builds on
describe("userCacheDir", () => {
    const abs = join(tmpdir(), "cache");

    it.each([
        ["win32", { LOCALAPPDATA: abs }, abs],
        ["darwin", { XDG_CACHE_HOME: abs }, join(homedir(), "Library", "Caches")],
        ["linux", { XDG_CACHE_HOME: abs }, abs],
        ["linux", { XDG_CACHE_HOME: "" }, join(homedir(), ".cache")],
    ])("on %s with %o", (platform, env, want) => {
        usePlatform(platform);
        for (const [name, value] of Object.entries(env)) {
            vi.stubEnv(name, value);
        }
        expect(userCacheDir()).toBe(want);
    });

    it.each([
        ["win32", { LOCALAPPDATA: "" }],
        ["linux", { XDG_CACHE_HOME: "relative/cache" }],
    ])("throws on %s with %o, where Go reports an error", (platform, env) => {
        usePlatform(platform);
        for (const [name, value] of Object.entries(env)) {
            vi.stubEnv(name, value);
        }
        expect(() => userCacheDir()).toThrow();
    });
});

describe("scratch dirs", () => {
    const cache = mkdtempSync(join(tmpdir(), "scratchroot-"));
    afterEach(() => rmSync(cache, { recursive: true, force: true }));

    function useCache() {
        vi.stubEnv(realPlatform === "win32" ? "LOCALAPPDATA" : "XDG_CACHE_HOME", cache);
        if (realPlatform === "darwin") {
            vi.stubEnv("HOME", cache);
        }
        return realPlatform === "darwin" ? join(cache, "Library", "Caches") : cache;
    }

    it("puts the layout under arc-work and the legacy roots beside it", () => {
        const base = useCache();
        expect(scratchDir(SCRATCH.runTrees)).toBe(join(base, "arc-work", "wt"));
        expect(legacyScratchDir(LEGACY.runTrees)).toBe(join(base, "arc-wt"));
    });

    it("creates the temp dir it returns", () => {
        const base = useCache();
        const dir = scratchTempDir();
        expect(dir).toBe(join(base, "arc-work", "tmp"));
        expect(statSync(dir).isDirectory()).toBe(true);
    });
});
