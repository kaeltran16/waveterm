// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

// Every brainstorm action reaches the agent as one line, sent as a prompt; Arc never writes brainstorm.json.

import { pushToast } from "@/app/cockpit/notificationstore";
import { globalStore } from "@/app/store/jotaiStore";
import { RpcApi } from "@/app/store/wshclientapi";
import { TabRpcClient } from "@/app/store/wshrpcutil";
import { newRunPrefillAtom } from "@/app/view/jarvis/newruncontrol";
import type { AgentsViewModel } from "./agents";
import { projectOf, type AgentVM } from "./agentsviewmodel";
import {
    allPicked,
    approveBlocker,
    brainstormLine,
    carriedPicks,
    handoffData,
    runPrefill,
    sendBlocker,
    sendLine,
    sentKind,
    stopsJudge,
    togglePick,
    type BrainstormAction,
    type BrainstormFile,
    type PartPick,
    type SentLine,
} from "./brainstormmodel";
import {
    getBrainstorm,
    recordAnswer,
    shownBrainstormFile,
    updateBrainstorm,
    type AnswerOrigin,
    type AnswerRecord,
    type BrainstormState,
} from "./brainstormstore";
import { routeDesign, tauriDesignAttach, type DesignAttach } from "./designroute";

export type PromptIO = {
    prompt(blockId: string, text: string): Promise<void>;
    stopJudge(blockId: string): Promise<void>;
};

// a session whose arc mod holds a control stream runs the line as a prompt, leaving the user's draft in the
// composer alone; any other session has it typed, as canvas marks are sent
const tauriPromptIO: PromptIO = {
    async prompt(blockId, text) {
        await RpcApi.AgentPromptCommand(TabRpcClient, { blockid: blockId, text });
    },
    async stopJudge(blockId) {
        await RpcApi.BrainstormJudgeStopCommand(TabRpcClient, { blockid: blockId });
    },
};

// a line the person typed in the message box is typed into the terminal, as the box's other lines are: after the
// person's Stop the engine drops a mod's prompts until they type, which would clear the box and lose the line
export const typedPromptIO: PromptIO = {
    async prompt(blockId, text) {
        await RpcApi.AgentPromptCommand(TabRpcClient, { blockid: blockId, text, person: true });
    },
    stopJudge: tauriPromptIO.stopJudge,
};

// the answer a line gives the question open as Arc shows it, or null for a line that answers none (pushback, a guess)
function answerOf(
    action: BrainstormAction,
    shown: BrainstormFile | null,
    line: string,
    origin: AnswerOrigin,
    now: number
): AnswerRecord | null {
    if (shown == null || (action.kind !== "answer" && action.kind !== "builder-answer")) {
        return null;
    }
    const answer = brainstormLine({ kind: "answer", text: action.text }) ?? "";
    if (action.kind === "answer") {
        const q = shown.question;
        return q == null ? null : { line, question: q.n, builder: null, answer, origin, at: now };
    }
    const open = shown.check?.yours.find((y) => y.a == null);
    return open == null ? null : { line, question: null, builder: open.q, answer, origin, at: now };
}

export async function sendBrainstorm(
    agent: AgentVM,
    action: BrainstormAction,
    io: PromptIO = tauriPromptIO,
    now: number = Date.now(),
    origin: AnswerOrigin = "pane"
): Promise<void> {
    const state = getBrainstorm(agent.id);
    const file = state?.file ?? null;
    const picks = state?.picks ?? {};
    const line = sendLine(action, file, picks);
    if (line == null) {
        throw new Error("Nothing to send");
    }
    if (!agent.blockId) {
        throw new Error("This agent has no terminal to send to");
    }
    const shown = shownBrainstormFile(state);
    const blocked = sendBlocker(action, shown);
    if (blocked != null) {
        throw new Error(blocked);
    }
    const answered = answerOf(action, shown, line, origin, now);
    // a judge left running would hold the next approach question's judge, and its result would land for a question
    // already answered
    if (stopsJudge(action, state?.file ?? null, state?.sent != null)) {
        try {
            await io.stopJudge(agent.blockId);
        } catch (e) {
            throw new Error(`Couldn't stop the judge: ${e instanceof Error ? e.message : String(e)}`);
        }
    }
    try {
        await io.prompt(agent.blockId, line);
    } catch (e) {
        throw new Error(`Couldn't send to ${agent.name}: ${e instanceof Error ? e.message : String(e)}`);
    }
    // the agent writes its file once, at the end of its turn: until then the pane says it is writing
    const modifiedMs = getBrainstorm(agent.id)?.modifiedMs ?? null;
    const carried = carriedPicks(action, file, picks);
    const sent: SentLine = { at: now, modifiedMs, kind: sentKind(action) };
    if (Object.keys(carried).length > 0) {
        sent.picks = carried;
    }
    updateBrainstorm(agent.id, (s) => ({ ...s, sent, picks: {} }));
    if (answered != null && state != null) {
        recordAnswer(state.path, answered);
    }
}

