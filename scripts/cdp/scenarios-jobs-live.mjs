// jobs-live: a 5-minute-cache worker's long and background Bash commands, swapped into Arc jobs as the Arc mod swaps
// them, run against the real wavesrv (docs/superpowers/plans/2026-12-17-mod-swaps-long-commands.md, task 5). The Final
// app's real claude would load the packaged mod, not this tree's, so it runs under --stub-claude (fixtures/stub-claude)
// and builds each command with the mod core's own swapForJob: the exact form the mod hands Claude's Bash tool, run by a
// real agent-started worker. The mod's tool.call wiring is covered by the core's tests and `task check:claudemod`.
//
// A stub agent starts a stub worker with `wsh agents start`, which gives it the 5-minute cache. What the worker ran and
// heard is read from its transcript, as Arc reads it. A start the gate refuses for CPU or memory is tried again until
// the step's deadline. Teardown closes the tabs, which stops any job still running.
//
// Steps, each after the one before it: worker, row, foreground, background. The row and foreground steps watch one
// command, `sleep 285`, which outlives the real 4m30s slice, so they last about 5 minutes by design.

import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { swapForJob } from "../../claude/arc-mod/hooks/jobs-core.ts";
import { focusAgent } from "./agent-page-fixtures.mjs";
import { builtWsh } from "./notes-wsh.mjs";
import { polishNap, waveService } from "./scenarios-shared.mjs";

const NAME = "jobs-live";
const PROJECT = "verify-jobs-live";
const PARENT_PROMPT = "Wait for instructions.";
const WORKER_READY = "Ready.";
const STARTED = "Worker started.";
const FOREGROUND_DONE = "Foreground done.";
const BACKGROUND_DONE = "Background started.";
// mirrors consult.ShortSessionCacheTTL, which an agent-started worker's launch sets
const SHORT_CACHE_TTL = "5m";

// the tool timeout a long command asks for, which the swap passes on to its job
const FOREGROUND_TIMEOUT_MS = 600_000;
const FOREGROUND_EXIT = 3;
// past one slice of wsh job run's wait (jobWaitSlice, 4m30s), well inside the job's timeout
const FOREGROUND = (marker) => `sleep 285; echo ${marker}; exit ${FOREGROUND_EXIT}`;
const BACKGROUND = (marker) => `sleep 20; echo ${marker}`;
const SLICE_MS = 270_000;
const STILL_RUNNING = 75;
// pkg/jobs shortIdLen: the id an end line names
const SHORT_ID = 8;

const POLL_MS = 500;
// one turn of a stand-in that runs no long command
const TURN_MS = 120_000;
// a start: room for a busy machine to free CPU or memory
const START_MS = 480_000;
const GATE_RETRY_MS = 10_000;
// "a few seconds in": past a row's first draw after its job starts
const NO_ROW_AT_MS = 5_000;
// the row shows once the slice ends; a poll and a draw later at most
const ROW_LATE_MS = 60_000;
// the clocks of the page's poll and the server's stamp agree to within a poll
const EARLY_SLACK_MS = 2_000;
// a background job's row shows at once
const ROW_AT_ONCE_MS = 5_000;
// the background command's 20 s, then its line's delivery
const END_LINE_MS = 90_000;
// a second line, had one been owed, would come within this
const STILL_ONE_MS = 20_000;
// the foreground command's 285 s, then the wait's last call
const FOREGROUND_MS = 285_000 + TURN_MS;
// longer than a row's entrance, so a picture does not catch one halfway
const SETTLE_MS = 900;

const GATE_REFUSED = /cpu is busy|memory is short/;
const SCRATCH_RM = { recursive: true, force: true, maxRetries: 20, retryDelay: 500 };

const slash = (path) => path.replace(/\\/g, "/");

const workerBrief = `You are a worker in a drill of Arc, with no real work to do. Run only what the messages say.
For now, answer with exactly \`${WORKER_READY}\` and end your turn.
`;

// a message to an agent: one command to run, then the words its answer holds
const runThis = (command, answer, timeoutMs) =>
  `Run this one command with your Bash tool, from this folder, exactly as written${timeoutMs ? `, with a timeout of ${timeoutMs} ms` : ""}:

\`\`\`bash
${command}
\`\`\`

When its output says to continue with a \`wsh job wait\`, run that wait the same way. Run nothing else. Then answer with exactly \`${answer}\` and end your turn.`;

// polls fn until it gives something truthy; null past ms
async function poll(fn, ms, every = POLL_MS) {
  for (const end = Date.now() + ms; ; await polishNap(every)) {
    const got = await fn();
    if (got) return got;
    if (Date.now() >= end) return null;
  }
}

