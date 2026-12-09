// pi extension: the cockpit's control stream, the pi counterpart of the Claude arc mod's. Installed by
// `wsh install-agent-hooks` into ~/.pi/agent/extensions/waveterm-control.ts with __WSH_PATH__ substituted for the
// absolute wsh path. It holds `wsh agentctl` for the session's life and hands pi each prompt and compaction the
// cockpit sends, so Arc need not type into the terminal; while no stream is open Arc types, as before. Inert outside
// a Wave block.
import { spawn, type ChildProcess } from "node:child_process";
import type { Item, Step } from "./waveterm-control-core";
import {
    compactionEnded,
    controlItem,
    holdAutoCompact,
    newControl,
    nextStep,
    runStarted,
    startExpired,
    takeLines,
} from "./waveterm-control-core";
import { notifyArgs, shouldAutoCompact } from "./waveterm-tools-core";

// how often held items are tried again: pi announces neither a compaction's nor a branch summary's end after its
// refusal of prompts lifts
const RETRY_MS = 200;

// how long a prompt handed to an idle pi may go without its run starting before the next one goes: past it pi
// refused it (no model, no auth), and it is typed, or ran it without a run (an extension command)
const START_WAIT_MS = 30_000;

// what a session replacement (/new, /resume, /fork, /reload) leaves held, for the instance pi loads for the next
// session: it loads this file afresh, so nothing else outlives the old one
const CARRIED = Symbol.for("arc.pi.control.carried");

type Carrier = { [CARRIED]?: Item[] };

export function registerWavetermControl(pi: any, wshPath: string): void {
    if (!process.env.WAVETERM_BLOCKID) return;
    const control = newControl();
    let ctx: any;
    let stream: ChildProcess | null = null;
    let retry: ReturnType<typeof setTimeout> | null = null;
    let startWait: ReturnType<typeof setTimeout> | null = null;

    // pi's TUI owns the terminal, so a failure goes to the cockpit as a notification
    const warn = async (title: string, message: string) => {
        try {
            await pi.exec(wshPath, notifyArgs(title, { message, level: "warn" }));
        } catch {
            /* the notification is the last report there is */
        }
    };

    const endStartWait = () => {
        if (startWait !== null) clearTimeout(startWait);
        startWait = null;
        runStarted(control);
    };

    // a prompt pi would not take is typed into the terminal, where the session reads it as typed input
    const typeDropped = (text: string, reason: unknown) => {
        const child = spawn(wshPath, ["agentctl", "--dropped"], {
            stdio: ["pipe", "ignore", "pipe"],
            windowsHide: true,
        });
        let stderr = "";
        child.stderr?.on("data", (chunk) => (stderr += String(chunk)));
        child.on("error", (err) => void warn("Arc could not type a prompt pi refused", `${String(reason)}; ${err}`));
        child.on("exit", (code) => {
            if (code !== 0) void warn("Arc could not type a prompt pi refused", `${String(reason)}; ${stderr.trim()}`);
        });
        // a write that fails (EPIPE) is a child that failed, which its exit reports
        child.stdin?.on("error", () => {});
        child.stdin?.end(text);
    };

    const compact = (instructions: string) => {
        const ended = () => {
            compactionEnded(control);
            pump();
        };
        try {
            ctx.compact({
                ...(instructions !== "" && { customInstructions: instructions }),
                onComplete: ended,
                onError: (err: Error) => {
                    void warn("Pi compaction failed", err.message);
                    ended();
                },
            });
        } catch (err) {
            void warn("Pi compaction failed", String(err));
            compactionEnded(control);
        }
    };

    const run = (step: Step) => {
        if ("compact" in step) {
            compact(step.compact);
            return;
        }
        if (step.starts) {
            startWait = setTimeout(() => {
                startWait = null;
                if (startExpired(control, step.prompt, pi.getCommands?.() ?? [])) {
                    typeDropped(step.prompt, `pi started no run for it in ${START_WAIT_MS / 1000} s`);
                }
                pump();
            }, START_WAIT_MS);
        }
        try {
            // expanded as typing it would be: an extension command runs, a skill or template expands
            pi.sendUserMessage(step.prompt, { deliverAs: step.deliverAs, expandPromptTemplates: true });
        } catch (err) {
            if (step.starts) endStartWait();
            typeDropped(step.prompt, err);
        }
    };

    // hands pi every held item it can take now, and tries the rest again shortly
    const pump = () => {
        if (ctx === undefined) return;
        const state = () => ({ idle: ctx.isIdle(), streaming: ctx.signal !== undefined });
        for (let step = nextStep(control, state()); step !== null; step = nextStep(control, state())) {
            run(step);
        }
        if (control.held.length > 0 && retry === null) {
            retry = setTimeout(() => {
                retry = null;
                pump();
            }, RETRY_MS);
        }
    };

    const openStream = () => {
        if (stream !== null) return;
        const child = spawn(wshPath, ["agentctl"], { stdio: ["ignore", "pipe", "pipe"], windowsHide: true });
        stream = child;
        let buffered = "";
        let stderr = "";
        child.stdout?.setEncoding("utf8");
        child.stdout?.on("data", (chunk: string) => {
            const taken = takeLines(buffered + chunk);
            buffered = taken.rest;
            for (const line of taken.lines) {
                const item = controlItem(line);
                if (item !== null) control.held.push(item);
            }
            pump();
        });
        child.stderr?.on("data", (chunk) => (stderr = (stderr + String(chunk)).slice(-2000)));
        // with the stream gone Arc types into the terminal again, as it does for a session that never opened one
        const ended = (why: string) => {
            if (stream !== child) return;
            stream = null;
            void warn("Arc's control stream to pi ended", `${why}${stderr.trim() ? `: ${stderr.trim()}` : ""}`);
        };
        child.on("error", (err) => ended(String(err)));
        child.on("exit", (code) => ended(`wsh agentctl exited ${code}`));
    };

    const closeStream = () => {
        const child = stream;
        stream = null;
        child?.kill();
    };

    pi.on("session_start", (_event: any, startCtx: any) => {
        ctx = startCtx;
        const carrier = globalThis as Carrier;
        const carried = carrier[CARRIED];
        delete carrier[CARRIED];
        if (carried) control.held.unshift(...carried);
        openStream();
        pump();
    });

    pi.on("agent_start", () => {
        endStartWait();
        pump();
    });

    // the early compaction runs here, in turn with what Arc sends: started beside a prompt pi deferred while the turn
    // settled, it would make pi refuse that prompt
    pi.on("agent_settled", (_event: any, settledCtx: any) => {
        if (shouldAutoCompact(settledCtx.getContextUsage?.())) holdAutoCompact(control);
        pump();
    });

    pi.on("session_shutdown", async (event: any) => {
        closeStream();
        if (retry !== null) clearTimeout(retry);
        if (startWait !== null) clearTimeout(startWait);
        retry = startWait = null;
        ctx = undefined;
        const held = control.held.splice(0);
        if (held.length === 0) return;
        if (event?.reason !== "quit") {
            (globalThis as Carrier)[CARRIED] = held;
            return;
        }
        await warn("pi quit before Arc's messages reached it", `${held.length} held message(s) were not delivered`);
    });
}

export default function wavetermControl(pi: any): void {
    registerWavetermControl(pi, "__WSH_PATH__");
}
