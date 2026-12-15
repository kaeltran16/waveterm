// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

import { globalStore } from "@/app/store/jotaiStore";
import { atom } from "jotai";
import { beforeEach, describe, expect, it } from "vitest";
import type { AgentsViewModel } from "./agents";
import type { AgentVM } from "./agentsviewmodel";
import { docReviewAtom } from "./docreview";
import { openAsk } from "./openask";

const surfaceAtom = atom("jarvis");
const focusIdAtom = atom("other");
const model = { surfaceAtom, focusIdAtom } as unknown as AgentsViewModel;

const asking = (header: string, question: string) =>
    ({ id: "a1", state: "asking", ask: { questions: [{ header, question, options: [] }] } }) as unknown as AgentVM;

describe("openAsk", () => {
    beforeEach(() => {
        globalStore.set(docReviewAtom, null);
        globalStore.set(surfaceAtom, "jarvis");
        globalStore.set(focusIdAtom, "other");
    });
    const landed = () => ({
        review: globalStore.get(docReviewAtom),
        surface: globalStore.get(surfaceAtom),
        focus: globalStore.get(focusIdAtom),
    });

    it.each(["Plan review", "Plan approval"])("opens a %s over the surface you are on", (header) => {
        openAsk(model, asking(header, "docs/plan.md\n- one finding"));
        expect(landed()).toEqual({ review: "a1", surface: "jarvis", focus: "other" });
    });

    it("goes to the agent for any other ask", () => {
        openAsk(model, asking("Wording", "Which line wins?"));
        expect(landed()).toEqual({ review: null, surface: "agent", focus: "a1" });
    });

    it("goes to an agent whose ask has not loaded", () => {
        openAsk(model, { id: "a1", state: "asking" } as AgentVM);
        expect(landed()).toEqual({ review: null, surface: "agent", focus: "a1" });
    });
});
