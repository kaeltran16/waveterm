// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

// Some binding `when(ctx)` predicates (bindings.ts) read state KeyContext does not carry — e.g. the
// Diff surface's compare/filter posture — because ctx is only what the dispatcher needs and a
// predicate is free to read anything live via globalStore. The dispatcher never goes stale from this:
// it re-derives ctx and re-evaluates every predicate on every keydown. A reactive consumer that only
// re-renders on atom subscriptions — the hints footer — has nothing to subscribe to for that state.
//
// Rather than have the footer enumerate those atoms itself (coupling it to whatever a predicate
// happens to read today, so the same staleness returns the next time a predicate is added over a new
// one), watch them here, once, and expose a single version counter. New predicate-only state joins
// PREDICATE_ATOMS below; the footer never changes. Subscribing to the atom itself, not wrapping its
// setters, means every writer is covered automatically — including one outside the atom's own module
// (filessurface.tsx flips diffScopeAtom directly when the picker jumps to a different agent, without
// going through comparestore.ts's enterCompare/leaveCompare). See docs/open-issues.md, "Hints-footer
// staleness".
//
// PREDICATE_ATOMS is hand-maintained — it has to be, since deriving it automatically would mean
// changing every when(ctx) predicate to read through a tracked `get` instead of globalStore.get, which
// is a much larger change than this bug warrants. The risk that creates (an atom added to a predicate
// without a matching entry here) is caught mechanically, not by memory: store.test.ts's "PREDICATE_ATOMS
// completeness" test evaluates every registered predicate's when() over a full KeyContext sweep with
// globalStore.get instrumented, and fails if a predicate reads an atom this list doesn't have, or if
// this list has an atom no predicate reads. Keep that test passing rather than trusting this comment.

import { paletteNotesAtom } from "@/app/cockpit/palette-notesstore";
import { globalStore } from "@/app/store/jotaiStore";
import type { AgentsViewModel } from "@/app/view/agents/agents";
import { brainstormAtom } from "@/app/view/agents/brainstormstore";
import { canvasStateAtom } from "@/app/view/agents/canvasstore";
import { cockpitZoomAtom } from "@/app/view/agents/cockpitsessionstore";
import { escapeMenusOpenAtom } from "@/app/hook/useEscapeClose";
import { compareOnAtom } from "@/app/view/agents/comparestore";
import { fallbackFocusAtom } from "@/app/view/agents/focusfallback";
import { historyFiltersAtom } from "@/app/view/agents/githistorystore";
import { judgeModeAtom, judgeRecordsAtom } from "@/app/view/agents/judgestore";
import {
    memoryApplyingAtom,
    memoryBusyAtom,
    memoryProjectsAtom,
    memoryRowResultsAtom,
    memorySelectedAtom,
} from "@/app/view/agents/memorystore";
import { pickerFlipAtom, viewModeAtom } from "@/app/view/agents/renderedmode";
import { renamingRowAtom } from "@/app/view/agents/rowrenameatom";
import { shellTaskPeekAtom } from "@/app/view/agents/shelltasksstore";
import { focusSubagentAtom } from "@/app/view/agents/subagentsstore";
import { transcriptNavAtom, transcriptPagerAtom } from "@/app/view/agents/transcriptcursorstore";
import { usageLensAtom, usageWorkItemAtom, usageWorkScopeAtom } from "@/app/view/agents/usagestore";
import { cockpitBoardAtom } from "@/app/view/agents/usecockpitkeyboard";
import { HUB_PANE } from "@/app/view/agents/workspacemodel";
import { keyboardSideAtom, workspaceAtom } from "@/app/view/agents/workspacestore";
import { codePeekFocusedAtom } from "@/app/view/code/codepeekstore";
import { boardOwnsEscapeAtom } from "@/app/view/boards/boardstore";
import { codePlainAtom, codeTreeFocusedAtom } from "@/app/view/code/codestore";
import { autonomyPanelOpenAtom } from "@/app/view/jarvis/autonomyladder";
import { chunkMoveAtom, graphPeekOpenAtom, trackerMenuAtom } from "@/app/view/jarvis/jarvisstore";
import { petPeekOpenAtom } from "@/app/view/jarvis/petstore";
import { atom, type Atom, type PrimitiveAtom } from "jotai";
import { listNavAtom } from "./listnav";

export const whenVersionAtom = atom(0) as PrimitiveAtom<number>;

