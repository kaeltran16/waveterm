// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

import { TO_PAGE, type Binding, type KeyContext } from "@/app/store/keybindings/types";
import { describe, expect, it, vi } from "vitest";
import { THEMES } from "@/app/view/agents/themes";
import {
    buildCommandItems,
    buildExtraItems,
    buildThemeItems,
    cheatsheetGroupOrder,
    commandGroups,
    postCloseContext,
    startDefs,
} from "./palette-commands";

const bind = (over: Partial<Binding> & Pick<Binding, "id" | "keys" | "label">): Binding => ({
    group: "Global",
    layer: "global",
    run: () => {},
    ...over,
});

// The guard shape most cockpit bindings use: only while the user is looking at a surface, not typing
// into a field and not behind a modal.
const navigate = (ctx: KeyContext) => !ctx.editable && !ctx.modalOpen;

describe("postCloseContext", () => {
    it("describes the posture one frame after the palette closes", () => {
        expect(postCloseContext("usage")).toEqual({
            surface: "usage",
            editable: false,
            modalOpen: false,
            leader: null,
        });
    });
    it("passes a navigate guard that the palette's own live context would fail", () => {
        const live: KeyContext = { surface: "usage", editable: true, modalOpen: true, leader: null };
        expect(navigate(postCloseContext("usage"))).toBe(true);
        expect(navigate(live)).toBe(false);
    });
});

describe("buildCommandItems", () => {
    const ctx = postCloseContext("usage");

    it("omits bindings tagged paletteHidden", () => {
        const items = buildCommandItems([bind({ id: "list:next", keys: "j", label: "Next item", paletteHidden: true })], ctx);
        expect(items).toEqual([]);
    });

    it("omits bindings whose guard rejects the post-close context", () => {
        const items = buildCommandItems(
            [bind({ id: "only-code", keys: "Ctrl:s", label: "Save", when: (c) => c.surface === "code" })],
            ctx
        );
        expect(items).toEqual([]);
    });

    it("keeps bindings with no guard at all", () => {
        const items = buildCommandItems([bind({ id: "new-agent", keys: "Ctrl:n", label: "New agent" })], ctx);
        expect(items.map((i) => i.key)).toEqual(["new-agent"]);
    });

    it("collapses same-labelled bindings, keeping the leader sequence", () => {
        const items = buildCommandItems(
            [
                bind({ id: "cycle-agent-next", keys: "Ctrl:Tab", label: "Next agent" }),
                bind({ id: "agent:next", keys: "ArrowRight", label: "Next agent" }),
                bind({ id: "go:next", keys: "g n", label: "Next agent" }),
            ],
            ctx
        );
        expect(items).toHaveLength(1);
        expect(items[0].keys).toBe("g n");
    });

    it("prefers a modifier chord over a bare posture key", () => {
        const items = buildCommandItems(
            [
                bind({ id: "agent:next", keys: "ArrowRight", label: "Next agent" }),
                bind({ id: "cycle-agent-next", keys: "Ctrl:Tab", label: "Next agent" }),
            ],
            ctx
        );
        expect(items[0].keys).toBe("Ctrl:Tab");
    });

    it("runs the binding with the post-close context, not the live one", () => {
        const run = vi.fn();
        const items = buildCommandItems([bind({ id: "x", keys: "Ctrl:x", label: "X", run })], ctx);
        items[0].run();
        expect(run).toHaveBeenCalledWith(ctx);
    });

    it("carries destructive from the binding, and nothing when unset", () => {
        const items = buildCommandItems(
            [
                bind({ id: "code:save", keys: "Ctrl:s", label: "Save", destructive: true }),
                bind({ id: "help", keys: "Shift:?", label: "Keyboard shortcuts" }),
            ],
            ctx
        );
        expect(items.map((i) => [i.key, i.destructive])).toEqual([
            ["code:save", true],
            ["help", undefined],
        ]);
    });

    it("returns the binding's own result from run, so a caller can tell it did not act", () => {
        const items = buildCommandItems([bind({ id: "noop", keys: "z", label: "No-op", run: () => false })], ctx);
        expect(items[0].run()).toBe(false);
    });

    it("reports a binding that hands its key to the page as having done nothing", () => {
        const items = buildCommandItems([bind({ id: "doc", keys: "z", label: "Doc", run: () => TO_PAGE })], ctx);
        expect(items[0].run()).toBe(false);
    });

    it("omits a binding shadowed on its key by a higher layer", () => {
        const items = buildCommandItems(
            [
                bind({ id: "low", keys: "x", label: "Low", layer: "surface" }),
                bind({ id: "high", keys: "x", label: "High", layer: "view" }),
            ],
            ctx
        );
        expect(items.map((i) => i.key)).toEqual(["high"]);
    });
});

