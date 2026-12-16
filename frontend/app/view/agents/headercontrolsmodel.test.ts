import { describe, expect, it } from "vitest";
import {
    MODEL_ALIASES,
    modelCommand,
    permissionCycle,
    permissionModeKeys,
    permissionModeLabel,
    screenPermissionMode,
    shownPermissionMode,
    stepToMode,
} from "./headercontrolsmodel";

const SHIFT_TAB = "\x1b[Z";

describe("permissionCycle", () => {
    it("is default -> acceptEdits -> plan until any session reports auto", () => {
        expect(permissionCycle(new Set(["default", "plan"]), false)).toEqual(["default", "acceptEdits", "plan"]);
    });
    it("walks auto after plan once the session has reported it", () => {
        expect(permissionCycle(new Set(["auto"]), false)).toEqual(["default", "acceptEdits", "plan", "auto"]);
    });
    it("walks auto in a session that has not reported it once another session has", () => {
        expect(permissionCycle(new Set(["default"]), true)).toEqual(["default", "acceptEdits", "plan", "auto"]);
    });
    it("walks bypassPermissions after plan and before auto once the session has reported it", () => {
        expect(permissionCycle(new Set(["bypassPermissions"]), false)).toEqual([
            "default",
            "acceptEdits",
            "plan",
            "bypassPermissions",
        ]);
        expect(permissionCycle(new Set(["bypassPermissions"]), true)).toEqual([
            "default",
            "acceptEdits",
            "plan",
            "bypassPermissions",
            "auto",
        ]);
    });
});

describe("permissionModeKeys", () => {
    const three = permissionCycle(new Set(), false);
    const four = permissionCycle(new Set(["auto"]), false);

    it("types one shift+tab per step around the default -> acceptEdits -> plan cycle", () => {
        expect(permissionModeKeys(three, "default", "plan")).toEqual([SHIFT_TAB, SHIFT_TAB]);
        expect(permissionModeKeys(three, "plan", "default")).toEqual([SHIFT_TAB]);
        expect(permissionModeKeys(three, "default", "acceptEdits")).toEqual([SHIFT_TAB]);
        expect(permissionModeKeys(three, "acceptEdits", "default")).toEqual([SHIFT_TAB, SHIFT_TAB]);
    });
    it("steps through auto when it is in the cycle", () => {
        expect(permissionModeKeys(four, "plan", "default")).toEqual([SHIFT_TAB, SHIFT_TAB]);
        expect(permissionModeKeys(four, "auto", "default")).toEqual([SHIFT_TAB]);
        expect(permissionModeKeys(four, "default", "auto")).toEqual([SHIFT_TAB, SHIFT_TAB, SHIFT_TAB]);
    });
    it("steps through bypassPermissions in a session that reported it", () => {
        const bypass = permissionCycle(new Set(["bypassPermissions", "default"]), false);
        const both = permissionCycle(new Set(["bypassPermissions", "default"]), true);
        expect(permissionModeKeys(bypass, "plan", "default")).toEqual([SHIFT_TAB, SHIFT_TAB]);
        expect(permissionModeKeys(both, "plan", "default")).toEqual([SHIFT_TAB, SHIFT_TAB, SHIFT_TAB]);
        expect(permissionModeKeys(both, "acceptEdits", "default")).toEqual([
            SHIFT_TAB,
            SHIFT_TAB,
            SHIFT_TAB,
            SHIFT_TAB,
        ]);
    });
    it("types nothing when already there", () => {
        expect(permissionModeKeys(three, "plan", "plan")).toEqual([]);
    });
    it("is null when either mode is outside the cycle", () => {
        expect(permissionModeKeys(three, "bypassPermissions", "default")).toBeNull();
        expect(permissionModeKeys(three, "default", "bypassPermissions")).toBeNull();
        expect(permissionModeKeys(three, "auto", "default")).toBeNull();
    });
});

describe("screenPermissionMode", () => {
    const box = ["● Done.", "", "╭────────╮", "│ >      │", "╰────────╯"];
    it.each([
        ["accept edits", [...box, "  ⏵⏵ accept edits on (shift+tab to cycle)"], "acceptEdits"],
        ["plan", [...box, "  ⏸ plan mode on (shift+tab to cycle)", ""], "plan"],
        ["auto", [...box, "  ⏵⏵ auto mode on (shift+tab to cycle)"], "auto"],
        ["bypass", [...box, "  ⏵⏵ bypass permissions on (shift+tab to cycle)"], "bypassPermissions"],
        ["default, which names nothing", [...box, "  ? for shortcuts"], "default"],
        [
            "default, a transcript line quoting a mode above the footer",
            ["plan mode on is next", ...box, "  ? for shortcuts"],
            "default",
        ],
        ["nothing on a blank screen", ["", "  "], null],
    ])("reads %s", (_name, rows, want) => {
        expect(screenPermissionMode(rows as string[])).toBe(want);
    });
});

describe("stepToMode", () => {
    // a TUI walking its cycle one mode per press; frozen, the screen never moves
    const tui = (cycle: string[], at: string, frozen = false) => {
        let i = cycle.indexOf(at);
        const pressed: string[] = [];
        return {
            pressed,
            read: () => cycle[i],
            press: async () => {
                pressed.push(cycle[i]);
                if (!frozen) {
                    i = (i + 1) % cycle.length;
                }
            },
            moved: async (from: string) => (cycle[i] === from ? null : cycle[i]),
        };
    };
    const withAuto = ["default", "acceptEdits", "plan", "auto"];
    it.each([
        ["counts auto in the cycle though no hook reported it", withAuto, "plan", "default", "default", 2],
        ["starts from the screen, not a stale hook", withAuto, "plan", "plan", "plan", 0],
        [
            "stops back where it started when the pick is not in the cycle",
            ["default", "acceptEdits", "plan"],
            "plan",
            "auto",
            "plan",
            3,
        ],
    ])("%s", async (_name, cycle, at, target, ends, presses) => {
        const t = tui(cycle as string[], at as string);
        expect(await stepToMode(t, target as string)).toBe(ends);
        expect(t.pressed.length).toBe(presses);
    });
    it("stops after one press when the screen does not move", async () => {
        const t = tui(withAuto, "default", true);
        expect(await stepToMode(t, "plan")).toBeNull();
        expect(t.pressed.length).toBe(1);
    });
});

describe("shownPermissionMode", () => {
    it("shows the typed mode until a newer hook reports the real one", () => {
        expect(shownPermissionMode({ mode: "plan", hookTs: 5 }, 5, "default")).toBe("plan");
        expect(shownPermissionMode({ mode: "plan", hookTs: 5 }, 6, "acceptEdits")).toBe("acceptEdits");
    });
    it("shows the reported mode with nothing typed", () => {
        expect(shownPermissionMode(null, 5, "default")).toBe("default");
    });
});

describe("permissionModeLabel", () => {
    it("names the cycle's modes and passes an unknown one through", () => {
        expect(permissionModeLabel("default")).toBe("default permissions");
        expect(permissionModeLabel("acceptEdits")).toBe("accept edits");
        expect(permissionModeLabel("plan")).toBe("plan mode");
        expect(permissionModeLabel("bypassPermissions")).toBe("bypassPermissions");
    });
    it("is empty when no mode is known", () => {
        expect(permissionModeLabel(undefined)).toBe("");
    });
});

describe("modelCommand", () => {
    it("is the /model command for an alias", () => {
        expect(modelCommand("opus")).toBe("/model opus");
        expect(MODEL_ALIASES).toEqual(["default", "opus", "sonnet", "haiku"]);
    });
});
