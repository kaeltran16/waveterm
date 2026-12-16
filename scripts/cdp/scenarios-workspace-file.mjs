// Scenario `workspace-file`: the workspace pane's File tab (Task 7 of docs/superpowers/plans/2026-11-17-workspace-pane.md;
// the File board; the Main, Diff and Image boards of docs/superpowers/plans/2026-11-19-file-tab-polish.md). The roster is a
// fixture claude agent A backed by a real tab with no controller, in the Rendered view, whose transcript's reply cites
// files of a temp git repo by absolute path, three with a line and one image, and a second agent B with no tabs. A click
// on a cited path opens a File tab holding the Code peek, landed on that line; Open in Code lands on the Code surface.
// Ctrl+Tab from B to A, and Space on A in the Cockpit, land on the transcript though A's pane shows a File tab; Esc in
// the card returns the keyboard to the pane and keeps the tab, on both hosts, and x closes it (Task 3 of
// docs/superpowers/plans/2026-12-16-keep-place-and-keys.md). The same session zoomed in the Cockpit draws the same tab
// beside Agent's mounted one, and a tab that throws shows its error in its own place and is drawn again by a click on
// it. The default view and the viewport are put back in teardown.

import { mkdirSync, mkdtempSync, rmSync, statSync, writeFileSync } from "node:fs";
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
import { gradientPng } from "./scenarios-code-editor.mjs";
import { git, polishNap, polishWaitFor } from "./scenarios-shared.mjs";

const NAME = "workspace-file";
const VIEWPORT = { width: 1600, height: 950, deviceScaleFactor: 1, mobile: false };
const WAIT_MS = 10_000;
// the first card also loads Monaco: with the machine at 100% CPU it landed 0.7 s past WAIT_MS
const FIRST_LOAD_MS = 30_000;
// longer than a tab's entrance and the card's view swap
const SETTLE_MS = 700;
const STATS_REL = "internal/stats/stats.go";
const STATS_LINES = 60;
const STATS_LINE = 41;
const DEDUPE_REL = "internal/dedupe/dedupe.go";
const DEDUPE_LINE = 4;
// committed in the seed, then changed in the working tree: one hunk well inside Normalize, so git labels it with the
// func line, adding a line too long for the 600 px pane's one row; the reply cites that added line
const GROUPS_REL = "internal/dedupe/groups.go";
const GROUPS_LINE = 13;
const GROUPS_HUNK_LABEL = "func Normalize(tags []string) []string {";
const GROUPS_SEED = [
    "package dedupe",
    "",
    'import "strings"',
    "",
    "// Normalize lowercases each tag and drops the blank ones.",
    GROUPS_HUNK_LABEL,
    "\tout := make([]string, 0, len(tags))",
    "\tfor _, t := range tags {",
    "\t\tt = strings.TrimSpace(t)",
    '\t\tif t == "" {',
    "\t\t\tcontinue",
    "\t\t}",
    "\t\tout = append(out, strings.ToLower(t))",
    "\t}",
    "\treturn out",
    "}",
    "",
];
const GROUPS_LONG =
    '\t\t// a tag folds to lower case so "Go", "go" and "GO" share one shelf, and a leading # never makes a second shelf of its own when the shelf is listed';
const GROUPS_CHANGED = [
    ...GROUPS_SEED.slice(0, GROUPS_LINE - 1),
    GROUPS_LONG,
    '\t\tout = append(out, strings.ToLower(strings.TrimPrefix(t, "#")))',
    ...GROUPS_SEED.slice(GROUPS_LINE),
];
const IMAGE_REL = "docs/shots/stats-panel.png";
// wider than the pane, so it shows scaled down to fit
const IMAGE_SIZE = { w: 1280, h: 800 };
const LINKS = 4;
const PROMPT = "Where does the tag count live?";
const ESC = { key: "Escape", code: "Escape", keyCode: 27 };
const KEY_X = { key: "x", code: "KeyX", keyCode: 88, text: "x" };

const PANE = `document.querySelector('aside[aria-label="Workspace"]')`;
const CARD = `${PANE}?.querySelector('[data-code-peek][data-peek-variant="tab"]')`;
const ZOOM_PANE = `document.querySelector('[data-cockpit-zoom-body] aside[aria-label="Workspace"]')`;
const ZOOM_CARD = `${ZOOM_PANE}?.querySelector('[data-code-peek][data-peek-variant="tab"]')`;
// each host's row, which names the side holding the keyboard (data-keyboard-side)
const AGENT_ROW = `document.querySelector("[data-cockpit-surface-wrap] [data-keyboard-side]")`;
const ZOOM_ROW = `document.querySelector("[data-cockpit-zoom-center]")?.parentElement`;
const TAB_ERROR = `${PANE}?.querySelector("[data-error-boundary]")`;
const THROWN = "workspace-file: this tab throws";
const tabSel = (key) => `[data-workspace-tab=${JSON.stringify(key)}]`;
// page code: the theme tokens resolved to the computed form an element's colour reads back in
const TOKEN_COLORS = `const probe = document.createElement("div");
    document.body.append(probe);
    const token = (name) => {
        probe.style.color = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
        return getComputedStyle(probe).color;
    };
    const accentbg = token("--color-accentbg");
    const accentSoft = token("--color-accent-soft");
    const muted = token("--color-muted");
    probe.remove();`;

