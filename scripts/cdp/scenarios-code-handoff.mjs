// Code surface review fixes: code-handoff. The path bar's and the review bar's popovers (F3), Blame outside the
// source editor (F8), the review list and Copy review keeping the review (F13), and the absolute path a
// reference hands over (F24). The repo is opened by path, outside the registry, so no agent matches it and both
// senders take their clipboard path, until the last steps give it two: both senders' agent list by key (W3-59), and
// the sent note a send to one leaves (W3-60).
import { restoreRoster, setRoster } from "./agent-page-fixtures.mjs";
import { codeEval, makeCodeRepo, openFileInCode, openFolderInCode, removeCodeRepo } from "./scenarios-code-kit.mjs";
import { polishWaitFor } from "./scenarios-shared.mjs";

const SOURCE = "src/x.py";
const README = "README.md";
const SEND = `document.querySelector('[data-code-send-to-agent]')`;
const SEND_LINE = `document.querySelector('[data-code-send-line]')`;
const SEND_NOTE = `${SEND}?.parentElement?.querySelector('input')`;
const REVIEW_SEND = `document.querySelector('[data-code-review-send]')`;
const REVIEW_PICKER = `${REVIEW_SEND}?.parentElement?.querySelector('[data-code-agent-picker-empty]')`;
const REVIEW_COUNT = `document.querySelector('[data-code-review-count]')`;
const REVIEW_LIST = `document.querySelector('[data-code-review-list]')`;
const SENT_NOTE = `document.querySelector('[data-comment-sent-note]')`;
const BLAME_TOGGLE = `document.querySelector('[data-code-blame-toggle]')`;
const ESCAPE = `window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', bubbles: true, cancelable: true }))`;
const ALT_SHIFT_M = `window.dispatchEvent(new KeyboardEvent('keydown', { key: 'M', code: 'KeyM', altKey: true, shiftKey: true, bubbles: true, cancelable: true }))`;

const CARET_LINE = 5;
const MAX_TABS = 80; // more than the stops between the review bar and the path bar
const LIST_ROWS = `[data-code-agent-row], [data-code-agent-picker-empty]`;
// a closing list keeps its rows through its exit, inert
const REVIEW_SEND_OPEN = `!!${REVIEW_SEND}?.parentElement?.querySelector(":not([inert]) > [data-code-agent-row]")`;
const ALT = 1; // CDP Input.dispatchKeyEvent modifier bitmask
const SHIFT = 8;
const KEYS = {
    ArrowDown: { key: "ArrowDown", code: "ArrowDown", windowsVirtualKeyCode: 40 },
    ArrowUp: { key: "ArrowUp", code: "ArrowUp", windowsVirtualKeyCode: 38 },
    Enter: { key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, text: "\r" },
    Escape: { key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 },
    Tab: { key: "Tab", code: "Tab", windowsVirtualKeyCode: 9 },
    Backspace: { key: "Backspace", code: "Backspace", windowsVirtualKeyCode: 8 },
    M: { key: "M", code: "KeyM", windowsVirtualKeyCode: 77 },
};
const nap = (ms) => new Promise((r) => setTimeout(r, ms));

// a real key, so it goes where the focus is; `repeats` holds it down for that many auto-repeats, with
// `onDown` run after each of them and after the press itself
async function press(h, name, { modifiers = 0, repeats = 0, onDown } = {}) {
    const { text, ...key } = KEYS[name];
    for (let i = 0; i <= repeats; i++) {
        await h.cdp("Input.dispatchKeyEvent", { type: text ? "keyDown" : "rawKeyDown", ...key, text, modifiers, autoRepeat: i > 0 });
        await onDown?.();
    }
    await h.cdp("Input.dispatchKeyEvent", { type: "keyUp", ...key, modifiers });
    await nap(100);
}

async function clickOn(h, el) {
    const pt = await h.ev(`(() => { const b = ${el}.getBoundingClientRect(); return { x: b.left + b.width / 2, y: b.top + b.height / 2 }; })()`);
    for (const type of ["mousePressed", "mouseReleased"]) {
        await h.cdp("Input.dispatchMouseEvent", { type, x: pt.x, y: pt.y, button: "left", clickCount: 1 });
    }
    await nap(100);
}

