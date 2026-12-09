import { describe, expect, it } from "vitest";
import { mergeRateLimitWindows } from "./ratelimitstore";
import { buildUsageRail, countReporting, harnessTotals, railRows } from "./usagerail";
import type { DailyUsage } from "./usagestats";

const now = 1_800_000_000_000;

// a day's harness amounts; pricedTokens defaults to every token priced
function day(
    d: string,
    byHarness: Record<string, { tokens: number; spendUsd: number; pricedTokens?: number }>
): DailyUsage {
    const priced = Object.entries(byHarness).map(([h, v]) => [h, { pricedTokens: v.tokens, ...v }]);
    return { day: d, byHarness: Object.fromEntries(priced), byModel: {} };
}

describe("harnessTotals", () => {
    it("sums tokens and spend per harness across every day in the window", () => {
        const daily = [
            day("2026-09-01", { claude: { tokens: 100, spendUsd: 1 }, codex: { tokens: 40, spendUsd: 0.5 } }),
            day("2026-09-02", { claude: { tokens: 60, spendUsd: 2 } }),
        ];
        expect(harnessTotals(daily)).toEqual({
            claude: { tokens: 160, spendUsd: 3, pricedTokens: 160 },
            codex: { tokens: 40, spendUsd: 0.5, pricedTokens: 40 },
        });
    });
    it("carries priced tokens apart from tokens, so an unpriced harness reads as unpriced", () => {
        const daily = [day("2026-09-01", { codex: { tokens: 40, spendUsd: 0, pricedTokens: 0 } })];
        const row = railRows(buildUsageRail([], daily, [], ["codex"]))[0];
        expect(row).toMatchObject({ tokens: 40, pricedTokens: 0 });
    });
    it("is empty for an empty series", () => {
        expect(harnessTotals([])).toEqual({});
    });
});

describe("buildUsageRail", () => {
    const daily = [
        day("2026-09-01", { claude: { tokens: 1000, spendUsd: 12 }, opencode: { tokens: 30, spendUsd: 0.2 } }),
    ];
    const catalog = ["claude", "codex", "pi"];

    it("splits harnesses with a quota reading from those without", () => {
        const donuts = mergeRateLimitWindows(
            [{ provider: "claude", usage: { fivehourpct: 62, weekpct: 41 } }],
            {},
            now
        );
        const groups = buildUsageRail(["claude", "opencode"], daily, donuts, catalog);
        expect(groups.map((g) => [g.key, g.rows.map((r) => r.harness)])).toEqual([
            ["reporting", ["claude"]],
            ["quiet", ["opencode"]],
        ]);
        expect(countReporting(groups)).toBe(1);
    });

    // a harness that owns real spend must keep its row even with no quota reading — dropping it would
    // make the rail's numbers disagree with the surface totals.
    it("keeps a history-only harness and carries its totals", () => {
        const groups = buildUsageRail(["claude", "opencode"], daily, [], catalog);
        const oc = railRows(groups).find((r) => r.harness === "opencode");
        expect(oc).toMatchObject({ state: "none", tokens: 30, spendUsd: 0.2, pricedTokens: 30 });
        expect(oc?.fivehour).toEqual({});
    });

    it("marks a saved snapshot as saved and carries its capture time", () => {
        const donuts = mergeRateLimitWindows(
            [],
            { codex: { fivehourpct: 28, fivehourreset: now / 1000 + 3600, capturedAt: now - 60_000 } },
            now
        );
        const row = railRows(buildUsageRail([], daily, donuts, catalog)).find((r) => r.harness === "codex");
        expect(row).toMatchObject({ state: "saved", capturedAt: now - 60_000 });
        expect(row?.fivehour.pct).toBe(28);
    });

    // the rail is a union of three sources; a harness present in only one of them still gets exactly
    // one row. Grouping outranks catalog order — a reporting harness sorts above a quiet one whatever
    // the catalog says — so the catalog only orders WITHIN a group.
    it("unions history, quota, and catalog sources without duplicating a harness", () => {
        const donuts = mergeRateLimitWindows([{ provider: "codex", usage: { fivehourpct: 10 } }], {}, now);
        const groups = buildUsageRail(["opencode", "claude"], daily, donuts, catalog);
        expect(groups.map((g) => [g.key, g.rows.map((r) => r.harness)])).toEqual([
            ["reporting", ["codex"]],
            ["quiet", ["claude", "opencode"]],
        ]);
        expect(railRows(groups)).toHaveLength(3);
    });

    it("puts a claude API key donut in the reporting group as apikey", () => {
        const donuts = mergeRateLimitWindows([], {}, now, true);
        const groups = buildUsageRail(["claude"], daily, donuts, catalog);
        expect(groups[0].key).toBe("reporting");
        expect(groups[0].rows.find((r) => r.harness === "claude")).toMatchObject({
            state: "apikey",
            fivehour: {},
            week: {},
        });
    });

    // a pi window keyed by its upstream provider is a quota-only row ranked as pi; pi's history stays on its row
    it("ranks a pi provider window as pi and leaves pi's totals on the pi row", () => {
        const piDaily = [day("2026-09-01", { pi: { tokens: 500, spendUsd: 1 } })];
        const donuts = mergeRateLimitWindows(
            [
                { provider: "amp", usage: { fivehourpct: 5 } },
                { provider: "pi:anthropic", usage: { fivehourpct: 20 } },
            ],
            {},
            now
        );
        const rows = railRows(buildUsageRail(["pi"], piDaily, donuts, catalog));
        expect(rows.map((r) => [r.harness, r.state, r.tokens])).toEqual([
            ["pi:anthropic", "live", 0],
            ["amp", "live", 0],
            ["pi", "none", 500],
        ]);
    });

    it("sorts harnesses outside the catalog last, alphabetically", () => {
        const rows = railRows(buildUsageRail(["zed", "amp", "claude"], [], [], catalog));
        expect(rows.map((r) => r.harness)).toEqual(["claude", "amp", "zed"]);
    });

    it("omits an empty group rather than rendering a header with no rows", () => {
        const donuts = mergeRateLimitWindows([{ provider: "claude", usage: { fivehourpct: 5 } }], {}, now);
        expect(buildUsageRail(["claude"], [], donuts, catalog).map((g) => g.key)).toEqual(["reporting"]);
        expect(buildUsageRail(["opencode"], [], [], catalog).map((g) => g.key)).toEqual(["quiet"]);
        expect(buildUsageRail([], [], [], catalog)).toEqual([]);
    });
});
