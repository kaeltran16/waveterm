// Single source of fake cockpit rosters. Consumed by both gen-cockpit-fixtures.mjs (FE mock)
// and inject-live-agents.mjs (live pipeline). Each scenario is (now) => record[], or (now) => { agents, efforts, runs,
// dags } when it binds initiatives to conductors; records are AgentVM-shaped
// (frontend/app/view/agents/agentsviewmodel.ts), efforts EffortSummary-shaped, runs and dags Run and TaskGroup
// WaveObjs. Kept in sync via validate.mjs.

// Narration helpers (ported from mockagents.ts). No `now` dependency, so module-level consts.
const detectorNarration = [
    { kind: "message", text: "Validated the committed #39 entropy detector against PROD M0001." },
    { kind: "action", verb: "ran", target: "go test ./pkg/detect/...", outcome: "ok" },
    { kind: "action", verb: "edited", target: "entropy_detector.go", outcome: "ok" },
    { kind: "message", text: "Both PROD-groundable now; #40 DNS-tunneling is the highest net-new value." },
];

const waveNarration = [
    { kind: "user", text: "fix the windows packaging backend gotcha and verify the packaged app boots" },
    { kind: "message", text: "Starting with the asarUnpack mapping — the packaged wavesrv wasn't being found at runtime." },
    { kind: "action", verb: "read", target: "electron-builder.config.cjs" },
    { kind: "action", verb: "read", target: "Taskfile.yml" },
    { kind: "message", text: "Found it: dist/bin/** is unpacked, but an orphaned wavesrv from a prior build was shadowing the fresh one." },
    { kind: "action", verb: "ran", target: "rm -rf dist/bin", outcome: "ok" },
    { kind: "action", verb: "ran", target: "task build:backend", outcome: "ok" },
    { kind: "action", verb: "ran", target: "task package", outcome: "ok" },
    { kind: "message", text: "Package built. Pre-seeding the winCodeSign cache to dodge the symlink-privilege failure." },
    { kind: "action", verb: "ran", target: "pwsh ./scripts/seed-wincodesign.ps1", outcome: "ok" },
    { kind: "action", verb: "ran", target: "task package", outcome: "ok" },
    { kind: "message", text: "Signed build produced. Launching the packaged app to confirm the backend handshakes." },
    { kind: "action", verb: "ran", target: "./dist/win-unpacked/Wave.exe", outcome: "ok" },
    { kind: "action", verb: "read", target: "wavesrv.log" },
    { kind: "message", text: "Backend came up clean — websocket bound, domain socket connected, no orphan process." },
    { kind: "action", verb: "ran", target: "go test ./pkg/...", outcome: "fail" },
    { kind: "message", text: "One flaky reaper test failed; re-running to confirm it's the known race, not a regression." },
    { kind: "action", verb: "ran", target: "go test ./pkg/wcore/ -run Reaper -count=3", outcome: "ok" },
    { kind: "message", text: "Confirmed flaky — passes on retry. Packaging fix is solid; writing up the gotcha now." },
];

const graphifyNarration = [
    { kind: "message", text: "Clustering 1031 nodes into communities." },
    { kind: "action", verb: "ran", target: "louvain pass", outcome: "ok" },
];

const scribeNarration = [
    { kind: "message", text: "Drafted release notes for 0.14.5." },
    { kind: "action", verb: "wrote", target: "CHANGELOG.md", outcome: "ok" },
    { kind: "message", text: "Done — ready for your review." },
];

