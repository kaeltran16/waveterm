// Scenario `note-tab`: a user note opened as a tab in the agent's workspace pane (Task 1 of
// docs/superpowers/plans/2026-12-11-notes-improvements.md; spec 2026-12-11-notes-improvements-design.md; board Main of
// the brainstorm-notes canvas). The roster is a fixture claude agent backed by a real tab with no controller, in the
// Rendered view; two fixture notes are added through the note RPCs. Notes open through `uireveal`, as a link or an
// agent's reveal does: with no caller a note lands as a tab, with a caller it peeks. The steps draw the reading view,
// reopen it, peek it, open it from Hub, delete one under its open tab and close a tab with x. Task 2's steps (boards
// Editing and SaveRefused) edit and save in the tab: e and the Edit button, Ctrl+Enter, the title rule, a save over a
// note deleted or changed through the RPCs, Esc from a field and from the pane, and x and × on unsaved edits. The
// new-note steps (board NewNote) open a note from Ctrl+P's "New note" row, close it with Esc untyped and typed, and
// save one, which rekeys its tab in place. Teardown deletes the notes and puts the roster, default view and viewport
// back.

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
import { openPalette, PALETTE, PALETTE_INPUT, paletteKey, PEEKS_ESC, polishNap, polishWaitFor, setInputExpr, UI_ROUTE } from "./scenarios-shared.mjs";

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
        lost: { title: `Lost note ${stamp}`, body: "This note is deleted while its editor is open." },
        raced: { title: `Raced note ${stamp}`, body: "This note is changed elsewhere while its editor is open." },
    };
}

