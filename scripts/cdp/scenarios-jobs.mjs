// Job scenarios: the jobs agents start with `wsh job start` (pkg/jobs), as rows in the Agent tree (`jobs`, Task 6 of
// docs/superpowers/plans/2026-12-11-background-jobs.md) and on their chunk in the Initiative tab (`jobs-initiative`,
// Task 7). `jobs` also draws the agent's `wsh job start` call as its job's row in its transcript, a stop of the
// transcript's cursor on the Agent surface and in the Cockpit zoom, from a fixture transcript that names a real job (Task
// 4 of docs/superpowers/plans/2026-12-16-keep-place-and-keys.md). The roster is fixture agents backed by real tabs with
// no controller and no session, so Arc cannot resume them: a line routed to one is held unread on its row (Task 3's
// routing), as the kill and exit steps expect. The jobs are real, started through JobStartCommand from the fixture
// tabs' blocks, so the backend runs, kills and routes them; the steps read the rows they make.
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import {
    agentPage,
    assistantText,
    closeTabs,
    focusAgent,
    makeTab,
    restoreRoster,
    setRoster,
    toolResult,
    toolUse,
    userText,
    writeTranscript,
} from "./agent-page-fixtures.mjs";
import { polishNap, polishWaitFor, waveService } from "./scenarios-shared.mjs";

const NAME = "jobs";
const SHOT = (n, what) => `cdp-shots/${NAME}-${n}-${what}.png`;
const WAIT_MS = 15_000;
const SETTLE_POLL_MS = 250;
const TEARDOWN_WAIT_MS = 15_000;
const PROJECT = "verify-jobs";
const COUNTED_TOTAL = 60;
// a job runs far longer than the scenario, so only the scenario's kill or teardown ends it
const LONG = "for i in $(seq 1 900); do echo tick $i; sleep 1; done";
const COUNTED = `for i in $(seq 1 ${COUNTED_TOTAL}); do echo "step $i of ${COUNTED_TOTAL}"; sleep 1; done`;
const EXIT_CODE = 3;
const EXITS = `echo checking the fixture; sleep 1; echo fixture failure; exit ${EXIT_CODE}`;
// its output differs from its command, so a peek that shows the output has read the file
const SUCCEEDS = "echo checked $((6 * 7)); sleep 1";
const SUCCEEDS_OUTPUT = "checked 42";

// P is a top-level agent with three workers, W (running), S (stopped between turns) and O (whose own jobs, `wsh job run`,
// stop with its tab), and T a second top-level agent
const AGENTS = {
    p: { name: "jobs parent" },
    w: { name: "jobs worker", parent: "p" },
    s: { name: "jobs parked worker", parent: "p", stopped: true },
    o: { name: "jobs owning worker", parent: "p" },
    t: { name: "jobs solo" },
};
const KEYS_OPEN = Object.keys(AGENTS);
// past a row's first draw after its job starts, so a job with no row has had the time to show one
const NO_ROW_MS = 4_000;

const LIB = `
    const flat = (el) => (el?.textContent ?? "").replace(/\\s+/g, " ").trim();
    const row = (oid) => document.querySelector('[data-agent-tree] [data-job-row="' + oid + '"]');
    const wrap = (oid) => row(oid)?.closest("[data-tree-row]") ?? null;
    // the tree row right above the job's: its agent's own row, or another job of that agent
    const above = (oid) => {
        let prev = wrap(oid)?.previousElementSibling;
        while (prev && prev.getAttribute("data-tree-row") === "job") prev = prev.previousElementSibling;
        return prev?.querySelector("[data-tree-agent]")?.getAttribute("data-tree-agent") ?? null;
    };
    const read = (oid) => {
        const r = row(oid);
        if (!r) return null;
        return {
            state: r.getAttribute("data-job-state"),
            under: wrap(oid)?.getAttribute("data-job-under"),
            above: above(oid),
            lastline: flat(r.querySelector("[data-job-lastline]")),
            elapsed: flat(r.querySelector("[data-job-elapsed]")),
            bar: r.querySelector("[data-job-bar]") != null,
            done: flat(r.querySelector("[data-job-done]")),
            eta: flat(r.querySelector("[data-job-eta]")),
            line: flat(r.querySelector("[data-job-line]")),
            unread: r.querySelector("[data-job-unread]") != null,
            kill: r.querySelector("[data-job-kill]") != null,
            dismiss: r.querySelector("[data-job-dismiss]") != null,
        };
    };
`;
// the transcript's job row: P's session started a job, after a start that failed
const SURF = `document.querySelector("[data-cockpit-surface-wrap]")`;
const COCKPIT = `document.querySelector("[data-cockpit-surface]")`;
const ZOOM_CENTER = "[data-cockpit-zoom-center]";
const KEY_GAP_MS = 120;
// past a peek's mount and a re-render or two, to see it stay
const STAY_MS = 600;
const FAILED_START = "wsh job start --total 9 -- ";
const FAILED_TITLE = "Start the bench without its command";
const KEYS = {
    j: { key: "j", code: "KeyJ" },
    k: { key: "k", code: "KeyK" },
    down: { key: "ArrowDown", code: "ArrowDown" },
    up: { key: "ArrowUp", code: "ArrowUp" },
    enter: { key: "Enter", code: "Enter" },
    esc: { key: "Escape", code: "Escape" },
};

// keys on a non-editable host (the surface wrapper, or the Cockpit surface), focused first, so the transcript holds the
// keyboard; dispatched from page JS, since CDP key events need page focus the WebView often lacks
const pressOn = (h, host, keys) =>
    agentPage(
        h,
        `const el = ${host};
        if (el == null) return false;
        for (const k of ${JSON.stringify(keys.map((k) => KEYS[k]))}) {
            el.focus();
            el.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...k }));
            await nap(${KEY_GAP_MS});
        }
        return true;`
    );