function mixed(now) {
    return [
        {
            id: "mock-ask-1",
            name: "siem-detector",
            project: "siem-platform",
            task: "Entropy detector for SIEM-1662",
            state: "asking",
            model: "opus",
            blockedMs: 180_000,
            blockId: "mock-blk-1",
            usage: {
                contextpct: 84,
                contextmax: 200000,
                costusd: 4.2,
                fivehourpct: 62,
                fivehourreset: Math.floor(now / 1000) + 7860,
                weekpct: 34,
                weekreset: Math.floor(now / 1000) + 342000,
            },
            previousInfo: detectorNarration,
            ask: {
                askId: "a1",
                oref: "block:mock-blk-1",
                questions: [
                    {
                        header: "NEXT TRACK",
                        question: "Which track should I take next on SIEM-1662?",
                        options: [
                            {
                                label: "finalize #39 + build #40 (Recommended)",
                                description: "validate committed #39, extend the skeleton to #40 DNS-tunneling",
                            },
                            { label: "Prep the SOC batch", description: "assemble #18/#23/#39/#40 into one ask" },
                            { label: "Consolidate & commit", description: "close catalog drift, commit doc work" },
                        ],
                    },
                ],
            },
        },
        {
            id: "mock-ask-2",
            name: "loom",
            project: "waveterm",
            task: "Refactor duplicate-session race",
            state: "asking",
            model: "sonnet",
            blockedMs: 240_000,
            blockId: "mock-blk-2",
            previousInfo: [{ kind: "message", text: "Found the race in the session reaper. Need scope before merge." }],
            ask: {
                askId: "a2",
                oref: "block:mock-blk-2",
                questions: [
                    {
                        header: "PRE-MERGE",
                        question: "Which checks should I run before merging? (pick any)",
                        multiSelect: true,
                        options: [
                            { label: "unit" },
                            { label: "integration" },
                            { label: "lint" },
                            { label: "typecheck" },
                        ],
                    },
                ],
            },
        },
        {
            id: "mock-ask-3",
            name: "obsidian",
            project: "vault",
            task: "Vault sync conflict",
            state: "asking",
            model: "haiku",
            blockedMs: 90_000,
            blockId: "mock-blk-3",
            ask: {
                askId: "a3",
                oref: "block:mock-blk-3",
                questions: [
                    {
                        question: "Keep local or remote version of the daily note?",
                        options: [{ label: "Keep local" }, { label: "Keep remote" }],
                    },
                ],
            },
        },
        {
            id: "mock-ask-multi",
            name: "planner",
            project: "waveterm",
            task: "Plan the v0.15 release cut",
            state: "asking",
            model: "opus",
            blockedMs: 60_000,
            blockId: "mock-blk-8",
            previousInfo: [
                { kind: "message", text: "Scoped the v0.15 cut. A few decisions before I draft the plan." },
                { kind: "action", verb: "read", target: "CHANGELOG.md" },
                { kind: "action", verb: "read", target: "package.json" },
            ],
            ask: {
                askId: "a-multi",
                oref: "block:mock-blk-8",
                questions: [
                    {
                        header: "VERSION",
                        question: "What version number should this release be?",
                        options: [
                            { label: "0.15.0 (Recommended)", description: "minor bump — new Agents tab + tabbed asks" },
                            { label: "0.14.6", description: "treat it as a patch" },
                            { label: "1.0.0", description: "call it stable" },
                        ],
                    },
                    {
                        header: "INCLUDE",
                        question: "Which in-flight features make the cut? (pick any)",
                        multiSelect: true,
                        options: [{ label: "Agents tab" }, { label: "Resizable narration" }, { label: "Tabbed asks" }, { label: "Usage bridge" }],
                    },
                    {
                        header: "CHANNEL",
                        question: "Which release channel?",
                        options: [{ label: "Stable" }, { label: "Beta" }],
                    },
                ],
            },
        },
        {
            id: "mock-ask-two",
            name: "migrator",
            project: "waveterm",
            task: "Migrate config store to v2 schema",
            state: "asking",
            model: "sonnet",
            blockedMs: 30_000,
            blockId: "mock-blk-10",
            previousInfo: [
                { kind: "message", text: "Schema v2 migration is ready. Two calls before I run it." },
                { kind: "action", verb: "read", target: "pkg/wconfig/schema.go" },
                { kind: "action", verb: "ran", target: "go test ./pkg/wconfig/...", outcome: "ok" },
            ],
            ask: {
                askId: "a-two",
                oref: "block:mock-blk-10",
                questions: [
                    {
                        header: "BACKUP",
                        question: "Back up the existing config before migrating?",
                        options: [
                            { label: "Yes, snapshot first (Recommended)", description: "copy config dir to a timestamped backup" },
                            { label: "No, migrate in place", description: "faster, but no rollback" },
                        ],
                    },
                    {
                        header: "ON CONFLICT",
                        question: "If a key can't be mapped, what should I do?",
                        options: [{ label: "Keep old value" }, { label: "Use v2 default" }, { label: "Abort migration" }],
                    },
                ],
            },
        },
        {
            id: "mock-ask-noopts",
            name: "detector",
            project: "siem-platform",
            task: "Check scenario implementation status",
            state: "asking",
            model: "sonnet",
            blockedMs: 45_000,
            blockId: "mock-blk-9",
            replySuggestions: ["Yes, implement them", "No, leave stubbed", "Show me the stubs first"],
            previousInfo: [
                { kind: "message", text: "Checked all 12 scenarios; 9 are implemented and passing." },
                { kind: "action", verb: "ran", target: "go test ./pkg/scenario/...", outcome: "ok" },
                { kind: "message", text: "3 scenarios are still stubbed. I'm blocked at the prompt waiting for direction on whether to implement them now." },
            ],
        },
        {
            id: "mock-work-1",
            name: "waveterm",
            project: "waveterm",
            task: "Windows packaging fix",
            state: "working",
            model: "sonnet",
            activeMs: 120_000,
            blockId: "mock-blk-4",
            usage: { contextpct: 71, contextmax: 200000, costusd: 2.1 },
            previousInfo: waveNarration,
        },
        {
            id: "mock-work-2",
            name: "graphify",
            project: "graphify",
            task: "Cluster communities",
            state: "working",
            model: "haiku",
            activeMs: 45_000,
            blockId: "mock-blk-5",
            previousInfo: graphifyNarration,
        },
        {
            id: "mock-idle-1",
            name: "scribe",
            project: "docs",
            task: "Draft release notes",
            state: "idle",
            model: "opus",
            activeMs: 300_000,
            idleSince: now - 30_000, // within the 5m grace -> renders as a panel with a Dismiss button
            blockId: "mock-blk-6",
            usage: { contextpct: 61, contextmax: 200000, costusd: 1.8 },
            previousInfo: scribeNarration,
        },
        {
            id: "mock-idle-2",
            name: "janitor",
            project: "waveterm",
            task: "",
            state: "idle",
            activity: "stopped without asking",
            idleSince: now - 600_000, // past grace -> collapsed Idle section
            blockId: "mock-blk-7",
        },
    ];
}

