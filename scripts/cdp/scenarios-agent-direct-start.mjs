// Agent scenario `agent-direct-start`: the life of an agent whose program is an .exe, started with no shell around it.
// The tab is made as launchAgent makes it (cmd:shell false, a bare program name, cmd:args), with node.exe running
// fixtures/agentprobe.mjs in the agent's place, so no model is called. The probe records what reaches it in a temp
// file; keys go through the focused terminal, and the process tree is read from the OS. Closing the tab ends it.
// The last steps open the New agent window on a project of a temp git repo and launch nothing.

import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { agentPage, closeTabs, focusAgent, makeTab, pinDefaultView, restoreDefaultView } from "./agent-page-fixtures.mjs";
import { dropNamedProject, makeNamedProject } from "./named-project-fixture.mjs";
import { CTRL, MODELS_VIEWPORT, git, polishNap, polishWaitFor, waveService } from "./scenarios-shared.mjs";

const NAME = "agent-direct-start";
const PROBE = fileURLToPath(new URL("./fixtures/agentprobe.mjs", import.meta.url));
// the trailing backslash is the one a careless quoting turns into an escaped quote
const ARG = `two words "quoted" naïve 日本語 C:\\dir\\`;
const TYPED = "hello agent";
const TYPED_AGAIN = "hello again";
const EXIT_CODE = 3;
const NARROW = { width: 1280, height: 760, deviceScaleFactor: 1, mobile: false };
const START_WAIT_MS = 30_000;
const WAIT_MS = 10_000;
const POLL_MS = 100;
const SHOT = (n, what) => `cdp-shots/${NAME}-${n}-${what}.png`;
const BRANCH = "verify/footer-branch";
// a path long enough that the New agent footer has to cut something
const LONG_DIR = "a-folder-name-long-enough-that-the-new-agent-footer-has-to-cut-the-path";
const PAST_COMMAND = " --typed-past-it";

const COMMAND = `document.getElementById("na-cmd")`;
// where the footer draws "on <branch>", and whether all of it is inside the footer's line
const FOOTER_BRANCH = `(() => {
    const foot = [...document.querySelectorAll('[role="dialog"] div[title]')].find((d) => d.textContent.startsWith("Starts in"));
    if (!foot) return null;
    const want = ${JSON.stringify(`on ${BRANCH}`)};
    const walker = document.createTreeWalker(foot, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        const at = node.textContent.indexOf(want);
        if (at < 0) continue;
        const range = document.createRange();
        range.setStart(node, at);
        range.setEnd(node, at + want.length);
        const text = range.getBoundingClientRect();
        const right = foot.getBoundingClientRect().right;
        return { text: foot.textContent, branchRight: text.right, footRight: right, whole: text.width > 0 && text.right <= right + 0.5 };
    }
    return null;
})()`;

const VIEW = (tabId) => `document.querySelector('[data-agent-terminal="${tabId}"] [data-term-view]')`;

// evaluates body with tw, the tab's mounted TermWrap or null
const withTermWrap = (tabId, body) => `(() => {
    const view = ${VIEW(tabId)};
    const key = view && Object.keys(view).find((k) => k.startsWith("__reactFiber$"));
    let tw = null;
    for (let f = key ? view[key] : null; f && !tw; f = f.return) {
        if (f.memoizedProps?.model?.termRef?.current?.terminal) tw = f.memoizedProps.model.termRef.current;
    }
    ${body}
})()`;

// the terminal's text, a wrapped line joined back into one
const shownText = (tabId) =>
    withTermWrap(
        tabId,
        `const b = tw?.loaded ? tw.terminal.buffer.active : null;
        let out = "";
        for (let y = 0; b && y < b.length; y++) {
            const line = b.getLine(y);
            const wraps = b.getLine(y + 1)?.isWrapped ?? false;
            out += (line?.translateToString(!wraps) ?? "") + (wraps ? "" : "\\n");
        }
        return out;`
    );
const shows = (h, tabId, text) => polishWaitFor(h, `${shownText(tabId)}.includes(${JSON.stringify(text)})`, WAIT_MS);
const termSize = (tabId) => withTermWrap(tabId, `return tw ? { cols: tw.terminal.cols, rows: tw.terminal.rows } : null;`);
const focusTerm = (h, tabId) =>
    h.ev(withTermWrap(tabId, `tw?.terminal.focus(); return tw != null && document.activeElement === tw.terminal.textarea;`));

const records = (ctx) =>
    existsSync(ctx.log)
        ? readFileSync(ctx.log, "utf8")
              .split("\n")
              .filter(Boolean)
              .map((l) => JSON.parse(l))
        : [];

