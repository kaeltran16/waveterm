// Key probe for the agent-rendered scenario: run as a block's cmd controller, it appends the hex of every stdin
// chunk it receives to <outfile>, one chunk per line, so a scenario can assert the exact keys typed into the pty.
// Each Shift+Tab also walks Claude Code's base permission cycle and redraws its footer row, so the composer's mode
// control, which reads the footer off the screen, sees the terminal move.
//
//   node scripts/cdp/fixtures/keyprobe.mjs <outfile>
//
// It exits when its pty closes (the tab closes), so nothing outlives the scenario.
import { appendFileSync, writeFileSync } from "node:fs";

const SHIFT_TAB = "\x1b[Z";
// claude code's footer per mode; the texts match SCREEN_MODES in frontend/app/view/agents/headercontrolsmodel.ts
const FOOTERS = ["", "⏵⏵ accept edits on (shift+tab to cycle)", "⏸ plan mode on (shift+tab to cycle)"];

const out = process.argv[2];
if (!out) {
    console.error("usage: keyprobe.mjs <outfile>");
    process.exit(1);
}
let mode = 0;
// the file exists once the probe is reading, which the scenario waits on before typing
writeFileSync(out, "");
if (process.stdin.isTTY) process.stdin.setRawMode(true);
process.stdin.on("data", (chunk) => {
    appendFileSync(out, chunk.toString("hex") + "\n");
    const presses = chunk.toString("latin1").split(SHIFT_TAB).length - 1;
    if (presses === 0) return;
    mode = (mode + presses) % FOOTERS.length;
    // one row redrawn in place, so only one mode is ever on screen
    process.stdout.write("\r\x1b[2K" + FOOTERS[mode]);
});
process.stdin.on("end", () => process.exit(0));
process.stdout.write("keyprobe: listening\r\n");
