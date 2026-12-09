// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0
//
// Pure derivation for the Usage surface's master-detail rail (handoff redesign:
// Wave-usage-redesign.dc.html artboard 1B). The rail is keyed on HARNESS ("claude" | "codex" | …),
// not on the upstream provider the historical buckets carry ("anthropic" | "openai"): quota windows
// are account-level per harness and the historical scope filter (usageHarnessFilterAtom) is per
// harness too, so the harness is the only key both halves of the surface share. Pure module — no
// React, no Wave runtime imports.

import { rateLimitHarness } from "./agentsviewmodel";
import type { DonutWindow, ProviderDonuts } from "./ratelimitstore";
import type { DailyHarnessUsage, DailyUsage } from "./usagestats";

// "live" = a running agent is reporting now; "saved" = last snapshot from ratelimitstore; "none" =
// this harness has never reported a quota window (pi on a pay-per-token provider has none); "apikey" =
// claude is on the saved API key, so it pays per token and has no window to show.
export type RailState = "live" | "saved" | "none" | "apikey";

export interface UsageRailRow {
    harness: string;
    tokens: number;
    spendUsd: number;
    pricedTokens: number;
    fivehour: DonutWindow;
    week: DonutWindow;
    state: RailState;
    capturedAt?: number; // epoch ms of the snapshot; only when state === "saved"
}

export interface UsageRailGroup {
    key: "reporting" | "quiet";
    label: string;
    rows: UsageRailRow[];
}

// Fold the window's daily series into per-harness totals. `daily` already carries tokens AND spend
// per harness for every day in the loaded window, so the rail needs no second pass over the raw
// buckets — and it stays in lockstep with the chart, which reads the same series.
export function harnessTotals(daily: DailyUsage[]): Record<string, DailyHarnessUsage> {
    const out: Record<string, DailyHarnessUsage> = {};
    for (const d of daily) {
        for (const [harness, v] of Object.entries(d.byHarness)) {
            const cur = out[harness] ?? { tokens: 0, spendUsd: 0, pricedTokens: 0 };
            cur.tokens += v.tokens;
            cur.spendUsd += v.spendUsd;
            cur.pricedTokens += v.pricedTokens;
            out[harness] = cur;
        }
    }
    return out;
}

// One row per harness the cockpit knows about, from three unioned sources: harnesses with buckets in
// the loaded window, harnesses with a quota reading, and (via catalogOrder) the installed-harness
// catalog. A harness with history but no quota still gets a row — it owns real spend, and dropping
// it would make the rail disagree with the totals. Grouped so the two trust zones are visually
// separate: a reading you can act on vs. history only.
export function buildUsageRail(
    harnesses: string[],
    daily: DailyUsage[],
    donuts: ProviderDonuts[],
    catalogOrder: string[]
): UsageRailGroup[] {
    const totals = harnessTotals(daily);
    const byHarness = new Map(donuts.map((d) => [d.provider, d]));
    const keys = [...new Set([...harnesses, ...Object.keys(totals), ...byHarness.keys()])];
    // a pi window keyed by its upstream provider ranks as pi, beside pi's own row
    const rank = (h: string): number => {
        const i = catalogOrder.indexOf(rateLimitHarness(h));
        return i === -1 ? catalogOrder.length : i;
    };
    const rows = keys
        .sort((a, b) => rank(a) - rank(b) || (a < b ? -1 : 1))
        .map<UsageRailRow>((harness) => {
            const t = totals[harness] ?? { tokens: 0, spendUsd: 0, pricedTokens: 0 };
            const d = byHarness.get(harness);
            return {
                harness,
                tokens: t.tokens,
                spendUsd: t.spendUsd,
                pricedTokens: t.pricedTokens,
                fivehour: d?.fivehour ?? {},
                week: d?.week ?? {},
                state: railState(d),
                capturedAt: d?.stale?.capturedAt,
            };
        });
    const groups: UsageRailGroup[] = [];
    const reporting = rows.filter((r) => r.state !== "none");
    const quiet = rows.filter((r) => r.state === "none");
    if (reporting.length > 0) {
        groups.push({ key: "reporting", label: "Reporting", rows: reporting });
    }
    if (quiet.length > 0) {
        groups.push({ key: "quiet", label: "No reading", rows: quiet });
    }
    return groups;
}

function railState(d: ProviderDonuts | undefined): RailState {
    if (d == null) {
        return "none";
    }
    if (d.apiKey) {
        return "apikey";
    }
    return d.stale != null ? "saved" : "live";
}

export function railRows(groups: UsageRailGroup[]): UsageRailRow[] {
    return groups.flatMap((g) => g.rows);
}

export function countReporting(groups: UsageRailGroup[]): number {
    return groups.find((g) => g.key === "reporting")?.rows.length ?? 0;
}
