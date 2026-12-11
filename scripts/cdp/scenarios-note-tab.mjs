// Scenario `note-tab`: a user note opened as a tab in the agent's workspace pane (Task 1 of
// docs/superpowers/plans/2026-12-11-notes-improvements.md; spec 2026-12-11-notes-improvements-design.md; board Main of
// the brainstorm-notes canvas). The roster is a fixture claude agent backed by a real tab with no controller, in the
// Rendered view; two fixture notes are added through the note RPCs. Notes open through `uireveal`, as a link or an
// agent's reveal does: with no caller a note lands as a tab, with a caller it peeks. The steps draw the reading view,
// reopen it, peek it, open it from Hub, delete one under its open tab and close a tab with x. Teardown deletes the
// notes and puts the roster, default view and viewport back.

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
    agentPage,
    assistantText,
    closeTabs,
    focusAgent,
    makeTab,
    pinDefaultView,
    restoreDefaultView,
    restoreRoster,
    setRoster,
    userText,
    writeTranscript,
} from "./agent-page-fixtures.mjs";
import { vaultRemote, vaultRoot } from "./notes-wsh.mjs";
import { polishNap, polishWaitFor, UI_ROUTE } from "./scenarios-shared.mjs";

const NAME = "note-tab";
const VIEWPORT = { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false };
const WAIT_MS = 10_000;
// longer than a tab's entrance and the body's view swap
const SETTLE_MS = 700;
const KEY_X = { key: "x", code: "KeyX", keyCode: 88 };

const PANE = `document.querySelector('aside[aria-label="Workspace"]')`;
const tabSel = (ref) => `[data-workspace-tab="note:${ref}"]`;
const bodySel = (ref, mode) => `[data-note-tab="${ref}"][data-note-mode="${mode}"]`;
const PEEK_READY = `document.querySelector('[data-pet-peek-item="note"][data-pet-peek-status="ready"]') != null`;

const page = (h, body) =>
    agentPage(
        h,
        `const W = await mod("app/view/agents/workspacestore.ts");
        const M = await mod("app/view/agents/workspacemodel.ts");
        const ws = (id) => globalStore.get(W.workspaceAtom(id));
        const noteKeys = (id) => ws(id).tabs.filter((t) => t.kind === "note").map(M.tabKey);
        ${body}`
    );

function fixtureNotes(stamp) {
    return {
        main: {
            title: `Restart checklist ${stamp}`,
            body: [
                "Three chunks wait on one close-and-relaunch of the packaged Arc.",
                "",
                "## Steps",
                "",
                "1. Close Arc.",
                "2. From a plain terminal, vacuum both stores:",
                "",
                "   ```",
                "   node vacuum.mjs",
                "   ```",
                "",
                "3. Relaunch Arc with the CDP port.",
                "",
                "## What the re-measure has to explain",
                "",
                "- The renderer at 40 minutes of uptime.",
                "- The backend's private bytes.",
            ].join("\n"),
        },
        doomed: { title: `Doomed note ${stamp}`, body: "This note is deleted while its tab is open." },
    };
}