function allAsking(now) {
    const base = (id, name, project, question, options) => ({
        id,
        name,
        task: question,
        state: "asking",
        model: "sonnet",
        blockedMs: 60_000,
        blockId: `fake-blk-${id}`,
        previousInfo: [{ kind: "message", text: `Working in ${project}; need a decision.` }],
        ask: { askId: id, oref: `block:fake-blk-${id}`, questions: [{ question, options }] },
    });
    return [
        base("aa-1", "siem", "siem-platform", "Which detector to build next?", [
            { label: "DNS tunneling (Recommended)", description: "highest net-new value" },
            { label: "Beaconing" },
            { label: "Lateral movement" },
        ]),
        base("aa-2", "loom", "waveterm", "Run the full suite before merge?", [{ label: "Yes" }, { label: "No, unit only" }]),
        base("aa-3", "obsidian", "vault", "Keep local or remote note?", [{ label: "Local" }, { label: "Remote" }]),
        base("aa-4", "planner", "release", "Cut 0.15 now?", [{ label: "Cut now" }, { label: "Wait for tabbed asks" }]),
        base("aa-5", "migrator", "config", "Back up before migrating?", [{ label: "Snapshot first" }, { label: "In place" }]),
    ];
}

function heavy(now) {
    const states = ["working", "working", "asking", "idle"];
    const projects = ["waveterm", "siem-platform", "vault"];
    return Array.from({ length: 12 }, (_, i) => {
        const state = states[i % states.length];
        const id = `heavy-${i}`;
        const project = projects[i % projects.length];
        const rec = {
            id,
            name: `agent-${i}`,
            task: `Task ${i} in ${project}`,
            state,
            model: ["opus", "sonnet", "haiku"][i % 3],
            blockId: `fake-blk-${id}`,
            previousInfo: Array.from({ length: 6 }, (_, k) =>
                k % 2 === 0
                    ? { kind: "message", text: `Step ${k} of task ${i}: reasoning about the change.` }
                    : { kind: "action", verb: "ran", target: `go test ./pkg/x${k}/...`, outcome: k % 4 === 1 ? "fail" : "ok" }
            ),
        };
        if (state === "working") {
            rec.activeMs = 30_000 + i * 5_000;
        } else if (state === "idle") {
            rec.idleSince = now - (i + 1) * 60_000;
        } else {
            rec.blockedMs = 45_000;
            rec.ask = { askId: id, oref: `block:fake-blk-${id}`, questions: [{ question: `Proceed with task ${i}?`, options: [{ label: "Yes" }, { label: "No" }] }] };
        }
        return rec;
    });
}

