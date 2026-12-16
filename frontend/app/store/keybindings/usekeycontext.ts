// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

import { useAtomValue } from "jotai";
import { useEffect, useLayoutEffect, useState } from "react";
import { deriveKeyContext } from "./dispatcher";
import type { KeyContext } from "./types";
import { bumpWhenVersion, whenVersionAtom } from "./whenstate";

// The live KeyContext for a drawn key hint. What a key would do moves with things React does not track: focus
// (`editable` reads document.activeElement) and the state a when() reads beyond ctx (whenstate.ts).
export function useKeyContext(): KeyContext {
    useAtomValue(whenVersionAtom);
    const [, setMoves] = useState(0);
    useEffect(() => {
        const bump = () => setMoves((n) => n + 1);
        window.addEventListener("focusin", bump);
        window.addEventListener("focusout", bump);
        return () => {
            window.removeEventListener("focusin", bump);
            window.removeEventListener("focusout", bump);
        };
    }, []);
    return deriveKeyContext();
}

// for a view a when() looks for in the DOM: the drawn hints are re-read as it mounts, leaves or changes with `drawn`
export function useDrawnForKeys(drawn?: unknown): void {
    useLayoutEffect(() => {
        bumpWhenVersion();
        return bumpWhenVersion;
    }, [drawn]);
}
