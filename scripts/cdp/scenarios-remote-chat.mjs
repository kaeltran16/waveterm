// remote-chat: the phone page's chats, each opened by its address on the preview's chat fixture (chatfixture.go). The
// list is remote-phone.
import { readFileSync } from "node:fs";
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
        commands: [...document.querySelectorAll("[data-chat-command]")].map((c) => ({ kind: c.dataset.chatCommand, text: text(c.querySelector(".cmd-chip")), output: text(c.querySelector(".cmd-output")) })),
        folds: [...document.querySelectorAll("[data-chat-fold]")].map((f) => ({ summary: text(f.querySelector("[data-toggle]")), open: f.querySelector("[data-toggle]").ariaExpanded === "true" })),
        steps: [...document.querySelectorAll("[data-chat-step]")].map((s) => ({
            verb: s.dataset.chatStep,
            status: s.dataset.status,
            title: text(s.querySelector(".step-title")),
            mono: text(s.querySelector(".step-mono")),
            fact: text(s.querySelector(".step-fact")),
            opens: s.querySelector("[data-toggle]") != null,
            body: text(s.querySelector("[data-step-body]")),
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

// chatmodel.js keeps this many of a transcript's lines
const MAX_LINES = 2000;
const KINDS_LINES = readFileSync(new URL("../../cmd/remotepreview/testdata/transcript-kinds.jsonl", import.meta.url), "utf8").trim().split("\n").length;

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
    // the finished turn's steps and first reply are behind its fold
    await page.ev(phoneClick("[data-chat-fold] [data-toggle]"));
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
        "1. Idle (vault-sync): the skill chip, the user bubble, the opened fold's steps, the reply's markdown (bold, italic, inline code, list, link, highlight; no raw marks) and its mono code block, Message vault-sync; Send is recorded",
        chat.name === "vault-sync" &&
            chat.state.startsWith("idle") &&
            same(chat.users, ["archive the inbox notes marked stale and push"]) &&
            same(chat.commands, [{ kind: "skill", text: "✦vault-upkeep", output: "" }]) &&
            same(chat.steps.map((s) => s.verb), ["grep", "read", "ran", "ran"]) &&
            chat.steps[3]?.mono === "git push" &&
            chat.steps[3]?.status === "ok" &&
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
    const live = working.steps.at(-1);
    rec(
        "2. Working (phone-chat): the live turn's steps unfolded, the last one running with its elapsed, Add to this turn and Stop in the header; Stop is recorded",
        working.state.startsWith("working") &&
            working.steps.length === 3 &&
            live.status === "running" &&
            live.mono === "node scripts/cdp/verify.mjs remote-phone" &&
            /^\d+[dhms]/.test(live.fact) &&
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
            perm.steps.length === 2 &&
            !perm.steps.some((s) => s.mono === restartCmd) &&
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
    await waitFor(`document.querySelectorAll("[data-agent-row]").length === 8`);
    await shot("7-list");
    const rows = await page.ev(`[...document.querySelectorAll("[data-agent-row]")].map((r) => r.dataset.agentRow)`);
    rec(
        "7. The agent exits while its chat is open (leaving): the chat says so, and Back to the list leads to a list without it",
        ended.endedTitle === "This agent has exited" && ended.endedText === phoneEndedText("leaving") && rows.length === 8 &&!rows.includes("fx-leaving"),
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

    // 9 to 14. transcript-kinds.jsonl, one of every kind of row. Its stream is kept, so step 14 can hand the page lines
    await page.ev(`(window.EventSource = class extends EventSource { constructor(url) { super(url); window.__phoneStream = this; } }, true)`);
    await openChat("fx-kinds", "kinds");
    await shot("9-closed-fold");
    const closed = await read();
    await page.ev(phoneClick("[data-chat-fold] [data-toggle]"));
    const opened = await read();
    const thought = await page.ev(`document.querySelector("[data-chat-thought]")?.textContent`);
    const inView = (sel) => page.ev(`(document.querySelector(${JSON.stringify(sel)})?.scrollIntoView({ block: "center" }), true)`);
    await inView("[data-chat-thought]");
    await shot("9-open-fold");
    const summary = closed.folds[0]?.summary ?? "";
    rec(
        "9. A finished turn (kinds): its fold closed under Worked for 4m 12s, what it did and its failure; opened, its thought and steps, named as at the desk",
        closed.folds[0]?.open === false &&
            /^Worked for 4m 12s· read handler\.go, searched 1 pattern, spawned 1 agent, used a skill, ran 2 commands, edited handler\.go/.test(summary) &&
            summary.includes("✗ 1 failed") &&
            opened.folds[0]?.open === true &&
            thought === "The tunnel cuts an idle stream at 100 s, so it needs a heartbeat." &&
            same(opened.steps.slice(0, 7).map((s) => s.title), [
                "Read handler.go",
                "Searched",
                "Explore",
                "Skill",
                "Run the package's tests",
                "Edited handler.go",
                "Note it on the initiative",
            ]),
        JSON.stringify({ closed: closed.folds, opened: opened.folds, thought, steps: opened.steps })
    );

    // 10. the steps that open, and those that do not
    await page.ev(
        `[...document.querySelectorAll("[data-chat-step]")].slice(0, 7).map((s) => s.dataset.chatStep + s.querySelector(".step-title").textContent).forEach((id) =>
            [...document.querySelectorAll("[data-chat-step]")].find((s) => s.dataset.chatStep + s.querySelector(".step-title").textContent === id).querySelector("[data-toggle]")?.click())`
    );
    const steps = (await read()).steps.slice(0, 7);
    const markup = await page.ev(`({ images: document.querySelectorAll("[data-chat-body] img").length, title: document.title })`);
    await inView('[data-chat-step="spawned"]');
    await shot("10-steps");
    const failed = steps[4];
    rec(
        "10. Steps: a failed command shows exit 2 and opens to its output, markup in it drawn as text; the subagent expands in place to its line and outcome; the read, the search and the edit do not open",
        same(steps.map((s) => s.opens), [false, false, true, false, true, false, true]) &&
            steps[2].body === "List every event stream the backend serves.done" &&
            failed.fact === "exit 2" &&
            failed.body.includes("go test ./pkg/remotemode") &&
            failed.body.includes(`<img src=x onerror="document.title='markup ran'">`) &&
            steps[6].body.includes("noted: heartbeat added") &&
            markup.images === 0 &&
            markup.title !== "markup ran",
        JSON.stringify({ steps, markup })
    );

    // 11. a message Arc typed, opened
    await page.ev(phoneClick('[data-chat-arc="brief"] [data-toggle]'));
    const arc = await page.ev(`[...document.querySelectorAll("[data-chat-arc]")].map((a) => ({ kind: a.dataset.chatArc, label: a.querySelector(".row-label").textContent, text: a.querySelector(".panel")?.textContent ?? "" }))`);
    const chips = await page.ev(`[...document.querySelectorAll("[data-chat-chips] > *")].map((c) => c.textContent)`);
    await inView('[data-chat-arc="brief"]');
    await shot("11-arc-message");
    rec(
        "11. What Arc typed is a labelled row: the run brief opens to its text, the wake stays closed; the pasted image and the attached files are named chips",
        same(arc.map((a) => a.label), ["Run brief from Arc", "Arc woke the lead"]) &&
            arc[0].text.includes("You lead the run \"Phone transcripts\" <b>for Arc</b>.") &&
            arc[0].text.includes("Write the plan, then submit it.") &&
            arc[1].text === "" &&
            same(chips, ["Pasted image 1", "phone.png", "server.log"]),
        JSON.stringify({ arc, chips })
    );

    // 12. what is neither a step nor a message
    await page.ev(phoneClick("[data-chat-compaction] [data-toggle]"));
    const events = await page.ev(`(() => {
        const text = (s) => document.querySelector(s)?.textContent ?? null;
        return {
            shell: text("[data-chat-shell]"),
            compaction: text("[data-chat-compaction]"),
            interrupted: text("[data-chat-interrupted]"),
            notice: text("[data-chat-notice]"),
        };
    })()`);
    await inView("[data-chat-compaction]");
    await shot("12-events");
    rec(
        "12. The slash command with its output, the ! card, the compaction opened to its summary, the interrupt and the notice",
        same(closed.commands, [{ kind: "command", text: "/modelopus", output: "Set model to opus" }]) &&
            /^!git status --short M pkg\/remotemode\/handler\.gowarning: CRLF/.test(events.shell) &&
            events.compaction === "Context compacted · 152k → 12k tokens · manualThe stream route now sends a heartbeat." &&
            events.interrupted === "You interrupted" &&
            events.notice === 'Background command"npm run soak" failed with exit code 2',
        JSON.stringify({ commands: closed.commands, events })
    );

    // 13. the foot
    await page.ev(`(() => { const b = document.querySelector("[data-chat-body]"); b.scrollTop = b.scrollHeight; return true; })()`);
    await shot("13-queued");
    const foot = await page.ev(`[...document.querySelector("[data-chat-body]").children].slice(-2).map((e) => e.textContent)`);
    const running = (await read()).steps.find((s) => s.title === "general-purpose");
    // a long output opens to its first lines, and those to the rest
    const listed = `[...document.querySelectorAll('[data-chat-step="ran"]')].at(-1)`;
    await page.ev(`(${listed}.querySelector("[data-toggle]").click(), true)`);
    const some = await page.ev(`${listed}.querySelector("[data-step-body]").textContent`);
    await page.ev(`(${listed}.querySelector(".more-lines").click(), true)`);
    const all = await page.ev(`${listed}.querySelector("[data-step-body]").textContent`);
    rec(
        "13. The queued message is last, marked Queued; the background subagent still runs, its launch long answered; a long output opens to 20 lines, then to all",
        same(foot, ["also check the tunnel's idle timeout", "Queued"]) &&
            running?.status === "running" &&
            /^\d+[dhms]/.test(running.fact) &&
            some.endsWith("19\n2020 more lines") &&
            all.endsWith("39\n40Show less"),
        JSON.stringify({ foot, running, some, all })
    );

    // 14. new lines, with the reader on the opened failure: first two, then enough that the window drops its oldest two
    const heads = `[...document.querySelectorAll('[data-chat-step="ran"] [data-toggle]')]`;
    await page.ev(`(${heads}.find((b) => b.textContent.includes("Run the package's tests")).scrollIntoView({ block: "center" }), true)`);
    const place = () =>
        page.ev(`(() => {
            const b = ${heads}.find((x) => x.textContent.includes("Run the package's tests"));
            return { top: Math.round(b?.getBoundingClientRect().top), open: b?.ariaExpanded, fold: document.querySelector("[data-chat-fold] [data-toggle]").ariaExpanded, brief: document.body.textContent.includes("Phone transcripts") };
        })()`);
    const push = (lines) => page.ev(`window.__phoneStream.dispatchEvent(new MessageEvent("lines", { data: ${JSON.stringify(JSON.stringify({ lines }))} }))`);
    const before = await place();
    const reply = JSON.stringify({ type: "assistant", timestamp: "2026-11-03T02:16:00.000Z", message: { id: "msg_new", content: [{ type: "text", text: "A new reply." }] } });
    await push([reply, '{"type":"system"}']);
    const arrived = await page.ev(`[...document.querySelectorAll("[data-chat-reply]")].at(-1)?.textContent`);
    const after = await place();
    await push(Array(MAX_LINES - KINDS_LINES).fill('{"type":"system"}'));
    const cut = await place();
    await shot("14-new-lines");
    rec(
        "14. New lines arrive: the opened fold and step stay open and the reader's place holds, also once the oldest lines drop out",
        arrived === "A new reply." && before.open === "true" && before.fold === "true" && before.brief && same(after, before) && same(cut, { ...before, brief: false }),
        JSON.stringify({ arrived, before, after, cut })
    );

    // 15. a lead whose transcript's start is cut off
    await openChat("fx-long-lead", "long-lead");
    await page.ev(`(document.querySelector("[data-chat-body]").scrollTop = 0, true)`);
    await shot("15-cut-start");
    const long = await read();
    const firstRow = await page.ev(`document.querySelector("[data-chat-body]").firstElementChild.textContent`);
    const briefs = await page.ev(`document.querySelectorAll("[data-chat-arc]").length`);
    const typed = "the stream route drops after 100s behind cloudflared, can you add a heartbeat?";
    rec(
        "15. A lead's chat with its start cut (long-lead): the oldest prompt is the person's own message, with no Run brief from Arc row",
        firstRow === typed && long.users[0] === typed && briefs === 0,
        JSON.stringify({ firstRow, users: long.users, briefs })
    );
});
