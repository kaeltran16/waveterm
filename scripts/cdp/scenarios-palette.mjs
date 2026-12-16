// Palette and new-run scenarios: route picker, new run window, palette actions, goal, notes.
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
import {
    MIN_FONT_PX,
    HUB_PANE_SEL,
    MODELS_PLAN,
    MODELS_VIEWPORT,
    NEW_RUN,
    NEW_RUN_FIELD,
    NEW_RUN_GOAL,
    NEW_RUN_LIST,
    NOTES_CLIP_RESTORE,
    PALETTE,
    PALETTE_INPUT,
    PALETTE_STATE,
    PALETTE_TOGGLE,
    PEEKS_ESC,
    UI_ROUTE,
    channelRuns,
    clickByText,
    deleteChannelWorkerBlocks,
    flatText,
    floorStep,
    fstWriteRun,
    hubRest,
    hubRunView,
    lookEval,
    notesClipStub,
    openAddressExpr,
    openPalette,
    paletteKey,
    paletteStateWhen,
    polishNap,
    polishReload,
    polishWaitFor,
    seedDag,
    setInputExpr,
    teardownFixtureRun,
    waitForProjectInConfig,
} from "./scenarios-shared.mjs";

// ROUTE_PICKER_MAX_HEIGHT in frontend/app/view/agents/routepicker.tsx
const ROUTE_PICKER_MAX_HEIGHT = 480;

export const routePickerFlat = {
    name: "route-picker-flat",
    surface: "cockpit",
    async arrange() {
        return {};
    },
    async assert(h) {
        const steps = [];
        const rec = (step, ok, detail) => steps.push({ step, ok, detail });
        const settle = (ms) => h.ev(`new Promise((r) => setTimeout(r, ${ms}))`);
        const pressKey = async (key, windowsVirtualKeyCode) => {
            await h.cdp("Input.dispatchKeyEvent", { type: "keyDown", key, code: key, windowsVirtualKeyCode });
            await h.cdp("Input.dispatchKeyEvent", { type: "keyUp", key, code: key, windowsVirtualKeyCode });
        };
        await h.goto("settings");
        // the two-pane Settings surface renders one section at a time; the route picker lives in Run defaults
        await h.ev(
            `(() => { const b = document.querySelector('[data-section="run"]'); if (b) b.click(); return true; })()`
        );
        await settle(200);
        const pickerPresent = await h.ev(`(() => !!document.querySelector('[data-testid="route-picker"]'))()`);
        await h.ev(
            `(() => { document.querySelector('[data-testid="route-picker"]')?.scrollIntoView({ block: "center" }); return true; })()`
        );
        await settle(200);
        await h.ev(
            `(() => { const b = document.querySelector('[data-testid="route-picker"]'); if (b) b.click(); return true; })()`
        );
        await settle(400);
        const rowCount = await h.ev(`(() => document.querySelectorAll('[data-testid^="route-option-"]').length)()`);
        rec(
            "route picker opens with flat model rows",
            pickerPresent === true && rowCount > 0,
            `picker=${pickerPresent} rows=${rowCount}`
        );
        const layout = await h.ev(`(() => {
            const group = document.querySelector('[aria-label="Available routes"]');
            const panel = group?.parentElement;
            const scroll = document.querySelector('[data-testid="route-picker-scroll"]');
            if (!panel || !scroll) return null;
            const rect = panel.getBoundingClientRect();
            return {
                top: rect.top,
                bottom: rect.bottom,
                height: rect.height,
                viewportHeight: window.innerHeight,
                overflowY: getComputedStyle(scroll).overflowY,
                scrollHeight: scroll.scrollHeight,
                clientHeight: scroll.clientHeight,
            };
        })()`);
        rec(
            "route picker stays within the viewport and scrolls model rows",
            layout != null &&
                layout.top >= 8 &&
                layout.bottom <= layout.viewportHeight - 8 &&
                layout.height <= ROUTE_PICKER_MAX_HEIGHT &&
                layout.overflowY === "auto" &&
                layout.scrollHeight > layout.clientHeight,
            JSON.stringify(layout)
        );
        const openFocus = await h.ev(`document.activeElement?.getAttribute('aria-label') ?? ''`);
        rec("opening the route picker focuses its filter", openFocus === "Filter models", `focus="${openFocus}"`);
        await pressKey("ArrowDown", 40);
        await settle(100);
        const arrowFocus = await h.ev(`document.activeElement?.getAttribute('data-testid') ?? ''`);
        rec(
            "ArrowDown moves focus from the filter to a model row",
            arrowFocus.startsWith("route-option-"),
            `focus="${arrowFocus}"`
        );
        await pressKey("Escape", 27);
        await settle(100);
        const escapeState = await h.ev(`(() => {
            const picker = document.querySelector('[data-testid="route-picker"]');
            return { expanded: picker?.getAttribute('aria-expanded'), focused: document.activeElement === picker };
        })()`);
        rec(
            "Escape closes the route picker and restores trigger focus",
            escapeState?.expanded === "false" && escapeState.focused === true,
            JSON.stringify(escapeState)
        );
        await h.ev(`document.querySelector('[data-testid="route-picker"]')?.click()`);
        await settle(400);
        await h.shot("cdp-shots/route-picker-flat.png");
        // filter shrinks the row set
        const filterTyped = await h.ev(`(() => {
            const input = document.querySelector('input[aria-label="Filter models"]');
            if (!input) return false;
            const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
            setter.call(input, "opus");
            input.dispatchEvent(new Event('input', { bubbles: true }));
            return true;
        })()`);
        await settle(300);
        const filteredCount = await h.ev(
            `(() => document.querySelectorAll('[data-testid^="route-option-"]').length)()`
        );
        rec(
            "filter shrinks model rows",
            filterTyped === true && filteredCount > 0 && filteredCount < rowCount,
            `rows=${rowCount} filtered=${filteredCount}`
        );
        // choosing a row updates the face off "capable"
        await h.ev(`(() => {
            const input = document.querySelector('input[aria-label="Filter models"]');
            if (input) {
                const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
                setter.call(input, "");
                input.dispatchEvent(new Event('input', { bubbles: true }));
            }
            const row = document.querySelector('[data-testid^="route-option-"]');
            if (row) row.click();
            return true;
        })()`);
        await settle(400);
        const face = await h.ev(
            `((document.querySelector('[data-testid="route-picker"]')||{}).textContent||'').trim()`
        );
        rec("face shows the chosen model", !face.includes("· capable"), `face="${face}"`);
        return steps;
    },
};

const NEW_RUN_WORKERS = `${NEW_RUN}?.querySelector('[data-testid="route-picker"][aria-label="Workers model"]')`;
const NEW_RUN_PROJECT = "verify-new-run-window";
const NEW_RUN_LIGHT_GOAL =
    "verify new-run-window: a UI check drives this run; do nothing, make no file changes, submit no plan, and wait idle";
const RECENT_PROJECTS_KEY = "agent.launch.recentprojects";

// the list's group labels in order, and whether the project is listed under Recent
const newRunListExpr = (name) => `(() => {
    const list = ${NEW_RUN_LIST};
    if (!list) return null;
    const items = [...list.children].map((el) =>
        el.tagName === 'SPAN' ? { label: el.textContent.trim() } : { option: el.getAttribute('data-project-option') }
    );
    const at = items.findIndex((i) => i.option === ${JSON.stringify(name)});
    const recentAt = items.findIndex((i) => i.label === 'Recent');
    const allAt = items.findIndex((i) => i.label === 'All projects');
    return {
        labels: items.filter((i) => i.label != null).map((i) => i.label),
        listed: at >= 0,
        inRecent: recentAt >= 0 && at > recentAt && (allAt < 0 || at < allAt),
    };
})()`;

// a row's first cell is its task id; the needs cell can also read t-N, so only a first child counts
const NEW_RUN_PLAN = `(() => {
    const ready = ${NEW_RUN}?.querySelector('[data-jarvis-plan-preview="ready"]');
    if (!ready) return { error: (${NEW_RUN}?.querySelector('[data-jarvis-plan-preview="error"]')?.textContent ?? null) };
    const spans = [...ready.querySelectorAll('span')];
    const rows = spans
        .filter((s) => s.parentElement.firstElementChild === s && /^t-\\d+$/.test(s.textContent.trim()))
        .map((s) => {
            const cell = s.parentElement.lastElementChild;
            return {
                id: s.textContent.trim(),
                model: cell.textContent.trim(),
                struck: getComputedStyle(cell).textDecorationLine.includes('line-through'),
            };
        });
    const mix = spans.find((s) => /set by the plan|^all on /.test(s.textContent.trim()));
    return { rows, mix: mix ? mix.textContent.trim() : null };
})()`;

// the picker's rows are portaled out of the window, but only one picker is open at a time
async function pickWorkers(h, testId) {
    await h.ev(`${NEW_RUN_WORKERS}?.click()`);
    if (await polishWaitFor(h, `!!document.querySelector('[data-testid="${testId}"]')`, 3000)) {
        await h.ev(`document.querySelector('[data-testid="${testId}"]').click()`);
    }
    await polishNap(400);
    return h.ev(flatText(NEW_RUN_WORKERS));
}

async function channelRunCount(h, channelId) {
    return (await channelRuns(h, channelId)).length;
}

// Opens a route picker on its claude rows and picks model: its catalog row, or the custom model id when the catalog
// has none (the claude catalog lists no haiku). Returns the model, or null when the picker never offered claude.
// The rows are portaled out of their dialog, but only one picker is open at a time.
async function pickClaudeRoute(h, pickerExpr, model) {
    const anyClaude = `document.querySelector('[data-testid^="route-option-claude-"]')`;
    const row = `document.querySelector('[data-testid="route-option-claude-${model}"]')`;
    // a section is the header, its rows and its custom id entry
    const section = `${anyClaude}?.parentElement`;
    await h.ev(`${pickerExpr}?.click()`);
    await polishWaitFor(h, `!!document.querySelector('[data-testid="route-picker-scroll"]')`, 3000);
    // the picker opens scoped to the route it holds, which can be another harness
    await h.ev(`document.querySelector('[data-testid="route-harness-all"]')?.click()`);
    if (!(await polishWaitFor(h, `!!${anyClaude}`, 5000))) {
        await h.ev(`${pickerExpr}?.click()`);
        return null;
    }
    if (await h.ev(`!!${row}`)) {
        await h.ev(`${row}.click()`);
    } else {
        await h.ev(clickByText(section, "button", "custom model id…"));
        await polishWaitFor(h, `!!${section}?.querySelector('input[aria-label^="Custom model id for"]')`, 2000);
        await h.ev(setInputExpr(`${section}?.querySelector('input[aria-label^="Custom model id for"]')`, model));
        await polishNap(100);
        await h.ev(`${section}?.querySelector('button[aria-label="Use custom model"]')?.click()`);
    }
    await polishNap(300);
    return model;
}

// Starts an orchestrator run from a goal in the window, lead and Light reviewers on a haiku route. The goal keeps
// the lead idle, so the run has no dag when the Settings view step edits it.
async function newRunWithLightReviewers(h, ctx) {
    const out = { row: null, picked: null, lead: null, run: null };
    await h.ev(`document.querySelector('[data-new-run]')?.click()`);
    if (!(await polishWaitFor(h, `!!${NEW_RUN}`, 5000))) return { ...out, why: "the window did not open" };
    await h.ev(`${NEW_RUN_FIELD}?.click()`);
    await polishWaitFor(h, `!!${NEW_RUN_LIST}`, 3000);
    await h.ev(setInputExpr(`${NEW_RUN}?.querySelector('input[aria-label="Search projects"]')`, NEW_RUN_PROJECT));
    await polishNap(300);
    await h.ev(`${NEW_RUN_LIST}?.querySelector('[data-project-option="${NEW_RUN_PROJECT}"]')?.click()`);
    await polishNap(300);
    await h.ev(
        `[...(${NEW_RUN}?.querySelectorAll('button[aria-pressed]') ?? [])].find((b) => b.firstElementChild?.textContent.trim() === 'orchestrator')?.click()`
    );
    await polishNap(200);
    await h.ev(clickByText(`${NEW_RUN}?.querySelector('[role="group"][aria-label="Start from"]')`, "button", "Goal"));
    await h.ev(`(() => {
        const el = ${NEW_RUN_GOAL};
        if (!el) return false;
        Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value').set.call(el, ${JSON.stringify(NEW_RUN_LIGHT_GOAL)});
        el.dispatchEvent(new Event('input', { bubbles: true }));
        return true;
    })()`);
    out.lead = await pickClaudeRoute(h, `${NEW_RUN}?.querySelector('[data-testid="route-picker"][aria-label="Lead model"]')`, "haiku");
    out.picked = await pickClaudeRoute(h, `${NEW_RUN}?.querySelector('[data-light-reviewers-row] [data-testid="route-picker"]')`, "haiku");
    out.row = await h.ev(`(() => {
        const row = ${NEW_RUN}?.querySelector('[data-light-reviewers-row]');
        return row ? { label: ${flatText("row.firstElementChild")}, face: ${flatText(`row.querySelector('[data-testid="route-picker"]')`)} } : null;
    })()`);
    await h.shot("cdp-shots/new-run-window-3-light-reviewers.png");
    const before = new Set((await channelRuns(h, ctx.channelId)).map((r) => r.id));
    await h.ev(`${NEW_RUN_START}?.click()`);
    for (let waited = 0; waited < 20000 && out.run == null; waited += 500) {
        out.run = (await channelRuns(h, ctx.channelId)).find((r) => !before.has(r.id)) ?? null;
        if (out.run == null) await polishNap(500);
    }
    if (out.run == null) {
        out.why = await h.ev(flatText(NEW_RUN));
        await h.ev(`${NEW_RUN}?.querySelector('[data-new-run-cancel]')?.click()`);
    }
    ctx.createdRunId = out.run?.id;
    ctx.createdLandPath = out.run?.landpath;
    return out;
}

