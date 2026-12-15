import { globalStore } from "@/app/store/jotaiStore";
import { atom, type PrimitiveAtom } from "jotai";
import { useWaveObjectValue } from "../../store/wos";
import { capabilityFor } from "../agents/route";
import { runFinished, workerEnded } from "../agents/runlineage";
import { canEscalate } from "./escalate";
import { cardModelTag, reviewerRouteOf, reviewStateText, taskRoute, type RouteSource } from "./taskroute";

export { routeSourceLabel } from "./taskroute";

// selectedTaskIdAtom is shared by the live graph and its peek. Opening or closing a modal resets
// it through dagmodalstate.ts, while node clicks and keyboard navigation update it directly.
export const selectedTaskIdAtom = atom<string | null>(null) as PrimitiveAtom<string | null>;

// the task under the pointer, and which pane it is under: a graph hover lights its path and its timeline rows,
// a timeline hover only its node
export const hoveredTaskAtom = atom<{ id: string; from: "graph" | "timeline" } | null>(null) as PrimitiveAtom<{
    id: string;
    from: "graph" | "timeline";
} | null>;

// Clears the hover only if `from` set it: each side owns its own, and a hover that began on the other side meanwhile
// is not this one's to clear. Unmounts call it too, since an unmount under the pointer fires no pointer-leave.
export function clearHover(from: "graph" | "timeline"): void {
    if (globalStore.get(hoveredTaskAtom)?.from === from) {
        globalStore.set(hoveredTaskAtom, null);
    }
}

export type DagNodeRoute = {
    source: RouteSource;
    runtime: string;
    model: string; // exact model id; "" when the runtime runs its own default
    resolvedModel: string;
};

export type DagActionRoute = "pick-route" | "merge" | "continue" | "action";

// dagActionRoute is where a node action goes. escalate needs a target model, which only the route picker
// supplies; sent bare, the server rejects it.
export function dagActionRoute(action: string): DagActionRoute {
    switch (action) {
        case "escalate":
            return "pick-route";
        case "merge":
            return "merge";
        case "resolve":
            return "continue";
        default:
            return "action";
    }
}

// dagActionError is the line the detail panel shows for a refused DAG action.
export function dagActionError(action: string, taskId: string, err: unknown): string {
    const reason = err instanceof Error ? err.message : String(err);
    return `${action} ${taskId} failed: ${reason}`;
}

export interface DagViewNode {
    id: string;
    label: string;
    state: string;
    meta: string; // worktree / evidence line
    actions: string[]; // approve | sendback | retry | skip | resolve | merge | escalate
    route: DagNodeRoute;
    tag: string | null; // the card's model tag, when the task runs off the workers model
    review: { state: string; route: string }; // how the review went, and who reviews on which model
}
export interface DagViewEdge {
    source: string;
    target: string;
}

const ACTION_BY_STATE: Record<string, string[]> = {
    "blocked-merge": ["resolve"],
    "verify-failed": ["resolve"],
    failed: ["retry", "skip"],
    stalled: ["retry", "skip"],
    "review-failed": ["approve", "sendback", "retry", "skip"],
};

// mergeReadyIds is the set of tasks a merge can be started from now, read from the digest: a lane merges as
// one, at its tip, and only the engine derives lanes. Empty while the digest is missing or stale, because the
// engine lands merges on its own and a missing button costs nothing.
export function mergeReadyIds(digest: DagStatusDigest | undefined, stale: boolean): Set<string> {
    if (digest == null || stale) return new Set();
    return new Set((digest.tasks ?? []).filter((row) => row.mergestate === "ready").map((row) => row.taskid));
}

// taskActions is what can be done to a task now. The engine refuses every task action on an ended dag, so a button
// for one would only fail.
function taskActions(group: TaskGroup, task: TaskNode, mergeReady: ReadonlySet<string>): string[] {
    if (runFinished({ dag: group, status: group.status })) return [];
    const actions = mergeReady.has(task.id) ? ["merge"] : (ACTION_BY_STATE[task.state] ?? []);
    return canEscalate(task) ? [...new Set([...actions, "escalate"])] : actions;
}

// only a done task's lane merges, and a done task's page offers nothing
const NO_MERGES: ReadonlySet<string> = new Set();

const MOVED_LINE: Record<string, string> = {
    done: "This task finished in another session.",
    skipped: "This task was skipped.",
    cancelled: "This task was cancelled.",
};

// moved says where the task is, on the page of a worker it is no longer with
export type WorkerPageTask = { actions: string[]; moved: string | null };

// workerPageTask is what the page of a task's dead worker, by its run, says and offers of the task. Null leaves the
// page as any other agent's: the worker's own task is done or merged, or the dag does not name it.
export function workerPageTask(group: TaskGroup | undefined, taskId: string, runId: string): WorkerPageTask | null {
    const task = group?.tasks?.find((t) => t.id === taskId);
    if (task == null) return null;
    if (task.runid !== runId) {
        return { actions: [], moved: MOVED_LINE[task.state] ?? "This task runs in another session." };
    }
    return workerEnded(task) ? null : { actions: taskActions(group, task, NO_MERGES), moved: null };
}

// buildViewData maps the persisted group onto graph nodes/edges plus the action set each
// node offers. Pure: the view renders exactly this. mergeReady comes from mergeReadyIds.
export function buildViewData(
    group: TaskGroup,
    owner: Run,
    harnesses: HarnessInfo[],
    mergeReady: ReadonlySet<string>
): { nodes: DagViewNode[]; edges: DagViewEdge[] } {
    const reviewer = reviewerRouteOf(group, owner);
    const reviewerModel = capabilityFor(reviewer.route, harnesses)?.resolvedmodel ?? "unavailable";
    const reviewerLabel = reviewer.custom ? "reviewer route" : "same as lead";
    const ended = runFinished({ dag: group, status: group.status });
    const nodes: DagViewNode[] = group.tasks.map((t) => {
        const branchGone = ended || t.merged || t.state === "skipped" || t.state === "cancelled";
        const { route: effective, source } = taskRoute(t, owner, group);
        const capability = capabilityFor(effective, harnesses);
        return {
            id: t.id,
            label: t.label ?? t.id,
            state: t.state,
            meta: t.runid && !branchGone ? `wave/${t.runid}` : "",
            actions: taskActions(group, t, mergeReady),
            route: {
                source,
                runtime: effective.runtime,
                model: effective.model ?? "",
                resolvedModel: capability?.resolvedmodel ?? "unavailable",
            },
            tag: cardModelTag(t, owner, group),
            review: { state: reviewStateText(t), route: `${reviewerLabel} · ${reviewerModel}` },
        };
    });
    const edges: DagViewEdge[] = [];
    for (const t of group.tasks) {
        for (const d of t.deps ?? []) edges.push({ source: d, target: t.id });
    }
    return { nodes, edges };
}

// useDagGroup subscribes the caller to the live dag object for its oref.
export function useDagGroup(oref: string) {
    return useWaveObjectValue<TaskGroup>(oref);
}
