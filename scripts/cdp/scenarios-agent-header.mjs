// Agent review scenario `agent-header`: the header's state pill, menu and button titles. The roster is a fixture
// (two claude agents whose block ids are real tabs with no controller, so nothing runs) beside one real plain terminal
// tab. Teardown closes the tabs and restores the roster. Its last step focuses the lead of a held run no engine tick
// dispatches, seeded as the engine leaves it when the lead exits.

import { randomUUID } from "node:crypto";
import {
    agentPage,
    closeTabs,
    focusAgent,
    makeTab,
    offIdleLine,
    pinDefaultView,
    quietUntil,
    restoreDefaultView,
    restoreRoster,
    setRoster,
} from "./agent-page-fixtures.mjs";
import { arrangeHeldRun, fstWriteRun, polishWaitFor, teardownHeldRuns } from "./scenarios-shared.mjs";

const NAME = "agent-header";
const HEADER_WAIT_MS = 5_000;
const QUIET_MIN = 4;
// the pill fades its color over 140ms, so a computed color read mid-fade is not yet the tone
const PILL_FADE_MS = 400;

const HEADER = `document.querySelector("[data-agent-header]")`;
const headerState = `(() => {
    const hd = ${HEADER};
    if (!hd) return null;
    const flat = (el) => (el?.textContent ?? "").replace(/\\s+/g, " ").trim();
    const pill = hd.querySelector("[data-agent-state-pill]");
    const probe = document.createElement("span");
    probe.style.color = "var(--color-warning)";
    document.body.appendChild(probe);
    const warning = getComputedStyle(probe).color;
    probe.remove();
    return {
        text: flat(hd),
        pill: pill ? flat(pill) : null,
        pillWarning: pill != null && getComputedStyle(pill).color === warning,
        closeTitle: hd.querySelector('button[title^="Close"]')?.getAttribute("title") ?? null,
        buttons: [...hd.querySelectorAll("button")].map((b) => [b.title, b.getAttribute("aria-label"), flat(b)].filter(Boolean).join(" / ")),
        fullscreenTitle: hd.querySelector("button[aria-pressed][title*='ullscreen']")?.getAttribute("title") ?? null,
    };
})()`;

const rosterAgent = (id, blockId, name, state) => ({
    id,
    name,
    task: "header fixture",
    state,
    agent: "claude",
    model: "claude-opus-5-5",
    usage: { contextpct: 42, contextmax: 200_000 },
    project: name,
    blockId,
});

const NARROW = { width: 1000, height: 700, deviceScaleFactor: 1, mobile: false };
const WIDE = { width: 1600, height: 950, deviceScaleFactor: 1, mobile: false };
// the title keeps this much before the model and context chips give way (the component's min-w floor)
const TITLE_FLOOR_PX = 96;
// runtime, state, model and context: every chip the fixture agent has
const HEADER_CHIPS = 4;
// the title, then the runtime and state pills each on a line of their own when the column cannot hold both
const MAX_LINES = 3;
const REFUSAL = "agent-header refused this relaunch on the page: the lead's process is still running";
// the working agent's name runs past a wide header, so its title must clip beside the pills rather than push them down
const LONG_NAME = " holds starts when the machine's CPU is spoken for by every other session on the box";

// where the title row's parts sit: the title, each chip after it, the column that clips them, the buttons beside it
const headerFit = `(() => {
    const hd = ${HEADER};
    const row = hd?.querySelector("[data-agent-title-row]");
    const actions = hd?.querySelector("[data-agent-actions]");
    if (!row || !actions) return null;
    const box = (el) => {
        const r = el.getBoundingClientRect();
        return { left: r.left, right: r.right, width: r.width };
    };
    const [title, ...chips] = [...row.children];
    const col = box(row.parentElement);
    const act = box(actions);
    const parts = chips
        .map((el) => ({ text: (el.textContent ?? "").trim(), shown: getComputedStyle(el).display !== "none", ...box(el) }))
        .filter((p) => p.shown);
    return {
        headerWidth: box(hd).width,
        titleWidth: box(title).width,
        titleClipped: title.scrollWidth > title.clientWidth,
        // items on one line share a vertical center; another line sits a whole line lower
        lines: [title, ...chips]
            .filter((el) => getComputedStyle(el).display !== "none")
            .map((el) => { const r = el.getBoundingClientRect(); return (r.top + r.bottom) / 2; })
            .sort((a, b) => a - b)
            .reduce((n, c, i, all) => (i > 0 && c - all[i - 1] > 6 ? n + 1 : n), 1),
        shown: parts.map((p) => p.text),
        outOfColumn: parts.filter((p) => p.right > col.right + 0.5).map((p) => p.text),
        underButtons: parts.filter((p) => p.right > act.left + 0.5).map((p) => p.text),
    };
})()`;