async function until(fn, ms = WAIT_MS) {
    for (const end = Date.now() + ms; ; ) {
        const got = await fn();
        if (got || Date.now() >= end) return got;
        await polishNap(POLL_MS);
    }
}

// the first record after the first `from` ones that want accepts
const waitRecord = (ctx, from, want, ms) => until(() => records(ctx).slice(from).find(want), ms);

const alive = (pid) => {
    try {
        process.kill(pid, 0);
        return true;
    } catch (e) {
        return e.code === "EPERM";
    }
};

// the name of pid's parent process, from the OS
const parentName = (pid) =>
    execFileSync(
        "powershell.exe",
        [
            "-NoProfile",
            "-Command",
            `$p = Get-CimInstance Win32_Process -Filter "ProcessId=${pid}"; (Get-CimInstance Win32_Process -Filter "ProcessId=$($p.ParentProcessId)").Name`,
        ],
        { encoding: "utf8", windowsHide: true }
    ).trim();

// The text goes as one input and Enter only once it is echoed: each input is an rpc of its own, which wavesrv handles
// concurrently, so on a busy machine two keys can swap.
async function typeLine(h, tabId, text) {
    await h.cdp("Input.insertText", { text });
    await shows(h, tabId, text);
    const enter = { key: "Enter", code: "Enter", windowsVirtualKeyCode: 13 };
    await h.cdp("Input.dispatchKeyEvent", { type: "keyDown", ...enter, text: "\r" });
    await h.cdp("Input.dispatchKeyEvent", { type: "keyUp", ...enter });
}

async function pressCtrlC(h) {
    const def = { key: "c", code: "KeyC", windowsVirtualKeyCode: 67, modifiers: CTRL };
    await h.cdp("Input.dispatchKeyEvent", { type: "rawKeyDown", ...def });
    await h.cdp("Input.dispatchKeyEvent", { type: "keyUp", ...def });
}

const status = (h, ctx) => waveService(h, "block", "GetControllerStatus", [ctx.blockId]);

// opens New agent on the fixture project and waits for its entry motion to end; returns the flags it cleared, since an
// enabled flag's chip would sit where the click goes
function openNewAgent(h, project) {
    return agentPage(
        h,
        `const { naFlagsAtom } = await mod("app/view/agents/naflagsstore.ts");
        const model = agentsModel();
        const flags = globalStore.get(naFlagsAtom);
        globalStore.set(naFlagsAtom, {});
        globalStore.set(model.newAgentProjectAtom, ${JSON.stringify(project)});
        globalStore.set(model.newAgentOpenAtom, true);
        let last = null;
        await until(async () => {
            const at = JSON.stringify(${COMMAND}?.getBoundingClientRect());
            const still = at != null && at === last;
            last = at;
            await nap(100);
            return still;
        });
        return flags;`
    );
}

const closeNewAgent = (h) =>
    agentPage(
        h,
        `const model = agentsModel();
        globalStore.set(model.newAgentOpenAtom, false);
        globalStore.set(model.newAgentProjectAtom, null);
        return true;`
    );

async function clickAt(h, x, y) {
    await h.cdp("Input.dispatchMouseEvent", { type: "mousePressed", x, y, button: "left", clickCount: 1 });
    await h.cdp("Input.dispatchMouseEvent", { type: "mouseReleased", x, y, button: "left", clickCount: 1 });
}

