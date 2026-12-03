// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0
//
// A conductor's Cockpit footer: its initiative's chunks as a bar along the top, over the run line.

import { ThumbFooter, TileBar, type TileFooterProps } from "./cockpittilefooter";
import { chunkParts } from "./conductortile";

export function ConductorFooter({ session, now }: TileFooterProps) {
    const effort = session.initiative!;
    return (
        <div className="relative flex-none">
            <div className="absolute inset-x-0 top-px">
                <TileBar parts={chunkParts(effort)} />
            </div>
            <ThumbFooter runs={session.runs} now={now} preview={false} chunk={effort.activechunk} />
        </div>
    );
}
