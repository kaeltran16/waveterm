// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0
//
// The Run tab's Settings view: the live run's settings, the same on the Agent surface and in Hub. It edits through
// the run sheet's editor (useRunSettingsEditor, saveRunAsDefaults), so it saves what the sheet saves, and draws the
// Run settings dialog's dials. A run whose dag has not loaded gets no controls (the editor's note says so), and an
// ended run states why nothing is reconfigurable.

import { useCopyFeedback } from "@/app/element/copyfeedback";
import { CrossFade } from "@/app/element/crossfade";
import { useChangeFlash } from "@/app/element/motionhooks";
import { errorNudge } from "@/app/element/motiontokens";
import * as WOS from "@/app/store/wos";
import { FOOTER_BTN } from "@/app/view/jarvis/briefprofileview";
import {
    ResolvedNote,
    saveRunAsDefaults,
    USE_FOR_NEW_RUNS_TITLE,
    useRunSettingsEditor,
} from "@/app/view/jarvis/briefrunsheet";
import {
    DEFAULTS_SAVED_NOTICE,
    runSettingsDraft,
    type LinkedGroupRead,
    type RunSettingsDraft,
    type WaitingQuestion,
} from "@/app/view/jarvis/runsettings";
import { Dials, FooterActions, NoteBody } from "@/app/view/jarvis/runsettingsmodal";
import { waitingQuestion } from "@/app/view/jarvis/runsheetmodel";
import { useDagGroup } from "@/app/view/orchestrate/dagstore";
import { cn, fireAndForget } from "@/util/util";
import { useAtomValue } from "jotai";
import { motion } from "motion/react";
import { useState } from "react";
import { carriesForward, flashKeys, linkedGroupRead } from "./workspacerunsettingsmodel";
import type { RunViewProps } from "./workspaceruntab";

const VIEW = "flex flex-col gap-[22px] px-[18px] pb-[18px] pt-[6px]";
const GHOST_BTN =
    "whitespace-nowrap border border-border bg-surface-raised text-secondary hover:text-primary disabled:opacity-40";
const COPY_LABEL = { idle: "Copy run id", copied: "Copied", failed: "Copy failed" } as const;

export function RunSettingsView(props: RunViewProps) {
    const [run] = WOS.useWaveObjectValue<Run>(WOS.makeORef("run", props.run.runId));
    if (run == null) {
        return (
            <div data-workspace-run-settings className={VIEW}>
                <p className="m-0 text-[12.5px] text-muted">Loading the run…</p>
            </div>
        );
    }
    const dagId = run.dagoref ?? "";
    return dagId !== "" ? (
        <LinkedSettings {...props} settingsRun={run} dagId={dagId} />
    ) : (
        <SettingsBody {...props} settingsRun={run} group={null} groupRead="ready" />
    );
}

// mounted only when the run links a dag, so the WOS subscription always names a real object. The read state is
// carried whole: a failed or deleted group is not one still loading.
function LinkedSettings({ dagId, ...props }: RunViewProps & { settingsRun: Run; dagId: string }) {
    const oref = WOS.makeORef("dag", dagId);
    const [group, loading] = useDagGroup(oref);
    const errored = useAtomValue(WOS.getWaveObjectErrorAtom(oref));
    return <SettingsBody {...props} group={group ?? null} groupRead={linkedGroupRead(loading, group, errored)} />;
}

function SettingsBody({
    model,
    run: info,
    asks,
    settingsRun: run,
    group,
    groupRead,
}: RunViewProps & { settingsRun: Run; group: TaskGroup | null; groupRead: LinkedGroupRead }) {
    const roster = useAtomValue(model.agentsAtom);
    const waiting = waitingQuestion(run, roster, asks);
    const editor = useRunSettingsEditor(run, group, groupRead, waiting);
    const { note, draft, baseline, resolvedHeader } = editor;
    return (
        <div data-workspace-run-settings className={VIEW}>
            {note != null ? <NoteBody note={note} /> : null}
            {note == null && draft != null && baseline != null ? (
                <>
                    {resolvedHeader != null ? <ResolvedNote header={resolvedHeader} /> : null}
                    <FlashingDials editor={editor} draft={draft} baseline={baseline} waiting={waiting} />
                </>
            ) : null}
            <div className="flex items-center gap-2">
                <CopyRunId id={info.runId} />
                {note == null ? <FooterActions editor={editor} /> : <span className="flex-1" />}
                {note != null && carriesForward(run, editor.state) ? <CarryForward run={run} group={group} /> : null}
            </div>
        </div>
    );
}

// mounted once the dials exist, so the first baseline it sees is the seed and never flashes; a later one is a save
// landing (or the scheduler moving under the user), and washes its own row
function FlashingDials({
    editor,
    draft,
    baseline,
    waiting,
}: {
    editor: ReturnType<typeof useRunSettingsEditor>;
    draft: RunSettingsDraft;
    baseline: RunSettingsDraft;
    waiting: WaitingQuestion | null;
}) {
    const keys = flashKeys(baseline);
    const flash = {
        parallelism: useChangeFlash(keys.parallelism),
        workers: useChangeFlash(keys.workers),
        reviewers: useChangeFlash(keys.reviewers),
        light: useChangeFlash(keys.light),
        approvals: useChangeFlash(keys.approvals),
    };
    return <Dials editor={editor} draft={draft} waiting={waiting} flash={flash} />;
}

function CopyRunId({ id }: { id: string }) {
    const { state, copy } = useCopyFeedback();
    return (
        <button
            type="button"
            data-run-id={id}
            onClick={() => copy(id)}
            title={`Copy run id ${id}`}
            className={cn(FOOTER_BTN, GHOST_BTN)}
        >
            <CrossFade swapKey={state}>{COPY_LABEL[state]}</CrossFade>
        </button>
    );
}

// a finished orchestrator has no dials, so its configuration goes forward from here, as the run sheet's dock does
function CarryForward({ run, group }: { run: Run; group: TaskGroup | null }) {
    const [saving, setSaving] = useState(false);
    const [result, setResult] = useState<{ failed: boolean; text: string; n: number } | null>(null);
    const save = () => {
        setSaving(true);
        setResult(null);
        fireAndForget(async () => {
            try {
                await saveRunAsDefaults(run, runSettingsDraft(run, group));
                setResult({ failed: false, text: DEFAULTS_SAVED_NOTICE, n: 0 });
            } catch (e) {
                setResult((prev) => ({
                    failed: true,
                    text: `Couldn't save to this project's Profile: ${String(e)}`,
                    n: (prev?.n ?? 0) + 1,
                }));
            } finally {
                setSaving(false);
            }
        });
    };
    return (
        <>
            {result == null ? null : result.failed ? (
                // keyed by the failure count, so a second refusal with the same message still nudges
                <motion.span
                    key={result.n}
                    data-run-settings-status="error"
                    variants={errorNudge}
                    initial="initial"
                    animate="animate"
                    className="min-w-0 text-[12px] text-error"
                >
                    {result.text}
                </motion.span>
            ) : (
                <span data-run-settings-status="saved" className="min-w-0 text-[12px] text-success">
                    {result.text}
                </span>
            )}
            <button
                type="button"
                onClick={save}
                disabled={saving}
                title={USE_FOR_NEW_RUNS_TITLE}
                className={cn(FOOTER_BTN, GHOST_BTN)}
            >
                {saving ? "Saving…" : "Use for new runs"}
            </button>
        </>
    );
}
