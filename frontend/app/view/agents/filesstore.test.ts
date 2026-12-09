import { globalStore } from "@/app/store/jotaiStore";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const gitChanges = vi.fn();
const gitAgentEdits = vi.fn();
const resolveCwd = vi.fn();
vi.mock("@/app/store/wshclientapi", () => ({
    RpcApi: {
        GitChangesCommand: (...a: any[]) => gitChanges(...a),
        GitAgentEditsCommand: (...a: any[]) => gitAgentEdits(...a),
    },
}));
vi.mock("@/app/store/wshrpcutil", () => ({ TabRpcClient: {} }));
vi.mock("./agentcwdresolve", () => ({ resolveCwd: (...a: any[]) => resolveCwd(...a) }));
const ensureSessionStart = vi.fn();
vi.mock("./agentsessionstore", () => ({ ensureSessionStart: (...a: any[]) => ensureSessionStart(...a) }));

import { scopeKey, type DiffScope } from "./diffscope";
import {
    agentCwdOf,
    consumeFileLink,
    filesErrorAtom,
    filesRefreshFailedAtom,
    filesSelectedPathAtom,
    filesStateAtom,
    loadFilesForScope,
    reloadChanges,
    requestFileLink,
    selectFile,
    startChangesPoll,
} from "./filesstore";
import { treeModeAtom } from "./filetree";
import { HISTORY_RPC_TIMEOUT_MS } from "./historyquery";

const runScopeVal = (id: string, cwd = "/repo", base = "abc123"): DiffScope => ({
    repo: { origin: { kind: "run", runId: id, cwd, baseCommit: base }, label: `run ${base}` },
    range: { kind: "run", runId: id, baseCommit: base },
});
const agentScopeVal = (id: string): DiffScope => ({
    repo: { origin: { kind: "agent", id }, label: id },
    range: { kind: "session", agentId: id },
});
const projectScopeVal = (name: string, path = "/repo"): DiffScope => ({
    repo: { origin: { kind: "project", name, path }, label: name },
    range: { kind: "working" },
});

afterEach(() => {
    gitChanges.mockReset();
    gitAgentEdits.mockReset();
    resolveCwd.mockReset();
    ensureSessionStart.mockReset();
    globalStore.set(filesStateAtom, null);
    globalStore.set(filesSelectedPathAtom, null);
    globalStore.set(filesErrorAtom, false);
    globalStore.set(filesRefreshFailedAtom, false);
});

describe("loadFilesForScope, run range", () => {
    it("threads the base commit as ref into GitChanges and records it as the diff anchor", async () => {
        gitChanges.mockResolvedValue({ isrepo: true, branch: "main", statusz: "M  x.ts\0", numstat: "1\t0\tx.ts\n" });

        await loadFilesForScope(runScopeVal("run-1"));
        // let the fire-and-forget selectFile settle
        await new Promise((r) => setTimeout(r, 0));

        expect(gitChanges).toHaveBeenCalledWith({}, { cwd: "/repo", ref: "abc123", remote: true });
        // the anchor the pane diffs against is this ref, so list and pane cannot disagree
        expect(globalStore.get(filesStateAtom)?.ref).toBe("abc123");
    });
});