// the labels the header's right-click menu offers, read from the menu atom the host renders
const menuLabels = `(async () => {
    const hd = ${HEADER};
    const { contextMenuAtom, closeContextMenu } = await mod("app/store/contextmenu.ts");
    hd.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 40, clientY: 40 }));
    await until(() => globalStore.get(contextMenuAtom) != null, 2000);
    const items = globalStore.get(contextMenuAtom)?.items ?? [];
    closeContextMenu();
    return items.map((i) => i.label).filter(Boolean);
})()`;

// the pill, the rail's Session line and the way back of the focused agent, the two texts' colors read against the token
const stoppedHeader = `(() => {
    const hd = ${HEADER};
    const flat = (el) => (el?.textContent ?? "").replace(/\\s+/g, " ").trim();
    const probe = document.createElement("span");
    probe.style.color = "var(--color-warning)";
    document.body.appendChild(probe);
    const warning = getComputedStyle(probe).color;
    probe.remove();
    const warns = (el) => el != null && getComputedStyle(el).color === warning;
    const pill = hd?.querySelector("[data-agent-state-pill]");
    const rail = document.querySelector("[data-rail-state]");
    return {
        pill: flat(pill),
        pillWarns: warns(pill),
        rail: flat(rail),
        railWarns: warns(rail),
        wayBack: [...(hd?.querySelectorAll("[data-agent-actions] [data-way-back]") ?? [])].map(flat),
        refusal: flat(hd?.querySelector("[data-way-back-error]")),
    };
})()`;

// the focused agent's standing as its header pill, Session line, header dot and tree dot or run mark show it, with each
// color and whether it pulses; a lead's row has its run's mark where another agent's has a dot
const standingShown = (id) => `(() => {
    const flat = (el) => (el?.textContent ?? "").replace(/\\s+/g, " ").trim();
    const probe = document.createElement("span");
    document.body.appendChild(probe);
    // the accent last: a theme may give working the same color
    const tones = Object.fromEntries(["warning", "muted", "working", "accent"].map((t) => {
        probe.style.color = "var(--color-" + t + ")";
        return [getComputedStyle(probe).color, t];
    }));
    probe.remove();
    const tone = (el, prop) => (el ? (tones[getComputedStyle(el)[prop]] ?? "other") : null);
    const mark = (el, prop) => (el ? { tone: tone(el, prop), pulses: el.classList.contains("pulse-dot") } : null);
    const pill = ${HEADER}?.querySelector("[data-agent-state-pill]");
    const rail = document.querySelector("[data-rail-state]");
    const row = document.querySelector('[data-agent-tree] [data-tree-agent="${id}"]');
    const treeDot = row?.querySelector("[data-status-dot]");
    return {
        pill: flat(pill),
        pillTone: tone(pill, "color"),
        rail: flat(rail),
        dot: mark(${HEADER}?.querySelector("[data-status-dot]"), "backgroundColor"),
        tree: treeDot ? mark(treeDot, "backgroundColor") : mark(row?.querySelector("[data-tree-mark]"), "color"),
    };
})()`;
const reads = (s, word, pillTone, markTone) =>
    s?.pill === word &&
    s.rail === word &&
    s.pillTone === pillTone &&
    [s.dot, s.tree].every((m) => m?.tone === markTone && m.pulses === false);
// the page reads the standing until its colors finish their fade onto the tones, so a read mid-fade is not taken
const settledOn = (id, word, pillTone, markTone) =>
    `(${reads.toString()})(${standingShown(id)}, ${JSON.stringify(word)}, ${JSON.stringify(pillTone)}, ${JSON.stringify(markTone)})`;