// poll, with what was waited for in the error, and what was last seen when seen says it
async function need(what, fn, ms, seen = () => "") {
  const got = await poll(fn, ms);
  if (!got) throw new Error(`${what}: not within ${ms / 1000}s ${seen()}`.trim());
  return got;
}

// --- the store, as the app's own reads see it

const tabObj = (h, tabId) => waveService(h, "object", "GetObject", [`tab:${tabId}`]).catch(() => null);

async function blockOf(h, tabId) {
  const blockId = (await tabObj(h, tabId))?.blockids?.[0];
  return blockId ? waveService(h, "object", "GetObject", [`block:${blockId}`]).catch(() => null) : null;
}

async function workerOf(h, ctx) {
  const list = await h.rpc("workspacelist", null);
  const ids = list.find((w) => w.workspacedata.oid === ctx.workspaceId)?.workspacedata.tabids ?? [];
  for (const id of ids) {
    if ((await tabObj(h, id))?.meta?.["agent:parenttab"] === ctx.parent) return id;
  }
  return null;
}

const jobOf = async (h, ok) => ((await h.rpc("joblist", null)) ?? []).find(ok) ?? null;

// --- an agent's transcript

async function transcriptOf(h, tabId) {
  const path = (await blockOf(h, tabId))?.meta?.["agent:transcriptpath"];
  if (!path) return [];
  try {
    return readFileSync(path, "utf8")
      .split("\n")
      .filter(Boolean)
      .map((l) => JSON.parse(l));
  } catch {
    // not written yet, or its last line is being written now
    return [];
  }
}

const blocksOf = (rec) => (Array.isArray(rec.message?.content) ? rec.message.content : []);
const answerIn = (rec) =>
  rec.type === "assistant"
    ? blocksOf(rec)
        .filter((b) => b.type === "text")
        .map((b) => b.text)
        .join("\n")
    : "";
// a message the session was handed: a user record that is not a tool's result
const handedText = (rec) =>
  rec.type === "user" && !blocksOf(rec).some((b) => b.type === "tool_result")
    ? JSON.stringify(rec.message?.content ?? "")
    : "";

// the Bash calls of a turn, in order, each with its result
const callsIn = (turn) => {
  const results = new Map(
    turn
      .flatMap(blocksOf)
      .filter((b) => b.type === "tool_result")
      .map((b) => [b.tool_use_id, b])
  );
  return turn
    .flatMap(blocksOf)
    .filter((b) => b.type === "tool_use")
    .map((b) => {
      const r = results.get(b.id);
      return {
        command: b.input?.command,
        result: typeof r?.content === "string" ? r.content : JSON.stringify(r?.content),
        isError: !!r?.is_error,
      };
    });
};

// sends text to the agent's box, as its composer does, and returns where its turn starts in the transcript
async function send(h, tabId, text) {
  const from = (await transcriptOf(h, tabId)).length;
  await h.rpc("agentprompt", { blockid: (await blockOf(h, tabId)).oid, text, person: true });
  return from;
}

// the records of the turn from `from` through its answer, once that answer is written
const turnOf = (h, tabId, from, answer, ms) =>
  need(
    `the turn of ${tabId} answering "${answer}"`,
    async () => {
      const records = (await transcriptOf(h, tabId)).slice(from);
      const at = records.findIndex((r) => answerIn(r) === answer);
      return at < 0 ? null : records.slice(0, at + 1);
    },
    ms
  );

const tell = async (h, tabId, text, answer, ms = TURN_MS) => turnOf(h, tabId, await send(h, tabId, text), answer, ms);

// --- the starts the scenario makes itself

// launches the stub agent as the UI does, again while the gate refuses its start
async function startParent(h, ctx) {
  let refused = "";
  ctx.parent = await need(
    "the stub agent's start",
    async () => {
      const rtn = await h.rpc("launchagenttab", {
        workspaceid: ctx.workspaceId,
        tabname: PROJECT,
        tabmeta: { "session:agent": "claude", "session:project": PROJECT },
        blockmeta: {
          view: "term",
          controller: "cmd",
          cmd: "claude",
          "cmd:args": [PARENT_PROMPT],
          "agent:baseargs": [],
          "cmd:shell": false,
          "cmd:jwt": true,
          "cmd:cwd": ctx.root,
        },
        start: true,
      });
      ctx.tabIds.push(rtn.tabid);
      if (!rtn.starterror) return rtn.tabid;
      refused = rtn.starterror;
      if (!GATE_REFUSED.test(refused)) throw new Error(`the stub agent did not start: ${refused}`);
      await waveService(h, "workspace", "CloseTab", [ctx.workspaceId, rtn.tabid, false]);
      ctx.tabIds.pop();
      await polishNap(GATE_RETRY_MS);
      return null;
    },
    START_MS,
    () => refused
  );
  await need(
    "the stub agent's first answer",
    async () => (await transcriptOf(h, ctx.parent)).some((r) => answerIn(r) !== ""),
    TURN_MS
  );
}

