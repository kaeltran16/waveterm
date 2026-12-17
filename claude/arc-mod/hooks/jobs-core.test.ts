import { describe, expect, it } from "vitest";
import { isJobSession, swapForJob } from "./jobs-core";

const WSH = "C:\\Users\\k\\.arc\\bin\\wsh.exe";
const QUOTED_WSH = "'C:/Users/k/.arc/bin/wsh.exe'";

describe("swapForJob: foreground", () => {
    it("runs a command with a timeout of 300000 or more as an attached job, keeping its timeout", () => {
        expect(swapForJob({ command: "go test ./...", timeout: 300000 }, WSH)).toEqual({
            command: `${QUOTED_WSH} job run --timeout 300000ms <<'ARC_JOB_EOF'\ngo test ./...\nARC_JOB_EOF`,
            timeout: 300000,
        });
        expect(swapForJob({ command: "npm test", timeout: 600000, run_in_background: false }, WSH)).toEqual({
            command: `${QUOTED_WSH} job run --timeout 600000ms <<'ARC_JOB_EOF'\nnpm test\nARC_JOB_EOF`,
            timeout: 600000,
        });
    });

    it.each([
        { command: "go test ./...", timeout: 299999 },
        { command: "go test ./..." },
        { command: "go test ./...", run_in_background: false },
    ])("leaves a short foreground command as it is: %o", (input) => {
        expect(swapForJob(input, WSH)).toBeNull();
    });
});

describe("swapForJob: background", () => {
    it.each([{ timeout: undefined }, { timeout: 600000 }])(
        "runs a background command as a background job, in the foreground and with no job timeout: %o",
        ({ timeout }) => {
            expect(swapForJob({ command: "npm run build", timeout, run_in_background: true }, WSH)).toEqual({
                command: `${QUOTED_WSH} job run --background <<'ARC_JOB_EOF'\nnpm run build\nARC_JOB_EOF`,
                run_in_background: false,
            });
        }
    );
});

describe("swapForJob: commands that call wsh", () => {
    it.each([
        "wsh job run -- sleep 400",
        "C:/Users/k/.arc/bin/wsh.exe notify done",
        "go build && /usr/local/bin/wsh jarvis complete",
        "WSH=1 echo; wsh.exe agents list",
    ])("never swaps %s", (command) => {
        expect(swapForJob({ command, timeout: 600000 }, WSH)).toBeNull();
        expect(swapForJob({ command, run_in_background: true }, WSH)).toBeNull();
    });

    it.each([
        "wsh job wait 6a1f0c2e-1b2c-4d3e-8f90-abcdef012345",
        "  wsh.exe job wait abc123  ",
        "'C:/Users/k/.arc/bin/wsh.exe' job wait abc123",
        '"C:\\Users\\k\\.arc\\bin\\wsh.exe" job wait abc123',
        "/home/k/.arc/bin/wsh job wait abc123",
    ])("raises a lone wait's timeout to 300000 with its command unchanged: %s", (command) => {
        expect(swapForJob({ command }, WSH)).toEqual({ command, timeout: 300000 });
        expect(swapForJob({ command, timeout: 120000 }, WSH)).toEqual({ command, timeout: 300000 });
        expect(swapForJob({ command, timeout: 300000 }, WSH)).toBeNull();
    });

    it.each(["wsh job wait abc123 && echo done", "wsh job wait abc123; ls", "wsh job wait", "wsh job wait a b"])(
        "leaves a wait that is not alone as it is: %s",
        (command) => {
            expect(swapForJob({ command, timeout: 1000 }, WSH)).toBeNull();
        }
    );
});

describe("swapForJob: the heredoc", () => {
    it("picks a delimiter no line of the command equals, and keeps the command byte for byte", () => {
        const command =
            "cat <<'ARC_JOB_EOF'\n$HOME \"x\" 'y' `z` \\n\nARC_JOB_EOF\nprintf 'ARC_JOB_EOF1\\n'\nARC_JOB_EOF1\r\n";
        const swapped = swapForJob({ command, timeout: 300000 }, WSH);
        expect(swapped?.command).toBe(
            `${QUOTED_WSH} job run --timeout 300000ms <<'ARC_JOB_EOF2'\n${command}\nARC_JOB_EOF2`
        );
    });

    it.each([
        ["/home/k/.arc/bin/wsh", "'/home/k/.arc/bin/wsh'"],
        ["C:\\Users\\o'brien\\wsh.exe", "'C:/Users/o'\\''brien/wsh.exe'"],
    ])("quotes the wsh path %s as %s", (wshPath, quoted) => {
        expect(swapForJob({ command: "make", run_in_background: true }, wshPath)?.command).toBe(
            `${quoted} job run --background <<'ARC_JOB_EOF'\nmake\nARC_JOB_EOF`
        );
    });
});

describe("isJobSession", () => {
    it.each([
        [true, "5m", true],
        [false, "5m", false],
        [true, undefined, false],
        [true, "1h", false],
        [true, "", false],
    ])("inside Arc %s with cache TTL %s swaps: %s", (isArc, cacheTtl, want) => {
        expect(isJobSession(isArc, cacheTtl)).toBe(want);
    });
});
