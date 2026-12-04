// remote-phone: the phone page's list. The chats are remote-chat.
import { PHONE_ENDPOINT, PHONE_WAIT_MS, phoneClick, phoneClickButton, phoneScenario } from "./remote-phone-kit.mjs";
import { polishNap } from "./scenarios-shared.mjs";

const PHONE_READ = `(() => {
    const text = (el) => (el?.textContent || "").trim();
    const buttons = [...document.querySelectorAll("button")].map(text);
    const rowOf = (r) => ({
        name: text(r.querySelector(".meta-agent")),
        chip: text(r.querySelector(".state-chip")),
        header: text(r.querySelector(".qheader")),
        text: text(r.querySelector(".qtext")) || text(r.querySelector(".row-command")) || text(r.querySelector(".agent-line, .row-text")),
        note: text(r.querySelector(".card-foot span")) || text(r.querySelector(".row-note")),
        buttons: [...r.querySelectorAll(".btn")].map(text),
        chat: r.matches(".agent-row") || r.querySelector(".open-chat") != null,
    });
    return {
        title: text(document.querySelector(".head h1")),
        chip: text(document.querySelector(".chip")),
        sub: text(document.querySelector(".head-sub")),
        sections: [...document.querySelectorAll("section")].map((s) => ({
            head: [...s.querySelectorAll("h2 span")].map(text).join(" "),
            rows: [...s.querySelectorAll(".agent-row, .waiting-row")].map(rowOf),
            shown: [...s.querySelectorAll(".shown")].map((r) => [".word", ".shown-title", ".desk"].map((c) => text(r.querySelector(c))).join(" | ")),
        })),
        notice: text(document.querySelector(".notice")),
        blank: text(document.querySelector(".blank-title")),
        notifications: buttons.includes("Turn on notifications"),
        off: buttons.includes("Turn off remote mode"),
        sent: text(document.querySelector(".sent")),
        foot: text(document.querySelector(".foot-text")),
    };
})()`;

const PHONE_ON_CHAT = `document.querySelector("[data-chat-body]") != null`;
const PHONE_ON_LIST = `document.querySelector("[data-list]") != null`;
const PHONE_SEND_DISABLED = `document.querySelector(".btn-primary")?.disabled ?? null`;

// the boards' copy, verbatim
const PHONE_OFF_FOOT = "This page goes offline, and the PC may sleep again.";
const PHONE_BOARD = [
    {
        head: "waveterm 4",
        rows: [
            {
                name: "fix-tree-row",
                chip: "asking you · 4m",
                header: "Progress",
                text: "Keep the conductor row's progress bar when the initiative has no runs yet?",
                note: "3 options",
                buttons: [],
                chat: true,
            },
            {
                name: "conductor · phone-app",
                chip: "check-in · 9m",
                header: "Check-in",
                text: "phone-app grew from 4 to 7 chunks. Keep going?",
                note: "Nothing new starts until you answer.",
                buttons: ["Stop", "Keep going"],
                chat: true,
            },
            { name: "chunk-3-worker", chip: "working", header: "", text: "Running go test ./pkg/remotemode", note: "", buttons: [], chat: true },
            {
                name: "remote-rethink",
                chip: "idle · 12m",
                header: "",
                text: "Wrote the spec draft. What should the phone list first?",
                note: "",
                buttons: [],
                chat: true,
            },
        ],
        shown: [],
    },
    {
        head: "siem 2",
        rows: [
            {
                name: "parser-pipeline",
                chip: "needs approval · 1m",
                header: "",
                text: "python generate.py --all --out parsers/",
                note: "",
                buttons: ["Deny", "Approve"],
                chat: true,
            },
            { name: "weekly-report", chip: "working", header: "", text: "Reading reports/2026-W48.md", note: "", buttons: [], chat: true },
        ],
        shown: [],
    },
    {
        head: "obsidian/Work 1",
        rows: [{ name: "notes-tidy", chip: "idle · 40m", header: "", text: "Moved 14 notes into Archive/2026-11.", note: "", buttons: [], chat: true }],
        shown: [],
    },
    { head: "Held runs 1", rows: [], shown: ["Land held | transcript-renderer-fixes | Clear it at the desk"] },
];