const page = (h, body) =>
    agentPage(
        h,
        `const W = await mod("app/view/agents/workspacestore.ts");
        const ws = (id) => globalStore.get(W.workspaceAtom(id));
        ${body}`
    );

function makeRepo(dir) {
    mkdirSync(join(dir, "internal", "stats"), { recursive: true });
    mkdirSync(join(dir, "internal", "dedupe"), { recursive: true });
    mkdirSync(join(dir, "docs", "shots"), { recursive: true });
    writeFileSync(join(dir, "README.md"), "# linkshelf\n");
    writeFileSync(join(dir, GROUPS_REL), GROUPS_SEED.join("\n"));
    writeFileSync(join(dir, IMAGE_REL), gradientPng(IMAGE_SIZE.w, IMAGE_SIZE.h));
    writeFileSync(
        join(dir, DEDUPE_REL),
        ["package dedupe", "", "// Key folds a link to the form two duplicates share.", "func Key(url string) string {", "\treturn url", "}", ""].join("\n")
    );
    git(dir, "init", "-q", "--initial-branch=main");
    git(dir, "-c", "core.autocrlf=false", "add", ".");
    git(dir, "-c", "core.autocrlf=false", "commit", "-q", "-m", "seed");
    writeFileSync(join(dir, GROUPS_REL), GROUPS_CHANGED.join("\n"));
    // new since HEAD, so its stat reads "new file"
    const stats = Array.from({ length: STATS_LINES }, (_, i) => (i === 0 ? "package stats" : i === STATS_LINE - 1 ? "func CountByTag() map[string]int { return nil }" : `// line ${i + 1}`));
    writeFileSync(join(dir, STATS_REL), stats.join("\n") + "\n");
}

