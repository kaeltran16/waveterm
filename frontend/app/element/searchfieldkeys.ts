// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

import type { KeyboardEvent } from "react";

// one rule for the surfaces' search fields: Esc clears the search and leaves the field, so the surface's own keys
// act again
export function searchFieldKeys(clear: () => void) {
    return (e: KeyboardEvent<HTMLInputElement>) => {
        if (e.key !== "Escape") {
            return;
        }
        e.preventDefault();
        e.stopPropagation();
        clear();
        e.currentTarget.blur();
    };
}