describe("loadFilesForScope, session range", () => {
    it("resolves the session-start ts, sends it as sessionstartts, and records the echoed base as the anchor", async () => {
        resolveCwd.mockResolvedValue("/wt");
        ensureSessionStart.mockResolvedValue(1719000000);
        // backend resolved the session-start commit and echoed it back as `ref`
        gitChanges.mockResolvedValue({
            isrepo: true,
            branch: "feat",
            statusz: "M  y.ts\0",
            numstat: "2\t0\ty.ts\n",
            ref: "base9",
        });

        await loadFilesForScope(agentScopeVal("a1"), { transcriptPath: "/t.jsonl" });
        await new Promise((r) => setTimeout(r, 0));

        expect(gitChanges).toHaveBeenCalledWith({}, { cwd: "/wt", sessionstartts: 1719000000, remote: true });
        // the pane diffs against the SAME base the list did, not "" — else pill/list/diff disagree
        expect(globalStore.get(filesStateAtom)?.ref).toBe("base9");
    });

    it("falls back to a live diff (no base) when the session start can't be resolved", async () => {
        resolveCwd.mockResolvedValue("/wt");
        ensureSessionStart.mockResolvedValue(null);
        gitChanges.mockResolvedValue({
            isrepo: true,
            branch: "main",
            statusz: "M  y.ts\0",
            numstat: "2\t0\ty.ts\n",
            ref: "",
        });

        await loadFilesForScope(agentScopeVal("a2"), { transcriptPath: "/t.jsonl" });
        await new Promise((r) => setTimeout(r, 0));

        expect(gitChanges).toHaveBeenCalledWith({}, { cwd: "/wt", remote: true });
        expect(globalStore.get(filesStateAtom)?.ref).toBe("");
    });
});

// the start usually resolves once the first prompt writes a transcript; the poll must pick it up
// without a reopen, which would blank the list and drop the selection
describe("reloadChanges, session range whose start did not resolve at load", () => {
    const twoFiles = {
        isrepo: true,
        branch: "feat",
        statusz: "M  a.ts\0M  b.ts\0",
        numstat: "1\t0\ta.ts\n1\t0\tb.ts\n",
        ref: "",
    };

    async function loadUnresolved(id: string): Promise<void> {
        resolveCwd.mockResolvedValue("/wt");
        ensureSessionStart.mockResolvedValue(null);
        gitChanges.mockResolvedValue(twoFiles);
        await loadFilesForScope(agentScopeVal(id), { transcriptPath: `/${id}.jsonl` });
        selectFile("b.ts");
        gitChanges.mockClear();
        ensureSessionStart.mockClear();
    }

    it("reads with the session start once the transcript head carries one, keeping the selection", async () => {
        await loadUnresolved("a-late");
        ensureSessionStart.mockResolvedValue(1700000000);
        gitChanges.mockResolvedValue({ ...twoFiles, ref: "base9" });

        await reloadChanges("/wt");

        expect(ensureSessionStart).toHaveBeenCalledWith("/a-late.jsonl");
        expect(gitChanges).toHaveBeenCalledWith({}, { cwd: "/wt", sessionstartts: 1700000000, remote: true });
        expect(globalStore.get(filesStateAtom)?.ref).toBe("base9");
        expect(globalStore.get(filesSelectedPathAtom)).toBe("b.ts");
    });

    it("polls live, as before, while the head still has no timestamp", async () => {
        await loadUnresolved("a-still");

        await reloadChanges("/wt");

        expect(gitChanges).toHaveBeenCalledWith({}, { cwd: "/wt", remote: true });
        expect(globalStore.get(filesStateAtom)?.ref).toBe("");
        expect(globalStore.get(filesSelectedPathAtom)).toBe("b.ts");
        expect(globalStore.get(filesErrorAtom)).toBe(false);
    });

    it("does not ask for the session start once a ref has resolved", async () => {
        resolveCwd.mockResolvedValue("/wt");
        ensureSessionStart.mockResolvedValue(1700000000);
        gitChanges.mockResolvedValue({ ...twoFiles, ref: "base9" });
        await loadFilesForScope(agentScopeVal("a-ok"), { transcriptPath: "/a-ok.jsonl" });
        gitChanges.mockClear();
        ensureSessionStart.mockClear();

        await reloadChanges("/wt");

        expect(ensureSessionStart).not.toHaveBeenCalled();
        expect(gitChanges).toHaveBeenCalledWith({}, { cwd: "/wt", ref: "base9", remote: true });
    });
});

