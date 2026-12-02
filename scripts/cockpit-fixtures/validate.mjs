// Runtime shape check for fixture rosters. Shared by the scenario test and the generator so a
// malformed fixture can never be written/served. Mirrors the fields the cockpit grid relies on
// (frontend/app/view/agents/agentsviewmodel.ts: AgentVM). No type imports — plain runtime checks.

const STATES = new Set(["asking", "working", "idle"]);
// waveobj EffortAuto_* (pkg/waveobj/wtype.go)
const AUTONOMY_STATES = new Set(["kickoff", "auto", "paused", "checkin", "usage", "stopped", "review", "done"]);

// A scenario is a roster array, or { agents, efforts } when it binds initiatives to conductors: efforts are
// EffortSummary records whose autonomy.conductor names a roster agent's tab (frontend/app/view/agents/conductorstore.ts).
export function validateScenario(data) {
    if (Array.isArray(data)) {
        return validateRoster(data);
    }
    if (!Array.isArray(data?.agents)) {
        return { ok: false, errors: ["scenario is neither an array nor { agents, efforts }"] };
    }
    const { errors } = validateRoster(data.agents);
    errors.push(...validateEfforts(data.efforts ?? [], new Set(data.agents.map((a) => a?.id))));
    return { ok: errors.length === 0, errors };
}

function validateEfforts(efforts, agentIds) {
    if (!Array.isArray(efforts)) {
        return ["efforts must be an array"];
    }
    const errors = [];
    efforts.forEach((e, i) => {
        const at = `efforts[${i}]`;
        if (typeof e?.oref !== "string" || !e.oref.startsWith("effort:")) {
            errors.push(`${at} oref must be "effort:<oid>"`);
        }
        if (typeof e?.title !== "string" || e.title === "") {
            errors.push(`${at} title must be a non-empty string`);
        }
        const a = e?.autonomy;
        if (a === undefined) {
            return;
        }
        if (!AUTONOMY_STATES.has(a?.state)) {
            errors.push(`${at} autonomy.state must be one of ${[...AUTONOMY_STATES].join("|")} (got ${JSON.stringify(a?.state)})`);
        }
        const tab = typeof a?.conductor === "string" && a.conductor.startsWith("tab:") ? a.conductor.slice(4) : null;
        if (a?.conductor !== undefined && !agentIds.has(tab)) {
            errors.push(`${at} autonomy.conductor ${JSON.stringify(a.conductor)} names no roster agent's tab`);
        }
    });
    return errors;
}

function validateRoster(records) {
    const errors = [];
    const seen = new Set();
    records.forEach((r, i) => {
        const at = `[${i}]`;
        if (typeof r?.id !== "string" || r.id === "") {
            errors.push(`${at} id must be a non-empty string`);
        } else if (seen.has(r.id)) {
            errors.push(`${at} duplicate id ${r.id}`);
        } else {
            seen.add(r.id);
        }
        if (typeof r?.name !== "string" || r.name === "") {
            errors.push(`${at} name must be a non-empty string`);
        }
        if (!STATES.has(r?.state)) {
            errors.push(`${at} state must be asking|working|idle (got ${JSON.stringify(r?.state)})`);
        }
        // ask is optional even for asking agents (plain-text questions); validate shape only if present
        if (r?.ask !== undefined) {
            const qs = r.ask?.questions;
            if (!Array.isArray(qs) || qs.length === 0) {
                errors.push(`${at} ask.questions must be a non-empty array`);
            } else {
                qs.forEach((q, qi) => {
                    if (typeof q?.question !== "string" || q.question === "") {
                        errors.push(`${at}.questions[${qi}] question must be a non-empty string`);
                    }
                    if (q?.options !== undefined) {
                        if (!Array.isArray(q.options)) {
                            errors.push(`${at}.questions[${qi}] options must be an array`);
                        } else {
                            q.options.forEach((o, oi) => {
                                if (typeof o?.label !== "string" || o.label === "") {
                                    errors.push(`${at}.questions[${qi}].options[${oi}] label must be a non-empty string`);
                                }
                            });
                        }
                    }
                });
            }
        }
    });
    return { ok: errors.length === 0, errors };
}
