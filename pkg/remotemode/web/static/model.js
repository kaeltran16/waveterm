// Pure logic of the phone page, with no DOM, so model.test.js can cover it; phone.js draws from it.

const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

const SHOWN_WORDS = {
    "run-land-held": "Land held",
    "dag-blocked": "Blocked",
    "run-unverified": "Unverified",
    "workflow-scan": "Workflow scan",
    "worker-orphan": "Parent ended",
    "initiative-review": "Branch review",
    "initiative-held": "Merge held",
    "chunk-blocked": "Blocked chunk",
};

// claude code has no separate "recommended" flag: by convention it appends this marker to the label
const RECOMMENDED_SUFFIX = /\s*\(recommended\)\s*$/i;

const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

/** Which view the list draws: a failed fetch is unreachable whatever was shown before. */
export function viewState(list, error) {
    if (error) {
        return "unreachable";
    }
    return list.projects.length || list.shown.length ? "main" : "empty";
}

/** The header's counts, e.g. "3 waiting on you · 7 live agents in 3 projects". */
export function countsLine({ projects }) {
    const rows = projects.flatMap((p) => p.rows);
    const waiting = rows.filter((r) => r.waiting).length;
    const agents = rows.filter((r) => r.agent).length;
    const agentProjects = projects.filter((p) => p.rows.some((r) => r.agent)).length;
    const parts = [];
    if (waiting) {
        parts.push(`${waiting} waiting on you`);
    }
    if (agents) {
        const where = plural(agentProjects, "project", "projects");
        parts.push(`${plural(agents, "live agent", "live agents")} in ${where}`);
    }
    return parts.length ? parts.join(" · ") : "No live agents";
}

const STATE_WORDS = { permission: "needs approval", input: "needs input" };

/**
 * The words for an agent's state, the same in the list, the chat and the answer sheet. An agent asking its lead,
 * not the owner, is only "asking".
 */
export function stateWord(state, forOwner = true) {
    if (state === "asking") {
        return forOwner ? "asking you" : "asking";
    }
    return STATE_WORDS[state] ?? state;
}

/** A row's state chip, e.g. "asking you · 4m". A working agent's turn has no age worth reading. */
export function rowStateLabel(row, now) {
    const word = stateWord(row.state, row.waiting);
    return row.state === "working" || !(row.since > 0) ? word : `${word} · ${formatAge(now - row.since)}`;
}

/** What a press in the list that Arc did not take says; status is null when Arc did not answer at all. */
export function refusalNotice(status, error) {
    switch (status) {
        case null:
            return "Nothing was sent: Arc is not reachable.";
        case 0:
            return "Nothing was sent: the login expired.";
        case 409:
            return `Nothing was sent: ${error}.`;
        case 410:
            return "Nothing was sent: the agent has exited.";
        default:
            return `Arc could not do it: ${error || status}.`;
    }
}

/** A wait as "12m", "2h 14m" or "3d". */
export function formatAge(ms) {
    const t = Math.max(0, ms);
    if (t >= DAY) {
        return `${Math.floor(t / DAY)}d`;
    }
    if (t >= HOUR) {
        const m = Math.floor((t % HOUR) / MINUTE);
        return m ? `${Math.floor(t / HOUR)}h ${m}m` : `${Math.floor(t / HOUR)}h`;
    }
    return t < MINUTE ? "<1m" : `${Math.floor(t / MINUTE)}m`;
}

/** The card's foot line for a waiting question: its option count, or how many questions it asks. */
export function optionCountLine(q) {
    const questions = q.questions ?? [];
    if (questions.length > 1) {
        return `${questions.length} questions`;
    }
    const first = questions[0];
    const n = (first?.options ?? []).length;
    if (n === 0) {
        return "Type an answer";
    }
    const count = plural(n, "option", "options");
    return first.multiselect ? `${count} · pick any` : count;
}

/** An option label without the "(Recommended)" marker, and whether it carried one. */
export function splitRecommended(label) {
    return { label: label.replace(RECOMMENDED_SUFFIX, ""), recommended: RECOMMENDED_SUFFIX.test(label) };
}

/**
 * One AgentAnswerItem per question, or null while any question has neither a typed answer nor a pick.
 * Typed text wins over a pick; a prose ask has no native picker, so a pick sends its label as text, as the
 * cockpit's answer bar does. picks[qi] is the array of picked option indexes, texts[qi] the typed line.
 */
export function buildAnswers(questions, picks, texts, prose = false) {
    const answers = [];
    for (let qi = 0; qi < questions.length; qi++) {
        const text = (texts[qi] ?? "").trim();
        const picked = [...(picks[qi] ?? [])].sort((a, b) => a - b);
        if (text) {
            answers.push({ text });
        } else if (picked.length === 0) {
            return null;
        } else if (prose) {
            answers.push({ text: questions[qi].options?.[picked[0]]?.label ?? "" });
        } else {
            answers.push({ selectedindexes: picked });
        }
    }
    return answers;
}

/** What was sent, as the "Sent to <agent>: ..." line shows it. */
export function answerText(questions, answers) {
    return answers
        .flatMap((a, qi) =>
            a.text
                ? [a.text]
                : (a.selectedindexes ?? []).map(
                      (oi) => splitRecommended(questions[qi].options?.[oi]?.label ?? "").label
                  )
        )
        .filter(Boolean)
        .join(", ");
}

/** The word a shown-only row leads with. */
export function shownWord(kind) {
    return SHOWN_WORDS[kind] ?? kind;
}

/** A base64url string (the VAPID public key) as the bytes pushManager.subscribe takes. */
export function base64UrlToBytes(s) {
    const b64 = s
        .replace(/-/g, "+")
        .replace(/_/g, "/")
        .padEnd(Math.ceil(s.length / 4) * 4, "=");
    return Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
}