describe("reloadChanges while a scope's load is in flight", () => {
    it("leaves the load alone instead of writing an empty state over it", async () => {
        let answer!: (v: unknown) => void;
        gitChanges.mockImplementation(() => new Promise((r) => (answer = r)));
        const loading = loadFilesForScope(projectScopeVal("p"));
        await vi.waitFor(() => expect(gitChanges).toHaveBeenCalled());
        // a poll tick reads the nulled state's cwd
        await reloadChanges(globalStore.get(filesStateAtom)?.cwd ?? null);
        expect(globalStore.get(filesStateAtom)).toBeNull();
        answer({ isrepo: true, branch: "main", statusz: "M  x.ts\0", numstat: "1\t0\tx.ts\n" });
        await loading;
        expect(globalStore.get(filesStateAtom)?.cwd).toBe("/repo");
        expect(gitChanges).toHaveBeenCalledTimes(1);
    });
});

describe("loadFilesForScope, working range on an agent", () => {
    // Newly expressible: an agent's own worktree read with no anchor. Reaching this today would mean
    // selecting a registered project, which means clearing the agent.
    it("sends neither ref nor sessionstartts", async () => {
        resolveCwd.mockResolvedValue("/wt");
        gitChanges.mockResolvedValue({
            isrepo: true,
            branch: "main",
            statusz: "M  y.ts\0",
            numstat: "2\t0\ty.ts\n",
            ref: "",
        });

        await loadFilesForScope({ ...agentScopeVal("a3"), range: { kind: "working" } }, { transcriptPath: "/t.jsonl" });
        await new Promise((r) => setTimeout(r, 0));

        expect(gitChanges).toHaveBeenCalledWith({}, { cwd: "/wt", remote: true });
        expect(ensureSessionStart).not.toHaveBeenCalled();
    });
});

describe("loadFilesForScope outcomes", () => {
    const clean = { isrepo: true, branch: "main", statusz: "", numstat: "" };

    it("settles on an empty state, without reading git, when the subject has no directory", async () => {
        resolveCwd.mockResolvedValue("");

        await loadFilesForScope(
            { ...agentScopeVal("a-none"), range: { kind: "working" } },
            { transcriptPath: "/t.jsonl" }
        );

        expect(gitChanges).not.toHaveBeenCalled();
        expect(globalStore.get(filesStateAtom)).toStrictEqual({
            cwd: null,
            branch: "",
            isRepo: false,
            changes: null,
            ref: "",
            head: "",
            end: "",
        });
        expect(globalStore.get(filesErrorAtom)).toBe(false);
    });

    // two loads race: the slow read of the first must not overwrite what the second already showed
    it("drops a read the scope has moved past", async () => {
        let releaseFirst: (v: any) => void = () => {};
        gitChanges.mockImplementationOnce(() => new Promise((res) => (releaseFirst = res)));
        gitChanges.mockResolvedValue({ ...clean, branch: "second" });

        const slow = loadFilesForScope(projectScopeVal("p-a", "/repo-a"));
        await new Promise((r) => setTimeout(r, 0));
        await loadFilesForScope(projectScopeVal("p-b", "/repo-b"));
        releaseFirst({ ...clean, branch: "first" });
        await slow;

        expect(globalStore.get(filesStateAtom)?.branch).toBe("second");
    });

    it("records the commit HEAD pointed at, and an empty one when the read carries none", async () => {
        gitChanges.mockResolvedValue({ ...clean, head: "deadbeef" });
        await loadFilesForScope(projectScopeVal("proj"));
        expect(globalStore.get(filesStateAtom)?.head).toBe("deadbeef");

        gitChanges.mockResolvedValue(clean);
        await loadFilesForScope(projectScopeVal("proj"));
        expect(globalStore.get(filesStateAtom)?.head).toBe("");
    });

    it("clears the error flag when a refresh succeeds after a failed read", async () => {
        gitChanges.mockRejectedValueOnce(new Error("git gone"));
        await loadFilesForScope(projectScopeVal("proj"));
        expect(globalStore.get(filesErrorAtom)).toBe(true);

        gitChanges.mockResolvedValue(clean);
        await reloadChanges("/repo");

        expect(globalStore.get(filesErrorAtom)).toBe(false);
    });

    it("keeps the change list and carries a numstat failure beside it, not as a failed read", async () => {
        const numstaterror = "git diff --numstat --relative HEAD: exit status 128: fatal: cannot hash src/old.py";
        gitChanges.mockResolvedValue({ ...clean, statusz: " M src/old.py\0", numstaterror });
        await loadFilesForScope(projectScopeVal("proj"));

        const state = globalStore.get(filesStateAtom);
        expect(state?.changes?.files.map((f) => f.path)).toEqual(["src/old.py"]);
        expect(state?.numstatError).toBe(numstaterror);
        expect(globalStore.get(filesErrorAtom)).toBe(false);
        expect(globalStore.get(filesRefreshFailedAtom)).toBe(false);

        gitChanges.mockResolvedValue(clean);
        await reloadChanges("/repo");
        expect(globalStore.get(filesStateAtom)?.numstatError).toBeUndefined();
    });

    it("selects nothing on a first load that has no changed file", async () => {
        gitChanges.mockResolvedValue(clean);
        await loadFilesForScope(projectScopeVal("proj"));
        expect(globalStore.get(filesSelectedPathAtom)).toBeNull();

        gitChanges.mockResolvedValue({ isrepo: false, branch: "" });
        await loadFilesForScope(projectScopeVal("proj"));
        expect(globalStore.get(filesSelectedPathAtom)).toBeNull();
    });
});

