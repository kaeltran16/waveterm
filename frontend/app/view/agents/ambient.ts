// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0
//
// Ambient attribution: the real dossier edges from attribution engine D, projected for row task-tags. The
// provider is built over ONE whole-vault ResolveAmbient read (see
// ambientstore) — never a lookup per row. An object with no attribution yields nothing; the ambient layer
// must never invent an edge.

export interface AmbientTag {
    label: string;
    taskId: string;
    bucket: string; // weak | medium | strong
    state: string; // informing | confirmed
    // the label is the record's objective, so two records on one ticket need it to tell them apart
    ticket?: string;
}

// AmbientRef is an object's handle into the attribution map. `oref` covers what D attributes directly —
// a Run. `links` covers vault notes, whose
// attribution is their own [[wikilinks]] to a dossier. Both may be absent: then there is no tag.
export interface AmbientRef {
    oref?: string;
    links?: string[];
}

export interface AmbientProvider {
    tagsFor(ref: AmbientRef): AmbientTag[];
}

// A [[wikilink]] is an authored reference, not an inference — it carries no confidence bucket of its own,
// so it renders at the same weight as a confirmed edge.
const LINK_BUCKET = "strong";
const LINK_STATE = "confirmed";

export function makeAmbientProvider(data: CommandResolveAmbientRtnData | null): AmbientProvider {
    const labels = new Map<string, string>();
    const tickets = new Map<string, string>();
    for (const t of data?.tasks ?? []) {
        labels.set(t.id, t.label);
        if (t.ticket) {
            tickets.set(t.id, t.ticket);
        }
    }
    // spread only when present, so a tag without one stays the same shape it always was
    const ticketOf = (id: string) => (tickets.has(id) ? { ticket: tickets.get(id) } : {});
    const edgesByORef = new Map<string, AmbientEdge[]>();
    for (const e of data?.edges ?? []) {
        const list = edgesByORef.get(e.oref);
        if (list) {
            list.push(e);
        } else {
            edgesByORef.set(e.oref, [e]);
        }
    }
    // Attributed edges first (confidence-descending, as the server ordered them), then wikilinks. Deduped
    // by task: an object reachable both ways is one tag, and the stronger inferred edge wins.
    const tagsFor = (ref: AmbientRef): AmbientTag[] => {
        const out: AmbientTag[] = [];
        const seen = new Set<string>();
        for (const e of (ref.oref ? edgesByORef.get(ref.oref) : undefined) ?? []) {
            if (seen.has(e.dossierid)) continue;
            seen.add(e.dossierid);
            out.push({
                label: labels.get(e.dossierid) ?? e.dossierid,
                taskId: e.dossierid,
                bucket: e.bucket,
                state: e.state,
                ...ticketOf(e.dossierid),
            });
        }
        for (const link of ref.links ?? []) {
            const label = labels.get(link);
            if (label == null || seen.has(link)) continue; // a link to a non-dossier note is not attribution
            seen.add(link);
            out.push({ label, taskId: link, bucket: LINK_BUCKET, state: LINK_STATE, ...ticketOf(link) });
        }
        return out;
    };

    return { tagsFor };
}