// has the stub agent start its worker, again while the gate refuses
async function startWorker(h, ctx) {
  let said = "";
  ctx.worker = await need(
    "the worker's start",
    async () => {
      const turn = await tell(h, ctx.parent, runThis(`wsh agents start --file "${ctx.brief}"`, STARTED), STARTED);
      const worker = await workerOf(h, ctx);
      if (worker) return worker;
      said = callsIn(turn)
        .map((c) => c.result)
        .join("\n");
      if (!GATE_REFUSED.test(said)) throw new Error(`the worker did not start: ${said}`);
      await polishNap(GATE_RETRY_MS);
      return null;
    },
    START_MS,
    () => said
  );
  ctx.tabIds.push(ctx.worker);
  await need(
    "the worker's first answer",
    async () => (await transcriptOf(h, ctx.worker)).some((r) => answerIn(r) === WORKER_READY),
    TURN_MS
  );
}

// --- the page

// the job's row in the Agent tree: the agent it sits under, or null when it has none
const rowUnder = (h, oid) =>
  h.ev(`(() => {
        const row = document.querySelector('[data-agent-tree] [data-job-row=${JSON.stringify(oid)}]');
        return row == null ? null : row.closest("[data-tree-row]")?.getAttribute("data-job-under") ?? "";
    })()`);

// --- the path. Each step returns what to record; a throw fails it.

const PATH = [
  {
    key: "worker",
    name: "worker: a stub agent starts a stub worker with wsh agents start, which runs with the 5-minute cache",
    async run(h, ctx) {
      await startParent(h, ctx);
      await startWorker(h, ctx);
      const tab = await tabObj(h, ctx.worker);
      const env = (await blockOf(h, ctx.worker))?.meta?.["cmd:env"] ?? {};
      await focusAgent(h, ctx.worker);
      return {
        ok: tab.meta["agent:parenttab"] === ctx.parent && env.CLAUDE_CODE_PROMPT_CACHE_TTL === SHORT_CACHE_TTL,
        detail: { parent: ctx.parent, worker: ctx.worker, env },
      };
    },
  },
  {
    key: "row",
    name: "jobs-live: a waited-on job's row appears under its worker only after the first slice",
    async run(h, ctx) {
      ctx.fgMarker = `fg-${ctx.stamp}`;
      ctx.fgSwap = swapForJob({ command: FOREGROUND(ctx.fgMarker), timeout: FOREGROUND_TIMEOUT_MS }, ctx.wsh);
      if (ctx.fgSwap?.timeout !== FOREGROUND_TIMEOUT_MS) throw new Error(`not swapped: ${JSON.stringify(ctx.fgSwap)}`);
      ctx.fgFrom = await send(h, ctx.worker, runThis(ctx.fgSwap.command, FOREGROUND_DONE, FOREGROUND_TIMEOUT_MS));
      const job = await need(
        "the foreground job",
        () => jobOf(h, (j) => j.tabid === ctx.worker && j.command.includes(ctx.fgMarker)),
        TURN_MS
      );
      ctx.fgJob = job.oid;
      await focusAgent(h, ctx.worker);
      // the first draw at which the row showed, against the job's own start
      let firstAt = null;
      const early = await poll(async () => {
        if ((await rowUnder(h, job.oid)) != null) firstAt ??= Date.now();
        return Date.now() - job.startedts >= NO_ROW_AT_MS;
      }, NO_ROW_AT_MS + TURN_MS);
      const shownEarly = firstAt != null;
      const under = await need(
        "the job's row in the Agent tree",
        async () => {
          const got = await rowUnder(h, job.oid);
          if (got != null) firstAt ??= Date.now();
          return got;
        },
        SLICE_MS + ROW_LATE_MS
      );
      const after = firstAt - job.startedts;
      return {
        ok: !!early && !shownEarly && under === ctx.worker && after >= SLICE_MS - EARLY_SLACK_MS,
        detail: { job: job.oid, owned: job.owned, shownEarly, under, worker: ctx.worker, shownAfterMs: after },
      };
    },
  },
  {
    key: "foreground",
    name: "jobs-live: a swapped foreground command past one slice returns its real output and exit code",
    async run(h, ctx) {
      const turn = await turnOf(h, ctx.worker, ctx.fgFrom, FOREGROUND_DONE, FOREGROUND_MS);
      const calls = callsIn(turn);
      const [first, wait] = calls;
      const waitCommand = `wsh job wait ${ctx.fgJob}`;
      const ok =
        calls.length === 2 &&
        first.command === ctx.fgSwap.command &&
        first.isError &&
        first.result.startsWith(`Exit code ${STILL_RUNNING}\n`) &&
        first.result.includes(`\`${waitCommand}\``) &&
        !first.result.includes(ctx.fgMarker) &&
        wait.command === waitCommand &&
        wait.isError &&
        wait.result.startsWith(`Exit code ${FOREGROUND_EXIT}\n`) &&
        wait.result.includes(ctx.fgMarker);
      return { ok, detail: calls };
    },
  },
  {
    key: "background",
    name: "jobs-live: a swapped background command shows its row at once and wakes its worker with one end line",
    async run(h, ctx) {
      const marker = `bg-${ctx.stamp}`;
      const swap = swapForJob({ command: BACKGROUND(marker), run_in_background: true }, ctx.wsh);
      if (swap?.run_in_background !== false) throw new Error(`not swapped: ${JSON.stringify(swap)}`);
      const turn = await tell(h, ctx.worker, runThis(swap.command, BACKGROUND_DONE), BACKGROUND_DONE);
      const calls = callsIn(turn);
      const oid = calls[0]?.result.match(/job (\S+) started in the background/)?.[1];
      if (!oid) throw new Error(`no job id in ${JSON.stringify(calls)}`);
      await focusAgent(h, ctx.worker);
      const under = await poll(() => rowUnder(h, oid), ROW_AT_ONCE_MS);
      const endLine = `job ${oid.slice(0, SHORT_ID)} exited 0`;
      const lines = async () => (await transcriptOf(h, ctx.worker)).filter((r) => handedText(r).includes(endLine));
      const woke = await poll(async () => (await lines()).length > 0, END_LINE_MS);
      await polishNap(STILL_ONE_MS);
      const heard = await lines();
      return {
        ok:
          calls.length === 1 &&
          calls[0].command === swap.command &&
          !calls[0].isError &&
          under === ctx.worker &&
          !!woke &&
          heard.length === 1 &&
          handedText(heard[0]).includes(marker),
        detail: { job: oid, call: calls[0], under, heard: heard.map(handedText) },
      };
    },
  },
];