// Every atom reachable from a when(ctx) predicate's evaluation in bindings.ts, direct or through a
// shared helper (e.g. onStage, inCompare, inTree) — audited against every `globalStore.get(...)` call
// site in that file and cross-checked by the completeness test described above.
export const PREDICATE_ATOMS: Atom<unknown>[] = [
    compareOnAtom, // buildFilesBindings: inCompare/inHistory/filtering
    historyFiltersAtom, // buildFilesBindings: filtering
    graphPeekOpenAtom, // onStage (Hub and its pane keys), escapeNavigates
    chunkMoveAtom, // buildJarvisBindings: jarvis:chunk-up / jarvis:chunk-down
    trackerMenuAtom, // jarvis:close-tracker-menu, onPane (Hub's pane keys)
    autonomyPanelOpenAtom, // escapeNavigates
    petPeekOpenAtom, // escapeNavigates
    escapeMenusOpenAtom, // overlay:escape-menu, and the overlay Escapes and pane keys that stand down for it
    codeTreeFocusedAtom, // buildCodeBindings: inTree
    listNavAtom, // buildListNavBindings: active, and canMove for a list with rows
    cockpitBoardAtom, // buildCockpitBindings: the board's keys act only with a stop, d only on a tile
    renamingRowAtom, // buildAgentBindings: subagent:back, shelltask:back
    focusSubagentAtom, // buildAgentBindings: subagent:back, agent:graph-lanes, agent:brainstorm-back
    shellTaskPeekAtom, // buildAgentBindings: shelltask:back, agent:graph-lanes, agent:brainstorm-back
    codePeekFocusedAtom, // buildAgentBindings: codepeek:open/close
    usageLensAtom, // usage:back
    usageWorkScopeAtom, // usage:back
    usageWorkItemAtom, // usage:back
    boardOwnsEscapeAtom, // boards:clear
    cockpitZoomAtom, // buildCockpitBindings, the cockpit:zoom-* keys, and the pane keys' host (panehost.ts)
    keyboardSideAtom, // the pane keys: h, l and Esc read which side has the keyboard
    transcriptNavAtom, // buildAgentBindings: the transcript:* keys
    transcriptPagerAtom, // buildAgentBindings: transcript:page-* on a view with no cursor
    fallbackFocusAtom, // buildAgentBindings: the answer keys stand down on the row the fallback focused
    paletteNotesAtom, // pane:edit-note: only a listed note can be edited
    codePlainAtom, // code:diff and code:blame: a plain directory has no history
    memoryProjectsAtom, // buildMemoryBindings: a, x and u are live only with their button
    memorySelectedAtom,
    memoryApplyingAtom,
    memoryBusyAtom,
    memoryRowResultsAtom,
];

// also for a when() that reads the DOM (agent:insert's drawn input): its owner bumps once the DOM it reads has committed
export function bumpWhenVersion() {
    globalStore.set(whenVersionAtom, (v) => v + 1);
}

for (const predicateAtom of PREDICATE_ATOMS) {
    globalStore.sub(predicateAtom, bumpWhenVersion);
}

// The canvas and brainstorm predicates (buildAgentBindings, and the surface/agent switches in buildGlobalBindings)
// read the focused agent's canvasStateAtom and brainstormAtom: one atom per agent, picked by a model-owned focus
// id, so neither can be a static PREDICATE_ATOMS entry. Whether either shows (agentpanes.ts's paneShown) and the `d`
// bindings read its workspace, view mode and picker flip the same way, and paneShown and Shift+J read its judge
// records and judge mode (judgestore). This follows the focus and re-subscribes them, and watches the terminal roster
// agent:toggle-rail reads; the completeness test counts these atoms and the roster as covered here. The pane keys read
// the shown pane's workspace the same way: the focused agent's, the zoomed session's (followed like the focus, with its
// brainstorm) and Hub's. Returns the unsubscribe.
export function watchFocusedCanvas(model: AgentsViewModel): () => void {
    let unsub = () => {};
    const follow = () => {
        unsub();
        const id = globalStore.get(model.focusIdAtom);
        if (id) {
            const unsubs = [
                canvasStateAtom(id),
                brainstormAtom(id),
                workspaceAtom(id),
                viewModeAtom(id),
                pickerFlipAtom(id),
                judgeRecordsAtom(id),
                judgeModeAtom(id),
            ].map((a) => globalStore.sub(a, bumpWhenVersion));
            unsub = () => unsubs.forEach((u) => u());
        } else {
            unsub = () => {};
        }
        bumpWhenVersion();
    };
    let unsubZoom = () => {};
    const followZoom = () => {
        unsubZoom();
        const zoomed = globalStore.get(cockpitZoomAtom);
        const zoomedAtoms = zoomed ? [workspaceAtom(zoomed), brainstormAtom(zoomed)] : [];
        const zoomedUnsubs = zoomedAtoms.map((a: Atom<unknown>) => globalStore.sub(a, bumpWhenVersion));
        unsubZoom = () => zoomedUnsubs.forEach((u) => u());
    };
    const unsubs = [
        globalStore.sub(model.focusIdAtom, follow),
        globalStore.sub(cockpitZoomAtom, followZoom),
        globalStore.sub(model.terminalsAtom, bumpWhenVersion),
        globalStore.sub(workspaceAtom(HUB_PANE), bumpWhenVersion),
    ];
    follow();
    followZoom();
    return () => {
        unsubs.forEach((u) => u());
        unsub();
        unsubZoom();
    };
}