describe("reloadChanges", () => {
    it("does not move the selection back to the first file on a refresh", async () => {
        gitChanges.mockResolvedValueOnce({
            isrepo: true,
            branch: "main",
            statusz: "M  a.ts\0M  b.ts\0",
            numstat: "1\t0\ta.ts\n1\t0\tb.ts\n",
        });

        await loadFilesForScope(projectScopeVal("proj"));
        await new Promise((r) => setTimeout(r, 0));
        expect(globalStore.get(filesSelectedPathAtom)).toBe("a.ts");

        // user navigates away from the auto-selected first file
        selectFile("b.ts");
        expect(globalStore.get(filesSelectedPathAtom)).toBe("b.ts");

        gitChanges.mockResolvedValueOnce({
            isrepo: true,
            branch: "main",
            statusz: "M  a.ts\0M  b.ts\0",
            numstat: "2\t0\ta.ts\n1\t0\tb.ts\n",
        });

        await reloadChanges("/repo");
        await new Promise((r) => setTimeout(r, 0));

        expect(globalStore.get(filesSelectedPathAtom)).toBe("b.ts");
    });

    it("leaves the selection in place when the selected file drops out of the change set", async () => {
        gitChanges.mockResolvedValueOnce({
            isrepo: true,
            branch: "main",
            statusz: "M  a.ts\0M  b.ts\0",
            numstat: "1\t0\ta.ts\n1\t0\tb.ts\n",
        });

        await loadFilesForScope(projectScopeVal("proj"));
        await new Promise((r) => setTimeout(r, 0));
        selectFile("b.ts");

        gitChanges.mockResolvedValueOnce({
            isrepo: true,
            branch: "main",
            statusz: "M  a.ts\0",
            numstat: "1\t0\ta.ts\n",
        });

        await reloadChanges("/repo");
        await new Promise((r) => setTimeout(r, 0));

        expect(globalStore.get(filesSelectedPathAtom)).toBe("b.ts");
    });

    // a poll tick, an `r` press and Retry can all be in flight for one scope
    it("lands overlapping refreshes in issue order, never an older read over a newer one", async () => {
        gitChanges.mockResolvedValueOnce({ isrepo: true, branch: "main", statusz: "", numstat: "", head: "h0" });
        await loadFilesForScope(projectScopeVal("proj"));
        const releases: ((v: any) => void)[] = [];
        gitChanges.mockImplementation(() => new Promise((res) => releases.push(res)));
        const reads = [reloadChanges("/repo"), reloadChanges("/repo"), reloadChanges("/repo")];
        await vi.waitFor(() => expect(releases).toHaveLength(3));
        const at = (head: string, statusz: string) => ({ isrepo: true, branch: "main", statusz, numstat: "", head });

        // the oldest landing first still writes, so a read slower than the poll interval is never starved
        releases[0](at("h1", " M a.ts\0"));
        await reads[0];
        expect(globalStore.get(filesStateAtom)?.head).toBe("h1");
        releases[2](at("h3", ""));
        await reads[2];
        releases[1](at("h2", " M a.ts\0"));
        await reads[1];

        expect(globalStore.get(filesStateAtom)).toMatchObject({ head: "h3", changes: { files: [] } });
    });
});

