// auto-tile: a scenario of the autonomous initiatives plan (docs/superpowers/plans/2026-12-02-autonomous-initiative-pipeline.md).
// The Cockpit's conductor tiles (board CockpitTile) from the `conductors` cockpit fixture: its roster through the dev
// roster (setRoster) and its efforts through devmock's devMockEffortsAtom, which the conductor store reads in place of
// the live effort list. Two live runs under a fixture channel no server lists give the working and the paused
// conductor a footer run and the paused card what finishes. The sessions are seen as prompted first, so none starts in
// the Idle line. No conductor starts: Pause is pressed with EffortAutoCommand held, and the payload is read.
//
// Steps: working (Working chip, Pause, the active chunk in the footer), paused (Paused with its age, Resume, the
// paused card), checkin (Asks you, the check-in card with its three answers, the breath), pause-held (Pause sends
// the initiative's pause and holds the button while the write is in flight).

import { SCENARIOS as COCKPIT_FIXTURES } from "../cockpit-fixtures/scenarios.mjs";
import { agentPage, restoreRoster, setRoster } from "./agent-page-fixtures.mjs";
import { releaseRpc } from "./scenarios-shared.mjs";

const NAME = "auto-tile";
const SHOT = (n, what) => `cdp-shots/${NAME}-${n}-${what}.png`;
const CHANNEL = "a7e1c0f2-3b4d-4c5e-8f60-71829a3b4c5e";
const WAIT_MS = 10_000;
const MIN = 60_000;
const ID = { work: "cond-work", paused: "cond-paused", checkin: "cond-checkin" };
const RUN = { work: "8e1f0a2b-1a2b-4c3d-8e4f-5a6b7c8d9e01", paused: "77a0c1d2-1a2b-4c3d-8e4f-5a6b7c8d9e02" };

function fixture(now) {
    const { agents, efforts } = COCKPIT_FIXTURES.conductors(now);
    const txOf = (id) => agents.find((a) => a.id === id).transcriptPath;
    const run = (k, title) => ({
        otype: "run",
        oid: RUN[k],
        id: RUN[k],
        version: 1,
        goal: title,
        title,
        workspaceid: "",
        projectpath: "C:\\code\\waveterm",
        phases: [],
        channeloid: CHANNEL,
        status: "running",
        createdts: now - 10 * MIN,
        origintranscript: txOf(ID[k]),
    });
    return { agents, efforts, runs: [run("work", "Lane merge flake"), run("paused", "Attention cards")] };
}

// each fixture tile as the DOM draws it
const READ = `(() => {
    const flat = (el) => (el?.textContent ?? "").replace(/\\s+/g, " ").trim();
    const ids = ${JSON.stringify(Object.values(ID))};
    return Object.fromEntries(ids.map((id) => {
        const t = document.querySelector('[data-cockpit-thumb="' + id + '"]');
        if (t == null) return [id, null];
        const card = t.querySelector("[data-conductor-card]");
        const control = t.querySelector("[data-conductor-control]");
        return [id, {
            conductor: t.dataset.thumbConductor ?? null,
            name: flat(t.querySelector("[data-thumb-name]")),
            project: flat(t.querySelector("[data-thumb-project]")),
            chip: flat(t.querySelector("[data-state-chip]")),
            age: flat(t.querySelector("[data-thumb-age]")),
            control: control ? { kind: control.dataset.conductorControl, text: flat(control), disabled: control.disabled } : null,
            card: card ? {
                kind: card.dataset.conductorCard,
                title: flat(card.querySelector("[data-conductor-card-title]")),
                detail: flat(card.querySelector("[data-conductor-card-detail]")),
                acts: [...card.querySelectorAll("[data-conductor-act]")].map((b) => flat(b)),
            } : null,
            footer: flat(t.querySelector("[data-thumb-footer]")),
            scan: t.querySelector("[data-thumb-scan]") != null,
            breathe: t.querySelector("[data-thumb-breathe]") != null,
        }];
    }));
})()`;

