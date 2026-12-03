// remote-chat: the phone page's chats, each opened by its address on the preview's chat fixture (chatfixture.go). The
// list is remote-phone.
import { phoneClick, phoneClickButton, phoneScenario } from "./remote-phone-kit.mjs";

const PHONE_CHAT_READ = `(() => {
    const text = (el) => (el?.textContent || "").trim();
    const q = (s) => document.querySelector(s);
    const box = q("#chat-msg");
    const stop = q("[data-chat-stop]");
    const note = q("[data-chat-note]");
    return {
        name: text(q(".chat-name")),
        state: text(q("[data-chat-state]")),
        users: [...document.querySelectorAll("[data-chat-user]")].map(text),
        actions: [...document.querySelectorAll("[data-chat-action]")].map((a) => ({
            mark: a.dataset.mark,
            verb: text(a.querySelector(".act-verb")),
            target: text(a.querySelector(".act-target")),
            tail: text(a.querySelector(".act-tail")),
            live: a.classList.contains("live"),
        })),
        replies: [...document.querySelectorAll("[data-chat-reply]")].map(text),
        md: [...document.querySelectorAll("[data-chat-reply]")].map((r) => {
            const prose = r.cloneNode(true);
            prose.querySelectorAll("pre").forEach((p) => p.remove());
            return {
                strong: [...r.querySelectorAll("strong")].map(text),
                em: [...r.querySelectorAll("em")].map(text),
                code: [...r.querySelectorAll(":not(pre) > code")].map((c) => ({ text: text(c), mono: /mono/i.test(getComputedStyle(c).fontFamily) })),
                items: [...r.querySelectorAll("ul > li")].map(text),
                links: [...r.querySelectorAll("a")].map((a) => ({ text: text(a), href: a.getAttribute("href"), target: a.target, rel: a.rel })),
                marks: [...r.querySelectorAll("mark")].map(text),
                prose: prose.textContent,
            };
        }),
        code: [...document.querySelectorAll("[data-chat-reply] pre.reply-code")].map((p) => ({
            text: p.textContent,
            mono: /mono/i.test(getComputedStyle(p).fontFamily),
        })),
        label: text(q('label[for="chat-msg"]')),
        placeholder: box?.placeholder ?? "",
        boxDisabled: box?.disabled ?? null,
        stop: stop && !stop.hidden ? text(stop) : "",
        note: note && !note.hidden ? text(note) : "",
        permission: q("[data-chat-permission]")
            ? { kind: q("[data-chat-permission]").dataset.chatPermission, tool: text(q(".perm-tool")), ask: text(q(".perm-ask")), target: text(q("[data-chat-permission-text]")), note: text(q(".perm-note")) }
            : null,
        approve: q("[data-chat-approve]") != null,
        deny: q("[data-chat-deny]") != null,
        answered: q("[data-chat-approve]")?.disabled === true && q("[data-chat-deny]")?.disabled === true,
        error: text(q(".send-error")),
        ended: q("[data-chat-ended]") != null,
        endedTitle: text(q("[data-chat-ended] .blank-title")),
        endedText: text(q("[data-chat-ended] .blank-text")),
    };
})()`;

// Send stays disabled until an input event says the box holds text
const phoneType = (text) =>
    `(() => { const b = document.querySelector("#chat-msg"); if (!b) return false; b.value = ${JSON.stringify(text)}; b.dispatchEvent(new Event("input", { bubbles: true })); return true; })()`;