// a landed run's list stops at the run's own tip, so what landed on main after it is not counted
describe("loadFilesForScope, bounded run range", () => {
    it("sends the run's tip as end and records it", async () => {
        gitChanges.mockResolvedValue({ isrepo: true, branch: "main", statusz: "M  x.ts\0", numstat: "1\t0\tx.ts\n" });
        const scope = runScopeVal("run-b");
        scope.range = { kind: "run", runId: "run-b", baseCommit: "abc123", headCommit: "tip999" };

        await loadFilesForScope(scope);

        expect(gitChanges).toHaveBeenCalledWith({}, { cwd: "/repo", ref: "abc123", end: "tip999", remote: true });
        expect(globalStore.get(filesStateAtom)?.end).toBe("tip999");
    });

    it("keeps the bound on a refresh", async () => {
        gitChanges.mockResolvedValue({ isrepo: true, branch: "main", statusz: "", numstat: "" });
        const scope = runScopeVal("run-c");
        scope.range = { kind: "run", runId: "run-c", baseCommit: "abc123", headCommit: "tip999" };
        await loadFilesForScope(scope);
        gitChanges.mockClear();

        await reloadChanges("/repo");

        expect(gitChanges).toHaveBeenCalledWith({}, { cwd: "/repo", ref: "abc123", end: "tip999", remote: true });
    });

    // Push reads where the branch stands from the change list, on every range
    it("keeps the read's remote facts on the state", async () => {
        gitChanges.mockResolvedValue({
            isrepo: true,
            branch: "feat",
            statusz: "",
            numstat: "",
            hasremote: true,
            upstream: "origin/feat",
            ahead: 2,
            behind: 1,
        });
        await loadFilesForScope(projectScopeVal("proj"));
        expect(globalStore.get(filesStateAtom)).toMatchObject({
            hasRemote: true,
            upstream: "origin/feat",
            ahead: 2,
            behind: 1,
        });
    });

    it("reads no remote and no upstream when the read carries no facts", async () => {
        gitChanges.mockResolvedValue({ isrepo: true, branch: "main", statusz: "", numstat: "" });
        await loadFilesForScope(projectScopeVal("proj"));
        expect(globalStore.get(filesStateAtom)).toMatchObject({ hasRemote: false, upstream: "", ahead: 0, behind: 0 });
    });

    it("records an empty end for a live read", async () => {
        gitChanges.mockResolvedValue({ isrepo: true, branch: "main", statusz: "", numstat: "" });
        await loadFilesForScope(projectScopeVal("proj"));
        expect(globalStore.get(filesStateAtom)?.end).toBe("");
    });
});

// one failed 10 s tick must not wipe the working-tree row
describe("a refresh that fails", () => {
    const dirty = { isrepo: true, branch: "main", statusz: "M  a.ts\0", numstat: "1\t0\ta.ts\n" };

    it("keeps the last good state and says the refresh failed, until a read succeeds", async () => {
        gitChanges.mockResolvedValueOnce(dirty);
        await loadFilesForScope(projectScopeVal("proj"));
        const good = globalStore.get(filesStateAtom);

        gitChanges.mockRejectedValueOnce(new Error("git gone"));
        await reloadChanges("/repo");

        expect(globalStore.get(filesStateAtom)).toBe(good);
        expect(globalStore.get(filesRefreshFailedAtom)).toBe(true);
        expect(globalStore.get(filesErrorAtom)).toBe(false);

        gitChanges.mockResolvedValueOnce(dirty);
        await reloadChanges("/repo");
        expect(globalStore.get(filesRefreshFailedAtom)).toBe(false);
    });

    it("leaves an initial-load failure as the surface's error", async () => {
        gitChanges.mockRejectedValueOnce(new Error("git gone"));
        await loadFilesForScope(projectScopeVal("proj"));
        expect(globalStore.get(filesErrorAtom)).toBe(true);
        expect(globalStore.get(filesRefreshFailedAtom)).toBe(false);
    });
});

