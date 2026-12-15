// Stand-in agent for the agent-direct-start scenario: run as a block's program, it prints its arg to the terminal and
// records what reaches it (typed lines, interrupts, sizes) in <logfile>, one JSON object per line.
//
//   node scripts/cdp/fixtures/agentprobe.mjs <logfile> <arg>
//
// keyprobe.mjs reads raw keys, where Ctrl+C is a byte; this one leaves the console cooked, so Ctrl+C has to arrive as
// an interrupt. It never records its environment.
import { spawn } from "node:child_process";
import { appendFileSync } from "node:fs";

const CHILD_LIFE_MS = 300_000;
const SIZE_POLL_MS = 200;

const [log, arg] = process.argv.slice(2);
if (!log || arg == null) {
    console.error("usage: agentprobe.mjs <logfile> <arg>");
    process.exit(1);
}

const record = (event, data = {}) => appendFileSync(log, JSON.stringify({ event, pid: process.pid, ...data }) + "\n");
const say = (text) => process.stdout.write(`probe: ${text}\r\n`);
const size = () => ({ cols: process.stdout.columns, rows: process.stdout.rows });

// detached, so the console's end does not end it and only the block's job can; the timer bounds it if that fails
const child = spawn(process.execPath, ["-e", `setTimeout(() => {}, ${CHILD_LIFE_MS})`], {
    detached: true,
    stdio: "ignore",
    windowsHide: true,
});

process.on("SIGINT", () => {
    record("interrupt");
    say("interrupted");
});
process.stdout.on("resize", () => {
    record("resize", size());
    say(`size ${process.stdout.columns}x${process.stdout.rows}`);
});
// node on Windows notices a resize only on a raw-mode read or a cursor move, so a cooked reader has to ask
setInterval(() => process.stdout._refreshSize(), SIZE_POLL_MS);

process.stdin.setEncoding("utf8");
process.stdin.on("data", (chunk) => {
    const text = chunk.replace(/[\r\n]+$/, "");
    record("typed", { text });
    say(`typed=[${text}]`);
    const exit = text.match(/^exit (\d+)$/);
    if (exit) process.exit(Number(exit[1]));
});

say(`arg=[${arg}]`);
// last: the scenario waits on this line before it types
record("start", { arg, child: child.pid, ...size() });
