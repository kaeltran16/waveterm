// remote-phone: the phone page's list. The chats are remote-chat.
import { PHONE_ENDPOINT, PHONE_WAIT_MS, phoneClick, phoneClickButton, phoneScenario } from "./remote-phone-kit.mjs";
import { polishNap } from "./scenarios-shared.mjs";

const PHONE_GONE_TEXT = "already answered or withdrawn";
const PHONE_READ = `(() => {
    const text = (el) => (el?.textContent || "").trim();
    const buttons = [...document.querySelectorAll("button")].map(text);
    return {
        chip: text(document.querySelector(".chip")),
        sub: text(document.querySelector(".head-sub")),
        sections: [...document.querySelectorAll("section h2")].map(text),
        cards: [...document.querySelectorAll(".card .meta-agent")].map(text),
        held: document.querySelectorAll(".shown").length,
        notice: text(document.querySelector(".notice")),
        blank: text(document.querySelector(".blank-title")),
        notifications: buttons.includes("Turn on notifications"),
        off: buttons.includes("Turn off remote mode"),
        answering: document.querySelector(".qblock") != null,
        sent: text(document.querySelector(".sent")),
        agents: [...document.querySelectorAll("[data-agent-row]")].map((r) => ({
            tab: r.dataset.agentRow,
            name: text(r.querySelector(".meta-agent")),
            state: r.querySelector(".state-chip")?.dataset.state ?? "",
            chip: text(r.querySelector(".state-chip")),
            line: text(r.querySelector(".agent-line")),
        })),
        foot: text(document.querySelector(".foot-text")),
    };
})()`;

// the boards' copy, verbatim
const PHONE_OFF_FOOT = "This page goes offline, and the PC may sleep again.";
const phoneOpenCard = (source) =>
    `(() => { const c = [...document.querySelectorAll(".card")].find((x) => x.querySelector(".meta-agent")?.textContent === ${JSON.stringify(source)}); c?.click(); return !!c; })()`;
const phonePick = (qi, oi) => `document.querySelectorAll(".qblock")[${qi}]?.querySelectorAll(".option")[${oi}]?.click()`;
const PHONE_SEND_DISABLED = `document.querySelector(".btn-primary")?.disabled ?? null`;

