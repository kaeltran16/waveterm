// Draws an agent's transcript (chatmodel.js chatLayout) as the desk's Rendered view does: the same rows, titles and
// folds, in the page's own elements. Every string from the transcript goes in as a text node, never as markup.

import { arcLabel, liveElapsed, replyTree, stepRow } from "./chatmodel.js";
import {
    capText,
    fmtDuration,
    formatTokens,
    moreLinesLabel,
    noticeHead,
    shellRunLines,
    shellRunMarks,
    stepRows,
} from "./projectors.js";

const ICON_CHEVRON_DOWN = '<path d="M6 9l6 6 6-6"></path>';

const baseName = (path) => path.split(/[\\/]/).pop() || path;

/**
 * The transcript's drawing functions. ui carries the page's h and icon; opened is the set of keys of what the reader
 * has opened, and toggle(key) opens or closes one and redraws.
 */
export function transcriptView({ h, icon }, opened, toggle) {
    // one node of a markdown tree (chatmodel.js replyTree) as an element, every value as a text node
    function mdNode(n) {
        const kids = () => (n.children ?? []).flatMap(mdNode);
        switch (n.type) {
            case "text":
                return n.value;
            case "paragraph":
                return h("p", null, kids());
            case "heading":
                return h(`h${n.depth}`, null, kids());
            case "thematicBreak":
                return h("hr");
            case "blockquote":
                return h("blockquote", null, kids());
            case "list":
                return h(n.ordered ? "ol" : "ul", { start: n.ordered && n.start !== 1 ? n.start : null }, kids());
            case "listItem":
                return listItem(n);
            case "table":
                return table(n);
            case "code":
                return h("pre", { class: "reply-code", "data-lang": n.lang || null }, n.value);
            case "emphasis":
                return h("em", null, kids());
            case "strong":
                return h("strong", null, kids());
            case "delete":
                return h("del", null, kids());
            case "highlight":
                return h("mark", null, kids());
            case "inlineCode":
                return h("code", null, n.value);
            case "break":
                return h("br");
            case "link":
                return h("a", { href: n.url, target: "_blank", rel: "noopener noreferrer" }, kids());
            default:
                return n.value ?? kids();
        }
    }

    // a tight item's paragraph is its text, as the cockpit draws it; a task item leads with its box as written
    function listItem(n) {
        const kids = n.children.flatMap((c) =>
            c.type === "paragraph" && !n.spread ? c.children.flatMap(mdNode) : mdNode(c)
        );
        const task = n.checked == null ? null : h("span", { class: "reply-task" }, n.checked ? "[x]" : "[ ]");
        return h("li", null, task, kids);
    }

    function table(n) {
        const row = (r, tag) =>
            h(
                "tr",
                null,
                r.children.map((c, i) => h(tag, { "data-align": n.align?.[i] }, c.children.flatMap(mdNode)))
            );
        const [head, ...body] = n.children;
        const tbody = body.length
            ? h(
                  "tbody",
                  null,
                  body.map((r) => row(r, "td"))
              )
            : null;
        return h("div", { class: "reply-table" }, h("table", null, h("thead", null, row(head, "th")), tbody));
    }

    const markdown = (text, props) => h("div", { class: "reply", ...props }, replyTree(text).children.map(mdNode));

    // a row that opens under itself; draw gives its body, or is null for a row with nothing to open
    function disclosure(key, cls, head, draw) {
        if (!draw) {
            return [h("div", { class: cls }, head)];
        }
        const open = opened.has(key);
        const button = h(
            "button",
            {
                type: "button",
                class: `${cls} opens`,
                "aria-expanded": String(open),
                "data-toggle": key,
                onclick: () => toggle(key),
            },
            head,
            h("span", { class: "chev" }, icon(ICON_CHEVRON_DOWN, 13))
        );
        return open ? [button, draw()] : [button];
    }

    const moreButton = (key, label) =>
        h(
            "button",
            {
                type: "button",
                class: "more-lines",
                "aria-expanded": String(opened.has(key)),
                "data-toggle": key,
                onclick: () => toggle(key),
            },
            label
        );

    const addsDels = (adds, dels) => [
        h("span", { class: "adds" }, `+${adds}`),
        h("span", { class: "dels" }, `−${dels}`),
    ];

    function commandBody(body, key) {
        const all = `${key}:all`;
        const cut = capText(body.output);
        const whole = opened.has(all);
        return h(
            "div",
            { class: "step-body", "data-step-body": "command" },
            h("pre", { class: "step-command" }, body.command),
            body.output.trim() ? h("pre", { class: "step-output" }, whole ? body.output : cut.text) : null,
            body.error ? h("pre", { class: "step-error" }, body.error) : null,
            body.output.trim() || body.error ? null : h("div", { class: "step-none" }, "no output"),
            cut.hidden ? moreButton(all, whole ? "Show less" : moreLinesLabel(cut.hidden)) : null
        );
    }

    const subagentBody = (body) =>
        h(
            "div",
            { class: "step-body", "data-step-body": "subagent" },
            h("div", { class: "sub-line" }, body.line),
            h("div", { class: "sub-outcome", "data-outcome": body.outcome }, body.outcome)
        );

    function fact(f) {
        if (!f) {
            return null;
        }
        return f.kind === "running"
            ? h("span", { class: "step-fact", "data-since": f.since ?? 0 }, liveElapsed(f.since, Date.now()))
            : h("span", { class: "step-fact" }, f.text);
    }

    function stepNode(step, layout) {
        const row = stepRow(step, layout.spawns.get(step.action.toolUseId));
        const key = `step:${layout.keys[step.index]}`;
        const { body } = row;
        const head = [
            step.status === "running" ? h("span", { class: "live-dot", role: "img", "aria-label": "Running" }) : null,
            row.title ? h("span", { class: "step-title" }, row.title) : null,
            row.mono ? h("span", { class: "step-mono" }, row.mono) : null,
            row.background ? h("span", { class: "step-tag" }, "background") : null,
            row.note ? h("span", { class: "step-note" }, row.note) : null,
            row.adds != null ? addsDels(row.adds, row.dels) : [],
            row.edits ? h("span", { class: "step-note" }, `${row.edits} edits`) : null,
            fact(row.fact),
        ].flat();
        return h(
            "div",
            { class: "step", "data-chat-step": step.action.verb, "data-status": step.status },
            disclosure(
                key,
                "step-head",
                head,
                body && (() => (body.kind === "command" ? commandBody(body, key) : subagentBody(body)))
            )
        );
    }

    const thought = (text) => markdown(text, { class: "reply thought", "data-chat-thought": true });

    function stepBox(steps, thoughts, layout) {
        const rows = stepRows(steps, thoughts).map((row) => {
            if (row.kind === "thought") {
                return h("div", { class: "step" }, thought(row.text));
            }
            if (row.kind === "images") {
                const head = h("span", { class: "step-title" }, `Read ${row.steps.length} images`);
                return h("div", { class: "step" }, h("div", { class: "step-head" }, head));
            }
            return stepNode(row.step, layout);
        });
        return h("div", { class: "steps" }, rows);
    }

    function turn(item, layout) {
        const rows = () => item.items.flatMap((i) => draw(i, layout));
        if (item.live) {
            return rows();
        }
        const { durationMs, phrase, adds, dels, failed } = item.fold;
        const head = [
            h("span", { class: "turn-time" }, durationMs == null ? "Worked" : `Worked for ${fmtDuration(durationMs)}`),
            phrase ? h("span", { class: "turn-phrase" }, `· ${phrase}`) : null,
            adds || dels ? addsDels(adds, dels) : [],
            failed ? h("span", { class: "turn-failed" }, `✗ ${failed} failed`) : null,
        ].flat();
        return h(
            "div",
            { class: "turn", "data-chat-fold": true },
            disclosure(`turn:${layout.keys[item.startIndex]}`, "turn-head", head, () =>
                h("div", { class: "turn-body" }, rows())
            )
        );
    }

    const chip = (name) => h("span", { class: "file-chip", title: name }, name);

    function userRow(item) {
        const chips = [
            ...(item.images ?? []).map((_, i) => chip(`Pasted image ${i + 1}`)),
            ...[...(item.imagePaths ?? []), ...(item.filePaths ?? [])].map((p) => chip(baseName(p))),
        ];
        return h(
            "div",
            { class: "bubble" },
            item.text ? h("div", { "data-chat-user": true }, item.text) : null,
            chips.length ? h("div", { class: "chips", "data-chat-chips": true }, chips) : null
        );
    }

    const commandRow = ({ name, args, isSkill, output }) =>
        h(
            "div",
            { class: "cmd", "data-chat-command": isSkill ? "skill" : "command" },
            h(
                "span",
                { class: "cmd-chip" },
                isSkill ? h("span", { class: "cmd-skill", "aria-hidden": "true" }, "✦") : null,
                h("span", { class: "cmd-name" }, name),
                args ? h("span", { class: "cmd-args" }, args) : null
            ),
            output ? h("pre", { class: "cmd-output" }, output) : null
        );

    function compactionRow(item, key) {
        const { preTokens, postTokens, trigger, summary } = item;
        const tokens =
            preTokens != null && postTokens != null
                ? `${formatTokens(preTokens)} → ${formatTokens(postTokens)} tokens`
                : "";
        const line = ["Context compacted", tokens, trigger].filter(Boolean).join(" · ");
        return h(
            "div",
            { "data-chat-compaction": true },
            disclosure(
                `compaction:${key}`,
                "event",
                h("span", { class: "event-text" }, line),
                summary && (() => markdown(summary, { class: "reply panel" }))
            )
        );
    }

    function notificationRow(item, key) {
        const { label, text, word } = noticeHead(item);
        const opens = item.result || (item.notice && item.summary.includes("\n"));
        const head = [
            h("span", { class: "row-label" }, label),
            text ? h("span", { class: "row-text" }, text) : null,
            word ? h("span", { class: "row-word" }, word) : null,
        ];
        return h(
            "div",
            {
                class: item.notice ? "note-row quiet" : "note-row",
                "data-chat-notice": true,
                "data-status": item.status,
            },
            disclosure(
                `notice:${key}`,
                "row-head",
                head,
                opens &&
                    (() =>
                        h(
                            "div",
                            { class: "panel" },
                            item.notice ? markdown(item.summary) : null,
                            item.result ? markdown(item.result) : null
                        ))
            )
        );
    }

    function arcRow({ message }, key) {
        const head = [
            h("span", { class: "row-label" }, arcLabel(message)),
            h("span", { class: "row-text" }, message.text.split("\n")[0]),
        ];
        return h(
            "div",
            { class: "note-row", "data-chat-arc": message.kind },
            disclosure(`arc:${key}`, "row-head", head, () => markdown(message.text, { class: "reply panel" }))
        );
    }

    function shellRow(item, entryKey) {
        const key = `shell:${entryKey}`;
        const running = item.stdout === undefined && item.stderr === undefined;
        const out = shellRunLines(item.stdout, item.stderr, opened.has(key));
        const marks = running ? [{ kind: "running", text: "running" }] : shellRunMarks(item);
        return h(
            "div",
            { class: "shell", "data-chat-shell": true },
            h(
                "div",
                { class: "shell-head" },
                h("span", { class: "shell-bang" }, "!"),
                h("span", { class: "shell-command" }, item.command),
                marks.map((m) => h("span", { class: "shell-mark", "data-mark": m.kind }, m.text))
            ),
            running
                ? null
                : h(
                      "div",
                      { class: "shell-out" },
                      out.total === 0 ? h("div", { class: "step-none" }, "no output") : null,
                      out.stdout.length ? h("pre", { class: "step-output" }, out.stdout.join("\n")) : null,
                      out.stderr.length ? h("pre", { class: "step-error" }, out.stderr.join("\n")) : null,
                      out.showAll || out.showLess
                          ? moreButton(key, out.showLess ? "Show less" : `Show all ${out.total} lines`)
                          : null,
                      item.excluded ? h("div", { class: "step-none" }, "kept out of the model's context") : null
                  )
        );
    }

    // one layout item (transcriptlayout.ts LayoutItem) as its rows
    function draw(item, layout) {
        const key = layout.keys[item.index];
        switch (item.kind) {
            case "turn":
                return turn(item, layout);
            case "steps":
                return stepBox(item.steps, item.thoughts, layout);
            // a wsh change: the desk's card needs the desk, so it reads as the command it was
            case "card":
                return stepBox([item.step], [], layout);
            case "message":
                return markdown(item.text, { "data-chat-reply": true });
            case "thought":
                return thought(item.text);
            case "user":
                return userRow(item);
            case "command":
                return commandRow(item);
            case "compaction":
                return compactionRow(item, key);
            case "notification":
                return notificationRow(item, key);
            case "interrupted":
                return h("div", { class: "event", "data-chat-interrupted": true }, "You interrupted");
            case "shell":
                return shellRow(item, key);
            case "arc":
                return arcRow(item, key);
            default:
                return [];
        }
    }

    function queuedRows(queued) {
        const rows = queued.map((q) =>
            q.command ? commandRow(q.command) : h("div", { class: "bubble", "data-chat-queued": true }, q.text)
        );
        const count = queued.length === 1 ? "Queued" : `${queued.length} queued`;
        return rows.length ? [...rows, h("div", { class: "queued-line" }, count)] : rows;
    }

    return {
        markdown,
        rows: (layout) => [...layout.items.flatMap((i) => draw(i, layout)), ...queuedRows(layout.queued)],
    };
}