// the job's row in the transcript under root: its state, whether the cursor sits on it and its peek is its own, with the
// peeks open for the job and the cursor ticks drawn under root
const ROW = (root, oid) => `(() => {
    const root = ${root};
    const card = root?.querySelector('[data-transcript-job=${JSON.stringify(oid)}]') ?? null;
    const row = card?.querySelector("[data-job-row]") ?? null;
    const peeks = [...document.querySelectorAll('[data-shell-task-peek=${JSON.stringify(oid)}]')];
    return {
        row: row != null,
        state: row?.getAttribute("data-job-state") ?? null,
        cursorOn: card?.closest("[data-transcript-cursor]") != null,
        ticks: root?.querySelectorAll("[data-transcript-cursor]").length ?? -1,
        open: row?.hasAttribute("data-job-open") ?? false,
        peeks: peeks.length,
        peekState: peeks[0]?.querySelector("[data-shell-task-state]")?.textContent ?? null,
        peekText: (peeks[0]?.textContent ?? "").slice(0, 400),
        // the peek sits whole inside the window, beside or under its row
        fits: (() => {
            const r = peeks[0]?.getBoundingClientRect();
            return r != null && r.left >= 0 && r.right <= innerWidth && r.top >= 0 && r.bottom <= innerHeight;
        })(),
        cards: root?.querySelectorAll("[data-transcript-job]").length ?? -1,
    };
})()`;
const readRow = (h, root, oid) => h.ev(ROW(root, oid));
const rowUntil = async (h, root, oid, test, ms = WAIT_MS) => {
    const end = Date.now() + ms;
    let last = await readRow(h, root, oid);
    while (!test(last) && Date.now() < end) {
        await polishNap(SETTLE_POLL_MS);
        last = await readRow(h, root, oid);
    }
    return { ok: test(last), ...last };
};

const focusOf = (h) => agentPage(h, `return globalStore.get(agentsModel().focusIdAtom) ?? null;`);
const zoomOf = (h) =>
    agentPage(h, `return globalStore.get((await mod("app/view/agents/cockpitsessionstore.ts")).cockpitZoomAtom) ?? null;`);
const setZoom = (h, id) =>
    agentPage(
        h,
        `globalStore.set((await mod("app/view/agents/cockpitsessionstore.ts")).cockpitZoomAtom, ${JSON.stringify(id)});
        return true;`
    );

// P's session: a start that failed, then one that started the job
function writeJobTranscript(ctx, oid, outputPath) {
    const t = Date.now() - 60_000;
    const iso = (ms) => new Date(ms).toISOString();
    return writeTranscript(ctx.dir, `jobs-p-${oid.slice(0, 8)}`, [
        userText("Bench the parser in the background.", { ts: iso(t) }),
        toolUse("toolu_jobs_failed", "Bash", { command: FAILED_START, description: FAILED_TITLE }, { ts: iso(t + 1_000) }),
        toolResult("toolu_jobs_failed", "Error: Exit code 1\nno command after --", { ts: iso(t + 2_000), isError: true }),
        assistantText("The start needs its command; starting it again.", { ts: iso(t + 3_000) }),
        toolUse("toolu_jobs_start", "Bash", { command: `wsh job start -- ${LONG}`, description: "Start the bench as a job" }, { ts: iso(t + 4_000) }),
        toolResult("toolu_jobs_start", `job ${oid} started\noutput: ${outputPath}\n`, { ts: iso(t + 5_000) }),
    ]);
}

// which status colour the row's end line is drawn in, as the theme computes it
const readTone = (h, oid) =>
    h.ev(`(() => {
        ${LIB}
        const ink = (token) => {
            const probe = document.createElement("div");
            probe.style.color = "var(" + token + ")";
            document.body.appendChild(probe);
            const color = getComputedStyle(probe).color;
            probe.remove();
            return color;
        };
        const line = row(${JSON.stringify(oid)})?.querySelector("[data-job-line]");
        const color = line ? getComputedStyle(line).color : null;
        return { color, success: color === ink("--color-success"), warning: color === ink("--color-warning") };
    })()`);

const readJob = (h, oid) => h.ev(`(() => { ${LIB} return read(${JSON.stringify(oid)}); })()`);
const waitJob = (h, oid, cond, ms = WAIT_MS) =>
    polishWaitFor(h, `(() => { ${LIB} const j = read(${JSON.stringify(oid)}); return ${cond}; })()`, ms);
const clickIn = (h, oid, sel) =>
    h.ev(`(() => {
        ${LIB}
        const el = ${sel ? `row(${JSON.stringify(oid)})?.querySelector(${JSON.stringify(sel)})` : `row(${JSON.stringify(oid)})`};
        if (!el) return false;
        el.click();
        return true;
    })()`);

const rosterOf = (ctx, keys) =>
    keys.map((k) => {
        const a = AGENTS[k];
        return {
            id: ctx.tabs[k].tabId,
            name: a.name,
            project: PROJECT,
            task: a.name,
            state: "idle",
            idleSince: ctx.t0,
            agent: "claude",
            model: "opus",
            blockId: ctx.tabs[k].blockId,
            ...(a.parent ? { parentTabId: ctx.tabs[a.parent].tabId } : {}),
            ...(a.stopped ? { stopped: true } : {}),
        };
    });

async function startJob(h, ctx, key, command, extra = {}) {
    const rtn = await h.rpc("jobstart", { blockid: ctx.tabs[key].blockId, cwd: ctx.dir, command, ...extra });
    ctx.jobIds.push(rtn.jobid);
    return rtn.jobid;
}

// a tab closed as the user closes it, and its agent gone from the roster with it
async function closeAgent(h, ctx, key) {
    const { tabId } = ctx.tabs[key];
    await waveService(h, "workspace", "CloseTab", [ctx.workspaceId, tabId, false]);
    ctx.tabIds = ctx.tabIds.filter((id) => id !== tabId);
    ctx.open = ctx.open.filter((k) => k !== key);
    await setRoster(h, rosterOf(ctx, ctx.open));
}