function empty() {
    return [];
}

// three conductors of autonomous initiatives: working, paused by you, and at the doubling check-in. Each effort's
// autonomy.conductor names its agent's tab, which is how the cockpit binds a session to an initiative.
// The working one has a live run, three landed runs and an agent it started; the paused one a run with no lead yet;
// a user's own run and agent sit beside them.
function conductors(now) {
    const MIN = 60_000;
    const say = (text) => ({ kind: "message", text });
    const ran = (target) => ({ kind: "action", verb: "ran", target, outcome: "ok" });
    const agent = (id, previousInfo) => ({
        id,
        name: "waveterm",
        project: "waveterm",
        task: "",
        state: "working",
        agent: "claude",
        model: "opus",
        activeMs: 2 * MIN,
        blockId: `${id}-blk`,
        transcriptPath: `C:\\arc-verify-conductors\\${id}.jsonl`,
        previousInfo,
    });
    const effort = (oid, title, over, autonomy) => ({
        oref: `effort:${oid}`,
        title,
        project: "waveterm",
        status: "active",
        updatedts: now - MIN,
        ...over,
        autonomy: { harness: "claude", landing: "branch", handoffts: now - 90 * MIN, ...autonomy },
    });
    const agents = [
        agent("cond-work", [
            say("Run 8e1f landed on the branch."),
            ran("wsh runs show 8e1f"),
            say("Final on the branch failed twice on the lane merge flake, so it blocks the done line. I added it as a chunk."),
            ran("wsh effort chunk add"),
            say("It goes to a one-task run once 77a0 lands: both touch the merge code."),
        ]),
        agent("cond-paused", [
            say("Took in the attention cards: Hub needs them before the check-in can show."),
            ran("wsh effort chunk add"),
            say("Run 3b90 landed on the branch. Next is the lane merge flake."),
        ]),
        agent("cond-checkin", [
            say("Run 3c41 landed: Restart a stopped conductor."),
            ran("wsh runs show 3c41"),
            say("The kickoff planned 12 chunks; with the flake and the attention cards the plan is now 24."),
        ]),
    ];
    const efforts = [
        effort(
            "7c1f0a2e-4b3d-4c5e-8f60-71829a3b4c01",
            "Conductor mode",
            { done: 5, total: 14, activechunk: "Pause gate on run and worker starts" },
            { state: "auto", conductor: "tab:cond-work", baseline: 12 }
        ),
        effort(
            "7c1f0a2e-4b3d-4c5e-8f60-71829a3b4c02",
            "Initiative attention cards",
            { done: 3, total: 8, activechunk: "Lane merge flake" },
            { state: "paused", conductor: "tab:cond-paused", pausedfrom: "auto", pausedts: now - 18 * MIN, baseline: 6 }
        ),
        effort(
            "7c1f0a2e-4b3d-4c5e-8f60-71829a3b4c03",
            "Autonomous initiatives",
            { done: 9, total: 24, activechunk: "Restart a stopped conductor" },
            { state: "checkin", conductor: "tab:cond-checkin", baseline: 12, checkints: now - 4 * MIN }
        ),
    ];
    const { runs, dags, tabs } = conductorRuns(now, efforts, (id) => agents.find((a) => a.id === id).transcriptPath, agent);
    return { agents: [...agents, ...tabs], efforts, runs, dags };
}

