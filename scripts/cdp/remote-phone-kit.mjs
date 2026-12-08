// The phone page, served by cmd/remotepreview, in a phone-sized headless browser: what remote-phone (the list) and
// remote-chat (the chats) share.
// Needs no dev app: the preview serves the real page and handler with fixture data and an Access check that lets
// everything through, and prints a line for each thing the page sends. The browser is its own
// headless Edge or Chrome on its own CDP port; its shots join the run's. Restarts reuse the first port, since the
// page's origin, service worker and last-reached time all hang on it.
import { execFileSync, spawn } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { openPage } from "./attach.mjs";
import { polishNap, polishWaitFor } from "./scenarios-shared.mjs";

const PHONE_REPO = fileURLToPath(new URL("../..", import.meta.url));
// "REMOTEPREVIEW <url>" once listening, then "REMOTEPREVIEW <what> <json>" per answer, subscribe, off and input
const PHONE_LINE = /^REMOTEPREVIEW (\S+)(?: (.*))?$/;
export const PHONE_ENDPOINT = "https://push.example.test/arc-remote-phone";
export const PHONE_WAIT_MS = 15_000;
// headless chrome has no push service: the grant and the subscription are stubbed before any page script runs, and
// the grant outlives a reload as a real one would
const PHONE_GRANT_KEY = "arc-remote-phone.granted";
const PHONE_STUB = `(() => {
    Object.defineProperty(Notification, "permission", {
        configurable: true,
        get: () => (localStorage.getItem(${JSON.stringify(PHONE_GRANT_KEY)}) ? "granted" : "default"),
    });
    Notification.requestPermission = async () => {
        localStorage.setItem(${JSON.stringify(PHONE_GRANT_KEY)}, "1");
        return "granted";
    };
    PushManager.prototype.subscribe = async () => ({
        endpoint: ${JSON.stringify(PHONE_ENDPOINT)},
        expirationTime: null,
        keys: { p256dh: "BFakeP256dhKeyForTheRemotePhoneScenario", auth: "fakeAuthSecret" },
    });
})()`;

function phoneBrowserPath() {
    if (process.env.CHROME) return process.env.CHROME;
    const found = [
        "C:/Program Files/Google/Chrome/Application/chrome.exe",
        "C:/Program Files (x86)/Google/Chrome/Application/chrome.exe",
        "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
        "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
        "/usr/bin/google-chrome",
        "/usr/bin/chromium",
    ].find((p) => existsSync(p));
    if (!found) throw new Error("no Chrome or Edge found; set CHROME=<path to chrome or msedge>");
    return found;
}

// resolves once the preview prints its url; every later record line lands in ctx.records
function phoneStartPreview(ctx, fixture) {
    const args = ["--fixture", fixture, ...(ctx.port ? ["--port", String(ctx.port)] : [])];
    const child = spawn(ctx.bin, args, { stdio: ["ignore", "pipe", "pipe"] });
    ctx.preview = child;
    let stderr = "";
    child.stderr.on("data", (d) => (stderr += d));
    return new Promise((resolveUrl, reject) => {
        const timer = setTimeout(() => reject(new Error(`remotepreview did not start in ${PHONE_WAIT_MS}ms: ${stderr}`)), PHONE_WAIT_MS);
        let buf = "";
        child.stdout.on("data", (d) => {
            buf += d;
            let nl;
            while ((nl = buf.indexOf("\n")) >= 0) {
                const line = buf.slice(0, nl).trim();
                buf = buf.slice(nl + 1);
                const m = line.match(PHONE_LINE);
                if (!m) continue;
                if (m[1].startsWith("http")) {
                    clearTimeout(timer);
                    ctx.url = m[1];
                    ctx.port = Number(new URL(m[1]).port);
                    resolveUrl(m[1]);
                } else {
                    ctx.records.push({ what: m[1], data: m[2] ? JSON.parse(m[2]) : null });
                }
            }
        });
        child.on("exit", (code) => {
            clearTimeout(timer);
            reject(new Error(`remotepreview exited (${code}) before it listened: ${stderr}`));
        });
    });
}

async function phoneStopPreview(ctx) {
    const child = ctx.preview;
    ctx.preview = null;
    if (!child || child.exitCode != null) return;
    const exited = new Promise((r) => child.once("exit", r));
    child.kill();
    await exited;
}