export const jobsScenario = {
    name: NAME,
    surface: "agent",
    async arrange(h) {
        const ctx = { tabIds: [], jobIds: [], tabs: {}, dir: mkdtempSync(join(tmpdir(), "verify-jobs-")), t0: Date.now() };
        // a throw past this point still returns ctx, so teardown removes whatever was already made
        try {
            await h.goto("agent");
            for (const key of KEYS_OPEN) {
                const parent = AGENTS[key].parent;
                ctx.tabs[key] = await makeTab(h, ctx, {
                    label: `verify-jobs-${key}`,
                    blockMeta: { view: "term", controller: null },
                    tabMeta: parent ? { "agent:parenttab": ctx.tabs[parent].tabId } : {},
                });
            }
            ctx.open = [...KEYS_OPEN];
            await setRoster(h, rosterOf(ctx, ctx.open));
            await focusAgent(h, ctx.tabs.p.tabId);
            const shown = await polishWaitFor(
                h,
                `document.querySelector('[data-agent-tree] [data-tree-agent="${ctx.tabs.s.tabId}"]') != null`,
                WAIT_MS
            );
            if (!shown) throw new Error("the fixture agents never showed in the Agent tree");
        } catch (e) {
            ctx.arrangeError = String(e?.message ?? e);
        }
        return ctx;
    },
    async assert(h, ctx) {
        const steps = [];
        const rec = (step, ok, detail) => steps.push({ step, ok, detail: typeof detail === "string" ? detail : JSON.stringify(detail) });
        if (ctx.arrangeError != null) {
            rec(`${NAME}: arrange`, false, ctx.arrangeError);
            return steps;
        }
        // one throwing step is one FAIL, not the end of the run
        const step = async (name, fn) => {
            try {
                const [ok, detail] = await fn();
                rec(name, ok, detail);
            } catch (err) {
                rec(name, false, `threw: ${err?.message ?? err}`);
            }
        };
        const P = ctx.tabs.p.tabId;

        await step("jobs: a counted job shows under its agent with its newest line, elapsed, a done/total bar and an ETA", async () => {
            ctx.counted = await startJob(h, ctx, "p", COUNTED, { total: COUNTED_TOTAL, count: "step" });
            const met = await waitJob(h, ctx.counted, `j != null && j.bar && j.eta !== "" && j.lastline.startsWith("step ")`);
            const j = await readJob(h, ctx.counted);
            await h.shot(SHOT(1, "counted-row"));
            const ok =
                met &&
                j.state === "running" &&
                j.under === P &&
                j.above === P &&
                new RegExp(`^\\d+/${COUNTED_TOTAL}$`).test(j.done) &&
                /left$/.test(j.eta) &&
                j.elapsed !== "";
            return [ok, j];
        });

        await step("jobs: a click opens the job's output peek, reading its output file", async () => {
            await clickIn(h, ctx.counted);
            const sel = `document.querySelector('[data-shell-task-peek="${ctx.counted}"]')`;
            const met = await polishWaitFor(h, `(${sel}?.textContent ?? "").includes("step 1 of ${COUNTED_TOTAL}")`, WAIT_MS);
            const state = await h.ev(`(${sel}?.querySelector("[data-shell-task-state]")?.textContent ?? null)`);
            await h.shot(SHOT(2, "peek"));
            await clickIn(h, ctx.counted);
            const closed = await polishWaitFor(h, `${sel} == null`, WAIT_MS);
            return [met && state === "running" && closed, { met, state, closed }];
        });

        await step("jobs: the agent's jobs chip folds its running job's row away and unfolds it back", async () => {
            const chip = (label) =>
                `document.querySelector('[data-agent-tree] [data-tree-agent="${P}"] button[aria-label="${label}"]')`;
            const folded = await h.ev(`(() => { const b = ${chip("Hide jobs")}; b?.click(); return b != null; })()`);
            const hidden = folded && (await waitJob(h, ctx.counted, `j == null`));
            await h.shot(SHOT(2, "jobs-folded"));
            const unfolded = await h.ev(`(() => { const b = ${chip("Show jobs")}; b?.click(); return b != null; })()`);
            const back = unfolded && (await waitJob(h, ctx.counted, `j != null && j.under === ${JSON.stringify(P)}`));
            return [hidden && back, { folded, hidden, unfolded, back }];
        });

        await step("jobs: a kill from the row leaves it with the held unread line, and dismiss removes it", async () => {
            const clicked = await clickIn(h, ctx.counted, "[data-job-kill]");
            const held = await waitJob(h, ctx.counted, `j != null && j.state === "held" && j.unread && j.line.includes("killed from its row")`);
            const j = await readJob(h, ctx.counted);
            await h.shot(SHOT(3, "killed-unread"));
            const id = ctx.counted.slice(0, 8);
            await clickIn(h, ctx.counted, "[data-job-dismiss]");
            const gone = await waitJob(h, ctx.counted, `j == null`);
            await h.shot(SHOT(3, "dismissed"));
            return [clicked && held && j.line.startsWith(`job ${id} killed from its row after`) && j.under === P && gone, { clicked, held, j, gone }];
        });

        const O = ctx.tabs.o.tabId;
        await step("jobs: a worker's own background job shows at once under its worker with its newest line, elapsed and, with a total, its bar", async () => {
            ctx.ownedJob = await startJob(h, ctx, "o", COUNTED, { owned: true, total: COUNTED_TOTAL, count: "step" });
            const met = await waitJob(h, ctx.ownedJob, `j != null && j.bar && j.lastline.startsWith("step ")`);
            const j = await readJob(h, ctx.ownedJob);
            await h.shot(SHOT(14, "owned-row"));
            const ok = met && j.state === "running" && j.under === O && j.above === O && j.elapsed !== "" && j.kill;
            return [ok, { met, j }];
        });

        await step("jobs: a worker's attached job has no row while its first wait runs", async () => {
            ctx.attachedJob = await startJob(h, ctx, "o", LONG, { owned: true, attach: true });
            await polishNap(NO_ROW_MS);
            const listed = ((await h.rpc("joblist", null)) ?? []).find((j) => j.oid === ctx.attachedJob);
            const j = await readJob(h, ctx.attachedJob);
            // the background job beside it still shows, so the tree drew in the meantime
            const other = await readJob(h, ctx.ownedJob);
            await h.shot(SHOT(15, "attached-no-row"));
            const ok = listed != null && !listed.end && listed.attached === true && j == null && other?.under === O;
            return [ok, { listed: listed != null, end: listed?.end, attached: listed?.attached, j, otherUnder: other?.under }];
        });

        await step("jobs: a worker's own job stops with its tab, and no row is left for it", async () => {
            await closeAgent(h, ctx, "o");
            const owned = [ctx.ownedJob, ctx.attachedJob];
            const stopped = await (async () => {
                for (const end = Date.now() + WAIT_MS; Date.now() < end; await polishNap(SETTLE_POLL_MS)) {
                    const recs = await Promise.all(owned.map((oid) => waveService(h, "object", "GetObject", [`job:${oid}`])));
                    if (recs.every((r) => r?.end === "stopped")) return recs.map((r) => r.linestate);
                }
                return null;
            })();
            const agentGone = await polishWaitFor(h, `document.querySelector('[data-agent-tree] [data-tree-agent="${O}"]') == null`, WAIT_MS);
            // a row that moved to the parent, or an unread one, would show by now
            await polishNap(NO_ROW_MS);
            const rows = await Promise.all(owned.map((oid) => readJob(h, oid)));
            await h.shot(SHOT(16, "owned-stopped"));
            const ok = stopped != null && agentGone && rows.every((r) => r == null);
            return [ok, { stopped, agentGone, rows }];
        });

        await step("jobs: a worker's tab closed with its job running, the row shows under the parent", async () => {
            ctx.workerJob = await startJob(h, ctx, "w", LONG);
            const W = ctx.tabs.w.tabId;
            const before = await waitJob(h, ctx.workerJob, `j != null && j.under === ${JSON.stringify(W)} && j.lastline.startsWith("tick")`);
            await h.shot(SHOT(4, "under-worker"));
            await closeAgent(h, ctx, "w");
            const moved = await waitJob(h, ctx.workerJob, `j != null && j.under === ${JSON.stringify(P)} && j.above === ${JSON.stringify(P)}`);
            const j = await readJob(h, ctx.workerJob);
            await h.shot(SHOT(4, "under-parent"));
            return [before && moved && j.state === "running", { before, moved, j }];
        });

        await step("jobs: a top-level agent's tab closed with its job running, the row shows at the top level", async () => {
            ctx.soloJob = await startJob(h, ctx, "t", LONG);
            const T = ctx.tabs.t.tabId;
            const before = await waitJob(h, ctx.soloJob, `j != null && j.under === ${JSON.stringify(T)}`);
            await closeAgent(h, ctx, "t");
            const moved = await waitJob(h, ctx.soloJob, `j != null && j.under === "" && j.above == null`);
            const j = await readJob(h, ctx.soloJob);
            await h.shot(SHOT(5, "top-level"));
            return [before && moved && j.state === "running", { before, moved, j }];
        });

        await step("jobs: a stopped worker with its job running shows as parked on it", async () => {
            ctx.parkedJob = await startJob(h, ctx, "s", LONG);
            const S = ctx.tabs.s.tabId;
            const sel = `document.querySelector('[data-tree-agent="${S}"] [data-tree-parked]')`;
            const met = await polishWaitFor(h, `${sel}?.getAttribute("data-tree-parked") === ${JSON.stringify(ctx.parkedJob)}`, WAIT_MS);
            const word = await h.ev(`(${sel}?.textContent ?? null)`);
            const j = await readJob(h, ctx.parkedJob);
            await h.shot(SHOT(6, "parked"));
            return [met && word === "parked" && j?.under === S, { met, word, j }];
        });

        await step("jobs: a job that exited on its own keeps its row with its unread line, and dismiss removes it", async () => {
            ctx.exitJob = await startJob(h, ctx, "p", EXITS);
            const id = ctx.exitJob.slice(0, 8);
            const held = await waitJob(h, ctx.exitJob, `j != null && j.state === "held" && j.unread`);
            const j = await readJob(h, ctx.exitJob);
            await h.shot(SHOT(7, "exited-unread"));
            await clickIn(h, ctx.exitJob, "[data-job-dismiss]");
            const gone = await waitJob(h, ctx.exitJob, `j == null`);
            await h.shot(SHOT(7, "dismissed"));
            const ok = held && j.line.startsWith(`job ${id} exited ${EXIT_CODE} after`) && j.dismiss && gone;
            return [ok, { held, j, gone }];
        });

        await step("jobs: an ended job's peek does not say its output is live", async () => {
            ctx.okJob = await startJob(h, ctx, "p", SUCCEEDS);
            const held = await waitJob(h, ctx.okJob, `j != null && j.state === "held" && j.unread`);
            await clickIn(h, ctx.okJob);
            const sel = `document.querySelector('[data-shell-task-peek="${ctx.okJob}"]')`;
            const read = await polishWaitFor(h, `(${sel}?.textContent ?? "").includes(${JSON.stringify(SUCCEEDS_OUTPUT)})`, WAIT_MS);
            const text = await h.ev(`(${sel}?.textContent ?? null)`);
            await h.shot(SHOT(12, "succeeded-peek"));
            await clickIn(h, ctx.okJob);
            const closed = await polishWaitFor(h, `${sel} == null`, WAIT_MS);
            return [held && read && text != null && !text.includes("live") && closed, { held, read, text, closed }];
        });

        await step("jobs: the unread end line of a job that exited 0 reads in the success tone, and a cut-off job's stays warning", async () => {
            const exited = await readTone(h, ctx.okJob);
            await h.shot(SHOT(13, "succeeded-row"));
            // a scenario cannot restart wavesrv, so the row is sent the record a restart's cutoff would have written
            // (pkg/jobs/boot.go), which leaves the exit code at 0 as this job's is
            const job = await waveService(h, "object", "GetObject", [`job:${ctx.okJob}`]);
            const line = `job ${ctx.okJob.slice(0, 8)} cut off by an Arc restart after 1s: ${SUCCEEDS}`;
            await h.rpc("eventpublish", {
                event: "job:update",
                data: { ...job, otype: "job", version: job.version + 1, end: "cutoff", line },
            });
            const redrawn = await waitJob(h, ctx.okJob, `j != null && j.line.includes("cut off by an Arc restart")`);
            const cutoff = await readTone(h, ctx.okJob);
            await h.shot(SHOT(13, "cutoff-row"));
            await clickIn(h, ctx.okJob, "[data-job-dismiss]");
            const gone = await waitJob(h, ctx.okJob, `j == null`);
            return [exited.success && redrawn && cutoff.warning && gone, { exited, redrawn, cutoff, gone }];
        });

        await step("jobs: an agent's `wsh job start` reads as its job's row in its transcript, after a failed start drawn as its plain step", async () => {
            ctx.rowJob = await startJob(h, ctx, "p", LONG);
            const out = ((await h.rpc("joblist", null)) ?? []).find((j) => j.oid === ctx.rowJob)?.outputpath;
            const path = writeJobTranscript(ctx, ctx.rowJob, out);
            const roster = rosterOf(ctx, ctx.open).map((a) =>
                a.id === P ? { ...a, state: "working", activeMs: 60_000, transcriptPath: path } : a
            );
            await setRoster(h, roster);
            await agentPage(
                h,
                `const R = await mod("app/view/agents/renderedmode.ts");
                globalStore.set(R.viewModeAtom(${JSON.stringify(P)}), "rendered");
                return true;`
            );
            await focusAgent(h, P);
            const r = await rowUntil(h, SURF, ctx.rowJob, (v) => v.row && v.state === "running");
            const failed = await h.ev(`(() => {
                const v = ${SURF}?.querySelector("[data-rendered-view]");
                const heads = [...(v?.querySelectorAll("[data-transcript-stop] [data-step-head]") ?? [])];
                return heads.some((e) => (e.textContent ?? "").includes(${JSON.stringify(FAILED_TITLE)}));
            })()`);
            await h.shot(SHOT(8, "transcript-row"));
            return [r.ok && r.cards === 1 && failed, { ...r, failed }];
        });

        await step("jobs: j/k stop on the transcript's job row; Enter opens its output once, a second Enter or Esc closes it, and nothing moves under it", async () => {
            await pressOn(h, SURF, ["k", "j"]);
            const on = await rowUntil(h, SURF, ctx.rowJob, (v) => v.cursorOn && v.ticks === 1);
            await pressOn(h, SURF, ["enter"]);
            const opened = await rowUntil(h, SURF, ctx.rowJob, (v) => v.open && v.peeks === 1 && v.fits && v.peekText.includes("tick"));
            await h.shot(SHOT(9, "transcript-peek"));
            await pressOn(h, SURF, ["j", "k", "down", "up"]);
            await polishNap(STAY_MS);
            const held = await readRow(h, SURF, ctx.rowJob);
            const focus = await focusOf(h);
            await pressOn(h, SURF, ["enter"]);
            const closed = await rowUntil(h, SURF, ctx.rowJob, (v) => v.peeks === 0 && v.cursorOn);
            await pressOn(h, SURF, ["enter"]);
            const again = await rowUntil(h, SURF, ctx.rowJob, (v) => v.peeks === 1);
            await pressOn(h, SURF, ["esc"]);
            const escaped = await rowUntil(h, SURF, ctx.rowJob, (v) => v.peeks === 0);
            const stayed = (await focusOf(h)) === P && (await h.ev(`document.querySelector("[data-cockpit-surface-wrap]")?.checkVisibility() ?? false`));
            const ok =
                on.ok &&
                opened.ok &&
                held.peeks === 1 &&
                held.ticks === 0 &&
                focus === P &&
                closed.ok &&
                again.ok &&
                escaped.ok &&
                stayed;
            return [ok, { on, opened, held, focus, closed, again, escaped, stayed }];
        });

        await step("jobs: zoomed on the agent, Enter on its job row shows exactly one peek, in the Cockpit, and it stays; j/k leave the zoom and Esc closes it", async () => {
            await agentPage(h, `globalStore.set(agentsModel().surfaceAtom, "cockpit"); return true;`);
            await setZoom(h, P);
            const zoom = `document.querySelector("${ZOOM_CENTER}")`;
            const shown = await rowUntil(h, zoom, ctx.rowJob, (v) => v.row && v.cursorOn);
            await pressOn(h, COCKPIT, ["enter"]);
            const opened = await rowUntil(h, zoom, ctx.rowJob, (v) => v.open && v.peeks === 1 && v.fits);
            await polishNap(STAY_MS);
            const stays = await readRow(h, zoom, ctx.rowJob);
            const agentRowOpen = (await readRow(h, SURF, ctx.rowJob)).open;
            await h.shot(SHOT(10, "zoom-peek"));
            await pressOn(h, COCKPIT, ["j", "k"]);
            const zoomAfterKeys = await zoomOf(h);
            const held = await readRow(h, zoom, ctx.rowJob);
            await pressOn(h, COCKPIT, ["esc"]);
            const closed = await rowUntil(h, zoom, ctx.rowJob, (v) => v.peeks === 0);
            const zoomAfterEsc = await zoomOf(h);
            await setZoom(h, null);
            await focusAgent(h, P);
            const ok =
                shown.ok &&
                opened.ok &&
                stays.open &&
                stays.peeks === 1 &&
                !agentRowOpen &&
                zoomAfterKeys === P &&
                held.peeks === 1 &&
                held.ticks === 0 &&
                closed.ok &&
                zoomAfterEsc === P;
            return [ok, { shown, opened, stays, agentRowOpen, zoomAfterKeys, held, closed, zoomAfterEsc }];
        });

        await step("jobs: a peek being read stays open as its job ends and leaves the store; the row reads ended and Enter opens its output", async () => {
            const back = await rowUntil(h, SURF, ctx.rowJob, (v) => v.row && v.cursorOn);
            await pressOn(h, SURF, ["enter"]);
            const opened = await rowUntil(h, SURF, ctx.rowJob, (v) => v.peeks === 1);
            await h.rpc("jobkill", { jobid: ctx.rowJob });
            const killed = await rowUntil(h, SURF, ctx.rowJob, (v) => v.state === "held");
            await h.rpc("jobdismiss", { jobid: ctx.rowJob });
            const ended = await rowUntil(h, SURF, ctx.rowJob, (v) => v.state === "ended" && v.peekState === "ended");
            await h.shot(SHOT(11, "ended-peek"));
            await pressOn(h, SURF, ["esc"]);
            const closed = await rowUntil(h, SURF, ctx.rowJob, (v) => v.peeks === 0);
            await pressOn(h, SURF, ["enter"]);
            const reopened = await rowUntil(h, SURF, ctx.rowJob, (v) => v.peeks === 1 && v.peekText.includes("tick"));
            await pressOn(h, SURF, ["esc"]);
            const ok = back.ok && opened.ok && killed.ok && killed.peeks === 1 && ended.ok && ended.peeks === 1 && closed.ok && reopened.ok;
            return [ok, { back, opened, killed, ended, closed, reopened }];
        });

        return steps;
    },
    async teardown(h, ctx) {
        const step = async (what, fn) => {
            try {
                await fn();
            } catch (err) {
                console.error(`${NAME} teardown: ${what} failed: ${err?.message ?? err}`);
            }
        };
        // every job the scenario started ends and its line is read, so no row outlives the scenario
        await step("kill and dismiss the jobs", async () => {
            const ours = new Set(ctx.jobIds);
            for (const end = Date.now() + TEARDOWN_WAIT_MS; ; ) {
                const left = ((await h.rpc("joblist", null)) ?? []).filter((j) => ours.has(j.oid));
                if (left.length === 0) break;
                if (Date.now() > end) throw new Error(`jobs still listed: ${left.map((j) => `${j.oid} ${j.end || "running"} ${j.linestate ?? ""}`).join(", ")}`);
                for (const j of left) {
                    if (!j.end) await h.rpc("jobkill", { jobid: j.oid }).catch(() => {});
                    else await h.rpc("jobdismiss", { jobid: j.oid }).catch(() => {});
                }
                await new Promise((r) => setTimeout(r, SETTLE_POLL_MS));
            }
        });
        await step("restore the roster", () => restoreRoster(h));
        await step("drop the focus", () => agentPage(h, `globalStore.set(agentsModel().focusIdAtom, undefined); return true;`));
        await step("close the tabs", () => closeTabs(h, ctx));
        await step("remove the temp dir", () => rmSync(ctx.dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
        await step("go home", () => h.goto("cockpit"));
    },
};

// `jobs-initiative`: a chunk job on its chunk's row in the workspace pane's Initiative tab, whatever happens to the tab
// that started it. The initiative is real (EffortCreateCommand), made autonomous by writing its vault file: paused, with
// a fixture tab as its conductor. Never started or set to auto, so no real conductor launches, the conductor loop never
// restarts the fixture tab, and the kill's line stays owed rather than waking a conductor.
const CHUNK_NAME = "jobs-initiative";
const CHUNK_SHOT = (n, what) => `cdp-shots/${CHUNK_NAME}-${n}-${what}.png`;
const CHUNK_TITLE = "verify jobs-initiative: bench the parser";
const CHUNK_LABELS = ["Sketch the parser", "Bench the parser", "Wire the results"];
// the chunk the job works (1-based), and the one beside it that must not show it
const JOB_CHUNK = 2;
const OTHER_CHUNK = 1;
const CHUNK_VIEWPORT = { width: 1600, height: 950, deviceScaleFactor: 1, mobile: false };
const WORKSPACE = `aside[aria-label="Workspace"]`;
// the conductor's tick (each minute) sends a deleted initiative's owed line down the plain chain, with a margin
const LINE_ROUTE_WAIT_MS = 75_000;

// mirrors wconfig.resolveVaultRoot
async function vaultRoot(h) {
    const settings = (await h.rpc("getfullconfig", null))?.settings ?? {};
    const configured = settings["memory:vaultpath"] || settings["jarvis:vaultpath"];
    return configured ? configured.replace(/^~(?=$|[\\/])/, homedir()) : join(homedir(), ".waveterm", "vault");
}

// effortstore re-reads a record whose file changed, so the next read sees the autonomy written here
async function makeAutonomous(h, effortId, autonomy) {
    const file = join(await vaultRoot(h), "efforts", `${effortId}.json`);
    const rec = JSON.parse(readFileSync(file, "utf8"));
    writeFileSync(file, JSON.stringify({ ...rec, autonomy }, null, 2));
}

const CHUNK_LIB = `
    const flat = (el) => (el?.textContent ?? "").replace(/\\s+/g, " ").trim();
    const body = (eid) => document.querySelector('${WORKSPACE} [data-workspace-initiative="' + eid + '"]');
    const chunkRow = (eid, n) => body(eid)?.querySelector('[data-workspace-initiative-chunk="' + n + '"]') ?? null;
    const onChunk = (eid, n, oid) => chunkRow(eid, n)?.querySelector('[data-chunk-jobs] [data-job-row="' + oid + '"]') ?? null;
    const read = (eid, n, oid) => {
        const r = onChunk(eid, n, oid);
        if (!r) return null;
        return {
            state: r.getAttribute("data-job-state"),
            lastline: flat(r.querySelector("[data-job-lastline]")),
            elapsed: flat(r.querySelector("[data-job-elapsed]")),
            bar: r.querySelector("[data-job-bar]") != null,
            done: flat(r.querySelector("[data-job-done]")),
            eta: flat(r.querySelector("[data-job-eta]")),
            kill: r.querySelector("[data-job-kill]") != null,
        };
    };
`;
const chunkEv = (h, ctx, body) => h.ev(`(() => { ${CHUNK_LIB} const E = ${JSON.stringify(ctx.effortId)}; ${body} })()`);
const waitChunkJob = (h, ctx, n, oid, cond) =>
    polishWaitFor(h, `(() => { ${CHUNK_LIB} const j = read(${JSON.stringify(ctx.effortId)}, ${n}, ${JSON.stringify(oid)}); return ${cond}; })()`, WAIT_MS);

// the Initiative tab open in the conductor's pane; opened again while a conductor's first-focus seeding moves the pane
async function showInitiative(h, ctx) {
    const open = `const W = await mod("app/view/agents/workspacestore.ts");
        W.openWorkspaceTab(${JSON.stringify(ctx.tabs.c.tabId)}, { kind: "initiative", effortId: ${JSON.stringify(ctx.effortId)} });
        return true;`;
    for (const end = Date.now() + WAIT_MS; Date.now() < end; ) {
        await agentPage(h, open);
        if (await polishWaitFor(h, `document.querySelector('${WORKSPACE} [data-workspace-initiative="${ctx.effortId}"] [data-workspace-initiative-chunk]') != null`, 1_000)) {
            return true;
        }
    }
    return false;
}

export const jobsInitiativeScenario = {
    name: CHUNK_NAME,
    surface: "agent",
    async arrange(h) {
        const ctx = { tabIds: [], jobIds: [], tabs: {}, dir: mkdtempSync(join(tmpdir(), "verify-jobs-initiative-")), t0: Date.now() };
        // a throw past this point still returns ctx, so teardown removes whatever was already made
        try {
            await h.cdp("Emulation.setDeviceMetricsOverride", CHUNK_VIEWPORT);
            const effort = await h.rpc("effortcreate", { title: CHUNK_TITLE, project: PROJECT, chunks: CHUNK_LABELS.map((label) => ({ label })) });
            ctx.effortId = effort.effortoid;
            await h.rpc("effortmutate", {
                effortoid: ctx.effortId,
                author: "you",
                ops: [{ op: "setChunkStatus", chunk: CHUNK_LABELS[JOB_CHUNK - 1], status: "active" }],
            });
            await h.goto("agent");
            // C is the initiative's conductor, W its worker that starts the chunk job
            ctx.tabs.c = await makeTab(h, ctx, { label: `${CHUNK_NAME}-c`, blockMeta: { view: "term", controller: null } });
            ctx.tabs.w = await makeTab(h, ctx, {
                label: `${CHUNK_NAME}-w`,
                blockMeta: { view: "term", controller: null },
                tabMeta: { "agent:parenttab": ctx.tabs.c.tabId },
            });
            await makeAutonomous(h, ctx.effortId, {
                state: "paused",
                pausedfrom: "auto",
                conductor: `tab:${ctx.tabs.c.tabId}`,
                workspace: ctx.workspaceId,
            });
            const roster = (keys) =>
                keys.map((k) => ({
                    id: ctx.tabs[k].tabId,
                    name: `${CHUNK_NAME} ${k === "c" ? "conductor" : "worker"}`,
                    project: PROJECT,
                    task: CHUNK_TITLE,
                    state: "idle",
                    idleSince: ctx.t0,
                    agent: "claude",
                    model: "opus",
                    blockId: ctx.tabs[k].blockId,
                    ...(k === "w" ? { parentTabId: ctx.tabs.c.tabId } : {}),
                }));
            ctx.roster = roster;
            await setRoster(h, roster(["c", "w"]));
            await focusAgent(h, ctx.tabs.c.tabId);
            if (!(await showInitiative(h, ctx))) throw new Error("the Initiative tab never drew its chunks in the conductor's pane");
        } catch (e) {
            ctx.arrangeError = String(e?.message ?? e);
        }
        return ctx;
    },
    async assert(h, ctx) {
        const steps = [];
        const rec = (step, ok, detail) => steps.push({ step, ok, detail: typeof detail === "string" ? detail : JSON.stringify(detail) });
        if (ctx.arrangeError != null) {
            rec(`${CHUNK_NAME}: arrange`, false, ctx.arrangeError);
            return steps;
        }
        // one throwing step is one FAIL, not the end of the run
        const step = async (name, fn) => {
            try {
                const [ok, detail] = await fn();
                rec(name, ok, detail);
            } catch (err) {
                rec(name, false, `threw: ${err?.message ?? err}`);
            }
        };
        const oid = () => JSON.stringify(ctx.job);

        await step("jobs-initiative: a chunk job shows on its chunk's row with its newest line, elapsed, a bar and an ETA, and on no other chunk", async () => {
            const rtn = await h.rpc("jobstart", {
                blockid: ctx.tabs.w.blockId,
                cwd: ctx.dir,
                command: COUNTED,
                effortoid: ctx.effortId,
                chunk: CHUNK_LABELS[JOB_CHUNK - 1],
                total: COUNTED_TOTAL,
                count: "step",
            });
            ctx.job = rtn.jobid;
            ctx.jobIds.push(ctx.job);
            const met = await waitChunkJob(h, ctx, JOB_CHUNK, ctx.job, `j != null && j.bar && j.eta !== "" && j.lastline.startsWith("step ")`);
            const f = await chunkEv(
                h,
                ctx,
                `return {
                    j: read(E, ${JOB_CHUNK}, ${oid()}),
                    elsewhere: [...(body(E)?.querySelectorAll('[data-job-row="' + ${oid()} + '"]') ?? [])].filter((r) => r.closest('[data-workspace-initiative-chunk="${JOB_CHUNK}"]') == null).length,
                    otherJobs: chunkRow(E, ${OTHER_CHUNK})?.querySelectorAll("[data-job-row]").length ?? -1,
                };`
            );
            await h.shot(CHUNK_SHOT(1, "on-chunk"));
            const ok =
                met &&
                f.j.state === "running" &&
                new RegExp(`^\\d+/${COUNTED_TOTAL}$`).test(f.j.done) &&
                /left$/.test(f.j.eta) &&
                f.j.elapsed !== "" &&
                f.j.kill &&
                f.elsewhere === 0 &&
                f.otherJobs === 0;
            return [ok, f];
        });

        await step("jobs-initiative: a click on the chunk's job opens one output peek, though its tree row also shows", async () => {
            const sel = `document.querySelectorAll('[data-shell-task-peek="' + ${oid()} + '"]')`;
            const inTree = await h.ev(`document.querySelector('[data-agent-tree] [data-job-row="' + ${oid()} + '"]') != null`);
            await chunkEv(h, ctx, `onChunk(E, ${JOB_CHUNK}, ${oid()})?.click(); return true;`);
            const met = await polishWaitFor(h, `${sel}.length === 1 && (${sel}[0].textContent ?? "").includes("step 1 of ${COUNTED_TOTAL}")`, WAIT_MS);
            await polishNap(SETTLE_POLL_MS);
            const count = await h.ev(`${sel}.length`);
            await h.shot(CHUNK_SHOT(2, "peek"));
            await chunkEv(h, ctx, `onChunk(E, ${JOB_CHUNK}, ${oid()})?.click(); return true;`);
            const closed = await polishWaitFor(h, `${sel}.length === 0`, WAIT_MS);
            return [inTree && met && count === 1 && closed, { inTree, met, count, closed }];
        });

        await step("jobs-initiative: with its starting tab closed, the job still shows on its chunk, running", async () => {
            await waveService(h, "workspace", "CloseTab", [ctx.workspaceId, ctx.tabs.w.tabId, false]);
            ctx.tabIds = ctx.tabIds.filter((id) => id !== ctx.tabs.w.tabId);
            await setRoster(h, ctx.roster(["c"]));
            const gone = await polishWaitFor(h, `document.querySelector('[data-agent-tree] [data-tree-agent="${ctx.tabs.w.tabId}"]') == null`, WAIT_MS);
            const met = await waitChunkJob(h, ctx, JOB_CHUNK, ctx.job, `j != null && j.state === "running" && j.lastline.startsWith("step ")`);
            const j = await chunkEv(h, ctx, `return read(E, ${JOB_CHUNK}, ${oid()});`);
            await h.shot(CHUNK_SHOT(3, "starter-closed"));
            return [gone && met, { gone, met, j }];
        });

        await step("jobs-initiative: a kill from the chunk's row ends the job, and the row leaves the chunk", async () => {
            const clicked = await chunkEv(h, ctx, `const k = onChunk(E, ${JOB_CHUNK}, ${oid()})?.querySelector("[data-job-kill]"); if (!k) return false; k.click(); return true;`);
            const left = await waitChunkJob(h, ctx, JOB_CHUNK, ctx.job, `j == null`);
            const job = await waveService(h, "object", "GetObject", [`job:${ctx.job}`]);
            await h.shot(CHUNK_SHOT(4, "killed"));
            const ok = clicked && left && job?.end === "killed" && /killed from its row/.test(job?.line ?? "");
            return [ok, { clicked, left, end: job?.end, linestate: job?.linestate, line: (job?.line ?? "").split("\n", 1)[0] }];
        });

        return steps;
    },
    async teardown(h, ctx) {
        const step = async (what, fn) => {
            try {
                await fn();
            } catch (err) {
                console.error(`${CHUNK_NAME} teardown: ${what} failed: ${err?.message ?? err}`);
            }
        };
        const ours = new Set(ctx.jobIds);
        const listed = async () => ((await h.rpc("joblist", null)) ?? []).filter((j) => ours.has(j.oid));
        await step("kill the jobs", async () => {
            for (const j of await listed()) {
                if (!j.end) await h.rpc("jobkill", { jobid: j.oid }).catch(() => {});
            }
        });
        // deleting an autonomous initiative closes its conductor's tab, so the fixture tabs close first
        await step("restore the roster", () => restoreRoster(h));
        await step("drop the focus", () => agentPage(h, `globalStore.set(agentsModel().focusIdAtom, undefined); return true;`));
        await step("close the tabs", () => closeTabs(h, ctx));
        // a killed chunk job's line stays owed while its initiative is paused, and Dismiss takes only a held or notified
        // line. Deleting the initiative sends it down the plain chain at the conductor's next tick, where it lands held
        // or notified and is dismissed, so no row outlives the scenario
        await step("delete the initiative", () => (ctx.effortId ? h.rpc("effortdelete", { effortoid: ctx.effortId }) : null));
        await step("dismiss the jobs' lines", async () => {
            for (const end = Date.now() + LINE_ROUTE_WAIT_MS; ; ) {
                const left = [];
                for (const oid of ours) {
                    const j = await waveService(h, "object", "GetObject", [`job:${oid}`]).catch(() => null);
                    if (j == null) continue;
                    if (!j.end) await h.rpc("jobkill", { jobid: oid }).catch(() => {});
                    else if (j.linestate === "held" || j.linestate === "notified") await h.rpc("jobdismiss", { jobid: oid }).catch(() => {});
                    if (!j.end || j.linestate !== "delivered") left.push(`${oid} ${j.end || "running"} ${j.linestate ?? ""}`);
                }
                if (left.length === 0) break;
                if (Date.now() > end) throw new Error(`jobs not settled: ${left.join(", ")}`);
                await polishNap(SETTLE_POLL_MS);
            }
        });
        await step("remove the temp dir", () => rmSync(ctx.dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
        await step("clear the viewport", () => h.cdp("Emulation.clearDeviceMetricsOverride", {}));
        await step("go home", () => h.goto("cockpit"));
    },
};
