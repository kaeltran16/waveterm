// Sessions fixtures that live in the page, so a scenario writes nothing into ~/.claude/projects.
// fixtureSession / fixtureRun / tailLines are pure (Node, tested beside this file). The install* and stub* helpers
// run in the page through h.ev: they replace RpcApi commands and hold wave objects in the WOS cache, and
// restoreSessions puts every one back.

import { randomUUID } from "node:crypto";
import { waitFor } from "./attach.mjs";
import { APP_MOD } from "./scenarios-shared.mjs";

const FIXTURE_DIR = "C:\\arc-verify-sessions-fixture";

export function fixtureSession(overrides = {}) {
    const id = overrides.id ?? randomUUID();
    const now = Date.now();
    return {
        id,
        runtime: "claude",
        projectpath: "C:\\arc-verify-sessions-fixture\\project",
        projectname: "arc-verify-fixture",
        branch: "main",
        task: "Fixture session",
        model: "claude-opus-4-1",
        tokenstotal: 1200,
        lastactivets: now - 60_000,
        resumecommand: `claude --resume ${id}`,
        transcriptpath: `${FIXTURE_DIR}\\${id}.jsonl`,
        status: "done",
        startedts: now - 600_000,
        durationms: 540_000,
        events: [{ type: "started", ts: now - 600_000, text: "Fixture session" }],
        ...overrides,
    };
}

// a run and the dag its dagoref names (the bare id, as the store holds it), as the WOS cache holds them
// (otype/oid/version/meta are required)
export function fixtureRun({ status = "executing", dagStatus = "running", tasks = [] } = {}) {
    const now = Date.now();
    const runId = randomUUID();
    const dagId = randomUUID();
    const channelId = randomUUID();
    const run = {
        otype: "run",
        oid: runId,
        id: runId,
        version: 1,
        meta: {},
        channeloid: channelId,
        goal: "Fixture run",
        mode: "orchestrator",
        workspaceid: "",
        projectpath: "C:\\arc-verify-sessions-fixture\\project",
        status,
        phases: [],
        createdts: now - 600_000,
        dagoref: dagId,
    };
    const dag = {
        otype: "dag",
        oid: dagId,
        id: dagId,
        version: 1,
        meta: {},
        runid: runId,
        channelid: channelId,
        title: "Fixture dag",
        parallelism: 1,
        status: dagStatus,
        failures: 0,
        createdts: now - 600_000,
        updatedts: now - 60_000,
        tasks: tasks.map((t) => ({ label: `Task ${t.id}`, deps: [], state: "pending", ...t })),
    };
    return { run, dag };
}

// GetAgentTranscript's lines: all of them for maxlines <= 0, else the last maxlines
export function tailLines(lines, maxlines) {
    return maxlines > 0 ? lines.slice(-maxlines) : lines;
}

// an app module, imported from the URL the app loaded it from so the import is the app's instance
const MOD = `
    ${APP_MOD}
    const { globalStore } = await mod("app/store/jotaiStore.ts");
    const store = await mod("app/view/agents/sessionsarchivestore.ts");
    const WOS = await mod("app/store/wos.ts");
    const { RpcApi } = await mod("app/store/wshclientapi.ts");
`;
export const pageEval = (h, body) => h.ev(`(async () => { ${MOD} ${body} })()`);

const PINS_WAIT_MS = 5_000;
// a pin write lands in sessionsPinnedAtom only when the client object is pushed back, so wait for it
const SET_PINS = `
    const setPins = async (pins) => {
        const want = JSON.stringify(pins);
        if (JSON.stringify(globalStore.get(store.sessionsPinnedAtom)) === want) return;
        store.setSessionsPinned(pins);
        const t0 = Date.now();
        while (JSON.stringify(globalStore.get(store.sessionsPinnedAtom)) !== want) {
            if (Date.now() - t0 > ${PINS_WAIT_MS}) {
                throw new Error("sessions pins never landed: want " + want + ", have " + JSON.stringify(globalStore.get(store.sessionsPinnedAtom)));
            }
            await new Promise((r) => setTimeout(r, 50));
        }
    };
`;

