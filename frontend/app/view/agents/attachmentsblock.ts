// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0
//
// Pure: the "read these files" block that ends a prompt with attachments, and whether a file draws as an image. The
// transcript layout reads both and is bundled into the phone page, so nothing here may import React, RPC or a store.

export const ATTACHMENTS_HEADER = "Attachments (read these files):";

export type AttachmentKind = "image" | "file";

const IMAGE_EXTS = new Set(["png", "jpg", "jpeg", "gif", "webp", "svg", "bmp", "avif", "heic", "heif"]);

// image when the mime says so, else fall back to the extension (dragged/pasted files often have empty type).
export function classifyKind(file: { name: string; type: string }): AttachmentKind {
    if (file.type.startsWith("image/")) {
        return "image";
    }
    const ext = file.name.split(".").pop()?.toLowerCase() ?? "";
    return IMAGE_EXTS.has(ext) ? "image" : "file";
}

// The block must end the text: a header followed by prose is the user's own words, not an attachment list. Each item
// ends at a newline or the text's end, so an item's own " - " is never a place to split it (backtracking on those was
// exponential).
const ATTACHMENTS_BLOCK = new RegExp(
    `(?:^|\\n\\n)${escapeRegExp(ATTACHMENTS_HEADER)}\\n((?:- [^\\n]+(?:\\n|$))+)\\s*$`
);

function escapeRegExp(s: string): string {
    return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

// The reverse of appendAttachments (composerattachments.ts), for drawing what Claude received: the text without its
// trailing block, and the block's paths.
export function splitAttachments(text: string): { text: string; paths: string[] } {
    const m = ATTACHMENTS_BLOCK.exec(text);
    if (m == null) {
        return { text, paths: [] };
    }
    const paths = m[1]
        .split("\n")
        .filter((l) => l.startsWith("- "))
        .map((l) => l.slice(2).trimEnd());
    return { text: text.slice(0, m.index), paths };
}