// the runs the conductors started, and a user's own run beside them: Run and TaskGroup WaveObjs for the object store,
// and the roster tabs that work them. A conductor's run is autonomous with an effortref naming its initiative, and its
// conductoreffort is how the Agent tree nests it under the conductor. Ids are uuid-shaped: an oref's oid must parse as one.
function conductorRuns(now, efforts, transcriptOf, agent) {
    const MIN = 60_000;
    const CHANNEL = "c0d0c4a0-1a2b-4c3d-8e4f-5a6b7c8d9e00";
    const uuid = (n) => `c0d0a${String(n).padStart(3, "0")}-1a2b-4c3d-8e4f-5a6b7c8d9e00`;
    const effortOid = (conductor) => efforts.find((e) => e.autonomy.conductor === `tab:${conductor}`).oref.slice("effort:".length);
    const runs = [];
    const dags = [];
    const tabs = [];
    let seq = 0;
    const run = (title, over) => {
        const oid = uuid(++seq);
        const r = {
            otype: "run",
            oid,
            id: oid,
            version: 1,
            goal: title,
            title,
            mode: "orchestrator",
            workspaceid: "",
            projectpath: "C:\\code\\waveterm",
            phases: [],
            channeloid: CHANNEL,
            status: "running",
            createdts: now - 40 * MIN,
            ...over,
        };
        runs.push(r);
        return r;
    };
    const tab = (id, name, task, over) => {
        tabs.push({ ...agent(id, []), name, task, ...over });
    };
    // lead is the run's lead tab, if it has one in the roster; a task with a worker gets a child run and a worker tab
    const orchestrated = ({ title, conductor, dagStatus = "running", lead, tasks, ...over }) => {
        const lr = run(title, {
            ...(conductor
                ? {
                      autonomous: true,
                      conductoreffort: effortOid(conductor),
                      effortref: { effortoid: effortOid(conductor), chunklabel: title },
                      origintranscript: transcriptOf(conductor),
                  }
                : {}),
            ...over,
        });
        const dagOid = uuid(++seq);
        lr.dagoref = dagOid;
        if (lead) {
            lr.phases = [{ workerorefs: [`tab:${lead.id}`] }];
            tab(lead.id, "lead", title, { runId: lr.oid, ...lead.over });
        }
        const nodes = tasks.map(([label, state, worker], i) => {
            const node = { id: `t-${i + 1}`, label, state, ...(state === "done" ? { merged: true } : {}) };
            if (worker) {
                const child = run(label, { mode: "quick", dagoref: dagOid, taskid: node.id, createdts: now - 10 * MIN });
                node.runid = child.oid;
                tab(worker, `worker ${node.id}`, label, { runId: child.oid, model: "sonnet", activeMs: 6 * MIN });
            }
            return node;
        });
        dags.push({
            otype: "dag",
            oid: dagOid,
            id: dagOid,
            version: 1,
            runid: lr.oid,
            channelid: CHANNEL,
            parallelism: 2,
            status: dagStatus,
            failures: 0,
            createdts: lr.createdts,
            updatedts: now - MIN,
            tasks: nodes,
        });
    };
    const landed = (title, i) =>
        orchestrated({
            title,
            conductor: "cond-work",
            dagStatus: "done",
            status: "done",
            land: { state: "landed" },
            createdts: now - (200 - i * 30) * MIN,
            completedts: now - (150 - i * 30) * MIN,
            lead: { id: `cond-work-landed-${i}`, over: { state: "idle", idleSince: now - (150 - i * 30) * MIN } },
            tasks: [
                ["Store the autonomy state", "done"],
                ["Wire the command", "done"],
            ],
        });
    ["Conductor session per initiative", "Autonomy states on the effort", "Pause and resume commands"].forEach((t, i) =>
        landed(t, i + 1)
    );
    // a lead between wakes sits at its prompt while its workers run
    orchestrated({
        title: "Pause gate on run and worker starts",
        conductor: "cond-work",
        lead: { id: "cond-work-lead", over: { atPrompt: true } },
        tasks: [
            ["Gate run starts on the pause", "done"],
            ["Gate worker spawns on the pause", "done"],
            ["Hold queued tasks while paused", "done"],
            ["Surface the gate in the run log", "running", "cond-work-w4"],
            ["Test the gate end to end", "running", "cond-work-w5"],
        ],
    });
    // a plan-path run gets its lead only at its first judgment event, so this one has none yet
    orchestrated({
        title: "Lane merge flake",
        conductor: "cond-paused",
        tasks: [
            ["Reproduce the flake", "done"],
            ["Serialize the lane merge", "running", "cond-paused-w2"],
            ["Retry the merge on a lock", "running", "cond-paused-w3"],
        ],
    });
    orchestrated({
        title: "Theme picker",
        lead: { id: "user-lead", over: { atPrompt: true } },
        tasks: [
            ["List the themes", "done"],
            ["Preview a theme on hover", "running", "user-w2"],
        ],
    });
    tab("cond-work-agent", "agentworker", "Read the lane merge flake logs", { parentTabId: "cond-work", model: "sonnet" });
    tab("user-agent", "waveterm", "Tidy the settings page", {});
    return { runs, dags, tabs };
}

export const SCENARIOS = {
    mixed,
    "all-asking": allAsking,
    heavy,
    empty,
    conductors,
};