// the same standing in the Diff surface's source picker and in the agent's peek
async function pickedStanding(h, id) {
    await h.goto("files");
    await polishWaitFor(h, `document.querySelector("[data-files-source-picker]:not(:disabled)") != null`, HEADER_WAIT_MS);
    const picker = await agentPage(
        h,
        `document.querySelector("[data-files-source-picker]")?.click();
        const row = () => document.querySelector('[data-files-source-agent="${id}"]');
        await until(() => row() != null, ${HEADER_WAIT_MS});
        const out = { word: flat(row()?.querySelector("[data-source-state]")), dot: row()?.querySelector("[data-status-dot]")?.dataset.statusDot ?? null };
        document.querySelector("[data-files-source-picker]")?.click();
        return out;`
    );
    await h.shot("cdp-shots/agent-header-9-picker.png");
    await h.goto("agent");
    const peek = await agentPage(
        h,
        `const { peekTarget } = await mod("app/view/jarvis/openref.ts");
        const { closePeek } = await mod("app/view/jarvis/peekstore.ts");
        const chip = () => document.querySelector("[data-peek-agent-state]");
        await peekTarget(agentsModel(), { kind: "agent", tabId: ${JSON.stringify(id)} });
        await until(() => chip() != null, ${HEADER_WAIT_MS});
        const out = { word: flat(chip()).split(" · ")[0], dot: chip()?.querySelector("[data-status-dot]")?.dataset.statusDot ?? null };
        closePeek();
        return out;`
    );
    return { picker, peek };
}

async function yourTurnStep(h, ctx, rec) {
    const id = ctx.idleId;
    await focusAgent(h, id);
    await offIdleLine(h, [id]);
    await polishWaitFor(h, settledOn(id, "your turn", "warning", "warning"), HEADER_WAIT_MS);
    const turn = await h.ev(standingShown(id));
    await h.shot("cdp-shots/agent-header-9-your-turn.png");
    const picked = await pickedStanding(h, id);
    await agentPage(
        h,
        `const { dismissSession } = await mod("app/view/agents/cockpitsessionstore.ts");
        dismissSession(${JSON.stringify(id)});
        return true;`
    );
    await polishWaitFor(h, settledOn(id, "idle", "muted", "muted"), HEADER_WAIT_MS);
    const dismissed = await h.ev(standingShown(id));
    await h.shot("cdp-shots/agent-header-9-dismissed.png");
    const told = (p) => p?.word === "your turn" && p.dot === "your-turn";
    rec(
        "9. standing: an agent at its prompt reads your turn in the pill, the Session line, the Diff's source picker and its peek, its header and tree dots amber and still; dismissed to the Cockpit's Idle line it reads idle, muted",
        reads(turn, "your turn", "warning", "warning") &&
            told(picked.picker) &&
            told(picked.peek) &&
            reads(dismissed, "idle", "muted", "muted"),
        JSON.stringify({ turn, picked, dismissed })
    );
}

