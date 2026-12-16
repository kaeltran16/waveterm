// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0
//
// Pure logic of the header's model and permission-mode controls. Claude Code has no command that sets the permission
// mode, so the control types Shift+Tab around the cycle the TUI itself walks.

export const MODEL_ALIASES = ["default", "opus", "sonnet", "haiku"];

const BASE_CYCLE = ["default", "acceptEdits", "plan"];
export const AUTO_PERMISSION_MODE = "auto";
export const BYPASS_PERMISSION_MODE = "bypassPermissions";

export const SHIFT_TAB = "\x1b[Z";

export function modelCommand(alias: string): string {
    return `/model ${alias}`;
}

// The modes Shift+Tab walks in this session, in Claude Code's order: default -> acceptEdits -> plan ->
// bypassPermissions -> auto. Auto sits in it only when the user has it enabled, which no hook states outright; the
// hooks do report the mode itself. Auto is an account/model gate, not per session, so any session ever reporting it
// (autoSeenAnywhere, persisted) puts it in every session's cycle. Bypass is per session (--dangerously-skip-permissions),
// so only this session reporting it counts. The cycle is for key math; the control never offers bypass as a pick.
export function permissionCycle(seenModes: ReadonlySet<string>, autoSeenAnywhere: boolean): string[] {
    const cycle = [...BASE_CYCLE];
    if (seenModes.has(BYPASS_PERMISSION_MODE)) {
        cycle.push(BYPASS_PERMISSION_MODE);
    }
    if (autoSeenAnywhere || seenModes.has(AUTO_PERMISSION_MODE)) {
        cycle.push(AUTO_PERMISSION_MODE);
    }
    return cycle;
}

// the Shift+Tab writes that move the TUI from one mode to another; null when either mode is off the cycle
// (bypassPermissions in a session never seen in it, or a mode this build does not know), where typing blind could
// land anywhere
export function permissionModeKeys(cycle: string[], current: string, target: string): string[] | null {
    const from = cycle.indexOf(current);
    const to = cycle.indexOf(target);
    if (from < 0 || to < 0) {
        return null;
    }
    const steps = (to - from + cycle.length) % cycle.length;
    return Array.from({ length: steps }, () => SHIFT_TAB);
}

// Claude Code's footer names every mode but default under its prompt box ("⏵⏵ accept edits on (shift+tab to cycle)")
const SCREEN_MODES: [RegExp, string][] = [
    [/\baccept edits on\b/, "acceptEdits"],
    [/\bplan mode on\b/, "plan"],
    [/\bbypass permissions on\b/, BYPASS_PERMISSION_MODE],
    [/\bauto mode on\b/, AUTO_PERMISSION_MODE],
];
// the footer is the screen's last few non-blank rows; reading only those keeps a transcript line that quotes a mode out
const FOOTER_ROWS = 3;

// the mode a claude terminal's screen shows: the one its footer names, else default; null for a blank screen
export function screenPermissionMode(rows: string[]): string | null {
    const footer = rows.filter((r) => r.trim() !== "").slice(-FOOTER_ROWS);
    if (footer.length === 0) {
        return null;
    }
    return SCREEN_MODES.find(([re]) => footer.some((r) => re.test(r)))?.[1] ?? "default";
}

// the longest cycle Shift+Tab walks: default, acceptEdits, plan, bypassPermissions, auto
const MAX_MODE_PRESSES = 5;

// what stepToMode drives: the mode on screen, one Shift+Tab, and the mode once the screen moves off `from` (null when it
// does not in time)
export interface ModeScreen {
    read(): string | null;
    press(): Promise<void>;
    moved(from: string): Promise<string | null>;
}

// stepToMode presses Shift+Tab one at a time, reading the screen after each, until the terminal shows target, and returns
// the mode it ends on. The hook-reported mode it does not trust: a Shift+Tab typed in the terminal reports nothing until
// the next prompt, and auto is in the cycle only when the account has it. It stops on a screen that does not move, and
// when the cycle comes back round to where it started, which leaves the terminal in its first mode.
export async function stepToMode(screen: ModeScreen, target: string): Promise<string | null> {
    const start = screen.read();
    let now = start;
    for (let i = 0; i < MAX_MODE_PRESSES && now != null && now !== target; i++) {
        await screen.press();
        now = await screen.moved(now);
        if (now === start) {
            break;
        }
    }
    return now;
}

// a mode the header typed toward, held until the next hook lands with the mode the TUI really has
export interface OptimisticMode {
    mode: string;
    hookTs?: number;
}

export function shownPermissionMode(
    optimistic: OptimisticMode | null,
    lastHookTs: number | undefined,
    reported: string | null
): string | null {
    return optimistic != null && optimistic.hookTs === lastHookTs ? optimistic.mode : reported;
}

const MODE_LABELS: Record<string, string> = {
    default: "default permissions",
    acceptEdits: "accept edits",
    plan: "plan mode",
    auto: "auto mode",
};

export function permissionModeLabel(mode?: string): string {
    if (!mode) {
        return "";
    }
    return MODE_LABELS[mode] ?? mode;
}
