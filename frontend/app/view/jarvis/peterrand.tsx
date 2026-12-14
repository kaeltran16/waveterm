// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0
//
// Somewhere to type. The panel used to say "ask me anything" in prose and offer no input at all, which is
// the same defect as a row that names its own remedy and no button.
//
// Its own file rather than more of petpeek.tsx: the reply streams, which means state and an effect, and the
// peek is a readout of things decided elsewhere.
//
// The destination is the composer's own control now, not a reading of the Jarvis surface — see
// petPeekDestAtom. It states where the reply lands exactly once: the old footer said it three times ("No
// channel selected", "Select a channel to ask Jarvis", "No destination") inside a 90px band.

import { AnchoredMenuPanel, MenuRadioRow, useAnchoredMenu } from "@/app/element/anchoredmenu";
import { useSettle } from "@/app/element/motionhooks";
import { composerReveal, turnTransition, viewFade } from "@/app/element/motiontokens";
import { globalStore } from "@/app/store/jotaiStore";
import { HarnessPicker } from "@/app/view/agents/harnesspicker";
import { harnessPreferenceAtom, harnessesAtom } from "@/app/view/agents/harnessstore";
import { MarkdownMessage } from "@/app/view/agents/markdownmessage";
import { channelProjectLabel } from "@/app/view/agents/projectlabel";
import { projectsAtom } from "@/app/view/agents/projectsstore";
import { cn, fireAndForget } from "@/util/util";
import { useAtomValue } from "jotai";
import { ChevronDown, X } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { useState } from "react";
import { sendErrand } from "./petactrun";
import { petErrandState } from "./peterrandmodel";
import { petErrandAtom, type PetErrand as PetErrandState } from "./petstore";

const REPLY_STATUS: Record<PetErrandState["status"], { dot: string; word: string }> = {
    streaming: { dot: "bg-accent pulse-dot", word: "thinking" },
    done: { dot: "bg-success", word: "replied" },
    error: { dot: "bg-error", word: "failed" },
};

// The reply in its own inset box. Bounded and scrolling inside itself: a reply arriving into a popover must
// not grow the popover, and the queue above must keep its scroll position.
function ErrandReply({ errand }: { errand: PetErrandState }) {
    const status = REPLY_STATUS[errand.status];
    const streaming = errand.status === "streaming";
    const settling = useSettle(errand.status === "done");
    return (
        <motion.div
            variants={composerReveal}
            initial="initial"
            animate="animate"
            exit="exit"
            className={cn(
                "relative mb-2 overflow-hidden rounded-[8px] border border-border bg-surface px-[9px] py-[7px]",
                settling && "animate-[settle_0.5s_ease-out] motion-reduce:animate-none"
            )}
        >
            {/* the streaming flow bar, as on a working agent card: absolute so its leaving never moves the reply */}
            {streaming ? (
                <div className="absolute inset-x-0 top-0 h-[2px] overflow-hidden">
                    <div className="h-full w-[26%] bg-gradient-to-r from-transparent via-accent to-transparent animate-[flowBar_1.9s_linear_infinite] motion-reduce:animate-none" />
                </div>
            ) : null}
            <div className="mb-[3px] flex items-center gap-1.5 font-mono text-[10.5px] text-muted">
                <span className={cn("h-[5px] w-[5px] flex-none rounded-full transition-colors", status.dot)} />
                <span className="flex-1">
                    {errand.runtime} ·{" "}
                    <motion.span key={errand.status} variants={viewFade} initial="initial" animate="animate">
                        {status.word}
                    </motion.span>
                </span>
                {/* not while streaming: the next chunk would write the reply straight back */}
                {!streaming ? (
                    <button
                        type="button"
                        data-pet-errand-dismiss
                        aria-label="Dismiss reply"
                        onClick={() => globalStore.set(petErrandAtom, null)}
                        className="-my-0.5 flex h-5 w-5 flex-none items-center justify-center rounded-[5px] text-muted hover:bg-surface-hover hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                    >
                        <X aria-hidden="true" size={12} strokeWidth={2} />
                    </button>
                ) : null}
            </div>
            <div className="max-h-[180px] overflow-y-auto text-[11.5px] leading-[1.5] text-secondary [overflow-wrap:anywhere]">
                {errand.status === "error" ? (
                    <p className="whitespace-pre-wrap text-error">{errand.text}</p>
                ) : (
                    <>
                        <MarkdownMessage text={errand.text} />
                        {streaming ? <span className="pulse-soft font-mono text-accent">▍</span> : null}
                    </>
                )}
            </div>
        </motion.div>
    );
}

