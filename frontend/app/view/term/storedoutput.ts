// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

// output that arrives during this many reads in a row is a flood, and the terminal takes no keys until it has loaded
const MAX_READS = 10;

export type StoredOutputIO = {
    // the file from offset on and where that read ended, or null when there is no file yet
    read: (offset: number) => Promise<{ data: Uint8Array; end: number } | null>;
    write: (data: Uint8Array) => Promise<void>;
    // whether live output arrived, and was held back, since the last call
    takeHeld: () => boolean;
};

// Writes a terminal's stored output from offset on, reading again while live output arrived during a read. A chunk is
// stored before it is published, so one held back is in the file by the next read; its event says nothing of where,
// so writing the event itself could show it twice.
export async function loadStoredOutput(io: StoredOutputIO, offset: number): Promise<void> {
    for (let reads = 0; reads < MAX_READS; reads++) {
        io.takeHeld();
        const got = await io.read(offset);
        if (got != null) {
            await io.write(got.data);
            offset = got.end;
        }
        if (!io.takeHeld()) {
            return;
        }
    }
}
