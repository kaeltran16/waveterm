// `search-fields` (W4-9, W4-8, W3-22): Esc in the search field of Hub, Sessions, Diff and Settings empties it, shows
// everything again and leaves the field; `/` focuses the Settings search; Esc leaves Settings and Setup for the
// surface the user came from by key or rail, and an open picker on Settings keeps it. Hub runs on the "hub" briefing fixture, Sessions on page fixtures, Diff on a
// throwaway repo. Keys are dispatched as keydown events from page JS: CDP key events often never reach the WebView.

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fixtureSession, installSessions, restoreSessions } from "./sessions-page-fixtures.mjs";
import { git, lookEval, polishWaitFor, setInputExpr } from "./scenarios-shared.mjs";

const NAME = "search-fields";
const PROJECT = "verify-search-fields";
const NO_MATCH = "zzqx-nothing";
const SUBJECTS = ["alpha change", "beta change", "gamma change"];
const LOAD_WAIT_MS = 10_000;
// a filtered history is a git read, seconds long on a busy machine; two of these stay inside one CDP call's 30 s
const FILTER_WAIT_MS = 12_000;
const SETTLE_MS = 500;
const SETTLE_TRIES = 12;
const SESSION_TASKS = ["Fixture one", "Fixture two", "Fixture three"];

const PAGE = `
    const { globalStore } = await mod("app/store/jotaiStore.ts");
    const model = (await mod("app/store/wshrpcutil.ts")).DefaultRouter.routeMap.get("cockpit")?.model;
`;
const page = (h, body) => lookEval(h, `${PAGE} ${body}`);

// types value into the field, then presses Escape in it: what the list it filters and the field read at each point.
// `matches` is the filtered count to wait for, on a list that empties while it reloads
const typeThenEscape = (h, { field, list, value, matches }) =>
    page(
        h,
        `
        const input = () => document.querySelector(${JSON.stringify(field)});
        const count = () => document.querySelectorAll(${JSON.stringify(list)}).length;
        // the list fills over several renders (Hub's fixture lands on top of the live rows): read it once it holds still
        await until(() => input() != null && count() > 0);
        for (let held = 0, tries = 0; tries < ${SETTLE_TRIES} && count() !== held; tries++) {
            held = count();
            await nap(${SETTLE_MS});
        }
        if (input() == null) return { missing: ${JSON.stringify(field)} };
        const before = count();
        input().focus();
        ${setInputExpr("input()", value)};
        await until(() => ${matches == null ? "count() < before" : `count() === ${matches}`}, ${FILTER_WAIT_MS});
        const typed = count();
        input().dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", code: "Escape", bubbles: true, cancelable: true }));
        await until(() => input().value === "" && count() === before && document.activeElement !== input(), ${FILTER_WAIT_MS});
        return { before, typed, after: count(), value: input().value, focused: document.activeElement === input() };
    `
    );

// the surface after a move made from the page's body: keys pressed there, or a rail button clicked
const move = (h, { keys = [], rail }) =>
    page(
        h,
        `
        const from = globalStore.get(model.surfaceAtom);
        document.activeElement?.blur?.();
        if (${JSON.stringify(rail ?? null)}) document.querySelector('nav button[aria-label="' + ${JSON.stringify(rail ?? null)} + '"]')?.click();
        for (const [key, code] of ${JSON.stringify(keys)}) {
            document.body.dispatchEvent(new KeyboardEvent("keydown", { key, code, bubbles: true, cancelable: true }));
        }
        await until(() => globalStore.get(model.surfaceAtom) !== from, 3000);
        return globalStore.get(model.surfaceAtom);
    `
    );

const ESC = { keys: [["Escape", "Escape"]] };
const GO_SETTINGS = { keys: [["g", "KeyG"], [",", "Comma"]] };
const GO_SETUP = { keys: [["g", "KeyG"], [".", "Period"]] };

// from Sessions to a surface, then Escape twice: back to Sessions, then home
const thereAndBack = async (h, go) => {
    await h.goto("sessions");
    return { there: await move(h, go), back: await move(h, ESC), home: await move(h, ESC) };
};
const returned = (r, surface) => r.there === surface && r.back === "sessions" && r.home === "cockpit";

const clearedAndLeft = (r) => r.typed < r.before && r.after === r.before && r.value === "" && r.focused === false;