export function readPins(h) {
    return pageEval(h, `return [...globalStore.get(store.sessionsPinnedAtom)];`);
}

// writes the store's pins and waits until sessionsPinnedAtom holds them
export function setPins(h, pins) {
    return pageEval(h, `${SET_PINS} await setPins(${JSON.stringify(pins)}); return true;`);
}

// the stub answers complete, so any archive load under it prunes the store's pins against the fixtures: the
// first install saves the pins for restoreSessions. A real load already in flight would land over the fixtures,
// so the installed list is put back on every write until restoreSessions.
export function installSessions(h, sessions) {
    return pageEval(
        h,
        `
        const sessions = ${JSON.stringify(sessions)};
        if (!("__sessionsFixturePins" in window)) window.__sessionsFixturePins = [...globalStore.get(store.sessionsPinnedAtom)];
        window.__sessionsFixtureArchiveHold?.();
        RpcApi.GetSessionsActivityCommand = async () => ({ sessions, incomplete: false });
        globalStore.set(store.sessionsArchiveAtom, sessions);
        globalStore.set(store.sessionsIncompleteAtom, false);
        globalStore.set(store.sessionsErrorAtom, false);
        const put = () => {
            if (globalStore.get(store.sessionsArchiveAtom) !== sessions) globalStore.set(store.sessionsArchiveAtom, sessions);
            if (globalStore.get(store.sessionsIncompleteAtom)) globalStore.set(store.sessionsIncompleteAtom, false);
        };
        const offs = [globalStore.sub(store.sessionsArchiveAtom, put), globalStore.sub(store.sessionsIncompleteAtom, put)];
        window.__sessionsFixtureArchiveHold = () => offs.forEach((off) => off());
    `
    );
}

// a load that meets one in flight settles after that read and its re-run, 30 s of timeout each
const ARCHIVE_LOAD_WAIT_MS = 65_000;

// loads the archive and waits for it from node: awaited in the page, the load can outlast the 30 s a CDP call gets
async function loadArchive(h) {
    await pageEval(
        h,
        `
        window.__sessionsArchiveLoaded = false;
        store.loadSessionsArchive().then(() => (window.__sessionsArchiveLoaded = true));
    `
    );
    if (!(await waitFor(h.ev, `window.__sessionsArchiveLoaded === true`, ARCHIVE_LOAD_WAIT_MS))) {
        throw new Error(`the sessions archive did not load within ${ARCHIVE_LOAD_WAIT_MS}ms`);
    }
}

// holds GetSessionsActivity's next call until releaseArchiveRead: that held call answers the archive the page holds
// now without the rows keyed in `omit`, every later call answers it whole, both complete. The pins each call was
// sent go to window.__sessionsArchiveReads; restoreArchiveRead puts the real command back. A load already in flight
// would keep the held call from starting, so it ends first: its re-run, and a load this starts when there is none,
// get the archive the page holds, so the wait is at most that one read.
export async function holdArchiveRead(h, omit) {
    await pageEval(
        h,
        `RpcApi.GetSessionsActivityCommand = async () => ({ sessions: globalStore.get(store.sessionsArchiveAtom) ?? [], incomplete: false });`
    );
    await loadArchive(h);
    return pageEval(
        h,
        `
        const omit = new Set(${JSON.stringify(omit)});
        const sessions = globalStore.get(store.sessionsArchiveAtom) ?? [];
        let release;
        const gate = new Promise((r) => (release = r));
        window.__sessionsArchiveRelease = release;
        window.__sessionsArchiveReads = [];
        RpcApi.GetSessionsActivityCommand = async (client, data) => {
            const n = window.__sessionsArchiveReads.push([...(data.pinned ?? [])]);
            if (n > 1) return { sessions, incomplete: false };
            await gate;
            return { sessions: sessions.filter((s) => !omit.has(s.runtime + ":" + s.id)), incomplete: false };
        };
        return true;
    `
    );
}

