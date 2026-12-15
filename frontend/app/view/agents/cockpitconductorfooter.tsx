// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0
//
// A conductor's Cockpit footer: its initiative's chunks as a bar along the top, over two lines, Now and Next
// (cockpitconductorfootermodel.ts). When a chunk lands the next one slides up into Now.

import { useChangeFlash } from "@/app/element/motionhooks";
import { changeFlashClass } from "@/app/element/motiontokens";
import { TickNumber } from "@/app/element/ticknumber";
import { atoms } from "@/app/store/global";
import * as WOS from "@/app/store/wos";
import { cn } from "@/util/util";
import { atom, useAtomValue } from "jotai";
import { AnimatePresence, motion } from "motion/react";
import { useMemo, type ReactNode } from "react";
import { chunkTail, conductorFooter, workCount, type FooterRunRead } from "./cockpitconductorfootermodel";
import type { RunLineTone } from "./cockpitsessionmodel";
import { runWaitAtom } from "./cockpitsessionstore";
import { plural } from "./cockpitsurfacemodel";
import { ambientSlideOf, own, TileBar, TONE_TEXT, type TileFooterProps } from "./cockpittilefooter";
import { chunkParts } from "./conductortile";
import { bareEffortId } from "./initiativecards";
import { runDigestsAtom } from "./runlineagestore";
import { eventTime } from "./sessionstime";

const LINE_PX = 20;
// a stage reads quieter than a run line's, except when it is yours or failed
const STAGE_TEXT: Record<RunLineTone, string> = { ...TONE_TEXT, live: "text-muted", done: "text-muted" };

// each of the conductor's runs as the footer reads it: its wait, digest and dag
function useRunReads(runs: Run[]): Record<string, FooterRunRead> {
    const key = runs.map((r) => `${r.id}:${r.dagoref ?? ""}`).join(",");
    const readsAtom = useMemo(
        () =>
            atom((get) => {
                const digests = get(runDigestsAtom);
                return Object.fromEntries(
                    runs.map((r): [string, FooterRunRead] => [
                        r.id,
                        {
                            wait: get(runWaitAtom(r.id)),
                            digest: digests[r.id],
                            dag: r.dagoref
                                ? get(WOS.getWaveObjectAtom<TaskGroup>(WOS.makeORef("dag", r.dagoref)))
                                : undefined,
                        },
                    ])
                );
            }),
        [key]
    );
    return useAtomValue(readsAtom);
}

interface Line {
    key: string;
    body: ReactNode;
}

export function ConductorFooter({ session, now, openTab, narrow }: TileFooterProps) {
    const effort = session.initiative!;
    const reads = useRunReads(session.runs);
    const m = conductorFooter({ effort, runs: session.runs, reads, helpers: session.helpers ?? 0, now });
    const reduce = useAtomValue(atoms.prefersReducedMotionAtom);
    const transition = ambientSlideOf(reduce);
    // a run turning to wait on you is the change that must catch the eye (moment 14)
    const flashing = useChangeFlash(m.yours) && m.yours && !reduce;
    const nowLine: Line =
        m.now != null
            ? {
                  key: `chunk:${m.now.label}`,
                  body: (
                      <>
                          <span data-footer-chunk className="min-w-0 truncate text-secondary">
                              {m.now.label}
                          </span>
                          {!narrow && (m.now.stage != null || m.now.more > 0) ? (
                              <span data-footer-meta className="shrink-0">
                                  {m.now.stage != null ? (
                                      <span
                                          data-footer-stage={m.now.stage.tone}
                                          className={STAGE_TEXT[m.now.stage.tone]}
                                      >
                                          {m.now.stage.text}
                                      </span>
                                  ) : null}
                                  {m.now.more > 0
                                      ? `${m.now.stage != null ? ", " : ""}${plural(m.now.more, "more chunk")}`
                                      : null}
                              </span>
                          ) : null}
                      </>
                  ),
              }
            : { key: "none", body: <span className="min-w-0 truncate">Nothing in progress</span> };
    const nextLine: Line =
        m.next != null
            ? {
                  key: `chunk:${m.next.label}`,
                  body: (
                      <>
                          <span data-footer-chunk className="min-w-0 truncate text-ink-mid">
                              {m.next.label}
                          </span>
                          {!narrow && m.next.wake != null ? (
                              <span data-footer-meta className="shrink-0">
                                  wakes {eventTime(m.next.wake, now)}
                              </span>
                          ) : null}
                      </>
                  ),
              }
            : { key: "next:none", body: <span className="min-w-0 truncate">Nothing queued</span> };
    return (
        <div data-thumb-footer data-conductor-footer className="flex flex-none flex-col border-t border-border">
            <TileBar parts={chunkParts(effort)} />
            <div
                data-footer-body
                className={cn(
                    "flex gap-2 rounded-[6px] pb-1.5 pl-[11px] pr-[30px] pt-[5px] text-[12px] leading-5 text-muted",
                    flashing && changeFlashClass
                )}
            >
                <div className="w-7 flex-none">
                    <div>Now</div>
                    <div>Next</div>
                </div>
                {/* a line sits at its slot's offset: when a chunk lands, Now leaves upward and Next slides up into
                    its place (moment 18's slide) */}
                <div data-footer-lines className="relative h-10 min-w-0 flex-1 overflow-hidden">
                    <AnimatePresence initial={false}>
                        {[nowLine, nextLine].map((line, slot) => (
                            <motion.div
                                key={line.key}
                                data-footer-line={slot === 0 ? "now" : "next"}
                                data-footer-key={line.key}
                                initial={{ y: 2 * LINE_PX }}
                                animate={{ y: slot * LINE_PX }}
                                exit={{ y: -LINE_PX }}
                                transition={transition}
                                className="absolute inset-x-0 top-0 flex h-5 min-w-0 items-center gap-2 whitespace-nowrap"
                            >
                                {line.body}
                            </motion.div>
                        ))}
                    </AnimatePresence>
                </div>
                <div className="flex flex-none flex-col items-end whitespace-nowrap font-mono text-[11px]">
                    <button
                        type="button"
                        data-footer-chunk-count
                        title="Open the initiative"
                        {...own}
                        onClick={(e) => {
                            e.stopPropagation();
                            openTab({ kind: "initiative", effortId: bareEffortId(effort.oref) });
                        }}
                        className="flex h-5 cursor-pointer items-center hover:text-secondary"
                    >
                        <TickNumber value={m.done} />
                        {chunkTail(m.total, narrow)}
                    </button>
                    <span data-footer-work className="h-5">
                        {workCount(m.runs, m.workers, narrow)}
                    </span>
                </div>
            </div>
        </div>
    );
}
