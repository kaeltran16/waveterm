// Scenario `window-out-of-sight`: the endless drawing loops stop while the main window is minimized or the Windows
// session is locked, and run again on return (frontend/app/cockpit/windowsight.ts). On the Cockpit with one working
// fixture agent: the avatar, the pulsing dots and the tile's scan line are the page's own; the other loops are mounted
// from their real components. The window is minimized for real, through the window API. The lock event is emitted from
// here, so this proves the page's half alone: src-tauri/src/sessionlock.rs could be broken and this would pass.
// Nothing is read through requestAnimationFrame or a screenshot while the window is away, only timers and the DOM.

import { agentPage, restoreRoster, setRoster } from "./agent-page-fixtures.mjs";
import { waitFor } from "./attach.mjs";
import { lookEval } from "./scenarios-shared.mjs";

const NAME = "window-out-of-sight";
// SESSION_LOCK_EVENT in windowsight.ts and sessionlock.rs
const LOCK_EVENT = "session-lock";
const AGENT = { id: "wsight-agent", name: "Window sight", task: "", project: "waveterm", agent: "claude", state: "working", activeMs: 60_000 };
const SAMPLE_MS = 2_000;
const SAMPLE_EVERY_MS = 50;
// how long a change of sight gets to reach the page
const SIGHT_MS = 5_000;
const COMMIT_MS = 200;
const VERB = "Cogitating…";
const OTHER_VERB = "Pondering deeply…";
// the toast's title, and how far from its lifetime (TOAST_TTL_MS) its leaving may land on a busy machine
const TOAST = "window-out-of-sight toast";
const TOAST_SLACK_MS = 1_500;
const TOAST_SHOWN_MS = 1_000;

const win = (h, command) => h.ev(`window.__TAURI_INTERNALS__.invoke("plugin:window|${command}", { label: "main" })`);
const emitLock = (h, locked) =>
    h.ev(`window.__TAURI_INTERNALS__.invoke("plugin:event|emit", { event: "${LOCK_EVENT}", payload: ${locked} })`);
const OUT = `document.documentElement.hasAttribute("data-out-of-sight")`;
const waitSight = (h, out) => waitFor(h.ev, `${OUT} === ${out}`, SIGHT_MS, 100);

const line = (verb) => ({
    kind: "working",
    spinner: { glyph: "✻", verb, detail: "24s · ↓ 1.8k tokens", tokens: "1.8k" },
    elapsedMs: 24_000,
    tokens: "1.8k",
    tools: 4,
});

const mountLoops = (h) =>
    lookEval(h, `
        unmountAll();
        const { globalStore } = await mod("app/store/jotaiStore.ts");
        const { petErrandAtom } = await mod("app/view/jarvis/petstore.ts");
        globalStore.set(petErrandAtom, { prompt: "why", runtime: "claude", text: "Reading the run", status: "streaming" });
        window.__wsightLine = await mount("app/view/agents/nowlineview.tsx", "WorkingLine", { line: ${JSON.stringify(line(VERB))} }, { style: "width:420px;" });
        await mount("app/view/jarvis/peterrand.tsx", "PetErrand", { dest: null, channels: null, onPick: () => {} }, { style: "width:420px;top:150px;" });
        await mount("app/view/agents/shellrunrow.tsx", "ShellRunRow", { command: "go test", compact: true }, { style: "width:420px;top:420px;" });
        await mount("app/element/skeleton.tsx", "Skeleton", { className: "h-4 w-40" }, { style: "width:420px;top:500px;" });
        return true;
    `);

