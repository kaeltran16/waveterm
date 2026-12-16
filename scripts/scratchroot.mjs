// mirrors pkg/wavebase/scratch.go: what Arc makes and throws away lives under <user cache dir>/arc-work

import { mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { isAbsolute, join } from "node:path";

const ROOT_NAME = "arc-work";

export const SCRATCH = Object.freeze({
    runTrees: "wt",
    final: "final",
    snap: "snap",
    nodeModules: "node-modules",
    worktrees: "worktrees",
    tmp: "tmp",
});

// the roots used before arc-work, still read until they empty
export const LEGACY = Object.freeze({
    runTrees: "arc-wt",
    final: "arc-final",
    snap: "arc-snap",
    nodeModules: "arc-node-modules",
});

// os.UserCacheDir, so scripts and wavesrv resolve the same root
export function userCacheDir() {
    if (process.platform === "win32") {
        if (!process.env.LOCALAPPDATA) {
            throw new Error("no user cache dir: %LocalAppData% is not defined");
        }
        return process.env.LOCALAPPDATA;
    }
    if (process.platform === "darwin") {
        return join(homedir(), "Library", "Caches");
    }
    const xdg = process.env.XDG_CACHE_HOME;
    if (xdg && !isAbsolute(xdg)) {
        throw new Error(`no user cache dir: $XDG_CACHE_HOME is relative: ${xdg}`);
    }
    return xdg || join(homedir(), ".cache");
}

export function scratchDir(name) {
    return join(userCacheDir(), ROOT_NAME, name);
}

export function legacyScratchDir(name) {
    return join(userCacheDir(), name);
}

export function scratchTempDir() {
    const dir = scratchDir(SCRATCH.tmp);
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    return dir;
}
