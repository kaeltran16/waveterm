// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it } from "vitest";
import { classifyKind, splitAttachments } from "./attachmentsblock";

describe("splitAttachments", () => {
    it("returns text without the block unchanged", () => {
        const text = "just a prompt\n\n- not a block";
        expect(splitAttachments(text)).toEqual({ text, paths: [] });
    });
    it("leaves a header followed by prose in the text", () => {
        const text = "Attachments (read these files):\n- /tmp/a.png\n\nthen do the thing";
        expect(splitAttachments(text)).toEqual({ text, paths: [] });
    });
});

describe("classifyKind", () => {
    it("classifies by image mime type", () => {
        expect(classifyKind({ name: "x", type: "image/png" })).toBe("image");
    });
    it("classifies by extension when mime is empty", () => {
        expect(classifyKind({ name: "shot.JPG", type: "" })).toBe("image");
    });
    it("classifies non-images as file", () => {
        expect(classifyKind({ name: "error.log", type: "text/plain" })).toBe("file");
    });
});