// On the window's run, before it has a dag: its tab's Settings view moves Light reviewers to a sonnet route and saves.
async function editSettingsLightReviewers(h, ctx) {
    const settings = `document.querySelector('${HUB_PANE_SEL} [data-workspace-run-settings]')`;
    const row = `${settings}?.querySelector('[data-light-reviewers-row]')`;
    const runNow = async () => (await channelRuns(h, ctx.channelId)).find((r) => r.id === ctx.createdRunId) ?? null;
    const out = { dag: (await runNow())?.dagoref ?? "", row: false, picked: null, saved: false, after: null };
    await h.goto("jarvis");
    await h.ev(openAddressExpr(`run:${ctx.createdRunId}`));
    await polishWaitFor(h, `!!document.querySelector('${HUB_PANE_SEL} [data-workspace-run]')`, 10000);
    await h.ev(hubRunView("Settings"));
    out.row = await polishWaitFor(h, `!!${row}`, 10000);
    if (!out.row) return { ...out, why: "no Light reviewers row in the Settings view" };
    out.picked = await pickClaudeRoute(h, `${row}?.querySelector('[data-testid="route-picker"]')`, "sonnet");
    await h.shot("cdp-shots/new-run-window-4-run-settings.png");
    await h.ev(clickByText(settings, "button", "Save settings"));
    out.saved = await polishWaitFor(h, `!!${settings}?.querySelector('[data-run-settings-status="saved"]')`, 8000);
    for (let waited = 0; waited < 5000; waited += 250) {
        out.after = (await runNow())?.lightreviewerroute ?? null;
        if (out.after?.model === out.picked) break;
        await polishNap(250);
    }
    await h.ev(PEEKS_ESC);
    return out;
}

// A channel with no run opens as its launcher tab in Hub's pane, whose orchestrator shape shows the routing pickers.
async function launcherLightReviewers(h, ctx) {
    const launcher = `document.querySelector('${HUB_PANE_SEL} [data-workspace-launcher]')`;
    const row = `${launcher}?.querySelector('[data-light-reviewers-row]')`;
    await h.ev(openAddressExpr(`channel:${ctx.launcherChannelId}`));
    const out = { launcher: await polishWaitFor(h, `!!${launcher}?.querySelector('button[aria-pressed]')`, 8000) };
    await h.ev(
        `[...(${launcher}?.querySelectorAll('button[aria-pressed]') ?? [])].find((b) => b.firstElementChild?.textContent.trim() === 'orchestrator')?.click()`
    );
    out.row = await polishWaitFor(h, `!!${row}`, 3000);
    Object.assign(
        out,
        await h.ev(`({
            besideReviewers: !!${row}?.previousElementSibling?.querySelector('[data-testid="route-picker"][aria-label="Reviewers model"]'),
            face: ${flatText(`${row}?.querySelector('[data-testid="route-picker"][aria-label="Light reviewers model"]')`)},
        })`)
    );
    await h.shot("cdp-shots/new-run-window-5-launcher.png");
    await hubRest(h);
    return out;
}

export const newRunWindow = {
    name: "new-run-window",
    surface: "jarvis",
    async arrange(h) {
        const cwd = mkdtempSync(join(tmpdir(), "verify-new-run-window-"));
        const ctx = { cwd };
        // a throw past this point still returns ctx, so teardown removes whatever was already made
        try {
            await h.rpc("createproject", { name: NEW_RUN_PROJECT, path: cwd });
            ctx.project = NEW_RUN_PROJECT;
            await waitForProjectInConfig(h, NEW_RUN_PROJECT);
            const wslist = await h.rpc("workspacelist", null);
            const ch = await h.rpc("createchannel", { name: "verify-new-run-window", projectpath: cwd });
            ctx.channelId = ch.oid;
            // a run held in planning makes the project recent without starting a worker
            const created = await h.rpc("createrun", {
                channelid: ctx.channelId,
                workspaceid: wslist[0].workspacedata.oid,
                goal: "verify new-run-window: do nothing, make no file changes, stop immediately",
                runtime: "claude",
                mode: "orchestrator",
                deferstart: true,
            });
            ctx.runId = created.run.id;
            // a channel with no run, on a project of its own so the window's run cannot land in it: it opens as its
            // launcher tab
            ctx.launcherCwd = mkdtempSync(join(tmpdir(), "verify-new-run-launcher-"));
            const launcher = await h.rpc("createchannel", { name: "verify-new-run-launcher", projectpath: ctx.launcherCwd });
            ctx.launcherChannelId = launcher.oid;
            // recent is the shared recent-projects list (projectsstore's recentProjectsAtom), which a launch
            // writes; seed it rather than launch, and put the developer's own list back in teardown
            ctx.prevRecent = await h.ev(`localStorage.getItem(${JSON.stringify(RECENT_PROJECTS_KEY)})`);
            const recent = [NEW_RUN_PROJECT, ...JSON.parse(ctx.prevRecent ?? "[]")];
            await h.ev(`localStorage.setItem(${JSON.stringify(RECENT_PROJECTS_KEY)}, ${JSON.stringify(JSON.stringify(recent))})`);
            // the window reads the boot-primed channel list
            await polishReload(h);
        } catch (e) {
            ctx.arrangeError = String(e?.message ?? e);
        }
        return ctx;
    },
    async assert(h, ctx) {
        const steps = [];
        const rec = (step, ok, detail) => steps.push({ step, ok, detail });
        if (ctx.arrangeError != null) {
            rec("0. the project, its channel, a planning run and its recent entry were made", false, ctx.arrangeError);
            return steps;
        }
        await h.cdp("Emulation.setDeviceMetricsOverride", MODELS_VIEWPORT);
        // off the Brief on purpose: the app-bar button has to work where the Brief never loaded the channels
        await h.goto("files");
        await h.ev(`document.querySelector('[data-new-run]')?.click()`);
        const opened = await polishWaitFor(h, `!!${NEW_RUN}`, 5000);
        rec("1. New run opens the window from the app bar", opened, `dialog=${opened}`);
        if (!opened) return steps;

        await h.ev(`${NEW_RUN_FIELD}?.click()`);
        await polishWaitFor(h, `!!${NEW_RUN_LIST}`, 3000);
        const listed = await h.ev(newRunListExpr(NEW_RUN_PROJECT));
        await h.shot("cdp-shots/new-run-window-1-picker.png");
        rec(
            "2. the project picker lists Recent, holding the project, then All projects",
            listed != null && listed.labels[0] === "Recent" && listed.labels.includes("All projects") && listed.inRecent,
            JSON.stringify(listed)
        );
        // the picker shows only while its list is open
        steps.push(await floorStep(h, `2b. no visible text in the open project picker is under ${MIN_FONT_PX}px`, `${NEW_RUN_LIST}?.parentElement`));

        await h.ev(setInputExpr(`${NEW_RUN}?.querySelector('input[aria-label="Search projects"]')`, NEW_RUN_PROJECT));
        await polishNap(300);
        const searched = await h.ev(newRunListExpr(NEW_RUN_PROJECT));
        rec(
            "3. a query drops Recent and shows Matches",
            searched != null && !searched.labels.includes("Recent") && searched.labels[0] === "Matches" && searched.listed,
            JSON.stringify(searched)
        );

        await h.ev(`${NEW_RUN_LIST}?.querySelector('[data-project-option="${NEW_RUN_PROJECT}"]')?.click()`);
        await polishNap(300);
        const field = await h.ev(`({ expanded: ${NEW_RUN_FIELD}?.getAttribute('aria-expanded'), text: ${flatText(NEW_RUN_FIELD)} })`);
        rec(
            "4. picking the project closes the list on it",
            field.expanded === "false" && field.text.startsWith(NEW_RUN_PROJECT),
            JSON.stringify(field)
        );

        await h.ev(
            `[...(${NEW_RUN}?.querySelectorAll('button[aria-pressed]') ?? [])].find((b) => b.firstElementChild?.textContent.trim() === 'orchestrator')?.click()`
        );
        await polishNap(200);
        await h.ev(
            `[...(${NEW_RUN}?.querySelectorAll('[role="group"][aria-label="Start from"] button') ?? [])].find((b) => b.textContent.trim() === 'Plan file')?.click()`
        );
        await polishWaitFor(h, `!!${NEW_RUN}?.querySelector('[data-jarvis-plan-path]')`, 3000);
        await h.ev(setInputExpr(`${NEW_RUN}?.querySelector('[data-jarvis-plan-path]')`, MODELS_PLAN));
        // the profile may name a workers route, so Same as lead is chosen rather than assumed
        const sameAsLead = await pickWorkers(h, "route-option-inherit");
        await polishWaitFor(h, `!!${NEW_RUN}?.querySelector('[data-jarvis-plan-preview="ready"]')`, 10000);
        const onLead = await h.ev(NEW_RUN_PLAN);
        const planRow = (table) => table?.rows?.find((r) => r.id === "t-1");
        rec(
            "5. a plan file shows 3 rows, its Model line `sonnet · plan` struck through on Same as lead",
            sameAsLead.includes("Same as lead") &&
                onLead.rows?.length === 3 &&
                planRow(onLead)?.model === "sonnet · plan" &&
                planRow(onLead).struck === true,
            JSON.stringify({ workers: sameAsLead, plan: MODELS_PLAN, ...onLead })
        );

        const reviewerPicks = await pickWorkers(h, "route-option-extra");
        await polishNap(300);
        const onPicks = await h.ev(NEW_RUN_PLAN);
        const others = onPicks.rows?.filter((r) => r.id !== "t-1") ?? [];
        await h.shot("cdp-shots/new-run-window-2-picks.png");
        rec(
            "6. on Reviewer picks the Model line counts, the rest read `at review`, and the mix line says so",
            reviewerPicks.includes("Reviewer picks") &&
                planRow(onPicks)?.model === "sonnet · plan" &&
                planRow(onPicks).struck === false &&
                others.length === 2 &&
                others.every((r) => r.model === "at review") &&
                onPicks.mix === "1 set by the plan · 2 picked at review",
            JSON.stringify({ workers: reviewerPicks, ...onPicks })
        );

        const runsBefore = await channelRunCount(h, ctx.channelId);
        await h.ev(`${NEW_RUN}?.querySelector('[data-new-run-cancel]')?.click()`);
        const closed = await polishWaitFor(h, `!${NEW_RUN}`, 3000);
        const runsAfter = await channelRunCount(h, ctx.channelId);
        rec(
            "7. Cancel closes the window and starts no run",
            closed && runsAfter === runsBefore,
            JSON.stringify({ closed, runsBefore, runsAfter })
        );

        const created = await newRunWithLightReviewers(h, ctx);
        rec(
            "8. Light reviewers row picks a route the created run carries",
            created.row?.label === "Light reviewers" &&
                created.picked != null &&
                created.row.face.includes(created.picked) &&
                created.run?.lightreviewerroute?.runtime === "claude" &&
                created.run.lightreviewerroute.model === created.picked,
            JSON.stringify({ ...created, run: created.run && { id: created.run.id, lightreviewerroute: created.run.lightreviewerroute } })
        );
        if (created.run == null) return steps;

        const edited = await editSettingsLightReviewers(h, ctx);
        rec(
            "9. the run tab's Settings view shows and edits the Light reviewers row",
            edited.dag === "" &&
                edited.row === true &&
                edited.picked != null &&
                edited.saved === true &&
                edited.after?.runtime === "claude" &&
                edited.after.model === edited.picked &&
                edited.after.model !== created.picked,
            JSON.stringify(edited)
        );

        const launcher = await launcherLightReviewers(h, ctx);
        rec(
            "10. the launcher tab shows the Light reviewers row beside Reviewers",
            launcher.launcher === true && launcher.row === true && launcher.besideReviewers === true && launcher.face !== "",
            JSON.stringify(launcher)
        );
        return steps;
    },
    async teardown(h, ctx) {
        await h.ev(PEEKS_ESC).catch(() => {});
        const step = async (what, fn) => {
            try {
                await fn();
            } catch (e) {
                console.error(`new-run-window teardown: ${what} failed: ${e?.message ?? e}`);
            }
        };
        if (ctx.createdRunId) {
            await step("cancel the window's run", () => h.rpc("cancelrun", { channelid: ctx.channelId, runid: ctx.createdRunId }));
        }
        if (ctx.launcherChannelId) {
            await step("delete the launcher channel", () => h.rpc("deletechannel", { channelid: ctx.launcherChannelId }));
        }
        if (ctx.launcherCwd) {
            await step("remove the launcher dir", () => rmSync(ctx.launcherCwd, { recursive: true, force: true }));
        }
        if (ctx.createdLandPath) {
            await step("remove the window run's tree", () =>
                rmSync(ctx.createdLandPath, { recursive: true, force: true, maxRetries: 20, retryDelay: 500 })
            );
        }
        if (ctx.prevRecent !== undefined) {
            const key = JSON.stringify(RECENT_PROJECTS_KEY);
            await h.ev(
                ctx.prevRecent === null
                    ? `localStorage.removeItem(${key})`
                    : `localStorage.setItem(${key}, ${JSON.stringify(ctx.prevRecent)})`
            );
        }
        await teardownFixtureRun(h, ctx, "new-run-window", {
            what: "delete the project",
            fn: () => (ctx.project ? h.rpc("deleteproject", { name: ctx.project }) : null),
        });
    },
};

const NEW_RUN_START = `${NEW_RUN}?.querySelector('[data-new-run-start]')`;
// --- palette-actions, palette-goal: Ctrl+P acting on things (docs/superpowers/specs/2026-09-30-palette-actions-design.md)
// Every query is scoped to the palette's own dialog: the app bar's search button and the Brief also render rows.

