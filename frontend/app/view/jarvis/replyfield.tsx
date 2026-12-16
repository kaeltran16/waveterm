// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0
//
// A short answer typed where it was asked for: focused when it opens, Enter sends, Shift+Enter breaks the line, Esc
// cancels. An empty answer may be sent. The caller reveals it and says what it answers.

import { FIELD, onEnter } from "@/app/view/agents/brainstormui";
import { cn } from "@/util/util";
import { useEffect, useRef, useState } from "react";
import { SMALL_BTN } from "./briefstyle";

export type ReplyFieldProps = {
    label: string;
    placeholder: string;
    // the send button's words
    send: string;
    busy: boolean;
    onSend: (text: string) => void;
    onCancel: () => void;
    // a caller that outlives the field holds its text; without these the field holds its own
    text?: string;
    onText?: (text: string) => void;
};

export function ReplyField({ label, placeholder, send, busy, onSend, onCancel, text, onText }: ReplyFieldProps) {
    const [own, setOwn] = useState("");
    const value = text ?? own;
    const ref = useRef<HTMLTextAreaElement>(null);
    useEffect(() => {
        const el = ref.current;
        el?.focus();
        el?.setSelectionRange(el.value.length, el.value.length);
    }, []);
    const submit = () => {
        if (!busy) {
            onSend(value.trim());
        }
    };
    const cancel = () => {
        if (!busy) {
            onCancel();
        }
    };
    return (
        <div className="flex flex-col gap-[6px]">
            <textarea
                ref={ref}
                data-reply-field
                aria-label={label}
                rows={2}
                value={value}
                // not disabled: that would drop the focus a refused send returns to
                readOnly={busy}
                placeholder={placeholder}
                onChange={(e) => (onText ?? setOwn)(e.target.value)}
                onKeyDown={(e) => {
                    if (e.key === "Escape" && !e.nativeEvent.isComposing) {
                        e.stopPropagation();
                        cancel();
                        return;
                    }
                    onEnter(e, submit);
                }}
                className={cn(FIELD, "w-full", busy && "opacity-60")}
            />
            <div className="flex items-center justify-end gap-[6px]">
                <button
                    type="button"
                    disabled={busy}
                    onClick={cancel}
                    title="Cancel (Esc)"
                    className={cn(SMALL_BTN, "disabled:cursor-default disabled:opacity-60")}
                >
                    Cancel
                </button>
                <button
                    type="button"
                    data-reply-send
                    disabled={busy}
                    onClick={submit}
                    title={`${send} (Enter)`}
                    className="cursor-pointer rounded-[6px] border border-accent bg-accent px-2 py-[3px] text-[10.5px] font-semibold text-background hover:bg-accenthover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:cursor-default disabled:opacity-60"
                >
                    {send}
                </button>
            </div>
        </div>
    );
}