// the stream's backlog has drawn once the transcript's first message shows
const PHONE_CHAT_DRAWN = `document.querySelector("[data-chat-user]") != null`;
const PHONE_CHAT_ENDED = `document.querySelector("[data-chat-ended]") != null`;
const phoneEndedText = (name) => `${name} exited or its tab closed, so it takes no more messages.`;

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
// a plan's words, without its markdown marks or any spacing, to compare what is drawn with what was sent
const words = (s) => s.replace(/^(#+|\d+\.) |\*\*/gm, "").replace(/\s+/g, "");

export const remoteChat = phoneScenario("remote-chat", "chat", async (p) => {
    const { page, rec, records, recorded, waitFor, shot, load } = p;
    const read = () => page.ev(PHONE_CHAT_READ);
    const go = (tab) => page.ev(`(location.hash = "#agent/${tab}", true)`);
    const openChat = async (tab, name) => {
        await go(tab);
        await waitFor(`document.querySelector(".chat-name")?.textContent === ${JSON.stringify(name)} && ${PHONE_CHAT_DRAWN}`);
    };
    const sent = () => records("input");
    await load();

    // 1. an idle agent
    await openChat("fx-vault-sync", "vault-sync");
    await shot("1-idle");
    const chat = await read();
    // the first reply's markdown (vault-sync.jsonl a3) draws as elements, with no mark left as text
    const md = chat.md[0] ?? {};
    const mdOk =
        same(md.strong, ["stale"]) &&
        same(md.em, ["why"]) &&
        md.code?.length === 4 &&
        md.code[0].text === "git mv" &&
        md.code.every((c) => c.mono) &&
        md.items?.length === 3 &&
        md.items[0] === "inbox/2026-08-12 tunnel notes.md" &&
        same(md.links, [{ text: "git mv", href: "https://git-scm.com/docs/git-mv", target: "_blank", rel: "noopener noreferrer" }]) &&
        same(md.marks, ["Moving them with git mv keeps their history."]) &&
        !/\*\*|`|==|\[git mv\]/.test(md.prose ?? "*");
    await page.ev(phoneType("archive the drafts folder too"));
    await page.ev(phoneClick("[data-chat-send]"));
    const sentOk = await recorded("input", 1);
    const cleared = await waitFor(`document.querySelector("#chat-msg")?.value === ""`);
    await shot("1-sent");
    rec(
        "1. Idle (vault-sync): the user bubble, the action lines, the reply's markdown (bold, italic, inline code, list, link, highlight; no raw marks) and its mono code block, Message vault-sync; Send is recorded",
        chat.name === "vault-sync" &&
            chat.state.startsWith("idle") &&
            same(chat.users, ["archive the inbox notes marked stale and push"]) &&
            same(chat.actions.map((a) => a.verb), ["Grep", "Read", "Ran", "Ran"]) &&
            chat.actions[3]?.target === "git push" &&
            chat.actions[3]?.mark === "ok" &&
            chat.replies.length === 2 &&
            chat.replies[1] === "Moved the 3 stale notes to archive/ and pushed. Anything else?" &&
            chat.code.length === 1 &&
            chat.code[0].text.startsWith("git mv") &&
            chat.code[0].mono &&
            mdOk &&
            chat.label === "Message vault-sync" &&
            chat.placeholder === "Message vault-sync" &&
            chat.boxDisabled === false &&
            chat.stop === "" &&
            chat.permission === null &&
            sentOk &&
            cleared &&
            same(sent()[0], { tab: "fx-vault-sync", action: "send", text: "archive the drafts folder too" }),
        JSON.stringify({ chat, cleared, sent: sent() })
    );

    // 2. a working agent
    await openChat("fx-phone-chat", "phone-chat");
    await shot("2-working");
    const working = await read();
    await page.ev(phoneClick("[data-chat-stop]"));
    const stopped = await recorded("input", 2);
    const live = working.actions.at(-1);
    rec(
        "2. Working (phone-chat): the live Running line with its elapsed, Add to this turn and Stop in the header; Stop is recorded",
        working.state.startsWith("working") &&
            live?.live === true &&
            live.verb === "Running" &&
            live.target === "node scripts/cdp/verify.mjs remote-phone" &&
            /^\d+[hms]/.test(live.tail) &&
            working.label === "Add to this turn" &&
            working.placeholder === "Add to this turn" &&
            working.stop === "Stop" &&
            working.code.length === 1 &&
            stopped &&
            same(sent()[1], { tab: "fx-phone-chat", action: "stop", text: "" }),
        JSON.stringify({ working, sent: sent() })
    );

    // 3. a command waiting for approval
    await openChat("fx-siem-deploy", "siem-deploy");
    await shot("3-permission");
    const perm = await read();
    await page.ev(phoneClick("[data-chat-approve]"));
    await recorded("input", 3);
    // Stop is disabled only while a press is being sent
    const locked = await waitFor(`!document.querySelector("[data-chat-stop]").disabled && document.querySelector("[data-chat-approve]").disabled`);
    const reason = "restart it after 18:00, the night shift is still ingesting";
    await page.ev(phoneType(reason));
    await page.ev(phoneClick("[data-chat-send]"));
    await recorded("input", 4);
    await shot("3-denied");
    const restartCmd = "ssh deploy@siem-236 'sudo systemctl restart ingest'";
    rec(
        "3. A command (siem-deploy): the card with Bash, the whole command, Approve and Deny, the deny box; Approve then a typed deny are recorded with the prompt's id, and an answered card takes no second tap",
        same(perm.permission, { kind: "command", tool: "Bash", ask: "Wants to run a command", target: restartCmd, note: "The agent is paused until you choose." }) &&
            perm.approve &&
            perm.deny &&
            !perm.answered &&
            locked &&
            !perm.actions.some((a) => a.target === restartCmd) &&
            perm.placeholder === "Deny and say what to do instead" &&
            perm.label === "Deny and tell siem-deploy why" &&
            same(sent().slice(2), [
                { tab: "fx-siem-deploy", action: "approve", text: "", permid: "fx-perm-restart" },
                { tab: "fx-siem-deploy", action: "deny", text: reason, permid: "fx-perm-restart" },
            ]),
        JSON.stringify({ perm, locked, sent: sent() })
    );

    // 4. a plan waiting for approval
    await openChat("fx-ingest-plan", "ingest-plan");
    await shot("4-plan");
    const plan = await read();
    const wantPlan = (await p.waiting()).agents.find((a) => a.tab === "fx-ingest-plan").permission.text;
    await page.ev(phoneClick("[data-chat-deny]"));
    await recorded("input", 5);
    rec(
        "4. A plan (ingest-plan): the card shows its whole text as markdown; Deny is recorded with the prompt's id",
        plan.permission?.kind === "plan" &&
            plan.permission.ask === "Wants its plan approved" &&
            words(plan.permission.target) === words(wantPlan) &&
            plan.approve &&
            same(sent()[4], { tab: "fx-ingest-plan", action: "deny", text: "", permid: "fx-perm-plan" }),
        JSON.stringify({ plan: plan.permission, wantPlan, sent: sent()[4] })
    );

    // 5. a prompt only the desk can answer
    await openChat("fx-two-prompts", "two-prompts");
    await shot("5-desk");
    const desk = await read();
    rec(
        "5. Two prompts at once (two-prompts): the desk note, the box disabled, no Approve or Deny",
        desk.state.startsWith("needs approval") &&
            desk.note === "Needs approval · answer it at the desk" &&
            desk.boxDisabled === true &&
            desk.permission === null &&
            !desk.approve &&
            !desk.deny,
        JSON.stringify(desk)
    );

    // 6. another dialog, at the desk too
    await openChat("fx-docs-worker", "docs-worker");
    await shot("6-needs-input");
    const needs = await read();
    rec(
        "6. Needs input (docs-worker): the desk note, the box disabled, no Approve or Deny, no Stop",
        needs.note === "Needs input · answer it at the desk" &&
            needs.boxDisabled === true &&
            !needs.approve &&
            !needs.deny &&
            needs.stop === "" &&
            needs.replies.length === 1,
        JSON.stringify(needs)
    );

    // 7. an agent that exits while its chat is open
    await openChat("fx-leaving", "leaving");
    await page.ev(phoneType("/exit"));
    await page.ev(phoneClick("[data-chat-send]"));
    await waitFor(PHONE_CHAT_ENDED);
    await shot("7-exited");
    const ended = await read();
    await page.ev(phoneClickButton("Back to the list"));
    await waitFor(`document.querySelectorAll("[data-agent-row]").length === 6`);
    await shot("7-list");
    const rows = await page.ev(`[...document.querySelectorAll("[data-agent-row]")].map((r) => r.dataset.agentRow)`);
    rec(
        "7. The agent exits while its chat is open (leaving): the chat says so, and Back to the list leads to a list without it",
        ended.endedTitle === "This agent has exited" && ended.endedText === phoneEndedText("leaving") && rows.length === 6 && !rows.includes("fx-leaving"),
        JSON.stringify({ ended, rows })
    );

    // 8. a tab with no live agent, opened by its address
    await go("fx-exited");
    await waitFor(PHONE_CHAT_ENDED);
    await shot("8-exited-address");
    const gone = await read();
    rec(
        "8. #agent/fx-exited, a tab with no live agent: the same ending",
        gone.ended && gone.endedTitle === "This agent has exited" && gone.endedText === phoneEndedText("The agent"),
        JSON.stringify(gone)
    );
});