export const workspaceFile = {
    name: NAME,
    surface: "agent",
    async arrange(h) {
        const tag = Date.now().toString(36);
        const ctx = { tabIds: [], dir: mkdtempSync(join(tmpdir(), "verify-workspace-file-")) };
        // a throw past this point still returns ctx, so teardown removes whatever was already made
        try {
            await h.cdp("Emulation.setDeviceMetricsOverride", VIEWPORT);
            ctx.repo = join(ctx.dir, "linkshelf");
            makeRepo(ctx.repo);
            const abs = (rel) => join(ctx.repo, rel).replace(/\\/g, "/");
            ctx.stats = abs(STATS_REL);
            ctx.dedupe = abs(DEDUPE_REL);
            ctx.groups = abs(GROUPS_REL);
            ctx.image = abs(IMAGE_REL);
            ctx.imageBytes = statSync(join(ctx.repo, IMAGE_REL)).size;
            const reply = [
                `The count lives in \`${ctx.stats}:${STATS_LINE}\`, and the duplicate key in \`${ctx.dedupe}:${DEDUPE_LINE}\`.`,
                `Tags now fold their # in \`${ctx.groups}:${GROUPS_LINE}\`; the panel looks like \`${ctx.image}\`.`,
            ].join(" ");
            const transcript = writeTranscript(join(ctx.dir, "transcripts"), `workspace-file-${tag}`, [userText(PROMPT), assistantText(reply)]);
            await h.goto("agent");
            await pinDefaultView(h, "rendered");
            const a = await makeTab(h, ctx, { label: `workspace-file-${tag}`, blockMeta: { view: "term", controller: null } });
            ctx.aId = a.tabId;
            const bTranscript = writeTranscript(join(ctx.dir, "transcripts"), `workspace-file-b-${tag}`, [userText("Anything left?"), assistantText("Nothing here.")]);
            const b = await makeTab(h, ctx, { label: `workspace-file-b-${tag}`, blockMeta: { view: "term", controller: null } });
            ctx.bId = b.tabId;
            await setRoster(h, [
                {
                    id: a.tabId,
                    name: `workspace-file-${tag}`,
                    project: "linkshelf",
                    task: "workspace file fixture",
                    state: "idle",
                    agent: "claude",
                    model: "claude-opus-5-5",
                    blockId: a.blockId,
                    transcriptPath: transcript,
                },
                {
                    id: b.tabId,
                    name: `workspace-file-b-${tag}`,
                    project: "linkshelf",
                    task: "workspace file arrival",
                    state: "idle",
                    agent: "claude",
                    model: "claude-opus-5-5",
                    blockId: b.blockId,
                    transcriptPath: bTranscript,
                },
            ]);
            await focusAgent(h, ctx.aId);
            const linked = `[...document.querySelectorAll("[data-rendered-view] [data-file-link]")].length === ${LINKS}`;
            if (!(await polishWaitFor(h, linked, WAIT_MS))) throw new Error(`the reply's ${LINKS} file links never rendered`);
        } catch (err) {
            ctx.arrangeError = String(err?.message ?? err);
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
        const A = JSON.stringify(ctx.aId);
        const statsKey = `file:${ctx.stats}`;
        const dedupeKey = `file:${ctx.dedupe}`;
        const groupsKey = `file:${ctx.groups}`;
        const imageKey = `file:${ctx.image}`;
        const samePath = (a, b) => (a ?? "").replace(/\\/g, "/").toLowerCase() === (b ?? "").toLowerCase();
        const clickLink = (path) =>
            h.ev(`(() => {
                const link = [...document.querySelectorAll("[data-rendered-view] [data-file-link]")].find((l) => l.getAttribute("data-file-link") === ${JSON.stringify(path)});
                if (!link) return false;
                getSelection().removeAllRanges();
                link.click();
                return true;
            })()`);
        // the card once its editor has drawn the cited line as the active one
        const landedOn = (line, ms = WAIT_MS) =>
            polishWaitFor(
                h,
                `(${CARD})?.querySelector(".line-numbers.active-line-number")?.textContent.trim() === ${JSON.stringify(String(line))}`,
                ms
            );
        const key = async (k) => {
            await h.cdp("Input.dispatchKeyEvent", { type: "keyDown", key: k.key, code: k.code, text: k.text, windowsVirtualKeyCode: k.keyCode });
            await h.cdp("Input.dispatchKeyEvent", { type: "keyUp", key: k.key, code: k.code, windowsVirtualKeyCode: k.keyCode });
        };
        // the row's side and whether focus is in its File tab's card; then j, pressed where focus is, and whether it drew
        // the transcript's cursor outside the pane
        const jOnArrival = (row) =>
            page(
                h,
                `const row = ${row};
                if (row == null) return null;
                const pane = row.querySelector('aside[aria-label="Workspace"]');
                const card = pane?.querySelector("[data-code-peek]") ?? null;
                const seen = { side: row.dataset.keyboardSide ?? null, card: card != null, inCard: card?.contains(document.activeElement) ?? false };
                const cursorShown = () => {
                    const c = [...row.querySelectorAll("[data-transcript-cursor]")].find((x) => !pane?.contains(x));
                    const el = c?.matches("[data-step]") ? c.firstElementChild : c;
                    return el != null && getComputedStyle(el, "::before").content !== "none";
                };
                (document.activeElement ?? document.body).dispatchEvent(new KeyboardEvent("keydown", { key: "j", code: "KeyJ", bubbles: true, cancelable: true }));
                seen.cursor = await until(cursorShown, 2000);
                return seen;`
            );
        const facts = () =>
            page(
                h,
                `const card = ${CARD};
                const ed = card?.querySelector(".monaco-editor");
                const active = card?.querySelector(".line-numbers.active-line-number");
                const box = ed?.getBoundingClientRect();
                const row = active?.getBoundingClientRect();
                const highlight = card?.querySelector(".current-line");
                const label = card?.querySelector("[data-peek-path]")?.previousElementSibling;
                return {
                    tabs: ws(${A}).tabs.map((t) => t.kind + ":" + (t.path ?? "")),
                    active: ws(${A}).active,
                    shown: [...document.querySelectorAll("[data-workspace-tab]")].map((t) => t.dataset.workspaceTab),
                    tabLabel: document.querySelector('[role="tab"][aria-selected="true"]')?.textContent.trim() ?? null,
                    card: card != null,
                    state: card?.dataset.peekState ?? null,
                    label: label?.textContent.trim() ?? null,
                    path: card?.querySelector("[data-peek-path]")?.textContent.trim() ?? null,
                    title: card?.querySelector("[data-peek-path]")?.getAttribute("title") ?? null,
                    openInHeader: card?.querySelector("[data-peek-path]")?.parentElement.querySelector("[data-peek-open]")?.textContent.trim() ?? null,
                    closeButton: card?.querySelector('button[aria-label="Close the peek"]') != null,
                    footerKeys: [...(card?.querySelectorAll("kbd") ?? [])].map((k) => k.textContent),
                    modes: card?.querySelectorAll("[data-peek-mode]").length ?? null,
                    readOnly: (card?.textContent ?? "").includes("Read-only"),
                    stat: card?.querySelector("[data-peek-stat]")?.textContent ?? null,
                    preview: card?.querySelector('[data-peek-mode="preview"]') != null,
                    cited: card?.querySelector(".peek-cited-line") != null,
                    activeLine: active?.textContent.trim() ?? null,
                    inView: box != null && row != null && row.top >= box.top && row.bottom <= box.bottom,
                    highlighted: highlight != null && highlight.getBoundingClientRect().height > 0,
                    dock: document.querySelector("[data-rendered-peek]") != null,
                };`
            );

        await step("a click on path:line in a reply opens a File tab named by its base name, in Source, the cited line highlighted and in view (File board)", async () => {
            const clicked = await clickLink(ctx.stats);
            const landed = await landedOn(STATS_LINE, FIRST_LOAD_MS);
            await polishNap(SETTLE_MS);
            const f = await facts();
            const ok =
                clicked &&
                landed &&
                f.tabs.length === 1 &&
                f.active === statsKey &&
                f.shown.includes(statsKey) &&
                f.tabLabel === "stats.go" &&
                f.state === "text" &&
                f.label == null &&
                f.path === `${STATS_REL}:${STATS_LINE}` &&
                samePath(f.title, ctx.stats) &&
                f.openInHeader === "Open in Code" &&
                !f.closeButton &&
                f.footerKeys.length === 0 &&
                f.modes === 0 &&
                !f.readOnly &&
                !f.preview &&
                f.cited &&
                (f.stat ?? "").includes("new file") &&
                f.activeLine === String(STATS_LINE) &&
                f.inView &&
                f.highlighted &&
                !f.dock;
            return [ok, { clicked, landed, ...f }];
        });
        await h.shot("cdp-shots/workspace-file-board.png");

        await step("A file new since HEAD offers no Diff mode in the File tab", async () => {
            const f = await facts();
            return [f.active === statsKey && (f.stat ?? "").includes("new file") && f.modes === 0, f];
        });

        await step("a second click on the same link keeps the one tab and its card open", async () => {
            await clickLink(ctx.stats);
            await polishNap(SETTLE_MS);
            const f = await facts();
            return [f.tabs.length === 1 && f.active === statsKey && f.card && f.activeLine === String(STATS_LINE), f];
        });

        await step("a link to another file adds a second File tab, landed on its line", async () => {
            const clicked = await clickLink(ctx.dedupe);
            const landed = await landedOn(DEDUPE_LINE);
            const f = await facts();
            const ok = clicked && landed && f.tabs.length === 2 && f.active === dedupeKey && f.tabLabel === "dedupe.go" && f.path === `${DEDUPE_REL}:${DEDUPE_LINE}`;
            return [ok, { clicked, landed, ...f }];
        });

        await step("activating the first File tab shows its file again, on its line", async () => {
            await h.ev(`document.querySelector('${tabSel(statsKey)} [role="tab"]')?.click()`);
            const landed = await landedOn(STATS_LINE);
            const f = await facts();
            return [landed && f.active === statsKey && f.path === `${STATS_REL}:${STATS_LINE}`, { landed, ...f }];
        });

        await step("Ctrl+Tab from B to A, whose pane shows a File tab, lands on the transcript: j draws its cursor at once", async () => {
            await focusAgent(h, ctx.bId);
            const onB = await polishWaitFor(h, `${CARD} == null`, WAIT_MS);
            await page(
                h,
                `const wrap = document.querySelector("[data-cockpit-surface-wrap]");
                wrap.focus();
                wrap.dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", code: "Tab", ctrlKey: true, bubbles: true, cancelable: true }));
                return until(() => globalStore.get(agentsModel().focusIdAtom) === ${A}, ${WAIT_MS});`
            );
            const landed = await landedOn(STATS_LINE);
            await polishNap(SETTLE_MS);
            const arrival = await jOnArrival(AGENT_ROW);
            await h.shot("cdp-shots/workspace-file-arrival.png");
            const ok = onB && landed && arrival?.card && arrival.side === "left" && !arrival.inCard && arrival.cursor;
            return [ok, { onB, landed, arrival }];
        });

        await step("Esc in the card returns the keyboard to the pane and keeps the tab; x then closes it, and the other File tab shows its file", async () => {
            const focused = await h.ev(`(() => { const c = ${CARD}; c?.focus(); return c != null && c.contains(document.activeElement); })()`);
            await key(ESC);
            await polishNap(SETTLE_MS);
            const kept = await h.ev(`({
                tab: document.querySelector('${tabSel(statsKey)}') != null,
                card: ${CARD} != null,
                inCard: (${CARD})?.contains(document.activeElement) ?? false,
                side: ${AGENT_ROW}?.dataset.keyboardSide ?? null,
            })`);
            await key(KEY_X);
            const closed = await polishWaitFor(h, `document.querySelector('${tabSel(statsKey)}') == null`, WAIT_MS);
            const landed = await landedOn(DEDUPE_LINE);
            const f = await facts();
            const ok =
                focused &&
                kept.tab &&
                kept.card &&
                !kept.inCard &&
                kept.side === "pane" &&
                closed &&
                landed &&
                f.tabs.length === 1 &&
                f.active === dedupeKey &&
                f.path === `${DEDUPE_REL}:${DEDUPE_LINE}`;
            return [ok, { focused, kept, closed, landed, ...f }];
        });

        await step("Source on a changed file: no minimap, the long line wrapped, 12.5 px text on 20 px lines, the cited line in its accent band with its accent number (Main board)", async () => {
            const clicked = await clickLink(ctx.groups);
            const landed = await landedOn(GROUPS_LINE);
            await polishNap(SETTLE_MS);
            const f = await page(
                h,
                `const card = ${CARD};
                const ed = card?.querySelector(".monaco-editor");
                const num = (n) => [...(card?.querySelectorAll(".line-numbers") ?? [])].find((e) => e.textContent.trim() === String(n));
                const top = (el) => el?.getBoundingClientRect().top ?? null;
                const minimap = ed?.querySelector(".minimap");
                const viewLine = ed?.querySelector(".view-lines .view-line");
                const band = card?.querySelector(".peek-cited-line");
                const citedNo = card?.querySelector(".peek-cited-line-number");
                ${TOKEN_COLORS}
                return {
                    active: ws(${A}).active,
                    tabs: ws(${A}).tabs.length,
                    path: card?.querySelector("[data-peek-path]")?.textContent.trim() ?? null,
                    minimap: minimap != null && minimap.getBoundingClientRect().width > 0 && getComputedStyle(minimap).display !== "none",
                    longRows: (top(num(${GROUPS_LINE + 1})) - top(num(${GROUPS_LINE}))) / 20,
                    fontSize: viewLine ? getComputedStyle(viewLine).fontSize : null,
                    lineHeight: viewLine ? viewLine.getBoundingClientRect().height : null,
                    citedNo: citedNo?.textContent.trim() ?? null,
                    citedTop: top(num(${GROUPS_LINE})),
                    bandTop: top(band),
                    bandColor: band ? getComputedStyle(band).backgroundColor : null,
                    accentbg,
                    numberColor: citedNo ? getComputedStyle(citedNo).color : null,
                    accentSoft,
                };`
            );
            await h.shot("cdp-shots/workspace-file-main.png");
            const ok =
                clicked &&
                landed &&
                f.active === groupsKey &&
                f.tabs === 2 &&
                f.path === `${GROUPS_REL}:${GROUPS_LINE}` &&
                !f.minimap &&
                f.longRows > 1 &&
                f.fontSize === "12.5px" &&
                f.lineHeight === 20 &&
                f.citedNo === String(GROUPS_LINE) &&
                f.bandTop != null &&
                Math.abs(f.bandTop - f.citedTop) < 1 &&
                f.bandColor === f.accentbg &&
                f.numberColor === f.accentSoft;
            return [ok, { clicked, landed, ...f }];
        });

        await step("Diff on the changed file draws the Changes tab's hunk rows: a function label, one number column, +/- bands, the long line wrapped, the cited number bold accent-soft with no extra band (Diff board)", async () => {
            const f = await page(
                h,
                `const card = () => ${CARD};
                card()?.querySelector('[data-peek-mode="diff"]')?.click();
                const drawn = await until(() => card()?.querySelector("[data-changes-hunk] [data-diff-line]") != null, ${WAIT_MS});
                await nap(${SETTLE_MS});
                const c = card();
                const body = c?.querySelector("[data-peek-diff]")?.getBoundingClientRect();
                const rows = [...(c?.querySelectorAll("[data-diff-line]") ?? [])];
                const no = (r) => r.querySelector("[data-diff-no]");
                const bg = (r) => (r ? getComputedStyle(r).backgroundColor : null);
                const cited = [...(c?.querySelectorAll("[data-diff-cited]") ?? [])];
                const citedRow = cited[0];
                const citedBox = citedRow?.getBoundingClientRect();
                const plainAdded = rows.find((r) => r.dataset.diffLine === "+" && !r.hasAttribute("data-diff-cited"));
                const removed = rows.find((r) => r.dataset.diffLine === "-");
                ${TOKEN_COLORS}
                return {
                    drawn,
                    pressed: c?.querySelector('[data-peek-mode="diff"]')?.getAttribute("aria-pressed") ?? null,
                    monaco: c?.querySelector(".monaco-editor") != null,
                    labels: [...(c?.querySelectorAll("[data-changes-hunk-label]") ?? [])].map((l) => l.lastElementChild?.textContent.trim()),
                    numberColumns: citedRow ? citedRow.querySelectorAll("[data-diff-no]").length : null,
                    addedBand: bg(plainAdded),
                    removedBand: bg(removed),
                    cited: cited.length,
                    citedNo: citedRow ? no(citedRow).textContent.trim() : null,
                    citedWeight: citedRow ? getComputedStyle(no(citedRow)).fontWeight : null,
                    citedColor: citedRow ? getComputedStyle(no(citedRow)).color : null,
                    accentSoft,
                    citedBand: bg(citedRow),
                    citedHeight: citedBox?.height ?? null,
                    inView: !!body && !!citedBox && citedBox.top >= body.top && citedBox.bottom <= body.bottom,
                };`
            );
            await h.shot("cdp-shots/workspace-file-diff.png");
            await h.ev(`(${CARD})?.querySelector('[data-peek-mode="source"]')?.click()`);
            const back = await landedOn(GROUPS_LINE);
            const clear = "rgba(0, 0, 0, 0)";
            const ok =
                f.drawn &&
                f.pressed === "true" &&
                !f.monaco &&
                f.labels.includes(GROUPS_HUNK_LABEL) &&
                f.numberColumns === 1 &&
                f.addedBand != null &&
                f.addedBand !== clear &&
                f.removedBand != null &&
                f.removedBand !== clear &&
                f.removedBand !== f.addedBand &&
                f.cited === 1 &&
                f.citedNo === String(GROUPS_LINE) &&
                f.citedWeight === "700" &&
                f.citedColor === f.accentSoft &&
                f.citedBand === f.addedBand &&
                f.citedHeight > 20 &&
                f.inView &&
                back;
            return [ok, { ...f, back }];
        });

        await step("Diff on a committed, unchanged file reads No line changes", async () => {
            await h.ev(`document.querySelector('${tabSel(dedupeKey)} [role="tab"]')?.click()`);
            const landed = await landedOn(DEDUPE_LINE);
            const f = await page(
                h,
                `const D = await mod("app/view/agents/diffhunks.tsx");
                const card = () => ${CARD};
                card()?.querySelector('[data-peek-mode="diff"]')?.click();
                const drawn = await until(() => card()?.querySelector("[data-changes-note]") != null, ${WAIT_MS});
                await nap(${SETTLE_MS});
                const c = card();
                return {
                    drawn,
                    active: ws(${A}).active,
                    note: c?.querySelector("[data-changes-note]")?.textContent.trim() ?? null,
                    expected: D.DIFF_NOTES.empty,
                    rows: c?.querySelectorAll("[data-diff-line]").length ?? null,
                    monaco: c?.querySelector(".monaco-editor") != null,
                };`
            );
            await h.shot("cdp-shots/workspace-file-diff-empty.png");
            const ok = landed && f.drawn && f.active === dedupeKey && f.note === f.expected && f.rows === 0 && !f.monaco;
            return [ok, { landed, ...f }];
        });

        await step("An image is drawn fit to the pane, its size and Copy path under it, no modes, Open in Code (Image board)", async () => {
            const clicked = await clickLink(ctx.image);
            const drawn = await polishWaitFor(
                h,
                `(() => { const i = (${CARD})?.querySelector("[data-code-image] img"); return !!i && i.complete && i.naturalWidth > 0; })()`,
                WAIT_MS
            );
            await polishNap(SETTLE_MS);
            const f = await page(
                h,
                `const card = ${CARD};
                const img = card?.querySelector("[data-code-image] img");
                const b = img?.getBoundingClientRect();
                // the tab has no footer: its body is the card's last child
                const body = card?.lastElementChild?.getBoundingClientRect();
                const copy = [...(card?.querySelectorAll("[data-code-image] button") ?? [])].find((x) => x.textContent.trim() === "Copy path");
                const label = copy?.previousElementSibling;
                const under = (el) => !!b && !!el && el.getBoundingClientRect().top >= b.bottom;
                // the clipboard is stubbed: a CDP session does not give the page the focus a real write needs
                const clip = navigator.clipboard;
                let wrote = null;
                Object.defineProperty(clip, "writeText", { configurable: true, value: (t) => { wrote = t; return Promise.resolve(); } });
                copy?.click();
                await until(() => wrote != null, 2000);
                delete clip.writeText;
                const open = card?.querySelector("[data-peek-open]");
                const header = card?.querySelector("[data-peek-path]");
                const [dirSpan, fileSpan] = header ? [...header.querySelectorAll(":scope > span")] : [];
                ${TOKEN_COLORS}
                return {
                    active: ws(${A}).active,
                    state: card?.dataset.peekState ?? null,
                    path: header?.textContent.trim() ?? null,
                    title: header?.getAttribute("title") ?? null,
                    dir: dirSpan?.textContent ?? null,
                    dirColor: dirSpan ? getComputedStyle(dirSpan).color : null,
                    muted,
                    file: fileSpan?.textContent ?? null,
                    natural: img?.naturalWidth ?? 0,
                    shown: b ? Math.round(b.width) : null,
                    inside: !!b && !!body && b.left >= body.left && b.right <= body.right && b.top >= body.top && b.bottom <= body.bottom,
                    label: label?.textContent.trim() ?? null,
                    labelUnder: under(label),
                    copyUnder: under(copy),
                    wrote,
                    modes: card?.querySelectorAll("[data-peek-mode]").length ?? null,
                    open: open != null && !open.disabled,
                };`
            );
            await h.shot("cdp-shots/workspace-file-image.png");
            const n = ctx.imageBytes;
            const size = n < 1024 ? `${n} B` : n < 1024 * 1024 ? `${Math.round(n / 1024)} KB` : `${(n / (1024 * 1024)).toFixed(1)} MB`;
            const ok =
                clicked &&
                drawn &&
                f.active === imageKey &&
                f.state === "binary" &&
                f.path === IMAGE_REL &&
                f.dir === IMAGE_REL.slice(0, IMAGE_REL.lastIndexOf("/") + 1) &&
                f.dirColor === f.muted &&
                f.file === IMAGE_REL.slice(IMAGE_REL.lastIndexOf("/") + 1) &&
                samePath(f.title, ctx.image) &&
                f.natural === IMAGE_SIZE.w &&
                f.shown < f.natural &&
                f.inside &&
                f.label === size &&
                f.labelUnder &&
                f.copyUnder &&
                samePath(f.wrote, ctx.image) &&
                f.modes === 0 &&
                f.open;
            return [ok, { clicked, drawn, size, ...f }];
        });

        await step("the File tab shown on Agent shows its file in the same session's Cockpit zoom, the app stays up, and back on Agent the tab still shows it", async () => {
            await h.ev(`document.querySelector('${tabSel(groupsKey)} [role="tab"]')?.click()`);
            const landed = await landedOn(GROUPS_LINE);
            await h.goto("cockpit");
            await page(
                h,
                `const C = await mod("app/view/agents/cockpitsessionstore.ts");
                C.undismissSession(${A});
                globalStore.set(C.cockpitZoomAtom, ${A});
                return true;`
            );
            const zoomed = await polishWaitFor(
                h,
                `${ZOOM_PANE}?.querySelector(".peek-cited-line-number")?.textContent.trim() === ${JSON.stringify(String(GROUPS_LINE))}`,
                WAIT_MS
            );
            await polishNap(SETTLE_MS);
            const zoom = await h.ev(`({
                app: document.querySelector("nav") != null,
                path: ${ZOOM_PANE}?.querySelector("[data-peek-path]")?.textContent.trim() ?? null,
                editors: document.querySelectorAll('[data-peek-variant="tab"] .monaco-editor[role="code"]').length,
            })`);
            await h.shot("cdp-shots/workspace-file-zoom.png");
            if (!zoom.app) return [false, { landed, zoomed, zoom }];
            const left = await page(
                h,
                `globalStore.set((await mod("app/view/agents/cockpitsessionstore.ts")).cockpitZoomAtom, null);
                return until(() => ${ZOOM_PANE} == null, ${WAIT_MS});`
            );
            await focusAgent(h, ctx.aId);
            await polishNap(SETTLE_MS);
            const back = await landedOn(GROUPS_LINE);
            const f = await facts();
            const path = `${GROUPS_REL}:${GROUPS_LINE}`;
            const ok = landed && zoomed && zoom.path === path && zoom.editors === 2 && left && back && f.active === groupsKey && f.path === path;
            return [ok, { landed, zoomed, zoom, left, back, ...f }];
        });

        await step("Space on A in the Cockpit, its pane showing a File tab, lands on the zoom's transcript: j draws its cursor at once; Esc in the zoom's card returns the keyboard to the pane and keeps the tab", async () => {
            await h.goto("cockpit");
            await page(
                h,
                `const C = await mod("app/view/agents/cockpitsessionstore.ts");
                C.undismissSession(${A});
                globalStore.set(C.cockpitZoomAtom, null);
                globalStore.set(agentsModel().cursorIdAtom, ${A});
                await nap(300);
                return true;`
            );
            const zoomedIn = await page(
                h,
                `const C = await mod("app/view/agents/cockpitsessionstore.ts");
                const board = document.querySelector("[data-cockpit-surface]");
                board.focus();
                board.dispatchEvent(new KeyboardEvent("keydown", { key: " ", code: "Space", bubbles: true, cancelable: true }));
                return until(() => globalStore.get(C.cockpitZoomAtom) === ${A}, ${WAIT_MS});`
            );
            const drawn = await polishWaitFor(
                h,
                `${ZOOM_PANE}?.querySelector(".peek-cited-line-number")?.textContent.trim() === ${JSON.stringify(String(GROUPS_LINE))}`,
                WAIT_MS
            );
            await polishNap(SETTLE_MS);
            const arrival = await jOnArrival(ZOOM_ROW);
            await h.shot("cdp-shots/workspace-file-zoom-arrival.png");
            const focused = await h.ev(`(() => { const c = ${ZOOM_CARD}; c?.focus(); return c != null && c.contains(document.activeElement); })()`);
            await key(ESC);
            await polishNap(SETTLE_MS);
            const kept = await page(
                h,
                `const C = await mod("app/view/agents/cockpitsessionstore.ts");
                return {
                    zoom: globalStore.get(C.cockpitZoomAtom) === ${A},
                    tab: ${ZOOM_PANE}?.querySelector('${tabSel(groupsKey)}') != null,
                    card: ${ZOOM_CARD} != null,
                    inCard: (${ZOOM_CARD})?.contains(document.activeElement) ?? false,
                    side: ${ZOOM_ROW}?.dataset.keyboardSide ?? null,
                };`
            );
            const left = await page(
                h,
                `globalStore.set((await mod("app/view/agents/cockpitsessionstore.ts")).cockpitZoomAtom, null);
                return until(() => ${ZOOM_PANE} == null, ${WAIT_MS});`
            );
            await focusAgent(h, ctx.aId);
            await polishNap(SETTLE_MS);
            const ok =
                zoomedIn &&
                drawn &&
                arrival?.card &&
                arrival.side === "left" &&
                !arrival.inCard &&
                arrival.cursor &&
                focused &&
                kept.zoom &&
                kept.tab &&
                kept.card &&
                !kept.inCard &&
                kept.side === "pane" &&
                left;
            return [ok, { zoomedIn, drawn, arrival, focused, kept, left }];
        });

        const pick = (key) => h.ev(`document.querySelector('${tabSel(key)} [role="tab"]')?.click()`);
        // the stats tab, throwing as it draws until the flag is deleted
        const openThrowing = () =>
            page(
                h,
                // not enumerable: react's dev build lists a component's props for its profiler mid-commit, and a getter
                // throwing there breaks react itself rather than the tab
                `window.__workspaceFileThrows = true;
                const tab = { kind: "file", path: ${JSON.stringify(ctx.stats)} };
                Object.defineProperty(tab, "line", {
                    enumerable: false,
                    get() {
                        if (window.__workspaceFileThrows) throw new Error(${JSON.stringify(THROWN)});
                        return ${STATS_LINE};
                    },
                });
                W.openWorkspaceTab(${A}, tab);
                return true;`
            );

        await step("a File tab that throws says so in its own place, another tab still works, and switching back once it can draw draws it", async () => {
            await openThrowing();
            const said = await polishWaitFor(h, `${TAB_ERROR} != null`, WAIT_MS);
            await polishNap(SETTLE_MS);
            const broken = await h.ev(`(() => {
                const pane = ${PANE};
                const error = ${TAB_ERROR};
                const b = error?.getBoundingClientRect();
                const p = pane?.getBoundingClientRect();
                return {
                    app: document.querySelector("nav") != null,
                    text: error?.textContent ?? null,
                    inPane: !!b && b.height > 0 && b.left >= p.left && b.right <= p.right && b.top > p.top && b.bottom <= p.bottom,
                    tabs: [...(pane?.querySelectorAll("[data-workspace-tab]") ?? [])].map((t) => t.dataset.workspaceTab),
                };
            })()`);
            await h.shot("cdp-shots/workspace-file-tab-error.png");
            // cleared before the switch: react's dev build compares the old tab's fields with the new one's as it commits
            await h.ev("delete window.__workspaceFileThrows");
            await pick(dedupeKey);
            const other = await landedOn(DEDUPE_LINE);
            const gone = await h.ev(`${TAB_ERROR} == null`);
            await pick(statsKey);
            const again = await landedOn(STATS_LINE);
            const f = await facts();
            const ok =
                said &&
                broken.app &&
                (broken.text ?? "").includes(THROWN) &&
                broken.inPane &&
                broken.tabs.includes(statsKey) &&
                broken.tabs.includes(dedupeKey) &&
                other &&
                gone &&
                again &&
                f.active === statsKey &&
                f.path === `${STATS_REL}:${STATS_LINE}`;
            return [ok, { said, broken, other, gone, again, ...f }];
        });

        await step("one click on the tab of a File tab that threw draws it once it can, and a click on it drawn keeps its view", async () => {
            // a plain tab shown first, so react never compares the last throwing tab's fields with this one's
            await pick(dedupeKey);
            const other = await landedOn(DEDUPE_LINE);
            await openThrowing();
            const said = await polishWaitFor(h, `${TAB_ERROR} != null`, WAIT_MS);
            await h.ev("delete window.__workspaceFileThrows");
            const stands = await h.ev(`${TAB_ERROR} != null`);
            await pick(statsKey);
            const drawn = await landedOn(STATS_LINE);
            const gone = await h.ev(`${TAB_ERROR} == null`);
            const drawnAgain = await page(
                h,
                `const card = ${CARD};
                if (card == null) return null;
                const before = ws(${A});
                document.querySelector('${tabSel(statsKey)} [role="tab"]').click();
                return {
                    remounted: await until(() => ${CARD} !== card, ${SETTLE_MS}),
                    changed: ws(${A}) !== before,
                };`
            );
            const f = await facts();
            const ok =
                other &&
                said &&
                stands &&
                drawn &&
                gone &&
                drawnAgain != null &&
                !drawnAgain.remounted &&
                !drawnAgain.changed &&
                f.active === statsKey &&
                f.path === `${STATS_REL}:${STATS_LINE}`;
            return [ok, { other, said, stands, drawn, gone, drawnAgain, ...f }];
        });

        await step("Open in Code lands on the Code surface at the cited line", async () => {
            await h.ev(`document.querySelector('${tabSel(dedupeKey)} [role="tab"]')?.click()`);
            await landedOn(DEDUPE_LINE);
            const r = await page(
                h,
                `const C = await mod("app/view/code/codestore.ts");
                (${CARD})?.querySelector("[data-peek-open]")?.click();
                await until(() => globalStore.get(C.codeFileAtom)?.path === ${JSON.stringify(DEDUPE_REL)} && globalStore.get(C.codeFileAtom)?.kind === "text", 8000);
                await until(() => flat(document.querySelector(".line-numbers.active-line-number")) === ${JSON.stringify(String(DEDUPE_LINE))} || globalStore.get(C.codePendingJumpAtom)?.line === ${DEDUPE_LINE}, 4000);
                const model = agentsModel();
                return {
                    surface: globalStore.get(model.surfaceAtom),
                    file: globalStore.get(C.codeFileAtom)?.path ?? null,
                    pending: globalStore.get(C.codePendingJumpAtom)?.line ?? null,
                    caret: flat(document.querySelector(".line-numbers.active-line-number")),
                    tabs: ws(${A}).tabs.length,
                };`
            );
            await h.shot("cdp-shots/workspace-file-code.png");
            const ok = r.surface === "code" && r.file === DEDUPE_REL && (r.pending === DEDUPE_LINE || r.caret === String(DEDUPE_LINE));
            return [ok, r];
        });

        return steps;
    },
    async teardown(h, ctx) {
        const step = async (what, fn) => {
            try {
                await fn();
            } catch (e) {
                console.error(`${NAME} teardown: ${what} failed: ${e?.message ?? e}`);
            }
        };
        await step("unzoom and stop the tab throwing", () =>
            page(
                h,
                `delete window.__workspaceFileThrows;
                globalStore.set((await mod("app/view/agents/cockpitsessionstore.ts")).cockpitZoomAtom, null);
                return true;`
            )
        );
        if (ctx.aId) {
            await step("close the workspace tabs", () =>
                page(
                    h,
                    `for (const t of [...ws(${JSON.stringify(ctx.aId)}).tabs]) W.closeWorkspaceTab(${JSON.stringify(ctx.aId)}, "file:" + t.path);
                    return true;`
                )
            );
        }
        await step("restore the roster", () => restoreRoster(h));
        await step("restore the default view", () => restoreDefaultView(h));
        await step("close the tabs", () => closeTabs(h, ctx));
        await step("clear the viewport", () => h.cdp("Emulation.clearDeviceMetricsOverride", {}));
        await step("remove the temp dir", () => rmSync(ctx.dir, { recursive: true, force: true }));
        await step("go home", () => h.goto("cockpit"));
    },
};