// where the focus is, the word the editor's caret is on, whether the file has unsaved edits, and who was sent to
function handoffState(h) {
    return codeEval(
        h,
        `
        const { globalStore } = await mod("app/store/jotaiStore.ts");
        const { codeDraftsAtom } = await mod("app/view/code/codestore.ts");
        const { codeEditorWordAtCursor } = await mod("app/view/code/codeviewer.tsx");
        const el = document.activeElement;
        const focusOf = () => {
            if (el?.closest(".monaco-editor")) return "editor";
            if (el?.matches("[data-code-agent-row]")) return el.getAttribute("data-code-agent-row");
            if (el?.matches("[data-code-agent-picker-empty]")) return "empty";
            if (el === ${SEND}) return "send";
            if (el === ${REVIEW_SEND}) return "review-send";
            if (el === ${REVIEW_COUNT}) return "review-count";
            if (el?.closest("[data-code-review-list]")) return "comment";
            return el?.tagName ?? null;
        };
        return {
            focus: focusOf(),
            caret: codeEditorWordAtCursor()?.word ?? null,
            unsaved: globalStore.get(codeDraftsAtom).size > 0,
            sentTo: (window.__handoffSent ?? []).join(),
        };
    `
    );
}

async function caretInEditor(h) {
    await codeEval(
        h,
        `
        const { goToLine } = await mod("app/view/code/codestore.ts");
        await until(() => document.querySelector(".monaco-editor .view-line") != null);
        goToLine(${CARET_LINE});
        await nap(200);
        document.querySelector(".monaco-editor .native-edit-context, .monaco-editor textarea")?.focus();
    `
    );
    return handoffState(h);
}

const inEditor = (s) => s?.focus === "editor" && s.caret === `value_${CARET_LINE}` && s.unsaved === false;
const listClosed = async (h) => (await polishWaitFor(h, `document.querySelector("${LIST_ROWS}") == null`, 3000)) === true;

// a real click at the top-left of the code surface: it lands on the backdrop when one is up
async function clickOutside(h) {
    const pt = await h.ev(`(() => {
        const b = document.querySelector('[data-code-tree]')?.getBoundingClientRect();
        return b ? { x: b.left + 20, y: b.bottom - 20 } : { x: 40, y: 400 };
    })()`);
    for (const type of ["mousePressed", "mouseReleased"]) {
        await h.cdp("Input.dispatchMouseEvent", { type, x: pt.x, y: pt.y, button: "left", clickCount: 1 });
    }
}

// both ways out of a popover: an outside click, then Esc after reopening it
async function closesBothWays(h, open, shown) {
    await h.ev(open);
    const first = (await polishWaitFor(h, `!!(${shown})`, 3000)) === true;
    await clickOutside(h);
    const byClick = (await polishWaitFor(h, `!(${shown})`, 3000)) === true;
    await h.ev(open);
    const second = (await polishWaitFor(h, `!!(${shown})`, 3000)) === true;
    await h.ev(ESCAPE);
    const byEsc = (await polishWaitFor(h, `!(${shown})`, 3000)) === true;
    return { first, byClick, second, byEsc, ok: first && byClick && second && byEsc };
}

// the open project's comments, set through the app's store; the inline input is code-review's to check
function seedComments(h, comments) {
    return codeEval(
        h,
        `
        const { globalStore } = await mod("app/store/jotaiStore.ts");
        const { codeProjectAtom } = await mod("app/view/code/codestore.ts");
        const { codeReviewsAtom } = await mod("app/view/code/codereviewstore.ts");
        const key = globalStore.get(codeProjectAtom)?.path;
        if (key == null) return false;
        globalStore.set(codeReviewsAtom, (r) => new Map(r).set(key, ${JSON.stringify(comments)}));
        return true;
    `
    );
}