async function stoppedLeadStep(h, ctx, rec) {
    const title = "Move the retry loop out of the fetcher";
    const run = await arrangeHeldRun(h, ctx, { key: "header-stopped", title, tasks: [{ id: "t-1", label: "port the loop" }] });
    const lead = await makeTab(h, ctx, { label: "header-lead", blockMeta: { view: "term", controller: null } });
    await setRoster(h, [{ ...rosterAgent(lead.tabId, lead.blockId, title, "idle"), runId: run.runId }]);
    const leadDown = (down) => fstWriteRun(h, run.runId, ({ leaddown: _, ...r }) => ({ ...r, status: "executing", ...(down ? { leaddown: down } : {}) }));
    // the page's own RpcApi refuses the relaunch, so none reaches the engine
    await agentPage(
        h,
        `const { RpcApi } = await mod("app/store/wshclientapi.ts");
        window.__headerRelaunch = [];
        RpcApi.DagActionCommand = async (_client, data) => {
            window.__headerRelaunch.push(data.action);
            throw new Error(${JSON.stringify(REFUSAL)});
        };
        return true;`
    );
    await focusAgent(h, lead.tabId);
    await polishWaitFor(h, `(${stoppedHeader}).pill === "watching" && (${stoppedHeader}).rail === "watching"`, HEADER_WAIT_MS);
    await agentPage(h, `await nap(${PILL_FADE_MS}); return true;`);
    const before = await h.ev(stoppedHeader);
    const watching = await h.ev(standingShown(lead.tabId));
    await h.shot("cdp-shots/agent-header-8-watching-lead.png");
    await leadDown({ ts: Date.now() - 60_000, state: "exited", reason: "its process is not running" });
    await polishWaitFor(h, `(${stoppedHeader}).wayBack.length === 2`, HEADER_WAIT_MS);
    await agentPage(h, `await nap(${PILL_FADE_MS}); return true;`);
    const down = await h.ev(stoppedHeader);
    await h.shot("cdp-shots/agent-header-8-stopped-lead.png");
    await h.ev(`${HEADER}?.querySelector('[data-way-back="relaunch-lead"]')?.click()`);
    await polishWaitFor(h, `(${stoppedHeader}).refusal !== ""`, HEADER_WAIT_MS);
    await agentPage(h, `await nap(${PILL_FADE_MS}); return true;`);
    const refused = await h.ev(stoppedHeader);
    const sent = await h.ev("window.__headerRelaunch");
    const wide = await h.ev(headerFit);
    await h.shot("cdp-shots/agent-header-9-stopped-refused.png");
    await h.cdp("Emulation.setDeviceMetricsOverride", NARROW);
    await polishWaitFor(h, `${HEADER}?.getBoundingClientRect().width < ${wide?.headerWidth ?? 0}`, HEADER_WAIT_MS);
    const narrow = await h.ev(headerFit);
    await h.shot("cdp-shots/agent-header-10-stopped-narrow.png");
    await h.cdp("Emulation.setDeviceMetricsOverride", WIDE);
    // the list as a poll leaves it while the lead is down, which only the next poll would clear: the lead's return must
    // read past the server's stop, not race the poll
    const listed = await agentPage(
        h,
        `const { attentionAtom, loadAttention } = await mod("app/view/agents/attentionstore.ts");
        await loadAttention();
        return globalStore.get(attentionAtom).some((i) => i.key === ${JSON.stringify(`run-stopped:${run.runId}`)});`
    );
    await leadDown(null);
    await polishWaitFor(h, `(${stoppedHeader}).pill === "watching" && (${stoppedHeader}).wayBack.length === 0`, HEADER_WAIT_MS);
    const after = await h.ev(stoppedHeader);
    const fits = (f) => f != null && f.titleWidth >= TITLE_FLOOR_PX && f.underButtons.length === 0;
    const isWatching = (s) => s.pill === "watching" && s.rail === "watching" && s.wayBack.length === 0;
    rec(
        "8. stopped lead: at its prompt with its run under way the lead reads watching, its dot and its run's mark accent and still; stopped, the pill and the rail's Session line say lead exited in the warning tone, the actions hold Relaunch lead and Cancel run and show why a relaunch was refused, the title keeps its room at either width, and all of it goes when the lead is back",
        isWatching(before) &&
            reads(watching, "watching", "muted", "accent") &&
            down.pill === "lead exited" &&
            down.pillWarns &&
            down.rail === "lead exited" &&
            down.railWarns &&
            down.wayBack.join() === "Relaunch lead,Cancel run" &&
            refused.refusal === REFUSAL &&
            sent.join() === "relaunch-lead" &&
            fits(wide) &&
            fits(narrow) &&
            listed &&
            isWatching(after),
        JSON.stringify({ before, watching, down, refused, sent, wide, narrow, listed, after })
    );
}

