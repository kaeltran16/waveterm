// Agent review scenario `agent-streams` (F1): the shell owns the transcript streams and the shell-task tracking, so
// the Agent surface fills its tree chip and its rail's Tools used without the Cockpit ever opening, and a Cockpit
// visit and return ends nothing. The fixture roster holds one working claude agent whose transcript is a temp
// file holding a few tool calls and a running run_in_background Bash call. Nothing runs and nothing is written
// into ~/.claude/projects.

import { appendFileSync, existsSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
    agentPage,
    assistantText,
    focusAgent,
    pinDefaultView,
    restoreDefaultView,
    restoreRoster,
    setRoster,
    toolResult,
    toolUse,
    userText,
    writeTranscript,
} from "./agent-page-fixtures.mjs";
import { polishWaitFor, RAIL_VISIBLE_KEY } from "./scenarios-shared.mjs";

const NAME = "agent-streams";
const PROJECT = "fx-streams";
const SHELL_TASK_ID = "bstreams01";
const NARRATION = "Streams fixture: reading the config before the edit.";
const WAIT_MS = 10_000;
const STREAM_OPEN_MS = 1_500;
const IDLE_MS = 3_600_000;
const IDLE_BLOCK = "fx-streams-idle-blk";

const TREE_ROW = (id) => `document.querySelector('[data-agent-tree] [data-tree-agent="${id}"]')`;
const RAIL = `document.querySelector('aside[aria-label="Agent details"]')`;
const COCKPIT_THUMB = (id) => `document.querySelector('[data-cockpit-surface] [data-cockpit-thumb="${id}"]')`;
const ZOOM_BODY = (id) => `document.querySelector('[data-cockpit-zoom="${id}"] [data-cockpit-zoom-body]')`;
const setZoom = (h, id) =>
    agentPage(
        h,
        `globalStore.set((await mod("app/view/agents/cockpitsessionstore.ts")).cockpitZoomAtom, ${JSON.stringify(id)}); return true;`
    );

// the tree row's chips and the rail's Tools used verbs, as the page shows them
const seen = (id) => `(() => {
    const flat = (el) => (el?.textContent ?? "").replace(/\\s+/g, " ").trim();
    const rail = ${RAIL};
    // a Tools used chip is the verb, then its count as "×n"
    const verbs = !flat(rail).includes("Tools used")
        ? []
        : [...rail.querySelectorAll("span.rounded-sm")]
              .filter((chip) => flat(chip.lastElementChild).startsWith("×"))
              .map((chip) => flat(chip.firstElementChild));
    return { row: flat(${TREE_ROW(id)}), rail: !!rail, verbs };
})()`;
const hasChip = (s) => s.row.includes("1 shell task");

const toolCall = (id, name, input, result) => [toolUse(id, name, input), toolResult(id, result)];

