// Diff surface scenarios: git history, compare, review marks, comments, renames.
import { execFileSync } from "node:child_process";
import { appendFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { SURFACE_LABEL } from "./attach.mjs";
import {
    CTRL,
    FINAL_SHOTS_UICTX,
    MIN_FONT_PX,
    SURFACE_ROOT,
    floorStep,
    git,
    lookEval,
    openCanvasTerminal,
    polishWaitFor,
    reloadApp,
    restoreLocalStorage,
    setInputExpr,
    teardownFixtureRun,
    waveService,
} from "./scenarios-shared.mjs";

// the cockpit's model, found on the nav rail's props as the other scenarios find it
const MODEL = `(() => {
    const nav = document.querySelector('nav');
    const key = nav && Object.keys(nav).find((k) => k.startsWith('__reactFiber$'));
    for (let f = key ? nav[key] : null; f != null; f = f.return) {
        if (f.memoizedProps?.model?.surfaceAtom != null) return f.memoizedProps.model;
    }
    return null;
})()`;

// Appends commits to dir's checked-out branch in one `git fast-import`: a `git commit` per commit costs a process
// each, 5-20 s for 60 on a loaded Windows machine. Each commit is { message, files: { path: content } } (files
// optional: none keeps the parent's tree); the index is reset to the new HEAD, the working tree is left as it was.
export function appendCommits(dir, commits) {
    const when = `${Math.floor(Date.now() / 1000)} +0000`;
    const parent = git(dir, "rev-parse", "HEAD").toString().trim();
    const branch = git(dir, "symbolic-ref", "HEAD").toString().trim();
    const data = (s) => `data ${Buffer.byteLength(s)}\n${s}\n`;
    const stream = commits
        .map(({ message, files = {} }, i) =>
            [
                `commit ${branch}\n`,
                `committer dana k <dana@example.com> ${when}\n`,
                data(message),
                i === 0 ? `from ${parent}\n` : "",
                ...Object.entries(files).map(([path, content]) => `M 100644 inline ${path}\n${data(content)}`),
                "\n",
            ].join("")
        )
        .join("");
    execFileSync("git", ["-C", dir, "fast-import", "--quiet"], { input: stream, stdio: ["pipe", "pipe", "pipe"] });
    git(dir, "reset", "-q");
}

// caps on waits for a state the next read checks; a wait ends as soon as the state shows. They replaced fixed sleeps of
// 0.5-2.5 s, which ran out under load before a cold surface had drawn (git-history failed 5 steps that way)
const PICK_WAIT_MS = 10_000;
const STATE_WAIT_MS = 5_000;

// --- git history: filters, paging, the two repository-failure panels, persistence ----------------
// Every state is arranged for real — globalStore is not on window, so nothing can be injected. The
// broken repo is a genuine failure: its ref file resolves but the object it names is gone, so
// `git log` fails while the directory is still a work tree.
export const gitHistory = {
    name: "git-history",
    surface: "files",
    async arrange(h) {
        const good = mkdtempSync(join(tmpdir(), "verify-git-good-"));
        git(good, "init", "-q", "--initial-branch=main");
        writeFileSync(join(good, "refunds.txt"), "refunds\n");
        git(good, "add", ".");
        git(good, "commit", "-q", "-m", "split refund path from capture path");
        // 60 empty commits so the second page has something in it (page size is 50)
        appendCommits(
            good,
            Array.from({ length: 60 }, (_, i) => ({ message: `filler commit ${i}` }))
        );

        const broken = mkdtempSync(join(tmpdir(), "verify-git-broken-"));
        git(broken, "init", "-q", "--initial-branch=main");
        git(broken, "commit", "-q", "--allow-empty", "-m", "only commit");
        // Emptied, not removed: without an objects directory git stops recognising the place as a
        // repository at all ("fatal: not a git repository"), which is the calm not-a-repo state, not
        // the failure one. Keeping the directory and dropping its contents leaves a repo git still
        // recognises but can no longer read — `git log` exits 128 with "fatal: bad object HEAD" while
        // HEAD itself still resolves, which is what tells a broken read from an unborn branch.
        rmSync(join(broken, ".git", "objects"), { recursive: true, force: true });
        mkdirSync(join(broken, ".git", "objects"));

        const notRepo = mkdtempSync(join(tmpdir(), "verify-git-plain-"));

        const names = { good: "verify-git-good", broken: "verify-git-broken", notRepo: "verify-git-plain" };
        await h.rpc("createproject", { name: names.good, path: good });
        await h.rpc("createproject", { name: names.broken, path: broken });
        await h.rpc("createproject", { name: names.notRepo, path: notRepo });
        return { dirs: [good, broken, notRepo], names };
    },
    async assert(h, ctx) {
        const steps = [];
        const rec = (step, ok, detail) => steps.push({ step, ok, detail });
        const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
        // each fixed sleep below was a cap on the state the next read checks: wait for that state, up to the old sleep
        const settle = (expr, ms) => polishWaitFor(h, expr, ms);
        const rowsExpr = `document.querySelectorAll('[data-history-row]').length`;
        const pick = async (name, ready) => {
            // on a fresh store the projects reach the frontend a moment after createproject, and until
            // then the surface is its no-source empty state, which has no picker
            const option = `[data-files-source-option=${JSON.stringify(name)}]`;
            if (!(await polishWaitFor(h, `!!document.querySelector('[data-files-source-picker]')`, 10000))) {
                throw new Error("the Diff source picker never rendered");
            }
            await h.ev(`document.querySelector('[data-files-source-picker]').click()`);
            await polishWaitFor(h, `!!document.querySelector(${JSON.stringify(option)})`, 5000);
            const ok = await h.ev(
                `(() => { const b = document.querySelector('[data-files-source-option=${JSON.stringify(name)}]');
                  if (!b) return false; b.click(); return true; })()`
            );
            if (!ok) throw new Error(`source option "${name}" not in the picker`);
            await settle(ready, PICK_WAIT_MS); // change list + history page
        };
        const rowCount = () => h.ev(`document.querySelectorAll('[data-history-row]').length`);
        const text = (sel) => h.ev(`(document.querySelector(${JSON.stringify(sel)})?.textContent || '').trim()`);
        const present = (sel) => h.ev(`!!document.querySelector(${JSON.stringify(sel)})`);

        await pick(ctx.names.good, `${rowsExpr} === 50 && !!document.querySelector('[data-graph-gutter]')`);
        const first = await rowCount();
        const gutter = await present("[data-graph-gutter]");
        rec(
            "1. history populated: a full page of rows, graph gutter drawn",
            first === 50 && gutter,
            `rows=${first} gutter=${gutter}`
        );
        await h.shot("cdp-shots/git-history-populated.png");

        // paging: scrolling to the bottom appends the next page
        await h.ev(
            `(() => { const el = document.querySelector('[data-history-scroll]'); el.scrollTop = el.scrollHeight; })()`
        );
        await settle(`${rowsExpr} > 50`, STATE_WAIT_MS);
        const paged = await rowCount();
        rec("2. scrolling to the bottom appends a second page", paged > first, `rows=${first} -> ${paged}`);

        // filtering: real text into the real field, via a real input event
        await h.ev(`document.querySelector('[data-history-filter]').focus()`);
        await h.cdp("Input.insertText", { text: "refund" });
        await settle(
            `${rowsExpr} > 0 && ${rowsExpr} < 50 && (document.querySelector('[data-filter-count]')?.textContent ?? '').includes('matching') && !document.querySelector('[data-graph-gutter]')`,
            STATE_WAIT_MS
        );
        const filtered = await rowCount();
        const countChip = await text("[data-filter-count]");
        const gutterStillThere = await present("[data-graph-gutter]");
        rec(
            "3. filter narrows the list, states the matching count, and hides the graph",
            filtered > 0 && filtered < first && countChip.includes("matching") && !gutterStillThere,
            `rows=${filtered} chip="${countChip}" gutterStillThere=${gutterStillThere}`
        );
        await h.shot("cdp-shots/git-history-filtered.png");

        // a filter that matches nothing leaves one message, the history's own: the commit pane and the
        // diff pane step aside rather than each asking for a pick there is nothing to make
        await h.ev(`document.querySelector('[data-history-filter]').focus()`);
        await h.cdp("Input.insertText", { text: "-matches-nothing" });
        await settle(`${rowsExpr} === 0 && document.body.innerText.includes('No commits match')`, STATE_WAIT_MS);
        const noneRows = await rowCount();
        const noneText = await h.ev(`document.body.innerText`);
        const diffPane = await present("[data-diff-pane]");
        rec(
            "3b. a filter with no matches shows only the history's empty state",
            noneRows === 0 &&
                noneText.includes("No commits match") &&
                !noneText.includes("Select a commit") &&
                !noneText.includes("Pick a ") &&
                !diffPane,
            `rows=${noneRows} diffPane=${diffPane} selectCommit=${noneText.includes("Select a commit")} pick=${noneText.includes("Pick a ")}`
        );
        await h.shot("cdp-shots/git-history-no-match.png");

        // Escape clears the filters (the header says "Clear filters" with an esc hint), not navigate home
        await h.ev(`document.querySelector('[data-history-filter]').blur()`);
        await h.cdp("Input.dispatchKeyEvent", {
            type: "keyDown",
            key: "Escape",
            code: "Escape",
            windowsVirtualKeyCode: 27,
        });
        await h.cdp("Input.dispatchKeyEvent", {
            type: "keyUp",
            key: "Escape",
            code: "Escape",
            windowsVirtualKeyCode: 27,
        });
        await settle(`${rowsExpr} === 50`, STATE_WAIT_MS);
        const cleared = await rowCount();
        const stillHere = (await h.activeSurfaceLabel()) === SURFACE_LABEL.files;
        rec(
            "4. Escape clears the filters and stays on the surface",
            cleared === 50 && stillHere,
            `rows=${cleared} onSurface=${stillHere}`
        );

        // persistence: leave the surface and come back
        await h.ev(`(() => { const el = document.querySelector('[data-history-scroll]'); el.scrollTop = 300; })()`);
        await sleep(400);
        const before = await text("[data-history-scroll] [data-history-row]:nth-child(1)");
        await h.goto("cockpit");
        await h.goto("files");
        await settle(
            `document.querySelector('[data-history-scroll]')?.scrollTop > 0 && (document.querySelector('[data-history-scroll] [data-history-row]:nth-child(1)')?.textContent || '').trim() === ${JSON.stringify(before)}`,
            STATE_WAIT_MS
        );
        const scrollBack = await h.ev(`document.querySelector('[data-history-scroll]').scrollTop`);
        const after = await text("[data-history-scroll] [data-history-row]:nth-child(1)");
        rec(
            "5. returning restores the scroll offset and the same top row",
            scrollBack > 0 && after === before,
            `scrollTop=${scrollBack}`
        );

        // The range strip. A chip is drawn only when it has something to switch to: a project has no
        // session and no run, so exactly two ranges apply. The bar this replaced drew three chips
        // regardless of context, two of them permanently inert.
        const chips = await h.ev(
            `Array.from(document.querySelectorAll('[data-range-chip]')).map(e => e.dataset.rangeChip + ':' + (e.disabled ? 'off' : 'on')).join(',')`
        );
        rec("6. a project draws exactly two range chips, both live", chips === "working:on,compare:on", chips);

        // Every chip drawn must be operable — the whole point of the change.
        const deadChips = await h.ev(
            `Array.from(document.querySelectorAll('[data-range-chip]')).filter(e => !e.disabled && e.offsetParent === null).length`
        );
        rec("7. no chip is drawn enabled but invisible", deadChips === 0, `hiddenButEnabled=${deadChips}`);

        // Switching range is a chip click, it restates the read in words, and the reader keeps their
        // place across it: the history read is keyed on directory and filters, so a range change costs
        // one change-list call and zero history calls.
        await h.ev(`(() => { const el = document.querySelector('[data-history-scroll]'); el.scrollTop = 900; })()`);
        await sleep(400);
        const scrollBeforeRange = await h.ev(`document.querySelector('[data-history-scroll]').scrollTop`);
        const summaryWorking = await text("[data-files-range-summary]");
        await h.ev(`document.querySelector('[data-range-chip="compare"]').click()`);
        await settle(
            `!!document.querySelector('[data-compare-column]') && (document.querySelector('[data-files-range-summary]')?.textContent || '').trim() !== ${JSON.stringify(summaryWorking)}`,
            STATE_WAIT_MS
        );
        const summaryCompare = await text("[data-files-range-summary]");
        const comparingNow = await present("[data-compare-column]");
        await h.ev(`document.querySelector('[data-range-chip="working"]').click()`);
        await settle(
            `(document.querySelector('[data-files-range-summary]')?.textContent || '').trim() === ${JSON.stringify(summaryWorking)} && document.querySelector('[data-history-scroll]')?.scrollTop === ${scrollBeforeRange}`,
            STATE_WAIT_MS
        );
        const summaryBack = await text("[data-files-range-summary]");
        const scrollAfterRange = await h.ev(`document.querySelector('[data-history-scroll]').scrollTop`);
        rec(
            "8. the chips switch the read, say so in words, and keep the reader's place",
            summaryWorking.length > 0 &&
                comparingNow &&
                summaryCompare !== summaryWorking &&
                summaryBack === summaryWorking &&
                scrollAfterRange === scrollBeforeRange,
            `working="${summaryWorking}" compare="${summaryCompare}" back="${summaryBack}" scroll=${scrollBeforeRange} -> ${scrollAfterRange}`
        );
        const historyFloor = await floorStep(h, `11. no visible text on the Diff surface's history is under ${MIN_FONT_PX}px`, SURFACE_ROOT);

        // the header and filter row at the column's default 380px: the controls share heights and radii, the
        // search icon replaces the "/" glyph, and no hint text sits inside a button
        const header = JSON.parse(
            await h.ev(`(() => {
                const col = document.querySelector('[data-history-scroll]')?.parentElement;
                if (!col) return "null";
                const r = (el) => { const b = el?.getBoundingClientRect(); return b ? { top: b.top, h: b.height, w: b.width, right: b.right } : null; };
                const radius = (el) => (el ? parseFloat(getComputedStyle(el).borderTopLeftRadius) : null);
                const graph = col.querySelector('button[title="Graph (⇧G)"]');
                const collapse = col.querySelector('button[title="Collapse history"]');
                const input = col.querySelector('[data-history-filter]');
                const field = input?.parentElement;
                const chips = [...col.querySelectorAll('button')].filter((b) => /^(Author|Path)/.test(b.textContent)).map((b) => b.parentElement);
                const row = field?.parentElement;
                const g = r(graph), c = r(collapse);
                return JSON.stringify({
                    colW: r(col).w, colRight: r(col).right,
                    graph: { h: g?.h, radius: radius(graph), text: graph?.textContent, title: graph?.title, pressed: graph?.getAttribute("aria-pressed") },
                    collapse: { h: c?.h, w: c?.w },
                    centres: g && c ? [g.top + g.h / 2, c.top + c.h / 2] : null,
                    field: { h: r(field)?.h, radius: radius(field), icon: !!field?.querySelector("svg"), slash: field?.textContent.includes("/"), title: input?.title },
                    chips: chips.map((el) => ({ text: el.textContent, h: r(el).h, radius: radius(el) })),
                    overflow: [...row.children].filter((el) => r(el).right > r(col).right + 0.5).length,
                });
            })()`)
        );
        const near = (a, b) => a != null && b != null && Math.abs(a - b) < 0.5;
        rec(
            "12. at a 380px history column Graph and collapse are 26px tall and centred together, the filter field and Author/Path chips are 28px with 7px radius, a search icon replaces the /, and nothing clips",
            header != null &&
                Math.abs(header.colW - 380) <= 1 &&
                near(header.graph.h, 26) &&
                near(header.graph.radius, 7) &&
                header.graph.text.trim() === "Graph" &&
                header.graph.title === "Graph (⇧G)" &&
                header.graph.pressed != null &&
                near(header.collapse.h, 26) &&
                near(header.collapse.w, 26) &&
                near(header.centres[0], header.centres[1]) &&
                near(header.field.h, 28) &&
                near(header.field.radius, 7) &&
                header.field.icon &&
                !header.field.slash &&
                header.field.title === "Filter by message (/)" &&
                header.chips.length === 2 &&
                header.chips.every((c) => near(c.h, 28) && near(c.radius, 7)) &&
                header.chips[0].text.startsWith("Author") &&
                header.chips[1].text.startsWith("Path") &&
                header.overflow === 0,
            JSON.stringify(header)
        );
        await h.shot("cdp-shots/git-history-header.png");

        await pick(ctx.names.notRepo, `!!document.querySelector('[data-not-a-repo]')`);
        const calm = await present("[data-not-a-repo]");
        const noFailure = await present("[data-git-failure]");
        rec(
            "9. a plain directory reads as not-a-repository, not a failure",
            calm && !noFailure,
            `notRepo=${calm} failure=${noFailure}`
        );
        await h.shot("cdp-shots/git-history-notrepo.png");

        await pick(ctx.names.broken, `(document.querySelector('[data-git-failure]')?.textContent || '').includes('git log')`);
        const failed = await present("[data-git-failure]");
        const evidence = await text("[data-git-failure]");
        rec(
            "10. an unreadable repository reads as a failure, with git's own message",
            failed && evidence.includes("git log") && evidence.length > 40,
            `failure=${failed} evidence="${evidence.slice(0, 120)}"`
        );
        await h.shot("cdp-shots/git-history-failed.png");
        steps.push(historyFloor);

        return steps;
    },
    async teardown(h, ctx) {
        for (const name of Object.values(ctx.names)) {
            try {
                await h.rpc("deleteproject", { name });
            } catch {
                /* leave a stale registry entry rather than failing teardown */
            }
        }
        for (const dir of ctx.dirs) {
            rmSync(dir, { recursive: true, force: true });
        }
    },
};

// --- diff surface: a comparison at the shipped window size ---------------------------------------
// The layout claim the parity plan was written for: at 1000x700 the history column has to fold to a
// rail, or the commit column leaves the diff pane under its floor and nothing in it can be read.
// Pinned to that size on purpose - at the harness's roomy 1600x950 default there is room for the
// column and the assertion proves nothing.
export const diffCompare = {
    name: "diff-compare",
    surface: "files",
    async arrange(h) {
        const dir = mkdtempSync(join(tmpdir(), "verify-diff-compare-"));
        git(dir, "init", "-q", "--initial-branch=main");
        writeFileSync(join(dir, "README.md"), "# retry\n");
        writeFileSync(
            join(dir, "policy.go"),
            `package retry

func Budget() int {
    return 3
}
`
        );
        git(dir, "add", ".");
        git(dir, "commit", "-q", "-m", "seed the retry package");
        git(dir, "checkout", "-q", "-b", "feature");
        writeFileSync(
            join(dir, "policy.go"),
            `package retry

func Budget() int {
    return 8
}
`
        );
        writeFileSync(
            join(dir, "submit.go"),
            `package retry

func Submit(id string) error {
    return nil
}
`
        );
        git(dir, "add", ".");
        git(dir, "commit", "-q", "-m", "raise the budget, add submit");
        const name = "verify-diff-compare";
        await h.rpc("createproject", { name, path: dir });

        // A second repository, checked out on main with a side branch ahead of it: what compare opens
        // on when the checked-out branch IS the default one. README.md sorts before pkg/ in git's order
        // but a tree draws directories first, so the first file listed differs by mode.
        const dirB = mkdtempSync(join(tmpdir(), "verify-diff-compare-b-"));
        git(dirB, "init", "-q", "--initial-branch=main");
        writeFileSync(join(dirB, "README.md"), "# base\n");
        git(dirB, "add", ".");
        git(dirB, "commit", "-q", "-m", "seed");
        git(dirB, "checkout", "-q", "-b", "side-work");
        writeFileSync(join(dirB, "README.md"), "# base\nside\n");
        mkdirSync(join(dirB, "pkg"));
        writeFileSync(join(dirB, "pkg", "util.go"), "package pkg\n");
        git(dirB, "add", ".");
        git(dirB, "commit", "-q", "-m", "side work");
        git(dirB, "checkout", "-q", "main");
        const nameB = "verify-diff-compare-b";
        await h.rpc("createproject", { name: nameB, path: dirB });

        // Deterministic entry. historyCollapsedAtom is an explicit override that a resize deliberately
        // cannot undo (difflayout.ts), and it is module-level, so it outlives the surface for the whole
        // life of the page. An earlier run of this scenario would otherwise be the thing that decides
        // what "at 1000x700" means below, and a reload is the only route back to "follow the width".
        try {
            await h.ev("location.reload()");
        } catch {
            /* the evaluate is cut off by the navigation it just started */
        }
        for (let waited = 0; waited < 30000; waited += 500) {
            const up = await h
                .ev("!!window.TabRpcClient && !!document.querySelector('nav button')")
                .catch(() => false);
            if (up) break;
            await new Promise((r) => setTimeout(r, 500));
        }
        return { dir, name, dirB, nameB };
    },
    async assert(h, ctx) {
        const steps = [];
        const rec = (step, ok, detail) => steps.push({ step, ok, detail });
        const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
        const present = (sel) => h.ev(`!!document.querySelector(${JSON.stringify(sel)})`);
        const widthOf = (sel) =>
            h.ev(
                `(() => { const el = document.querySelector(${JSON.stringify(sel)});
                  return el ? Math.round(el.getBoundingClientRect().width) : 0; })()`
            );
        const click = async (sel) => {
            const ok = await h.ev(
                `(() => { const el = document.querySelector(${JSON.stringify(sel)});
                  if (!el) return false; el.click(); return true; })()`
            );
            if (!ok) throw new Error(`nothing to click at ${sel}`);
        };
        // a cold dev app compiles the surface's modules on first visit, so the fixed sleeps below are a
        // floor, not a budget - wait for the thing itself rather than guessing how slow the first run is
        const waitFor = async (sel, ms) => {
            for (let waited = 0; waited < ms; waited += 250) {
                if (await present(sel)) return true;
                await sleep(250);
            }
            return false;
        };

        // a fixed sleep's worth at most, until the source's change list and history are both in: a compare entered
        // before then is dropped by that load
        const loadedOn = (dir, subject, ms) =>
            lookEval(h, `
                const { globalStore } = await mod("app/store/jotaiStore.ts");
                const { filesStateAtom } = await mod("app/view/agents/filesstore.ts");
                const { historyCommitsAtom } = await mod("app/view/agents/githistorystore.ts");
                const norm = (p) => String(p ?? "").replace(/\\\\/g, "/").toLowerCase();
                return until(() => norm(globalStore.get(filesStateAtom)?.cwd) === norm(${JSON.stringify(dir)}) &&
                    (globalStore.get(historyCommitsAtom) ?? []).some((c) => c.subject === ${JSON.stringify(subject)}), ${ms});
            `);

        // the shipped window (src-tauri/tauri.conf.json), which is the whole point of this scenario
        await h.cdp("Emulation.setDeviceMetricsOverride", {
            width: 1000,
            height: 700,
            deviceScaleFactor: 1,
            mobile: false,
        });
        await sleep(600);

        await click("[data-files-source-picker]");
        await sleep(200);
        await click(`[data-files-source-option=${JSON.stringify(ctx.name)}]`);
        await loadedOn(ctx.dir, "raise the budget, add submit", PICK_WAIT_MS); // change list + history page

        const railWidth = await widthOf("[data-history-rail]");
        const expandedRow = await present("[data-history-row]");
        rec(
            "1. at 1000x700 the commit column folds to a rail",
            railWidth > 0 && railWidth <= 48 && !expandedRow,
            `railWidth=${railWidth} expandedRows=${expandedRow}`
        );

        await h.cdp("Input.dispatchKeyEvent", {
            type: "keyDown",
            key: "c",
            code: "KeyC",
            text: "c",
            windowsVirtualKeyCode: 67,
        });
        await h.cdp("Input.dispatchKeyEvent", { type: "keyUp", key: "c", code: "KeyC", windowsVirtualKeyCode: 67 });
        // divergence, then the aggregate's own change list
        await polishWaitFor(h, `document.querySelector('[data-range-chip="compare"]')?.getAttribute('aria-pressed') === 'true'`, STATE_WAIT_MS);
        const chipOn = await h.ev(
            `document.querySelector('[data-range-chip="compare"]')?.getAttribute('aria-pressed') === 'true'`
        );
        rec("2. c switches the range to a two-ref comparison", chipOn, `compareChipPressed=${chipOn}`);

        // the rail stands in for the compare column at this width too, so prove the column is what it
        // unfolds into rather than a separate history-only affordance
        await click('[data-history-rail] button[title="Expand history"]');
        await polishWaitFor(h, `!!document.querySelector('[data-compare-column]')`, STATE_WAIT_MS);
        const column = await present("[data-compare-column]");
        await click('button[title="Collapse history"]');
        await polishWaitFor(h, `!!document.querySelector('[data-history-rail]')`, STATE_WAIT_MS);
        const railBack = await present("[data-history-rail]");
        rec(
            "3. the rail unfolds into the compare column and back",
            column && railBack,
            `column=${column} railBack=${railBack}`
        );

        await waitFor('[data-changed-file-row="policy.go"]', 8000);
        const files = await h.ev(
            `Array.from(document.querySelectorAll('[data-changed-file-row]')).map(e => e.dataset.changedFileRow).join(',')`
        );
        rec(
            "4. the aggregate lists what the branch changed",
            files.includes("policy.go") && files.includes("submit.go"),
            `files=${files}`
        );

        // the modified file, not the added one: it is the case that needs both FileAtRef reads. Recorded
        // as part of the step rather than thrown, so a miss here still reports what the four above found.
        const opened = await h.ev(
            `(() => { const el = document.querySelector('[data-changed-file-row="policy.go"]');
              if (!el) return false; el.click(); return true; })()`
        );
        // two FileAtRef reads, then Monaco's first mount
        await polishWaitFor(
            h,
            `!!document.querySelector('[data-diff-pane] .monaco-diff-editor') && document.querySelector('[data-diff-pane]').getBoundingClientRect().width >= 400`,
            STATE_WAIT_MS
        );
        const editor = await present("[data-diff-pane] .monaco-diff-editor");
        const paneWidth = await widthOf("[data-diff-pane]");
        rec(
            "5. the file opens in Monaco, in a pane wide enough to read",
            opened && editor && paneWidth >= 400,
            `clicked=${opened} monaco=${editor} paneWidth=${paneWidth}`
        );
        await h.shot("cdp-shots/diff-compare.png");
        steps.push(await floorStep(h, `6. no visible text on the Diff surface is under ${MIN_FONT_PX}px`, SURFACE_ROOT));

        // pick the second repository, which is on its default branch; a new source replaces the compare range
        await click("[data-files-source-picker]");
        await sleep(200);
        await click(`[data-files-source-option=${JSON.stringify(ctx.nameB)}]`);
        await loadedOn(ctx.dirB, "seed", PICK_WAIT_MS);
        await click('[data-range-chip="compare"]');
        // the picker opens with the pair once the compare range is on
        await waitFor('[data-range-chip="compare"][aria-pressed="true"]', 8000);
        await waitFor('input[placeholder="base ref"]', 4000);
        // the pair fills in and the first drawn file opens
        await polishWaitFor(
            h,
            `['base ref', 'head ref'].every((p) => document.querySelector('input[placeholder="' + p + '"]')?.value) && document.querySelector('[data-changed-file-row]')?.getAttribute('aria-current') === 'true'`,
            STATE_WAIT_MS
        );

        // entering compare opens the picker with the pair in its two fields
        const pair = await h.ev(
            `['base ref', 'head ref'].map(p => document.querySelector('input[placeholder="' + p + '"]')?.value ?? '').join('...')`
        );
        rec(
            "7. on the default branch, compare opens on two different refs",
            pair === "main...side-work",
            `pair="${pair}"`
        );

        // tree mode is the default: the first drawn row is pkg/util.go, not git's first path README.md
        const rows = await h.ev(
            `Array.from(document.querySelectorAll('[data-changed-file-row]')).map(e => e.dataset.changedFileRow + (e.getAttribute('aria-current') === 'true' ? '*' : '')).join(',')`
        );
        rec(
            "8. compare opens the first listed file",
            rows.split(",")[0] === "pkg/util.go*" && rows.split(",").filter((r) => r.endsWith("*")).length === 1,
            `rows=${rows}`
        );

        // open the picker and type: suggestions show while the field is focused, and go when it is not
        await h.ev(`(() => { const i = document.querySelector('input[placeholder="base ref"]'); i?.focus(); i?.select(); })()`);
        await sleep(300);
        await h.cdp("Input.insertText", { text: "ma" });
        await polishWaitFor(h, `document.querySelectorAll('[data-ref-suggestion]').length > 0`, STATE_WAIT_MS);
        const open = await h.ev(`document.querySelectorAll('[data-ref-suggestion]').length`);
        const box = await h.ev(
            `(() => { const r = document.querySelector('[data-diff-pane]')?.getBoundingClientRect();
              return r ? { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2) } : null; })()`
        );
        if (box) {
            const m = { x: box.x, y: box.y, button: "left", clickCount: 1 };
            await h.cdp("Input.dispatchMouseEvent", { type: "mousePressed", ...m });
            await h.cdp("Input.dispatchMouseEvent", { type: "mouseReleased", ...m });
        }
        await polishWaitFor(h, `document.querySelectorAll('[data-ref-suggestion]').length === 0`, STATE_WAIT_MS);
        const closed = await h.ev(`document.querySelectorAll('[data-ref-suggestion]').length`);
        rec(
            "9. suggestions close on blur",
            open > 0 && box != null && closed === 0,
            `open=${open} diffPane=${box != null} afterClick=${closed}`
        );
        await h.shot("cdp-shots/diff-compare-default-pair.png");

        const s10 = "10. r refreshes the comparison: a commit on the head branch raises its ahead count";
        try {
            // Escape in the field cancels the edit step 9 left open, and only the edit
            await h.ev(`document.querySelector('input[placeholder="base ref"]')?.focus()`);
            const esc = { key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 };
            await h.cdp("Input.dispatchKeyEvent", { type: "keyDown", ...esc });
            await h.cdp("Input.dispatchKeyEvent", { type: "keyUp", ...esc });
            const pairBack = await waitFor("[data-ref-pair]", 4000);
            // the ahead count is drawn in the compare column, which step 3 left folded to the rail
            await h.ev(`document.querySelector('[data-history-rail] button[title="Expand history"]')?.click()`);
            await waitFor("[data-compare-column]", 4000);
            const aheadOf = () =>
                h.ev(`(() => {
                    const m = (document.querySelector("[data-compare-column]")?.textContent ?? "").match(/(\\d+) ahead/);
                    return m ? Number(m[1]) : 0;
                })()`);
            const before = await aheadOf();
            // a commit on side-work without checking it out: the working tree the surface polls stays put
            const tip = git(ctx.dirB, "rev-parse", "side-work").toString().trim();
            const sha = git(ctx.dirB, "commit-tree", `${tip}^{tree}`, "-p", tip, "-m", "more side work").toString().trim();
            git(ctx.dirB, "update-ref", "refs/heads/side-work", sha);
            await h.ev("document.activeElement?.blur?.()");
            await h.cdp("Input.dispatchKeyEvent", { type: "keyDown", key: "r", code: "KeyR", text: "r", windowsVirtualKeyCode: 82 });
            await h.cdp("Input.dispatchKeyEvent", { type: "keyUp", key: "r", code: "KeyR", windowsVirtualKeyCode: 82 });
            let after = before;
            for (let waited = 0; waited < 8000 && after <= before; waited += 250) {
                await sleep(250);
                after = await aheadOf();
            }
            rec(s10, pairBack && before > 0 && after === before + 1, `pairBack=${pairBack} ahead=${before} -> ${after}`);
            await h.shot("cdp-shots/diff-compare-refresh.png");
        } catch (e) {
            rec(s10, false, String(e?.message ?? e));
        }

        const s11 =
            "11. at 1000x700, Nothing to compare renders through SurfaceEmptyState, its title the size of the surface's Pick something to review";
        try {
            // a branch whose tree is main's: one commit ahead, no file differences
            const same = git(ctx.dirB, "commit-tree", "main^{tree}", "-p", "main", "-m", "same tree").toString().trim();
            git(ctx.dirB, "update-ref", "refs/heads/same-tree", same);
            await click("[data-ref-pair]");
            const head = `document.querySelector('input[placeholder="head ref"]')`;
            const editing = await waitFor('input[placeholder="head ref"]', 4000);
            await h.ev(setInputExpr(head, "same-tree"));
            await h.ev(`${head}?.focus()`);
            const enter = { key: "Enter", code: "Enter", windowsVirtualKeyCode: 13 };
            await h.cdp("Input.dispatchKeyEvent", { type: "keyDown", ...enter });
            await h.cdp("Input.dispatchKeyEvent", { type: "keyUp", ...enter });
            const nothing = '[data-diff-pane] [data-diff-empty="nothing"]';
            const shown = editing && (await waitFor(nothing, 8000));
            const paneTitle = await h.ev(`(() => { const t = document.querySelector(${JSON.stringify(`${nothing} h2`)});
                return t ? { text: t.textContent, fontSize: getComputedStyle(t).fontSize } : null; })()`);
            await h.shot("cdp-shots/diff-compare-nothing.png");
            // the surface-level state shows with no scope; focus can move the scope to an agent on the next
            // effect, so the title is read as it mounts, and the scope is put back after
            const surfaceTitle = await lookEval(h, `
                const { globalStore } = await mod("app/store/jotaiStore.ts");
                const model = ${MODEL};
                const prev = globalStore.get(model.diffScopeAtom);
                let fontSize = null;
                const read = () => {
                    const t = [...document.querySelectorAll("h2")].find((e) => e.textContent === "Pick something to review");
                    if (t != null && fontSize == null) fontSize = getComputedStyle(t).fontSize;
                };
                const mo = new MutationObserver(read);
                mo.observe(document.body, { childList: true, subtree: true });
                globalStore.set(model.diffScopeAtom, null);
                await until(() => fontSize != null, 5000);
                mo.disconnect();
                globalStore.set(model.diffScopeAtom, prev);
                return { fontSize };
            `);
            rec(
                s11,
                shown && paneTitle?.text === "Nothing to compare" && paneTitle.fontSize === surfaceTitle?.fontSize,
                JSON.stringify({ editing, shown, paneTitle, surfaceTitle })
            );
        } catch (e) {
            rec(s11, false, String(e?.message ?? e));
        }

        return steps;
    },
    async teardown(h, ctx) {
        // This scenario is the only one that drives module-level Diff state, and both bits it touches
        // OUTLIVE the surface: compare mode, and an explicit collapse that a resize deliberately cannot
        // undo (difflayout.ts). Leaving the column explicitly collapsed makes the next Diff scenario read
        // a rail at 1600x950 and find no [data-history-scroll] at all, which is how this was found.
        const esc = { key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 };
        await h.cdp("Input.dispatchKeyEvent", { type: "keyDown", ...esc });
        await h.cdp("Input.dispatchKeyEvent", { type: "keyUp", ...esc });
        await h.ev(`document.querySelector('[data-history-rail] button[title="Expand history"]')?.click()`);
        await h.cdp("Emulation.clearDeviceMetricsOverride", {}).catch(() => {});
        for (const name of [ctx.name, ctx.nameB]) {
            try {
                await h.rpc("deleteproject", { name });
            } catch {
                /* leave a stale registry entry rather than failing teardown */
            }
        }
        for (const dir of [ctx.dir, ctx.dirB]) {
            try {
                // the surface is still scoped here, so wavesrv may hold the repo open a moment longer
                rmSync(dir, { recursive: true, force: true });
            } catch {
                /* a leftover temp repo is cheaper than a failed teardown */
            }
        }
    },
};

// --- diff surface: review marks in the changed-file list -----------------------------------------
// docs/superpowers/plans/2026-10-12-diff-review-marks.md, end to end on a temp repo: marking from
// the row box, v and the header button, a directory box, a file that changed after it was marked, a
// reload, and a commit and a compare aggregate that keep marks of their own.
const REVIEW_STORAGE_KEY = "diff.review.marks";

// A claude agent opens on its own edits, and offers its session range only once its transcript has a session start:
// one timestamped record, outside the repo so it is no change of its own, a minute ahead so the anchor is HEAD
function seedSessionTranscript(cwd) {
    const root = mkdtempSync(join(tmpdir(), "verify-diff-session-"));
    const path = join(root, "session.jsonl");
    const line = { type: "user", cwd, timestamp: new Date(Date.now() + 60_000).toISOString(), message: { role: "user", content: "start" } };
    writeFileSync(path, JSON.stringify(line) + "\n");
    return { root, path };
}

// the retry package on a feature branch, and a working tree with one file of each status the list draws:
// README.md modified, src/retry/policy.go modified, src/retry/backoff.go added, src/retry/legacy.go deleted
function seedRetryRepo(prefix) {
    const dir = mkdtempSync(join(tmpdir(), prefix));
    git(dir, "init", "-q", "--initial-branch=main");
    mkdirSync(join(dir, "src", "retry"), { recursive: true });
    writeFileSync(join(dir, "README.md"), "# retry\n");
    writeFileSync(join(dir, "src", "retry", "policy.go"), "package retry\n\nfunc Budget() int {\n    return 3\n}\n");
    writeFileSync(join(dir, "src", "retry", "legacy.go"), "package retry\n\nfunc Legacy() {}\n");
    git(dir, "add", ".");
    git(dir, "commit", "-q", "-m", "seed the retry package");
    git(dir, "checkout", "-q", "-b", "feature");
    writeFileSync(join(dir, "src", "retry", "policy.go"), "package retry\n\nfunc Budget() int {\n    return 8\n}\n");
    writeFileSync(
        join(dir, "src", "retry", "submit.go"),
        "package retry\n\nfunc Submit(id string) error {\n    return nil\n}\n"
    );
    git(dir, "add", ".");
    git(dir, "commit", "-q", "-m", "raise the budget, add submit");
    // the working tree: four files, one of each status the list draws
    writeFileSync(join(dir, "README.md"), "# retry\n\nBudgets and backoff for job submission.\n");
    writeFileSync(
        join(dir, "src", "retry", "policy.go"),
        "package retry\n\nfunc Budget() int {\n    return 8\n}\n\nfunc Floor() int {\n    return 1\n}\n"
    );
    writeFileSync(join(dir, "src", "retry", "backoff.go"), "package retry\n\nfunc Backoff(n int) int {\n    return n * 2\n}\n");
    git(dir, "add", "-N", "src/retry/backoff.go");
    rmSync(join(dir, "src", "retry", "legacy.go"));
    return dir;
}

export const diffReviewMarks = {
    name: "diff-review-marks",
    surface: "files",
    async arrange(h) {
        const dir = seedRetryRepo("verify-diff-review-");
        const name = "verify-diff-review-marks";
        await h.rpc("createproject", { name, path: dir });

        // the store reads localStorage once, at module load, so the key is cleared before the reload that
        // gives this scenario fresh module state; teardown puts back whatever the user had
        const prevMarks = await h.ev(`localStorage.getItem(${JSON.stringify(REVIEW_STORAGE_KEY)})`);
        await h.ev(`localStorage.removeItem(${JSON.stringify(REVIEW_STORAGE_KEY)})`);
        await reloadApp(h);
        return { dir, name, prevMarks };
    },
    async assert(h, ctx) {
        const steps = [];
        const rec = (step, ok, detail) => steps.push({ step, ok, detail });
        const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
        const q = (sel) => `document.querySelector(${JSON.stringify(sel)})`;
        const rowSel = (path) => `[data-changed-file-row=${JSON.stringify(path)}]`;
        const boxSel = (path) => `[data-review-toggle=${JSON.stringify(path)}]`;
        const DIR = "src/retry";
        const dirRowSel = `[data-changed-dir-row=${JSON.stringify(DIR)}]`;
        const dirBoxSel = `[data-review-toggle-dir=${JSON.stringify(DIR)}]`;
        const until = async (expr, ms = 8000) => {
            for (let waited = 0; waited < ms; waited += 250) {
                if (await h.ev(expr).catch(() => false)) return true;
                await sleep(250);
            }
            return false;
        };
        const click = (sel) => h.ev(`(() => { const el = ${q(sel)}; if (!el) return false; el.click(); return true; })()`);
        const stateOf = (path) => h.ev(`${q(rowSel(path))}?.dataset.reviewState ?? "absent"`);
        const openRow = () => h.ev(`${q('[data-changed-file-row][aria-current="true"]')}?.dataset.changedFileRow ?? ""`);
        const rows = () =>
            h.ev(`Array.from(document.querySelectorAll('[data-changed-file-row]')).map(e => e.dataset.changedFileRow).join(',')`);
        const progress = async () =>
            JSON.parse(
                await h.ev(`(() => { const el = ${q("[data-files-reviewed]")};
                  return JSON.stringify(el ? { done: el.dataset.done, total: el.dataset.total, text: el.textContent }
                                           : { done: null, total: null, text: "" }); })()`)
            );
        const doneIs = (n) => `${q("[data-files-reviewed]")}?.dataset.done === ${JSON.stringify(String(n))}`;
        const stateIs = (path, state) => `${q(rowSel(path))}?.dataset.reviewState === ${JSON.stringify(state)}`;
        const isOpen = (path) => `${q(rowSel(path))}?.getAttribute("aria-current") === "true"`;
        const press = async (key, code, vk) => {
            // an open diff can hold focus in Monaco, where the dispatcher lets every key through
            await h.ev("document.activeElement?.blur?.()");
            await h.cdp("Input.dispatchKeyEvent", { type: "keyDown", key, code, text: key, windowsVirtualKeyCode: vk });
            await h.cdp("Input.dispatchKeyEvent", { type: "keyUp", key, code, windowsVirtualKeyCode: vk });
        };
        const pin = () =>
            h.cdp("Emulation.setDeviceMetricsOverride", { width: 1600, height: 950, deviceScaleFactor: 1, mobile: false });
        const pick = async () => {
            await click("[data-files-source-picker]");
            const option = `[data-files-source-option=${JSON.stringify(ctx.name)}]`;
            await until(`!!${q(option)}`, 4000);
            await click(option);
            return until(`!!${q(rowSel("src/retry/backoff.go"))}`, 15000);
        };

        try {
            await pin();
            await sleep(400);
            const picked = await pick();
            const listed = await until(`document.querySelectorAll('[data-changed-file-row]').length === 4`, 4000);
            const allNone = await until(
                `Array.from(document.querySelectorAll('[data-changed-file-row]')).every(e => e.dataset.reviewState === "none")`,
                2000
            );
            let p = await progress();
            rec(
                "1. the working tree lists 4 unreviewed files and a progress line at 0/4",
                picked && listed && allNone && p.done === "0" && p.total === "4",
                `rows=${await rows()} progress=${p.done}/${p.total}`
            );
            await h.shot("cdp-shots/diff-review-marks-empty.png");

            await click(rowSel("README.md"));
            const headerUp = await until(`!!${q("[data-review-open]")}`);
            await press("v", "KeyV", 86);
            const advanced = await until(`${stateIs("README.md", "ok")} && ${doneIs(1)} && ${isOpen("src/retry/backoff.go")}`);
            rec(
                "2. v marks README.md and opens the next unreviewed file, wrapping round to src/retry/backoff.go",
                headerUp && advanced,
                `header=${headerUp} README=${await stateOf("README.md")} done=${(await progress()).done} open=${await openRow()}`
            );
            await h.shot("cdp-shots/diff-review-marks-partial.png");

            await click(boxSel("src/retry/policy.go"));
            const boxed = await until(stateIs("src/retry/policy.go", "ok"));
            await sleep(300); // a selection move would land with the mark, so give it a beat to show
            const stayed = (await openRow()) === "src/retry/backoff.go";
            rec(
                "3. a box on another row marks it without moving the open file",
                boxed && stayed,
                `policy=${await stateOf("src/retry/policy.go")} open=${await openRow()}`
            );

            const partialDir = await until(`${q(dirRowSel)}?.textContent.includes("1/3")`, 3000);
            rec(
                "4a. the src/retry directory row reads 1/3",
                partialDir,
                `dirRow="${await h.ev(`${q(dirRowSel)}?.textContent ?? "absent"`)}"`
            );
            await h.shot("cdp-shots/diff-review-marks-dir-partial.png");

            await click(dirBoxSel);
            const allDone = await until(
                `${stateIs("src/retry/backoff.go", "ok")} && ${stateIs("src/retry/legacy.go", "ok")} && ${doneIs(4)}`
            );
            p = await progress();
            rec(
                "4b. the directory box marks the rest, and the progress line reads all 4 reviewed",
                allDone && p.text.includes("all 4 reviewed"),
                `done=${p.done}/${p.total} text="${p.text}"`
            );
            await h.shot("cdp-shots/diff-review-marks-all.png");

            await click(dirRowSel);
            const folded = await until(`!${q(rowSel("src/retry/policy.go"))} && !!${q(dirRowSel)}`, 3000);
            const foldedBox = await h.ev(`${q(dirBoxSel)}?.getAttribute("aria-pressed") === "true"`);
            rec(
                "4c. the collapsed directory keeps its reviewed box",
                folded && foldedBox,
                `collapsed=${folded} boxPressed=${foldedBox}`
            );
            await h.shot("cdp-shots/diff-review-marks-dir-collapsed.png");
            await click(dirRowSel);
            await until(`!!${q(rowSel("src/retry/policy.go"))}`, 3000);

            appendFileSync(join(ctx.dir, "src", "retry", "policy.go"), "\n// floors stay above zero\n");
            await press("r", "KeyR", 82);
            const stale = await until(`${stateIs("src/retry/policy.go", "stale")} && ${doneIs(3)}`, 15000);
            rec(
                "5. a file edited after it was marked reads stale and drops out of the count",
                stale,
                `policy=${await stateOf("src/retry/policy.go")} done=${(await progress()).done}`
            );
            await h.shot("cdp-shots/diff-review-marks-stale.png");

            // the header labels its buttons only on a pane of LABELLED_MIN_PX (diffoptions.ts), which 1600px
            // leaves about 760px of, so this one step widens the window to show the label
            await h.cdp("Emulation.setDeviceMetricsOverride", { width: 2000, height: 950, deviceScaleFactor: 1, mobile: false });
            await click(rowSel("README.md"));
            const pressed = await until(`${q("[data-review-open]")}?.getAttribute("aria-pressed") === "true"`);
            await until(`${q("[data-review-open]")}?.textContent.startsWith("Reviewed")`, 3000);
            const label = await h.ev(`${q("[data-review-open]")}?.textContent ?? ""`);
            await h.shot("cdp-shots/diff-review-marks-header-reviewed.png");
            await pin();
            await click("[data-review-open]");
            const unmarked = await until(stateIs("README.md", "none"));
            await sleep(300);
            const keptOpen = (await openRow()) === "README.md";
            rec(
                "6. the header button reads Reviewed on a marked file, and unmarking it stays on that file",
                pressed && label.startsWith("Reviewed") && unmarked && keptOpen,
                `pressed=${pressed} label="${label}" README=${await stateOf("README.md")} open=${await openRow()}`
            );

            await reloadApp(h);
            await pin();
            await h.goto("files");
            const repicked = await pick();
            const kept = await until(
                `${stateIs("src/retry/backoff.go", "ok")} && ${stateIs("src/retry/policy.go", "stale")}`,
                4000
            );
            rec(
                "7. marks survive a reload",
                repicked && kept,
                `backoff=${await stateOf("src/retry/backoff.go")} policy=${await stateOf("src/retry/policy.go")}`
            );

            const commitClicked = await h.ev(`(() => {
                const row = Array.from(document.querySelectorAll('[data-history-row]'))
                    .find((r) => r.textContent.includes("raise the budget, add submit"));
                const btn = row?.querySelector("button");
                if (!btn) return false;
                btn.click();
                return true;
            })()`);
            const commitRows = await until(
                `!!${q(rowSel("src/retry/submit.go"))} && !${q(rowSel("README.md"))} && document.querySelectorAll('[data-changed-file-row]').length === 2`
            );
            const commitFresh =
                (await stateOf("src/retry/policy.go")) === "none" && (await stateOf("src/retry/submit.go")) === "none";
            // one box at a time: a box on the open file advances the selection, which re-renders the list
            await click(boxSel("src/retry/policy.go"));
            await until(stateIs("src/retry/policy.go", "ok"), 3000);
            await click(boxSel("src/retry/submit.go"));
            const commitAll = await until(`${doneIs(2)} && ${q("[data-files-reviewed]")}?.textContent.includes("all 2 reviewed")`);
            rec(
                "8. the feature commit keeps marks of its own, separate from the working tree",
                commitClicked && commitRows && commitFresh && commitAll,
                `clicked=${commitClicked} rows=${await rows()} startedNone=${commitFresh} text="${(await progress()).text}"`
            );
            await h.shot("cdp-shots/diff-review-marks-commit.png");

            await press("c", "KeyC", 67);
            const comparing = await until(
                `${q('[data-range-chip="compare"]')}?.getAttribute("aria-pressed") === "true" && !!${q(rowSel("src/retry/submit.go"))} && ${doneIs(0)}`,
                10000
            );
            // entering compare opens the ref editor on the pair it already reads; applying that pair as
            // it stands closes the editor, whose suggestions would otherwise cover pane 2 in the shot
            await h.ev(`(() => {
                const root = document.querySelector('input[placeholder="base ref"]')?.parentElement?.parentElement;
                Array.from(root?.querySelectorAll("button") ?? []).find((b) => b.textContent.trim() === "Compare")?.click();
            })()`);
            await until(`!document.querySelector('input[placeholder="base ref"]') && !!${q(boxSel("src/retry/submit.go"))}`, 5000);
            await click(boxSel("src/retry/submit.go"));
            const oneMarked = await until(doneIs(1));
            p = await progress();
            rec(
                "9a. the compare aggregate starts unreviewed, and one mark reads 1/N",
                comparing && oneMarked && p.text.includes(`1/${p.total} reviewed`),
                `rows=${await rows()} done=${p.done}/${p.total} text="${p.text}"`
            );
            await h.shot("cdp-shots/diff-review-marks-compare.png");

            await click("[data-review-clear]");
            const cleared = await until(doneIs(0), 3000);
            rec("9b. Clear drops the aggregate's marks", cleared, `done=${(await progress()).done}`);
        } catch (e) {
            rec("scenario aborted", false, String(e?.message ?? e));
        }
        return steps;
    },
    async teardown(h, ctx) {
        // compare mode and an explicit history collapse both outlive the surface (see diff-compare)
        const esc = { key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 };
        await h.cdp("Input.dispatchKeyEvent", { type: "keyDown", ...esc });
        await h.cdp("Input.dispatchKeyEvent", { type: "keyUp", ...esc });
        await h.ev(`document.querySelector('[data-history-rail] button[title="Expand history"]')?.click()`);
        await h.ev(restoreLocalStorage(REVIEW_STORAGE_KEY, ctx.prevMarks));
        try {
            await h.rpc("deleteproject", { name: ctx.name });
        } catch {
            /* leave a stale registry entry rather than failing teardown */
        }
        try {
            rmSync(ctx.dir, { recursive: true, force: true });
        } catch {
            /* a leftover temp repo is cheaper than a failed teardown */
        }
    },
};

// --- diff surface: comments on the diff's lines ---------------------------------------------------
// docs/superpowers/plans/2026-10-26-diff-comments.md, Task 3, on diff-review-marks's temp repo: the + on a
// hovered line, `m` on a selection, a note with an `m` in it, edit and delete, a removed range in split view,
// and a comment that follows its lines when the working tree moves them.
const COMMENT_STORAGE_KEY = "diff.comments.pending";
const SHIFT = 8;
// in-page: where line n's number sits in one side's editor of the diff pane, and where that editor's text starts
const DIFF_LINE_LIB = `
const lineBox = (side, n) => {
    const ed = document.querySelector('[data-diff-pane] .editor.' + side);
    const el = ed && [...ed.querySelectorAll('.margin-view-overlays .line-numbers')]
        .find((e) => e.textContent.trim() === String(n));
    if (!el || el.getBoundingClientRect().height === 0) return null;
    const r = el.getBoundingClientRect();
    const text = ed.querySelector('.view-lines').getBoundingClientRect();
    return { top: r.top, bottom: r.bottom, mid: (r.top + r.bottom) / 2, textLeft: text.left };
};`;

// Task 4's steps: the Prompt board's three notes, on policy.go as the board draws it, from a shell tab made a
// roster agent (its block's cwd is the temp repo)
const DC_AGENT_TOPIC = "verify-diff-comments-agent";
const PLUS_HOVER_TRIES = 3;
const RANGE_DRAFT_TRIES = 3;
const RANGE_DRAFT_DEADLINE_MS = 20_000;
const DC_POLICY_BOARD = "package retry\n\nfunc Budget() int {\n    return 8\n}\n\nfunc Floor() int {\n    return 1\n}\n";
const DC_NOTE_RETURN = "Why 8? The incident note says five retries were enough. Put the reason in a comment above the return.";
const DC_NOTE_FLOOR = "A floor of 1 means a zero budget can never be configured. Return 0 here and let Budget enforce the minimum.";
const DC_NOTE_LEGACY = "Keep Legacy() for one release; the scheduler still calls it.";

// A run arranged as diff-review-marks-run arranges its own: deferred, written done with sealed evidence (which
// draws the sheet's diff link), and with a landing tree and no land state, so it has not landed. Opened the way
// a finished run's sheet opens it.
async function openDcRun(h, ctx, { until, q, rowSel }) {
    const cwd = mkdtempSync(join(tmpdir(), "verify-diff-comments-run-"));
    ctx.run = { cwd };
    try {
        git(cwd, "init", "-q", "--initial-branch=main");
        mkdirSync(join(cwd, "src", "retry"), { recursive: true });
        writeFileSync(join(cwd, "src", "retry", "policy.go"), "package retry\n\nfunc Budget() int {\n    return 3\n}\n");
        git(cwd, "add", ".");
        git(cwd, "commit", "-q", "-m", "seed the retry package");
        const wslist = await h.rpc("workspacelist", null);
        const ch = await h.rpc("createchannel", { name: "verify-diff-comments-run", projectpath: cwd });
        ctx.run.channelId = ch.oid;
        const created = await h.rpc("createrun", {
            channelid: ch.oid,
            workspaceid: wslist[0].workspacedata.oid,
            goal: "verify diff-comments: do nothing, make no file changes, stop immediately",
            runtime: "claude",
            mode: "orchestrator",
            deferstart: true,
        });
        ctx.run.runId = created.run.id;
        ctx.run.landPath = created.run.landpath;
        const tree = created.run.landpath || cwd;
        writeFileSync(join(tree, "src", "retry", "policy.go"), "package retry\n\nfunc Budget() int {\n    return 8\n}\n");
        git(tree, "add", "src");
        git(tree, "commit", "-q", "-m", "raise the budget");
        const oref = `run:${created.run.id}`;
        const evidence = {
            capturedts: Date.now(),
            hash: "",
            files: [{ path: "src/retry/policy.go", stat: "M", add: 1, del: 1 }],
            addtotal: 1,
            deltotal: 1,
            runtimems: 0,
            durationms: 0,
        };
        const stored = await waveService(h, "object", "GetObject", [oref]);
        await waveService(
            h,
            "object",
            "UpdateObject",
            [{ ...stored, otype: "run", status: "done", report: "", evidence, landpath: tree }, false],
            FINAL_SHOTS_UICTX
        );
        // UpdateObject publishes nothing, and a page that loaded the run before it keeps a planning run with no diff link
        await lookEval(h, `const WOS = await mod("app/store/wos.ts"); await WOS.reloadWaveObject(${JSON.stringify(oref)});`);
        await h.goto("jarvis");
        await until(`typeof window.__openAddress === "function"`, 5000);
        await h.ev(`window.__openAddress(${JSON.stringify(oref)})`);
        const link = `[...document.querySelectorAll("[data-evidence-block] button")].find((b) => /open the repository diff/.test(b.textContent || ""))`;
        const linked = await until(`!!(${link})`, 10000);
        await h.ev(`${link}?.click()`);
        const listed = await until(`!!${q(rowSel("src/retry/policy.go"))}`, 15000);
        return { ok: linked && listed, linked, listed, landpath: created.run.landpath };
    } catch (e) {
        return { ok: false, error: String(e?.message ?? e) };
    }
}

// --- diff surface: the row a source opens on --------------------------------------------------------
// defaultSelection opens a dirty tree on its uncommitted row. Picking an agent source whose folder a project
// source already showed must land there too, as must picking it straight after a reload.
const DSR_AGENT_TOPIC = "verify-diff-source-row-agent";
export const diffSourceRow = {
    name: "diff-source-row",
    surface: "files",
    async arrange(h) {
        const dir = seedRetryRepo("verify-diff-source-row-");
        const name = "verify-diff-source-row";
        await h.rpc("createproject", { name, path: dir });
        return { dir, name, transcript: seedSessionTranscript(dir) };
    },
    async assert(h, ctx) {
        const steps = [];
        const rec = (step, ok, detail) => steps.push({ step, ok, detail });
        const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
        const q = (sel) => `document.querySelector(${JSON.stringify(sel)})`;
        const until = async (expr, ms = 8000) => {
            for (let waited = 0; waited < ms; waited += 250) {
                if (await h.ev(expr).catch(() => false)) return true;
                await sleep(250);
            }
            return false;
        };
        const click = (sel) => h.ev(`(() => { const el = ${q(sel)}; if (!el) return false; el.click(); return true; })()`);
        const README = `[data-changed-file-row="README.md"]`;
        const selectedRow = () =>
            h.ev(`[...document.querySelectorAll("[data-history-row] > button.bg-surface-selected")].map((b) => b.textContent).join(" | ")`);
        // the row settles after both the change list and the history land; read it once it has held for a second
        const settledRow = async () => {
            let last = null;
            for (let waited = 0; waited < 8000; waited += 500) {
                const now = await selectedRow();
                if (now && now === last) return now;
                last = now;
                await sleep(500);
            }
            return last;
        };
        const agentRow = `[...document.querySelectorAll("button")].find((b) => !b.dataset.filesSourceOption &&
            (b.querySelector("span.truncate")?.textContent ?? "").startsWith(${JSON.stringify(DSR_AGENT_TOPIC)}))`;
        // a claude agent opens on its own edits, which list nothing here; these steps are about the session range
        const sessionChip = `[data-range-chip="session"]`;
        // each wait reported on its own, so a failure names the one that timed out
        const pickAgent = async () => {
            await click("[data-files-source-picker]");
            const listed = await until(`!!(${agentRow})`, 10000);
            await h.ev(`${agentRow}?.click()`);
            const onEdits = await until(`${q('[data-range-chip="edits"]')}?.getAttribute("aria-pressed") === "true"`, 15000);
            await click(sessionChip);
            const onSession = await until(`${q(sessionChip)}?.getAttribute("aria-pressed") === "true"`, 15000);
            const readme = await until(`!!${q(README)}`, 15000);
            return { ok: listed && onEdits && onSession && readme, listed, onEdits, onSession, readme };
        };
        try {
            await h.cdp("Emulation.setDeviceMetricsOverride", { width: 1600, height: 950, deviceScaleFactor: 1, mobile: false });
            await click("[data-files-source-picker]");
            const option = `[data-files-source-option=${JSON.stringify(ctx.name)}]`;
            await until(`!!${q(option)}`, 4000);
            await click(option);
            const projectListed = await until(`!!${q(README)}`, 15000);
            const onProject = await settledRow();
            rec(
                "1. a project source on a dirty tree opens on Uncommitted changes",
                projectListed && /Uncommitted changes/.test(onProject ?? ""),
                JSON.stringify({ projectListed, selected: onProject })
            );

            await openCanvasTerminal(h, ctx, DSR_AGENT_TOPIC);
            await h.rpc("setmeta", { oref: `block:${ctx.blockId}`, meta: { "cmd:cwd": ctx.dir } });
            await h.rpc("eventpublish", {
                event: "agent:status",
                scopes: [`block:${ctx.blockId}`],
                persist: 1,
                data: { oref: `block:${ctx.blockId}`, state: "working", agent: "claude", cwd: ctx.dir, transcriptpath: ctx.transcript.path, ts: Date.now() },
            });
            const agentPicked = await pickAgent();
            const onAgent = await settledRow();
            rec(
                "2. switching to an agent source in the same folder opens on its session range's own row, Since session start",
                agentPicked.ok && /Since session start/.test(onAgent ?? ""),
                JSON.stringify({ ...agentPicked, selected: onAgent })
            );
            await h.shot("cdp-shots/diff-source-row-agent.png");

            await reloadApp(h);
            await h.goto("files");
            const reloadPicked = await pickAgent();
            const afterReload = await settledRow();
            rec(
                "3. after a reload, picking the agent source first opens on its session range's own row, Since session start",
                reloadPicked.ok && /Since session start/.test(afterReload ?? ""),
                JSON.stringify({ ...reloadPicked, selected: afterReload })
            );
        } catch (e) {
            rec("scenario aborted", false, String(e?.message ?? e));
        }
        return steps;
    },
    async teardown(h, ctx) {
        if (ctx.tabId) {
            try {
                await waveService(h, "workspace", "CloseTab", [ctx.workspaceId, ctx.tabId, false]);
            } catch {
                /* a tab left open is cheaper than a failed teardown */
            }
        }
        try {
            await h.rpc("deleteproject", { name: ctx.name });
        } catch {
            /* leave a stale registry entry rather than failing teardown */
        }
        try {
            rmSync(ctx.dir, { recursive: true, force: true });
            if (ctx.transcript) rmSync(ctx.transcript.root, { recursive: true, force: true });
        } catch {
            /* a leftover temp repo is cheaper than a failed teardown */
        }
    },
};

export const diffComments = {
    name: "diff-comments",
    surface: "files",
    async arrange(h) {
        const dir = seedRetryRepo("verify-diff-comments-");
        const name = "verify-diff-comments";
        await h.rpc("createproject", { name, path: dir });
        // the comment store reads localStorage once, at module load, so the key is cleared before the reload that
        // gives this scenario fresh module state; teardown puts back whatever the user had
        const prevComments = await h.ev(`localStorage.getItem(${JSON.stringify(COMMENT_STORAGE_KEY)})`);
        await h.ev(`localStorage.removeItem(${JSON.stringify(COMMENT_STORAGE_KEY)})`);
        await reloadApp(h);
        return { dir, name, prevComments, transcript: seedSessionTranscript(dir) };
    },
    async assert(h, ctx) {
        const steps = [];
        const rec = (step, ok, detail) => steps.push({ step, ok, detail });
        const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
        const q = (sel) => `document.querySelector(${JSON.stringify(sel)})`;
        const rowSel = (path) => `[data-changed-file-row=${JSON.stringify(path)}]`;
        const POLICY = "src/retry/policy.go";
        const LEGACY = "src/retry/legacy.go";
        const DRAFT = "[data-diff-comment-draft]";
        const TEXTAREA = `${DRAFT} textarea`;
        const until = async (expr, ms = 8000) => {
            for (let waited = 0; waited < ms; waited += 250) {
                if (await h.ev(expr).catch(() => false)) return true;
                await sleep(250);
            }
            return false;
        };
        const click = (sel) => h.ev(`(() => { const el = ${q(sel)}; if (!el) return false; el.click(); return true; })()`);
        const pin = (width = 1600) =>
            h.cdp("Emulation.setDeviceMetricsOverride", { width, height: 950, deviceScaleFactor: 1, mobile: false });
        const lineBox = async (side, n) =>
            JSON.parse(await h.ev(`(() => { ${DIFF_LINE_LIB} return JSON.stringify(lineBox(${JSON.stringify(side)}, ${n})); })()`));
        const rectOf = async (sel) =>
            JSON.parse(
                await h.ev(`(() => { const el = ${q(sel)}; if (!el) return "null";
                  const r = el.getBoundingClientRect(); return JSON.stringify({ x: r.left + r.width / 2, mid: r.top + r.height / 2 }); })()`)
            );
        const cards = async () =>
            JSON.parse(
                await h.ev(`JSON.stringify([...document.querySelectorAll('[data-diff-comment-card]')].map((c) => ({
                    id: c.dataset.diffCommentCard,
                    state: c.dataset.commentState,
                    label: c.querySelector('[data-diff-comment-label]')?.textContent ?? "",
                    note: c.querySelector('[data-diff-comment-note]')?.textContent ?? "",
                    top: c.getBoundingClientRect().top,
                    original: !!c.closest('.editor.original'),
                })))`)
            );
        const draftTitle = () => h.ev(`${q(`${DRAFT} label`)}?.textContent ?? ""`);
        // the first card's (or box's) top sits just below line n's bottom: the zone hangs under the line, after its padding
        const cardUnder = (side, n, sel = "[data-diff-comment-card]") => `(() => { ${DIFF_LINE_LIB}
            const l = lineBox(${JSON.stringify(side)}, ${n});
            const c = ${q(sel)};
            if (!l || !c) return false;
            const gap = c.getBoundingClientRect().top - l.bottom;
            return gap >= -1 && gap < 20; })()`;
        const titleIs = (t) => `${q(`${DRAFT} label`)}?.textContent === ${JSON.stringify(t)}`;
        const mouse = (type, x, y, extra = {}) => h.cdp("Input.dispatchMouseEvent", { type, x, y, ...extra });
        const hover = (x, y) => mouse("mouseMoved", x, y);
        const clickAt = async (x, y) => {
            await mouse("mousePressed", x, y, { button: "left", buttons: 1, clickCount: 1 });
            await mouse("mouseReleased", x, y, { button: "left", clickCount: 1 });
        };
        const drag = async (from, to) => {
            await mouse("mousePressed", from.x, from.y, { button: "left", buttons: 1, clickCount: 1 });
            await mouse("mouseMoved", (from.x + to.x) / 2, (from.y + to.y) / 2, { button: "left", buttons: 1 });
            await mouse("mouseMoved", to.x, to.y, { button: "left", buttons: 1 });
            await mouse("mouseReleased", to.x, to.y, { button: "left", clickCount: 1 });
        };
        const key = async (k, code, vk, modifiers = 0, text) => {
            await h.cdp("Input.dispatchKeyEvent", { type: "keyDown", key: k, code, windowsVirtualKeyCode: vk, modifiers, text });
            await h.cdp("Input.dispatchKeyEvent", { type: "keyUp", key: k, code, windowsVirtualKeyCode: vk, modifiers });
        };
        const ctrlEnter = () => key("Enter", "Enter", 13, CTRL);
        // a selection over lines from..to of one side, from the start of the first to past the end of the last
        // after a view switch the diff editor re-aligns the two sides over a few frames, and a drag measured
        // mid-way starts on the wrong line: wait for two reads of the line to agree
        const settledLineBox = async (side, n) => {
            let last = null;
            for (let waited = 0; waited < 3000; waited += 250) {
                const now = await lineBox(side, n);
                if (now != null && JSON.stringify(now) === JSON.stringify(last)) return now;
                last = now;
                await sleep(250);
            }
            return last;
        };
        const selectLines = async (side, from, to) => {
            const a = await settledLineBox(side, from);
            const b = await lineBox(side, to);
            if (a == null || b == null) return false;
            await drag({ x: a.textLeft + 2, y: a.mid }, { x: b.textLeft + 300, y: b.mid });
            return h.ev(`!!document.activeElement?.closest('[data-diff-pane] .editor.${side}')`);
        };
        // the + and line n, once two reads agree and both sit on one row; null when they never do
        const settledPlus = async (n) => {
            let last = null;
            for (let waited = 0; waited < 3000; waited += 250) {
                const now = { plus: await rectOf("[data-diff-comment-plus]"), line: await lineBox("modified", n) };
                const sameRow = now.plus != null && now.line != null && Math.abs(now.plus.mid - now.line.mid) < 4;
                if (sameRow && JSON.stringify(now) === JSON.stringify(last)) return now;
                last = now;
                await sleep(250);
            }
            return null;
        };
        // Where to click line n's +. A removed line is drawn above its added one only once the diff is computed, so a
        // line measured before then moves down a row with its + and the click misses both (step 11's likely miss): the
        // change counter in the header is the diff being in. The first move onto a freshly opened pair can also reach Monaco
        // without an onMouseMove the layer sees; a user's pointer keeps moving, so this re-measures and moves a few
        // pixels on until the + shows (steps 9a and 11 failed on a single hover).
        const plusOn = async (n) => {
            if (!(await until(`!!${q("[data-diff-nav]")}`))) return null;
            for (let attempt = 0; attempt < PLUS_HOVER_TRIES; attempt++) {
                const l = await settledLineBox("modified", n);
                if (l == null) return null;
                await hover(l.textLeft + 40 + attempt * 3, l.mid);
                if (!(await until(`!!${q("[data-diff-comment-plus]")}`, 1500))) continue;
                const settled = await settledPlus(n);
                if (settled != null) return settled;
            }
            return null;
        };
        const pick = async () => {
            await click("[data-files-source-picker]");
            const option = `[data-files-source-option=${JSON.stringify(ctx.name)}]`;
            await until(`!!${q(option)}`, 4000);
            await click(option);
            return until(`!!${q(rowSel(POLICY))}`, 15000);
        };
        const openFile = async (path) => {
            await click(rowSel(path));
            return until(
                `${q(rowSel(path))}?.getAttribute("aria-current") === "true" && (() => { ${DIFF_LINE_LIB} return !!lineBox("modified", 1); })()`,
                10000
            );
        };

        const BAR = "[data-comment-send-bar]";
        const bar = async () =>
            JSON.parse(
                await h.ev(`(() => { const b = ${q(BAR)}; if (!b) return "null";
                    const t = (s) => b.querySelector(s)?.textContent ?? null;
                    const send = b.querySelector("[data-comment-send]");
                    return JSON.stringify({ kind: b.dataset.recipientKind, text: b.textContent, count: t("[data-comment-count]"),
                        recipient: t("[data-comment-recipient]"), detail: t("[data-comment-detail]"), hint: t("[data-comment-hint]"),
                        sent: t("[data-comment-sent-note]"), error: t("[data-comment-error]"),
                        send: send?.textContent ?? null, sendDisabled: send?.disabled ?? null }); })()`)
            );
        const badge = (path) =>
            h.ev(`(() => { const b = ${q(`${rowSel(path)} [data-changed-file-comments]`)}; return b ? b.title : null; })()`);
        const comment = async (note) => {
            await h.cdp("Input.insertText", { text: note });
            await ctrlEnter();
            return until(`!${q(DRAFT)}`, 3000);
        };
        const commentOnLine = async (n, note) => {
            const at = await plusOn(n);
            if (at == null) return false;
            await clickAt(at.plus.x, at.plus.mid);
            return (await until(titleIs(`Comment on line ${n}`), 3000)) && comment(note);
        };
        // A drag under load can still start a row off (round 2: lines 2-3 for 1-3), so a draft naming another range is
        // cancelled and the lines selected again. Each call's tries land in rangeTries for the step's detail.
        const rangeTries = [];
        const openRangeDraft = async (side, from, to, title) => {
            const deadline = Date.now() + RANGE_DRAFT_DEADLINE_MS;
            let tries = 0;
            let ok = false;
            while (!ok && tries < RANGE_DRAFT_TRIES && Date.now() < deadline) {
                tries++;
                if (await selectLines(side, from, to)) {
                    await key("m", "KeyM", 77, 0, "m");
                    ok = (await until(`!!${q(`${DRAFT} label`)}`, 3000)) && (await h.ev(titleIs(title)));
                }
                if (!ok && (await h.ev(`!!${q(DRAFT)}`))) {
                    await h.ev(`${q(TEXTAREA)}?.focus()`);
                    await key("Escape", "Escape", 27);
                    await until(`!${q(DRAFT)}`, 3000);
                }
            }
            rangeTries.push({ title, tries, ok });
            return ok;
        };
        const commentOnRange = async (side, from, to, title, note) =>
            (await openRangeDraft(side, from, to, title)) && comment(note);
        const toggleSplit = async () => {
            await h.ev("document.activeElement?.blur?.()");
            await key("D", "KeyD", 68, SHIFT, "D");
        };
        // ⇧D is refused until the widened pane measures itself, and the split sides then align over a few frames:
        // a drag measured mid-way starts on the wrong line, so this waits for two reads of lines 1 and 3 to agree
        const toSplit = async () => {
            await pin(2000);
            const available = `${q("[data-diff-split-hint]")}?.textContent.includes("switch to split")`;
            if (!(await until(available, 5000))) return false;
            await toggleSplit();
            let last = null;
            for (let waited = 0; waited < 5000; waited += 250) {
                const now = [await lineBox("original", 1), await lineBox("original", 3)];
                if (now.every((b) => b != null) && JSON.stringify(now) === JSON.stringify(last)) return true;
                last = now;
                await sleep(250);
            }
            return false;
        };

        try {
            await pin();
            await sleep(400);
            const picked = await pick();
            const opened = await openFile(POLICY);
            // step 7's state, read before the first comment and recorded in order after step 6
            const hintedBar = (await until(`!!${q("[data-comment-hint]")}`, 5000)) ? await bar() : null;
            await h.shot("cdp-shots/diff-comments-hint.png");
            const hovered = await plusOn(3);
            const onLine3 = hovered != null && Math.abs(hovered.plus.mid - hovered.line.mid) < 4;
            await h.shot("cdp-shots/diff-comments-plus.png");
            await h.ev(`(() => { const w = { errors: [] }; w.on = (e) => w.errors.push(String(e.message));
                window.addEventListener("error", w.on); window.__plusErrors = w; })()`);
            if (hovered != null) await clickAt(hovered.plus.x, hovered.plus.mid);
            const drafted = await until(titleIs("Comment on line 3"), 3000);
            // Monaco rethrows a listener's error from a timer, so one set after the draft shows runs behind it
            const plusErrors = JSON.parse(
                await h.ev(`new Promise((r) => setTimeout(r)).then(() => { const w = window.__plusErrors; delete window.__plusErrors;
                    window.removeEventListener("error", w.on); return JSON.stringify(w.errors); })`)
            );
            await h.shot("cdp-shots/diff-comments-draft-line3.png");
            await key("Escape", "Escape", 27);
            const cancelled = await until(`!${q(DRAFT)}`, 3000);
            rec(
                "1. hovering line 3 of src/retry/policy.go shows the +; clicking it opens a draft titled Comment on line 3 with no window error, and Esc cancels it",
                picked && opened && onLine3 && drafted && plusErrors.length === 0 && cancelled,
                `picked=${picked} opened=${opened} plus=${JSON.stringify(hovered)} drafted=${drafted} cancelled=${cancelled} errors=${JSON.stringify(plusErrors)}`
            );

            const selected = await selectLines("modified", 7, 9);
            await key("m", "KeyM", 77, 0, "m");
            const ranged = await until(titleIs("Comment on lines 7–9"), 3000);
            rec(
                "2. selecting lines 7-9 and pressing m in the editor opens a draft titled Comment on lines 7–9",
                selected && ranged,
                `focusInEditor=${selected} title="${await draftTitle()}"`
            );
            await h.shot("cdp-shots/diff-comments-composer.png");

            // the draft's buttons hold their label alone; the key hints live in the titles
            const draftButtons = JSON.parse(
                await h.ev(`JSON.stringify([...document.querySelectorAll(${JSON.stringify(`${DRAFT} button`)})].map((b) => ({
                    text: b.textContent.trim(), title: b.title, kbd: b.querySelectorAll("kbd").length })))`)
            );
            rec(
                "2b. the draft card's Cancel and Add comment buttons hold no <kbd> and carry titles Cancel (Esc) and Add comment (Ctrl+↵)",
                draftButtons.length === 2 &&
                    draftButtons[0].text === "Cancel" &&
                    draftButtons[0].title === "Cancel (Esc)" &&
                    draftButtons[1].text === "Add comment" &&
                    draftButtons[1].title === "Add comment (Ctrl+↵)" &&
                    draftButtons.every((b) => b.kbd === 0),
                JSON.stringify(draftButtons)
            );

            const NOTE = "A floor of 1 means a zero budget can never be configured. Return 0 here and let Budget enforce the minimu";
            const focused = await h.ev(`document.activeElement === ${q(TEXTAREA)}`);
            await h.cdp("Input.insertText", { text: NOTE });
            await key("m", "KeyM", 77, 0, "m");
            await sleep(300);
            const typed = await h.ev(`${q(TEXTAREA)}?.value ?? ""`);
            const oneDraft = await h.ev(`document.querySelectorAll(${JSON.stringify(DRAFT)}).length === 1 && ${titleIs("Comment on lines 7–9")}`);
            await ctrlEnter();
            const added = await until(`!${q(DRAFT)} && document.querySelectorAll('[data-diff-comment-card][data-comment-state="pending"]').length === 1`);
            const under9 = await until(cardUnder("modified", 9), 3000);
            const [first] = await cards();
            const line9 = await lineBox("modified", 9);
            const handedBack = await h.ev(`document.activeElement === document.body`);
            rec(
                "3. a note typed with an m keeps every character, and Ctrl+Enter adds a pending card under line 9",
                focused && typed === `${NOTE}m` && oneDraft && added && first?.label === "Lines 7–9" && under9 && handedBack,
                `focused=${focused} typed="${typed}" oneDraft=${oneDraft} card=${JSON.stringify(first)} line9=${JSON.stringify(line9)} focusOnBody=${handedBack}`
            );
            await h.shot("cdp-shots/diff-comments-pending.png");

            const EDITED = "Return 0 here and let Budget enforce the minimum.";
            await click(`[data-diff-comment-card=${JSON.stringify(first?.id ?? "")}] [data-diff-comment-edit]`);
            const editing = await until(`document.activeElement === ${q(TEXTAREA)}`, 3000);
            const editButtons = JSON.parse(
                await h.ev(`JSON.stringify([...document.querySelectorAll(${JSON.stringify(`${DRAFT} button`)})].map((b) => ({
                    text: b.textContent.trim(), title: b.title, kbd: b.querySelectorAll("kbd").length })))`)
            );
            rec(
                "4a. the edit card's Cancel and Save buttons hold no <kbd> and carry titles Cancel (Esc) and Save (Ctrl+↵)",
                editButtons.length === 2 &&
                    editButtons[0].text === "Cancel" &&
                    editButtons[0].title === "Cancel (Esc)" &&
                    editButtons[1].text === "Save" &&
                    editButtons[1].title === "Save (Ctrl+↵)" &&
                    editButtons.every((b) => b.kbd === 0),
                JSON.stringify(editButtons)
            );
            await h.ev(`${q(TEXTAREA)}?.select()`);
            await h.cdp("Input.insertText", { text: EDITED });
            await ctrlEnter();
            const edited = await until(`!${q(DRAFT)} && ${q("[data-diff-comment-note]")}?.textContent === ${JSON.stringify(EDITED)}`);
            const afterEdit = await cards();
            await h.shot("cdp-shots/diff-comments-edited.png");
            const again = await plusOn(3);
            if (again != null) await clickAt(again.plus.x, again.plus.mid);
            await until(titleIs("Comment on line 3"), 3000);
            await h.cdp("Input.insertText", { text: "drop me" });
            await ctrlEnter();
            await until(`document.querySelectorAll('[data-diff-comment-card]').length === 2`, 3000);
            const extra = (await cards()).find((c) => c.label === "Line 3");
            await click(`[data-diff-comment-card=${JSON.stringify(extra?.id ?? "")}] [data-diff-comment-delete]`);
            const deleted = await until(
                `document.querySelectorAll('[data-diff-comment-card]').length === 1 && !!${q(`[data-diff-comment-card=${JSON.stringify(first?.id ?? "")}]`)}`,
                3000
            );
            rec(
                "4. edit changes the note and keeps the comment; delete removes the card",
                editing && edited && afterEdit.length === 1 && afterEdit[0].id === first?.id && extra != null && deleted,
                `editing=${editing} cards=${JSON.stringify(afterEdit)} extra=${extra?.id} deleted=${deleted}`
            );
            await h.shot("cdp-shots/diff-comments-deleted.png");

            // what is typed is kept across a surface switch, and Esc asks before it drops it
            const KEPT = "Say why the floor is there.";
            const hintOf = () => h.ev(`${q(`${DRAFT} [data-diff-comment-hint]`)}?.textContent ?? ""`);
            const valueIs = (v) => `${q(TEXTAREA)}?.value === ${JSON.stringify(v)}`;
            const onThree = await plusOn(3);
            if (onThree != null) await clickAt(onThree.plus.x, onThree.plus.mid);
            await until(titleIs("Comment on line 3"), 3000);
            await h.cdp("Input.insertText", { text: KEPT });
            const keptTyped = await until(valueIs(KEPT), 3000);
            await h.goto("cockpit");
            const unmounted = await until(`!${q(DRAFT)}`, 5000);
            await h.goto("files");
            const back = await until(titleIs("Comment on line 3"), 10000);
            const keptValue = await h.ev(`${q(TEXTAREA)}?.value ?? null`);
            // asking for that line's comment again, as a reader does to get back into the box, used to empty it
            await h.ev("document.activeElement?.blur?.()");
            const againOnThree = await plusOn(3);
            if (againOnThree != null) await clickAt(againOnThree.plus.x, againOnThree.plus.mid);
            await sleep(400);
            const reopened = await h.ev(
                `JSON.stringify({ value: ${q(TEXTAREA)}?.value ?? null, focused: document.activeElement === ${q(TEXTAREA)} })`
            );
            await h.shot("cdp-shots/diff-comments-kept.png");
            rec(
                "4b. a comment typed on line 3 is still in its box after a switch to the Cockpit and back, and the + on that line goes back into it with its text",
                onThree != null && keptTyped && unmounted && back && keptValue === KEPT && againOnThree != null && reopened === JSON.stringify({ value: KEPT, focused: true }),
                `typed=${keptTyped} left=${unmounted} back=${back} value=${JSON.stringify(keptValue)} reopened=${reopened}`
            );

            await h.ev(`${q(TEXTAREA)}?.focus()`);
            await key("Escape", "Escape", 27);
            await sleep(300);
            const escOnce = await h.ev(valueIs(KEPT));
            const armedHint = await hintOf();
            await h.shot("cdp-shots/diff-comments-esc-armed.png");
            await h.cdp("Input.insertText", { text: "!" });
            await until(valueIs(`${KEPT}!`), 3000);
            const disarmedHint = await hintOf();
            await key("Escape", "Escape", 27);
            await sleep(300);
            const escAfterTyping = await h.ev(valueIs(`${KEPT}!`));
            await key("Escape", "Escape", 27);
            const escTwice = await until(`!${q(DRAFT)}`, 3000);
            rec(
                "4c. one Esc over typed text keeps it and says a second one drops it; typing takes the first press back; a second Esc drops the comment",
                escOnce &&
                    armedHint === "Esc again discards your text" &&
                    disarmedHint === "Held until you send the review" &&
                    escAfterTyping &&
                    escTwice,
                `once=${escOnce} armed="${armedHint}" disarmed="${disarmedHint}" afterTyping=${escAfterTyping} twice=${escTwice}`
            );

            // two boxes at once: each is found by its title, and its label must lead to its own field
            const FIRST = "Comment on line 3";
            const SECOND = "Comment on line 5";
            const boxOf = (title) => `[...document.querySelectorAll(${JSON.stringify(DRAFT)})].find((b) => {
                const l = b.querySelector("label"); return l?.textContent === ${JSON.stringify(title)} && l.control === b.querySelector("textarea"); })`;
            const holds = (title, note) => `(${boxOf(title)})?.querySelector("textarea").value === ${JSON.stringify(note)}`;
            const focusIn = (title) => `document.activeElement === (${boxOf(title)})?.querySelector("textarea")`;
            const boxCount = (n) => `document.querySelectorAll(${JSON.stringify(DRAFT)}).length === ${n}`;
            const boxes = () =>
                h.ev(`JSON.stringify([...document.querySelectorAll(${JSON.stringify(DRAFT)})].map((b) => ({ title: b.querySelector("label").textContent,
                    value: b.querySelector("textarea").value, focused: b.contains(document.activeElement) })))`);
            const typeOn = async (n, title, note) => {
                const at = await plusOn(n);
                if (at != null) await clickAt(at.plus.x, at.plus.mid);
                const focused = await until(focusIn(title), 3000);
                if (focused) await h.cdp("Input.insertText", { text: note });
                return focused;
            };
            const ONE = "The floor belongs in config.";
            const TWO = "Name the incident here.";
            const typedOne = await typeOn(3, FIRST, ONE);
            const typedTwo = await typeOn(5, SECOND, TWO);
            const bothOpen = await until(`${boxCount(2)} && ${holds(FIRST, ONE)} && ${holds(SECOND, TWO)} && ${focusIn(SECOND)}`, 3000);
            const whenBoth = await boxes();
            await h.shot("cdp-shots/diff-comments-two-drafts.png");
            await ctrlEnter();
            const LINE5 = `[...document.querySelectorAll("[data-diff-comment-card]")].find((c) => c.querySelector("[data-diff-comment-label]").textContent === "Line 5")`;
            const addedSecond = await until(`${boxCount(1)} && ${holds(FIRST, ONE)} && (${LINE5})?.querySelector("[data-diff-comment-note]").textContent === ${JSON.stringify(TWO)}`, 3000);
            rec(
                "4d. with a comment typed on line 3, the + on line 5 opens a second box and both hold their text; adding the second leaves the first open with its text",
                typedOne && typedTwo && bothOpen && addedSecond,
                `typed=${typedOne}/${typedTwo} both=${bothOpen} ${whenBoth} added=${addedSecond} ${await boxes()}`
            );

            await h.ev(`(${LINE5})?.querySelector("[data-diff-comment-delete]").click()`);
            await until(`!(${LINE5})`, 3000);
            const retypedTwo = await typeOn(5, SECOND, TWO);
            // its box is open, so the + goes back into it, at the end of its text
            const backInOne = await typeOn(3, FIRST, " Not here.");
            const ONE_MORE = `${ONE} Not here.`;
            const typedLast = await until(`${holds(FIRST, ONE_MORE)} && ${holds(SECOND, TWO)}`, 3000);
            await h.goto("cockpit");
            const bothLeft = await until(boxCount(0), 5000);
            await h.goto("files");
            const bothBack = await until(
                `${boxCount(2)} && ${holds(FIRST, ONE_MORE)} && ${holds(SECOND, TWO)} && ${focusIn(FIRST)}`,
                10000
            );
            const whenBack = await boxes();
            // the ring is on the box with the focus, and on no other
            const ringed = await h.ev(`JSON.stringify([...document.querySelectorAll(${JSON.stringify(TEXTAREA)})]
                .filter((t) => getComputedStyle(t).boxShadow.includes("2px"))
                .map((t) => t === document.activeElement))`);
            await h.shot("cdp-shots/diff-comments-two-drafts-back.png");
            rec(
                "4e. with both boxes typed in, line 3's last, a switch to the Cockpit and back leaves both open with their text and the focus, with its ring, in line 3's",
                retypedTwo && backInOne && typedLast && bothLeft && bothBack && ringed === "[true]",
                `typed=${retypedTwo}/${backInOne}/${typedLast} left=${bothLeft} back=${bothBack} ringed=${ringed} ${whenBack}`
            );

            const hintIs = (title, text) => `(${boxOf(title)})?.querySelector("[data-diff-comment-hint]").textContent === ${JSON.stringify(text)}`;
            await key("Escape", "Escape", 27);
            const armedOne = await until(
                `${hintIs(FIRST, "Esc again discards your text")} && ${hintIs(SECOND, "Held until you send the review")}`,
                3000
            );
            await key("Escape", "Escape", 27);
            const droppedOne = await until(`${boxCount(1)} && ${holds(SECOND, TWO)}`, 3000);
            // Cancel is the first button; a box a failed step left open goes too, so the steps below start from none
            await h.ev(`document.querySelectorAll(${JSON.stringify(`${DRAFT} button:first-of-type`)}).forEach((b) => b.click())`);
            const noneOpen = await until(boxCount(0), 3000);
            rec(
                "4f. two presses of Esc in one box drop it and leave the other with its text, which its own Cancel closes",
                armedOne && droppedOne && noneOpen,
                `armed=${armedOne} dropped=${droppedOne} none=${noneOpen}`
            );

            const policyPath = join(ctx.dir, "src", "retry", "policy.go");
            const POLICY_MOVED = DC_POLICY_BOARD.replace("package retry\n", "package retry\n// retries are per job\n// budgets are per tenant\n");
            const cardReads = (label) => `${q("[data-diff-comment-label]")}?.textContent === ${JSON.stringify(label)}`;
            const FOLLOWS = "Say where the budget is read.";
            const CARET = 4;
            const typedFollows = await typeOn(3, FIRST, FOLLOWS);
            await until(holds(FIRST, FOLLOWS), 3000);
            await h.ev(`${q(TEXTAREA)}?.setSelectionRange(${CARET}, ${CARET})`);
            writeFileSync(policyPath, POLICY_MOVED);
            // the saved card moving says the poll has read the file
            const polled = await until(cardReads("Lines 9–11"), 20000);
            const FOLLOWED = "Comment on line 5";
            const followed = await until(
                `${boxCount(1)} && ${holds(FOLLOWED, FOLLOWS)} && ${focusIn(FOLLOWED)} && ${q(TEXTAREA)}.selectionStart === ${CARET} && ${cardUnder("modified", 5, DRAFT)}`,
                3000
            );
            const whenMoved = await boxes();
            const caretAt = await h.ev(`${q(TEXTAREA)}?.selectionStart ?? null`);
            await h.shot("cdp-shots/diff-comments-draft-moved.png");
            // the file and the boxes go back to what the steps below start from
            writeFileSync(policyPath, DC_POLICY_BOARD);
            const restored = await until(`${cardReads("Lines 7–9")} && ${holds(FIRST, FOLLOWS)}`, 20000);
            await h.ev(`document.querySelectorAll(${JSON.stringify(`${DRAFT} button:first-of-type`)}).forEach((b) => b.click())`);
            const followClosed = await until(boxCount(0), 3000);
            rec(
                "4g. two lines added above line 3 while its box is being typed in move the box under line 5 on the next poll, titled for it, with its text, focus and caret; taking them out moves it back",
                typedFollows && polled && followed && restored && followClosed,
                `typed=${typedFollows} polled=${polled} followed=${followed} caret=${caretAt} ${whenMoved} restored=${restored} closed=${followClosed}`
            );

            const legacy = await openFile(LEGACY);
            const hinted = await until(`!!${q("[data-diff-split-hint]")}`, 5000);
            const hintText = await h.ev(`${q("[data-diff-split-hint]")}?.textContent ?? ""`);
            await h.shot("cdp-shots/diff-comments-split-hint.png");
            // split needs a pane of SPLIT_MIN_PX (diffoptions.ts), which 1600px with history open does not leave
            const split = await toSplit();
            const leftTitled = await openRangeDraft("original", 1, 3, "Comment on removed lines 1–3");
            const leftTries = rangeTries.at(-1).tries;
            const leftTitle = await draftTitle();
            await h.cdp("Input.insertText", { text: "Legacy() may still have callers outside this package; say where they went." });
            await ctrlEnter();
            const leftAdded = await until(`!${q(DRAFT)} && ${cardUnder("original", 3)}`, 3000);
            const removed = (await cards()).find((c) => c.label === "Removed lines 1–3");
            rec(
                "5. unified view hints at split on the deleted legacy.go; after Shift+D its left side takes a comment reading Removed lines 1–3",
                legacy && hinted && split && leftTitled && leftAdded && removed?.original === true,
                `hint="${hintText}" split=${split} tries=${leftTries} title="${leftTitle}" underLine3=${leftAdded} card=${JSON.stringify(removed)}`
            );
            await h.shot("cdp-shots/diff-comments-removed.png");
            await h.ev("document.activeElement?.blur?.()");
            await key("D", "KeyD", 68, SHIFT, "D");
            await pin();

            await openFile(POLICY);
            const before = (await cards()).map((c) => c.label);
            writeFileSync(policyPath, POLICY_MOVED);
            // no refresh key: the working-tree poll reloads the open pair by itself
            const moved = await until(cardReads("Lines 9–11"), 20000);
            const under11 = await until(cardUnder("modified", 11), 3000);
            const [after] = await cards();
            const line11 = await lineBox("modified", 11);
            rec(
                "6. two lines added above the commented range move its card down with them on the next poll",
                before.length === 1 && before[0] === "Lines 7–9" && moved && under11,
                `before=${JSON.stringify(before)} after=${JSON.stringify(after)} line11=${JSON.stringify(line11)}`
            );
            await h.shot("cdp-shots/diff-comments-refound.png");

            const hintWant = `Press m or click a line's + to comment for ${ctx.name}`;
            rec(
                `7. before any comment the bar is the hint "${hintWant}"`,
                hintedBar?.kind === "none" && hintedBar?.hint === hintWant,
                JSON.stringify(hintedBar)
            );

            // step 6's edit left the Budget return on line 6
            const third = await commentOnLine(6, DC_NOTE_RETURN);
            const badges = { policy: await badge(POLICY), legacy: await badge(LEGACY) };
            const projectBar = await bar();
            // the bar names the project's folder, which is the temp repo's
            const folder = basename(ctx.dir);
            rec(
                `8. with comments on two files the list badges them and the bar reads 3 comments in 2 files · to a new agent in ${folder}`,
                third &&
                    badges.policy === "2 pending comments" &&
                    badges.legacy === "1 pending comment" &&
                    projectBar?.kind === "new" &&
                    projectBar.count === "3 comments" &&
                    projectBar.text.includes("in 2 files · to") &&
                    projectBar.recipient === "a new agent" &&
                    projectBar.detail === `in ${folder}` &&
                    projectBar.send === "Start agent with 3 comments",
                JSON.stringify({ third, badges, bar: projectBar })
            );
            await h.shot("cdp-shots/diff-comments-badges.png");

            // a shell tab made a roster agent by the status report `wsh agentstatus` sends, its block's cwd the
            // temp repo; the shell is never shown, so it never starts there
            writeFileSync(policyPath, DC_POLICY_BOARD);
            await openCanvasTerminal(h, ctx, DC_AGENT_TOPIC);
            await h.rpc("setmeta", { oref: `block:${ctx.blockId}`, meta: { "cmd:cwd": ctx.dir } });
            const reportAgent = (state) =>
                h.rpc("eventpublish", {
                    event: "agent:status",
                    scopes: [`block:${ctx.blockId}`],
                    persist: 1,
                    data: { oref: `block:${ctx.blockId}`, state, agent: "claude", cwd: ctx.dir, transcriptpath: ctx.transcript.path, ts: Date.now() },
                });
            await reportAgent("working");
            await click("[data-files-source-picker]");
            const agentRow = `[...document.querySelectorAll("button")].find((b) => !b.dataset.filesSourceOption &&
                (b.querySelector("span.truncate")?.textContent ?? "").startsWith(${JSON.stringify(DC_AGENT_TOPIC)}))`;
            const listed = await until(`!!(${agentRow})`, 10000);
            // The project scope this leaves has the same folder, so the rows on screen and the change list cannot
            // say the switch happened. After the agent scope's change list is in, the history store still settles
            // its selection on the scope's first file (backoff.go), over a file clicked before then: the comments
            // then land on backoff.go. So the store is watched from before the click: the change list nulled and
            // read again, then the selection written after that read.
            const STORE = `
                const { globalStore } = await mod("app/store/jotaiStore.ts");
                const fs = await mod("app/view/agents/filesstore.ts");
                const hs = await mod("app/view/agents/githistorystore.ts");
                const { diffScopeAtom } = await mod("app/view/agents/diffscopeatom.ts");`;
            // a claude agent opens on its own edits; the batch below is on the session range, so its chip is
            // picked once the agent's scope has loaded, and the watch starts from that switch
            await h.ev(`${agentRow}?.click()`);
            const onEdits = await lookEval(h, `${STORE}
                return await until(() => {
                    const scope = globalStore.get(diffScopeAtom);
                    return scope?.repo.origin.kind === "agent" && scope.repo.origin.id === ${JSON.stringify(ctx.tabId)} &&
                        scope.range.kind === "edits" && globalStore.get(fs.filesStateAtom) != null;
                }, 15000);`);
            await lookEval(h, `${STORE}
                const w = (window.__dcAgentScope = { nulled: false, reloaded: false, selected: false });
                const offFiles = globalStore.sub(fs.filesStateAtom, () => {
                    if (globalStore.get(fs.filesStateAtom) == null) w.nulled = true;
                    else if (w.nulled) w.reloaded = true;
                });
                const offFile = globalStore.sub(hs.selectedFileAtom, () => { if (w.reloaded) w.selected = true; });
                w.off = () => { offFiles(); offFile(); };`);
            await h.ev(`${q('[data-range-chip="session"]')}?.click()`);
            // the source opens on the uncommitted row (diff-source-row), whose list has README.md and legacy.go
            const scope = await lookEval(h, `${STORE}
                const { WORKING_TREE } = await mod("app/view/agents/historyrows.ts");
                const w = window.__dcAgentScope;
                const read = () => {
                    const origin = globalStore.get(diffScopeAtom)?.repo.origin;
                    return {
                        agent: origin?.kind === "agent" && origin.id === ${JSON.stringify(ctx.tabId)},
                        reloaded: w.reloaded,
                        selected: w.selected,
                        files: globalStore.get(fs.filesStateAtom)?.changes?.files?.map((f) => f.path) ?? null,
                        workingTree: globalStore.get(hs.selectedCommitAtom) === WORKING_TREE,
                        file: globalStore.get(hs.selectedFileAtom),
                    };
                };
                const want = ${JSON.stringify(["README.md", LEGACY, POLICY])};
                const settled = await until(() => {
                    const s = read();
                    return s.agent && s.selected && want.every((p) => s.files?.includes(p)) && s.workingTree && s.file != null;
                }, 15000);
                w.off();
                return { settled, ...read() };`);
            const policyOpen = () => lookEval(h, `${STORE} return globalStore.get(hs.selectedFileAtom) === ${JSON.stringify(POLICY)};`);
            const agentOpened = scope.settled && (await openFile(POLICY)) && (await policyOpen());
            const name = await h.ev(`${q("[data-files-source-picker] span.truncate")}?.textContent ?? ""`);
            const onAgent = [
                await commentOnLine(4, DC_NOTE_RETURN),
                await commentOnRange("modified", 7, 9, "Comment on lines 7–9", DC_NOTE_FLOOR),
            ];
            await openFile(LEGACY);
            // split needs a pane of SPLIT_MIN_PX, as in step 5
            const agentSplit = await toSplit();
            onAgent.push(await commentOnRange("original", 1, 3, "Comment on removed lines 1–3", DC_NOTE_LEGACY));
            await until(`${q("[data-comment-detail]")}?.textContent === "working, joins its turn"`, 5000);
            const working = await bar();
            // the pair label is the arranged repo's: the anchor the worktree pair was loaded against
            ctx.agentAnchor = await h.ev(`(() => {
                const store = JSON.parse(localStorage.getItem(${JSON.stringify(COMMENT_STORAGE_KEY)}) || "{}");
                const key = Object.keys(store).find((k) => k.includes(${JSON.stringify(ctx.tabId)}));
                return key ? store[key].comments[0]?.refs?.original?.ref ?? null : null; })()`);
            rec(
                `9a. on a live agent working, the bar reads 3 comments in 2 files · to ${name}, working, joins its turn`,
                listed &&
                    onEdits &&
                    agentOpened &&
                    onAgent.every(Boolean) &&
                    working?.kind === "live" &&
                    working.count === "3 comments" &&
                    working.text.includes("in 2 files · to") &&
                    working.recipient === name &&
                    working.detail === "working, joins its turn" &&
                    working.send === "Send 3 comments",
                JSON.stringify({
                    listed,
                    onEdits,
                    agentOpened,
                    name,
                    onAgent,
                    split: agentSplit,
                    tries: rangeTries.slice(-2),
                    bar: working,
                    scope,
                })
            );
            await h.shot("cdp-shots/diff-comments-live-working.png");

            await reportAgent("idle");
            const idleShown = await until(`${q("[data-comment-detail]")}?.textContent === "at its prompt"`, 8000);
            rec("9b. with the agent idle the detail reads at its prompt", idleShown, JSON.stringify(await bar()));
            await h.shot("cdp-shots/diff-comments-live-idle.png");

            // the page's own agentprompt calls: refused once, then recorded and resolved, never forwarded, so
            // nothing is typed into the shell
            await h.ev(`(() => {
                const c = window.TabRpcClient;
                if (!c.__dcOrig) {
                    c.__dcOrig = c.wshRpcCall;
                    const call = c.wshRpcCall.bind(c);
                    c.wshRpcCall = (command, data, opts) => {
                        if (command !== "agentprompt") return call(command, data, opts);
                        window.__dcPrompts.push(data);
                        if (window.__dcRefuse) {
                            window.__dcRefuse = false;
                            return Promise.reject(new Error("verify refused the prompt"));
                        }
                        return Promise.resolve(null);
                    };
                }
                window.__dcPrompts = [];
                window.__dcRefuse = true;
            })()`);
            await click("[data-comment-send]");
            // the button's label cross-fades from Sending…, so the read waits for it to settle
            const errored = await until(`!!${q("[data-comment-error]")} && ${q("[data-comment-send]")}?.textContent === "Send again"`, 5000);
            const failed = await bar();
            const kept = await h.ev(`document.querySelectorAll("[data-diff-comment-card]").length`);
            rec(
                `9c. a refused send shows Couldn't send to ${name}: … with Send again, and the cards and count stay`,
                errored &&
                    (failed?.error ?? "").startsWith(`Couldn't send to ${name}: `) &&
                    failed.send === "Send again" &&
                    failed.count === "3 comments" &&
                    kept === 1,
                JSON.stringify({ bar: failed, cardsOnLegacy: kept })
            );
            await h.shot("cdp-shots/diff-comments-send-failed.png");

            await h.ev("window.__dcPrompts = []; document.activeElement?.blur?.()");
            await key("Enter", "Enter", 13, SHIFT, "\r");
            await key("Enter", "Enter", 13, SHIFT, "\r");
            const sentShown = await until(`!!${q("[data-comment-sent-note]")}`, 5000);
            await sleep(300);
            const prompts = JSON.parse(await h.ev(`JSON.stringify(window.__dcPrompts)`));
            const stored = JSON.parse(await h.ev(`localStorage.getItem(${JSON.stringify(COMMENT_STORAGE_KEY)}) || "{}"`));
            const anchor = ctx.agentAnchor;
            const short = /^[0-9a-f]{40}$/.test(anchor ?? "") ? anchor.slice(0, 7) : anchor;
            const want = [
                `Review comments on your changes (worktree against ${short}), 3 comments:`,
                "",
                "  src/retry/policy.go:4",
                "  >     return 8",
                `  ${DC_NOTE_RETURN}`,
                "",
                "  src/retry/policy.go:7-9",
                "  > func Floor() int {",
                `  ${DC_NOTE_FLOOR}`,
                "",
                `  src/retry/legacy.go: removed lines 1-3 of ${short}`,
                "  > package retry",
                `  ${DC_NOTE_LEGACY}`,
                "",
                "  Line numbers are the file as shown in the diff. Address each comment, then say which you changed.",
            ].join("\n");
            const text = prompts[0]?.text ?? "";
            mkdirSync("cdp-shots", { recursive: true });
            writeFileSync("cdp-shots/diff-comments-prompt.txt", text);
            const sentBar = await bar();
            const left = await h.ev(`document.querySelectorAll("[data-diff-comment-card]").length`);
            rec(
                `9d. Shift+Enter sends exactly one agentprompt with the Prompt board's text, the cards leave and Sent 3 comments to ${name} shows`,
                sentShown &&
                    prompts.length === 1 &&
                    prompts[0].blockid === ctx.blockId &&
                    text === want &&
                    left === 0 &&
                    sentBar?.sent?.startsWith(`Sent 3 comments to ${name}`) &&
                    Object.keys(stored).every((k) => !k.includes(ctx.tabId)),
                JSON.stringify({ prompts: prompts.length, block: prompts[0]?.blockid, matches: text === want, sentBar, cardsLeft: left }) +
                    "\nprompt:\n" +
                    text +
                    (text === want ? "" : "\nwant:\n" + want)
            );
            await h.shot("cdp-shots/diff-comments-sent.png");
            await h.ev(`(() => { const c = window.TabRpcClient; if (c.__dcOrig) { c.wshRpcCall = c.__dcOrig; delete c.__dcOrig; } })()`);

            await toggleSplit();
            await pin();
            await openFile(POLICY);
            const lastOne = await commentOnLine(4, DC_NOTE_RETURN);
            await waveService(h, "workspace", "CloseTab", [ctx.workspaceId, ctx.tabId, false]);
            ctx.tabClosed = true;
            const endedText = `${name} has ended · to`;
            const ended = await until(`(${q(BAR)}?.textContent ?? "").includes(${JSON.stringify(endedText)})`, 15000);
            const endedBar = await bar();
            rec(
                `10. after the agent's tab closes the bar keeps its batch and reads ${name} has ended · to a new agent in ${name}'s folder`,
                lastOne &&
                    ended &&
                    endedBar?.kind === "new" &&
                    endedBar.count === "1 comment" &&
                    endedBar.recipient === "a new agent" &&
                    endedBar.detail === `in ${name}'s folder`,
                JSON.stringify({ lastOne, bar: endedBar })
            );
            await h.shot("cdp-shots/diff-comments-ended.png");

            // the page's own launch, with the claude block's meta recorded and swapped for an unstarted shell in ~ before
            // it reaches wavesrv, so no agent starts; the tab it makes is closed in teardown
            await h.ev(`(() => {
                const c = window.TabRpcClient;
                c.__dcOrig = c.wshRpcCall;
                const call = c.wshRpcCall.bind(c);
                window.__dcLaunch = { block: null, tab: null };
                c.wshRpcCall = (command, data, opts) => {
                    if (command !== "launchagenttab") return call(command, data, opts);
                    window.__dcLaunch.block = data.blockmeta;
                    const shell = { view: "term", controller: "shell", "cmd:cwd": "~" };
                    return call(command, { ...data, blockmeta: shell, start: false }, opts).then((r) => {
                        window.__dcLaunch.tab = r.tabid;
                        return r;
                    });
                };
            })()`);
            await h.ev("document.activeElement?.blur?.()");
            await click("[data-comment-send]");
            const launched = await until(`!!window.__dcLaunch?.tab`, 15000);
            const launch = JSON.parse(await h.ev(`JSON.stringify(window.__dcLaunch)`));
            await h.ev(`(() => { const c = window.TabRpcClient; if (c.__dcOrig) { c.wshRpcCall = c.__dcOrig; delete c.__dcOrig; } })()`);
            ctx.launchedTabId = launch.tab;
            const task = launch.block?.["cmd:args"]?.at(-1) ?? "";
            const norm = (p) => String(p ?? "").replace(/\\/g, "/").toLowerCase();
            // the agent's batch is keyed by its tab; the project's batch from step 8 holds the same note. The app clears it
            // only once it has loaded the new tab, after the launch above returned.
            const batchGone = await until(
                `Object.keys(JSON.parse(localStorage.getItem(${JSON.stringify(COMMENT_STORAGE_KEY)}) || "{}")).every((k) => !k.includes(${JSON.stringify(ctx.tabId)}))`,
                10000
            );
            rec(
                `10b. Start agent with 1 comment launches claude in ${name}'s folder with the comment as its task, and the batch clears`,
                launched &&
                    launch.block?.cmd === "claude" &&
                    norm(launch.block?.["cmd:cwd"]) === norm(ctx.dir) &&
                    task.startsWith(`Review comments on the changes in ${name} (worktree against `) &&
                    task.includes("  src/retry/policy.go:4\n") &&
                    task.includes(DC_NOTE_RETURN) &&
                    batchGone,
                JSON.stringify({ launched, cmd: launch.block?.cmd, cwd: launch.block?.["cmd:cwd"], tab: launch.tab, batchGone }) +
                    "\ntask:\n" +
                    task
            );

            const runOpened = await openDcRun(h, ctx, { until, q, rowSel });
            const runFile = runOpened.ok && (await openFile(POLICY));
            const onRun = runFile && (await commentOnLine(4, DC_NOTE_RETURN));
            const reason = `run ${(ctx.run?.runId ?? "").slice(0, 8)} hasn't landed; send once it does`;
            const waited = await until(`${q("[data-comment-detail]")}?.textContent === ${JSON.stringify(reason)}`, 8000);
            const runBar = await bar();
            rec(
                `11. a run source that has not landed reads ${reason} with Send disabled`,
                waited && runBar?.kind === "wait" && runBar.sendDisabled === true && runBar.count === "1 comment",
                JSON.stringify({ opened: runOpened, runFile, onRun, bar: runBar })
            );
            await h.shot("cdp-shots/diff-comments-run-wait.png");
        } catch (e) {
            rec("scenario aborted", false, String(e?.message ?? e));
        }
        return steps;
    },
    async teardown(h, ctx) {
        await h.ev("document.activeElement?.blur?.()");
        await h.ev(`(() => { const c = window.TabRpcClient; if (c?.__dcOrig) { c.wshRpcCall = c.__dcOrig; delete c.__dcOrig; } })()`);
        for (const tabId of [ctx.tabClosed ? null : ctx.tabId, ctx.launchedTabId]) {
            if (!tabId) continue;
            try {
                await waveService(h, "workspace", "CloseTab", [ctx.workspaceId, tabId, false]);
            } catch {
                /* a tab left open is cheaper than a failed teardown */
            }
        }
        await h.ev(restoreLocalStorage(COMMENT_STORAGE_KEY, ctx.prevComments));
        // the store still holds this scenario's batch in memory and would write it back over the restored key
        await reloadApp(h);
        if (ctx.run != null) {
            // a done run cannot be cancelled
            await teardownFixtureRun(h, { ...ctx.run, runId: null }, "diff-comments", null);
        }
        try {
            await h.rpc("deleteproject", { name: ctx.name });
        } catch {
            /* leave a stale registry entry rather than failing teardown */
        }
        try {
            rmSync(ctx.dir, { recursive: true, force: true });
            if (ctx.transcript) rmSync(ctx.transcript.root, { recursive: true, force: true });
        } catch {
            /* a leftover temp repo is cheaper than a failed teardown */
        }
    },
};