export default function (_kit) {
    return [
        {
            name: NAME,
            surface: "agent",
            async arrange(h) {
                const tag = randomUUID().slice(0, 8);
                const ctx = { tabIds: [] };
                await h.goto("agent");
                // the header checks are of the terminal view's header; Rendered moves the model pill into its box
                await pinDefaultView(h, "terminal");
                try {
                    const noController = { view: "term", controller: null };
                    const working = await makeTab(h, ctx, { label: `header-working-${tag}`, blockMeta: noController });
                    const idle = await makeTab(h, ctx, { label: `header-idle-${tag}`, blockMeta: noController });
                    const term = await makeTab(h, ctx, {
                        label: `header-term-${tag}`,
                        // the sidebar lists a tab as a session only once its term block names a cwd
                        blockMeta: { view: "term", "cmd:cwd": "~" },
                        tabMeta: { "session:agent": "terminal" },
                    });
                    Object.assign(ctx, {
                        workingId: working.tabId,
                        workingBlock: working.blockId,
                        idleId: idle.tabId,
                        termId: term.tabId,
                    });
                    await setRoster(h, [
                        rosterAgent(working.tabId, working.blockId, `header-working-${tag}${LONG_NAME}`, "working"),
                        rosterAgent(idle.tabId, idle.blockId, `header-idle-${tag}`, "idle"),
                    ]);
                } catch (e) {
                    ctx.arrangeError = String(e?.message ?? e);
                }
                return ctx;
            },
            async assert(h, ctx) {
                const steps = [];
                const rec = (step, ok, detail) => steps.push({ step, ok, detail });
                if (ctx.arrangeError != null) {
                    rec("arrange the fixture", false, ctx.arrangeError);
                    return steps;
                }

                await focusAgent(h, ctx.termId);
                await polishWaitFor(h, `(${HEADER}?.textContent ?? "").includes("header-term-")`, HEADER_WAIT_MS);
                const term = await h.ev(headerState);
                await h.shot("cdp-shots/agent-header-1-terminal.png");
                rec(
                    "1. a terminal's header has no state pill and its close title reads Close terminal",
                    term != null && term.pill == null && term.closeTitle === "Close terminal",
                    JSON.stringify(term)
                );

                await focusAgent(h, ctx.idleId);
                await polishWaitFor(h, `(${HEADER}?.textContent ?? "").includes("header-idle-")`, HEADER_WAIT_MS);
                const idleMenu = await agentPage(h, `return ${menuLabels};`);
                await h.shot("cdp-shots/agent-header-2-idle.png");
                await focusAgent(h, ctx.workingId);
                await polishWaitFor(h, `(${HEADER}?.textContent ?? "").includes("header-working-")`, HEADER_WAIT_MS);
                const workingMenu = await agentPage(h, `return ${menuLabels};`);
                rec(
                    "2. the idle agent's menu has no Interrupt turn, the working agent's has it",
                    !idleMenu.includes("Interrupt turn") && workingMenu.includes("Interrupt turn"),
                    JSON.stringify({ idleMenu, workingMenu })
                );

                // the working block has no controller, so nothing stamps its last output and makeQuiet would wait its
                // whole cap for a stamp to settle; one stamp now settles at once
                await agentPage(
                    h,
                    `const { getLastOutputAtom } = await mod("app/view/agents/agentcontrollerstore.ts");
                    globalStore.set(getLastOutputAtom(${JSON.stringify(ctx.workingBlock)}), Date.now());
                    return true;`
                );
                const attempts = await quietUntil(h, ctx.workingBlock, QUIET_MIN, () =>
                    polishWaitFor(
                        h,
                        `(${HEADER}?.querySelector("[data-agent-state-pill]")?.textContent ?? "").startsWith("quiet")`,
                        HEADER_WAIT_MS
                    )
                );
                await agentPage(h, `await nap(${PILL_FADE_MS}); return true;`);
                const quiet = await h.ev(headerState);
                await h.shot("cdp-shots/agent-header-3-quiet.png");
                rec(
                    `3. a working agent silent for ${QUIET_MIN} minutes reads quiet ${QUIET_MIN}m in the warning color`,
                    quiet != null && quiet.pill === `quiet ${QUIET_MIN}m` && quiet.pillWarning,
                    JSON.stringify({ ...quiet, attempts })
                );

                const before = quiet?.fullscreenTitle ?? "";
                await h.ev(`${HEADER}?.querySelector("button[aria-pressed][title*='ullscreen']")?.click()`);
                await polishWaitFor(
                    h,
                    `${HEADER}?.querySelector("button[aria-pressed][title*='ullscreen']")?.getAttribute("aria-pressed") === "true"`,
                    HEADER_WAIT_MS
                );
                const after = (await h.ev(headerState))?.fullscreenTitle ?? "";
                await h.shot("cdp-shots/agent-header-4-fullscreen.png");
                rec(
                    "4. the fullscreen button's titles name F11, before and after toggling",
                    before.includes("F11") && after.includes("F11") && before !== after,
                    JSON.stringify({ before, after })
                );

                // the rail and fullscreen are the page's own state: teardown puts the rail back
                await agentPage(
                    h,
                    `const R = await mod("app/view/agents/railstore.ts");
                    if (!("__headerRailPrev" in window)) window.__headerRailPrev = globalStore.get(R.railVisibleAtom);
                    globalStore.set(R.terminalFullscreenAtom, false);
                    globalStore.set(R.railVisibleAtom, true);
                    return true;`
                );
                try {
                    // each resize is waited on as the header's width changing from the last one
                    const wideWidth = await h.ev(`${HEADER}?.getBoundingClientRect().width ?? 0`);
                    await h.cdp("Emulation.setDeviceMetricsOverride", NARROW);
                    await polishWaitFor(h, `${HEADER}?.getBoundingClientRect().width < ${wideWidth}`, HEADER_WAIT_MS);
                    const narrow = await h.ev(headerFit);
                    await h.shot("cdp-shots/agent-header-5-narrow-rail.png");
                    rec(
                        `5. at 1000x700 with the rail open the title keeps ${TITLE_FLOOR_PX}px, only the runtime and state pills show, wrapped under it, and none reaches the buttons`,
                        narrow != null &&
                            narrow.titleWidth >= TITLE_FLOOR_PX &&
                            narrow.lines <= MAX_LINES &&
                            narrow.shown.length === HEADER_CHIPS - 2 &&
                            narrow.outOfColumn.length === 0 &&
                            narrow.underButtons.length === 0,
                        JSON.stringify(narrow)
                    );

                    await h.cdp("Emulation.setDeviceMetricsOverride", WIDE);
                    await polishWaitFor(h, `${HEADER}?.getBoundingClientRect().width > ${narrow?.headerWidth ?? NARROW.width}`, HEADER_WAIT_MS);
                    const wide = await h.ev(headerFit);
                    await h.shot("cdp-shots/agent-header-6-wide-rail.png");
                    rec(
                        "6. at 1600x950 with the rail open the model pill and context readout still show, and a long title clips on the pills' line",
                        wide != null &&
                            wide.lines === 1 &&
                            wide.titleClipped &&
                            wide.shown.includes("claude-opus-5-5") &&
                            wide.shown.length === HEADER_CHIPS &&
                            wide.titleWidth >= TITLE_FLOOR_PX &&
                            wide.underButtons.length === 0,
                        JSON.stringify(wide)
                    );
                    const { buttons } = await h.ev(headerState);
                    rec(
                        "7. a live claude agent's header has its window controls and no phone button",
                        buttons.some((b) => /fullscreen/i.test(b)) && !buttons.some((b) => /phone/i.test(b)),
                        JSON.stringify(buttons)
                    );
                    await yourTurnStep(h, ctx, rec);
                    await stoppedLeadStep(h, ctx, rec);
                } catch (e) {
                    rec("the header at a set width", false, String(e?.message ?? e));
                } finally {
                    await h.cdp("Emulation.clearDeviceMetricsOverride").catch(() => {});
                }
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
                await step("clear the viewport override", () => h.cdp("Emulation.clearDeviceMetricsOverride"));
                await step("restore the default view", () => restoreDefaultView(h));
                await step("put the rail back", () =>
                    agentPage(
                        h,
                        `const { railVisibleAtom } = await mod("app/view/agents/railstore.ts");
                        if ("__headerRailPrev" in window) {
                            globalStore.set(railVisibleAtom, window.__headerRailPrev);
                            delete window.__headerRailPrev;
                        }
                        return true;`
                    )
                );
                await step("leave fullscreen", () =>
                    agentPage(
                        h,
                        `const { terminalFullscreenAtom } = await mod("app/view/agents/railstore.ts");
                        globalStore.set(terminalFullscreenAtom, false);
                        return true;`
                    )
                );
                await step("clear the last-output stamp", () =>
                    agentPage(
                        h,
                        `const { getLastOutputAtom } = await mod("app/view/agents/agentcontrollerstore.ts");
                        globalStore.set(getLastOutputAtom(${JSON.stringify(ctx.workingBlock ?? "")}), undefined);
                        return true;`
                    )
                );
                await step("restore the relaunch", () =>
                    agentPage(h, `const { RpcApi } = await mod("app/store/wshclientapi.ts"); delete RpcApi.DagActionCommand; return true;`)
                );
                await step("end the held run", () => teardownHeldRuns(h, ctx, NAME));
                await step("restore the roster", () => restoreRoster(h));
                await step("close the tabs", () => closeTabs(h, ctx));
                await step("go home", () => h.goto("cockpit"));
            },
        },
    ];
}
