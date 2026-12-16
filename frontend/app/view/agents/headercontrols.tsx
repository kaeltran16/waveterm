// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0
//
// The native model and permission-mode controls for a live claude session, drawn in the header or in the Rendered
// message box. The model rides /model through the same path as the composer; the permission mode has no command, so
// it types Shift+Tab into the terminal.

import { ContextMenuModel } from "@/app/store/contextmenu";
import { globalStore } from "@/app/store/jotaiStore";
import { RpcApi } from "@/app/store/wshclientapi";
import { TabRpcClient } from "@/app/store/wshrpcutil";
import { stringToBase64 } from "@/util/util";
import { useAtomValue } from "jotai";
import { ChevronDown, ChevronUp } from "lucide-react";
import { useRef } from "react";
import { screenRows } from "../term/termscreen";
import { sendAgentText, toastSendFailure } from "./agentsend";
import type { AgentVM } from "./agentsviewmodel";
import {
    BYPASS_PERMISSION_MODE,
    MODEL_ALIASES,
    modelCommand,
    permissionCycle,
    permissionModeKeys,
    permissionModeLabel,
    screenPermissionMode,
    SHIFT_TAB,
    shownPermissionMode,
    stepToMode,
    type ModeScreen,
} from "./headercontrolsmodel";
import { prettyModel } from "./modellabel";
import {
    autoPermissionSeenAtom,
    getAgentStatusAtom,
    getLastHookAtom,
    getOptimisticPermissionModeAtom,
    getPermissionModeAtom,
    getSeenPermissionModesAtom,
} from "./session-models/agentstatusstore";

const KEY_GAP_MS = 60;
// how long one Shift+Tab gets to show on the terminal's footer, and how often it is read meanwhile
const MODE_MOVE_MS = 1500;
const MODE_POLL_MS = 50;

// hidden on a cramped header, as the view toggle is: the title keeps the room
const CONTROL_CLASS =
    "inline-flex shrink-0 items-center gap-[4px] whitespace-nowrap rounded-[5px] border border-edge-mid bg-surface-raised px-[7px] py-[1px] font-mono text-[10.5px] font-medium text-secondary @max-[560px]:hidden";

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

// one awaited write per key, so a failed write stops the sequence and reverts the optimistic mode
async function typeKeys(blockId: string, keys: string[]): Promise<void> {
    for (let i = 0; i < keys.length; i++) {
        if (i > 0) {
            await sleep(KEY_GAP_MS);
        }
        await RpcApi.ControllerInputCommand(TabRpcClient, { blockid: blockId, inputdata64: stringToBase64(keys[i]) });
    }
}

// the live terminal's footer as stepToMode reads and drives it
function modeScreen(blockId: string): ModeScreen {
    const read = () => screenPermissionMode(screenRows(blockId) ?? []);
    return {
        read,
        press: () => typeKeys(blockId, [SHIFT_TAB]),
        moved: async (from) => {
            const deadline = Date.now() + MODE_MOVE_MS;
            while (Date.now() < deadline) {
                const now = read();
                if (now != null && now !== from) {
                    return now;
                }
                await sleep(MODE_POLL_MS);
            }
            return null;
        },
    };
}

