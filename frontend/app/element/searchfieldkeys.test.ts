// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

import type { KeyboardEvent } from "react";
import { describe, expect, it, vi } from "vitest";
import { searchFieldKeys } from "./searchfieldkeys";

function press(key: string) {
    const clear = vi.fn();
    const event = {
        key,
        preventDefault: vi.fn(),
        stopPropagation: vi.fn(),
        currentTarget: { blur: vi.fn() },
    };
    searchFieldKeys(clear)(event as unknown as KeyboardEvent<HTMLInputElement>);
    return { clear, ...event };
}

describe("searchFieldKeys", () => {
    it("clears the field, leaves it and keeps the key from anything else on Escape", () => {
        const got = press("Escape");

        expect(got.clear).toHaveBeenCalledTimes(1);
        expect(got.currentTarget.blur).toHaveBeenCalledTimes(1);
        expect(got.preventDefault).toHaveBeenCalled();
        expect(got.stopPropagation).toHaveBeenCalled();
    });

    it.each(["a", "Enter", "ArrowDown"])("leaves %s to the field", (key) => {
        const got = press(key);

        expect(got.clear).not.toHaveBeenCalled();
        expect(got.currentTarget.blur).not.toHaveBeenCalled();
        expect(got.preventDefault).not.toHaveBeenCalled();
    });
});