// a pick stays in the pane; the one that leaves nothing to settle sends them all
export async function pickPart(
    agent: AgentVM,
    part: string,
    pick: PartPick,
    io: PromptIO = tauriPromptIO,
    now: number = Date.now()
): Promise<void> {
    updateBrainstorm(agent.id, (s) => ({ ...s, picks: togglePick(s.picks, part, pick) }));
    const s = getBrainstorm(agent.id);
    const shown = shownBrainstormFile(s);
    if (s != null && shown != null && shown.working == null && allPicked(shown, s.picks)) {
        await sendBrainstorm(agent, { kind: "settle" }, io, now);
    }
}

// a send with no component to hold an error line (a key, or a run id that lands after the pane is left) reports
// through the cockpit toast, with the refusal's own words
export function reportSendFailure(agentId: string, e: unknown): void {
    console.warn("brainstorm: sending failed", agentId, e);
    const message = e instanceof Error ? e.message : String(e);
    pushToast({ title: "Brainstorm line not sent", message, level: "error" });
}

// the run's id goes back to the agent, which records it in the file: the tree and the pane then show the run
function notifyRun(agent: AgentVM, runId: string, io: PromptIO): void {
    sendBrainstorm(agent, { kind: "run", runId }, io).catch((e) => reportSendFailure(agent.id, e));
}

// Change on the approve bar: the launcher prefilled, with nothing typed into the agent
export function openRunLauncher(
    model: AgentsViewModel,
    agent: AgentVM,
    s: BrainstormState,
    io: PromptIO = tauriPromptIO
): void {
    if (s.file == null) {
        return;
    }
    globalStore.set(newRunPrefillAtom, {
        ...runPrefill(s.file, { projectName: projectOf(agent), cwd: s.cwd }),
        onStarted: (runId: string) => notifyRun(agent, runId, io),
    });
    globalStore.set(model.newRunOpenAtom, true);
}

type Handoff = (data: CommandEffortAutoData) => Promise<unknown>;

// the branch landing checks out the whole project, which a large repo takes longer over than the default rpc timeout
const HANDOFF_TIMEOUT_MS = 180_000;

const tauriHandoff: Handoff = (data) => RpcApi.EffortAutoCommand(TabRpcClient, data, { timeout: HANDOFF_TIMEOUT_MS });

// Hand off on a kickoff: the initiative takes the record first, so a refused hand off leaves the conductor still in its
// kickoff with nothing to read; only once Arc holds it does the conductor hear it is approved and start working
export async function handOffKickoff(
    agent: AgentVM,
    s: BrainstormState,
    io: PromptIO = tauriPromptIO,
    handoff: Handoff = tauriHandoff
): Promise<void> {
    const f = s.file;
    if (f?.kickoff == null) {
        throw new Error("This brainstorm is not a kickoff");
    }
    const blocked = approveBlocker(f);
    if (blocked != null) {
        throw new Error(blocked);
    }
    await handoff(handoffData(f.kickoff));
    await sendBrainstorm(agent, { kind: "approved" }, io);
}

// the agent hears it is approved first, so a line that cannot be sent leaves the launcher closed. A run waiting
// on this session takes the design and starts its lead; any other session gets the launcher
export async function approveAndOpenRun(
    model: AgentsViewModel,
    agent: AgentVM,
    s: BrainstormState,
    io: PromptIO = tauriPromptIO,
    attach: DesignAttach = tauriDesignAttach
): Promise<void> {
    await sendBrainstorm(agent, { kind: "approved" }, io);
    if (s.file == null) {
        return;
    }
    const { spec, prototype } = runPrefill(s.file, { projectName: projectOf(agent), cwd: s.cwd });
    await routeDesign(
        {
            attach,
            onAttached: (_channelId, runId) => notifyRun(agent, runId, io),
            openLauncher: () => openRunLauncher(model, agent, s, io),
        },
        agent.blockId!,
        { spec, prototype }
    );
}