const read = (h) => h.ev(READ);
const waitTiles = (h, test) => agentPage(h, `return until(() => { const b = ${READ}; return (${test})(b); }, ${WAIT_MS});`);
// a tile's age counts on the board's clock (structuralNowAtom), which ticks apart from the fixture's now, so an age
// may read one minute short
const clock = (ts) => {
    const d = new Date(ts);
    return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
};

export const AUTO_TILE_SCENARIOS = [
    {
        name: NAME,
        surface: "cockpit",
        async arrange(h) {
            const ctx = {};
            try {
                await h.goto("cockpit");
                const f = fixture(Date.now());
                ctx.f = f;
                await agentPage(
                    h,
                    `const C = await mod("app/view/agents/cockpitsessionstore.ts");
                    const sight = { dismissedAt: null, prompted: true, state: "working" };
                    globalStore.set(C.sessionSightAtom, (prev) => ({ ...prev,
                        ...Object.fromEntries(${JSON.stringify(Object.values(ID))}.map((id) => [id, sight])) }));
                    return true;`
                );
                await setRoster(h, f.agents);
                await agentPage(
                    h,
                    `const D = await mod("app/view/agents/devmock.ts");
                    const C = await mod("app/view/agents/cockpitsessionstore.ts");
                    if (!("__autoTileEffortsPrev" in window)) window.__autoTileEffortsPrev = globalStore.get(D.devMockEffortsAtom);
                    globalStore.set(D.devMockEffortsAtom, ${JSON.stringify(f.efforts)});
                    const runs = ${JSON.stringify(f.runs)};
                    globalStore.set(C.cockpitRunsAtom, (prev) => ({
                        byChannel: { ...prev.byChannel, ${JSON.stringify(CHANNEL)}: runs },
                        fetchedAt: { ...prev.fetchedAt, ${JSON.stringify(CHANNEL)}: Date.now() },
                        loadedAt: prev.loadedAt ?? Date.now(),
                    }));
                    return true;`
                );
                const shown = await waitTiles(h, `(b) => Object.values(b).every((t) => t?.conductor != null)`);
                if (!shown) {
                    throw new Error(`the conductor tiles did not reach the board: ${JSON.stringify(await read(h))}`);
                }
            } catch (e) {
                ctx.arrangeError = String(e?.message ?? e);
            }
            return ctx;
        },
        async assert(h, ctx) {
            const steps = [];
            const rec = (step, ok, detail) => steps.push({ step, ok, detail });
            if (ctx.arrangeError != null) {
                rec("arrange the conductors fixture", false, ctx.arrangeError);
                return steps;
            }
            const { efforts } = ctx.f;
            const eff = (id) => efforts.find((e) => e.autonomy.conductor === `tab:${id}`);
            const b = await read(h);
            await h.shot(SHOT(1, "tiles"));

            const work = b[ID.work];
            const we = eff(ID.work);
            rec(
                "working: the initiative's title and project, the Working chip with its scan line, Pause in the header, no card, and the footer naming the active chunk with its run",
                work?.conductor === "auto" &&
                    work.name === we.title &&
                    work.project === we.project &&
                    work.chip === "Working" &&
                    work.scan &&
                    work.control?.kind === "pause" &&
                    work.control.text === "Pause" &&
                    work.card == null &&
                    work.footer.startsWith(we.activechunk) &&
                    work.footer.includes("1 run"),
                JSON.stringify(work)
            );

            const paused = b[ID.paused];
            const pe = eff(ID.paused);
            rec(
                "paused: the Paused chip with its age, Resume in the header, and the card 'Paused by you at <time>' naming the live run that finishes",
                paused?.conductor === "paused" &&
                    paused.chip === "Paused" &&
                    /^1[78]m$/.test(paused.age) &&
                    !paused.scan &&
                    paused.control?.kind === "resume" &&
                    paused.control.text === "Resume" &&
                    paused.card?.kind === "paused" &&
                    paused.card.title === `Paused by you at ${clock(pe.autonomy.pausedts)}` &&
                    paused.card.detail === `Run ${RUN.paused.slice(0, 8)} finishes; nothing new starts until you resume.`,
                JSON.stringify(paused)
            );

            const checkin = b[ID.checkin];
            const ce = eff(ID.checkin);
            rec(
                "checkin: the Asks you chip with its age and the breath, no header control, and the card 'The plan grew from 12 to 24 chunks. Keep going?' with What it added, Stop, Keep going",
                checkin?.conductor === "checkin" &&
                    checkin.chip === "Asks you" &&
                    /^[34]m$/.test(checkin.age) &&
                    checkin.breathe &&
                    checkin.control == null &&
                    checkin.card?.kind === "checkin" &&
                    checkin.card.title === `The plan grew from ${ce.autonomy.baseline} to ${ce.total} chunks. Keep going?` &&
                    JSON.stringify(checkin.card.acts) === JSON.stringify(["What it added", "Stop", "Keep going"]),
                JSON.stringify(checkin)
            );

            // Pause with the write held: the payload is the initiative's oid and "pause", and the button holds
            const press = await agentPage(
                h,
                `const { RpcApi } = await mod("app/store/wshclientapi.ts");
                (window.__heldRpc ??= {}).EffortAutoCommand ??= RpcApi.EffortAutoCommand;
                const calls = [];
                RpcApi.EffortAutoCommand = (_client, data) => { calls.push(data); return new Promise(() => {}); };
                const btn = document.querySelector('[data-cockpit-thumb="${ID.work}"] [data-conductor-control="pause"]');
                const cursor = globalStore.get(agentsModel().cursorIdAtom);
                btn.click();
                btn.click();
                await nap(200);
                return { calls, disabled: btn.disabled, cursorKept: globalStore.get(agentsModel().cursorIdAtom) === cursor };`
            );
            await h.shot(SHOT(2, "pause-held"));
            await releaseRpc(h, "EffortAutoCommand");
            rec(
                "pause-held: pressing Pause sends one EffortAutoCommand { effortoid: the initiative's oid, action: pause } and holds the button while it is in flight, without selecting the tile",
                press?.calls?.length === 1 &&
                    press.calls[0].effortoid === we.oref.replace(/^effort:/, "") &&
                    press.calls[0].action === "pause" &&
                    press.disabled === true &&
                    press.cursorKept === true,
                JSON.stringify(press)
            );
            return steps;
        },
        async teardown(h) {
            try {
                await releaseRpc(h, "EffortAutoCommand");
                await agentPage(
                    h,
                    `const D = await mod("app/view/agents/devmock.ts");
                    const C = await mod("app/view/agents/cockpitsessionstore.ts");
                    if ("__autoTileEffortsPrev" in window) {
                        globalStore.set(D.devMockEffortsAtom, window.__autoTileEffortsPrev);
                        delete window.__autoTileEffortsPrev;
                    }
                    globalStore.set(C.cockpitRunsAtom, (prev) => {
                        const { [${JSON.stringify(CHANNEL)}]: _r, ...byChannel } = prev.byChannel;
                        const { [${JSON.stringify(CHANNEL)}]: _f, ...fetchedAt } = prev.fetchedAt;
                        return { ...prev, byChannel, fetchedAt };
                    });
                    const ids = ${JSON.stringify(Object.values(ID))};
                    globalStore.set(C.sessionSightAtom, (prev) => Object.fromEntries(Object.entries(prev).filter(([k]) => !ids.includes(k))));
                    return true;`
                );
            } catch (e) {
                console.error(`${NAME}: clearing the fixture state failed: ${e?.message ?? e}`);
            }
            await restoreRoster(h);
        },
    },
];