export default function (_kit) {
    return [
        {
            name: NAME,
            surface: "agent",
            async arrange(h) {
                const tag = Date.now().toString(36);
                const ctx = {
                    id: `fx-streams-${tag}`,
                    dir: mkdtempSync(join(tmpdir(), "verify-agent-streams-")),
                    prevRail: await h.ev(`localStorage.getItem(${JSON.stringify(RAIL_VISIBLE_KEY)})`),
                };
                // a throw past this point still returns ctx, so teardown removes whatever was already made
                try {
                    ctx.path = writeTranscript(ctx.dir, `streams-${tag}`, [
                        userText("Start the dev server and tidy the config."),
                        assistantText(NARRATION),
                        ...toolCall("toolu_read1", "Read", { file_path: "C:/fx/config.ts" }, "export const a = 1;"),
                        ...toolCall("toolu_edit1", "Edit", { file_path: "C:/fx/config.ts" }, "edited"),
                        toolUse("toolu_bg1", "Bash", {
                            command: "npm run dev",
                            description: "dev server",
                            run_in_background: true,
                        }),
                        toolResult("toolu_bg1", `Command running in background with ID: ${SHELL_TASK_ID}.`, {
                            toolUseResult: { backgroundTaskId: SHELL_TASK_ID },
                        }),
                    ]);
                    // the rail's visibility is read from storage at boot; a fresh page proves no earlier Cockpit
                    // visit started this agent's stream, and the fixture agent exists only after leaving the
                    // Cockpit the page lands on
                    await h.ev(`localStorage.setItem(${JSON.stringify(RAIL_VISIBLE_KEY)}, "true")`);
                    await h.reload();
                    await h.goto("agent");
                    // the rail under test shows in the Terminal view; the Rendered view has the workspace pane in its place; pinned after the reload, which would drop the pin's saved value
                    await pinDefaultView(h, "terminal");
                    ctx.roster = [
                        {
                            id: ctx.id,
                            name: `streams-${tag}`,
                            project: PROJECT,
                            task: "",
                            state: "working",
                            agent: "claude",
                            model: "opus",
                            activeMs: 60_000,
                            // no blockId: a made-up block fails its controller resync and reads failed to start
                            transcriptPath: ctx.path,
                        },
                    ];
                    await setRoster(h, ctx.roster);
                    await focusAgent(h, ctx.id);
                } catch (e) {
                    ctx.arrangeError = String(e?.message ?? e);
                }
                return ctx;
            },
            async assert(h, ctx) {
                const steps = [];
                const rec = (step, ok, detail) => steps.push({ step, ok, detail });
                if (ctx.arrangeError != null) {
                    rec(`${NAME}: arrange`, false, ctx.arrangeError);
                    return steps;
                }
                const until = (cond) => polishWaitFor(h, `((s) => ${cond})(${seen(ctx.id)})`, WAIT_MS);
                const append = (...lines) => appendFileSync(ctx.path, lines.join("\n") + "\n");

                await until(`s.row.includes("1 shell task") && ["read", "edited", "ran"].every((v) => s.verbs.includes(v))`);
                const first = await h.ev(seen(ctx.id));
                await h.shot("cdp-shots/agent-streams-1-no-cockpit.png");
                rec(
                    "1. without a Cockpit visit, the tree row shows 1 shell task and the rail's Tools used lists the calls",
                    hasChip(first) && ["read", "edited", "ran"].every((v) => first.verbs.includes(v)),
                    JSON.stringify(first)
                );

                append(...toolCall("toolu_grep1", "Grep", { pattern: "dev server" }, "config.ts:1"));
                await until(`s.verbs.includes("grep")`);
                const second = await h.ev(seen(ctx.id));
                await h.shot("cdp-shots/agent-streams-2-appended.png");
                rec(
                    "2. a line appended to the transcript reaches the rail on the Agent surface",
                    second.verbs.includes("grep"),
                    JSON.stringify(second)
                );

                await h.goto("cockpit");
                const carded = await polishWaitFor(
                    h,
                    `(${COCKPIT_THUMB(ctx.id)}?.textContent ?? "").includes(${JSON.stringify(NARRATION)})`,
                    WAIT_MS
                );
                await h.shot("cdp-shots/agent-streams-3-cockpit-thumb.png");
                await h.goto("agent");
                await focusAgent(h, ctx.id);
                append(...toolCall("toolu_glob1", "Glob", { pattern: "**/*.ts" }, "config.ts"));
                await until(`s.row.includes("1 shell task") && s.verbs.includes("glob")`);
                const back = await h.ev(seen(ctx.id));
                await h.shot("cdp-shots/agent-streams-3-back.png");
                rec(
                    "3. after a Cockpit visit (its thumbnail showed the transcript) and back, the chip and Tools used stay and the stream still delivers",
                    carded && hasChip(back) && ["read", "edited", "ran", "grep", "glob"].every((v) => back.verbs.includes(v)),
                    JSON.stringify({ carded, ...back })
                );

                // P1: a run member reports its transcript path before Claude makes the project folder, two levels
                // here, so the stream opens on a missing folder and must still deliver once it appears
                const lateId = `${ctx.id}-late`;
                const lateDir = join(ctx.dir, "late-project", "nested");
                const latePath = join(lateDir, "late.jsonl");
                const lateLines = ["Late folder fixture: first line.", "Late folder fixture: second line."];
                await setRoster(h, [
                    ...ctx.roster,
                    {
                        id: lateId,
                        name: `${ctx.roster[0].name}-late`,
                        project: PROJECT,
                        task: "",
                        state: "working",
                        agent: "claude",
                        model: "opus",
                        activeMs: 60_000,
                        transcriptPath: latePath,
                    },
                ]);
                await h.goto("cockpit");
                const lateCard = await polishWaitFor(h, `${COCKPIT_THUMB(lateId)} != null`, WAIT_MS);
                // the shell starts a working agent's stream; give its rpc time to reach the backend before the folder exists
                await new Promise((r) => setTimeout(r, STREAM_OPEN_MS));
                const missingAtOpen = !existsSync(join(ctx.dir, "late-project"));
                mkdirSync(lateDir, { recursive: true });
                appendFileSync(latePath, lateLines.map((t) => assistantText(t)).join("\n") + "\n");
                const lateText = `(${COCKPIT_THUMB(lateId)}?.textContent ?? "")`;
                const rendered = await polishWaitFor(
                    h,
                    `${JSON.stringify(lateLines)}.every((t) => ${lateText}.includes(t))`,
                    WAIT_MS
                );
                await h.shot("cdp-shots/agent-streams-4-late-folder.png");
                rec(
                    "4. an agent whose transcript folder did not exist when its stream opened shows both lines written once the folder appears",
                    lateCard && missingAtOpen && rendered,
                    JSON.stringify({ lateCard, missingAtOpen, rendered, thumb: await h.ev(lateText) })
                );

                // idle since an hour before its first sight, it is in the Idle line and was never streamed; its tile
                // alone starts its stream
                const idleId = `${ctx.id}-idle`;
                const lastTurn = "Idle tile fixture: the migration is done.";
                const idlePath = writeTranscript(ctx.dir, `idle-${ctx.id}`, [
                    userText("Run the migration."),
                    assistantText(lastTurn),
                ]);
                await setRoster(h, [
                    ...ctx.roster,
                    {
                        id: idleId,
                        name: `${ctx.roster[0].name}-idle`,
                        project: PROJECT,
                        task: "",
                        state: "idle",
                        agent: "claude",
                        model: "opus",
                        idleSince: Date.now() - IDLE_MS,
                        // the zoomed view renders only a session with a block
                        blockId: IDLE_BLOCK,
                        transcriptPath: idlePath,
                    },
                ]);
                await agentPage(
                    h,
                    `const C = await mod("app/view/agents/cockpitsessionstore.ts");
                    await until(() => globalStore.get(C.sessionSightAtom)[${JSON.stringify(idleId)}] != null, ${WAIT_MS});
                    C.undismissSession(${JSON.stringify(idleId)});
                    return true;`
                );
                const shows = (root) =>
                    polishWaitFor(h, `(${root}?.textContent ?? "").includes(${JSON.stringify(lastTurn)})`, WAIT_MS);
                const onTile = await shows(COCKPIT_THUMB(idleId));
                await h.shot("cdp-shots/agent-streams-5-idle-tile.png");
                await setZoom(h, idleId);
                const onZoom = await shows(ZOOM_BODY(idleId));
                await h.shot("cdp-shots/agent-streams-5-idle-zoom.png");
                await setZoom(h, null);
                rec(
                    "idle-tile: a session idle for an hour shows its last turn on its tile and in its zoomed view",
                    onTile && onZoom,
                    JSON.stringify({ onTile, onZoom })
                );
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
                await step("close the zoom", () => setZoom(h, null));
                await step("clear the idle fixture's start error", () =>
                    agentPage(
                        h,
                        `const K = await mod("app/view/agents/agentcontrollerstore.ts");
                        globalStore.set(K.getStartErrorAtom(${JSON.stringify(IDLE_BLOCK)}), undefined);
                        return true;`
                    )
                );
                await step("restore the default view", () => restoreDefaultView(h));
                await step("restore the roster", () => restoreRoster(h));
                await step("drop the focus", () =>
                    agentPage(h, `globalStore.set(agentsModel().focusIdAtom, undefined); return true;`)
                );
                await step("restore the rail preference", () =>
                    h.ev(
                        ctx.prevRail == null
                            ? `localStorage.removeItem(${JSON.stringify(RAIL_VISIBLE_KEY)})`
                            : `localStorage.setItem(${JSON.stringify(RAIL_VISIBLE_KEY)}, ${JSON.stringify(ctx.prevRail)})`
                    )
                );
                await step("remove the temp transcript", () => rmSync(ctx.dir, { recursive: true, force: true }));
                await step("go home", () => h.goto("cockpit"));
            },
        },
    ];
}
