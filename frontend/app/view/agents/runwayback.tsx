// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0
//
// The way back from a run's stopped lead or worker: Relaunch lead or Resume, with Cancel run beside it where asked,
// and why the last one was refused. Every surface that says an agent stopped draws this one. Like PaneReveal, render
// it unconditionally and pass stopped null once the run is back: a caller that unmounts it defeats the exit and loses
// the refusal of a command still running.

import { useLastShown } from "@/app/element/motionhooks";
import { composerReveal, errorNudge, microFade } from "@/app/element/motiontokens";
import { PaneReveal } from "@/app/element/panereveal";
import { cn } from "@/util/util";
import { useAtomValue } from "jotai";
import { AnimatePresence, motion } from "motion/react";
import { useEffect, useRef, useState, type ComponentPropsWithoutRef } from "react";
import { cancellingRunIdsAtom, confirmCancelRun, relaunchLead, resumeRun } from "./runactions";
import type { StoppedAgent } from "./runstopped";

const WAY_BACK: Record<StoppedAgent["wayBack"], { label: string; busy: string; title: string }> = {
    "relaunch-lead": {
        label: "Relaunch lead",
        busy: "Relaunching…",
        title: "Start a new lead, which takes over the run where it stands",
    },
    resume: { label: "Resume", busy: "Resuming…", title: "Restart the agent in its own session" },
};

const BUTTON =
    "flex-none cursor-pointer whitespace-nowrap rounded-[6px] border px-[9px] py-[3px] text-[12px] font-semibold disabled:cursor-default disabled:opacity-60";
const WAY_BACK_BUTTON = "border-accent/50 bg-accent/12 text-accent-soft enabled:hover:bg-accent/20";
const CANCEL_BUTTON = "border-edge-mid text-secondary enabled:hover:border-error/50 enabled:hover:text-error";

interface RunWayBackProps {
    channelId: string;
    runId: string;
    stopped: StoppedAgent | null | undefined;
    // the workers a cancel would stop, which sizes its confirmation
    liveCount: number;
    cancel?: boolean;
}

// keyed, so a host that moves to another run never carries this one's busy button or refusal over
export function RunWayBack(props: RunWayBackProps) {
    return <WayBack key={props.runId} {...props} />;
}

function WayBack({ channelId, runId, stopped, liveCount, cancel }: RunWayBackProps) {
    const [busy, setBusy] = useState(false);
    // busy disables the button only on the next render, so a second click in the same tick would send again
    const sending = useRef(false);
    const [error, setError] = useState<string | null>(null);
    const cancelling = useAtomValue(cancellingRunIdsAtom).has(runId);
    const down = stopped != null && !stopped.returning;
    // a run that came back leaves its old refusal behind, so the next stop does not open with it
    useEffect(() => {
        if (!down) {
            setError(null);
        }
    }, [down]);
    const shownError = useLastShown(error);
    const wayBack = down ? stopped.wayBack : null;

    const bringBack = async () => {
        if (sending.current) {
            return;
        }
        sending.current = true;
        setBusy(true);
        setError(null);
        try {
            await (wayBack === "relaunch-lead"
                ? relaunchLead(channelId, runId)
                : resumeRun(channelId, runId, stopped.phaseIdx));
        } catch (e) {
            setError(e instanceof Error ? e.message : String(e));
        } finally {
            sending.current = false;
            setBusy(false);
        }
    };
    const cancelRun = () => {
        setError(null);
        confirmCancelRun(channelId, runId, liveCount, setError);
    };
    return (
        // the hosts are rows and tiles that open on a click, which a click in here is not
        <div
            data-run-way-back={runId}
            onClick={(e) => e.stopPropagation()}
            className="inline-flex min-w-0 max-w-full flex-col items-start"
        >
            <div className="flex items-center gap-[6px]">
                <AnimatePresence initial={false}>
                    {wayBack != null ? (
                        <FadeButton
                            key={wayBack}
                            data-way-back={wayBack}
                            title={WAY_BACK[wayBack].title}
                            disabled={busy || cancelling}
                            aria-busy={busy}
                            onClick={() => void bringBack()}
                            className={WAY_BACK_BUTTON}
                        >
                            {busy ? WAY_BACK[wayBack].busy : WAY_BACK[wayBack].label}
                        </FadeButton>
                    ) : null}
                    {cancel && down ? (
                        <FadeButton
                            key="cancel"
                            data-way-back="cancel"
                            title="End this run; its finished work, transcripts and changes are kept"
                            disabled={cancelling}
                            aria-busy={cancelling}
                            onClick={cancelRun}
                            className={CANCEL_BUTTON}
                        >
                            {cancelling ? "Cancelling…" : "Cancel run"}
                        </FadeButton>
                    ) : null}
                </AnimatePresence>
            </div>
            <PaneReveal open={down && error != null} variants={composerReveal} className="max-w-full">
                <motion.div
                    role="alert"
                    data-way-back-error
                    variants={errorNudge}
                    className="max-w-[44ch] pt-[5px] text-[12px] leading-[1.45] break-words whitespace-normal text-error"
                >
                    {shownError}
                </motion.div>
            </PaneReveal>
        </div>
    );
}

function FadeButton({ className, ...rest }: ComponentPropsWithoutRef<typeof motion.button>) {
    return (
        <motion.button
            type="button"
            variants={microFade}
            initial="initial"
            animate="animate"
            exit="exit"
            className={cn(BUTTON, className as string)}
            {...rest}
        />
    );
}
