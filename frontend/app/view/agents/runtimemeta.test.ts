// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it } from "vitest";
import { runtimeMeta } from "./runtimemeta";

describe("runtimeMeta", () => {
    it("maps known providers case-insensitively", () => {
        expect(runtimeMeta("codex").id).toBe("codex");
        expect(runtimeMeta("Codex").id).toBe("codex");
        expect(runtimeMeta("claude").glyph).toBe("✳");
        expect(runtimeMeta("pi").id).toBe("pi");
        expect(runtimeMeta("PI").label).toBe("Pi");
    });

    it("returns an unknown record for unknown/empty providers instead of claude", () => {
        expect(runtimeMeta(undefined).id).toBe("unknown");
        expect(runtimeMeta("mystery").id).toBe("unknown");
        // an agent tab from before opencode support was removed
        expect(runtimeMeta("opencode").id).toBe("unknown");
        expect(runtimeMeta("").id).toBe("unknown");
    });
});