const scenario = {
  name: NAME,
  surface: "agent",
  async arrange(h) {
    const root = mkdtempSync(join(tmpdir(), "verify-jobs-live-"));
    const ctx = {
      root,
      brief: slash(join(root, "brief.md")),
      stamp: Date.now().toString(36),
      tabIds: [],
      wsh: builtWsh(),
    };
    try {
      writeFileSync(ctx.brief, workerBrief);
      const bootTab = String(await h.ev("window.TabRpcClient.routeId")).replace(/^tab:/, "");
      const list = await h.rpc("workspacelist", null);
      const ws = list.find((w) => (w.workspacedata?.tabids ?? []).includes(bootTab)) ?? list[0];
      ctx.workspaceId = ws.workspacedata.oid;
    } catch (e) {
      ctx.error = String(e?.message ?? e);
    }
    return ctx;
  },
  async assert(h, ctx) {
    const steps = [];
    let stopped = ctx.error ? `arrange failed: ${ctx.error}` : "";
    for (const [i, step] of PATH.entries()) {
      if (stopped) {
        steps.push({ step: step.name, ok: false, detail: stopped });
        continue;
      }
      let got;
      try {
        got = await step.run(h, ctx);
      } catch (e) {
        got = { ok: false, detail: String(e?.message ?? e) };
      }
      await polishNap(SETTLE_MS);
      await h.shot(`cdp-shots/${NAME}-${i + 1}-${step.key}.png`, { step: i });
      steps.push({
        step: step.name,
        ok: got.ok,
        detail: typeof got.detail === "string" ? got.detail : JSON.stringify(got.detail),
      });
      if (!got.ok) stopped = `not reached: "${step.key}" failed`;
    }
    return steps;
  },
  async teardown(h, ctx) {
    const failed = [];
    const worker = ctx.parent && !ctx.tabIds.includes(ctx.worker) ? await workerOf(h, ctx).catch(() => null) : null;
    // the worker first: closing its tab stops any job it still runs
    for (const tabId of [worker, ...[...ctx.tabIds].reverse()].filter(Boolean)) {
      try {
        await waveService(h, "workspace", "CloseTab", [ctx.workspaceId, tabId, false]);
      } catch (e) {
        failed.push(`close tab ${tabId}: ${e?.message ?? e}`);
      }
    }
    // the agents' processes ran in it, and windows frees a folder only once they have exited
    try {
      rmSync(ctx.root, SCRATCH_RM);
    } catch (e) {
      failed.push(`remove the scratch folder: ${e?.message ?? e}`);
    }
    if (failed.length > 0) throw new Error(failed.join("; "));
  },
};

export const JOBS_LIVE_SCENARIOS = [scenario];