export const remotePhone = phoneScenario("remote-phone", "main", async (p) => {
    const { page, rec, records, recorded, waitFor, shot, load, start, stop } = p;
    const shotScrolled = async (n) => {
        await page.ev(`document.querySelector(".main")?.scrollTo(0, 1e6)`);
        await shot(n);
        await page.ev(`document.querySelector(".main")?.scrollTo(0, 0)`);
    };
    const read = () => page.ev(PHONE_READ);
    const list = await p.waiting();
    const [portQ, checksQ, withdrawnQ] = list.questions;

    // 1. Main
    await load();
    await waitFor(`document.querySelectorAll(".card").length === 3`);
    // the service worker must hold the shell before step 6 can draw Unreachable offline
    const sw = await page.ev(`Promise.race([
        navigator.serviceWorker.ready.then(() => caches.match("/")).then((r) => !!r),
        new Promise((r) => setTimeout(() => r(false), ${PHONE_WAIT_MS})),
    ])`);
    // the Agents section sits under the three questions, below a phone's fold
    await page.ev(`document.querySelector('section[aria-label="Agents"]')?.scrollIntoView({ block: "end" })`);
    await polishNap(200);
    await shot("1-main");
    await page.ev(`document.querySelector(".main")?.scrollTo(0, 0)`);
    await shotScrolled("1-main-held");
    const main = await read();
    const rowOf = (a) => ({ tab: a.tab, name: a.name, state: a.state, line: a.line });
    const wantAgents = list.agents.map(rowOf);
    const chipsOk =
        main.agents.length === 3 &&
        main.agents[0].chip === "needs approval" &&
        main.agents[1].chip.startsWith("working ") &&
        main.agents[2].chip.startsWith("idle ");
    rec(
        "1. Main: questions, the three live agents with their state chips, held runs, the counts line, the off footer and Turn on notifications",
        main.chip === "Remote on" &&
            main.sub === "3 questions to answer · 3 live agents · 2 runs held" &&
            JSON.stringify(main.sections) === JSON.stringify(["Questions", "Agents", "Held runs"]) &&
            JSON.stringify(main.cards) === JSON.stringify(list.questions.map((q) => q.source)) &&
            JSON.stringify(main.agents.map(rowOf)) === JSON.stringify(wantAgents) &&
            JSON.stringify(wantAgents.map((a) => [a.name, a.state])) ===
                JSON.stringify([
                    ["siem-deploy", "permission"],
                    ["phone-chat", "working"],
                    ["vault-sync", "idle"],
                ]) &&
            chipsOk &&
            main.held === 2 &&
            main.off &&
            main.foot === PHONE_OFF_FOOT &&
            main.notifications &&
            sw === true,
        JSON.stringify({ ...main, sw })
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

    // 2. Answer
    await page.ev(phoneOpenCard(portQ.source));
    await waitFor(`document.querySelector(".qblock") != null`);
    await page.ev(`(() => { const d = document.querySelector("details.fold"); if (d) d.open = true; })()`);
    await shot("2-answer");
    await shotScrolled("2-answer-end");
    const pq = portQ.questions[0];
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
    rec(
        "2. Answer: the full question, the fold open on the preview, numbered rows with the recommended mark, own answer, Send",
        answer.question === pq.question &&
            answer.fold &&
            answer.preview === pq.options[recIndex].preview &&
            JSON.stringify(answer.nums) === JSON.stringify(pq.options.map((_, i) => String(i + 1))) &&
            answer.rec === recIndex &&
            answer.own &&
            answer.send === "Send answer" &&
            answer.sendDisabled === true,
        JSON.stringify(answer)
    );

    // 3. Answered
    await page.ev(phonePick(0, recIndex));
    await page.ev(phoneClickButton("Send answer"));
    await waitFor(`document.querySelector(".sent") != null`);
    const answered = await recorded("answer", 1);
    await shot("3-answered");
    const sent = await read();
    const first = records("answer")[0];
    rec(
        "3. pick and send: Answered with what was sent, and the preview recorded the answer",
        sent.sent.startsWith("Answered") &&
            sent.sent.includes(`Sent to ${portQ.source}: 8765`) &&
            answered &&
            first.oref === portQ.oref &&
            first.askid === portQ.askid &&
            JSON.stringify(first.answers) === JSON.stringify([{ selectedindexes: [recIndex] }]),
        JSON.stringify({ sent: sent.sent, record: first })
    );

    // 4. a two-question ask: Send waits for both
    await page.ev(phoneClickButton("Back to what is waiting"));
    await waitFor(`document.querySelectorAll(".card").length === 2`);
    await page.ev(phoneOpenCard(checksQ.source));
    await waitFor(`document.querySelectorAll(".qblock").length === 2`);
    await page.ev(phonePick(0, 1));
    const halfDisabled = await page.ev(PHONE_SEND_DISABLED);
    await polishNap(200);
    await shot("4-half-answered");
    await page.ev(phonePick(1, 0));
    await page.ev(phonePick(1, 2));
    const fullDisabled = await page.ev(PHONE_SEND_DISABLED);
    const multiChecked = await page.ev(
        `[...document.querySelectorAll(".qblock")[1].querySelectorAll(".option")].map((o) => o.getAttribute("aria-checked"))`
    );
    await shotScrolled("4-both-answered");
    await page.ev(phoneClickButton("Send answer"));
    await waitFor(`document.querySelector(".sent") != null`);
    const second = (await recorded("answer", 2)) ? records("answer")[1] : null;
    await shot("4-answered");
    rec(
        "4. a two-question ask: Send stays disabled with one answered, then sends both, the second multi-select",
        halfDisabled === true &&
            fullDisabled === false &&
            JSON.stringify(multiChecked) === JSON.stringify(["true", "false", "true"]) &&
            second?.oref === checksQ.oref &&
            JSON.stringify(second?.answers) === JSON.stringify([{ selectedindexes: [1] }, { selectedindexes: [0, 2] }]),
        JSON.stringify({ halfDisabled, fullDisabled, multiChecked, record: second })
    );

    // 4b. a question answered at the desk meanwhile
    await page.ev(phoneClickButton("Back to what is waiting"));
    await waitFor(`document.querySelectorAll(".card").length === 1`);
    await page.ev(phoneOpenCard(withdrawnQ.source));
    await waitFor(`document.querySelector(".qblock") != null`);
    await page.ev(phonePick(0, 0));
    await page.ev(phoneClickButton("Send answer"));
    await waitFor(`document.querySelector(".notice") != null && !document.querySelector(".qblock")`);
    await shot("4b-gone");
    const gone = await read();
    rec(
        "4b. the withdrawn question: the page says it was already answered or withdrawn and is back on the list",
        gone.notice.includes(PHONE_GONE_TEXT) && !gone.answering && gone.cards.length === 1 && records("answer").length === 2,
        JSON.stringify({ notice: gone.notice, cards: gone.cards, answers: records("answer").length })
    );

    // 4c. a push tapped while the page is on a chat: sw.js sends it this message (sw.test.js)
    await page.ev(phoneClick(`[data-agent-row="fx-vault-sync"]`));
    await waitFor(`document.querySelector("[data-chat-user]") != null`);
    await shot("4c-on-chat");
    const onChat = await page.ev(`location.hash`);
    await page.ev(`navigator.serviceWorker.dispatchEvent(new MessageEvent("message", { data: { open: "list" } }))`);
    await waitFor(`document.querySelectorAll("[data-agent-row]").length === 3`);
    await shot("4c-back-on-list");
    const tapped = await page.ev(`({ hash: location.hash, chat: document.querySelector("[data-chat-body]") != null })`);
    rec(
        "4c. tapping a row opens its chat, and tapping a push from there opens the list",
        onChat === "#agent/fx-vault-sync" && tapped.hash === "" && !tapped.chat,
        JSON.stringify({ onChat, ...tapped })
    );

    // 5. Empty
    await stop();
    await start("empty");
    await load();
    await waitFor(`document.querySelector(".blank-title") != null`);
    await shot("5-empty");
    const empty = await read();
    rec(
        "5. the empty fixture: Empty, still on, with the off button",
        empty.blank === "Nothing is waiting on you." && empty.chip === "Remote on" && empty.sub === "Nothing waiting" && empty.off,
        JSON.stringify(empty)
    );

    // 6. Unreachable
    await stop();
    await load();
    await waitFor(`document.querySelector(".chip-off") != null`);
    await shot("6-unreachable");
    const down = await read();
    rec(
        "6. the preview stopped and the page reloaded: Unreachable with Last reached",
        down.chip === "Not reachable" && down.sub.startsWith("Last reached") && down.blank === "Arc is not reachable.",
        JSON.stringify(down)
    );

    // 7. turn off from the phone
    await start("main");
    await load();
    await waitFor(`document.querySelector(".chip-on") != null && document.querySelectorAll(".card").length > 0`);
    await page.ev(phoneClickButton("Turn off remote mode"));
    await polishNap(200);
    await shot("7-confirm-off");
    await page.ev(phoneClickButton("Turn off now"));
    const off = await recorded("off", 1);
    await waitFor(`document.querySelector(".chip-off") != null`);
    await shot("7-off");
    const after = await read();
    rec(
        "7. Turn off remote mode, confirmed: the preview recorded Off and the page shows Unreachable",
        off && after.chip === "Not reachable" && after.blank === "Arc is not reachable.",
        JSON.stringify({ ...after, offRecords: records("off").length })
    );
});