describe("buildExtraItems", () => {
    const deps = () => ({ openNewProject: vi.fn() });

    it("offers the chordless modal and one drill row each for themes and open brainstorms", () => {
        const items = buildExtraItems(deps());
        expect(items.map((i) => [i.key, i.drill])).toEqual([
            ["cmd:new-project", undefined],
            ["cmd:theme", "theme"],
            ["cmd:resume-brainstorm", "brainstorm"],
        ]);
    });
    it("carries no chord", () => {
        expect(buildExtraItems(deps()).every((i) => i.keys == null)).toBe(true);
    });
    it("opens New project", () => {
        const d = deps();
        buildExtraItems(d)[0].run();
        expect(d.openNewProject).toHaveBeenCalled();
    });
});

describe("startDefs", () => {
    it("adds Scan workflow in the home project, with its meta, verb and echo", () => {
        const scan = startDefs("waveterm").find((d) => d.id === "scan");
        expect(scan).toEqual({
            id: "scan",
            title: "Scan workflow",
            meta: "#waveterm",
            verb: "Start",
            echo: "Starts a scan, opens Usage › Workflow",
        });
    });
    it("has no Scan workflow without a home project", () => {
        expect(startDefs(null).map((d) => d.id)).toEqual(["run", "agent", "initiative"]);
        expect(startDefs("").map((d) => d.id)).not.toContain("scan");
    });
});

describe("commandGroups", () => {
    const row = (group: string) => ({ group });

    it("puts the current surface's own group first, labelled as this surface", () => {
        const groups = commandGroups([row("Global"), row("Diff"), row("Help"), row("Navigation")], "files");
        expect(groups.map((g) => g.label)).toEqual(["Diff · this surface", "Global", "Navigation", "Help"]);
    });
    it("keeps a group outside the fixed order rather than dropping it", () => {
        const groups = commandGroups([row("Global"), row("Brief")], "usage");
        expect(groups.map((g) => g.label)).toEqual(["Global", "Brief"]);
    });
    it("lists groups outside the fixed order alphabetically", () => {
        const groups = commandGroups([row("Zeta"), row("Global"), row("Alpha"), row("Mid")], "usage");
        expect(groups.map((g) => g.label)).toEqual(["Global", "Alpha", "Mid", "Zeta"]);
    });
});

describe("cheatsheetGroupOrder", () => {
    const groups = ["Global", "Agent", "Diff", "Cockpit", "Navigation"];
    it("puts the Cockpit group first on the cockpit", () => {
        expect(cheatsheetGroupOrder(groups, "cockpit")).toEqual(["Cockpit", "Agent", "Diff", "Global", "Navigation"]);
    });
    it("maps a surface key to its group name: files leads with Diff", () => {
        expect(cheatsheetGroupOrder(groups, "files")).toEqual(["Diff", "Agent", "Cockpit", "Global", "Navigation"]);
    });
    it("sorts alphabetically on a surface with no group of its own", () => {
        expect(cheatsheetGroupOrder(groups, "usage")).toEqual(["Agent", "Cockpit", "Diff", "Global", "Navigation"]);
    });
});

describe("buildThemeItems", () => {
    it("lists every theme with four swatches and marks the current one", () => {
        const items = buildThemeItems("carbon");
        expect(items).toHaveLength(THEMES.length);
        expect(items.every((t) => t.swatch.length === 4)).toBe(true);
        expect(items.filter((t) => t.current).map((t) => t.id)).toEqual(["carbon"]);
    });
});