// an ended agent is no longer in the roster, so its folder has to have been remembered while it was
describe("agentCwdOf", () => {
    it("remembers the folder an agent scope resolved to", async () => {
        resolveCwd.mockResolvedValue("/wt-remembered");
        ensureSessionStart.mockResolvedValue(null);
        gitChanges.mockResolvedValue({ isrepo: true, branch: "main", statusz: "", numstat: "" });

        await loadFilesForScope(agentScopeVal("a-cwd"), { transcriptPath: "/t.jsonl" });

        expect(agentCwdOf("a-cwd")).toBe("/wt-remembered");
        expect(agentCwdOf("a-unknown")).toBeUndefined();
    });
});

describe("the first file opened on load", () => {
    afterEach(() => globalStore.set(treeModeAtom, true));
    const two = {
        isrepo: true,
        branch: "main",
        statusz: "M  README.md\0M  retry/policy.go\0",
        numstat: "1\t0\tREADME.md\n1\t0\tretry/policy.go\n",
    };

    it("is the first row the tree draws", async () => {
        globalStore.set(treeModeAtom, true);
        gitChanges.mockResolvedValue(two);
        await loadFilesForScope(projectScopeVal("proj"));
        expect(globalStore.get(filesSelectedPathAtom)).toBe("retry/policy.go");
    });

    it("is git's first file in the flat list", async () => {
        globalStore.set(treeModeAtom, false);
        gitChanges.mockResolvedValue(two);
        await loadFilesForScope(projectScopeVal("proj"));
        expect(globalStore.get(filesSelectedPathAtom)).toBe("README.md");
    });
});

describe("startChangesPoll", () => {
    beforeEach(() => vi.useFakeTimers());
    afterEach(() => vi.useRealTimers());

    it("re-fetches changes for the active cwd on every tick", async () => {
        gitChanges.mockResolvedValue({ isrepo: true, branch: "main", statusz: "", numstat: "" });
        await loadFilesForScope(projectScopeVal("proj"));
        gitChanges.mockClear();

        const stop = startChangesPoll(1_000);
        await vi.advanceTimersByTimeAsync(1_000);
        expect(gitChanges).toHaveBeenCalledTimes(1);
        await vi.advanceTimersByTimeAsync(1_000);
        expect(gitChanges).toHaveBeenCalledTimes(2);

        stop();
    });

    it("stops ticking once stopped", async () => {
        gitChanges.mockResolvedValue({ isrepo: true, branch: "main", statusz: "", numstat: "" });
        await loadFilesForScope(projectScopeVal("proj"));
        gitChanges.mockClear();

        const stop = startChangesPoll(1_000);
        await vi.advanceTimersByTimeAsync(1_000);
        expect(gitChanges).toHaveBeenCalledTimes(1);

        stop();
        await vi.advanceTimersByTimeAsync(5_000);
        expect(gitChanges).toHaveBeenCalledTimes(1);
    });

    it("is a harmless no-op tick before anything has loaded", async () => {
        const stop = startChangesPoll(1_000);
        await vi.advanceTimersByTimeAsync(1_000);
        expect(gitChanges).not.toHaveBeenCalled();
        stop();
    });
});