// the model and permission-mode controls' labels and menus, shared by the header and the Rendered message box
function useAgentControls(agent: AgentVM) {
    const blockId = agent.blockId!;
    const oref = `block:${blockId}`;
    const status = useAtomValue(getAgentStatusAtom(oref));
    const reportedMode = useAtomValue(getPermissionModeAtom(oref));
    const lastHook = useAtomValue(getLastHookAtom(oref));
    const optimisticAtom = getOptimisticPermissionModeAtom(oref);
    const optimistic = useAtomValue(optimisticAtom);
    const cycle = permissionCycle(useAtomValue(getSeenPermissionModesAtom(oref)), useAtomValue(autoPermissionSeenAtom));
    // bypass counts for the key math only: it is never offered as a pick
    const picks = cycle.filter((m) => m !== BYPASS_PERMISSION_MODE);
    const busy = useRef(false);
    const mode = shownPermissionMode(optimistic, lastHook?.ts, reportedMode);
    const model = status?.model ? prettyModel(status.model) : (agent.model ?? "");

    const openModelMenu = (e: React.MouseEvent) => {
        const items: ContextMenuItem[] = MODEL_ALIASES.map((alias) => ({
            label: alias,
            click: () => {
                sendAgentText(blockId, modelCommand(alias)).catch((err) => toastSendFailure("Model not changed", err));
            },
        }));
        ContextMenuModel.getInstance().showContextMenu(items, e);
    };

    const hold = (m: string | null) =>
        globalStore.set(
            optimisticAtom,
            m != null ? { mode: m, hookTs: globalStore.get(getLastHookAtom(oref))?.ts } : null
        );

    // steps the terminal by what its footer shows; with no screen to read, it counts the keys from the reported mode
    const changeMode = async (target: string) => {
        if (busy.current) {
            return;
        }
        const screen = modeScreen(blockId);
        const blind = screen.read() == null;
        const keys = blind && mode != null ? permissionModeKeys(cycle, mode, target) : null;
        if (blind && (keys == null || keys.length === 0)) {
            return;
        }
        busy.current = true;
        hold(target);
        try {
            if (keys != null) {
                await typeKeys(blockId, keys);
                return;
            }
            const landed = await stepToMode(screen, target);
            if (landed !== target) {
                hold(landed);
                toastSendFailure(
                    "Permission mode not changed",
                    new Error(
                        landed != null
                            ? `Claude's terminal shows ${permissionModeLabel(landed)}, not ${permissionModeLabel(target)}`
                            : `Claude's terminal did not move on Shift+Tab, so it is not in ${permissionModeLabel(target)}`
                    )
                );
            }
        } catch (err) {
            console.error("permission mode change failed", err);
            hold(null);
        } finally {
            busy.current = false;
        }
    };

    const openModeMenu = (e: React.MouseEvent) => {
        // a Shift+Tab typed in the terminal reports nothing until the next prompt, so the menu checks what the footer shows
        const onScreen = modeScreen(blockId).read();
        if (onScreen != null && onScreen !== mode) {
            hold(onScreen);
        }
        const items: ContextMenuItem[] = picks.map((m) => ({
            label: permissionModeLabel(m),
            type: "radio",
            checked: m === (onScreen ?? mode),
            click: () => void changeMode(m),
        }));
        ContextMenuModel.getInstance().showContextMenu(items, e);
    };

    // bypassPermissions is never a pick and an unknown mode has no way to step around the cycle, so a chip would only
    // be noise
    const changeable = mode != null && picks.includes(mode);
    const modeLabel = changeable ? permissionModeLabel(mode) : "";
    return { model, modeLabel, openModelMenu, openModeMenu };
}

export function HeaderControls({ agent }: { agent: AgentVM }) {
    const { model, modeLabel, openModelMenu, openModeMenu } = useAgentControls(agent);
    const modelLabel = model.toLowerCase();
    return (
        <>
            {modelLabel ? (
                <button
                    type="button"
                    data-header-model
                    aria-label={`Model: ${modelLabel}, change`}
                    onClick={openModelMenu}
                    className={`${CONTROL_CLASS} cursor-pointer hover:border-edge-strong`}
                >
                    {modelLabel}
                    <ChevronDown size={10} aria-hidden />
                </button>
            ) : null}
            {modeLabel ? (
                <button
                    type="button"
                    data-header-permission-mode
                    aria-label={`Permission mode: ${modeLabel}, change`}
                    onClick={openModeMenu}
                    className={`${CONTROL_CLASS} cursor-pointer hover:border-edge-strong`}
                >
                    {modeLabel}
                    <ChevronDown size={10} aria-hidden />
                </button>
            ) : null}
        </>
    );
}

const sentenceCase = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

// the same two controls drawn in the Rendered message box: the model as a pill (its menu opens upward), the mode plain
export function BoxControls({ agent }: { agent: AgentVM }) {
    const { model, modeLabel, openModelMenu, openModeMenu } = useAgentControls(agent);
    return (
        <>
            {model ? (
                <button
                    type="button"
                    data-composer-model
                    aria-label={`Model: ${model}, change`}
                    onClick={openModelMenu}
                    className="inline-flex h-7 shrink-0 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-full border border-edge-strong px-[11px] text-[12.5px] text-secondary hover:bg-surface-hover"
                >
                    {model}
                    <ChevronUp size={11} strokeWidth={2.4} aria-hidden className="text-muted" />
                </button>
            ) : null}
            {modeLabel ? (
                <button
                    type="button"
                    data-composer-permission-mode
                    aria-label={`Permission mode: ${modeLabel}, change`}
                    onClick={openModeMenu}
                    className="inline-flex h-7 shrink-0 cursor-pointer items-center gap-[5px] whitespace-nowrap rounded-[7px] px-2 text-[12.5px] text-ink-mid hover:bg-surface-hover hover:text-secondary"
                >
                    {sentenceCase(modeLabel)}
                    <ChevronDown size={11} strokeWidth={2.4} aria-hidden className="text-muted" />
                </button>
            ) : null}
        </>
    );
}
