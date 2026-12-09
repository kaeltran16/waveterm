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
    it("splits a trailing block whose names contain dashes", () => {
        const text = "look\n\nAttachments (read these files):\n- /tmp/Shot - board - dark.png\n- /tmp/b.log\n";
        expect(splitAttachments(text)).toEqual({ text: "look", paths: ["/tmp/Shot - board - dark.png", "/tmp/b.log"] });
    });
    // seen in audit: each " - " in a name doubled the time to reject a quoted block followed by prose
    it("rejects a quoted block with many dashed names at once", () => {
        const name = Array.from({ length: 26 }, (_, i) => `p${i}`).join(" - ");
        const text = `hi\n\nAttachments (read these files):\n- ${name}\nthen prose`;
        const start = performance.now();
        expect(splitAttachments(text)).toEqual({ text, paths: [] });
        expect(performance.now() - start).toBeLessThan(100);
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
