// `search-fields` (W4-9): Esc in the search field of Hub, Sessions, Diff and Settings empties it, shows everything
// again and leaves the field. Hub runs on the "hub" briefing fixture, Sessions on page fixtures, Diff on a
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
        await until(() => input() != null && count() > 0);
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