const phoneRow = (name) => `[data-waiting-row=${JSON.stringify(name)}]`;
const phoneAnswerRow = (name) => phoneClick(`${phoneRow(name)} [data-answer]`);
const phonePressRow = (name, label) =>
    `(() => { const b = [...document.querySelectorAll(${JSON.stringify(`${phoneRow(name)} .btn`)})].find((x) => x.textContent === ${JSON.stringify(label)}); b?.click(); return !!b; })()`;
const phoneRowGone = (name) => `${PHONE_ON_LIST} && document.querySelector(${JSON.stringify(phoneRow(name))}) == null`;
const phonePick = (qi, oi) => `document.querySelectorAll(".qblock")[${qi}]?.querySelectorAll(".option")[${oi}]?.click()`;
const phoneSame = (a, b) => JSON.stringify(a) === JSON.stringify(b);

export const remotePhone = phoneScenario("remote-phone", "main", async (p) => {
    const { page, rec, records, recorded, waitFor, shot, load, start, stop } = p;
    const scroll = (sel) => page.ev(`document.querySelector(${JSON.stringify(sel)})?.scrollIntoView({ block: "center" })`);
    const shotScrolled = async (n) => {
        await page.ev(`document.querySelector(".main")?.scrollTo(0, 1e6)`);
        await shot(n);
        await page.ev(`document.querySelector(".main")?.scrollTo(0, 0)`);
    };
    const read = () => page.ev(PHONE_READ);
    const rowsOf = (view) => view.sections.flatMap((s) => s.rows);
    const rowNamed = (view, name) => rowsOf(view).find((r) => r.name === name) ?? null;
    const question = (list, name) => list.projects.flatMap((g) => g.rows).find((r) => r.name === name).question;
    const list = await p.waiting();

    // 1. the board
    await load();
    await waitFor(`document.querySelectorAll("section").length === ${PHONE_BOARD.length}`);
    // the service worker must hold the shell before step 12 can draw Unreachable offline
    const sw = await page.ev(`Promise.race([
        navigator.serviceWorker.ready.then(() => caches.match("/")).then((r) => !!r),
        new Promise((r) => setTimeout(() => r(false), ${PHONE_WAIT_MS})),
    ])`);
    await shot("1-board");
    await shotScrolled("1-board-end");
    const board = await read();
    rec(
        "1. The board: the header's counts, the projects with their rows in order, Held runs and the off button",
        board.title === "Agents" &&
            board.chip === "Remote on" &&
            board.sub === "3 waiting on you · 7 live agents in 3 projects" &&
            phoneSame(board.sections, PHONE_BOARD) &&
            board.off &&
            board.notifications &&
            sw === true,
        JSON.stringify({ ...board, sw })
    );

    // 1a. the conductor's worker sits under it
    const nest = await page.ev(`(() => {
        const box = (tab) => document.querySelector(\`[data-agent-row="\${tab}"]\`);
        const worker = box("fx-chunk-3-worker"), conductor = box("fx-conductor");
        if (!worker || !conductor) return null;
        return {
            depth: worker.dataset.depth ?? "",
            indent: Math.round(worker.getBoundingClientRect().left - conductor.getBoundingClientRect().left),
            rightEdge: Math.round(worker.getBoundingClientRect().right - conductor.getBoundingClientRect().right),
            rail: getComputedStyle(worker, "::before").borderLeftWidth,
            conductorDepth: conductor.dataset.depth ?? "",
        };
    })()`);
    await scroll(`[data-agent-row="fx-chunk-3-worker"]`);
    await shot("1a-worker-nested");
    rec(
        "1a. the conductor's worker is drawn under it: indented, with a rail, its right edge on the conductor's",
        nest?.depth === "1" && nest.indent > 0 && nest.rightEdge === 0 && nest.rail === "1px" && nest.conductorDepth === "",
        JSON.stringify(nest)
    );

    // 1b. Turn on notifications
    await page.ev(phoneClickButton("Turn on notifications"));
    const subscribed = await recorded("subscribe", 1);
    await waitFor(`![...document.querySelectorAll("button")].some((b) => /^Turn(ing)? on notifications/.test(b.textContent.trim()))`);
    await shot("1b-notifications-on");
    const afterSub = await read();
    rec(
        "1b. tapping Turn on notifications: the preview recorded the stub's subscription and the button is gone",
        subscribed && records("subscribe")[0].endpoint === PHONE_ENDPOINT && !afterSub.notifications && afterSub.notice === "",
        JSON.stringify({ subscribe: records("subscribe"), notice: afterSub.notice, button: afterSub.notifications })
    );

    // 2. a plain row, and a push tapped from its chat: sw.js sends the page this message (sw.test.js)
    await page.ev(phoneClick(`[data-agent-row="fx-chunk-3-worker"]`));
    await waitFor(PHONE_ON_CHAT);
    await shot("2-plain-row-chat");
    const plain = await page.ev(`location.hash`);
    await page.ev(`navigator.serviceWorker.dispatchEvent(new MessageEvent("message", { data: { open: "list" } }))`);
    await waitFor(PHONE_ON_LIST);
    const tapped = await page.ev(`({ hash: location.hash, chat: ${PHONE_ON_CHAT} })`);
    rec(
        "2. tapping a plain row opens its chat, and tapping a push from there opens the list",
        plain === "#agent/fx-chunk-3-worker" && tapped.hash === "" && !tapped.chat,
        JSON.stringify({ plain, ...tapped })
    );

    // 3. the link in a row that waits
    await page.ev(phoneClick(`${phoneRow("parser-pipeline")} .open-chat`));
    await waitFor(PHONE_ON_CHAT);
    await shot("3-transcript-link-chat");
    const linked = await page.ev(`location.hash`);
    await page.ev(phoneClick(`button[aria-label="Back to the list"]`));
    await waitFor(PHONE_ON_LIST);
    rec("3. Open the transcript in a waiting row opens its chat", linked === "#agent/fx-parser-pipeline", JSON.stringify({ linked }));

    // 4. answering from a row
    const progressQ = question(list, "fix-tree-row");
    await page.ev(phoneAnswerRow("fix-tree-row"));
    await waitFor(`document.querySelector(".qblock") != null`);
    await page.ev(`(() => { const d = document.querySelector("details.fold"); if (d) d.open = true; })()`);
    await shot("4-answer");
    const pq = progressQ.questions[0];
    const answer = await page.ev(`(() => {
        const text = (el) => (el?.textContent || "").trim();
        const block = document.querySelector(".qblock");
        return {
            question: text(block?.querySelector("h1")),
            fold: block?.querySelector("details.fold")?.open ?? false,
            preview: block?.querySelector(".fold-text")?.textContent ?? "",
            nums: [...(block?.querySelectorAll(".option-num") ?? [])].map(text),
            rec: [...(block?.querySelectorAll(".option") ?? [])].findIndex((o) => o.querySelector(".rec-mark")),
            own: block?.querySelector("input[type=text]") != null,
            send: text(document.querySelector(".btn-primary")),
            sendDisabled: document.querySelector(".btn-primary")?.disabled ?? null,
        };
    })()`);
    const recIndex = pq.options.findIndex((o) => /\(Recommended\)$/.test(o.label));
    await page.ev(phonePick(0, recIndex));
    await page.ev(phoneClickButton("Send answer"));
    await waitFor(`document.querySelector(".sent") != null`);
    const answered = await recorded("answer", 1);
    await shot("4-answered");
    const sent = await read();
    await page.ev(phoneClickButton("Back to the list"));
    await waitFor(phoneRowGone("fix-tree-row"));
    const afterAnswer = await read();
    rec(
        "4. Answer in the row: the question with its preview, numbered options and own answer; sent, it leaves the row",
        answer.question === pq.question &&
            answer.fold &&
            answer.preview === pq.options[recIndex].preview &&
            phoneSame(answer.nums, pq.options.map((_, i) => String(i + 1))) &&
            answer.rec === recIndex &&
            answer.own &&
            answer.send === "Send answer" &&
            answer.sendDisabled === true &&
            sent.sent.includes("Sent to fix-tree-row: Keep it") &&
            answered &&
            phoneSame(records("answer")[0], { answers: [{ selectedindexes: [recIndex] }], askid: progressQ.askid, oref: progressQ.oref }) &&
            rowNamed(afterAnswer, "fix-tree-row")?.chip === "working" &&
            afterAnswer.sub.startsWith("2 waiting on you"),
        JSON.stringify({ answer, sent: sent.sent, record: records("answer")[0], sub: afterAnswer.sub })
    );

    // 5. Keep going, on the conductor's row
    await scroll(phoneRow("conductor · phone-app"));
    await page.ev(phonePressRow("conductor · phone-app", "Keep going"));
    const kept = await recorded("initiative", 1);
    await waitFor(phoneRowGone("conductor · phone-app"));
    await shot("5-kept-going");
    const afterKeep = await read();
    rec(
        "5. Keep going on the check-in: sent for the initiative, and its conductor's row no longer waits",
        kept && phoneSame(records("initiative")[0], { action: "keepgoing", id: "fx-phone-app" }) && rowNamed(afterKeep, "conductor · phone-app")?.chip.startsWith("idle"),
        JSON.stringify({ record: records("initiative")[0], row: rowNamed(afterKeep, "conductor · phone-app") })
    );

    // 6. Approve
    await page.ev(phonePressRow("parser-pipeline", "Approve"));
    const approved = await recorded("input", 1);
    await waitFor(phoneRowGone("parser-pipeline"));
    await shot("6-approved");
    const afterApprove = await read();
    rec(
        "6. Approve in the row: sent with the prompt's id, and nothing waits any more",
        approved &&
            phoneSame(records("input")[0], { tab: "fx-parser-pipeline", action: "approve", text: "", permid: "fx-perm-generate" }) &&
            afterApprove.sub === "7 live agents in 3 projects",
        JSON.stringify({ record: records("input")[0], sub: afterApprove.sub })
    );

    // 7. what the board has none of
    await stop();
    await start("more");
    await load();
    await waitFor(PHONE_ON_LIST);
    await shot("7-more");
    await scroll(phoneRow("parser-rewrite"));
    await shot("7-more-initiatives");
    await scroll(phoneRow("ingest-plan"));
    await shot("7-more-plan");
    await shotScrolled("7-more-desk");
    const more = await read();
    const worker = rowNamed(more, "push worker");
    const rewrite = rowNamed(more, "parser-rewrite");
    const desk = more.sections.at(-1);
    rec(
        "7. A question from an unlisted agent and a check-in with no conductor have rows with no chat; the rest is for the desk",
        worker?.chip === "asking you · 26m" &&
            worker.note === "2 questions" &&
            !worker.chat &&
            rewrite?.chip === "check-in · 11m" &&
            phoneSame(rewrite.buttons, ["Stop", "Keep going"]) &&
            !rewrite.chat &&
            rowNamed(more, "two-prompts")?.text === "Wants approval · answer it at the desk" &&
            rowNamed(more, "two-prompts").buttons.length === 0 &&
            desk.head === "Waiting at the desk 3" &&
            phoneSame(desk.shown, [
                "Land held | Answer Arc from the phone | Clear it at the desk",
                "Branch review | search-index | Clear it at the desk",
                "Merge held | theme-tokens | Clear it at the desk",
            ]),
        JSON.stringify({ worker, rewrite, desk })
    );

    // 8. a two-question ask on the row with no chat: Send waits for both
    const checksQ = question(await p.waiting(), "push worker");
    await page.ev(phoneAnswerRow("push worker"));
    await waitFor(`document.querySelectorAll(".qblock").length === 2`);
    await page.ev(phonePick(0, 1));
    const halfDisabled = await page.ev(PHONE_SEND_DISABLED);
    await polishNap(200);
    await shot("8-half-answered");
    await page.ev(phonePick(1, 0));
    await page.ev(phonePick(1, 2));
    const fullDisabled = await page.ev(PHONE_SEND_DISABLED);
    const multiChecked = await page.ev(
        `[...document.querySelectorAll(".qblock")[1].querySelectorAll(".option")].map((o) => o.getAttribute("aria-checked"))`
    );
    await page.ev(phoneClickButton("Send answer"));
    await waitFor(`document.querySelector(".sent") != null`);
    const second = (await recorded("answer", 2)) ? records("answer")[1] : null;
    await shot("8-answered");
    await page.ev(phoneClickButton("Back to the list"));
    await waitFor(phoneRowGone("push worker"));
    rec(
        "8. a two-question ask: Send stays disabled with one answered, then sends both, the second multi-select; its row is gone",
        halfDisabled === true &&
            fullDisabled === false &&
            phoneSame(multiChecked, ["true", "false", "true"]) &&
            second?.oref === checksQ.oref &&
            phoneSame(second?.answers, [{ selectedindexes: [1] }, { selectedindexes: [0, 2] }]),
        JSON.stringify({ halfDisabled, fullDisabled, multiChecked, record: second })
    );

    // 9. Deny, Stop and Acknowledge
    await page.ev(phonePressRow("siem-deploy", "Deny"));
    const denied = await recorded("input", 2);
    await waitFor(phoneRowGone("siem-deploy"));
    await page.ev(phonePressRow("parser-rewrite", "Stop"));
    const stopped = await recorded("initiative", 2);
    await waitFor(phoneRowGone("parser-rewrite"));
    await scroll(phoneRow("Conductor: vault-tidy"));
    await shot("9-done-initiative");
    const doneRow = rowNamed(await read(), "Conductor: vault-tidy");
    await page.ev(phonePressRow("Conductor: vault-tidy", "Acknowledge"));
    const acked = await recorded("initiative", 3);
    await waitFor(phoneRowGone("Conductor: vault-tidy"));
    await shot("9-acted");
    rec(
        "9. Deny sends the prompt's id, Stop answers the check-in with no conductor, Acknowledge clears a finished initiative",
        denied &&
            phoneSame(records("input")[1], { tab: "fx-siem-deploy", action: "deny", text: "", permid: "fx-perm-restart" }) &&
            stopped &&
            phoneSame(records("initiative")[1], { action: "stop", id: "fx-parser-rewrite" }) &&
            doneRow?.chip.startsWith("done") &&
            phoneSame(doneRow.buttons, ["Acknowledge"]) &&
            acked &&
            phoneSame(records("initiative")[2], { action: "ack", id: "fx-vault-tidy" }),
        JSON.stringify({ input: records("input")[1], initiative: records("initiative"), doneRow })
    );

    // 10. a check-in and a question answered at the desk meanwhile
    await page.ev(phonePressRow("Conductor: ingest-split", "Keep going"));
    await waitFor(`document.querySelector(".notice") != null && ${phoneRowGone("Conductor: ingest-split")}`);
    await shot("10-action-gone");
    const actionGone = await read();
    await page.ev(phoneAnswerRow("docs worker"));
    await waitFor(`document.querySelector(".qblock") != null`);
    await page.ev(phonePick(0, 0));
    await page.ev(phoneClickButton("Send answer"));
    await waitFor(`document.querySelector(".notice") != null && ${phoneRowGone("docs worker")}`);
    await shot("10-question-gone");
    const questionGone = await read();
    rec(
        "10. an action and an answer already gone at the desk: the page says nothing was sent, and the refreshed list drops them",
        actionGone.notice === "Nothing was sent: that was already answered at the desk." &&
            questionGone.notice === "That question was already answered or withdrawn, so nothing was sent." &&
            records("initiative").length === 3 &&
            records("answer").length === 2,
        JSON.stringify({ action: actionGone.notice, question: questionGone.notice })
    );

    // 11. the empty list
    await stop();
    await start("empty");
    await load();
    await waitFor(`document.querySelector(".blank-title") != null`);
    await shot("11-empty");
    const empty = await read();
    rec(
        "11. the empty list: still on, with the off button",
        empty.blank === "No agents are running." && empty.chip === "Remote on" && empty.sub === "No live agents" && empty.off,
        JSON.stringify(empty)
    );

    // 12. Unreachable
    await stop();
    await load();
    await waitFor(`document.querySelector(".chip-off") != null`);
    await shot("12-unreachable");
    const down = await read();
    rec(
        "12. the preview stopped and the page reloaded: Unreachable with Last reached",
        down.chip === "Not reachable" && down.sub.startsWith("Last reached") && down.blank === "Arc is not reachable.",
        JSON.stringify(down)
    );

    // 13. turn off from the phone
    await start("main");
    await load();
    await waitFor(PHONE_ON_LIST);
    await page.ev(phoneClickButton("Turn off remote mode"));
    const confirm = await read();
    await shotScrolled("13-confirm-off");
    await page.ev(phoneClickButton("Turn off now"));
    const off = await recorded("off", 1);
    await waitFor(`document.querySelector(".chip-off") != null`);
    await shot("13-off");
    const after = await read();
    rec(
        "13. Turn off remote mode, confirmed: the preview recorded Off and the page shows Unreachable",
        confirm.foot === PHONE_OFF_FOOT && off && after.chip === "Not reachable" && after.blank === "Arc is not reachable.",
        JSON.stringify({ ...after, foot: confirm.foot, offRecords: records("off").length })
    );
});