async function phoneLaunchBrowser(ctx, shots) {
    const profile = join(ctx.dir, "profile");
    ctx.browser = spawn(
        phoneBrowserPath(),
        [
            "--headless=new",
            "--disable-gpu",
            "--hide-scrollbars",
            "--no-first-run",
            "--no-default-browser-check",
            `--user-data-dir=${profile}`,
            "--remote-debugging-port=0",
            "about:blank",
        ],
        { stdio: "ignore" }
    );
    const portFile = join(profile, "DevToolsActivePort");
    let port = 0;
    for (const start = Date.now(); !port && Date.now() - start < PHONE_WAIT_MS; await polishNap(200)) {
        try {
            port = Number(readFileSync(portFile, "utf8").split("\n")[0]);
        } catch (e) {
            // not there yet, or the browser is still writing it
            if (e.code !== "ENOENT" && e.code !== "EBUSY") throw e;
        }
    }
    if (!port) throw new Error(`the headless browser wrote no DevToolsActivePort in ${PHONE_WAIT_MS}ms`);
    const targets = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
    const target = targets.find((t) => t.type === "page");
    if (!target) throw new Error(`the headless browser on :${port} has no page target`);
    const page = await openPage(target, shots);
    await page.cdp("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
    await page.cdp("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 5 });
    await page.cdp("Page.addScriptToEvaluateOnNewDocument", { source: PHONE_STUB });
    return page;
}

// a navigation or reload, then the first draw of #app
async function phoneLoad(page, url) {
    await page.ev(`(() => { window.__phoneReloading = true; location.href = ${JSON.stringify(url)}; })()`).catch(() => {});
    await polishWaitFor(page, `!window.__phoneReloading && document.querySelector("#app")?.childElementCount > 0`, PHONE_WAIT_MS);
}

// built once per verify process and shared by both scenarios, removed when the process exits
let previewBin = null;
function buildPreview() {
    if (previewBin != null) return previewBin;
    const dir = mkdtempSync(join(tmpdir(), "verify-remotepreview-"));
    process.once("exit", () => rmSync(dir, { recursive: true, force: true }));
    const bin = join(dir, `remotepreview${process.platform === "win32" ? ".exe" : ""}`);
    // a built binary, not go run: killing go run on Windows leaves its child serving
    execFileSync("go", ["build", "-o", bin, "./cmd/remotepreview"], { cwd: PHONE_REPO, stdio: "pipe" });
    return (previewBin = bin);
}

/**
 * A scenario on the phone page: steps(p) runs with the preview serving fixture and the browser open, p holding the page
 * and what a step needs. records are what the page sent, as the preview printed them.
 */
export function phoneScenario(name, fixture, steps) {
    return {
        name,
        surface: "cockpit",
        async arrange() {
            const dir = mkdtempSync(join(tmpdir(), `verify-${name}-`));
            return { dir, bin: buildPreview(), records: [], port: 0 };
        },
        async assert(h, ctx) {
            const out = [];
            await phoneStartPreview(ctx, fixture);
            const page = (ctx.page = await phoneLaunchBrowser(ctx, h.shots));
            const records = (what) => ctx.records.filter((r) => r.what === what).map((r) => r.data);
            const p = {
                page,
                rec: (step, ok, detail) => out.push({ step, ok, detail }),
                records,
                // whether the page has sent n of them, waiting for the nth
                async recorded(what, n) {
                    for (const t = Date.now(); records(what).length < n && Date.now() - t < PHONE_WAIT_MS; ) await polishNap(200);
                    return records(what).length >= n;
                },
                waitFor: (expr) => polishWaitFor(page, expr, PHONE_WAIT_MS),
                async shot(n) {
                    await polishNap(300);
                    await page.shot(`cdp-shots/${name}-${n}.png`);
                },
                load: () => phoneLoad(page, ctx.url),
                // the list as the page reads it, with its live agents beside their projects
                async waiting() {
                    const list = await (await fetch(`${ctx.url}api/waiting`)).json();
                    return { ...list, agents: list.projects.flatMap((g) => g.rows).flatMap((r) => r.agent ?? []) };
                },
                start: (f) => phoneStartPreview(ctx, f),
                stop: () => phoneStopPreview(ctx),
            };
            await steps(p);
            return out;
        },
        async teardown(_h, ctx) {
            ctx.page?.close();
            await phoneStopPreview(ctx).catch(() => {});
            if (ctx.browser && ctx.browser.exitCode == null) {
                const exited = new Promise((r) => ctx.browser.once("exit", r));
                ctx.browser.kill();
                await exited;
            }
            // not rmSync, which does not retry on the file locks an exited browser leaves for a moment (node 24)
            await rm(ctx.dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
        },
    };
}

export const phoneClick = (selector) => `(() => { const b = document.querySelector(${JSON.stringify(selector)}); b?.click(); return !!b; })()`;

export const phoneClickButton = (label) =>
    `(() => { const b = [...document.querySelectorAll("button")].find((x) => (x.textContent || "").trim() === ${JSON.stringify(label)}); b?.click(); return !!b; })()`;
