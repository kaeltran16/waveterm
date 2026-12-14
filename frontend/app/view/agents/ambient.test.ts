import { describe, expect, it } from "vitest";
import { makeAmbientProvider } from "./ambient";

const DATA: CommandResolveAmbientRtnData = {
    tasks: [
        { id: "task-auth", label: "PROJ-142" },
        { id: "task-shell", label: "drop the electron shell" },
        { id: "task-quiet", label: "QUIET-1" },
    ],
    edges: [
        { oref: "run:r1", dossierid: "task-auth", provenance: "dispatch", bucket: "strong", state: "confirmed" },
        { oref: "run:r1", dossierid: "task-shell", provenance: "structural", bucket: "weak", state: "informing" },
        { oref: "run:r2", dossierid: "task-shell", provenance: "ticket-match", bucket: "medium", state: "confirmed" },
    ],
    decisions: [],
};

const provider = makeAmbientProvider(DATA);

describe("makeAmbientProvider", () => {
    it("tags a run with every dossier it is attributed to, carrying the confidence encoding", () => {
        const tags = provider.tagsFor({ oref: "run:r1" });
        expect(tags.map((t) => t.taskId)).toEqual(["task-auth", "task-shell"]);
        expect(tags[0]).toMatchObject({ label: "PROJ-142", bucket: "strong", state: "confirmed" });
        expect(tags[1]).toMatchObject({ label: "drop the electron shell", bucket: "weak", state: "informing" });
    });

    it("shows no tag for an unattributed object — the fixture always showed something", () => {
        expect(provider.tagsFor({ oref: "run:unknown" })).toEqual([]);
        expect(provider.tagsFor({})).toEqual([]);
    });

    it("resolves a note's [[wikilinks]] to dossier tags and ignores links to non-dossiers", () => {
        const tags = provider.tagsFor({ links: ["task-quiet", "some-memory-note"] });
        expect(tags).toHaveLength(1);
        expect(tags[0]).toMatchObject({ taskId: "task-quiet", label: "QUIET-1", state: "confirmed" });
    });

    it("dedups a task reachable both by edge and by wikilink, keeping the inferred edge", () => {
        const tags = provider.tagsFor({ oref: "run:r1", links: ["task-shell"] });
        expect(tags.map((t) => t.taskId)).toEqual(["task-auth", "task-shell"]);
        expect(tags[1].state).toBe("informing"); // the weak edge, not the wikilink's confirmed
    });

    it("tags a task once when two edges of an object name it, keeping the first", () => {
        const dup = makeAmbientProvider({
            tasks: [{ id: "task-auth", label: "PROJ-142" }],
            edges: [
                {
                    oref: "run:r1",
                    dossierid: "task-auth",
                    provenance: "dispatch",
                    bucket: "strong",
                    state: "confirmed",
                },
                {
                    oref: "run:r1",
                    dossierid: "task-auth",
                    provenance: "structural",
                    bucket: "weak",
                    state: "informing",
                },
            ],
            decisions: [],
        });
        expect(dup.tagsFor({ oref: "run:r1" })).toEqual([
            { label: "PROJ-142", taskId: "task-auth", bucket: "strong", state: "confirmed" },
        ]);
    });

    it("carries a task's ticket on its tags, by edge and by wikilink", () => {
        const ticketed = makeAmbientProvider({
            tasks: [
                { id: "task-a", label: "ship the band", ticket: "PROJ-1739" },
                { id: "task-b", label: "no ticket here" },
            ],
            edges: [
                {
                    oref: "run:r1",
                    dossierid: "task-a",
                    provenance: "ticket-match",
                    bucket: "medium",
                    state: "informing",
                },
                { oref: "run:r1", dossierid: "task-b", provenance: "structural", bucket: "weak", state: "informing" },
            ],
            decisions: [],
        });
        const tags = ticketed.tagsFor({ oref: "run:r1" });
        expect(tags[0].ticket).toBe("PROJ-1739");
        expect(tags[1].ticket).toBeUndefined();
        expect(ticketed.tagsFor({ links: ["task-a"] })[0].ticket).toBe("PROJ-1739");
    });

    it("degrades to nothing before the map loads", () => {
        const empty = makeAmbientProvider(null);
        expect(empty.tagsFor({ oref: "run:r1" })).toEqual([]);
    });
});