// A run held in planning by deferstart is only a record: no worker spawns, so no lead joins the roster and of
// Steer's actions only Go autonomous applies, the run's settings being editable. The rest (message, focus, workers,
// relaunch, resume) are named on the Not now line instead.
export const paletteActions = {
    name: "palette-actions",
    surface: "jarvis",
    async arrange(h) {
        const cwd = mkdtempSync(join(tmpdir(), "verify-palette-actions-"));
        const stamp = `palacts${Date.now() % 100000}`;
        const ctx = { cwd, stamp };
        // a throw past this point still returns ctx, so teardown removes whatever was already made
        try {
            const wslist = await h.rpc("workspacelist", null);
            const ch = await h.rpc("createchannel", { name: "verify-palette-actions", projectpath: cwd });
            ctx.channelId = ch.oid;
            const created = await h.rpc("createrun", {
                channelid: ctx.channelId,
                workspaceid: wslist[0].workspacedata.oid,
                goal: `verify ${stamp}: do nothing, make no file changes, stop immediately`,
                runtime: "claude",
                mode: "orchestrator",
                deferstart: true,
            });
            ctx.runId = created.run.id;
            // the palette lists runs from the boot-primed channel list
            await polishReload(h);
        } catch (e) {
            ctx.arrangeError = String(e?.message ?? e);
        }
        return ctx;
    },
    async assert(h, ctx) {
        const steps = [];
        const rec = (step, ok, detail) => steps.push({ step, ok, detail });
        if (ctx.arrangeError != null) {
            rec("0. a channel with one planning run was made", false, ctx.arrangeError);
            return steps;
        }
        await h.cdp("Emulation.setDeviceMetricsOverride", MODELS_VIEWPORT);
        await h.goto("jarvis");
        const opened = await openPalette(h);
        rec("1. Ctrl+P opens the palette", opened, `open=${opened}`);
        if (!opened) return steps;

        await h.ev(setInputExpr(PALETTE_INPUT, "r:"));
        const scoped = await paletteStateWhen(h, (s) => s.token === "Runs", 2000);
        const runsTab = await h.ev(`${PALETTE}?.querySelector('[data-palette-scope="runs"]')?.getAttribute('aria-pressed')`);
        rec(
            "2. typing r: narrows to Runs: the token names it, the field empties",
            scoped?.token === "Runs" && scoped.query === "" && runsTab === "true",
            JSON.stringify({ token: scoped?.token, query: scoped?.query, runsTab })
        );

        // the row's action count shows only once the kinds' sources load, so wait for it rather than sleep
        await h.ev(setInputExpr(PALETTE_INPUT, ctx.stamp));
        const listed = await paletteStateWhen(h, (s) => (s.selected ?? "").includes(ctx.stamp) && s.chip, 8000);
        rec(
            "3. the run's row is selected and says → N actions",
            (listed?.selected ?? "").includes(ctx.stamp) && listed.chip === true,
            JSON.stringify({ selected: listed?.selected, groups: listed?.groups })
        );

        await h.ev(paletteKey("ArrowRight"));
        const acts = await paletteStateWhen(h, (s) => s.drill != null && s.groups.length > 0, 3000);
        await h.shot("cdp-shots/palette-actions-list.png");
        const labels = acts?.groups.map((g) => g.label) ?? [];
        const rows = acts?.groups.flatMap((g) => g.rows) ?? [];
        rec(
            "4. → opens the run's actions: Open, Steer, Stop, Go autonomous and Cancel run among them, the rest of Steer's under Not now",
            acts != null &&
                acts.token == null &&
                acts.drill.startsWith("Run") &&
                acts.drill.includes(ctx.stamp) &&
                acts.placeholder === "Filter Run actions…" &&
                labels.join(",") === "Open,Steer,Stop" &&
                rows.some((r) => r.startsWith("Open in Hub")) &&
                rows.some((r) => r.startsWith("Go autonomous")) &&
                rows.some((r) => r.startsWith("Cancel run")) &&
                /Not now: .*Message the lead/.test(acts.text),
            JSON.stringify({ drill: acts?.drill, placeholder: acts?.placeholder, groups: acts?.groups })
        );

        await h.ev(paletteKey("Backspace"));
        const back = await paletteStateWhen(h, (s) => s.drill == null, 2000);
        rec(
            "5. Backspace on the empty filter returns to the run list, the query and the run's selection kept",
            back != null &&
                back.drill == null &&
                back.token === "Runs" &&
                back.query === ctx.stamp &&
                (back.selected ?? "").includes(ctx.stamp),
            JSON.stringify({ token: back?.token, query: back?.query, selected: back?.selected })
        );

        steps.push(await paletteOpensFinishedDag(h, ctx));
        steps.push(...(await paletteRunsAcrossProjects(h, ctx)));
        return steps;
    },
    async teardown(h, ctx) {
        await h.ev(PEEKS_ESC).catch(() => {});
        await h.cdp("Emulation.clearDeviceMetricsOverride", {}).catch((e) => {
            console.error(`palette-actions teardown: clear the viewport override failed: ${e?.message ?? e}`);
        });
        await teardownFixtureRun(h, ctx, "palette-actions", {
            what: "delete the order projects",
            fn: () => dropRunProjects(h, ctx.runProjects ?? []),
        });
    },
};

const DAG_MODAL_RUNID = `document.querySelector('[data-dag-modal-subtitle] [data-dag-modal-runid]')`;

// F13: the run is given a one-task plan, then it and its dag are written done, and any worker the plan dispatched
// first is deleted, so no roster agent links the run: the action must apply off the run's own dagoref.
async function paletteOpensFinishedDag(h, ctx) {
    const step = "6. a finished run off the roster offers Open the DAG among its actions, and running it opens that dag's modal";
    try {
        await h.ev(PEEKS_ESC);
        await h.rpc("dagsubmit", {
            channelid: ctx.channelId,
            runid: ctx.runId,
            title: `verify ${ctx.stamp}`,
            parallelism: 1,
            tasks: [{ id: "t-1", label: "noop", description: "do nothing, stop immediately", deps: [], state: "" }],
        });
        ctx.dagId = (await h.rpc("dagstatus", { channelid: ctx.channelId, runid: ctx.runId })).group?.oid;
        if (!ctx.dagId) return { step, ok: false, detail: "the run has no dag" };
        const runId = ctx.runId;
        await fstWriteRun(h, runId, (r) => ({ ...r, status: "done", completedts: Date.now() }));
        // a finished run cannot be cancelled; teardown's channel delete removes it
        ctx.runId = null;
        await seedDag(
            h,
            ctx,
            (dag) => ({
                ...dag,
                status: "done",
                tasks: dag.tasks.map(({ runid: _run, reviewrunid: _review, ...t }) => ({ ...t, state: "done", merged: true })),
            }),
            (dag) => `${dag?.status}|${(dag?.tasks ?? []).map((t) => t.state).join(",")}`
        );
        await deleteChannelWorkerBlocks(h, ctx.channelId);
        await polishReload(h);
        await h.goto("jarvis");
        if (!(await openPalette(h))) return { step, ok: false, detail: "the palette did not open" };
        await h.ev(setInputExpr(PALETTE_INPUT, "r:"));
        await paletteStateWhen(h, (s) => s.token === "Runs", 2000);
        await h.ev(setInputExpr(PALETTE_INPUT, ctx.stamp));
        await paletteStateWhen(h, (s) => (s.selected ?? "").includes(ctx.stamp) && s.chip, 8000);
        await h.ev(paletteKey("ArrowRight"));
        const acts = await paletteStateWhen(h, (s) => s.drill != null && s.groups.length > 0, 3000);
        const rows = acts?.groups.flatMap((g) => g.rows) ?? [];
        const offered = rows.some((r) => r.startsWith("Open the DAG")) && !/Not now: .*Open the DAG/.test(acts?.text ?? "");
        await h.ev(setInputExpr(PALETTE_INPUT, "Open the DAG"));
        const picked = await paletteStateWhen(h, (s) => (s.selected ?? "").startsWith("Open the DAG"), 3000);
        await h.ev(paletteKey("Enter"));
        const want = runId.slice(0, 8);
        const shown = await polishWaitFor(h, `(${DAG_MODAL_RUNID}?.textContent ?? '').trim() === ${JSON.stringify(want)}`, 10_000);
        const modal = await lookEval(h, `
            const S = await mod("app/store/jotaiStore.ts");
            const D = await mod("app/view/orchestrate/dagmodalstate.ts");
            return S.globalStore.get(D.dagModalStateAtom)?.dagOref ?? null;
        `);
        await h.shot("cdp-shots/palette-actions-finished-dag.png");
        return {
            step,
            ok: offered && (picked?.selected ?? "").startsWith("Open the DAG") && shown && modal === `dag:${ctx.dagId}`,
            detail: JSON.stringify({
                rows,
                notNow: (acts?.text ?? "").match(/Not now: .*/)?.[0] ?? null,
                picked: picked?.selected,
                runid: await h.ev(`(${DAG_MODAL_RUNID}?.textContent ?? '').trim()`),
                want,
                modal,
                dag: ctx.dagId,
            }),
        };
    } catch (e) {
        return { step, ok: false, detail: String(e?.message ?? e) };
    }
}

async function dropRunProjects(h, projects) {
    for (const p of projects) {
        for (const runid of p.runIds) await h.rpc("cancelrun", { channelid: p.channelId, runid });
        await h.rpc("deletechannel", { channelid: p.channelId });
        rmSync(p.cwd, { recursive: true, force: true });
    }
}

// the palette's run reads reject for one channel only, as a project whose read runs out of time does
const failRunsOf = (h, channelId) =>
    lookEval(h, `
        const { RpcApi } = await mod("app/store/wshclientapi.ts");
        window.__runsRead ??= RpcApi.ListChannelRunsCommand;
        RpcApi.ListChannelRunsCommand = (client, data, opts) =>
            data?.channelid === ${JSON.stringify(channelId)}
                ? Promise.reject(new Error("context deadline exceeded"))
                : window.__runsRead.call(RpcApi, client, data, opts);
    `);
const releaseRunsRead = (h) =>
    lookEval(h, `
        const { RpcApi } = await mod("app/store/wshclientapi.ts");
        if (window.__runsRead) RpcApi.ListChannelRunsCommand = window.__runsRead;
        delete window.__runsRead;
    `);

// W4-2 and W4-10: runs of two projects whose ages interleave (a, then b, then a again), each held in planning by
// deferstart. Their goals share a tag no other step's query matches.
async function paletteRunsAcrossProjects(h, ctx) {
    const steps = [];
    const rec = (step, ok, detail) => steps.push({ step, ok, detail: JSON.stringify(detail) });
    const tag = ctx.stamp.replace("palacts", "palorder");
    const alertText = `(${PALETTE}?.querySelector('[role="alert"]')?.textContent ?? '')`;
    // the fixture runs the Runs scope lists with no query, top first, and what its alert says. rows held from an earlier
    // open show before the new read answers, so waitAlert waits for that too
    const listRuns = async (ok, waitAlert = false) => {
        await openPalette(h);
        await h.ev(setInputExpr(PALETTE_INPUT, "r:"));
        let seen = null;
        await paletteStateWhen(
            h,
            (s) => {
                const rows = s.groups.filter((g) => g.label === "Runs").flatMap((g) => g.rows);
                const order = rows.map((r) => r.match(new RegExp(`${tag}-(\\w+)`))?.[1]).filter(Boolean);
                seen = { token: s.token, order, top: rows[0] ?? null };
                return s.token === "Runs" && ok(order);
            },
            8000
        );
        if (waitAlert) await polishWaitFor(h, `${alertText} !== ''`, 5000);
        else await polishNap(300);
        return { ...seen, alert: await h.ev(alertText) };
    };
    try {
        const [ws] = await h.rpc("workspacelist", null);
        ctx.runProjects = [];
        for (const name of ["a", "b"]) {
            const cwd = mkdtempSync(join(tmpdir(), `verify-palette-order-${name}-`));
            const ch = await h.rpc("createchannel", { name: `${tag}-${name}`, projectpath: cwd });
            ctx.runProjects.push({ cwd, channelId: ch.oid, runIds: [] });
        }
        const [a, b] = ctx.runProjects;
        for (const [p, what] of [[a, "oldest"], [b, "middle"], [a, "newest"]]) {
            const { run } = await h.rpc("createrun", {
                channelid: p.channelId,
                workspaceid: ws.workspacedata.oid,
                goal: `${tag}-${what} do nothing, stop immediately`,
                runtime: "claude",
                mode: "orchestrator",
                deferstart: true,
            });
            p.runIds.push(run.id);
            await polishNap(50);
        }
        await polishReload(h);

        const ordered = await listRuns((o) => o.length === 3);
        await h.shot("cdp-shots/palette-actions-runs-newest.png");
        rec(
            "7. Runs with no query lists newest first across projects",
            ordered.order.join(",") === "newest,middle,oldest" && (ordered.top ?? "").includes(`${tag}-newest`) && ordered.alert === "",
            ordered
        );

        // a project never read before: a reload drops what the palette holds
        await polishReload(h);
        await failRunsOf(h, a.channelId);
        const missing = await listRuns((o) => o.length === 1);
        await h.shot("cdp-shots/palette-actions-runs-failed.png");
        rec(
            "8. a project whose runs cannot be read is named, and the other projects' runs still list",
            missing.order.join(",") === "middle" &&
                missing.alert === `Couldn’t read the runs of #${tag}-a, so they are not listed.`,
            missing
        );

        // then read once, and failing again after one of its runs changed: its earlier rows stay, and are named as old
        await releaseRunsRead(h);
        const back = await listRuns((o) => o.length === 3);
        await failRunsOf(h, a.channelId);
        await h.rpc("cancelrun", { channelid: a.channelId, runid: a.runIds.pop() });
        const stale = await listRuns((o) => o.length === 3, true);
        await h.shot("cdp-shots/palette-actions-runs-stale.png");
        rec(
            "9. a project that keeps its earlier runs after a failed refresh is named as out of date, and a read that lands clears it",
            back.order.length === 3 &&
                back.alert === "" &&
                stale.order.join(",") === "newest,middle,oldest" &&
                stale.alert === `Couldn’t refresh the runs of #${tag}-a, so the ones listed may be out of date.`,
            { back, stale }
        );

        // a run from an earlier day: its row names the date whole beside its project, as an age ("3d") would not
        await releaseRunsRead(h);
        const earlier = new Date(Date.now() - 3 * 86_400_000);
        await fstWriteRun(h, b.runIds[0], (r) => ({ ...r, createdts: earlier.getTime() }));
        await polishReload(h);
        const clock = [earlier.getHours(), earlier.getMinutes()].map((n) => String(n).padStart(2, "0")).join(":");
        const day = earlier.toLocaleDateString("en-US", { month: "short", day: "numeric" });
        const year = earlier.getFullYear() === new Date().getFullYear() ? "" : ` ${earlier.getFullYear()}`;
        const want = `${day}${year} ${clock} · #${tag}-b`;
        await openPalette(h);
        await h.ev(setInputExpr(PALETTE_INPUT, "r:"));
        const dated = await paletteStateWhen(
            h,
            (s) => s.groups.filter((g) => g.label === "Runs").flatMap((g) => g.rows).some((r) => r.includes(`${tag}-middle`) && r.includes(want)),
            8000
        );
        const row = dated?.groups.filter((g) => g.label === "Runs").flatMap((g) => g.rows).find((r) => r.includes(`${tag}-middle`));
        await h.shot("cdp-shots/palette-actions-runs-dated.png");
        rec(
            "10. a run created on an earlier day shows its date whole beside its project",
            row != null && row.includes(want),
            { want, row: row ?? null }
        );
    } catch (e) {
        rec("7. runs were made in two projects and listed", false, String(e?.message ?? e));
    } finally {
        await releaseRunsRead(h).catch((e) => console.error(`palette-actions: put the runs read back failed: ${e?.message ?? e}`));
    }
    return steps;
}