// what every loop did over SAMPLE_MS: how many frames the avatar drew, how many values each pulsing dot took, how many
// the glyph and the shimmer took, and each CSS loop's play state
const sampleLoops = (h) =>
    lookEval(h, `
        const { PULSES } = await mod("app/element/pulse.ts");
        const selector = Object.entries(PULSES).map(([cls, spec]) => spec.selector ?? "." + cls).join(",");
        const propOf = (el) => Object.entries(PULSES).find(([cls, spec]) => el.matches(spec.selector ?? "." + cls))[1].prop ?? "opacity";
        const host = window.__wsightLine;
        const dots = [...document.querySelectorAll(selector)].map((el) => ({ el, prop: propOf(el), seen: new Set() }));
        const avatar = new Set();
        const glyph = new Set();
        const shimmer = new Set();
        for (const end = performance.now() + ${SAMPLE_MS}; performance.now() < end; await nap(${SAMPLE_EVERY_MS})) {
            avatar.add(window.__jarvisAvatarScene);
            for (const d of dots) d.seen.add(d.el.style.getPropertyValue(d.prop));
            const g = host?.querySelector("[data-working-glyph]");
            glyph.add((g?.textContent ?? "") + "|" + (g?.style.transform ?? ""));
            shimmer.add(host?.querySelector("[data-working-line]")?.style.getPropertyValue("--shimmer"));
        }
        const css = {};
        for (const [name, sel] of Object.entries({
            scan: "[data-cockpit-thumb] .scan-line",
            flow: '[data-look-mount="PetErrand"] [class*="flowBar"]',
            spin: '[data-look-mount="ShellRunRow"] .animate-spin',
            pulse: '[data-look-mount="Skeleton"] .animate-pulse',
        })) {
            const el = document.querySelector(sel);
            const cs = el && getComputedStyle(el);
            css[name] = cs && cs.animationName !== "none" ? cs.animationPlayState : null;
        }
        return {
            out: ${OUT},
            avatar: avatar.size - 1,
            dots: dots.filter((d) => d.el.isConnected).map((d) => d.seen.size - 1),
            glyph: glyph.size - 1,
            shimmer: shimmer.size - 1,
            css,
            verb: flat(host?.querySelector("[data-working-verb]")),
        };
    `);

const lineStill = (r) => r.glyph === 0 && r.shimmer === 0;
const cssAll = (r, state) => Object.values(r.css).every((s) => s === state);
const allPaused = (r) =>
    r.out && r.avatar === 0 && r.dots.length > 0 && r.dots.every((n) => n === 0) && lineStill(r) && cssAll(r, "paused");
const allRun = (r) =>
    !r.out &&
    r.avatar > 0 &&
    r.dots.length > 0 &&
    r.dots.every((n) => n > 0) &&
    r.glyph > 0 &&
    r.shimmer > 0 &&
    cssAll(r, "running");

// the sight change reaches the page, then the loops are sampled. The working line stops in React's next commit, a frame
// after the attribute, so the sample starts once that is past
async function loopsAfter(h, out, change) {
    await change();
    await waitSight(h, out);
    await h.ev(`new Promise((r) => setTimeout(r, ${COMMIT_MS}))`);
    return sampleLoops(h);
}

async function verbStep(h, rec) {
    // the new verb cross-fades in; sampled once it has
    await lookEval(h, `window.__wsightLine.render({ line: ${JSON.stringify(line(OTHER_VERB))} }); await nap(600);`);
    const r = await sampleLoops(h);
    rec(
        "still minimized, a verb of another length shows, and its glyph and shimmer stay still",
        r.out && r.verb === OTHER_VERB && lineStill(r),
        JSON.stringify(r)
    );
}

async function toastStep(h, rec) {
    const r = await lookEval(h, `
        const N = await mod("app/cockpit/notificationstore.ts");
        const toast = () => [...document.querySelectorAll("[data-notification-toast]")].find((el) => flat(el) === ${JSON.stringify(TOAST)});
        const t0 = performance.now();
        const at = () => Math.round(performance.now() - t0);
        N.pushToast({ title: ${JSON.stringify(TOAST)}, message: "", level: "info" });
        await until(() => Number(toast() && getComputedStyle(toast()).opacity) >= 0.99, 3000);
        const shown = { at: at(), opacity: toast() ? getComputedStyle(toast()).opacity : null };
        await until(() => toast() == null, N.TOAST_TTL_MS + 4000);
        return { shown, goneAt: at(), gone: toast() == null, ttl: N.TOAST_TTL_MS, out: ${OUT} };
    `);
    rec(
        "still minimized, a toast raised then fades in and leaves on its normal schedule",
        r.out &&
            Number(r.shown.opacity) >= 0.99 &&
            r.shown.at <= TOAST_SHOWN_MS &&
            r.gone &&
            r.goneAt >= r.ttl &&
            r.goneAt <= r.ttl + TOAST_SLACK_MS,
        JSON.stringify(r)
    );
}