export function archiveReads(h) {
    return h.ev(`window.__sessionsArchiveReads ?? []`);
}

export function releaseArchiveRead(h) {
    return h.ev(`(window.__sessionsArchiveRelease?.(), true)`);
}

// safe without a hold: releases any held call, puts the real command back and reloads
export async function restoreArchiveRead(h) {
    await pageEval(
        h,
        `
        window.__sessionsArchiveRelease?.();
        delete window.__sessionsArchiveRelease;
        delete window.__sessionsArchiveReads;
        delete RpcApi.GetSessionsActivityCommand;
    `
    );
    await loadArchive(h);
}

// holds each run and dag in the WOS cache; the fetch is dropped (pendingPromise never settles) and the held copy
// is put back after every push, since a live object is pushed again on each change
export function installRuns(h, list) {
    const objects = list.flatMap(({ run, dag }) => [run, dag]);
    return pageEval(
        h,
        `
        for (const obj of ${JSON.stringify(objects)}) {
            const oref = obj.otype + ":" + obj.oid;
            window.__sessionsFixtureHeld?.[oref]?.();
            const wov = WOS.getWaveObjectValue(oref);
            const held = { value: obj, loading: false, error: false };
            wov.pendingPromise = new Promise(() => {});
            globalStore.set(wov.dataAtom, held);
            (window.__sessionsFixtureHeld ??= {})[oref] = globalStore.sub(wov.dataAtom, () => {
                if (globalStore.get(wov.dataAtom) !== held) globalStore.set(wov.dataAtom, held);
            });
        }
    `
    );
}

// byPath: path -> { lines } or { error }; a path it does not hold reaches the real command
export function stubTranscripts(h, byPath) {
    return pageEval(
        h,
        `
        const tailLines = ${tailLines.toString()};
        window.__sessionsFixtureTranscripts = ${JSON.stringify(byPath)};
        window.__sessionsFixtureCalls = [];
        const real = RpcApi.GetAgentTranscriptCommand.bind(RpcApi);
        RpcApi.GetAgentTranscriptCommand = async (client, data, opts) => {
            const entry = window.__sessionsFixtureTranscripts[data.path];
            if (entry == null) return real(client, data, opts);
            window.__sessionsFixtureCalls.push({ path: data.path, maxlines: data.maxlines });
            if (entry.error != null) throw new Error(entry.error);
            return { lines: tailLines(entry.lines, data.maxlines ?? 0) };
        };
    `
    );
}

export function setTranscript(h, path, entry) {
    return h.ev(`(window.__sessionsFixtureTranscripts[${JSON.stringify(path)}] = ${JSON.stringify(entry)}, true)`);
}

// safe to call twice: a second call finds no hold and no saved pins, and only reloads
export async function restoreSessions(h) {
    await pageEval(
        h,
        `
        ${SET_PINS}
        window.__sessionsFixtureArchiveHold?.();
        delete window.__sessionsFixtureArchiveHold;
        delete RpcApi.GetSessionsActivityCommand;
        delete RpcApi.GetAgentTranscriptCommand;
        delete window.__sessionsFixtureTranscripts;
        delete window.__sessionsFixtureCalls;
        for (const [oref, release] of Object.entries(window.__sessionsFixtureHeld ?? {})) {
            release();
            WOS.getWaveObjectValue(oref).pendingPromise = null;
            await WOS.reloadWaveObject(oref).catch(() => {});
        }
        delete window.__sessionsFixtureHeld;
        if ("__sessionsFixturePins" in window) {
            // the reload below sends the pins, so they must have landed first
            await setPins(window.__sessionsFixturePins);
            delete window.__sessionsFixturePins;
        }
    `
    );
    await loadArchive(h);
}