// --- palette-scope-indicator: the active scope's bar slides between tabs
// (docs/superpowers/specs/2026-10-28-palette-scope-indicator-design.md)
// One in-page promise samples every animation frame: a CDP round trip per sample is too slow to see a front-loaded
// 360 ms ease. The bar is compared to its target button in the same frame, so the modal's open scale cannot skew it.
const PALETTE_SCOPE_BTN = (scope) => `${PALETTE}?.querySelector('[data-palette-scope=${JSON.stringify(scope)}]')`;
const PALETTE_PRESSED_SCOPE = `(${PALETTE}?.querySelector('[data-palette-scope][aria-pressed="true"]')?.getAttribute('data-palette-scope') ?? null)`;

// each frame: { t, pressed, bar, target, source }, rects as { left, width }; source is the scope pressed before actionExpr
async function sampleIndicator(h, actionExpr, targetScope, ms = 600) {
    return h.ev(`new Promise((resolve) => {
        const rect = (el) => {
            if (!el) return null;
            const r = el.getBoundingClientRect();
            return { left: r.left, width: r.width };
        };
        const sourceScope = ${PALETTE_PRESSED_SCOPE};
        const frames = [];
        const t0 = performance.now();
        ${actionExpr};
        const tick = () => {
            frames.push({
                t: Math.round(performance.now() - t0),
                pressed: ${PALETTE_PRESSED_SCOPE},
                bar: rect(${PALETTE}?.querySelector('[data-palette-scope-indicator]')),
                target: rect(${PALETTE_SCOPE_BTN(targetScope)}),
                source: sourceScope == null ? null : rect(${PALETTE}?.querySelector('[data-palette-scope="' + sourceScope + '"]')),
            });
            if (performance.now() - t0 < ${ms}) requestAnimationFrame(tick);
            else resolve(frames);
        };
        requestAnimationFrame(tick);
    })`);
}

const barMatches = (f) =>
    f?.bar != null && f.target != null && Math.abs(f.bar.left - f.target.left) <= 1 && Math.abs(f.bar.width - f.target.width) <= 1;
const barMidFlight = (f) => {
    if (f?.bar == null || f.source == null || f.target == null) return false;
    const lo = Math.min(f.source.left, f.target.left);
    const hi = Math.max(f.source.left, f.target.left);
    return f.bar.left > lo + 2 && f.bar.left < hi - 2;
};
const barDistance = (f) => Math.abs(f.bar.left - f.target.left) + Math.abs(f.bar.width - f.target.width);
const roundRect = (r) => (r == null ? null : { left: Math.round(r.left * 10) / 10, width: Math.round(r.width * 10) / 10 });
// the numbers a step's detail carries: frame count, how many were mid-flight, and the first and last frames
const sampleSummary = (frames) => ({
    n: frames.length,
    mid: frames.filter(barMidFlight).length,
    first: frames[0] && { t: frames[0].t, pressed: frames[0].pressed, bar: roundRect(frames[0].bar), target: roundRect(frames[0].target) },
    last: frames.at(-1) && {
        t: frames.at(-1).t,
        pressed: frames.at(-1).pressed,
        bar: roundRect(frames.at(-1).bar),
        target: roundRect(frames.at(-1).target),
        source: roundRect(frames.at(-1).source),
    },
});
const slidOk = (frames) => frames.some(barMidFlight) && barMatches(frames.at(-1));

async function settleIndicator(h, scope) {
    const settled = await polishWaitFor(
        h,
        `(() => {
            const bar = ${PALETTE}?.querySelector('[data-palette-scope-indicator]')?.getBoundingClientRect();
            const btn = ${PALETTE_SCOPE_BTN(scope)}?.getBoundingClientRect();
            return !!bar && !!btn && Math.abs(bar.left - btn.left) <= 1 && Math.abs(bar.width - btn.width) <= 1;
        })()`,
        3000
    );
    // the last pixel of the ease can still be moving when the poll first matches
    await polishNap(400);
    return settled;
}