describe("scoped file deep link", () => {
    const AVAILABLE = ["docs/open-issues.md", "pkg/jarvis/evidence.go"];

    it("hands the requested path to the scope that asked for it", () => {
        requestFileLink(scopeKey(runScopeVal("r1")), "pkg/jarvis/evidence.go");
        expect(consumeFileLink(scopeKey(runScopeVal("r1")), AVAILABLE)).toBe("pkg/jarvis/evidence.go");
    });

    // the agent details rail used to have its own mechanism, which wrote an atom no pane renders —
    // clicking the third file there opened the surface on the scope's first file instead
    it("works for an agent scope, not only a run", () => {
        requestFileLink(scopeKey(agentScopeVal("a1")), "pkg/jarvis/evidence.go");
        expect(consumeFileLink(scopeKey(agentScopeVal("a1")), AVAILABLE)).toBe("pkg/jarvis/evidence.go");
    });

    it("is one-shot, so returning to the Diff surface keeps the user's later selection", () => {
        requestFileLink(scopeKey(runScopeVal("r1")), "pkg/jarvis/evidence.go");
        expect(consumeFileLink(scopeKey(runScopeVal("r1")), AVAILABLE)).toBe("pkg/jarvis/evidence.go");
        expect(consumeFileLink(scopeKey(runScopeVal("r1")), AVAILABLE)).toBeUndefined();
    });

    it("does not leak one scope's request into another scope's load", () => {
        requestFileLink(scopeKey(runScopeVal("r1")), "pkg/jarvis/evidence.go");
        expect(consumeFileLink(scopeKey(runScopeVal("r2")), AVAILABLE)).toBeUndefined();
        // still pending for the scope that asked
        expect(consumeFileLink(scopeKey(runScopeVal("r1")), AVAILABLE)).toBe("pkg/jarvis/evidence.go");
    });

    // an agent id and a run id could collide as bare strings; the origin prefix is what keeps them apart
    it("does not confuse an agent with a run or project of the same id", () => {
        const agentX: DiffScope = {
            repo: { origin: { kind: "agent", id: "x" }, label: "x" },
            range: { kind: "working" },
        };
        const runX: DiffScope = {
            repo: { origin: { kind: "run", runId: "x", cwd: "/x", baseCommit: "" }, label: "x" },
            range: { kind: "working" },
        };
        const projectX = projectScopeVal("x", "/x");
        requestFileLink(scopeKey(agentX), "pkg/jarvis/evidence.go");
        expect(consumeFileLink(scopeKey(runX), AVAILABLE)).toBeUndefined();
        expect(consumeFileLink(scopeKey(projectX), AVAILABLE)).toBeUndefined();
        expect(consumeFileLink(scopeKey(agentX), AVAILABLE)).toBe("pkg/jarvis/evidence.go");
    });

    it("survives a load whose change set is not in yet, so the next load can honour it", () => {
        // the Diff surface fires one history read per mount against the state captured in that render,
        // which on a remount is still the outgoing scope's — an empty/foreign set must not eat the link
        requestFileLink(scopeKey(runScopeVal("r1")), "pkg/jarvis/evidence.go");
        expect(consumeFileLink(scopeKey(runScopeVal("r1")), [])).toBeUndefined();
        expect(consumeFileLink(scopeKey(runScopeVal("r1")), ["some/other/file.ts"])).toBeUndefined();
        expect(consumeFileLink(scopeKey(runScopeVal("r1")), AVAILABLE)).toBe("pkg/jarvis/evidence.go");
    });

    it("has nothing pending when no link was followed", () => {
        expect(consumeFileLink(scopeKey(runScopeVal("r-none")), AVAILABLE)).toBeUndefined();
    });

    it("an absent scope claims nothing", () => {
        requestFileLink(scopeKey(agentScopeVal("a1")), "pkg/jarvis/evidence.go");
        expect(consumeFileLink("", AVAILABLE)).toBeUndefined();
    });
});