export function PetErrand({
    dest,
    channels,
    onPick,
}: {
    dest: Channel | null;
    channels: Channel[] | null;
    onPick: (oid: string) => void;
}) {
    const errand = useAtomValue(petErrandAtom);
    const pref = useAtomValue(harnessPreferenceAtom);
    const harnesses = useAtomValue(harnessesAtom);
    const [draft, setDraft] = useState("");

    const busy = errand?.status === "streaming";
    const state = petErrandState({
        channel: dest != null,
        draft,
        busy,
        runtime: pref.route?.runtime ?? "",
        saving: pref.saving,
        harnesses,
    });
    const options = channels ?? [];
    const placeholder =
        dest == null ? "No project to send to yet" : busy ? "Jarvis is thinking" : "Ask Jarvis anything";

    const send = () => {
        const prompt = draft.trim();
        if (!prompt || state.submitDisabled || dest == null) {
            return;
        }
        setDraft("");
        fireAndForget(() => sendErrand(dest.oid, state.runtime, prompt));
    };

    return (
        <div data-pet-composer className="flex flex-none flex-col border-t border-border p-2.5">
            {/* initial={false}: opening the peek on a standing reply shows it, only a new ask reveals one */}
            <AnimatePresence initial={false}>
                {errand != null ? <ErrandReply key="reply" errand={errand} /> : null}
            </AnimatePresence>

            {/* One sentence above the field rather than a row of controls below it: who answers and where the
                reply lands are picked once and left alone, so they read as a caption of the field, not as
                controls competing with it for the row. pl-[6px] plus the first span's pl-[5px] puts the
                caption's text on the field's text (10px padding + 1px border). */}
            <div
                data-pet-errand-line
                className="mb-[5px] flex min-h-5 flex-wrap items-center gap-[2px] pl-[6px] text-[11px] text-muted"
            >
                <span className="pl-[5px]">Answered by</span>
                <HarnessPicker operation="consult" placement="top-start" />
                {options.length > 0 && dest != null ? (
                    <DestinationMenu dest={dest} channels={options} onPick={onPick} />
                ) : null}
            </div>

            <div className="flex items-center gap-1.5">
                <input
                    data-pet-errand-input
                    aria-label="Ask Jarvis"
                    value={draft}
                    onChange={(event) => setDraft(event.target.value)}
                    onKeyDown={(event) => {
                        if (event.key === "Enter") {
                            event.preventDefault();
                            send();
                        }
                    }}
                    disabled={state.inputDisabled}
                    placeholder={placeholder}
                    className="h-8 min-w-0 flex-1 rounded-[8px] border border-border bg-background px-2.5 text-[11.5px] text-secondary placeholder:text-muted focus-visible:border-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/40 disabled:cursor-default disabled:opacity-70"
                />
                <button
                    type="button"
                    onClick={send}
                    disabled={state.submitDisabled}
                    className="h-8 flex-none rounded-[8px] bg-accent px-3.5 text-[11px] font-bold text-background hover:bg-accenthover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:cursor-default disabled:bg-surface-hover disabled:text-muted"
                >
                    Ask
                </button>
            </div>
        </div>
    );
}

// The caption's destination half. One nowrap piece, so a narrow popup wraps "· reply lands in <project>"
// to its own line whole instead of stranding the project name; the name cuts at 150px and the title and
// the menu rows hold it in full, since per-task names run long.
function DestinationMenu({
    dest,
    channels,
    onPick,
}: {
    dest: Channel;
    channels: Channel[];
    onPick: (oid: string) => void;
}) {
    const projects = useAtomValue(projectsAtom);
    const checked = channels.findIndex((channel) => channel.oid === dest.oid);
    const menu = useAnchoredMenu("top-end", checked < 0 ? null : checked);
    const name = channelProjectLabel(dest, projects);

    return (
        <span className="inline-flex min-w-0 items-center gap-[2px] whitespace-nowrap">
            <span>· reply lands in</span>
            <button
                ref={menu.setTrigger}
                {...menu.getTriggerProps()}
                type="button"
                data-pet-errand-dest
                title={`Reply lands in ${name}`}
                aria-label={`Where the reply lands: ${name}`}
                className={cn(
                    "inline-flex h-5 min-w-0 max-w-[150px] cursor-pointer items-center gap-1 rounded-[5px] px-[5px] font-mono text-[10.5px] font-semibold",
                    "hover:bg-surface-hover hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent",
                    menu.open ? "bg-surface-hover text-primary" : "text-secondary"
                )}
            >
                <span className="min-w-0 truncate">{name}</span>
                <ChevronDown
                    aria-hidden="true"
                    size={10}
                    strokeWidth={2.4}
                    style={turnTransition}
                    className={cn(
                        "flex-none text-muted transition-transform motion-reduce:transition-none",
                        menu.open && "rotate-180"
                    )}
                />
            </button>
            <AnchoredMenuPanel menu={menu} label="Reply lands in" className="w-[240px]">
                <div className="max-h-[168px] overflow-y-auto">
                    {channels.map((channel, index) => {
                        const label = channelProjectLabel(channel, projects);
                        const selected = index === checked;
                        return (
                            <MenuRadioRow
                                key={channel.oid}
                                menu={menu}
                                index={index}
                                checked={selected}
                                onPick={() => onPick(channel.oid)}
                                title={label}
                                className="items-center gap-2 py-[7px]"
                            >
                                <span
                                    className={cn(
                                        "min-w-0 flex-1 truncate font-mono text-[11.5px] font-semibold",
                                        selected ? "text-accent" : "text-primary"
                                    )}
                                >
                                    {label}
                                </span>
                            </MenuRadioRow>
                        );
                    })}
                </div>
            </AnchoredMenuPanel>
        </span>
    );
}