export const codeHandoff = {
    name: "code-handoff",
    surface: "code",
    async arrange() {
        const lines = Array.from({ length: 20 }, (_, i) => `value_${i + 1} = ${i + 1}`).join("\n") + "\n";
        const readme = ["# Handoff", "", "First paragraph.", "", "Second paragraph."].join("\n") + "\n";
        try {
            return { dir: makeCodeRepo({ [SOURCE]: lines, [README]: readme }) };
        } catch (e) {
            return { arrangeError: String(e?.message ?? e) };
        }
    },
    async assert(h, ctx) {
        if (ctx.arrangeError) return [{ step: "code-handoff: arrange the temp repo", ok: false, detail: ctx.arrangeError }];
        const steps = [];
        const rec = (step, ok, detail) => steps.push({ step: `code-handoff: ${step}`, ok, detail });

        const loaded = await openFolderInCode(h, ctx.dir);
        const opened = loaded && (await openFileInCode(h, SOURCE));
        rec("open the temp repo and src/x.py", opened === true, `loaded=${loaded} opened=${opened}`);
        if (!opened) return steps;

        const sendShown = `!!${SEND_LINE}`;
        const send = await closesBothWays(h, `${SEND}?.click()`, sendShown);
        await h.shot("cdp-shots/code-handoff-send-closed.png");
        rec("Send to agent closes on an outside click and on Esc", send.ok, JSON.stringify(send));

        const seeded = await seedComments(h, [
            { id: "h1", path: SOURCE, startLine: 3, endLine: 3, anchor: "value_3 = 3", note: "three" },
            { id: "h2", path: SOURCE, startLine: 12, endLine: 14, anchor: "value_12 = 12", note: "twelve to fourteen" },
        ]);
        const counted = await polishWaitFor(h, `${REVIEW_COUNT}?.getAttribute('data-code-review-count') === "2"`, 3000);
        const review = await closesBothWays(h, `${REVIEW_SEND}?.click()`, REVIEW_PICKER);
        await h.shot("cdp-shots/code-handoff-review-closed.png");
        rec("Send review closes on an outside click and on Esc", seeded && counted && review.ok, JSON.stringify({ seeded, counted, ...review }));

        await h.ev(ALT_SHIFT_M);
        const openedByKey = (await polishWaitFor(h, `!!(${REVIEW_PICKER})`, 3000)) === true;
        await h.goto("cockpit");
        await h.goto("code");
        await polishWaitFor(h, `!!${REVIEW_COUNT}`, 5000);
        await new Promise((r) => setTimeout(r, 400));
        const stillOpen = await h.ev(`!!(${REVIEW_PICKER})`);
        await h.shot("cdp-shots/code-handoff-review-after-return.png");
        rec("Send review is closed after leaving Code and coming back", openedByKey && stillOpen === false, JSON.stringify({ openedByKey, stillOpen }));

        const readme = await openFileInCode(h, README);
        const preview = await codeEval(
            h,
            `
            const { globalStore } = await mod("app/store/jotaiStore.ts");
            const { codeViewModeAtom } = await mod("app/view/code/codestore.ts");
            const { codeBlameOnAtom } = await mod("app/view/code/codeblamestore.ts");
            globalStore.set(codeViewModeAtom, "preview");
            globalStore.set(codeBlameOnAtom, true);
            await nap(300);
            return { pressed: ${BLAME_TOGGLE}?.getAttribute("aria-pressed"), column: !!document.querySelector("[data-code-blame-column]") };
        `
        );
        await h.shot("cdp-shots/code-handoff-blame-preview.png");
        await h.ev(`${BLAME_TOGGLE}?.click()`);
        const shown = await polishWaitFor(
            h,
            `${BLAME_TOGGLE}?.getAttribute("aria-pressed") === "true" && !!document.querySelector("[data-code-blame-column]") && !!document.querySelector(".monaco-editor .view-line")`,
            8000
        );
        const mode = await codeEval(
            h,
            `
            const { globalStore } = await mod("app/store/jotaiStore.ts");
            const { codeViewModeAtom } = await mod("app/view/code/codestore.ts");
            return globalStore.get(codeViewModeAtom);
        `
        );
        await h.shot("cdp-shots/code-handoff-blame-source.png");
        rec(
            "Blame in markdown Preview is not pressed, and a click shows Source with the blame column",
            readme === true && preview?.pressed === "false" && preview?.column === false && shown === true && mode === "source",
            JSON.stringify({ readme, preview, shown, mode })
        );
        await codeEval(
            h,
            `
            const { globalStore } = await mod("app/store/jotaiStore.ts");
            const { codeBlameOnAtom } = await mod("app/view/code/codeblamestore.ts");
            globalStore.set(codeBlameOnAtom, false);
        `
        );

        await h.ev(`${REVIEW_COUNT}?.click()`);
        const rows = `[...(${REVIEW_LIST}?.querySelectorAll('[data-code-review-row]') ?? [])].map((r) => r.getAttribute('data-code-review-row'))`;
        const listed = (await polishWaitFor(h, `${rows}.length === 2`, 3000)) === true;
        const before = await h.ev(rows);
        await h.shot("cdp-shots/code-handoff-review-list.png");
        await h.ev(`${REVIEW_LIST}?.querySelector('[aria-label="Delete comment"]')?.click()`);
        const left = (await polishWaitFor(h, `${rows}.length === 1 && ${REVIEW_COUNT}?.getAttribute('data-code-review-count') === "1"`, 3000)) === true;
        const after = await h.ev(rows);
        await h.shot("cdp-shots/code-handoff-review-list-deleted.png");
        rec(
            "the review list shows two comments and deleting one leaves one",
            listed && left && before?.[0] === `${SOURCE}:L3` && before?.[1] === `${SOURCE}:L12-L14` && after?.[0] === `${SOURCE}:L12-L14`,
            JSON.stringify({ before, after })
        );
        await h.ev(ESCAPE);
        await polishWaitFor(h, `!${REVIEW_LIST}`, 3000);

        // the clipboard is stubbed: a CDP session does not give the page the focus a real write needs
        const STUB = `const clip = navigator.clipboard; let wrote = null;
            Object.defineProperty(clip, 'writeText', { configurable: true, value: (t) => { wrote = t; return Promise.resolve(); } });`;
        await h.ev(`${REVIEW_SEND}?.click()`);
        await polishWaitFor(h, `!!(${REVIEW_PICKER})`, 3000);
        const copied = await h.ev(`(async () => {
            ${STUB}
            (${REVIEW_PICKER})?.click();
            for (let i = 0; i < 20 && wrote == null; i++) await new Promise((r) => setTimeout(r, 50));
            await new Promise((r) => setTimeout(r, 150));
            delete clip.writeText;
            return { wrote, label: ${REVIEW_SEND}?.textContent?.trim(), count: ${REVIEW_COUNT}?.getAttribute('data-code-review-count') ?? null };
        })()`);
        await h.shot("cdp-shots/code-handoff-review-copied.png");
        rec(
            "Copy review keeps the count and shows Copied",
            copied?.count === "1" && copied?.label === "Copied" && /Checkout: /.test(copied?.wrote ?? "") && /L12-L14/.test(copied?.wrote ?? ""),
            JSON.stringify(copied)
        );

        await openFileInCode(h, SOURCE);
        await h.ev(`${SEND}?.click()`);
        await polishWaitFor(h, sendShown, 3000);
        const reference = await h.ev(`(async () => {
            const composed = ${SEND_LINE}?.textContent ?? null;
            ${STUB}
            ${SEND}?.parentElement?.querySelector('[data-code-agent-picker-empty]')?.click();
            for (let i = 0; i < 20 && wrote == null; i++) await new Promise((r) => setTimeout(r, 50));
            delete clip.writeText;
            return { composed, wrote };
        })()`);
        await h.shot("cdp-shots/code-handoff-copy-reference.png");
        const abs = await codeEval(
            h,
            `
            const { globalStore } = await mod("app/store/jotaiStore.ts");
            const { codeProjectAtom } = await mod("app/view/code/codestore.ts");
            const { joinRepoPath } = await mod("util/paths.ts");
            return joinRepoPath(globalStore.get(codeProjectAtom).path, ${JSON.stringify(SOURCE)});
        `
        );
        rec(
            "Copy reference puts the absolute path on the clipboard",
            typeof abs === "string" && reference?.wrote === `look at ${abs}` && reference?.composed === reference?.wrote,
            JSON.stringify({ abs, ...reference })
        );

        await h.cdp("Emulation.setFocusEmulationEnabled", { enabled: true });
        await clickOn(h, SEND);
        const noAgent = await handoffState(h);
        await press(h, "Escape");
        const noAgentClosed = await listClosed(h);
        const noAgentBack = await handoffState(h);
        rec(
            "with no agent running the list's one button takes the focus, and Esc gives it back to the button that opened it",
            noAgent?.focus === "empty" && noAgentClosed && noAgentBack?.focus === "send",
            JSON.stringify({ noAgent, noAgentClosed, noAgentBack })
        );

        const project = await codeEval(
            h,
            `
            const { globalStore } = await mod("app/store/jotaiStore.ts");
            const { codeProjectAtom } = await mod("app/view/code/codestore.ts");
            const { RpcApi } = await mod("app/store/wshclientapi.ts");
            window.__handoffSent = [];
            window.__handoffRpc = { prompt: RpcApi.AgentPromptCommand, write: RpcApi.CodeReviewWriteCommand };
            RpcApi.AgentPromptCommand = async (_c, data) => { window.__handoffSent.push(data.blockid); };
            RpcApi.CodeReviewWriteCommand = async () => ({ path: "C:/handoff/review.md" });
            return globalStore.get(codeProjectAtom).name;
        `
        );
        const agent = (id) => ({ id, name: id, task: id, state: "idle", agent: "claude", project, blockId: `${id}-block` });
        await setRoster(h, [agent("first"), agent("second")]);

        const start = await caretInEditor(h);
        await press(h, "M", { modifiers: ALT | SHIFT });
        const byKey = await handoffState(h);
        await h.shot("cdp-shots/code-handoff-menu-by-key.png");
        await press(h, "Escape");
        const escClosed = await listClosed(h);
        const afterEsc = await handoffState(h);
        rec(
            "Alt+Shift+M puts the focus on the first agent, and Esc puts the caret back in the editor",
            inEditor(start) && byKey?.focus === "first" && escClosed && inEditor(afterEsc),
            JSON.stringify({ start, byKey, escClosed, afterEsc })
        );

        await caretInEditor(h);
        await press(h, "M", { modifiers: ALT | SHIFT });
        const reopened = await handoffState(h);
        await press(h, "M", { modifiers: ALT | SHIFT });
        const againClosed = await listClosed(h);
        const afterAgain = await handoffState(h);
        rec(
            "Alt+Shift+M again closes the list and puts the caret back in the editor",
            reopened?.focus === "first" && againClosed && inEditor(afterAgain),
            JSON.stringify({ reopened, againClosed, afterAgain })
        );
        // before W3-59 the second press left it open
        await h.ev(ESCAPE);

        await caretInEditor(h);
        const held = [];
        await press(h, "M", { modifiers: ALT | SHIFT, repeats: 5, onDown: async () => held.push(await h.ev(REVIEW_SEND_OPEN)) });
        const released = await h.ev(REVIEW_SEND_OPEN);
        const afterHold = await handoffState(h);
        await h.shot("cdp-shots/code-handoff-held.png");
        await press(h, "M", { modifiers: ALT | SHIFT });
        const heldClosed = await listClosed(h);
        const afterHeldClose = await handoffState(h);
        rec(
            "holding Alt+Shift+M opens the list once and it stays open, and the next press closes it",
            held.length === 6 && held.every((open) => open === true) && released === true && afterHold?.focus === "first" && heldClosed && inEditor(afterHeldClose),
            JSON.stringify({ held, released, afterHold, heldClosed, afterHeldClose })
        );
        if (!heldClosed) await press(h, "Escape");

        const commentsClosed = async () => (await polishWaitFor(h, `!${REVIEW_LIST}`, 3000)) === true;
        // a list a failed step left open would fail the steps after it too
        const closeLeftovers = async () => {
            for (let i = 0; i < 2 && (await h.ev(`!!${REVIEW_LIST} || document.querySelector("${LIST_ROWS}") != null`)); i++) {
                await press(h, "Escape");
                await polishWaitFor(h, `!${REVIEW_LIST} && document.querySelector("${LIST_ROWS}") == null`, 1000);
            }
        };
        const overComments = async (openComments) => {
            await caretInEditor(h);
            await openComments();
            const opened = (await polishWaitFor(h, `!!${REVIEW_LIST}`, 3000)) === true;
            const from = (await handoffState(h))?.focus;
            await press(h, "M", { modifiers: ALT | SHIFT });
            const alone = (await polishWaitFor(h, `!${REVIEW_LIST} && ${REVIEW_SEND_OPEN}`, 3000)) === true;
            const on = (await handoffState(h))?.focus;
            await h.shot("cdp-shots/code-handoff-over-comments.png");
            await press(h, "Escape");
            const closed = (await listClosed(h)) && (await commentsClosed());
            const back = await handoffState(h);
            await closeLeftovers();
            return { ok: opened && alone && on === "first" && closed, opened, from, alone, on, closed, back };
        };
        const fromEditor = await overComments(() => h.ev(`${REVIEW_COUNT}?.click()`));
        const fromRow = await overComments(async () => {
            await clickOn(h, REVIEW_COUNT);
            await polishWaitFor(h, `!!${REVIEW_LIST}`, 3000);
            await press(h, "Tab");
        });
        rec(
            "Alt+Shift+M over the comment list leaves only the send list, on its first row, and Esc gives the focus back to where it was before the comment list",
            fromEditor.ok && fromEditor.from === "editor" && inEditor(fromEditor.back) && fromRow.ok && fromRow.from === "comment" && fromRow.back?.focus === "review-count",
            JSON.stringify({ fromEditor, fromRow })
        );

        await caretInEditor(h);
        await press(h, "M", { modifiers: ALT | SHIFT });
        await press(h, "Tab", { modifiers: SHIFT });
        await press(h, "Tab", { modifiers: SHIFT });
        const onCount = (await handoffState(h))?.focus;
        await press(h, "Enter");
        const onlyComments = (await polishWaitFor(h, `!!${REVIEW_LIST} && document.querySelector("${LIST_ROWS}") == null`, 3000)) === true;
        const overSend = await handoffState(h);
        await h.shot("cdp-shots/code-handoff-comments-over-send.png");
        await press(h, "Escape");
        const noneOpen = (await listClosed(h)) && (await commentsClosed());
        rec(
            "opening the comment list from its button closes the send list and keeps the focus on the button",
            onCount === "review-count" && onlyComments && overSend?.focus === "review-count" && noneOpen,
            JSON.stringify({ onCount, onlyComments, overSend, noneOpen })
        );
        await closeLeftovers();

        // the list opens over the editor's focus when nothing clicks its button, and over the button's when a click does
        const oneList = async (openSendList) => {
            await caretInEditor(h);
            await openSendList();
            const opened = (await polishWaitFor(h, `!!${SEND_LINE} && document.activeElement?.matches("${LIST_ROWS}")`, 3000)) === true;
            await press(h, "M", { modifiers: ALT | SHIFT });
            const alone = (await polishWaitFor(h, `!${SEND_LINE} && !!${REVIEW_SEND}?.parentElement?.querySelector("${LIST_ROWS}")`, 3000)) === true;
            const inReview = await h.ev(`${REVIEW_SEND}?.parentElement?.contains(document.activeElement) === true`);
            const on = (await handoffState(h))?.focus;
            await h.shot("cdp-shots/code-handoff-one-list.png");
            await press(h, "Escape");
            const closed = await listClosed(h);
            const back = await handoffState(h);
            return { ok: opened && alone && inReview && on === "first" && closed, opened, alone, inReview, on, closed, back };
        };
        const overButton = await oneList(() => clickOn(h, SEND));
        const overEditor = await oneList(() => h.ev(`${SEND}?.click()`));
        rec(
            "Alt+Shift+M over Send to agent's list leaves only the review list, on its first row, and Esc gives the focus back to where it started",
            overButton.ok && overButton.back?.focus === "send" && overEditor.ok && inEditor(overEditor.back),
            JSON.stringify({ overButton, overEditor })
        );

        // a list's backdrop stops a click on another list's button, but not the keyboard
        const tabTo = async (el, modifiers = 0) => {
            for (let i = 0; i < MAX_TABS; i++) {
                if (await h.ev(`${el} != null && document.activeElement === ${el}`)) return true;
                await press(h, "Tab", { modifiers });
            }
            return false;
        };
        const openLists = `[${SEND_LINE} && "agent", ${REVIEW_LIST} && "comments", ${REVIEW_SEND}?.parentElement?.querySelector("${LIST_ROWS}") && "review"].filter(Boolean).join()`;
        const onlyOpen = async (name) => {
            await polishWaitFor(h, `${openLists} === "${name}"`, 3000);
            return { lists: await h.ev(openLists), note: await h.ev(`${SEND_NOTE}?.value ?? null`), ...(await handoffState(h)) };
        };
        await caretInEditor(h);
        await clickOn(h, SEND);
        const onNote = await tabTo(SEND_NOTE, SHIFT);
        await h.cdp("Input.insertText", { text: "kept note" });
        const toCount = await tabTo(REVIEW_COUNT, SHIFT);
        await press(h, "Enter");
        const overAgent = await onlyOpen("comments");
        await h.shot("cdp-shots/code-handoff-comments-over-agent.png");
        await press(h, "Escape");
        const overAgentClosed = await onlyOpen("");
        await closeLeftovers();
        rec(
            "the comment list opened by key over Send to agent's list is the only one open, and Esc closes it with the focus on its button",
            onNote && toCount && overAgent.lists === "comments" && overAgent.focus === "review-count" && overAgentClosed.lists === "" && overAgentClosed.focus === "review-count",
            JSON.stringify({ onNote, toCount, overAgent, overAgentClosed })
        );

        // held down: the repeats land on the row that takes the focus, and must neither pick it nor reach the file
        const agentOver = async (openFirst, name) => {
            await h.ev(`${REVIEW_COUNT}?.focus()`);
            await openFirst();
            const first = await onlyOpen(name);
            const toSend = await tabTo(SEND);
            await press(h, "Enter", { repeats: 3 });
            const over = await onlyOpen("agent");
            await h.shot(`cdp-shots/code-handoff-agent-over-${name}.png`);
            await press(h, "Escape");
            const closed = await onlyOpen("");
            await closeLeftovers();
            const ok =
                first.lists === name && toSend && over.lists === "agent" && over.note === "kept note" && over.focus === "first" && closed.lists === "" && closed.focus === "review-count" && closed.unsaved === false && closed.sentTo === "";
            return { ok, first, toSend, over, closed };
        };
        const agentOverComments = await agentOver(() => press(h, "Enter"), "comments");
        const agentOverReview = await agentOver(() => press(h, "M", { modifiers: ALT | SHIFT }), "review");
        rec(
            "Send to agent opened by key over either review list is the only one open, still holds its note, and Esc gives the focus back to where it was before the first list",
            agentOverComments.ok && agentOverReview.ok,
            JSON.stringify({ agentOverComments, agentOverReview })
        );
        await clickOn(h, SEND);
        await tabTo(SEND_NOTE, SHIFT); // Tab into a field selects its text
        await press(h, "Backspace");
        const noteCleared = (await onlyOpen("agent")).note === "";
        await press(h, "Escape");
        const agentClosed = (await onlyOpen("")).lists === "";
        rec("the note is cleared and every list closed", noteCleared && agentClosed, JSON.stringify({ noteCleared, agentClosed }));

        // a list's backdrop goes as it closes, while its rows stay through the exit
        const holdEnter = async (button, opensOn) => {
            const open = `${button}?.parentElement?.querySelector(":scope > .fixed") != null`;
            await caretInEditor(h);
            await h.ev(`${button}?.focus()`);
            const samples = [];
            await press(h, "Enter", { repeats: 5, onDown: async () => samples.push(await h.ev(open)) });
            const after = { open: await h.ev(open), ...(await handoffState(h)) };
            const ok = samples.length === 6 && samples.every((o) => o === true) && after.open === true && after.focus === opensOn && after.unsaved === false && after.sentTo === "";
            return { ok, samples, after };
        };
        const heldCount = await holdEnter(REVIEW_COUNT, "review-count");
        await h.shot("cdp-shots/code-handoff-held-enter.png");
        await press(h, "Enter");
        const countAgain = await onlyOpen("");
        await closeLeftovers();
        const heldReview = await holdEnter(REVIEW_SEND, "first");
        await closeLeftovers();
        const heldAgent = await holdEnter(SEND, "first");
        await closeLeftovers();
        rec(
            "holding Enter on each list's button opens its list once and it stays open, and the next Enter on the comment count closes it",
            heldCount.ok && countAgain.lists === "" && countAgain.focus === "review-count" && countAgain.unsaved === false && heldReview.ok && heldAgent.ok,
            JSON.stringify({ heldCount, countAgain, heldReview, heldAgent })
        );

        // the close gives the focus back to the button that opened the list, so the repeats land on it again
        const holdEnterToClose = async (button, name) => {
            const open = `${button}?.parentElement?.querySelector(":scope > .fixed") != null`;
            await caretInEditor(h);
            await h.ev(`${button}?.focus()`);
            await press(h, "Enter");
            const first = await onlyOpen(name);
            const toButton = await tabTo(button, SHIFT);
            const openBefore = await h.ev(open);
            const samples = [];
            await press(h, "Enter", { repeats: 5, onDown: async () => samples.push(await h.ev(open)) });
            await h.shot(`cdp-shots/code-handoff-held-enter-closes-${name}.png`);
            const after = await onlyOpen("");
            await closeLeftovers();
            const ok =
                first.lists === name && first.focus === "first" && toButton && openBefore === true && samples.length === 6 && samples.every((o) => o === false) && after.lists === "" && after.unsaved === false && after.sentTo === "";
            return { ok, first, toButton, openBefore, samples, after };
        };
        const closedReview = await holdEnterToClose(REVIEW_SEND, "review");
        const closedAgent = await holdEnterToClose(SEND, "agent");
        rec(
            "holding Enter on the button of an open agent list closes the list once and it stays closed, with nothing sent",
            closedReview.ok && closedAgent.ok,
            JSON.stringify({ closedReview, closedAgent })
        );

        await clickOn(h, SEND);
        const walk = [(await handoffState(h))?.focus];
        for (const key of ["ArrowDown", "ArrowDown", "ArrowUp"]) {
            await press(h, key);
            walk.push((await handoffState(h))?.focus);
        }
        await press(h, "Tab", { modifiers: SHIFT });
        const note = [(await handoffState(h))?.focus];
        await press(h, "ArrowDown");
        note.push((await handoffState(h))?.focus);
        await h.shot("cdp-shots/code-handoff-menu-note.png");
        await clickOutside(h);
        const outsideClosed = await listClosed(h);
        const afterOutside = await handoffState(h);
        rec(
            "Send to agent: Up and Down wrap over the agents, Shift+Tab reaches the note, and a click outside returns to the button",
            walk.join() === "first,second,first,second" && note.join() === "INPUT,INPUT" && outsideClosed && afterOutside?.focus === "send",
            JSON.stringify({ walk, note, outsideClosed, afterOutside })
        );

        const comment = [{ id: "h3", path: SOURCE, startLine: 3, endLine: 3, anchor: "value_3 = 3", note: "three" }];
        await seedComments(h, comment);
        await caretInEditor(h);
        await press(h, "M", { modifiers: ALT | SHIFT });
        await press(h, "ArrowDown");
        // held past the auto-repeat delay, so the repeats come after the focus is back in the editor
        await press(h, "Enter", { repeats: 3 });
        const keySent = (await polishWaitFor(h, `${REVIEW_COUNT} == null`, 3000)) === true;
        const afterSend = await handoffState(h);
        await h.shot("cdp-shots/code-handoff-menu-sent.png");
        rec(
            "Alt+Shift+M, Down, Enter sends the review to the second agent, with the file unchanged and the caret in the editor",
            keySent && afterSend?.sentTo === "second-block" && inEditor(afterSend),
            JSON.stringify({ keySent, afterSend })
        );

        const noted = (await polishWaitFor(h, `${SENT_NOTE}?.textContent?.includes("Sent 1 comment to second") === true`, 3000)) === true;
        const noteText = await h.ev(`${SENT_NOTE}?.textContent ?? null`);
        await h.shot("cdp-shots/code-handoff-sent-note.png");
        // the next comment, through the save the inline input uses
        await codeEval(
            h,
            `
            const { globalStore } = await mod("app/store/jotaiStore.ts");
            const { codeCommentDraftAtom, saveComment } = await mod("app/view/code/codereviewstore.ts");
            globalStore.set(codeCommentDraftAtom, { path: "${SOURCE}", startLine: 2, endLine: 2, anchor: "value_2 = 2" });
            saveComment("next");
        `
        );
        const noteGone = (await polishWaitFor(h, `${SENT_NOTE} == null`, 3000)) === true;
        rec(
            "after the send Code says Sent 1 comment to the agent, and the next comment takes it away",
            noted && noteGone,
            JSON.stringify({ noted, noteText, noteGone })
        );

        await seedComments(h, comment);
        await polishWaitFor(h, `!!${REVIEW_SEND}`, 3000);
        await clickOn(h, REVIEW_SEND);
        await press(h, "Enter");
        const clickSent = (await polishWaitFor(h, `${REVIEW_COUNT} == null`, 3000)) === true;
        const afterClickSend = await handoffState(h);
        rec(
            "a review sent from its button, which goes away with the bar, leaves the focus in the editor",
            clickSent && afterClickSend?.sentTo === "second-block,first-block" && inEditor(afterClickSend),
            JSON.stringify({ clickSent, afterClickSend })
        );

        await seedComments(h, comment);
        await polishWaitFor(h, `!!${REVIEW_COUNT}`, 3000);
        await clickOn(h, REVIEW_COUNT);
        await press(h, "M", { modifiers: ALT | SHIFT });
        await press(h, "Enter");
        const countSent = (await polishWaitFor(h, `${REVIEW_COUNT} == null`, 3000)) === true;
        const afterCountSend = await handoffState(h);
        rec(
            "a review sent over the comment list, whose button goes away with the bar, leaves the focus in the editor",
            countSent && afterCountSend?.sentTo === "second-block,first-block,first-block" && inEditor(afterCountSend),
            JSON.stringify({ countSent, afterCountSend })
        );

        // opened from the editor, the list gives the focus back there as it closes, with Enter still down. Last, since
        // a repeat that reaches the file leaves it edited
        await seedComments(h, comment);
        await polishWaitFor(h, `!!${REVIEW_SEND}`, 3000);
        await caretInEditor(h);
        await press(h, "M", { modifiers: ALT | SHIFT });
        const toReviewSend = await tabTo(REVIEW_SEND, SHIFT);
        const openSamples = [];
        await press(h, "Enter", { repeats: 5, onDown: async () => openSamples.push(await h.ev(REVIEW_SEND_OPEN)) });
        await h.shot("cdp-shots/code-handoff-held-enter-from-editor.png");
        const afterHeldFromEditor = await onlyOpen("");
        rec(
            "holding Enter on Send review, its list opened from the editor, closes the list once and types nothing into the file",
            toReviewSend &&
                openSamples.length === 6 &&
                openSamples.every((open) => open === false) &&
                afterHeldFromEditor.lists === "" &&
                afterHeldFromEditor.unsaved === false &&
                afterHeldFromEditor.sentTo === "second-block,first-block,first-block",
            JSON.stringify({ toReviewSend, openSamples, afterHeldFromEditor })
        );
        await closeLeftovers();
        return steps;
    },
    async teardown(h, ctx) {
        await h.cdp("Emulation.setFocusEmulationEnabled", { enabled: false }).catch(() => {});
        await restoreRoster(h).catch(() => {});
        await codeEval(
            h,
            `
            const { RpcApi } = await mod("app/store/wshclientapi.ts");
            if (window.__handoffRpc) {
                RpcApi.AgentPromptCommand = window.__handoffRpc.prompt;
                RpcApi.CodeReviewWriteCommand = window.__handoffRpc.write;
            }
            delete window.__handoffRpc;
            delete window.__handoffSent;
            // a key that reached the editor leaves a draft, which persists as a review does
            const { globalStore } = await mod("app/store/jotaiStore.ts");
            const { codeDraftsAtom } = await mod("app/view/code/codestore.ts");
            const dir = ${JSON.stringify(ctx?.dir ?? "")}.replace(/\\\\/g, "/").toLowerCase();
            globalStore.set(codeDraftsAtom, (d) => new Map([...d].filter(([k]) => dir === "" || !k.replace(/\\\\/g, "/").toLowerCase().startsWith(dir))));
        `
        ).catch(() => {});
        // reviews persist: a temp checkout's comments must not outlive it
        await codeEval(
            h,
            `
            const { globalStore } = await mod("app/store/jotaiStore.ts");
            const { codeReviewsAtom, codeSentNoteAtom } = await mod("app/view/code/codereviewstore.ts");
            const tmp = ${JSON.stringify(ctx?.dir ?? "")}.replace(/\\\\/g, "/").toLowerCase();
            globalStore.set(codeReviewsAtom, (r) => new Map([...r].filter(([k]) => tmp === "" || k.replace(/\\\\/g, "/").toLowerCase() !== tmp)));
            globalStore.set(codeSentNoteAtom, (n) => Object.fromEntries(Object.entries(n).filter(([k]) => tmp === "" || k.replace(/\\\\/g, "/").toLowerCase() !== tmp)));
        `
        ).catch(() => {});
        await h.goto("cockpit");
        if (ctx?.dir) removeCodeRepo(ctx.dir);
    },
};