export const noteTab = {
    name: NAME,
    surface: "agent",
    async arrange(h) {
        const stamp = `notetab${Date.now().toString(36)}`;
        const ctx = { stamp, notes: fixtureNotes(stamp), ids: {}, tabIds: [], dir: mkdtempSync(join(tmpdir(), "verify-note-tab-")) };
        // a throw past this point still returns ctx, so teardown removes whatever was already made
        try {
            await h.cdp("Emulation.setDeviceMetricsOverride", VIEWPORT);
            const vault = await vaultRoot(h);
            const remote = vaultRemote(vault);
            if (remote) throw new Error(`the vault ${vault} has a git remote (${remote}): not writing fixture notes into it`);
            for (const name of ["doomed", "main"]) {
                ctx.ids[name] = (await h.rpc("noteadd", ctx.notes[name])).id;
            }
            const transcript = writeTranscript(join(ctx.dir, "transcripts"), `note-tab-${stamp}`, [
                userText("what's left before the restart? the checklist is open on the right"),
                assistantText("Three chunks are open, and all three wait on the restart."),
            ]);
            await h.goto("agent");
            await pinDefaultView(h, "rendered");
            const a = await makeTab(h, ctx, { label: `note-tab-${stamp}`, blockMeta: { view: "term", controller: null } });
            ctx.aId = a.tabId;
            ctx.blockId = a.blockId;
            await setRoster(h, [
                {
                    id: a.tabId,
                    name: "claude",
                    project: "waveterm",
                    task: "note tab fixture",
                    state: "idle",
                    agent: "claude",
                    model: "claude-opus-5-5",
                    blockId: a.blockId,
                    transcriptPath: transcript,
                },
            ]);
            await focusAgent(h, ctx.aId);
            if (!(await polishWaitFor(h, `document.querySelector("[data-rendered-view]") != null`, WAIT_MS))) {
                throw new Error("the Rendered view never drew");
            }
        } catch (err) {
            ctx.arrangeError = String(err?.message ?? err);
        }
        return ctx;
    },
    async assert(h, ctx) {
        const steps = [];
        const rec = (step, ok, detail) => steps.push({ step, ok: !!ok, detail: typeof detail === "string" ? detail : JSON.stringify(detail) });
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
        const A = JSON.stringify(ctx.aId);
        const { main, doomed } = ctx.ids;
        const reveal = (id, caller) =>
            h.rpc(
                "uireveal",
                caller ? { address: `memnote:${id}`, callerblockid: ctx.blockId, callercwd: ctx.dir } : { address: `memnote:${id}` },
                UI_ROUTE
            );
        const facts = (ref) =>
            page(
                h,
                `const P = await mod("app/view/jarvis/peekstore.ts");
                const model = agentsModel();
                const tab = document.querySelector('${tabSel(ref)} [role="tab"]');
                const body = document.querySelector('[data-note-tab="${ref}"]');
                return {
                    surface: globalStore.get(model.surfaceAtom),
                    focus: globalStore.get(model.focusIdAtom),
                    notes: noteKeys(${A}),
                    active: ws(${A}).active,
                    label: tab?.getAttribute("aria-label") ?? null,
                    mode: body?.getAttribute("data-note-mode") ?? null,
                    read: body?.querySelector("[data-note-read]") != null,
                    gone: body?.querySelector("[data-note-gone]") != null,
                    path: body?.querySelector("[data-note-path]")?.textContent ?? null,
                    day: body?.querySelector("[data-note-day]")?.textContent ?? null,
                    h1: (body?.querySelector("[data-note-body] .heading.is-1")?.textContent ?? "").trim(),
                    h2s: [...(body?.querySelectorAll("[data-note-body] .heading.is-2") ?? [])].map((e) => e.textContent.trim()),
                    items: body?.querySelectorAll("[data-note-body] li").length ?? 0,
                    code: body?.querySelector("[data-note-body] pre")?.textContent?.includes("node vacuum.mjs") ?? false,
                    peek: globalStore.get(P.peekItemAtom)?.target ?? null,
                };`
            );
        const closePeek = async () => {
            await h.ev(`document.querySelector('[data-pet-peek] button[aria-label="Close Jarvis panel"]')?.click()`);
            await polishWaitFor(h, `!document.querySelector('[data-pet-peek]')`, 3000);
        };
        const closeNotes = () => page(h, `for (const k of noteKeys(${A})) W.closeWorkspaceTab(${A}, k); return true;`);

        await step("1. a reveal with no caller lands the note as a Note · <title> tab rendering its markdown", async () => {
            await reveal(main, false);
            const drawn = await polishWaitFor(h, `document.querySelector('${bodySel(main, "read")} [data-note-read] .heading.is-1') != null`, WAIT_MS);
            await polishNap(SETTLE_MS);
            const f = await facts(main);
            await h.shot("cdp-shots/note-tab-read.png");
            const ok =
                drawn &&
                f.surface === "agent" &&
                f.notes.join() === `note:${main}` &&
                f.active === `note:${main}` &&
                f.label === `Note · ${ctx.notes.main.title}` &&
                f.mode === "read" &&
                f.read &&
                f.path === `notes/${main}.md` &&
                f.day === "added today" &&
                f.h1 === ctx.notes.main.title &&
                f.h2s.join("|") === "Steps|What the re-measure has to explain" &&
                f.items === 5 &&
                f.code;
            return [ok, { drawn, ...f }];
        });

        await step("2. opening it again shows the same tab and adds none", async () => {
            await page(h, `W.openWorkspaceTab(${A}, { kind: "changes", selected: null }); return true;`);
            await reveal(main, false);
            await polishWaitFor(h, `document.querySelector('${bodySel(main, "read")}') != null`, WAIT_MS);
            const f = await facts(main);
            await page(h, `W.closeWorkspaceTab(${A}, "changes"); return true;`);
            return [f.notes.join() === `note:${main}` && f.active === `note:${main}`, f];
        });

        await step("3. an agent's reveal (with a caller) peeks the note in the avatar popup and adds no tab", async () => {
            await closeNotes();
            await reveal(main, true);
            const peeked = await polishWaitFor(h, PEEK_READY, WAIT_MS);
            await polishNap(SETTLE_MS);
            const f = await facts(main);
            await h.shot("cdp-shots/note-tab-caller-peek.png");
            await closePeek();
            return [peeked && f.notes.length === 0 && f.surface === "agent" && f.peek?.noteId === main, { peeked, ...f }];
        });

        await step("4. opened from Hub, the note lands on the Agent surface on the agent, in its tab", async () => {
            await h.goto("jarvis");
            await reveal(main, false);
            const drawn = await polishWaitFor(h, `document.querySelector('${bodySel(main, "read")} [data-note-read]') != null`, WAIT_MS);
            await polishNap(SETTLE_MS);
            const f = await facts(main);
            const hub = await page(h, `return ws("hub").tabs.filter((t) => t.kind === "note").length;`);
            const ok = drawn && f.surface === "agent" && f.focus === ctx.aId && f.active === `note:${main}` && hub === 0;
            return [ok, { drawn, hub, ...f }];
        });

        await step("5. a note deleted while its tab is open shows the gone state the next time the tab shows", async () => {
            await reveal(doomed, false);
            await polishWaitFor(h, `document.querySelector('${bodySel(doomed, "read")} [data-note-read]') != null`, WAIT_MS);
            await h.rpc("notedelete", { id: doomed });
            await page(h, `W.activateWorkspaceTab(${A}, "note:${main}"); return true;`);
            await polishWaitFor(h, `document.querySelector('${bodySel(main, "read")}') != null`, WAIT_MS);
            await page(h, `W.activateWorkspaceTab(${A}, "note:${doomed}"); return true;`);
            const gone = await polishWaitFor(h, `document.querySelector('${bodySel(doomed, "read")} [data-note-gone]') != null`, WAIT_MS);
            await polishNap(SETTLE_MS);
            const f = await facts(doomed);
            await h.shot("cdp-shots/note-tab-gone.png");
            return [gone && f.gone && !f.read && f.notes.includes(`note:${doomed}`), { gone, ...f }];
        });

        await step("6. x closes the shown note tab like any pane tab", async () => {
            await page(h, `W.setKeyboardSide(${A}); return true;`);
            // the surface keys fire outside the composer and the terminal, so the wrapper takes focus first
            await h.ev(`(() => { document.activeElement?.blur?.(); document.querySelector("[data-cockpit-surface-wrap]")?.focus(); return true; })()`);
            await h.cdp("Input.dispatchKeyEvent", { type: "keyDown", key: KEY_X.key, code: KEY_X.code, text: KEY_X.key, windowsVirtualKeyCode: KEY_X.keyCode });
            await h.cdp("Input.dispatchKeyEvent", { type: "keyUp", key: KEY_X.key, code: KEY_X.code, windowsVirtualKeyCode: KEY_X.keyCode });
            const closed = await polishWaitFor(h, `document.querySelector('${tabSel(doomed)}') == null`, WAIT_MS);
            await polishNap(SETTLE_MS);
            const f = await facts(main);
            return [closed && f.notes.join() === `note:${main}` && f.active === `note:${main}`, { closed, ...f }];
        });

        return steps;
    },
    async teardown(h, ctx) {
        const failed = [];
        const step = async (what, fn) => {
            try {
                await fn();
            } catch (e) {
                failed.push(`${what}: ${e?.message ?? e}`);
            }
        };
        await step("close the peek", () => h.ev(`document.querySelector('[data-pet-peek] button[aria-label="Close Jarvis panel"]')?.click()`));
        if (ctx.aId) {
            const A = JSON.stringify(ctx.aId);
            await step("close the workspace tabs", () =>
                page(h, `for (const t of [...ws(${A}).tabs]) W.closeWorkspaceTab(${A}, M.tabKey(t)); return true;`)
            );
        }
        await step("delete the notes this run left", async () => {
            for (const n of (await h.rpc("notelist", null)) ?? []) {
                if (n.title.includes(ctx.stamp)) await h.rpc("notedelete", { id: n.id });
            }
        });
        await step("restore the roster", () => restoreRoster(h));
        await step("restore the default view", () => restoreDefaultView(h));
        await step("close the tabs", () => closeTabs(h, ctx));
        await step("clear the viewport", () => h.cdp("Emulation.clearDeviceMetricsOverride", {}));
        await step("remove the temp dir", () => rmSync(ctx.dir, { recursive: true, force: true }));
        await step("go home", () => h.goto("cockpit"));
        if (failed.length > 0) throw new Error(failed.join("; "));
    },
};
