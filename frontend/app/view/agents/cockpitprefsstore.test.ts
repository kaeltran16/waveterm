// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it, vi } from "vitest";
import {
    coerceFontSize,
    coerceScrollback,
    coerceStartupSurface,
    startupSurfaceOptions,
    vaultPathError,
} from "./cockpitprefsstore";

// the tests never render the cockpit surface, and its component tree is most of this file's import time
vi.mock("./cockpitsurface", () => ({ CockpitSurface: () => null }));

describe("startupSurfaceOptions", () => {
    it("returns the workflow surfaces without the agent surface", () => {
        const opts = startupSurfaceOptions();
        expect(opts).not.toContain("agent");
        expect(opts).not.toContain("settings");
        expect(opts).toContain("cockpit");
        expect(opts).toContain("usage");
    });
});

describe("coerceStartupSurface", () => {
    it.each([
        ["code", "code"],
        ["settings", "settings"],
        ["setup", "setup"],
        ["activity", "sessions"],
        ["radar", "cockpit"],
        ["", "cockpit"],
    ])("coerces %j to %s", (stored, want) => {
        expect(coerceStartupSurface(stored)).toBe(want);
    });
});

describe("coerceFontSize", () => {
    it("parses a valid integer", () => {
        expect(coerceFontSize("14")).toBe(14);
    });
    it("clamps below the minimum", () => {
        expect(coerceFontSize("2")).toBe(6);
    });
    it("clamps above the maximum", () => {
        expect(coerceFontSize("999")).toBe(48);
    });
    it("floors a decimal", () => {
        expect(coerceFontSize("13.7")).toBe(13);
    });
    it("rejects non-numeric input", () => {
        expect(coerceFontSize("abc")).toBeNull();
    });
    it("rejects empty input", () => {
        expect(coerceFontSize("")).toBeNull();
    });
});

describe("coerceScrollback", () => {
    it("parses a valid integer", () => expect(coerceScrollback("5000")).toBe(5000));
    it("clamps below zero", () => expect(coerceScrollback("-10")).toBe(0));
    it("clamps above the max", () => expect(coerceScrollback("999999")).toBe(100000));
    it("floors a decimal", () => expect(coerceScrollback("100.9")).toBe(100));
    it("rejects non-numeric", () => expect(coerceScrollback("abc")).toBeNull());
    it("rejects empty", () => expect(coerceScrollback("")).toBeNull());
});

describe("vaultPathError", () => {
    it("accepts an existing directory", () => expect(vaultPathError({ isdir: true })).toBeNull());
    it("rejects a missing path", () => expect(vaultPathError({ notfound: true })).toBe("Folder not found"));
    it("rejects a file (not a directory)", () => expect(vaultPathError({ isdir: false })).toBe("Not a folder"));
    it("rejects when isdir is absent", () => expect(vaultPathError({})).toBe("Not a folder"));
});
