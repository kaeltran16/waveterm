// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0
import { describe, expect, it } from "vitest";
import { IN_SIGHT, isOutOfSight, nextSight, type SightEvent } from "./windowsight";

const asked: SightEvent = { kind: "asked" };
const replied = (call: number, minimized: boolean): SightEvent => ({ kind: "replied", call, minimized });
const failed = (call: number): SightEvent => ({ kind: "failed", call });
const lock: SightEvent = { kind: "lock", locked: true };
const unlock: SightEvent = { kind: "lock", locked: false };
const input: SightEvent = { kind: "input" };

describe("out of sight", () => {
    it.each<[string, SightEvent[], boolean]>([
        ["starts in sight", [], false],
        ["minimized", [asked, replied(1, true)], true],
        ["restored", [asked, replied(1, true), asked, replied(2, false)], false],
        ["still minimized while the next read is in flight", [asked, replied(1, true), asked], true],
        ["an older reply after a newer one is ignored", [asked, asked, replied(2, false), replied(1, true)], false],
        ["an older reply before the newer one is ignored", [asked, asked, replied(1, true)], false],
        ["a failed read is visible", [asked, replied(1, true), asked, failed(2)], false],
        ["an older failed read is ignored", [asked, asked, replied(2, true), failed(1)], true],
        ["locked", [lock], true],
        ["unlocked", [lock, unlock], false],
        ["input clears a lock whose unlock never came", [lock, input], false],
        ["locked again after input cleared it", [lock, input, lock], true],
        ["input does not clear minimized", [asked, replied(1, true), lock, input], true],
        ["unlocked while minimized stays out of sight", [asked, replied(1, true), lock, unlock], true],
        ["restored behind the lock screen stays out of sight", [lock, asked, replied(1, false)], true],
    ])("%s", (_name, events, want) => {
        expect(isOutOfSight(events.reduce(nextSight, IN_SIGHT))).toBe(want);
    });

    it("keeps the same state on input with nothing to clear, so a pointer move notifies no one", () => {
        expect(nextSight(IN_SIGHT, input)).toBe(IN_SIGHT);
    });
});