export const searchFields = {
    name: NAME,
    surface: "jarvis",
    async arrange(h) {
        const dir = mkdtempSync(join(tmpdir(), "verify-search-fields-"));
        const ctx = { dir };
        // a throw past this point still returns ctx, so teardown removes whatever was already made
        try {
            git(dir, "init", "-q", "--initial-branch=main");
            for (const subject of SUBJECTS) {
                git(dir, "commit", "-q", "--allow-empty", "-m", subject);
            }
            await h.rpc("createproject", { name: PROJECT, path: dir });
            await installSessions(
                h,
                SESSION_TASKS.map((task, i) => fixtureSession({ task, lastactivets: Date.now() - (i + 1) * 60_000 }))
            );
        } catch (e) {
            ctx.arrangeError = String(e?.stack ?? e);
        }
        return ctx;
    },
    async assert(h, ctx) {
        const steps = [];
        const rec = (step, ok, detail) => steps.push({ step, ok: !!ok, detail: JSON.stringify(detail) });
        if (ctx.arrangeError) {
            rec("0. arrange", false, ctx.arrangeError);
            return steps;
        }

        await h.goto("jarvis");
        await page(h, `globalStore.set((await mod("app/view/jarvis/briefingstore.ts")).briefingFixtureAtom, "hub");`);
        const hub = await typeThenEscape(h, {
            field: "[data-jarvis-brief-filter]",
            list: "[data-jarvis-brief-row]",
            value: NO_MATCH,
        });
        await h.shot(`cdp-shots/${NAME}-1-hub.png`);
        rec("1. Hub: Esc empties the filter, every row is back and the field is left", clearedAndLeft(hub), hub);

        await h.goto("sessions");
        const sessions = await typeThenEscape(h, {
            field: "[data-sessions-search]",
            list: "[data-session-row]",
            value: NO_MATCH,
        });
        const walk = await page(
            h,
            `
            const from = globalStore.get(model.sessionsSelAtom);
            document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "j", code: "KeyJ", bubbles: true, cancelable: true }));
            await until(() => globalStore.get(model.sessionsSelAtom) !== from, 3000);
            return { from, to: globalStore.get(model.sessionsSelAtom) };
        `
        );
        await h.shot(`cdp-shots/${NAME}-2-sessions.png`);
        rec(
            "2. Sessions: Esc empties the search, every session is back, and j moves the list",
            clearedAndLeft(sessions) && walk.to !== walk.from,
            { sessions, walk }
        );

        await h.goto("files");
        const picker = "[data-files-source-picker]";
        const option = `[data-files-source-option="${PROJECT}"]`;
        // on a fresh store the project reaches the frontend a moment after createproject
        await polishWaitFor(h, `!!document.querySelector('${picker}')`, LOAD_WAIT_MS);
        await h.ev(`document.querySelector('${picker}')?.click()`);
        await polishWaitFor(h, `!!document.querySelector('${option}')`, LOAD_WAIT_MS);
        await h.ev(`document.querySelector('${option}')?.click()`);
        await polishWaitFor(
            h,
            `document.querySelectorAll('[data-history-row]').length === ${SUBJECTS.length}`,
            LOAD_WAIT_MS
        );
        const diff = await typeThenEscape(h, {
            field: "[data-history-filter]",
            list: "[data-history-row]",
            value: "beta",
            matches: 1,
        });
        await h.shot(`cdp-shots/${NAME}-3-diff.png`);
        rec(
            "3. Diff: Esc empties the message filter, every commit is back and the field is left",
            diff.typed === 1 && clearedAndLeft(diff),
            diff
        );

        await h.goto("settings");
        const settings = await typeThenEscape(h, {
            field: "[data-settings-search]",
            list: "[data-section]",
            value: NO_MATCH,
        });
        await h.shot(`cdp-shots/${NAME}-4-settings.png`);
        rec(
            "4. Settings: Esc empties the search, every section is back and the field is left",
            clearedAndLeft(settings),
            settings
        );

        const slash = await page(
            h,
            `
            const input = () => document.querySelector("[data-settings-search]");
            document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "/", code: "Slash", bubbles: true, cancelable: true }));
            await until(() => document.activeElement === input(), 3000);
            const focused = document.activeElement === input();
            input()?.blur();
            return { focused };
        `
        );
        rec("5. Settings: / focuses the search", slash.focused, slash);

        const comma = await thereAndBack(h, GO_SETTINGS);
        await h.shot(`cdp-shots/${NAME}-6-settings-back.png`);
        rec("6. g , then Esc returns to the surface left, and a second Esc goes home", returned(comma, "settings"), comma);

        const period = await thereAndBack(h, GO_SETUP);
        rec("7. g . then Esc returns to the surface left, and a second Esc goes home", returned(period, "setup"), period);

        const rail = await thereAndBack(h, { rail: "Settings" });
        rec("8. a rail click on Settings, then Esc, returns to the surface left", returned(rail, "settings"), rail);

        // the Run section's picker, with focus on one of its rows: no field holds the key there
        await h.goto("sessions");
        await move(h, GO_SETTINGS);
        const picker2 = await page(
            h,
            `
            const sections = (await mod("app/view/agents/settingsmodel.ts")).settingsSections();
            const id = sections.find((s) => s.rows.some((r) => r.id === "run.route"))?.id;
            const trigger = () => document.querySelector('[data-testid="route-picker"]');
            document.querySelector('[data-section="' + id + '"]')?.click();
            await until(() => trigger() != null);
            trigger()?.click();
            await until(() => trigger()?.getAttribute("aria-expanded") === "true");
            const row = document.querySelector('[aria-label="Refresh model catalog"]');
            row?.focus();
            const onRow = document.activeElement === row;
            row?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", code: "Escape", bubbles: true, cancelable: true }));
            await until(() => trigger()?.getAttribute("aria-expanded") === "false", 3000);
            return { onRow, open: trigger()?.getAttribute("aria-expanded"), surface: globalStore.get(model.surfaceAtom) };
        `
        );
        const after = await move(h, ESC);
        rec(
            "9. Settings: Esc with the run route picker open closes it and stays, and the next Esc goes back",
            picker2.onRow && picker2.open === "false" && picker2.surface === "settings" && after === "sessions",
            { picker2, after }
        );
        return steps;
    },
    async teardown(h, ctx) {
        await page(
            h,
            `
            globalStore.set((await mod("app/view/jarvis/briefingstore.ts")).briefingFixtureAtom, null);
            globalStore.set(model.sessionsQueryAtom, "");
            (await mod("app/view/agents/githistorystore.ts")).setHistoryFilter({ text: "" });
        `
        );
        await restoreSessions(h);
        await h.rpc("deleteproject", { name: PROJECT }).catch(() => {});
        rmSync(ctx.dir, { recursive: true, force: true });
        await h.goto("cockpit");
    },
};