describe("the Agent's edits range", () => {
    const editsScope: DiffScope = {
        repo: { origin: { kind: "agent", id: "a1" }, label: "a1" },
        range: { kind: "edits", agentId: "a1" },
    };
    const reply = {
        base: "b0b0b0b",
        end: "e0e0e0e",
        files: [
            { path: "new.ts", flag: "" },
            { path: "src/old.ts", flag: "approximate" },
            { path: "src/raced.ts", flag: "outside" },
        ],
        bashcalls: 1,
    };
    const listed = {
        isrepo: true,
        branch: "feat",
        statusz: "A  new.ts\0M  src/old.ts\0M  src/raced.ts\0",
        numstat: "3\t0\tnew.ts\n1\t1\tsrc/old.ts\n2\t0\tsrc/raced.ts\n",
        head: "h1",
    };

    beforeEach(() => resolveCwd.mockResolvedValue("/wt"));

    it("asks the backend for B and H, then reads the bounded list between them", async () => {
        gitAgentEdits.mockResolvedValue(reply);
        gitChanges.mockResolvedValue(listed);

        await loadFilesForScope(editsScope, { transcriptPath: "/t.jsonl" });

        expect(gitAgentEdits).toHaveBeenCalledWith(
            {},
            { cwd: "/wt", transcriptpath: "/t.jsonl" },
            { timeout: HISTORY_RPC_TIMEOUT_MS }
        );
        expect(gitChanges).toHaveBeenCalledWith({}, { cwd: "/wt", ref: "b0b0b0b", end: "e0e0e0e", remote: true });
        expect(ensureSessionStart).not.toHaveBeenCalled();
        const st = globalStore.get(filesStateAtom);
        // the pane diffs the same two commits the list did
        expect(st?.ref).toBe("b0b0b0b");
        expect(st?.end).toBe("e0e0e0e");
        expect(st?.changes?.files.map((f) => f.path)).toEqual(["new.ts", "src/old.ts", "src/raced.ts"]);
        expect(st?.edits).toEqual({
            flags: { "src/old.ts": "approximate", "src/raced.ts": "outside" },
            bashcalls: 1,
            reason: "",
        });
    });

    it("lists no files, but keeps the folder facts, when there is no base", async () => {
        gitAgentEdits.mockResolvedValue({ base: "", end: "", files: [], bashcalls: 0, reason: "no edits yet" });
        gitChanges.mockResolvedValue(listed);

        await loadFilesForScope(editsScope, { transcriptPath: "/t.jsonl" });

        const st = globalStore.get(filesStateAtom);
        expect(st?.changes?.files).toEqual([]);
        expect(st).toMatchObject({ cwd: "/wt", branch: "feat", isRepo: true, ref: "", end: "" });
        expect(st?.edits).toEqual({ flags: {}, bashcalls: 0, reason: "no edits yet" });
        expect(globalStore.get(filesSelectedPathAtom)).toBeNull();
    });

    it("re-asks the backend on a poll tick, so a grown transcript reaches the list", async () => {
        gitAgentEdits.mockResolvedValue(reply);
        gitChanges.mockResolvedValue(listed);
        await loadFilesForScope(editsScope, { transcriptPath: "/t.jsonl" });
        gitAgentEdits.mockClear();
        gitChanges.mockClear();
        gitAgentEdits.mockResolvedValue({ ...reply, base: "b1", end: "e1", bashcalls: 2 });

        await reloadChanges("/wt");

        expect(gitAgentEdits).toHaveBeenCalledWith(
            {},
            { cwd: "/wt", transcriptpath: "/t.jsonl" },
            { timeout: HISTORY_RPC_TIMEOUT_MS }
        );
        expect(gitChanges).toHaveBeenCalledWith({}, { cwd: "/wt", ref: "b1", end: "e1", remote: true });
        expect(globalStore.get(filesStateAtom)?.edits?.bashcalls).toBe(2);
    });

    it("flags the load as failed when the backend cannot rebuild the edits", async () => {
        gitAgentEdits.mockRejectedValue(new Error("EC-TIME"));

        await loadFilesForScope(editsScope, { transcriptPath: "/t.jsonl" });

        expect(gitChanges).not.toHaveBeenCalled();
        expect(globalStore.get(filesErrorAtom)).toBe(true);
    });

    it("carries no edits facts on any other range", async () => {
        gitChanges.mockResolvedValue(listed);
        await loadFilesForScope(projectScopeVal("p"));
        expect(globalStore.get(filesStateAtom)?.edits).toBeUndefined();
        expect(gitAgentEdits).not.toHaveBeenCalled();
    });
});