// a key as the keyboard sends it, down then up, to the element the expression names, focused first: the keymap reads
// the focused element, the editor its own keydown, and an arm waits for its key to come up
const keyAt = (elExpr, key, mods = {}) => `(() => {
    const el = ${elExpr};
    if (!el) return false;
    el.focus({ preventScroll: true });
    const init = { ...${JSON.stringify(mods)}, key: ${JSON.stringify(key)}, code: ${JSON.stringify(key.length === 1 ? `Key${key.toUpperCase()}` : key)}, bubbles: true, cancelable: true };
    el.dispatchEvent(new KeyboardEvent("keydown", init));
    el.dispatchEvent(new KeyboardEvent("keyup", init));
    return true;
})()`;
// React reads a field's value through its own setter, so the native one is called and an input event follows
const typeInto = (elExpr, value) => `(() => {
    const el = ${elExpr};
    if (!el) return false;
    const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(proto, "value").set.call(el, ${JSON.stringify(value)});
    el.dispatchEvent(new Event("input", { bubbles: true }));
    return true;
})()`;
const CTRL = { ctrlKey: true };
// the pane's host on the Agent surface: focused, it has no field, so the keymap's pane keys act
const HOST = `document.querySelector("[data-cockpit-surface-wrap]")`;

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
            for (const name of ["raced", "lost", "doomed", "main"]) {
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

        // --- the editor (Task 2): boards Editing and SaveRefused
        const { lost, raced } = ctx.ids;
        const field = (ref, which) => `document.querySelector('[data-note-tab="${ref}"] [data-note-input="${which}"]')`;
        const editor = (ref) =>
            page(
                h,
                `const S = await mod("app/view/agents/workspacestore.ts");
                const ed = document.querySelector('[data-note-tab="${ref}"] [data-note-editor]');
                const text = (sel) => (ed?.querySelector(sel)?.textContent ?? "").replace(/\\s+/g, " ").trim();
                const save = ed?.querySelector("[data-note-save]");
                const active = document.activeElement;
                return {
                    mode: document.querySelector('[data-note-tab="${ref}"]')?.getAttribute("data-note-mode") ?? null,
                    editing: ed != null,
                    status: text("[data-note-status]"),
                    save: save?.textContent?.trim() ?? null,
                    saveTitle: save?.getAttribute("title") ?? null,
                    title: ed?.querySelector('[data-note-input="title"]')?.value ?? null,
                    body: ed?.querySelector('[data-note-input="body"]')?.value ?? null,
                    error: text("[data-note-error]"),
                    arm: ed?.querySelector("[data-palette-arm]")?.getAttribute("data-palette-arm") ?? null,
                    footer: text("[data-note-footer]"),
                    notes: noteKeys(${A}),
                    active: ws(${A}).active,
                    side: globalStore.get(S.keyboardSideAtom),
                    inField: active?.matches?.("input, textarea") ?? false,
                    readText: (document.querySelector('[data-note-tab="${ref}"] [data-note-body]')?.textContent ?? "").replace(/\\s+/g, " ").trim(),
                };`
            );
        const listed = async (id) => ((await h.rpc("notelist", null)) ?? []).find((n) => n.id === id) ?? null;
        const waitMode = (ref, mode) => polishWaitFor(h, `document.querySelector('${bodySel(ref, mode)}') != null`, WAIT_MS);
        const waitEditor = (ref, test) => polishWaitFor(h, `(() => { const ed = document.querySelector('[data-note-tab="${ref}"] [data-note-editor]'); return ed != null && (${test}); })()`, WAIT_MS);
        const ESC_ARM = `ed.querySelector('[data-palette-arm="esc"]') != null`;
        const editedBody = `${ctx.notes.main.body}\n\n## Done today\n\n- Vacuumed both stores.`;

        await step("7. e opens the editor on the shown note, and an edit shows Editing · unsaved changes", async () => {
            await h.ev(keyAt(HOST, "e"));
            const opened = await waitEditor(main, `ed.querySelector('[data-note-input="body"]') != null`);
            const before = await editor(main);
            await h.ev(typeInto(field(main, "body"), editedBody));
            await waitEditor(main, `ed.querySelector("[data-note-status]")?.textContent.includes("unsaved")`);
            await polishNap(SETTLE_MS);
            const f = await editor(main);
            await h.shot("cdp-shots/note-tab-editing.png");
            const ok =
                opened &&
                before.status === "Editing" &&
                before.title === ctx.notes.main.title &&
                before.body === ctx.notes.main.body &&
                before.inField &&
                f.status === "Editing · unsaved changes" &&
                f.save === "Save" &&
                f.saveTitle === "Save (Ctrl+Enter)" &&
                f.footer.includes(`Saves “${ctx.notes.main.title}”`) &&
                f.footer.includes("esc back");
            return [ok, { opened, before, ...f }];
        });

        await step("8. Esc on the changed draft asks once, then discards it back to the reading view", async () => {
            await h.ev(keyAt(field(main, "body"), "Escape"));
            const armed = await waitEditor(main, ESC_ARM);
            const asked = await editor(main);
            await h.ev(keyAt(field(main, "body"), "Escape"));
            const read = await waitMode(main, "read");
            const f = await facts(main);
            const kept = await listed(main);
            const ok = armed && asked.footer.includes("esc again discards your changes") && read && f.read && kept?.body === ctx.notes.main.body;
            return [ok, { armed, asked, read, keptBody: kept?.body?.slice(0, 40), ...f }];
        });

        await step("9. the reading view's Edit button opens the editor too", async () => {
            const edit = await h.ev(`(() => { const b = document.querySelector('[data-note-tab="${main}"] [data-note-edit]'); if (!b) return null; const t = { title: b.getAttribute("title"), text: b.textContent.trim() }; b.click(); return t; })()`);
            const opened = await waitEditor(main, "true");
            return [opened && edit?.title === "Edit (e)" && edit?.text === "Edit", { edit, opened }];
        });

        await step("10. Ctrl+Enter saves and stays in the editor; the reading view then shows the saved text", async () => {
            await h.ev(typeInto(field(main, "body"), editedBody));
            await h.ev(keyAt(field(main, "body"), "Enter", CTRL));
            const saved = await waitEditor(main, `ed.querySelector("[data-note-status]")?.textContent.trim() === "Editing"`);
            const f = await editor(main);
            const stored = await listed(main);
            await h.ev(keyAt(field(main, "body"), "Escape"));
            const read = await waitMode(main, "read");
            await polishWaitFor(h, `document.querySelector('${bodySel(main, "read")} [data-note-body]')?.textContent.includes("Vacuumed both stores.")`, WAIT_MS);
            const r = await editor(main);
            const ok = saved && f.mode === "edit" && !f.error && stored?.body === editedBody && read && r.readText.includes("Done today") && r.readText.includes("Vacuumed both stores.");
            return [ok, { saved, f, storedBody: stored?.body?.slice(-30), read, readText: r.readText.slice(-60) }];
        });

        await step("11. an emptied title is refused with the title rule's message, and the text is kept", async () => {
            await h.ev(keyAt(HOST, "e"));
            await waitEditor(main, "true");
            await h.ev(typeInto(field(main, "title"), "   "));
            await h.ev(keyAt(field(main, "title"), "Enter", CTRL));
            const refused = await waitEditor(main, `ed.querySelector("[data-note-error]") != null`);
            const f = await editor(main);
            const stored = await listed(main);
            // back to reading, discarding the emptied title
            await h.ev(keyAt(field(main, "title"), "Escape"));
            await h.ev(keyAt(field(main, "title"), "Escape"));
            const back = await waitMode(main, "read");
            const ok = refused && f.error === "A note needs a title." && f.title === "   " && f.body === editedBody && stored?.title === ctx.notes.main.title && back;
            return [ok, { refused, back, error: f.error, title: f.title, storedTitle: stored?.title }];
        });

        await step("12. with the keyboard on the pane, not a field, Esc takes the same back step and the keyboard stays", async () => {
            await h.ev(keyAt(HOST, "e"));
            await waitEditor(main, "true");
            await h.ev(typeInto(field(main, "body"), `${editedBody}\n- one more line`));
            await page(h, `W.setKeyboardSide(${A}); return true;`);
            await h.ev(keyAt(HOST, "Escape"));
            const armed = await waitEditor(main, ESC_ARM);
            const asked = await editor(main);
            await h.ev(keyAt(HOST, "Escape"));
            const read = await waitMode(main, "read");
            const f = await editor(main);
            const ok = armed && asked.mode === "edit" && !asked.inField && read && f.side === ctx.aId && !f.inField;
            return [ok, { armed, asked: { mode: asked.mode, arm: asked.arm, inField: asked.inField }, read, side: f.side, inField: f.inField }];
        });

        await step("12b. e after Shift+Esc out of a changed draft puts the caret back where it left, and the typing goes on there", async () => {
            const typed = `${editedBody}\n- typed before leaving`;
            // the caret left mid-text, after the title line's first word
            const at = editedBody.indexOf(" ");
            await h.ev(keyAt(HOST, "e"));
            await waitEditor(main, "true");
            await h.ev(typeInto(field(main, "body"), typed));
            await h.ev(`(() => { const b = ${field(main, "body")}; b.focus(); b.setSelectionRange(${at}, ${at}); return true; })()`);
            await h.ev(keyAt(field(main, "body"), "Escape", { shiftKey: true }));
            const left = await polishWaitFor(h, `!(document.activeElement?.matches?.("input, textarea") ?? false)`, WAIT_MS);
            const away = await editor(main);
            await h.ev(keyAt(HOST, "e"));
            const back = await polishWaitFor(h, `document.activeElement === ${field(main, "body")}`, WAIT_MS);
            const caret = await h.ev(`(() => { const b = ${field(main, "body")}; return b ? [b.selectionStart, b.selectionEnd] : null; })()`);
            // a real keystroke's text, which goes to the focused field at its caret
            await h.cdp("Input.insertText", { text: "!" });
            const resumed = await waitEditor(main, `ed.querySelector('[data-note-input="body"]')?.value.startsWith(${JSON.stringify(typed.slice(0, at) + "!")})`);
            const f = await editor(main);
            await h.shot("cdp-shots/note-tab-resume.png");
            // back to reading, discarding the draft
            await h.ev(keyAt(field(main, "body"), "Escape"));
            await h.ev(keyAt(field(main, "body"), "Escape"));
            const read = await waitMode(main, "read");
            const ok =
                left &&
                away.mode === "edit" &&
                away.body === typed &&
                away.side === ctx.aId &&
                back &&
                JSON.stringify(caret) === JSON.stringify([at, at]) &&
                resumed &&
                f.body === typed.slice(0, at) + "!" + typed.slice(at) &&
                read;
            return [ok, { left, away: { mode: away.mode, side: away.side, inField: away.inField }, back, caret, resumed, body: f.body?.slice(0, 40), read }];
        });

        await step("13. a save of a note deleted after it opened says so and keeps the text; x on it then asks once", async () => {
            await reveal(lost, false);
            await waitMode(lost, "read");
            await h.ev(keyAt(HOST, "e"));
            await waitEditor(lost, "true");
            await h.ev(typeInto(field(lost, "body"), "Text that must survive the delete."));
            await h.rpc("notedelete", { id: lost });
            await h.ev(keyAt(field(lost, "body"), "Enter", CTRL));
            const said = await waitEditor(lost, `ed.querySelector("[data-note-error]") != null`);
            const f = await editor(lost);
            await h.ev(keyAt(HOST, "x"));
            const asked = await waitEditor(lost, `ed.querySelector('[data-palette-arm="x"]') != null`);
            const still = await editor(lost);
            await h.ev(keyAt(HOST, "x"));
            const closed = await polishWaitFor(h, `document.querySelector('${tabSel(lost)}') == null`, WAIT_MS);
            const ok =
                said &&
                f.error.includes("deleted elsewhere") &&
                f.body === "Text that must survive the delete." &&
                f.mode === "edit" &&
                asked &&
                still.notes.includes(`note:${lost}`) &&
                still.footer.includes("discard your changes") &&
                closed;
            return [ok, { said, error: f.error, body: f.body, asked, stillOpen: still.notes, closed }];
        });

        await step("14. a note changed elsewhere refuses the save and offers Overwrite; a second Ctrl+Enter overwrites", async () => {
            await reveal(raced, false);
            await waitMode(raced, "read");
            await h.ev(keyAt(HOST, "e"));
            await waitEditor(raced, "true");
            const mine = `${ctx.notes.raced.body}\n\nMine: keep this.`;
            await h.ev(typeInto(field(raced, "body"), mine));
            await h.rpc("noteupdate", { id: raced, title: ctx.notes.raced.title, body: "Theirs: written elsewhere." });
            await h.ev(keyAt(field(raced, "body"), "Enter", CTRL));
            const refused = await waitEditor(raced, `ed.querySelector("[data-note-save]")?.textContent.trim() === "Overwrite"`);
            await polishNap(SETTLE_MS);
            const f = await editor(raced);
            await h.shot("cdp-shots/note-tab-save-refused.png");
            const unchanged = await listed(raced);
            await h.ev(keyAt(field(raced, "body"), "Enter", CTRL));
            const saved = await waitEditor(raced, `ed.querySelector("[data-note-save]")?.textContent.trim() === "Save"`);
            const stored = await listed(raced);
            const ok =
                refused &&
                f.saveTitle === "Overwrite (Ctrl+Enter)" &&
                f.arm === "ctrl ⏎" &&
                f.footer.includes("Changed elsewhere since you opened it") &&
                f.body === mine &&
                unchanged?.body === "Theirs: written elsewhere." &&
                saved &&
                stored?.body === mine;
            return [ok, { refused, save: f.save, arm: f.arm, footer: f.footer, unchangedBody: unchanged?.body, saved, storedBody: stored?.body }];
        });

        await step("15. on a changed draft, a click on the tab's × asks once, and a second click closes it", async () => {
            await h.ev(typeInto(field(raced, "body"), "Changed again, not saved."));
            const closeBtn = `document.querySelector('${tabSel(raced)} [data-workspace-tab-close]')`;
            await h.ev(`${closeBtn}?.click()`);
            const asked = await waitEditor(raced, `ed.querySelector('[data-palette-arm="x"]') != null`);
            const still = await editor(raced);
            await h.ev(`${closeBtn}?.click()`);
            const closed = await polishWaitFor(h, `document.querySelector('${tabSel(raced)}') == null`, WAIT_MS);
            return [asked && still.notes.includes(`note:${raced}`) && closed, { asked, stillOpen: still.notes, closed }];
        });

        // --- a new note (board NewNote): Ctrl+P Notes, a query no note matches, Enter on "New note"
        // the stamp keeps the query off every other note, and lets teardown delete the one saved
        const newTitle = `Follow-ups ${ctx.stamp}`;
        const NEW_ROW_SELECTED = `${PALETTE}?.querySelector('[data-note-new]')?.getAttribute('aria-selected') === 'true'`;
        const NEW_EDITING = `document.querySelector('[data-note-tab^="new:"][data-note-mode="edit"]') != null`;
        const shownNewRef = () => page(h, `const a = ws(${A}).active; return a?.startsWith("note:new:") ? a.slice(5) : null;`);
        const newNote = async () => {
            const opened = await openPalette(h);
            await h.ev(`${PALETTE}?.querySelector('[data-palette-scope="notes"]')?.click()`);
            await h.ev(setInputExpr(PALETTE_INPUT, newTitle));
            const onRow = await polishWaitFor(h, NEW_ROW_SELECTED, WAIT_MS);
            await h.ev(paletteKey("Enter"));
            const editing = await polishWaitFor(h, `!${PALETTE_INPUT} && ${NEW_EDITING}`, WAIT_MS);
            return { opened, onRow, editing, ref: await shownNewRef() };
        };

        await step("16. Enter on New note opens a blank editing tab titled with the query", async () => {
            const o = await newNote();
            await polishNap(SETTLE_MS);
            const f = o.ref == null ? null : await editor(o.ref);
            const label = o.ref == null ? null : await h.ev(`document.querySelector('${tabSel(o.ref)} [role="tab"]')?.getAttribute("aria-label") ?? null`);
            await h.shot("cdp-shots/note-tab-new.png");
            const ok =
                o.opened &&
                o.onRow &&
                o.editing &&
                f?.mode === "edit" &&
                f.title === newTitle &&
                f.body === "" &&
                f.status === "New note · not saved yet" &&
                f.inField &&
                label === `Note · ${newTitle}`;
            return [ok, { ...o, label, ...f }];
        });

        await step("17. Esc on the untyped new note closes its tab on one press", async () => {
            const ref = await shownNewRef();
            if (ref == null) return [false, "no new note tab is shown"];
            await h.ev(keyAt(field(ref, "body"), "Escape"));
            const closed = await polishWaitFor(h, `document.querySelector('${tabSel(ref)}') == null`, WAIT_MS);
            const notes = await page(h, `return noteKeys(${A});`);
            return [closed && !notes.includes(`note:${ref}`), { ref, closed, notes }];
        });

        await step("18. typed in, the new note's first Esc asks and keeps the tab, the second closes it", async () => {
            const o = await newNote();
            if (o.ref == null) return [false, o];
            await h.ev(typeInto(field(o.ref, "body"), "Ask about the backup window."));
            await h.ev(keyAt(field(o.ref, "body"), "Escape"));
            const armed = await waitEditor(o.ref, ESC_ARM);
            const asked = await editor(o.ref);
            await h.ev(keyAt(field(o.ref, "body"), "Escape"));
            const closed = await polishWaitFor(h, `document.querySelector('${tabSel(o.ref)}') == null`, WAIT_MS);
            const ok = o.editing && armed && asked.notes.includes(`note:${o.ref}`) && asked.footer.includes("esc again discards your changes") && closed;
            return [ok, { ...o, armed, stillOpen: asked.notes, footer: asked.footer, closed }];
        });

        await step("19. Ctrl+Enter saves the new note: its tab becomes note:<id> in place, still editing", async () => {
            const o = await newNote();
            if (o.ref == null) return [false, o];
            const at = await page(h, `return ws(${A}).tabs.findIndex((t) => M.tabKey(t) === "note:${o.ref}");`);
            const body = "- Ask about the backup window.\n- Re-measure after the restart.";
            await h.ev(typeInto(field(o.ref, "body"), body));
            await h.ev(keyAt(field(o.ref, "body"), "Enter", CTRL));
            const rekeyed = await polishWaitFor(h, `document.querySelector('${tabSel(o.ref)}') == null`, WAIT_MS);
            const p = await page(h, `const w = ws(${A}); return { keys: w.tabs.map(M.tabKey), active: w.active };`);
            const id = p.active?.startsWith("note:") && !p.active.startsWith("note:new:") ? p.active.slice(5) : null;
            const editing = id != null && (await waitMode(id, "edit"));
            const f = id == null ? null : await editor(id);
            const stored = id == null ? null : await listed(id);
            const ok =
                o.editing &&
                rekeyed &&
                id != null &&
                p.keys.indexOf(`note:${id}`) === at &&
                !p.keys.includes(`note:${o.ref}`) &&
                editing &&
                f?.status === "Editing" &&
                f.body === body &&
                stored?.title === newTitle &&
                stored?.body === body;
            return [ok, { ...o, at, rekeyed, ...p, id, editing, status: f?.status, storedTitle: stored?.title }];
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
        await step("close the palette", () => h.ev(`!!${PALETTE_INPUT} && ${PEEKS_ESC}`));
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
