// Helpers shared by the code-* scenario modules (session, jumps, toolbar, keys, handoff, changed, blame-draft,
// diff-states, editor). Later tasks only read this file.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { git, lookEval, lookOpen } from "./scenarios-shared.mjs";

export { lookEval as codeEval };

// a temp dir holding `files` (rel path -> content); with git, one commit of everything on `branch`
export function makeCodeRepo(files, { git: init = true, branch = "main" } = {}) {
    const dir = mkdtempSync(join(tmpdir(), "verify-code-"));
    for (const [rel, content] of Object.entries(files)) {
        const abs = join(dir, rel);
        mkdirSync(dirname(abs), { recursive: true });
        writeFileSync(abs, content);
    }
    if (init) {
        git(dir, "init", "-q", "-b", branch);
        git(dir, "config", "user.name", "dana k");
        git(dir, "config", "user.email", "dana@example.com");
        git(dir, "add", "-A");
        git(dir, "commit", "-q", "-m", "init");
    }
    return dir;
}

// what Windows answers while another process has the folder or a file in it open
const HELD_CODES = ["EPERM", "EBUSY", "ENOTEMPTY"];
const REMOVE_TRIES = 4;
const REMOVE_RETRY_MS = 250;

// a folder still held after the retries is left and named: that says nothing about the app, so it must not end the
// scenario. The loop is here because node 24's rmSync ignores maxRetries on a held folder.
export function removeCodeRepo(dir) {
    for (let tries = 1; ; tries++) {
        try {
            rmSync(dir, { recursive: true, force: true });
            return;
        } catch (e) {
            if (!HELD_CODES.includes(e.code)) throw e;
            if (tries === REMOVE_TRIES) {
                console.log(`left the temp folder ${dir}, still held by a file handle (${e.code})`);
                return;
            }
            Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, REMOVE_RETRY_MS);
        }
    }
}

// opens `dir` through the picker's path input, as code-stale-bar does; true once it is the Code project and the tree
// shows a row. A row alone is not enough: the previous folder's rows stay up until the new tree loads
export async function openFolderInCode(h, dir) {
    await lookOpen(h, "code");
    return lookEval(h, `
        const { globalStore } = await mod("app/store/jotaiStore.ts");
        const { codeProjectAtom } = await mod("app/view/code/codestore.ts");
        const norm = (p) => (p ?? "").replace(/\\\\/g, "/").replace(/\\/+$/, "").toLowerCase();
        const isDir = () => norm(globalStore.get(codeProjectAtom)?.path) === norm(${JSON.stringify(dir)});
        document.querySelector("[data-code-project-picker]")?.click();
        await until(() => document.querySelector("[data-code-picker-path] input") != null, 4000);
        const input = document.querySelector("[data-code-picker-path] input");
        if (input == null) return false;
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(input, ${JSON.stringify(dir)});
        input.dispatchEvent(new Event("input", { bubbles: true }));
        await nap(100); // let React commit the typed value before the submit reads it
        document.querySelector("[data-code-picker-path]")?.requestSubmit();
        return until(() => isDir() && document.querySelector('[data-code-tree] [role="treeitem"]') != null, 8000);
    `);
}

// opens a file of the loaded folder through the app's openPath; true once its path bar shows
export function openFileInCode(h, rel) {
    return lookEval(h, `
        const { openPath } = await mod("app/view/code/codestore.ts");
        await openPath(${JSON.stringify(rel)});
        return until(() => document.querySelector('[data-code-path="' + ${JSON.stringify(rel)} + '"]') != null, 8000);
    `);
}