export default function (_kit) {
    return [
        {
            name: NAME,
            surface: "agent",
            async arrange(h) {
                const ctx = { dir: mkdtempSync(join(tmpdir(), `verify-${NAME}-`)) };
                // a throw past this point still returns ctx, so teardown removes whatever was already made
                try {
                    ctx.log = join(ctx.dir, "probe.log");
                    await h.goto("agent");
                    // a claude tab opens Rendered by default, which hides the terminal the keys go to
                    await pinDefaultView(h, "terminal");
                    // the cwd is ~, not the temp dir, which the probe would keep locked past teardown
                    const tab = await makeTab(h, ctx, {
                        label: `direct-${randomUUID().slice(0, 8)}`,
                        blockMeta: {
                            view: "term",
                            controller: "cmd",
                            cmd: "node.exe",
                            "cmd:args": [PROBE, ctx.log, ARG],
                            "cmd:shell": false,
                            "cmd:jwt": true,
                            "cmd:cwd": "~",
                        },
                        pending: true,
                    });
                    Object.assign(ctx, tab);
                    // a page without OS focus gets no key events
                    await h.cdp("Emulation.setFocusEmulationEnabled", { enabled: true });
                    ctx.focusEmulated = true;
                    await focusAgent(h, ctx.tabId);
                    // the terminal's first layout starts the block, as it does for an agent's tab
                    ctx.first = await waitRecord(ctx, 0, (r) => r.event === "start", START_WAIT_MS);
                    if (!ctx.first) throw new Error(`the probe never started: ${JSON.stringify(await status(h, ctx))}`);
                    const repo = join(ctx.dir, LONG_DIR, "repo");
                    mkdirSync(repo, { recursive: true });
                    git(repo, "init", "-q", `--initial-branch=${BRANCH}`);
                    git(repo, "commit", "-q", "--allow-empty", "-m", "init");
                    ctx.project = { name: `direct-repo-${randomUUID().slice(0, 8)}`, cwd: repo };
                    await makeNamedProject(h, ctx.project);
                } catch (e) {
                    ctx.arrangeError = String(e?.message ?? e);
                }
                return ctx;
            },
            async assert(h, ctx) {
                const steps = [];
                const rec = (step, ok, detail) => steps.push({ step, ok, detail: JSON.stringify(detail) });
                if (ctx.arrangeError != null) {
                    rec("arrange the agent tab", false, ctx.arrangeError);
                    return steps;
                }
                const { tabId, first } = ctx;

                const shown = await shows(h, tabId, `arg=[${ARG}]`);
                await h.shot(SHOT(1, "output"), { step: 0 });
                rec(
                    "1. the terminal shows the program's output, and an arg with spaces, quotes and non-ASCII text arrives intact",
                    shown && first.arg === ARG,
                    { shown, arg: first.arg }
                );

                const parent = parentName(first.pid);
                rec("2. the program's parent process is wavesrv, not a shell", /^wavesrv/i.test(parent), { parent });

                let from = records(ctx).length;
                const focused = await focusTerm(h, tabId);
                await typeLine(h, tabId, TYPED);
                const typed = await waitRecord(ctx, from, (r) => r.event === "typed");
                await shows(h, tabId, `typed=[${TYPED}]`);
                await h.shot(SHOT(3, "typed"), { step: 2 });
                rec("3. text typed in the terminal reaches it", typed?.text === TYPED, { focused, typed });

                from = records(ctx).length;
                await pressCtrlC(h);
                const interrupt = await waitRecord(ctx, from, (r) => r.event === "interrupt");
                await shows(h, tabId, "interrupted");
                await h.shot(SHOT(4, "interrupt"), { step: 3 });
                rec(
                    "4. Ctrl+C reaches it as an interrupt",
                    interrupt?.pid === first.pid && alive(first.pid),
                    { interrupt, alive: alive(first.pid) }
                );

                from = records(ctx).length;
                const before = await h.ev(termSize(tabId));
                await h.cdp("Emulation.setDeviceMetricsOverride", NARROW);
                // the fit is debounced and the probe polls, so both are read until they agree on a new size
                const sizes = { before };
                const resized = await until(async () => {
                    sizes.term = await h.ev(termSize(tabId));
                    sizes.program = records(ctx).slice(from).findLast((r) => r.event === "resize");
                    return (
                        sizes.term.cols !== before.cols &&
                        sizes.term.rows !== before.rows &&
                        sizes.program?.cols === sizes.term.cols &&
                        sizes.program?.rows === sizes.term.rows
                    );
                });
                await h.shot(SHOT(5, "resized"), { step: 4 });
                rec("5. a terminal resize reaches it", resized, sizes);

                const aliveBefore = alive(first.pid) && alive(first.child);
                await h.rpc("controllerdestroy", ctx.blockId);
                const ended = await until(() => !alive(first.pid) && !alive(first.child));
                await h.shot(SHOT(6, "stopped"), { step: 5 });
                rec("6. stopping the block ends it and the child it started", aliveBefore && ended, {
                    aliveBefore,
                    program: alive(first.pid),
                    child: alive(first.child),
                });

                // the app's own restart, which the Restart button calls
                from = records(ctx).length;
                await agentPage(
                    h,
                    `const { restartController } = await mod("app/view/agents/agentcontrollerstore.ts");
                    await restartController(${JSON.stringify(tabId)}, ${JSON.stringify(ctx.blockId)});
                    return true;`
                );
                const second = await waitRecord(ctx, from, (r) => r.event === "start", START_WAIT_MS);
                await focusTerm(h, tabId);
                await typeLine(h, tabId, TYPED_AGAIN);
                const typedAgain = second && (await waitRecord(ctx, from, (r) => r.event === "typed"));
                await shows(h, tabId, `typed=[${TYPED_AGAIN}]`);
                const secondParent = second ? parentName(second.pid) : null;
                await h.shot(SHOT(7, "restarted"), { step: 6 });
                rec(
                    "7. starting the same block again works: a new process, wavesrv's child, that takes the same arg and typed text",
                    second != null &&
                        second.pid !== first.pid &&
                        second.arg === ARG &&
                        /^wavesrv/i.test(secondParent) &&
                        typedAgain?.text === TYPED_AGAIN,
                    { second, secondParent, typedAgain }
                );

                await typeLine(h, tabId, `exit ${EXIT_CODE}`);
                await until(async () => (await status(h, ctx))?.shellprocstatus === "done");
                const end = await status(h, ctx);
                // an agent that ends before it reports a session keeps its exit on the block
                const kept = await until(async () => {
                    const block = await waveService(h, "object", "GetObject", [`block:${ctx.blockId}`]);
                    return block?.meta?.["cmd:exitcode"];
                });
                const said = await shows(h, tabId, `exit code ${EXIT_CODE}`);
                await h.shot(SHOT(8, "exited"), { step: 7 });
                rec(
                    `8. an exit with code ${EXIT_CODE} is recorded as ${EXIT_CODE}, on the controller, the block and the terminal`,
                    end?.shellprocstatus === "done" && end.shellprocexitcode === EXIT_CODE && kept === EXIT_CODE && said,
                    { status: end?.shellprocstatus, code: end?.shellprocexitcode, kept, said }
                );

                await h.cdp("Emulation.setDeviceMetricsOverride", MODELS_VIEWPORT);
                ctx.prevFlags = await openNewAgent(h, ctx.project.name);
                await polishWaitFor(h, `${FOOTER_BRANCH} != null`, WAIT_MS);
                const box = await h.ev(`(() => {
                    const r = ${COMMAND}?.parentElement.getBoundingClientRect();
                    return r ? { x: r.left + r.width * 0.75, y: r.top + r.height / 2 } : null;
                })()`);
                const command = await h.ev(`${COMMAND}?.value`);
                if (box) await clickAt(h, box.x, box.y);
                const inCommand = await h.ev(`document.activeElement === ${COMMAND}`);
                await h.cdp("Input.insertText", { text: PAST_COMMAND });
                const typedPast = await h.ev(`${COMMAND}?.value`);
                const spellchecked = await h.ev(`${COMMAND}?.spellcheck`);
                await h.shot(SHOT(9, "new-agent-command"), { step: 8 });
                rec(
                    "9. New agent: a click on the command box's empty right part focuses the command and typed text lands in it",
                    inCommand === true && typedPast === command + PAST_COMMAND && spellchecked === false,
                    { inCommand, command, typedPast, spellchecked }
                );

                const branch = await h.ev(FOOTER_BRANCH);
                rec(`10. New agent's footer shows the whole "on ${BRANCH}" past a long path`, branch?.whole === true, branch);
                await closeNewAgent(h);
                return steps;
            },
            // best-effort, so one failed step does not strand the rest
            async teardown(h, ctx) {
                const step = async (what, fn) => {
                    try {
                        await fn();
                    } catch (e) {
                        console.error(`${NAME} teardown: ${what} failed: ${e?.message ?? e}`);
                    }
                };
                if (ctx.focusEmulated) {
                    await step("turn focus emulation off", () => h.cdp("Emulation.setFocusEmulationEnabled", { enabled: false }));
                }
                await step("restore the default view", () => restoreDefaultView(h));
                await step("close New agent", () => closeNewAgent(h));
                if (ctx.prevFlags != null) {
                    await step("restore the launch flags", () =>
                        agentPage(
                            h,
                            `const { naFlagsAtom } = await mod("app/view/agents/naflagsstore.ts");
                            globalStore.set(naFlagsAtom, ${JSON.stringify(ctx.prevFlags)});
                            return true;`
                        )
                    );
                }
                if (ctx.project) await step("drop the project", () => dropNamedProject(h, ctx.project));
                await step("clear the viewport override", () => h.cdp("Emulation.clearDeviceMetricsOverride"));
                await step("close the tab", () => closeTabs(h, ctx));
                // the probe's last append can hold the file for a moment
                await step("remove the temp dir", () => rmSync(ctx.dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
                await step("go home", () => h.goto("cockpit"));
            },
        },
    ];
}
