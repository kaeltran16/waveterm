// Agent scenario `agent-release`: a closed terminal is garbage collected. A real shell tab is shown until its shell
// prints, then closed; after a forced GC no TermWrap of its block may be left on the JS heap. The block's shell is the
// only thing that runs, and closing the tab ends it.

import { randomUUID } from "node:crypto";
import { closeTabs, focusAgent, makeTab } from "./agent-page-fixtures.mjs";
import { polishNap, polishWaitFor, waveService } from "./scenarios-shared.mjs";

const NAME = "agent-release";
const OUTPUT_WAIT_MS = 30_000;
const CLOSE_WAIT_MS = 10_000;
// the debounced and timed callbacks of a disposed terminal hold it for a moment, so the count is retried
const GC_ATTEMPTS = 20;
const GC_RETRY_MS = 500;
const OBJECT_GROUP = "agent-release";

const VIEW = (tabId) => `document.querySelector('[data-agent-terminal="${tabId}"] [data-term-view]')`;

// evaluates body with tw, the tab's mounted TermWrap or null
const withTermWrap = (tabId, body) => `(() => {
    const view = ${VIEW(tabId)};
    const key = view && Object.keys(view).find((k) => k.startsWith("__reactFiber$"));
    let tw = null;
    for (let f = key ? view[key] : null; f && !tw; f = f.return) {
        if (f.memoizedProps?.model?.termRef?.current?.terminal) tw = f.memoizedProps.model.termRef.current;
    }
    ${body}
})()`;

// tw.loaded with a line on screen: the pane holds its file subject and the shell's output reached it
const shownText = (tabId) =>
    withTermWrap(
        tabId,
        `const b = tw?.loaded ? tw.terminal.buffer.active : null;
        const out = [];
        for (let y = 0; b && y < b.length; y++) out.push(b.getLine(y)?.translateToString(true) ?? "");
        return out.join("\\n").trim();`
    );

// how many TermWraps of the block are on the heap, after a GC. Only the prototype and the result array are held from
// here, and both are released before the next count.
async function countTermWraps(h, protoId, blockId) {
    await h.cdp("HeapProfiler.collectGarbage");
    const { objects } = await h.cdp("Runtime.queryObjects", { prototypeObjectId: protoId, objectGroup: OBJECT_GROUP });
    try {
        const { result, exceptionDetails } = await h.cdp("Runtime.callFunctionOn", {
            objectId: objects.objectId,
            functionDeclaration: "function (id) { return this.filter((t) => t.blockId === id).length; }",
            arguments: [{ value: blockId }],
            returnByValue: true,
        });
        if (exceptionDetails) throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text);
        return result.value;
    } finally {
        await h.cdp("Runtime.releaseObject", { objectId: objects.objectId });
    }
}

export default function (_kit) {
    return [
        {
            name: NAME,
            surface: "agent",
            async arrange(h) {
                const ctx = {};
                await h.goto("agent");
                // a throw past this point still returns ctx, so teardown closes whatever was already made
                try {
                    const term = await makeTab(h, ctx, {
                        label: `release-${randomUUID().slice(0, 8)}`,
                        blockMeta: { view: "term", controller: "shell", "cmd:cwd": "~" },
                        tabMeta: { "session:agent": "terminal" },
                    });
                    ctx.tabId = term.tabId;
                    ctx.blockId = term.blockId;
                } catch (e) {
                    ctx.arrangeError = String(e?.message ?? e);
                }
                return ctx;
            },
            async assert(h, ctx) {
                const step = "a closed terminal leaves no TermWrap";
                if (ctx.arrangeError != null) return [{ step, ok: false, detail: ctx.arrangeError }];

                await focusAgent(h, ctx.tabId);
                const printed = await polishWaitFor(h, `${shownText(ctx.tabId)} !== ""`, OUTPUT_WAIT_MS);
                await h.shot("cdp-shots/agent-release-1-output.png", { step: 0 });
                if (!printed) return [{ step, ok: false, detail: "the terminal showed no output" }];
                const text = await h.ev(shownText(ctx.tabId));

                const { result: proto } = await h.cdp("Runtime.evaluate", {
                    expression: withTermWrap(ctx.tabId, "return Object.getPrototypeOf(tw);"),
                    objectGroup: OBJECT_GROUP,
                });
                const open = await countTermWraps(h, proto.objectId, ctx.blockId);

                await waveService(h, "workspace", "CloseTab", [ctx.workspaceId, ctx.tabId, false]);
                ctx.tabIds = [];
                const unmounted = await polishWaitFor(h, `!${VIEW(ctx.tabId)}`, CLOSE_WAIT_MS);
                let left = await countTermWraps(h, proto.objectId, ctx.blockId);
                for (let i = 1; left > 0 && i < GC_ATTEMPTS; i++) {
                    await polishNap(GC_RETRY_MS);
                    left = await countTermWraps(h, proto.objectId, ctx.blockId);
                }
                await h.shot("cdp-shots/agent-release-2-closed.png", { step: 0 });
                return [
                    {
                        step,
                        // open counts the live one first, so a query that finds nothing cannot pass
                        ok: open === 1 && unmounted && left === 0,
                        detail: JSON.stringify({ output: text.slice(0, 120), open, unmounted, left }),
                    },
                ];
            },
            async teardown(h, ctx) {
                await h.cdp("Runtime.releaseObjectGroup", { objectGroup: OBJECT_GROUP });
                await closeTabs(h, ctx);
                await h.goto("cockpit");
            },
        },
    ];
}
