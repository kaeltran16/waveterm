import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const ORIGIN = "https://arc.example.com";

// runs sw.js, a classic script, against a fake worker scope and gives what tapping a push did
async function tapPush(windows) {
    const did = [];
    const listeners = {};
    const self = {
        location: { origin: ORIGIN },
        addEventListener: (type, fn) => (listeners[type] = fn),
        clients: {
            matchAll: async () =>
                windows.map((url) => ({
                    url,
                    postMessage: (data) => did.push({ url, data }),
                    focus: async () => did.push({ url, focused: true }),
                })),
            openWindow: async (url) => did.push({ opened: url }),
        },
    };
    new Function("self", readFileSync(new URL("./static/sw.js", import.meta.url), "utf8"))(self);
    let done;
    listeners.notificationclick({ notification: { close() {} }, waitUntil: (p) => (done = p) });
    await done;
    return did;
}

describe("tapping a push", () => {
    it("opens the page when none is open", async () => {
        expect(await tapPush(["https://other.example.com/"])).toEqual([{ opened: "/" }]);
    });

    it("sends an open page, here on a chat, to the list and brings it forward", async () => {
        const url = `${ORIGIN}/#agent/tab-a`;
        expect(await tapPush([url])).toEqual([
            { url, data: { open: "list" } },
            { url, focused: true },
        ]);
    });
});
