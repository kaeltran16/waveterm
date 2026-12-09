// the pi side of /judge: what pi's command adds around the shared judge core, which
// claude/arc-mod/hooks/judge-core.test.ts covers
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { registerJudge } from "./waveterm-judge";

function fakePi(exec: (...args: any[]) => Promise<any>) {
    const commands = new Map<string, { handler: (args: string, ctx: any) => Promise<void> }>();
    const pi = { registerCommand: vi.fn((name: string, opts: any) => commands.set(name, opts)), exec: vi.fn(exec) };
    return { pi, commands };
}

beforeEach(() => {
    process.env.WAVETERM_BLOCKID = "block";
    process.env.WAVETERM_JWT = "jwt";
});
afterEach(() => {
    delete process.env.WAVETERM_BLOCKID;
    delete process.env.WAVETERM_JWT;
});

describe("registerJudge", () => {
    it("registers nothing outside Arc", () => {
        delete process.env.WAVETERM_JWT;
        const { pi } = fakePi(async () => ({}));
        registerJudge(pi, "wsh");
        expect(pi.registerCommand).not.toHaveBeenCalled();
    });

    it.each([
        {
            name: "started",
            ran: { code: 0, stdout: "judge started\n", stderr: "" },
            text: "judge started",
            level: "info",
        },
        {
            name: "refused",
            ran: { code: 1, stdout: "", stderr: "Error: a judge is still reading\n" },
            text: "a judge is still reading",
            level: "error",
        },
        {
            name: "killed with no code",
            ran: { code: null, stdout: "", stderr: "" },
            text: "wsh judge exited 1",
            level: "error",
        },
    ])("runs wsh judge with the line and shows its outcome: $name", async ({ ran, text, level }) => {
        const { pi, commands } = fakePi(async () => ran);
        registerJudge(pi, "wsh");
        const notify = vi.fn();
        await commands.get("judge").handler("again -5 of 15", { ui: { notify } });
        expect(pi.exec).toHaveBeenCalledWith("wsh", ["judge", "--", "again", "-5 of 15"], expect.anything());
        expect(notify).toHaveBeenCalledWith(text, level);
    });

    it("shows a wsh that could not run", async () => {
        const { pi, commands } = fakePi(async () => {
            throw new Error("ENOENT");
        });
        registerJudge(pi, "wsh");
        const notify = vi.fn();
        await commands.get("judge").handler("", { ui: { notify } });
        expect(notify).toHaveBeenCalledWith(expect.stringContaining("ENOENT"), "error");
    });
});
