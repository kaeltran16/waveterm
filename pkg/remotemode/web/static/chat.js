// The phone page's chat with one agent: streams its transcript over /api/agents/<tab>/stream, draws it with
// transcript.js, and sends, stops, approves and denies through the action routes. Every string from the server or
// the agent goes in as text, never as markup.

import { chatLayout, composerFor, headerStateLabel, liveElapsed, permissionAsk } from "./chatmodel.js";
import { transcriptView } from "./transcript.js";

const MAX_LINES = 2000;
const HEADER_TICK_MS = 30 * 1000;
const ELAPSED_TICK_MS = 1000;
// a little slack so a list a pixel short of the end still follows new lines
const STICK_PX = 48;
const ICON_CHEVRON_LEFT = '<path d="M15 6l-6 6 6 6"></path>';

/**
 * Draws the chat for tab into root until the returned close() is called. ui carries the page's own
 * helpers: h, icon, post, onBack (leave the chat for the list) and initial (the list's PhoneAgent for the tab,
 * or null), so the header shows before the stream's first agent event.
 */
export function openChat(root, tab, ui) {
    const { h, icon, post } = ui;
    const st = {
        agent: ui.initial ?? null,
        lines: [],
        notice: "",
        error: "",
        sending: false,
        // the prompt last answered here, whose card stays until the stream sends the agent again
        answered: "",
        closed: false,
        // the keys of the rows the reader opened
        open: new Set(),
    };
    const base = `/api/agents/${encodeURIComponent(tab)}`;
    const view = transcriptView(ui, st.open, toggle);

    const header = h("header", { class: "back-head chat-head" });
    const body = h("main", { class: "main chat-body", "aria-live": "polite", "data-chat-body": true });
    const box = h("textarea", {
        id: "chat-msg",
        rows: "1",
        autocomplete: "off",
        oninput: () => {
            box.style.height = "auto";
            box.style.height = `${box.scrollHeight}px`;
            syncSend();
        },
    });
    const boxLabel = h("label", { for: "chat-msg", class: "sr-only" });
    const send = h("button", { type: "button", class: "chat-send", "data-chat-send": true, onclick: onSend }, "Send");
    const stop = h(
        "button",
        { type: "button", class: "btn btn-danger stop", "data-chat-stop": true, onclick: () => act("stop", {}) },
        h("span", { class: "stop-mark", "aria-hidden": "true" }),
        "Stop"
    );
    const note = h("div", { class: "chat-note", "data-chat-note": true });
    const errorLine = h("div", { class: "send-error", role: "alert" });
    const footer = h(
        "footer",
        { class: "foot chat-foot" },
        note,
        h("div", { class: "composer" }, boxLabel, box, send),
        errorLine
    );

    const es = new EventSource(`${base}/stream`);
    // a connection sends the backlog first, so its first lines replace what a lost one left; until they come the old ones
    // stay drawn, and the reader keeps their place
    let fresh = true;
    es.addEventListener("open", () => (fresh = true));
    es.addEventListener("agent", (e) => {
        st.agent = JSON.parse(e.data);
        st.notice = "";
        draw();
    });
    es.addEventListener("lines", (e) => {
        const { lines } = JSON.parse(e.data);
        st.lines = (fresh ? [] : st.lines).concat(lines ?? []).slice(-MAX_LINES);
        fresh = false;
        drawBody();
    });
    es.addEventListener("ended", end);
    es.addEventListener("error", () => {
        // closed for good (a refused or redirected answer); the list says whether Arc is reachable
        if (es.readyState === EventSource.CLOSED && !st.closed) {
            ui.onBack();
        }
    });
    const tick = setInterval(drawHeader, HEADER_TICK_MS);
    const elapsedTick = setInterval(drawElapsed, ELAPSED_TICK_MS);

    function close() {
        st.closed = true;
        es.close();
        clearInterval(tick);
        clearInterval(elapsedTick);
    }

    function name() {
        return st.agent?.name || "The agent";
    }

    function titleBlock() {
        const a = st.agent;
        return h(
            "div",
            { class: "chat-title" },
            h("span", { class: "rt-dot", "data-rt": a?.runtime || "none", "aria-hidden": "true" }),
            h("span", { class: "chat-name" }, a?.name ?? ""),
            a?.project ? h("span", { class: "meta-project" }, a.project) : null
        );
    }

    function backButton() {
        return h(
            "button",
            { type: "button", class: "icon-btn", "aria-label": "Back to the list", onclick: ui.onBack },
            icon(ICON_CHEVRON_LEFT, 18)
        );
    }

    function drawHeader() {
        const a = st.agent;
        header.replaceChildren(
            backButton(),
            h(
                "div",
                { class: "chat-who" },
                titleBlock(),
                a
                    ? h(
                          "div",
                          { class: "state-line", "data-state": a.state, "data-chat-state": true },
                          h("span", { class: "state-dot", "aria-hidden": "true" }),
                          headerStateLabel(a, Date.now())
                      )
                    : null
            ),
            // in the header, away from the composer, so a thumb aiming for Send never stops the turn
            stop
        );
    }

    // the running calls' elapsed ticks on its own, without redrawing the body
    function drawElapsed() {
        for (const el of body.querySelectorAll("[data-since]")) {
            el.textContent = liveElapsed(Number(el.dataset.since), Date.now());
        }
    }

    function permissionBlock(p) {
        const plan = p.kind === "plan";
        return h(
            "div",
            { class: "perm", "data-chat-permission": p.kind },
            h(
                "div",
                { class: "perm-head" },
                h("span", { class: "qheader perm-tool" }, p.tool),
                h("span", { class: "perm-ask" }, permissionAsk(p))
            ),
            p.text && plan ? view.markdown(p.text, { "data-chat-permission-text": true }) : null,
            p.text && !plan ? h("div", { class: "perm-target", "data-chat-permission-text": true }, p.text) : null,
            h("div", { class: "perm-note" }, "The agent is paused until you choose."),
            h(
                "div",
                { class: "btn-row" },
                h(
                    "button",
                    {
                        type: "button",
                        class: "btn btn-primary",
                        disabled: st.sending || st.answered === p.id,
                        "data-chat-approve": true,
                        onclick: () => act("approve", { permid: p.id }),
                    },
                    "Approve"
                ),
                h(
                    "button",
                    {
                        type: "button",
                        class: "btn",
                        disabled: st.sending || st.answered === p.id,
                        "data-chat-deny": true,
                        onclick: () => deny(p.id),
                    },
                    "Deny"
                )
            )
        );
    }

    // where each row that opens sits in the view, by its key
    function toggleTops() {
        const top = body.getBoundingClientRect().top;
        const els = [...body.querySelectorAll("[data-toggle]")];
        return new Map(els.map((el) => [el.dataset.toggle, el.getBoundingClientRect().top - top]));
    }

    // how far a redraw moved the reader's place: the shift of the nearest row above it that is still there, else of the
    // first one below. A long transcript drops its oldest lines, which would otherwise pull the rest up.
    function shiftSince(before) {
        const after = toggleTops();
        const kept = [...before].filter(([key]) => after.has(key));
        const [key, top] = kept.filter(([, t]) => t <= 0).pop() ?? kept[0] ?? [];
        return key == null ? 0 : after.get(key) - top;
    }

    function drawBody({ follow = true } = {}) {
        const stick = follow && body.scrollHeight - body.scrollTop - body.clientHeight < STICK_PX;
        const before = toggleTops();
        const focused = body.contains(document.activeElement) ? document.activeElement.dataset.toggle : null;
        const rows = st.agent ? view.rows(chatLayout(st.agent, st.lines)) : [];
        if (st.agent?.permission) {
            rows.push(permissionBlock(st.agent.permission));
        }
        if (st.notice) {
            rows.push(h("div", { class: "notice", role: "status" }, st.notice));
        }
        body.replaceChildren(...rows);
        if (focused) {
            body.querySelector(`[data-toggle="${CSS.escape(focused)}"]`)?.focus({ preventScroll: true });
        }
        body.scrollTop = stick ? body.scrollHeight : body.scrollTop + shiftSince(before);
    }

    // opening a row at the end of the chat must not scroll its head away
    function toggle(key) {
        if (!st.open.delete(key)) {
            st.open.add(key);
        }
        drawBody({ follow: false });
    }

    function syncSend() {
        const c = st.agent ? composerFor(st.agent) : null;
        send.disabled = !c || c.disabled || st.sending || box.value.trim() === "";
    }

    function drawFooter() {
        const c = st.agent ? composerFor(st.agent) : null;
        box.placeholder = c?.placeholder ?? "";
        box.disabled = !c || c.disabled;
        boxLabel.textContent = c?.label ?? "";
        stop.hidden = !c?.stop;
        stop.disabled = st.sending;
        note.replaceChildren(
            ...(c?.note
                ? [
                      c.note,
                      st.agent.state === "asking"
                          ? h("button", { type: "button", class: "link", onclick: ui.onBack }, "Back to the list")
                          : null,
                  ].filter(Boolean)
                : [])
        );
        note.hidden = !c?.note;
        errorLine.textContent = st.error;
        errorLine.hidden = !st.error;
        syncSend();
    }

    function draw() {
        if (st.closed) {
            return;
        }
        drawHeader();
        drawBody();
        drawFooter();
    }

    function deny(permid) {
        const text = box.value.trim();
        act("deny", text ? { permid, text } : { permid }, true);
    }

    function onSend() {
        const text = box.value.trim();
        if (!text) {
            return;
        }
        if (st.agent?.permission) {
            deny(st.agent.permission.id);
        } else {
            act("send", { text }, true);
        }
    }

    // posts one action; the box clears only when Arc took it
    async function act(kind, payload, clearsBox = false) {
        st.sending = true;
        st.error = "";
        st.notice = "";
        draw();
        let res = null;
        try {
            res = await post(`${base}/${kind}`, payload);
        } catch {
            // reported below as not reachable
        }
        st.sending = false;
        if (st.closed) {
            return;
        }
        if (res?.ok) {
            st.answered = payload.permid ?? "";
            if (clearsBox) {
                box.value = "";
                box.style.height = "";
            }
        } else if (res?.status === 410) {
            end();
            return;
        } else if (res?.status === 409) {
            const { error } = await res.json();
            st.notice = `Nothing was sent: ${error}.`;
        } else {
            st.error = res
                ? `Not sent: Arc refused it (${res.status || "login expired"}). Try again.`
                : "Not sent: Arc is not reachable. Try again.";
        }
        draw();
    }

    function end() {
        const who = name();
        const a = st.agent;
        close();
        root.replaceChildren(
            h(
                "header",
                { class: "back-head chat-head" },
                backButton(),
                a ? h("div", { class: "chat-who" }, titleBlock()) : null
            ),
            h(
                "main",
                { class: "main main-blank", "data-chat-ended": true },
                h("div", { class: "blank-title" }, "This agent has exited"),
                h("div", { class: "blank-text" }, `${who} exited or its tab closed, so it takes no more messages.`),
                h(
                    "button",
                    { type: "button", class: "link", onclick: ui.onBack },
                    icon(ICON_CHEVRON_LEFT, 14),
                    "Back to the list"
                )
            )
        );
    }

    root.replaceChildren(header, body, footer);
    draw();
    return close;
}