export const paletteScopeIndicator = {
    name: "palette-scope-indicator",
    surface: "jarvis",
    async arrange() {
        return {};
    },
    async assert(h) {
        const steps = [];
        const rec = (step, ok, detail) => steps.push({ step, ok, detail });
        try {
            await h.cdp("Emulation.setDeviceMetricsOverride", MODELS_VIEWPORT);
            await h.goto("jarvis");
            const opened = await openPalette(h);
            const startScope = opened ? await h.ev(PALETTE_PRESSED_SCOPE) : null;
            if (!opened || startScope !== "all") {
                rec("1. Ctrl+P opens the palette on All", false, JSON.stringify({ opened, startScope }));
                return steps;
            }

            const toNeeds = await sampleIndicator(h, paletteKey("Tab"), "needs");
            await settleIndicator(h, "needs");
            const one = await h.ev(`(() => {
                const bars = [...(${PALETTE}?.querySelectorAll('[data-palette-scope-indicator]') ?? [])];
                return { count: bars.length, inPressed: bars[0]?.closest('[data-palette-scope]')?.getAttribute('aria-pressed') ?? null };
            })()`);
            await h.shot("cdp-shots/palette-scope-indicator-rest.png");
            rec(
                "1. Tab from All slides the bar to Needs you; one bar, inside the pressed tab",
                slidOk(toNeeds) && one.count === 1 && one.inPressed === "true",
                JSON.stringify({ sample: sampleSummary(toNeeds), one })
            );

            const back = await sampleIndicator(h, paletteKey("Tab", { shiftKey: true }), "all");
            const wrap = await sampleIndicator(h, paletteKey("Tab", { shiftKey: true }), "commands");
            const bksp = await sampleIndicator(h, paletteKey("Backspace"), "all");
            await h.ev(paletteKey("Tab", { shiftKey: true }));
            const capture = await h.ev(`({
                bar: ${PALETTE}?.querySelector('[data-palette-scope-indicator]')?.getBoundingClientRect().left ?? null,
                all: ${PALETTE_SCOPE_BTN("all")}?.getBoundingClientRect().left ?? null,
                commands: ${PALETTE_SCOPE_BTN("commands")}?.getBoundingClientRect().left ?? null,
            })`);
            await h.shot("cdp-shots/palette-scope-indicator-midslide.png");
            await settleIndicator(h, "commands");
            await h.ev(paletteKey("Backspace"));
            await settleIndicator(h, "all");
            rec(
                "2. Shift+Tab back to All lands; Shift+Tab wraps to Commands and Backspace drops to All, both sliding",
                barMatches(back.at(-1)) && slidOk(wrap) && slidOk(bksp),
                JSON.stringify({
                    back: sampleSummary(back),
                    wrap: sampleSummary(wrap),
                    backspace: sampleSummary(bksp),
                    midSlideShot: capture,
                })
            );

            await h.ev(`${PALETTE_SCOPE_BTN("goto")}?.click()`);
            await settleIndicator(h, "goto");
            const clicked = await sampleIndicator(h, `${PALETTE_SCOPE_BTN("files")}?.click()`, "files");
            const last = clicked.at(-1);
            await h.ev(paletteKey("Backspace"));
            await settleIndicator(h, "all");
            const typed = await sampleIndicator(h, setInputExpr(PALETTE_INPUT, "f:"), "files");
            const token = (await h.ev(PALETTE_STATE))?.token ?? null;
            await h.ev(paletteKey("Backspace"));
            await settleIndicator(h, "all");
            rec(
                "3. clicking Files from Go to lands at Files' width; typing f: from All slides to Files",
                barMatches(last) &&
                    last.source != null &&
                    Math.abs(last.target.width - last.source.width) > 1 &&
                    token === "Files" &&
                    slidOk(typed),
                JSON.stringify({ click: sampleSummary(clicked), typed: sampleSummary(typed), token })
            );

            // one press per frame, each read by the render the previous one committed
            const held = await sampleIndicator(
                h,
                `(() => {
                    let n = 0;
                    const press = () => {
                        ${paletteKey("Tab")};
                        if (++n < 4) requestAnimationFrame(press);
                    };
                    press();
                })()`,
                "runs",
                900
            );
            const afterLast = held.filter((f) => f.pressed === "runs" && f.bar != null && f.target != null);
            const pressT = afterLast[0]?.t ?? null;
            const landedIdx = afterLast.findIndex((_, i) => afterLast.slice(i).every(barMatches));
            const landedT = landedIdx < 0 ? null : afterLast[landedIdx].t;
            const awayFrames = afterLast.filter((f, i) => i > 0 && barDistance(f) > barDistance(afterLast[i - 1]) + 1).map((f) => f.t);
            rec(
                "4. four Tabs a frame apart: the bar lands on Runs within 600 ms of the last press, never moving away",
                pressT != null && landedT != null && landedT - pressT <= 600 && awayFrames.length === 0,
                JSON.stringify({ sample: sampleSummary(held), pressT, landedT, awayFrames })
            );

            const reopened = await openPalette(h);
            await h.ev(setInputExpr(PALETTE_INPUT, "r:"));
            const onRuns = (await paletteStateWhen(h, (s) => s.token === "Runs", 2000))?.token === "Runs";
            await h.ev(PEEKS_ESC);
            const closed = await polishWaitFor(h, `!${PALETTE_INPUT}`, 2000);
            await h.goto("code");
            const reopen = await sampleIndicator(h, PALETTE_TOGGLE, "files", 800);
            const both = reopen.filter((f) => f.bar != null && f.target != null);
            const offFrames = both.filter((f) => !barMatches(f)).map((f) => ({ t: f.t, pressed: f.pressed, bar: roundRect(f.bar) }));
            await settleIndicator(h, "files");
            await h.shot("cdp-shots/palette-scope-indicator-reopen.png");
            rec(
                "5. closed on Runs, reopened on Code: the bar is under Files from its first frame, never sliding from Runs",
                reopened && onRuns && closed && both.length > 0 && offFrames.length === 0,
                JSON.stringify({ reopened, onRuns, closed, frames: both.length, first: sampleSummary(reopen).first, offFrames: offFrames.slice(0, 5) })
            );

            await h.cdp("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "reduce" }] });
            // motion reads reduced motion only from the media query's change event, which fires on the next frame
            const reducedSeen = await h.ev(`new Promise((resolve) => {
                const mq = matchMedia("(prefers-reduced-motion)");
                const t0 = performance.now();
                const poll = () => {
                    if (mq.matches) requestAnimationFrame(() => requestAnimationFrame(() => resolve(true)));
                    else if (performance.now() - t0 > 2000) resolve(false);
                    else requestAnimationFrame(poll);
                };
                poll();
            })`);
            const reduced = await sampleIndicator(h, paletteKey("Tab"), "commands");
            const onCommands = reduced.filter((f) => f.pressed === "commands").slice(0, 2);
            // the sampler's rAF can run before motion applies the projection in that frame, reading a DOM that never paints
            rec(
                "6. reduced motion: Tab from Files snaps the bar to Commands by its second frame, no frame in flight",
                onCommands.some(barMatches) && !reduced.some(barMidFlight),
                JSON.stringify({
                    reducedSeen,
                    sample: sampleSummary(reduced),
                    onCommands: onCommands.map((f) => ({ t: f.t, bar: roundRect(f.bar), target: roundRect(f.target) })),
                })
            );
        } catch (e) {
            rec("scenario aborted", false, String(e?.message ?? e));
        }
        return steps;
    },
    async teardown(h) {
        // reset whatever failed: an emulation left on would turn off motion for every later scenario
        await h.cdp("Emulation.setEmulatedMedia", { features: [] }).catch((e) => {
            console.error(`palette-scope-indicator teardown: clear the media emulation failed: ${e?.message ?? e}`);
        });
        if (await h.ev(`!!${PALETTE_INPUT}`).catch(() => false)) {
            await h.ev(PEEKS_ESC).catch(() => {});
        }
    },
};

const PALETTE_GOAL_PROJECT = "verify-palette-goal";

// Orchestrate opens the New run window rather than starting a run, so firing it here spawns nothing; the
// Ctrl+Enter handler itself is covered by palette-launch.test.ts.
export const paletteGoal = {
    name: "palette-goal",
    surface: "jarvis",
    async arrange(h) {
        const cwd = mkdtempSync(join(tmpdir(), "verify-palette-goal-"));
        const ctx = { cwd };
        try {
            await h.rpc("createproject", { name: PALETTE_GOAL_PROJECT, path: cwd });
            ctx.project = PALETTE_GOAL_PROJECT;
            await waitForProjectInConfig(h, PALETTE_GOAL_PROJECT);
            const ch = await h.rpc("createchannel", { name: "verify-palette-goal", projectpath: cwd });
            ctx.channelId = ch.oid;
            await polishReload(h);
            // the launch block starts in the active project, so the channel is made active the way an agent's
            // reveal does, and whatever overlay opens with it is closed again
            await h.rpc("uireveal", { address: `channel:${ctx.channelId}` }, UI_ROUTE);
            await polishNap(600);
            await h.ev(PEEKS_ESC);
            await polishNap(300);
        } catch (e) {
            ctx.arrangeError = String(e?.message ?? e);
        }
        return ctx;
    },
    async assert(h, ctx) {
        const steps = [];
        const rec = (step, ok, detail) => steps.push({ step, ok, detail });
        if (ctx.arrangeError != null) {
            rec("0. an active project with no runs was made", false, ctx.arrangeError);
            return steps;
        }
        await h.cdp("Emulation.setDeviceMetricsOverride", MODELS_VIEWPORT);
        await h.goto("jarvis");
        const runsBefore = await channelRunCount(h, ctx.channelId);
        const opened = await openPalette(h);
        rec("1. Ctrl+P opens the palette", opened, `open=${opened}`);
        if (!opened) return steps;

        // a goal that names nothing: a made-up first word, so no verb row and no name match either
        const goal = `zqvx${Date.now() % 100000} tidy the palette fixture`;
        await h.ev(setInputExpr(PALETTE_INPUT, goal));
        const launch = await paletteStateWhen(h, (s) => s.groups[0]?.label.startsWith("Start in"), 3000);
        await h.shot("cdp-shots/palette-goal-launch.png");
        const block = launch?.groups[0];
        rec(
            "2. the launch block leads, in the active project, with Quick selected",
            block != null &&
                block.label === `Start in #${PALETTE_GOAL_PROJECT}` &&
                (block.rows[0] ?? "").startsWith("Quick") &&
                (launch.selected ?? "").startsWith("Quick") &&
                block.rows.some((r) => r.startsWith("Orchestrate")),
            JSON.stringify({ groups: launch?.groups, selected: launch?.selected })
        );
        rec(
            "3. the footer names Ctrl+Enter's Orchestrate",
            launch != null && launch.text.includes("ctrl ⏎") && launch.text.includes("Opens an orchestrator run instead"),
            launch?.text.slice(-240) ?? ""
        );

        // Quick → Orchestrate
        await h.ev(paletteKey("ArrowDown"));
        const onOrch = await paletteStateWhen(h, (s) => (s.selected ?? "").startsWith("Orchestrate"), 2000);
        await h.ev(paletteKey("Enter"));
        const windowOpen = await polishWaitFor(h, `!!${NEW_RUN}`, 5000);
        // the window fills the goal once its project list loads
        await polishWaitFor(
            h,
            `${NEW_RUN}?.querySelector('textarea[aria-label="Goal"]')?.value === ${JSON.stringify(goal)}`,
            3000
        );
        // the palette closes before the window opens, but its exit animation keeps the input mounted briefly
        const paletteGone = await polishWaitFor(h, `!${PALETTE_INPUT}`, 2000);
        const filled = await h.ev(`({
            palette: !!${PALETTE_INPUT},
            goal: ${NEW_RUN}?.querySelector('textarea[aria-label="Goal"]')?.value ?? null,
            project: ${flatText(NEW_RUN_FIELD)},
            text: ${flatText(NEW_RUN)},
        })`);
        const runsAfter = await channelRunCount(h, ctx.channelId);
        await h.shot("cdp-shots/palette-goal-window.png");
        rec(
            "4. Orchestrate opens the New run window with the goal, the project and the orchestrator shape filled, and starts nothing",
            (onOrch?.selected ?? "").startsWith("Orchestrate") &&
                windowOpen &&
                paletteGone &&
                filled.palette === false &&
                filled.goal === goal &&
                filled.project.startsWith(PALETTE_GOAL_PROJECT) &&
                filled.text.includes(`orchestrator × `) &&
                runsAfter === runsBefore,
            JSON.stringify({ selected: onOrch?.selected, windowOpen, paletteGone, ...filled, runsBefore, runsAfter })
        );
        return steps;
    },
    async teardown(h, ctx) {
        await h.ev(PEEKS_ESC).catch(() => {});
        await teardownFixtureRun(h, ctx, "palette-goal", {
            what: "delete the project",
            fn: () => (ctx.project ? h.rpc("deleteproject", { name: ctx.project }) : null),
        });
    },
};

const NEW_RUN_CANCEL = `${NEW_RUN}?.querySelector('[data-new-run-cancel]')?.click()`;
// a fresh store (final-verify's) has no harness preference, so New run has no lead and Start run refuses. Left set:
// the server takes runtime and model only as a non-empty pair, so it cannot be cleared again, and a store that already
// had one is never touched
const FALLBACK_ROUTE = { "harness:preferredruntime": "claude", "harness:preferredmodel": "" };
async function ensurePreferredRoute(h) {
    const settings = (await h.rpc("getfullconfig", null))?.settings ?? {};
    if (!settings["harness:preferredruntime"]) await h.rpc("setconfig", FALLBACK_ROUTE);
}

// --- new-run-design: the Approved design start and Design first (docs/superpowers/specs/2026-10-27-lead-plans-from-approved-design-design.md)
// The prefill is set through the app's own newRunPrefillAtom, as a brainstorm's Approve and a canvas's Build this… set
// it, with an onStarted so the window stays put after a launch. RpcApi.CreateRunCommand is replaced in the page with a
// recorder that returns a stand-in run, so Start run sends its payload and no lead starts; teardown restores it.
const NEW_RUN_DESIGN_PROJECT = "verify-new-run-design";
const NEW_RUN_DESIGN_GOAL = "Build verify new-run-design.";
const NEW_RUN_DESIGN_EDITED = "Build verify new-run-design, renamed in the window.";
const NEW_RUN_DESIGN_FIRST_GOAL = "verify new-run-design: a UI check records this launch; nothing runs";
const NEW_RUN_DESIGN_STATE = "__newRunDesign";
const NEW_RUN_DESIGN_INSTALL = `
    const { RpcApi } = await mod("app/store/wshclientapi.ts");
    const s = (window.${NEW_RUN_DESIGN_STATE} ??= { calls: [], started: [] });
    if (!Object.prototype.hasOwnProperty.call(RpcApi, "CreateRunCommand")) {
        RpcApi.CreateRunCommand = (client, data) => {
            s.calls.push(data);
            return Promise.resolve({ run: { id: "verify-new-run-design-" + s.calls.length } });
        };
    }
    return true;
`;
// the own property shadows the class's method, so deleting it puts the app's back
const NEW_RUN_DESIGN_RESTORE = `
    const { RpcApi } = await mod("app/store/wshclientapi.ts");
    if (Object.prototype.hasOwnProperty.call(RpcApi, "CreateRunCommand")) delete RpcApi.CreateRunCommand;
    delete window.${NEW_RUN_DESIGN_STATE};
    return true;
`;
const newRunDesignPrefill = (prefill) => `
    const [{ globalStore }, { newRunPrefillAtom }] = await Promise.all([
        mod("app/store/jotaiStore.ts"),
        mod("app/view/jarvis/newruncontrol.tsx"),
    ]);
    const s = window.${NEW_RUN_DESIGN_STATE};
    globalStore.set(newRunPrefillAtom, { ...${JSON.stringify(prefill)}, onStarted: (id) => s.started.push(id) });
    document.querySelector('[data-new-run]')?.click();
    return true;
`;
const NEW_RUN_DESIGN_CALLS = `(window.${NEW_RUN_DESIGN_STATE}?.calls ?? [])`;
const NEW_RUN_DESIGN_FACE = `(() => {
    const d = ${NEW_RUN};
    if (!d) return null;
    const flat = (el) => (el?.textContent ?? '').replace(/\\s+/g, ' ').trim();
    const group = (label) => {
        const g = d.querySelector('[role="group"][aria-label="' + label + '"]');
        if (!g) return null;
        const buttons = [...g.querySelectorAll('button')];
        return { options: buttons.map(flat), pressed: buttons.filter((b) => b.getAttribute('aria-pressed') === 'true').map(flat) };
    };
    const design = d.querySelector('[data-new-run-design]');
    const goal = d.querySelector('textarea[aria-label="Goal"]');
    const start = d.querySelector('[data-new-run-start]');
    return {
        start: group('Start from'),
        designFirst: group('Design first'),
        approvals: group('Approvals'),
        design: design
            ? {
                  spec: flat(design.querySelector('[data-new-run-design-spec]')) || null,
                  prototype: flat(design.querySelector('[data-new-run-design-prototype]')) || null,
                  controls: design.querySelectorAll('input, textarea, button, [contenteditable="true"]').length,
              }
            : null,
        goal: goal ? { value: goal.value, editable: !goal.readOnly && !goal.disabled } : null,
        startDisabled: start?.disabled ?? null,
        footer: flat(d.querySelector('[data-new-run-footer]')),
    };
})()`;
const setGoalExpr = (value) => `(() => {
    const el = ${NEW_RUN}?.querySelector('textarea[aria-label="Goal"]');
    if (!el) return false;
    Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value').set.call(el, ${JSON.stringify(value)});
    el.dispatchEvent(new Event('input', { bubbles: true }));
    return true;
})()`;

// Opens the window from a prefill and waits for its goal and the project's profile.
async function openNewRunDesign(h, prefill) {
    await lookEval(h, newRunDesignPrefill(prefill));
    const opened = await polishWaitFor(
        h,
        `${NEW_RUN}?.querySelector('textarea[aria-label="Goal"]')?.value === ${JSON.stringify(prefill.goal)}`,
        5000
    );
    // the project's profile is read after the window draws, and hydration must not undo the prefill's start
    await polishNap(1500);
    return opened ? h.ev(NEW_RUN_DESIGN_FACE) : null;
}

// Presses Start run and waits for the recorder to hear the launch and the window to close. The launch first resolves
// the lead route against the route catalog, whose first listing can take tens of seconds (pi's has taken 17s to fail).
const NEW_RUN_DESIGN_LAUNCH_MS = 60000;
async function startNewRunDesign(h) {
    const before = await h.ev(`${NEW_RUN_DESIGN_CALLS}.length`);
    await h.ev(`${NEW_RUN_START}?.click()`);
    const sent = await polishWaitFor(h, `${NEW_RUN_DESIGN_CALLS}.length > ${before}`, NEW_RUN_DESIGN_LAUNCH_MS);
    const closed = await polishWaitFor(h, `!${NEW_RUN}`, 5000);
    return { sent, closed, payload: sent ? await h.ev(`${NEW_RUN_DESIGN_CALLS}.at(-1)`) : null };
}

export const newRunDesign = {
    name: "new-run-design",
    surface: "jarvis",
    async arrange(h) {
        const cwd = mkdtempSync(join(tmpdir(), "verify-new-run-design-"));
        const ctx = {
            cwd,
            spec: join(cwd, "docs", "superpowers", "specs", "2026-10-27-verify-design.md"),
            prototype: join(cwd, ".superpowers", "design", "verify", "project", "Main.dc.html"),
        };
        try {
            await h.rpc("createproject", { name: NEW_RUN_DESIGN_PROJECT, path: cwd });
            ctx.project = NEW_RUN_DESIGN_PROJECT;
            await waitForProjectInConfig(h, NEW_RUN_DESIGN_PROJECT);
            // the project's own channel, so a launch resolves it rather than minting one
            const ch = await h.rpc("createchannel", { name: NEW_RUN_DESIGN_PROJECT, projectpath: cwd });
            ctx.channelId = ch.oid;
            await ensurePreferredRoute(h);
            // a launch writes the recent-projects list; put the developer's own back in teardown
            ctx.prevRecent = await h.ev(`localStorage.getItem(${JSON.stringify(RECENT_PROJECTS_KEY)})`);
            await polishReload(h);
            ctx.installed = await lookEval(h, NEW_RUN_DESIGN_INSTALL);
        } catch (e) {
            ctx.arrangeError = String(e?.message ?? e);
        }
        return ctx;
    },
    async assert(h, ctx) {
        const steps = [];
        const rec = (step, ok, detail) => steps.push({ step, ok, detail });
        if (ctx.arrangeError != null || ctx.installed !== true) {
            rec("0. the project, its channel and the CreateRun recorder were made", false, ctx.arrangeError ?? "no recorder");
            return steps;
        }
        await h.cdp("Emulation.setDeviceMetricsOverride", MODELS_VIEWPORT);
        const design = { projectName: NEW_RUN_DESIGN_PROJECT, goal: NEW_RUN_DESIGN_GOAL, shape: "orchestrator", spec: ctx.spec, prototype: ctx.prototype };

        const opened = await openNewRunDesign(h, design);
        await h.shot("cdp-shots/new-run-design-1-approved-design.png");
        rec(
            "1. a prefill with a spec and a prototype opens New run on the Approved design start",
            opened?.start != null &&
                opened.start.options.join("|") === "Approved design|Goal|Plan file" &&
                opened.start.pressed.join("|") === "Approved design",
            JSON.stringify(opened)
        );
        if (opened == null) return steps;

        await h.ev(setGoalExpr(NEW_RUN_DESIGN_EDITED));
        await polishNap(200);
        const edited = await h.ev(NEW_RUN_DESIGN_FACE);
        rec(
            "2. the spec and prototype show read-only and the goal is editable",
            opened.design != null &&
                opened.design.spec === `Spec · ${ctx.spec}` &&
                opened.design.prototype === `Prototype · ${ctx.prototype}` &&
                opened.design.controls === 0 &&
                opened.designFirst == null &&
                edited?.goal?.editable === true &&
                edited.goal.value === NEW_RUN_DESIGN_EDITED,
            JSON.stringify({ design: opened.design, designFirst: opened.designFirst, goal: edited?.goal })
        );

        const launched = await startNewRunDesign(h);
        const p = launched.payload;
        rec(
            "3. Start run sends spec and prototype as fields and the goal without the spec path",
            launched.sent &&
                launched.closed &&
                p?.mode === "orchestrator" &&
                p.spec === ctx.spec &&
                p.prototype === ctx.prototype &&
                p.goal === NEW_RUN_DESIGN_EDITED &&
                !p.goal.includes(ctx.spec) &&
                p.designfirst === undefined,
            JSON.stringify(launched)
        );

        const plain = { projectName: NEW_RUN_DESIGN_PROJECT, goal: NEW_RUN_DESIGN_FIRST_GOAL, shape: "orchestrator" };
        const onGoal = await openNewRunDesign(h, plain);
        await h.ev(clickByText(`${NEW_RUN}?.querySelector('[role="group"][aria-label="Approvals"]')`, "button", "Ask me"));
        await h.ev(clickByText(`${NEW_RUN}?.querySelector('[role="group"][aria-label="Design first"]')`, "button", "Brainstorm"));
        await polishNap(200);
        const brainstorm = await h.ev(NEW_RUN_DESIGN_FACE);
        await h.shot("cdp-shots/new-run-design-2-design-first.png");
        const firstLaunch = brainstorm?.startDisabled === false ? await startNewRunDesign(h) : { why: "Start run is disabled" };
        const fp = firstLaunch.payload;
        rec(
            "4. the Goal start shows Design first; Brainstorm sends designfirst brainstorm",
            onGoal?.start?.pressed.join("|") === "Goal" &&
                onGoal.designFirst?.options.join("|") === "Off|Brainstorm|Mock up" &&
                onGoal.designFirst.pressed.join("|") === "Off" &&
                brainstorm?.designFirst?.pressed.join("|") === "Brainstorm" &&
                firstLaunch.sent === true &&
                fp?.mode === "orchestrator" &&
                fp.designfirst === "brainstorm" &&
                fp.goal === NEW_RUN_DESIGN_FIRST_GOAL &&
                fp.spec === undefined &&
                fp.prototype === undefined,
            JSON.stringify({ onGoal: onGoal && { start: onGoal.start, designFirst: onGoal.designFirst }, brainstorm: brainstorm?.designFirst, firstLaunch })
        );

        const noDesign = await openNewRunDesign(h, plain);
        await h.ev(clickByText(`${NEW_RUN}?.querySelector('[role="group"][aria-label="Design first"]')`, "button", "Brainstorm"));
        await h.ev(clickByText(`${NEW_RUN}?.querySelector('[role="group"][aria-label="Approvals"]')`, "button", "Autonomous"));
        await polishNap(200);
        const blocked = await h.ev(NEW_RUN_DESIGN_FACE);
        await h.shot("cdp-shots/new-run-design-3-autonomous-blocked.png");
        const callsBefore = await h.ev(`${NEW_RUN_DESIGN_CALLS}.length`);
        await h.ev(`${NEW_RUN_START}?.click()`);
        await polishNap(800);
        const callsAfter = await h.ev(`${NEW_RUN_DESIGN_CALLS}.length`);
        rec(
            "5. with Approvals autonomous, Design first blocks the launch with its reason",
            blocked?.approvals?.pressed.join("|") === "Autonomous" &&
                blocked.designFirst?.pressed.join("|") === "Brainstorm" &&
                blocked.startDisabled === true &&
                blocked.footer.includes("Design first needs Ask me approvals") &&
                callsAfter === callsBefore,
            JSON.stringify({ approvals: blocked?.approvals, designFirst: blocked?.designFirst, startDisabled: blocked?.startDisabled, footer: blocked?.footer, callsBefore, callsAfter })
        );

        rec(
            "6. a prefill with no design offers only Goal and Plan file",
            noDesign?.start?.options.join("|") === "Goal|Plan file" && noDesign.design == null,
            JSON.stringify({ start: noDesign?.start, design: noDesign?.design })
        );
        await h.ev(NEW_RUN_CANCEL);
        await polishWaitFor(h, `!${NEW_RUN}`, 3000);
        return steps;
    },
    async teardown(h, ctx) {
        await h.ev(NEW_RUN_CANCEL).catch(() => {});
        await lookEval(h, NEW_RUN_DESIGN_RESTORE).catch((e) =>
            console.error(`new-run-design teardown: restore CreateRunCommand failed: ${e?.message ?? e}`)
        );
        if (ctx.prevRecent !== undefined) {
            const key = JSON.stringify(RECENT_PROJECTS_KEY);
            await h
                .ev(
                    ctx.prevRecent === null
                        ? `localStorage.removeItem(${key})`
                        : `localStorage.setItem(${key}, ${JSON.stringify(ctx.prevRecent)})`
                )
                .catch(() => {});
        }
        await teardownFixtureRun(h, ctx, "new-run-design", {
            what: "delete the project",
            fn: () => (ctx.project ? h.rpc("deleteproject", { name: ctx.project }) : null),
        });
    },
};

// --- palette-notes: the Notes scope of Ctrl+P (docs/superpowers/plans/2026-10-08-user-notes-palette.md)
// The vault may already hold notes, some of today's: rows are found by the run's stamp, and arrange adds its own
// last so they lead the list. A note opens as a tab in the selected agent's pane, so arrange also selects a fixture
// claude agent in the Rendered view (as note-tab does); the last step flips it to Terminal, where New note is refused.
const NOTES_STATE = `(() => {
    const d = ${PALETTE};
    if (!d) return null;
    const flat = (el) => (el?.textContent ?? '').replace(/\\s+/g, ' ').trim();
    const rows = [...d.querySelectorAll('[data-note-row]')].map((b) => ({
        id: b.dataset.noteRow,
        text: flat(b),
        selected: b.getAttribute('aria-selected') === 'true',
        hit: [...b.querySelectorAll('span.font-semibold')].map((s) => s.textContent).join(''),
    }));
    const pane = d.querySelector('[data-note-preview]');
    const arm = d.querySelector('[data-palette-arm]');
    const alert = d.querySelector('[role="alert"]');
    const fresh = d.querySelector('[data-note-new]');
    return {
        newRow: fresh
            ? {
                  text: flat(fresh),
                  selected: fresh.getAttribute('aria-selected') === 'true',
                  last: [...d.querySelectorAll('[role="option"]')].pop() === fresh,
              }
            : null,
        token: d.querySelector('[data-palette-token]') ? flat(d.querySelector('[data-palette-token]')) : null,
        query: d.querySelector('input[data-palette-input]')?.value ?? null,
        split: !!d.querySelector('[data-palette-notes]'),
        rows,
        selected: rows.find((r) => r.selected)?.id ?? null,
        preview: pane
            ? {
                  text: flat(pane),
                  steps: [...pane.querySelectorAll('ol > li')].map(flat),
                  code: [...pane.querySelectorAll('[data-code-head]')].map((el) => flat(el.parentElement)),
                  scrollTop: pane.scrollTop,
                  hidden: pane.scrollHeight - pane.clientHeight,
              }
            : null,
        arm: arm ? { key: arm.dataset.paletteArm, text: flat(arm) } : null,
        error: alert ? flat(alert) : null,
        text: (d.innerText ?? '').replace(/\\s+/g, ' ').trim(),
    };
})()`;

async function notesStateWhen(h, ok, ms) {
    let state = null;
    for (let waited = 0; waited <= ms; waited += 250) {
        state = await h.ev(NOTES_STATE).catch(() => null);
        if (state != null && ok(state)) break;
        await polishNap(250);
    }
    return state;
}

// paletteKey's event is not cancelable, so it cannot tell whether the palette took the key
const NOTES_DEL_TAKEN = `(() => {
    const el = ${PALETTE_INPUT};
    if (!el) return null;
    return !el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Delete', code: 'Delete', bubbles: true, cancelable: true }));
})()`;
const notesCaretExpr = (at) => `(() => {
    const el = ${PALETTE_INPUT};
    if (!el) return null;
    const pos = ${at === "end" ? "el.value.length" : at};
    el.setSelectionRange(pos, pos);
    return el.selectionStart;
})()`;
const NOTES_LONG_PARAGRAPHS = 120;
// the fixture agent's pane: its note tabs, and the one it shows
const notesPane = (h, aId) =>
    agentPage(
        h,
        `const W = await mod("app/view/agents/workspacestore.ts");
        const model = agentsModel();
        const ws = globalStore.get(W.workspaceAtom(${JSON.stringify(aId)}));
        const ref = ws.active?.startsWith("note:") ? ws.active.slice(5) : null;
        const body = ref == null ? null : document.querySelector('[data-note-tab="' + ref + '"]');
        return {
            surface: globalStore.get(model.surfaceAtom),
            focus: globalStore.get(model.focusIdAtom),
            notes: ws.tabs.filter((t) => t.kind === "note").map((t) => t.ref),
            active: ws.active,
            label: document.querySelector('[data-workspace-tab="' + ws.active + '"] [role="tab"]')?.getAttribute("aria-label") ?? null,
            mode: body?.getAttribute("data-note-mode") ?? null,
            palette: !!${PALETTE_INPUT},
        };`
    );

export const paletteNotes = {
    name: "palette-notes",
    surface: "jarvis",
    async arrange(h) {
        const stamp = `palnotes${Date.now().toString(36)}`;
        // newest first, as the list shows them: arrange adds them in reverse
        const fixtures = {
            markdown: {
                title: `verify ${stamp} markdown zebra`,
                body: `Steps of ${stamp}:\n\n1. first step alpha\n2. second step beta\n\n\`\`\`sh\necho fenced-${stamp}\n\`\`\``,
            },
            quokka: { title: `verify ${stamp} quokka`, body: `the quokka body of ${stamp}` },
            narwhal: { title: `verify ${stamp} narwhal`, body: `the narwhal body of ${stamp}` },
            long: {
                title: `verify ${stamp} long walrus`,
                body: Array.from({ length: NOTES_LONG_PARAGRAPHS }, (_, i) => `paragraph ${i + 1} of the long note`).join("\n\n"),
            },
        };
        const ctx = { stamp, fixtures, ids: {}, tabIds: [], dir: mkdtempSync(join(tmpdir(), "verify-palette-notes-")) };
        // a throw past this point still returns ctx, so teardown removes whatever was already made
        try {
            ctx.vault = await vaultRoot(h);
            const remote = vaultRemote(ctx.vault);
            if (remote) throw new Error(`the vault ${ctx.vault} has a git remote (${remote}): not writing fixture notes into it`);
            for (const name of ["long", "narwhal", "quokka", "markdown"]) {
                ctx.ids[name] = (await h.rpc("noteadd", fixtures[name])).id;
                // a file time of its own, so the order by modified time is the order added
                await polishNap(50);
            }
            await polishReload(h);
            // the selected agent a note opens beside: a claude agent with a transcript, in the Rendered view
            const transcript = writeTranscript(join(ctx.dir, "transcripts"), `palette-notes-${stamp}`, [
                userText("open the checklist beside me"),
                assistantText("It is in the notes."),
            ]);
            await h.goto("agent");
            await pinDefaultView(h, "rendered");
            const a = await makeTab(h, ctx, { label: `palette-notes-${stamp}`, blockMeta: { view: "term", controller: null } });
            ctx.aId = a.tabId;
            await setRoster(h, [
                {
                    id: a.tabId,
                    name: "claude",
                    project: "waveterm",
                    task: "palette notes fixture",
                    state: "idle",
                    agent: "claude",
                    model: "claude-opus-5-5",
                    blockId: a.blockId,
                    transcriptPath: transcript,
                },
            ]);
            await focusAgent(h, ctx.aId);
            if (!(await polishWaitFor(h, `document.querySelector("[data-rendered-view]") != null`, 10000))) {
                throw new Error("the fixture agent's Rendered view never drew");
            }
        } catch (e) {
            ctx.arrangeError = String(e?.message ?? e);
        }
        return ctx;
    },
    async assert(h, ctx) {
        const steps = [];
        const rec = (step, ok, detail) => steps.push({ step, ok: !!ok, detail });
        if (ctx.arrangeError != null) {
            rec("0. four notes were added", false, ctx.arrangeError);
            return steps;
        }
        const { stamp, fixtures, ids } = ctx;
        const stamped = (s) => (s?.rows ?? []).filter((r) => r.text.includes(stamp)).map((r) => r.id);
        const exists = async (id) => ((await h.rpc("notelist", null)) ?? []).some((n) => n.id === id);
        const key = (k, mods) => h.ev(paletteKey(k, mods));
        const type = (text) => h.ev(setInputExpr(PALETTE_INPUT, text));
        const CTRL = { ctrlKey: true };
        const selectedIs = (id) => (s) => s.split && s.selected === id;
        const brief = (s) => JSON.stringify({ token: s?.token, query: s?.query, split: s?.split, selected: s?.selected, rows: stamped(s), arm: s?.arm, error: s?.error });

        await h.cdp("Emulation.setDeviceMetricsOverride", MODELS_VIEWPORT);
        await h.goto("jarvis");
        if (!(await openPalette(h))) {
            rec("0. Ctrl+P opens the palette", false, "the palette never opened");
            return steps;
        }

        await h.ev(`${PALETTE}?.querySelector('[data-palette-scope="notes"]')?.click()`);
        const order = [ids.markdown, ids.quokka, ids.narwhal, ids.long];
        const list = await notesStateWhen(h, (s) => s.split && stamped(s).length === 4, 8000);
        await h.shot("cdp-shots/palette-notes-list.png");
        rec(
            "1. the Notes scope lists the notes beside a preview",
            list?.token === "Notes" && list.split && stamped(list).join() === order.join() && list.selected === ids.markdown,
            `want ${order.join()} with the first selected: ${brief(list)}`
        );

        rec(
            "2. the preview renders the selected note's markdown",
            list?.preview != null &&
                list.preview.steps.join("|") === "first step alpha|second step beta" &&
                list.preview.code.some((c) => c.includes(`echo fenced-${stamp}`)) &&
                !list.preview.text.includes("```"),
            JSON.stringify(list?.preview)
        );

        await key("ArrowDown");
        const second = await notesStateWhen(h, selectedIs(ids.quokka), 3000);
        rec(
            "3. ↓ moves the preview to the next note",
            second?.selected === ids.quokka && second.preview?.text === fixtures.quokka.body,
            JSON.stringify({ selected: second?.selected, preview: second?.preview?.text })
        );

        await type(`${stamp} quokka`);
        const filtered = await notesStateWhen(h, (s) => s.split && s.rows.length === 1, 3000);
        rec(
            "4. typing filters by title",
            filtered?.rows.length === 1 && filtered.rows[0].id === ids.quokka && filtered.rows[0].hit.includes("quokka"),
            JSON.stringify(filtered?.rows)
        );

        // each open starts fresh on All
        await openPalette(h);
        await type("no:");
        const prefixed = await notesStateWhen(h, (s) => s.token === "Notes", 3000);
        rec("5. no: from All narrows to Notes", prefixed?.token === "Notes" && prefixed.query === "", brief(prefixed));

        await openPalette(h);
        await type(`${stamp} narwhal`);
        const inAll = await paletteStateWhen(h, (s) => s.groups.some((g) => g.label === "Notes"), 5000);
        const notesGroup = inAll?.groups.find((g) => g.label === "Notes");
        const foundInAll =
            inAll?.token == null && notesGroup?.rows.some((r) => r.includes(fixtures.narwhal.title)) && (inAll.selected ?? "").includes(fixtures.narwhal.title);
        await key("Enter");
        const shown = await notesStateWhen(h, selectedIs(ids.narwhal), 3000);
        rec(
            "6. a note is found from All and Enter shows it in Notes",
            foundInAll && shown?.token === "Notes" && shown.selected === ids.narwhal && shown.preview?.text === fixtures.narwhal.body,
            `in All: ${JSON.stringify({ selected: inAll?.selected, groups: inAll?.groups })} then ${brief(shown)}`
        );

        // the whole list again, on the narwhal note: a neighbour on each side
        await type("");
        await notesStateWhen(h, (s) => s.split && stamped(s).length === 4, 3000);
        await key("ArrowDown");
        await key("ArrowDown");
        await notesStateWhen(h, selectedIs(ids.narwhal), 3000);
        await key("Delete");
        const armed = await notesStateWhen(h, (s) => s.arm != null, 3000);
        const armedExists = await exists(ids.narwhal);
        await key("ArrowDown");
        const disarmed = await notesStateWhen(h, (s) => s.arm == null && s.selected === ids.long, 3000);
        const disarmedExists = await exists(ids.narwhal);
        rec(
            "7. one del arms, another key disarms",
            armed?.arm?.key === "del" &&
                armed.arm.text.includes(`del again deletes “${fixtures.narwhal.title}”`) &&
                armedExists &&
                disarmed?.arm == null &&
                disarmed?.selected === ids.long &&
                disarmedExists,
            JSON.stringify({ armed: armed?.arm, armedExists, after: disarmed?.arm, selected: disarmed?.selected, disarmedExists })
        );

        await key("ArrowUp");
        await notesStateWhen(h, selectedIs(ids.narwhal), 3000);
        await key("Delete");
        await notesStateWhen(h, (s) => s.arm != null, 3000);
        await key("Delete");
        const deleted = await notesStateWhen(h, (s) => !stamped(s).includes(ids.narwhal), 5000);
        await h.shot("cdp-shots/palette-notes-deleted.png");
        const deletedExists = await exists(ids.narwhal);
        rec(
            "8. del twice deletes the note",
            deleted != null && stamped(deleted).join() === [ids.markdown, ids.quokka, ids.long].join() && deleted.selected === ids.long && !deletedExists,
            `still listed by RPC=${deletedExists} ${brief(deleted)}`
        );

        const top = await notesStateWhen(h, (s) => s.selected === ids.long && s.preview?.hidden > 0, 3000);
        await key("PageDown");
        const down = await notesStateWhen(h, (s) => s.preview?.scrollTop > 0, 3000);
        await key("PageUp");
        const up = await notesStateWhen(h, (s) => s.preview?.scrollTop === 0, 3000);
        rec(
            "9. PageDown and PageUp scroll a long note's preview",
            top?.preview?.scrollTop === 0 &&
                top.preview.hidden > 0 &&
                down?.preview?.scrollTop > 0 &&
                down.selected === ids.long &&
                up?.preview?.scrollTop === 0 &&
                up.selected === ids.long,
            JSON.stringify({
                hidden: top?.preview?.hidden,
                scroll: [top?.preview?.scrollTop, down?.preview?.scrollTop, up?.preview?.scrollTop],
                selected: [top?.selected, down?.selected, up?.selected],
            })
        );

        await type(stamp);
        await notesStateWhen(h, (s) => s.split && s.rows.length === 3 && s.selected != null, 3000);
        const caret = await h.ev(notesCaretExpr(0));
        const takenMid = await h.ev(NOTES_DEL_TAKEN);
        const mid = await h.ev(NOTES_STATE);
        const midExists = mid?.selected != null && (await exists(mid.selected));
        // the same key with the caret at the end is taken, so a false above is the caret's doing
        await h.ev(notesCaretExpr("end"));
        const takenEnd = await h.ev(NOTES_DEL_TAKEN);
        const endArmed = await notesStateWhen(h, (s) => s.arm != null, 3000);
        await key("Shift");
        await notesStateWhen(h, (s) => s.arm == null, 3000);
        rec(
            "10. del with the caret mid-query edits the text and arms nothing",
            caret === 0 && takenMid === false && mid?.arm == null && mid?.query === stamp && midExists && takenEnd === true && endArmed?.arm != null,
            JSON.stringify({ caret, takenMid, arm: mid?.arm, query: mid?.query, midExists, takenEnd, endArm: endArmed?.arm })
        );

        await type("");
        await notesStateWhen(h, (s) => s.split && stamped(s).length === 3, 3000);
        await key("ArrowDown");
        const onGone = await notesStateWhen(h, selectedIs(ids.quokka), 3000);
        await h.rpc("notedelete", { id: ids.quokka });
        await key("Delete");
        await notesStateWhen(h, (s) => s.arm != null, 3000);
        await key("Delete");
        const failed = await notesStateWhen(h, (s) => s.error != null && !stamped(s).includes(ids.quokka), 5000);
        rec(
            "11. deleting a note that is already gone says so and reloads the list",
            onGone?.selected === ids.quokka &&
                (failed?.error ?? "").startsWith("Delete failed") &&
                stamped(failed).join() === [ids.markdown, ids.long].join(),
            brief(failed)
        );

        rec(
            "12. the New note row sits last and is not the default",
            list?.selected === ids.markdown &&
                list.newRow?.last === true &&
                list.newRow.text.includes("New note") &&
                !list.newRow.selected &&
                list.text.includes("ctrl ⏎ Opens it to edit"),
            JSON.stringify({ selected: list?.selected, newRow: list?.newRow, text: list?.text.slice(-260) })
        );

        // a fresh open on the Notes scope, narrowed by the query
        const toNotes = async (query, ok) => {
            await openPalette(h);
            await h.ev(`${PALETTE}?.querySelector('[data-palette-scope="notes"]')?.click()`);
            await type(query);
            return notesStateWhen(h, ok, 5000);
        };
        const A = JSON.stringify(ctx.aId);
        const paneBrief = (p) => JSON.stringify(p);

        const onMarkdown = await toNotes(`${stamp} markdown`, selectedIs(ids.markdown));
        await key("ArrowRight");
        const acts = await paletteStateWhen(h, (s) => s.drill != null && s.groups.length > 0, 3000);
        const actRows = acts?.groups.flatMap((g) => g.rows) ?? [];
        rec(
            "13. → on a note lists Open, Edit and Copy as markdown",
            onMarkdown?.selected === ids.markdown &&
                (acts?.drill ?? "").startsWith("Note") &&
                actRows.length === 3 &&
                ["Open", "Edit", "Copy as markdown"].every((label, i) => (actRows[i] ?? "").startsWith(label)),
            JSON.stringify({ selected: onMarkdown?.selected, drill: acts?.drill, groups: acts?.groups })
        );

        await h.ev(notesClipStub(true));
        await type("copy");
        const onCopy = await paletteStateWhen(h, (s) => (s.selected ?? "").startsWith("Copy as markdown"), 3000);
        await key("Enter");
        const refused = await notesStateWhen(h, (s) => s.error != null, 3000);
        rec(
            "14. Copy as markdown that the clipboard refuses says so and keeps the palette open",
            (onCopy?.selected ?? "").startsWith("Copy as markdown") &&
                (refused?.error ?? "").startsWith("Copy as markdown failed") &&
                (await h.ev(`!!${PALETTE_INPUT}`)),
            brief(refused)
        );

        await h.ev(notesClipStub(false));
        await key("Enter");
        const closed = await polishWaitFor(h, `!${PALETTE_INPUT}`, 3000);
        const copied = await h.ev(`window.__notesClip ?? null`);
        const lingering = await h.ev(`[...document.querySelectorAll('[role="alert"]')].map((el) => el.textContent).join(' | ')`);
        await h.ev(NOTES_CLIP_RESTORE);
        const want = `# ${fixtures.markdown.title}\n\n${fixtures.markdown.body}\n`;
        rec(
            "15. Copy as markdown copies the note as its file reads and closes the palette",
            closed && copied?.length === 1 && copied[0] === want && !lingering.includes("failed"),
            JSON.stringify({ closed, copied, want, lingering })
        );

        // from Hub, with the fixture agent selected and in the Rendered view
        const tabIn = (mode) => `document.querySelector('[data-note-tab="${ids.markdown}"][data-note-mode="${mode}"]') != null`;
        await toNotes(`${stamp} markdown`, selectedIs(ids.markdown));
        await key("Enter");
        const opened = await polishWaitFor(h, `!${PALETTE_INPUT} && ${tabIn("read")}`, 10000);
        await polishNap(700);
        const read = await notesPane(h, ctx.aId);
        await h.shot("cdp-shots/palette-notes-open.png");
        rec(
            "16. Enter opens the note's tab beside the selected agent and closes the palette",
            opened &&
                !read.palette &&
                read.surface === "agent" &&
                read.focus === ctx.aId &&
                read.active === `note:${ids.markdown}` &&
                read.mode === "read" &&
                read.label === `Note · ${fixtures.markdown.title}`,
            paneBrief(read)
        );

        await agentPage(h, `const W = await mod("app/view/agents/workspacestore.ts"); W.closeWorkspaceTab(${A}, "note:${ids.markdown}"); return true;`);
        await toNotes(`${stamp} markdown`, selectedIs(ids.markdown));
        await key("Enter", CTRL);
        const editing = await polishWaitFor(h, `!${PALETTE_INPUT} && ${tabIn("edit")}`, 10000);
        const edit = await notesPane(h, ctx.aId);
        rec(
            "17. Ctrl+Enter opens the note's tab in edit mode",
            editing && !edit.palette && edit.active === `note:${ids.markdown}` && edit.mode === "edit" && edit.notes.join() === ids.markdown,
            paneBrief(edit)
        );

        const freshTitle = `zzqx ${stamp} fresh`;
        const noMatch = await toNotes(freshTitle, (s) => s.split && s.rows.length === 0 && s.newRow?.selected === true);
        await key("Enter");
        const fresh = await polishWaitFor(h, `!${PALETTE_INPUT} && document.querySelector('[data-note-tab^="new:"][data-note-mode="edit"]') != null`, 10000);
        await polishNap(700);
        const made = await notesPane(h, ctx.aId);
        await h.shot("cdp-shots/palette-notes-new-tab.png");
        rec(
            "18. Enter on New note with a query opens a Note · <query> tab in edit mode",
            noMatch?.newRow?.selected === true &&
                noMatch.text.includes(`Writes a new note titled “${freshTitle}”`) &&
                fresh &&
                (made.active ?? "").startsWith("note:new:") &&
                made.mode === "edit" &&
                made.label === `Note · ${freshTitle}`,
            `row: ${JSON.stringify(noMatch?.newRow)} pane: ${paneBrief(made)}`
        );

        await agentPage(h, `const R = await mod("app/view/agents/renderedmode.ts"); globalStore.set(R.viewModeAtom(${A}), "terminal"); return true;`);
        const before = (await notesPane(h, ctx.aId)).notes;
        const onNew = await toNotes(`zzqx ${stamp} refused`, (s) => s.split && s.rows.length === 0 && s.newRow?.selected === true);
        await key("Enter");
        const refusedNew = await notesStateWhen(h, (s) => s.error != null, 3000);
        await h.shot("cdp-shots/palette-notes-new-refused.png");
        const after = await notesPane(h, ctx.aId);
        rec(
            "19. in the Terminal view, Enter on New note keeps the palette open and says why in its error line",
            onNew?.newRow?.selected === true &&
                (refusedNew?.error ?? "").includes("Rendered pane") &&
                after.palette &&
                after.notes.join() === before.join(),
            `${brief(refusedNew)} notes before ${before.join()} after ${after.notes.join()}`
        );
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
        await step("restore the clipboard", () => h.ev(NOTES_CLIP_RESTORE));
        await step("close the palette", () => h.ev(PEEKS_ESC));
        if (ctx.aId) {
            const A = JSON.stringify(ctx.aId);
            await step("close the fixture agent's workspace tabs", () =>
                agentPage(
                    h,
                    `const W = await mod("app/view/agents/workspacestore.ts");
                    const M = await mod("app/view/agents/workspacemodel.ts");
                    for (const t of [...globalStore.get(W.workspaceAtom(${A})).tabs]) W.closeWorkspaceTab(${A}, M.tabKey(t));
                    return true;`
                )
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
        await step("remove the temp dir", () => rmSync(ctx.dir, { recursive: true, force: true }));
        if (failed.length > 0) throw new Error(failed.join("; "));
    },
};

// --- palette-review-fixes: the palette half of the 2026-11-05 palette and settings review (F1, F3, F4, F10, F11)
// Engine children reach the palette through the real loadAllRuns: ListChannelRunsCommand is stubbed in the page for the
// fixture channel only, so the merge that drops them is the one the app runs. The teardown's reload removes the stub.
const REVIEW_NARROW_VIEWPORT = { width: 1000, height: 700, deviceScaleFactor: 1, mobile: false };
const REVIEW_ACCENT = "#66d9ef";
// START_DEFS' New run… description in frontend/app/cockpit/palette-commands.ts
const NEW_RUN_META = "goal or plan, workers, models";

// the New run… row's description: its text and whether the row shows all of it
const NEW_RUN_META_FIT = `(() => {
    const row = [...(${PALETTE}?.querySelectorAll('button[data-idx]') ?? [])].find((b) => (b.textContent || '').includes('New run…'));
    const meta = [...(row?.querySelectorAll('span') ?? [])].find((s) => s.textContent === ${JSON.stringify(NEW_RUN_META)});
    return meta ? { text: meta.textContent, scroll: meta.scrollWidth, client: meta.clientWidth } : { row: !!row, meta: false };
})()`;

// the Go to group's overflow line, read off the group whose label is Go to
const GOTO_OVERFLOW = `(() => {
    const list = ${PALETTE}?.querySelector('[role="listbox"][aria-label="Results"]');
    const g = [...(list?.children ?? [])].find((el) => (el.firstElementChild?.textContent || '').trim() === 'Go to');
    if (!g) return null;
    const line = [...g.querySelectorAll('*')].find((el) => el.children.length === 0 && /^\\+\\d+ more/.test((el.textContent || '').trim()));
    return line ? line.textContent.trim() : '';
})()`;

export const paletteReviewFixes = {
    name: "palette-review-fixes",
    surface: "jarvis",
    async arrange(h) {
        const cwd = mkdtempSync(join(tmpdir(), "verify-palette-review-"));
        const stamp = `palrev${Date.now() % 100000}`;
        const ctx = { cwd, stamp };
        try {
            const ch = await h.rpc("createchannel", { name: "verify-palette-review", projectpath: cwd });
            ctx.channelId = ch.oid;
            ctx.theme = await lookEval(h, `
                const S = await mod("app/store/jotaiStore.ts");
                const T = await mod("app/view/agents/themestore.ts");
                return { preset: S.globalStore.get(T.themePresetAtom), overrides: S.globalStore.get(T.themeOverridesAtom) };
            `);
            // the palette lists runs from the boot-primed channel list
            await polishReload(h);
        } catch (e) {
            ctx.arrangeError = String(e?.message ?? e);
        }
        return ctx;
    },
    async assert(h, ctx) {
        const steps = [];
        const rec = (step, ok, detail) => steps.push({ step, ok, detail });
        if (ctx.arrangeError != null) {
            rec("0. a fixture channel was made", false, ctx.arrangeError);
            return steps;
        }
        try {
            await h.cdp("Emulation.setDeviceMetricsOverride", MODELS_VIEWPORT);
            await h.goto("jarvis");
            const s = ctx.stamp;
            const fixture = [
                { id: `${s}-lead`, oid: `${s}-lead`, goal: `${s} ship the lead goal`, status: "done", mode: "orchestrator", phases: [], createdts: 1 },
                { id: `${s}-worker`, oid: `${s}-worker`, goal: `You are the worker for task 1 ${s}`, status: "done", taskid: "1", phases: [], createdts: 2 },
                { id: `${s}-review`, oid: `${s}-review`, goal: `You review task 1 ${s}`, status: "done", taskid: "1", review: true, phases: [], createdts: 3 },
                { id: `${s}-verifier`, oid: `${s}-verifier`, goal: `You are the verifier ${s}`, status: "done", stagerole: "verifier", phases: [], createdts: 4 },
            ];
            await lookEval(h, `
                const { RpcApi } = await mod("app/store/wshclientapi.ts");
                const orig = RpcApi.ListChannelRunsCommand;
                RpcApi.ListChannelRunsCommand = (client, data, opts) =>
                    data?.channelid === ${JSON.stringify(ctx.channelId)}
                        ? Promise.resolve({ runs: ${JSON.stringify(fixture)} })
                        : orig.call(RpcApi, client, data, opts);
            `);

            // 1. F1: All and Runs list the lead run, never the engine's worker, reviewer or verifier
            const opened = await openPalette(h);
            await h.ev(setInputExpr(PALETTE_INPUT, s));
            const all = await paletteStateWhen(h, (st) => st.groups.some((g) => g.rows.some((r) => r.includes(`${s} ship the lead goal`))), 8000);
            const allRows = all?.groups.flatMap((g) => g.rows) ?? [];
            await h.shot("cdp-shots/palette-review-all-runs.png");
            // a prefix narrows only from an empty query (palette-scope.ts typeQuery)
            await h.ev(setInputExpr(PALETTE_INPUT, ""));
            await h.ev(setInputExpr(PALETTE_INPUT, "r:"));
            await paletteStateWhen(h, (st) => st.token === "Runs", 2000);
            await h.ev(setInputExpr(PALETTE_INPUT, s));
            const runs = await paletteStateWhen(h, (st) => st.groups.some((g) => g.rows.some((r) => r.includes(s))), 4000);
            // the Runs group only: a "Start … as a goal" row follows any query and is not a run
            const runRows = runs?.groups.filter((g) => g.label === "Runs").flatMap((g) => g.rows) ?? [];
            const child = (r) => /worker for task|review task|the verifier/.test(r);
            rec(
                "1. All and Runs list the lead run and none of the engine's worker, reviewer or verifier runs",
                opened &&
                    allRows.some((r) => r.includes(`${s} ship the lead goal`)) &&
                    !allRows.some(child) &&
                    runRows.length === 1 &&
                    runRows[0].includes(`${s} ship the lead goal`),
                JSON.stringify({ allRows: allRows.filter((r) => r.includes(s)), runRows })
            );

            // 2. F11 and F10 at 1600: the empty All screen's Go to overflow points at the scope; New run…'s text fits
            await openPalette(h);
            await paletteStateWhen(h, (st) => st.groups.some((g) => g.label === "Go to"), 3000);
            const overflow = await h.ev(GOTO_OVERFLOW);
            const fitWide = await h.ev(NEW_RUN_META_FIT);
            await h.shot("cdp-shots/palette-review-empty-1600.png");
            rec(
                "2. at 1600 the empty All screen ends Go to with '+N more · Go to scope', and New run…'s description shows in full",
                /^\+\d+ more · Go to scope$/.test(overflow ?? "") && fitWide.text === NEW_RUN_META && fitWide.scroll <= fitWide.client,
                JSON.stringify({ overflow, fitWide })
            );

            // 3. F10 at 1000x700
            await h.ev(PEEKS_ESC);
            await h.cdp("Emulation.setDeviceMetricsOverride", REVIEW_NARROW_VIEWPORT);
            await polishNap(400);
            await openPalette(h);
            await paletteStateWhen(h, (st) => st.groups.some((g) => g.label === "Start"), 3000);
            const fitNarrow = await h.ev(NEW_RUN_META_FIT);
            await h.shot("cdp-shots/palette-review-empty-1000.png");
            rec(
                "3. at 1000x700 New run…'s description still shows in full",
                fitNarrow.text === NEW_RUN_META && fitNarrow.scroll <= fitNarrow.client,
                JSON.stringify(fitNarrow)
            );
            await h.ev(PEEKS_ESC);
            await h.cdp("Emulation.setDeviceMetricsOverride", MODELS_VIEWPORT);
            await polishNap(400);

            // 4. F3: typing a command's name in Commands selects that command, ahead of any Resume · verb rows
            await openPalette(h);
            await h.ev(setInputExpr(PALETTE_INPUT, "c:"));
            await paletteStateWhen(h, (st) => st.token === "Commands", 2000);
            await h.ev(setInputExpr(PALETTE_INPUT, "resume brainstorm"));
            const cmds = await paletteStateWhen(h, (st) => st.query === "resume brainstorm" && st.selected != null, 3000);
            await h.shot("cdp-shots/palette-review-commands-resume.png");
            rec(
                "4. Commands with 'resume brainstorm' selects the Resume brainstorm… command and leads with its group",
                (cmds?.selected ?? "").startsWith("Resume brainstorm") && cmds?.groups[0]?.label === "Commands",
                JSON.stringify({ selected: cmds?.selected, groups: cmds?.groups.map((g) => [g.label, g.rows.length]) })
            );

            // 5. F4: a theme picked in the palette keeps an accent override, as Settings' theme grid does
            const target = await lookEval(h, `
                const S = await mod("app/store/jotaiStore.ts");
                const T = await mod("app/view/agents/themestore.ts");
                const { THEMES } = await mod("app/view/agents/themes.ts");
                S.globalStore.set(T.themeOverridesAtom, { accent: ${JSON.stringify(REVIEW_ACCENT)} });
                const cur = S.globalStore.get(T.themePresetAtom);
                return THEMES.find((t) => t.id !== cur)?.name ?? null;
            `);
            await h.ev(setInputExpr(PALETTE_INPUT, "switch theme"));
            await paletteStateWhen(h, (st) => (st.selected ?? "").startsWith("Switch theme"), 3000);
            await h.ev(paletteKey("Enter"));
            // a command drill draws its "Commands › Theme" chip, which carries no data-palette-drill (only an item's
            // actions level does), so PALETTE_STATE's drill stays null here
            await polishWaitFor(h, `!!document.querySelector('[aria-label="Back to all commands"]')`, 3000);
            await h.ev(setInputExpr(PALETTE_INPUT, target ?? ""));
            const drill = await paletteStateWhen(h, (st) => (st.selected ?? "").startsWith(target ?? "\u0000"), 3000);
            await h.shot("cdp-shots/palette-review-theme-drill.png");
            await h.ev(paletteKey("Enter"));
            await polishNap(400);
            const after = await lookEval(h, `
                const S = await mod("app/store/jotaiStore.ts");
                const T = await mod("app/view/agents/themestore.ts");
                const { THEMES } = await mod("app/view/agents/themes.ts");
                const preset = S.globalStore.get(T.themePresetAtom);
                return { preset: THEMES.find((t) => t.id === preset)?.name ?? preset, overrides: S.globalStore.get(T.themeOverridesAtom) };
            `);
            rec(
                "5. picking another theme in the palette's theme drill switches it and keeps the accent override; the footer says so",
                target != null &&
                    /keeping your color overrides/.test(drill?.text ?? "") &&
                    after.preset === target &&
                    after.overrides?.accent === REVIEW_ACCENT,
                JSON.stringify({ target, footer: /keeping your color overrides/.test(drill?.text ?? ""), after })
            );

            // 6. F10 of the 2026-11-06 follow-ups: off the Brief, a failed status change from the palette shows a
            // cockpit error toast. The fixture record joins the real list read and only its status write is refused.
            await h.ev(PEEKS_ESC);
            await h.goto("cockpit");
            const rec6 = { id: `${s}-record`, objective: `${s} palette status record`, ticket: "", status: "active", updated: Date.now() };
            await lookEval(h, `
                const { RpcApi } = await mod("app/store/wshclientapi.ts");
                const list = RpcApi.ListTaskDossiersCommand;
                RpcApi.ListTaskDossiersCommand = async (...a) => {
                    const rtn = await list.apply(RpcApi, a);
                    return { ...rtn, dossiers: [...(rtn?.dossiers ?? []), ${JSON.stringify(rec6)}] };
                };
                const set = RpcApi.SetDossierStatusCommand;
                RpcApi.SetDossierStatusCommand = (client, data, opts) =>
                    data?.dossierid === ${JSON.stringify(rec6.id)}
                        ? Promise.reject(new Error("stubbed status failure"))
                        : set.call(RpcApi, client, data, opts);
            `);
            await openPalette(h);
            await h.ev(setInputExpr(PALETTE_INPUT, rec6.objective));
            const recRow = await paletteStateWhen(h, (st) => (st.selected ?? "").includes(rec6.objective) && st.chip, 8000);
            await h.ev(paletteKey("ArrowRight"));
            await paletteStateWhen(h, (st) => st.drill != null && st.groups.length > 0, 3000);
            await h.ev(setInputExpr(PALETTE_INPUT, "change status"));
            const action = await paletteStateWhen(h, (st) => (st.selected ?? "").startsWith("Change status"), 3000);
            await h.ev(paletteKey("Enter"));
            await paletteStateWhen(h, (st) => st.groups.some((g) => g.rows.some((r) => r.startsWith("paused"))), 3000);
            await h.ev(setInputExpr(PALETTE_INPUT, "paused"));
            const pick = await paletteStateWhen(h, (st) => (st.selected ?? "").startsWith("paused"), 3000);
            await h.ev(paletteKey("Enter"));
            const toastShown = await polishWaitFor(
                h,
                `[...document.querySelectorAll('[data-notification-toast="error"]')].some((t) => /Couldn't set the record's status/.test(t.textContent) && /stubbed status failure/.test(t.textContent))`,
                5000
            );
            await h.shot("cdp-shots/palette-review-status-failure-toast.png");
            const briefToast = await lookEval(h, `
                const S = await mod("app/store/jotaiStore.ts");
                const B = await mod("app/view/jarvis/briefundo.ts");
                return S.globalStore.get(B.briefToastAtom);
            `);
            rec(
                "6. on the cockpit surface, a record status change from the palette whose write fails shows an error toast naming the action and the error, not the Brief's toast",
                toastShown === true && briefToast == null,
                JSON.stringify({
                    record: recRow?.selected,
                    action: action?.selected,
                    pick: pick?.selected,
                    toastShown,
                    briefToast,
                })
            );
        } catch (e) {
            rec("scenario aborted", false, String(e?.message ?? e));
        }
        return steps;
    },
    async teardown(h, ctx) {
        await h.ev(PEEKS_ESC).catch(() => {});
        await h.cdp("Emulation.clearDeviceMetricsOverride").catch(() => {});
        const restore =
            ctx.theme == null
                ? undefined
                : {
                      what: "restore the theme",
                      fn: () =>
                          lookEval(h, `
                              const S = await mod("app/store/jotaiStore.ts");
                              const T = await mod("app/view/agents/themestore.ts");
                              S.globalStore.set(T.themePresetAtom, ${JSON.stringify(ctx.theme.preset)});
                              S.globalStore.set(T.themeOverridesAtom, ${JSON.stringify(ctx.theme.overrides)});
                          `),
                  };
        await teardownFixtureRun(h, ctx, "palette-review-fixes", restore);
    },
};