async function reloadStep(h, rec) {
    await win(h, "minimize");
    await waitSight(h, true);
    await h.reload();
    const marked = await waitSight(h, true);
    // the avatar draws until the page has read that its window is minimized, so the sample starts after the mark
    const away = await sampleLoops(h);
    await win(h, "unminimize");
    await waitSight(h, false);
    const back = await sampleLoops(h);
    rec(
        "reloaded while minimized, the page comes up out of sight with a still avatar; restored, the avatar runs",
        marked && away.out && away.avatar === 0 && !back.out && back.avatar > 0,
        JSON.stringify({ marked, away: { out: away.out, avatar: away.avatar }, back: { out: back.out, avatar: back.avatar } })
    );
}

export const windowOutOfSight = {
    name: NAME,
    surface: "cockpit",
    async arrange(h) {
        await setRoster(h, [AGENT]);
        return {};
    },
    async assert(h) {
        const steps = [];
        const rec = (step, ok, detail) => steps.push({ step, ok, detail });
        // a phase that throws fails as one step and keeps the steps before it
        const phase = async (name, fn) => {
            try {
                await fn();
            } catch (e) {
                rec(`${name} ran to the end`, false, String(e?.stack ?? e));
            }
        };
        const loops = (name, check, sample) =>
            phase(name, async () => {
                const r = await sample();
                rec(name, check(r), JSON.stringify(r));
            });

        await phase("mounting the loops", () => mountLoops(h));
        await loops("visible at the start, all loops run", allRun, () => sampleLoops(h));
        await h.shot(`cdp-shots/${NAME}-loops.png`, { step: 0 });
        await loops("minimized, all loops pause", allPaused, () => loopsAfter(h, true, () => win(h, "minimize")));
        await phase("the verb change", () => verbStep(h, rec));
        await phase("the toast", () => toastStep(h, rec));
        await loops("restored, all loops run", allRun, () => loopsAfter(h, false, () => win(h, "unminimize")));
        await loops("the lock event pauses all loops", allPaused, () => loopsAfter(h, true, () => emitLock(h, true)));
        await loops("the unlock event runs all loops", allRun, () => loopsAfter(h, false, () => emitLock(h, false)));
        await loops("locked with no unlock, a pointer event runs all loops", allRun, async () => {
            await emitLock(h, true);
            if (!(await waitSight(h, true))) throw new Error("the lock event did not reach the page");
            return loopsAfter(h, false, () => h.cdp("Input.dispatchMouseEvent", { type: "mouseMoved", x: 800, y: 500 }));
        });
        await phase("the reload", () => reloadStep(h, rec));
        return steps;
    },
    async teardown(h) {
        const failed = [];
        const step = async (what, fn) => {
            try {
                await fn();
            } catch (e) {
                failed.push(`${what}: ${e?.message ?? e}`);
            }
        };
        await step("restore the window", () => win(h, "unminimize"));
        await step("unlock", () => emitLock(h, false));
        await step("unmount the loops", () =>
            lookEval(h, `
                unmountAll();
                const { globalStore } = await mod("app/store/jotaiStore.ts");
                const { petErrandAtom } = await mod("app/view/jarvis/petstore.ts");
                globalStore.set(petErrandAtom, null);
            `)
        );
        await step("restore the roster", () => restoreRoster(h));
        if (failed.length) throw new Error(failed.join("; "));
    },
};
