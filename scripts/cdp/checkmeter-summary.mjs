// Summarizes the check meter's log, the JSON line final-verify.mjs appends per stage to <final base>/checks.jsonl:
// per phase its time, the app's CPU-seconds and peak memory and the agents' CPU, what share of the machine's busy CPU
// the checks were while they ran, and how often checks overlapped.
//
//   node scripts/cdp/checkmeter-summary.mjs [log]
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { SCRATCH, scratchDir } from "../scratchroot.mjs";
import { CHECKS_LOG } from "./final-verify.mjs";

// the order a stage runs them in; a phase the meter adds later sorts after them
const PHASE_ORDER = ["slot", "setup", "prep", "app", "verify", "teardown"];
const GB = 2 ** 30;

export function median(values) {
    if (values.length === 0) return null;
    const v = [...values].sort((a, b) => a - b);
    const mid = Math.floor(v.length / 2);
    return v.length % 2 ? v[mid] : (v[mid - 1] + v[mid]) / 2;
}

function sum(values) {
    return values.reduce((a, b) => a + b, 0);
}

// the checks' CPU (app and agents) over the machine's busy CPU, from the phases whose machine figure was read
function machineShare(phases) {
    const known = phases.filter((p) => p.machineCpuSec > 0);
    const machine = sum(known.map((p) => p.machineCpuSec));
    return machine > 0 ? sum(known.map((p) => p.cpuSec + p.agentCpuSec)) / machine : null;
}

function phaseRank(name) {
    const i = PHASE_ORDER.indexOf(name);
    return i < 0 ? PHASE_ORDER.length : i;
}

export function summarize(entries) {
    const byPhase = new Map();
    for (const e of entries) {
        for (const p of e.phases) {
            if (!byPhase.has(p.phase)) byPhase.set(p.phase, []);
            byPhase.get(p.phase).push(p);
        }
    }
    const phases = [...byPhase.entries()]
        .sort(([a], [b]) => phaseRank(a) - phaseRank(b))
        .map(([phase, ps]) => ({
            phase,
            n: ps.length,
            sec: sum(ps.map((p) => p.ms)) / 1000,
            medianSec: median(ps.map((p) => p.ms)) / 1000,
            cpuSec: sum(ps.map((p) => p.cpuSec)),
            medianCpuSec: median(ps.map((p) => p.cpuSec)),
            agentCpuSec: sum(ps.map((p) => p.agentCpuSec)),
            medianPeakWorkingSet: median(ps.map((p) => p.peakWorkingSet)),
            maxPeakWorkingSet: Math.max(...ps.map((p) => p.peakWorkingSet)),
            medianPeakPrivate: median(ps.map((p) => p.peakPrivate)),
            machineShare: machineShare(ps),
            minFreeMem: Math.min(...ps.map((p) => p.machineFreeMemMin)),
        }));
    const all = entries.flatMap((e) => e.phases);
    const wallSec = sum(all.map((p) => p.ms)) / 1000;
    return {
        checks: entries.length,
        first: entries[0]?.start ?? null,
        last: entries.at(-1)?.start ?? null,
        phases,
        cpuSec: sum(all.map((p) => p.cpuSec)),
        agentCpuSec: sum(all.map((p) => p.agentCpuSec)),
        machineShare: machineShare(all),
        overlapped: entries.filter((e) => e.phases.some((p) => p.overlapMax > 0)).length,
        maxOverlap: Math.max(0, ...all.map((p) => p.overlapMax)),
        // weighted by each phase's time, so a long verify counts for more than a short setup
        meanOverlap: wallSec > 0 ? sum(all.map((p) => p.overlapMean * p.ms)) / 1000 / wallSec : 0,
        // the meter's own CPU as a share of one core over the checks' time
        meterShare: wallSec > 0 ? sum(entries.map((e) => e.meterCpuSec ?? 0)) / wallSec : 0,
    };
}

const pct = (x) => (x == null ? "-" : `${(x * 100).toFixed(1)}%`);
const gb = (b) => (b == null ? "-" : `${(b / GB).toFixed(1)}GB`);
const secs = (s) => `${Math.round(s)}s`;
const cpu = (s) => `${Math.round(s)}cpu-s`;

export function formatSummary(s) {
    if (s.checks === 0) return "no checks logged";
    const head = ["phase", "n", "time total", "median", "app cpu total", "median", "agents cpu", "app peak WS med", "max", "private med", "share of machine cpu", "free mem min"];
    const rows = s.phases.map((p) => [
        p.phase, String(p.n), secs(p.sec), secs(p.medianSec), cpu(p.cpuSec), cpu(p.medianCpuSec), cpu(p.agentCpuSec),
        gb(p.medianPeakWorkingSet), gb(p.maxPeakWorkingSet), gb(p.medianPeakPrivate), pct(p.machineShare), gb(p.minFreeMem),
    ]);
    const widths = head.map((h, i) => Math.max(h.length, ...rows.map((r) => r[i].length)));
    const line = (cells) => cells.map((c, i) => c.padEnd(widths[i])).join("  ").trimEnd();
    return [
        `${s.checks} checks, ${s.first} .. ${s.last}`,
        "",
        line(head),
        ...rows.map(line),
        "",
        `all phases: app ${cpu(s.cpuSec)}, agents ${cpu(s.agentCpuSec)} (polled), ${pct(s.machineShare)} of the machine's busy cpu while they ran`,
        `overlap: ${s.overlapped} of ${s.checks} checks ran beside another, at most ${s.maxOverlap} others at once, ${s.meanOverlap.toFixed(2)} others on average`,
        `meter: ${pct(s.meterShare)} of one core`,
    ].join("\n");
}

// the log's entries, oldest first; a line that does not parse (a stage killed mid-append) is counted, not fatal
export function readLog(path) {
    const entries = [];
    let bad = 0;
    for (const line of readFileSync(path, "utf8").split(/\r?\n/)) {
        if (!line.trim()) continue;
        try {
            entries.push(JSON.parse(line));
        } catch {
            bad++;
        }
    }
    return { entries, bad };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
    const path = process.argv[2] ?? join(scratchDir(SCRATCH.final), CHECKS_LOG);
    if (!existsSync(path)) {
        console.log(`no check log at ${path}`);
        process.exit(1);
    }
    const { entries, bad } = readLog(path);
    console.log(formatSummary(summarize(entries)));
    if (bad) console.log(`${bad} unreadable lines skipped`);
}
