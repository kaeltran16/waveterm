// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

package wshserver

import (
	"context"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"reflect"
	"slices"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/wavetermdev/waveterm/pkg/conductor"
	"github.com/wavetermdev/waveterm/pkg/effortauto"
	"github.com/wavetermdev/waveterm/pkg/effortstore"
	"github.com/wavetermdev/waveterm/pkg/jarvis"
	"github.com/wavetermdev/waveterm/pkg/orchestrate"
	"github.com/wavetermdev/waveterm/pkg/waveobj"
	"github.com/wavetermdev/waveterm/pkg/wshrpc"
	"github.com/wavetermdev/waveterm/pkg/wstore"
)

type conductorStart struct{ effortOID, workspaceId, runtime string }

// stubConductor replaces the conductor's start (a tab and a process) and its line delivery. Start answers with a
// new tab id, or fails with failWith.
func stubConductor(t *testing.T, failWith error) (starts *[]conductorStart, posted *[]string) {
	t.Helper()
	starts, posted = &[]conductorStart{}, &[]string{}
	oldStart, oldPost := startConductor, conductor.Post
	startConductor = func(_ context.Context, effortOID, workspaceId, runtime, prompt string) (string, error) {
		// conductor.Start's own launch prompt is the whole first prompt
		if prompt != "" {
			t.Errorf("startConductor prompt = %q, want empty", prompt)
		}
		*starts = append(*starts, conductorStart{effortOID, workspaceId, runtime})
		if failWith != nil {
			return "", failWith
		}
		return uuid.NewString(), nil
	}
	conductor.Post = func(_ context.Context, _ string, line string) { *posted = append(*posted, line) }
	t.Cleanup(func() { startConductor, conductor.Post = oldStart, oldPost })
	return starts, posted
}

// seedConductorTab is a tab marked as oid's conductor, with one block, as conductor.Start leaves it.
func seedConductorTab(t *testing.T, oid string, meta waveobj.MetaMapType) (tabId, blockORef string) {
	t.Helper()
	ctx := context.Background()
	tabId, blockId := uuid.NewString(), uuid.NewString()
	if meta == nil {
		meta = waveobj.MetaMapType{waveobj.MetaKey_SessionConductor: "effort:" + oid}
	}
	if err := wstore.DBInsert(ctx, &waveobj.Tab{OID: tabId, BlockIds: []string{blockId}, Meta: meta}); err != nil {
		t.Fatal(err)
	}
	if err := wstore.DBInsert(ctx, &waveobj.Block{OID: blockId, ParentORef: "tab:" + tabId}); err != nil {
		t.Fatal(err)
	}
	return tabId, "block:" + blockId
}

// seedWorkspace is a workspace in this Arc's store, holding tabIds.
func seedWorkspace(t *testing.T, tabIds ...string) string {
	t.Helper()
	ctx := context.Background()
	ws := &waveobj.Workspace{OID: uuid.NewString(), TabIds: tabIds}
	if err := wstore.DBInsert(ctx, ws); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { wstore.DBDelete(ctx, waveobj.OType_Workspace, ws.OID) })
	return ws.OID
}

// autoEffort is an initiative in the mode, in state, with n chunks. A workspace and no conductor is one whose
// conductor's tab was closed.
func autoEffort(t *testing.T, a waveobj.EffortAutonomy, n int) *waveobj.Effort {
	t.Helper()
	if a.Conductor != "" && a.Workspace == "" {
		// closed here: the close recorded the workspace its tab was in
		a.Workspace = seedWorkspace(t)
	}
	e := &waveobj.Effort{Title: "Autonomous " + a.State, Autonomy: &a}
	for i := range n {
		e.Chunks = append(e.Chunks, waveobj.EffortChunk{Label: fmt.Sprintf("c%d", i+1), Status: "pending"})
	}
	if err := effortstore.Create(context.Background(), e); err != nil {
		t.Fatal(err)
	}
	cleanupEffort(t, e.OID)
	if a.Conductor != "" || a.Workspace != "" {
		return e
	}
	// a live conductor, so an answer is typed to it rather than starting a new one
	tabId, _ := seedConductorTab(t, e.OID, nil)
	if err := effortstore.Update(context.Background(), e.OID, func(s *waveobj.Effort) error {
		s.Autonomy.Conductor = "tab:" + tabId
		return nil
	}); err != nil {
		t.Fatal(err)
	}
	return mustEffort(t, e.OID)
}

func mustEffort(t *testing.T, oid string) *waveobj.Effort {
	t.Helper()
	e, err := effortstore.Get(context.Background(), oid)
	if err != nil {
		t.Fatal(err)
	}
	return e
}

func autoAction(t *testing.T, data wshrpc.CommandEffortAutoData) error {
	t.Helper()
	_, err := (&WshServer{}).EffortAutoCommand(context.Background(), data)
	return err
}

func TestAutonomousCreateStartsTheConductor(t *testing.T) {
	ctx := context.Background()
	starts, _ := stubConductor(t, nil)
	rtn, err := (&WshServer{}).EffortCreateCommand(ctx, wshrpc.CommandEffortCreateData{
		Title: "Ship it", Autonomous: true, Goal: "ship the thing", WorkspaceId: "ws-1", Runtime: "pi",
	})
	if err != nil {
		t.Fatal(err)
	}
	cleanupEffort(t, rtn.EffortOID)
	if len(*starts) != 1 || (*starts)[0] != (conductorStart{rtn.EffortOID, "ws-1", "pi"}) {
		t.Fatalf("starts = %+v", *starts)
	}
	a := mustEffort(t, rtn.EffortOID).Autonomy
	if a == nil || a.State != waveobj.EffortAuto_Kickoff || a.Goal != "ship the thing" || a.Harness != "pi" {
		t.Fatalf("autonomy = %+v", a)
	}
	if !strings.HasPrefix(a.Conductor, "tab:") || len(a.Conductor) == len("tab:") {
		t.Fatalf("conductor = %q, want the started tab", a.Conductor)
	}
}

func TestAConductorThatCannotStartLeavesAnOrdinaryInitiative(t *testing.T) {
	ctx := context.Background()
	stubConductor(t, errors.New("no memory"))
	_, err := (&WshServer{}).EffortCreateCommand(ctx, wshrpc.CommandEffortCreateData{
		Title: "Refused conductor", Autonomous: true, WorkspaceId: "ws-1",
	})
	if err == nil || !strings.Contains(err.Error(), "no memory") {
		t.Fatalf("err = %v, want the start's error", err)
	}
	all, gerr := effortstore.GetAll(ctx)
	if gerr != nil {
		t.Fatal(gerr)
	}
	i := slices.IndexFunc(all, func(e *waveobj.Effort) bool { return e.Title == "Refused conductor" })
	if i < 0 {
		t.Fatal("the initiative is gone")
	}
	cleanupEffort(t, all[i].OID)
	if all[i].Autonomy != nil {
		t.Fatalf("the autonomy record stayed: %+v", all[i].Autonomy)
	}
	// the same initiative, now an existing one
	err = autoAction(t, wshrpc.CommandEffortAutoData{EffortOID: all[i].OID, Action: effortauto.Action_Start, WorkspaceId: "ws-1"})
	if err == nil || !strings.Contains(err.Error(), "no memory") {
		t.Fatalf("start: err = %v, want the start's error", err)
	}
	if a := mustEffort(t, all[i].OID).Autonomy; a != nil {
		t.Fatalf("the autonomy record stayed after start: %+v", a)
	}
}

func TestStartSwitchesAnExistingInitiativeIntoTheMode(t *testing.T) {
	starts, _ := stubConductor(t, nil)
	e := &waveobj.Effort{Title: "Existing", Chunks: []waveobj.EffortChunk{{Label: "a", Status: "done"}}}
	if err := effortstore.Create(context.Background(), e); err != nil {
		t.Fatal(err)
	}
	cleanupEffort(t, e.OID)
	ws := seedWorkspace(t)
	if err := autoAction(t, wshrpc.CommandEffortAutoData{EffortOID: "effort:" + e.OID, Action: effortauto.Action_Start, WorkspaceId: ws}); err != nil {
		t.Fatal(err)
	}
	a := mustEffort(t, e.OID).Autonomy
	if a == nil || a.State != waveobj.EffortAuto_Kickoff || a.Harness != "claude" || !strings.HasPrefix(a.Conductor, "tab:") {
		t.Fatalf("autonomy = %+v", a)
	}
	// the stub's tab is not in the store, as when a conductor's tab vanishes without a close
	if conductor.Elsewhere(context.Background(), a) {
		t.Fatal("a conductor started here reads as another machine's once its tab is gone")
	}
	if len(*starts) != 1 || (*starts)[0].runtime != "claude" {
		t.Fatalf("starts = %+v, want one claude start", *starts)
	}
	err := autoAction(t, wshrpc.CommandEffortAutoData{EffortOID: e.OID, Action: effortauto.Action_Start, WorkspaceId: ws})
	if err == nil || !strings.Contains(err.Error(), waveobj.EffortAuto_Kickoff) || len(*starts) != 1 {
		t.Fatalf("a second start: err %v, starts %d", err, len(*starts))
	}
}

func TestHandoffOnTheBranchLanding(t *testing.T) {
	_, posted := stubConductor(t, nil)
	projectDir, execGit := newLandingRepo(t)
	old := initiativeProjectPath
	initiativeProjectPath = func(string) (string, error) { return projectDir, nil }
	t.Cleanup(func() { initiativeProjectPath = old })
	e := autoEffort(t, waveobj.EffortAutonomy{State: waveobj.EffortAuto_Kickoff}, 3)
	handoff := wshrpc.CommandEffortAutoData{EffortOID: e.OID, Action: effortauto.Action_Handoff, Landing: effortauto.Landing_Branch,
		Done: "the done line", NotDoing: "no rewrite", FailedIf: "it is slow"}
	if err := autoAction(t, handoff); err != nil {
		t.Fatal(err)
	}
	a := mustEffort(t, e.OID).Autonomy
	key := orchestrate.InitiativeKey(e.OID)
	if a.State != waveobj.EffortAuto_Auto || a.Baseline != 3 || a.Landing != effortauto.Landing_Branch || a.HandoffTs == 0 {
		t.Fatalf("autonomy = %+v", a)
	}
	if a.Done != "the done line" || a.NotDoing != "no rewrite" || a.FailedIf != "it is slow" {
		t.Fatalf("held-to lines: done %q, notdoing %q, failedif %q", a.Done, a.NotDoing, a.FailedIf)
	}
	// the line the conductor's kickoff waits on, owed by the server so a client that fails after the hand off loses none
	if !slices.Equal(*posted, []string{"brainstorm: approved"}) {
		t.Fatalf("posted %q", *posted)
	}
	if a.Branch != "wave/"+key || a.Worktree != filepath.Join(orchestrate.WorktreeRoot(), key) {
		t.Fatalf("branch %s tree %s", a.Branch, a.Worktree)
	}
	t.Cleanup(func() { execGit("worktree", "remove", "--force", a.Worktree) })
	if got := execGit("-C", a.Worktree, "rev-parse", "--abbrev-ref", "HEAD"); got != a.Branch {
		t.Fatalf("the tree is on %s", got)
	}
	b, err := os.ReadFile(a.Kickoff)
	if err != nil || !strings.Contains(string(b), "the done line") || !filepath.IsAbs(a.Kickoff) {
		t.Fatalf("kickoff file %s: %q, %v", a.Kickoff, b, err)
	}
}

func TestHandoffRefusalsMakeNoBranch(t *testing.T) {
	_, posted := stubConductor(t, nil)
	projectDir, execGit := newLandingRepo(t)
	old := initiativeProjectPath
	initiativeProjectPath = func(string) (string, error) { return projectDir, nil }
	t.Cleanup(func() { initiativeProjectPath = old })
	cases := map[string]struct {
		chunks  int
		landing string
	}{"zero chunks": {0, effortauto.Landing_Branch}, "a bad landing": {2, "sideways"}}
	for name, c := range cases {
		t.Run(name, func(t *testing.T) {
			e := autoEffort(t, waveobj.EffortAutonomy{State: waveobj.EffortAuto_Kickoff}, c.chunks)
			err := autoAction(t, wshrpc.CommandEffortAutoData{EffortOID: e.OID, Action: effortauto.Action_Handoff, Landing: c.landing, Done: "d"})
			if err == nil {
				t.Fatal("the hand off was accepted")
			}
			if a := mustEffort(t, e.OID).Autonomy; a.State != waveobj.EffortAuto_Kickoff || a.Kickoff != "" || a.Done != "" || len(*posted) != 0 {
				t.Fatalf("a refused hand off left %+v and posted %q", a, *posted)
			}
			if out := execGit("branch", "--list", "wave/init-*"); out != "" {
				t.Fatalf("a refused hand off made %s", out)
			}
		})
	}
}

// keptBranchEffort is an initiative in kickoff whose project is a temporary repository: git runs there, and tree is
// where its branch's tree goes.
func keptBranchEffort(t *testing.T) (e *waveobj.Effort, branch string, git func(args ...string) string) {
	t.Helper()
	stubConductor(t, nil)
	projectDir, git := newLandingRepo(t)
	old := initiativeProjectPath
	initiativeProjectPath = func(string) (string, error) { return projectDir, nil }
	t.Cleanup(func() { initiativeProjectPath = old })
	e = autoEffort(t, waveobj.EffortAutonomy{State: waveobj.EffortAuto_Kickoff}, 2)
	return e, "wave/" + orchestrate.InitiativeKey(e.OID), git
}

func handoffOn(t *testing.T, oid, landing string) error {
	t.Helper()
	return autoAction(t, wshrpc.CommandEffortAutoData{EffortOID: oid, Action: effortauto.Action_Handoff, Landing: landing, Done: "d"})
}

func mustAct(t *testing.T, err error) {
	t.Helper()
	if err != nil {
		t.Fatal(err)
	}
}

// makeManual leaves the mode and starts it again, up to the next hand off.
func makeManual(t *testing.T, oid string) {
	t.Helper()
	mustAct(t, autoAction(t, wshrpc.CommandEffortAutoData{EffortOID: oid, Action: effortauto.Action_Leave}))
}

func startAgain(t *testing.T, oid string) {
	t.Helper()
	mustAct(t, autoAction(t, wshrpc.CommandEffortAutoData{EffortOID: oid, Action: effortauto.Action_Start, WorkspaceId: seedWorkspace(t)}))
}

func TestHandoffTakesUpTheBranchMakeManualKept(t *testing.T) {
	cases := []struct {
		name     string
		lose     func(t *testing.T, git func(...string) string, tree string)
		sameTree bool
	}{
		{"its tree is on disk", func(*testing.T, func(...string) string, string) {}, true},
		{"its tree was removed", func(_ *testing.T, git func(...string) string, tree string) {
			git("worktree", "remove", "--force", tree)
		}, false},
		{"its tree was deleted and is still registered", func(t *testing.T, _ func(...string) string, tree string) {
			mustAct(t, os.RemoveAll(tree))
		}, false},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			e, branch, git := keptBranchEffort(t)
			mustAct(t, handoffOn(t, e.OID, effortauto.Landing_Branch))
			tree := mustEffort(t, e.OID).Autonomy.Worktree
			git("-C", tree, "commit", "-q", "--allow-empty", "-m", "landed work")
			tip := git("rev-parse", branch)
			makeManual(t, e.OID)
			kept := mustEffort(t, e.OID).KeptBranch
			if kept == nil || kept.Branch != branch || kept.Worktree != tree || kept.KeptTs == 0 || kept.Merge != nil {
				t.Fatalf("kept branch = %+v, want %s at %s", kept, branch, tree)
			}
			c.lose(t, git, tree)
			startAgain(t, e.OID)

			mustAct(t, handoffOn(t, e.OID, effortauto.Landing_Branch))
			got := mustEffort(t, e.OID)
			a := got.Autonomy
			if a.State != waveobj.EffortAuto_Auto || a.Branch != branch || (c.sameTree && a.Worktree != tree) {
				t.Fatalf("the second hand off left %+v", a)
			}
			if on, head := git("-C", a.Worktree, "rev-parse", "--abbrev-ref", "HEAD"), git("-C", a.Worktree, "rev-parse", "HEAD"); on != branch || head != tip {
				t.Fatalf("the tree is on %s at %s, want %s at %s", on, head, branch, tip)
			}
			if got.KeptBranch != nil {
				t.Fatalf("the kept branch is the conductor's again, still kept: %+v", got.KeptBranch)
			}
		})
	}
}

// the work of an initiative handed off on main still is not on main
func TestHandoffOnMainKeepsTheKeptBranch(t *testing.T) {
	e, branch, _ := keptBranchEffort(t)
	mustAct(t, effortstore.Update(context.Background(), e.OID, func(s *waveobj.Effort) error {
		s.KeptBranch = &waveobj.EffortKeptBranch{Branch: branch, KeptTs: 1}
		return nil
	}))
	mustAct(t, handoffOn(t, e.OID, effortauto.Landing_Main))
	makeManual(t, e.OID)
	if kept := mustEffort(t, e.OID).KeptBranch; kept == nil || kept.Branch != branch {
		t.Fatalf("kept branch = %+v, want %s", kept, branch)
	}
}

func TestMakeManualRecordsTheKeptBranch(t *testing.T) {
	held := &waveobj.RunLand{State: orchestrate.LandState_Held, Reason: "the checkout is dirty"}
	cases := []struct {
		name    string
		arrange func(t *testing.T, oid, branch, tree string, git func(...string) string)
		want    bool
		merge   *waveobj.RunLand
	}{
		{"commits main lacks, a merge held", func(t *testing.T, oid, _, tree string, git func(...string) string) {
			git("-C", tree, "commit", "-q", "--allow-empty", "-m", "work")
			mustAct(t, effortstore.Update(context.Background(), oid, func(s *waveobj.Effort) error {
				s.Autonomy.Merge = held
				return nil
			}))
		}, true, held},
		{"no commits", func(*testing.T, string, string, string, func(...string) string) {}, false, nil},
		{"merged", func(_ *testing.T, _, branch, tree string, git func(...string) string) {
			git("-C", tree, "commit", "-q", "--allow-empty", "-m", "work")
			git("merge", "-q", "--no-ff", "-m", "merge", branch)
		}, false, nil},
		{"git cannot be read", func(t *testing.T, _, _, _ string, _ func(...string) string) {
			initiativeProjectPath = func(string) (string, error) { return t.TempDir(), nil }
		}, true, nil},
		{"merged by Arc, git cannot be read", func(t *testing.T, oid, _, _ string, _ func(...string) string) {
			mustAct(t, effortstore.Update(context.Background(), oid, func(s *waveobj.Effort) error {
				s.Autonomy.Merge = &waveobj.RunLand{State: orchestrate.LandState_Landed}
				return nil
			}))
			initiativeProjectPath = func(string) (string, error) { return t.TempDir(), nil }
		}, false, nil},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			e, branch, git := keptBranchEffort(t)
			mustAct(t, handoffOn(t, e.OID, effortauto.Landing_Branch))
			tree := mustEffort(t, e.OID).Autonomy.Worktree
			c.arrange(t, e.OID, branch, tree, git)
			makeManual(t, e.OID)
			kept := mustEffort(t, e.OID).KeptBranch
			if (kept != nil) != c.want {
				t.Fatalf("kept branch = %+v, want one: %v", kept, c.want)
			}
			if kept != nil && (kept.Branch != branch || kept.Worktree != tree || !reflect.DeepEqual(kept.Merge, c.merge)) {
				t.Fatalf("kept branch = %+v, want %s at %s with the merge %+v", kept, branch, tree, c.merge)
			}
		})
	}
}

// a hand off that cannot save removes the branch and tree it made, and neither when it took them up
func TestHandoffUndoRemovesOnlyWhatItMade(t *testing.T) {
	for _, tookUp := range []bool{false, true} {
		t.Run(fmt.Sprintf("took up %v", tookUp), func(t *testing.T) {
			e, branch, git := keptBranchEffort(t)
			tree := filepath.Join(orchestrate.WorktreeRoot(), orchestrate.InitiativeKey(e.OID))
			tip := ""
			if tookUp {
				git("worktree", "add", "-q", "-b", branch, tree)
				git("-C", tree, "commit", "-q", "--allow-empty", "-m", "landed work")
				tip = git("rev-parse", branch)
			}
			// the kickoff file cannot be written over a directory, so the hand off fails after it has the branch
			path, err := effortstore.WriteFile(context.Background(), e.OID, kickoffFileKind, []byte("x"))
			mustAct(t, err)
			mustAct(t, os.Remove(path))
			mustAct(t, os.Mkdir(path, 0o755))
			t.Cleanup(func() { os.RemoveAll(path) })

			if err := handoffOn(t, e.OID, effortauto.Landing_Branch); err == nil {
				t.Fatal("the hand off was saved")
			}
			_, serr := os.Stat(tree)
			if onDisk := serr == nil; onDisk != tookUp {
				t.Fatalf("the tree is on disk: %v, want %v", onDisk, tookUp)
			}
			if got := git("for-each-ref", "--format=%(objectname)", "refs/heads/"+branch); got != tip {
				t.Fatalf("the branch is at %q, want %q", got, tip)
			}
		})
	}
}

// a merge ends by removing the tree a hand off would give its conductor, so each is refused while the other runs
func TestAHandoffAndAMergeExcludeEachOther(t *testing.T) {
	e, branch, git := keptBranchEffort(t)
	ctx := context.Background()
	mustAct(t, effortstore.Update(ctx, e.OID, func(s *waveobj.Effort) error {
		s.KeptBranch = &waveobj.EffortKeptBranch{Branch: branch, KeptTs: 1}
		return nil
	}))
	merge := func() error {
		_, err := (&WshServer{}).EffortMergeCommand(ctx, wshrpc.CommandEffortMergeData{EffortOID: "effort:" + e.OID})
		return err
	}
	lands := 0
	var during error
	orig := landInitiative
	t.Cleanup(func() { landInitiative = orig })
	landInitiative = func(_ context.Context, _, _ string, _ func() (string, error), save func(*waveobj.RunLand) error) (*waveobj.RunLand, error) {
		lands++
		land := &waveobj.RunLand{State: orchestrate.LandState_Held, Reason: "dirty"}
		err := save(land)
		// after the save, where the real land still has the tree to remove
		during = handoffOn(t, e.OID, effortauto.Landing_Branch)
		return land, err
	}
	mustAct(t, merge())
	if during == nil || !strings.Contains(during.Error(), "merg") {
		t.Fatalf("a hand off during the merge: err = %v, want a refusal naming the merge", during)
	}
	if a := mustEffort(t, e.OID).Autonomy; a.State != waveobj.EffortAuto_Kickoff {
		t.Fatalf("the refused hand off left %+v", a)
	}
	if out := git("branch", "--list", "wave/*"); out != "" {
		t.Fatalf("the refused hand off made %s", out)
	}

	project, err := initiativeProjectPath("")
	mustAct(t, err)
	initiativeProjectPath = func(string) (string, error) {
		during = merge()
		return project, nil
	}
	mustAct(t, handoffOn(t, e.OID, effortauto.Landing_Branch))
	if during == nil || !strings.Contains(during.Error(), "hand") || lands != 1 {
		t.Fatalf("a merge during the hand off: err = %v after %d lands, want a refusal naming the hand off", during, lands)
	}
	// the branch is the conductor's again, so there is none to merge
	if err := merge(); err == nil || strings.Contains(err.Error(), "hand") || lands != 1 {
		t.Fatalf("a merge after the hand off: err = %v after %d lands, want a refusal", err, lands)
	}
}

// the doubling check-in through the chunk ops, keep going, and the next doubling
func TestAddChunkRaisesTheCheckIn(t *testing.T) {
	ctx := context.Background()
	_, posted := stubConductor(t, nil)
	e := autoEffort(t, waveobj.EffortAutonomy{State: waveobj.EffortAuto_Auto, Baseline: 6, Landing: effortauto.Landing_Main}, 6)
	addTo := func(t *testing.T, total int) {
		t.Helper()
		for n := len(mustEffort(t, e.OID).Chunks) + 1; n <= total; n++ {
			if _, err := (&WshServer{}).EffortMutateCommand(ctx, wshrpc.CommandEffortMutateData{
				EffortOID: e.OID, Ops: []wshrpc.EffortOp{{Op: "addChunk", Label: fmt.Sprintf("c%d", n)}},
			}); err != nil {
				t.Fatal(err)
			}
		}
	}
	addTo(t, 11)
	if s := mustEffort(t, e.OID).Autonomy.State; s != waveobj.EffortAuto_Auto {
		t.Fatalf("11 chunks: state %s", s)
	}
	addTo(t, 12)
	if a := mustEffort(t, e.OID).Autonomy; a.State != waveobj.EffortAuto_CheckIn || a.CheckInTs == 0 {
		t.Fatalf("the 12th chunk left %+v", a)
	}
	if err := autoAction(t, wshrpc.CommandEffortAutoData{EffortOID: e.OID, Action: effortauto.Action_KeepGoing}); err != nil {
		t.Fatal(err)
	}
	if a := mustEffort(t, e.OID).Autonomy; a.State != waveobj.EffortAuto_Auto || a.Baseline != 12 {
		t.Fatalf("keep going left %+v", a)
	}
	if !slices.Equal(*posted, []string{"initiative: check-in: keep going"}) {
		t.Fatalf("posted %q", *posted)
	}
	addTo(t, 23)
	if s := mustEffort(t, e.OID).Autonomy.State; s != waveobj.EffortAuto_Auto {
		t.Fatalf("23 chunks: state %s", s)
	}
	addTo(t, 24)
	if s := mustEffort(t, e.OID).Autonomy.State; s != waveobj.EffortAuto_CheckIn {
		t.Fatalf("the 24th chunk left state %s", s)
	}
	want := []string{"checkin-raised|6 12", "checkin-answered|keep going", "checkin-raised|12 24"}
	if got := initiativeEvents(t, e.OID); !slices.Equal(got, want) {
		t.Fatalf("events %q, want %q", got, want)
	}
}

// initiativeEvents are the initiative's timeline events Arc recorded, as "kind|text"
func initiativeEvents(t *testing.T, oid string) []string {
	t.Helper()
	var out []string
	for _, ev := range mustEffort(t, oid).Events {
		if jarvis.IsInitiativeEvent(ev.Kind) {
			out = append(out, ev.Kind+"|"+ev.Text)
		}
	}
	return out
}

func TestPauseAndResumeOweTheResumedLine(t *testing.T) {
	_, posted := stubConductor(t, nil)
	e := autoEffort(t, waveobj.EffortAutonomy{State: waveobj.EffortAuto_Auto}, 1)
	if err := autoAction(t, wshrpc.CommandEffortAutoData{EffortOID: e.OID, Action: effortauto.Action_Pause}); err != nil {
		t.Fatal(err)
	}
	if a := mustEffort(t, e.OID).Autonomy; a.State != waveobj.EffortAuto_Paused || a.PausedFrom != waveobj.EffortAuto_Auto {
		t.Fatalf("pause left %+v", a)
	}
	err := autoAction(t, wshrpc.CommandEffortAutoData{EffortOID: e.OID, Action: effortauto.Action_Pause})
	if err == nil || !strings.Contains(err.Error(), waveobj.EffortAuto_Paused) {
		t.Fatalf("a second pause: %v", err)
	}
	if err := autoAction(t, wshrpc.CommandEffortAutoData{EffortOID: e.OID, Action: effortauto.Action_Resume}); err != nil {
		t.Fatal(err)
	}
	if a := mustEffort(t, e.OID).Autonomy; a.State != waveobj.EffortAuto_Auto {
		t.Fatalf("resume left %+v", a)
	}
	if !slices.Equal(*posted, []string{"initiative: resumed"}) {
		t.Fatalf("posted %q", *posted)
	}
	// the refused second pause records nothing
	if got, want := initiativeEvents(t, e.OID), []string{"auto-paused|", "auto-resumed|"}; !slices.Equal(got, want) {
		t.Fatalf("events %q, want %q", got, want)
	}
}

func TestStopWhileARunIsLive(t *testing.T) {
	ctx := context.Background()
	for _, from := range []waveobj.EffortAutonomy{
		{State: waveobj.EffortAuto_Auto}, {State: waveobj.EffortAuto_Paused, PausedFrom: waveobj.EffortAuto_Auto, PausedTs: 1},
	} {
		t.Run(from.State, func(t *testing.T) {
			_, posted := stubConductor(t, nil)
			e := autoEffort(t, from, 1)
			run := &waveobj.Run{OID: uuid.NewString(), Status: jarvis.RunStatus_Executing, EffortRef: &waveobj.RunEffortRef{EffortOID: e.OID}}
			mustAct(t, wstore.DBInsert(ctx, run))
			t.Cleanup(func() { wstore.DBDelete(ctx, waveobj.OType_Run, run.OID) })

			mustAct(t, autoAction(t, wshrpc.CommandEffortAutoData{EffortOID: e.OID, Action: effortauto.Action_Stop}))
			if a := mustEffort(t, e.OID).Autonomy; a.State != waveobj.EffortAuto_Stopped || a.StoppedTs == 0 || a.PausedFrom != "" {
				t.Fatalf("stop left %+v", a)
			}
			if got := initiativeEvents(t, e.OID); !slices.Equal(*posted, []string{"initiative: stop"}) || !slices.Equal(got, []string{"auto-stopped|"}) {
				t.Fatalf("posted %q, events %q", *posted, got)
			}
			if got, err := wstore.DBMustGet[*waveobj.Run](ctx, run.OID); err != nil || got.Status != jarvis.RunStatus_Executing {
				t.Fatalf("the live run is %+v, %v; want it left running", got, err)
			}
		})
	}
}

// stoppedOnABranch is an initiative handed off on the branch landing, stopped, with one commit main lacks.
func stoppedOnABranch(t *testing.T) (e *waveobj.Effort, tip string, git func(...string) string) {
	t.Helper()
	e, branch, git := keptBranchEffort(t)
	mustAct(t, handoffOn(t, e.OID, effortauto.Landing_Branch))
	git("-C", mustEffort(t, e.OID).Autonomy.Worktree, "commit", "-q", "--allow-empty", "-m", "landed work")
	mustAct(t, autoAction(t, wshrpc.CommandEffortAutoData{EffortOID: e.OID, Action: effortauto.Action_Stop}))
	return mustEffort(t, e.OID), git("rev-parse", branch), git
}

// mergedAway leaves e as a merge of its branch does: done, with the branch and its tree removed.
func mergedAway(t *testing.T, e *waveobj.Effort, git func(...string) string) {
	t.Helper()
	git("merge", "-q", "--no-ff", "-m", "merge", e.Autonomy.Branch)
	git("worktree", "remove", "--force", e.Autonomy.Worktree)
	git("branch", "-q", "-D", e.Autonomy.Branch)
	mustAct(t, effortstore.Update(context.Background(), e.OID, func(s *waveobj.Effort) error {
		s.Status, s.Autonomy.State, s.Autonomy.Worktree = "done", waveobj.EffortAuto_Done, "c:/a tree no longer there"
		s.Autonomy.Merge = &waveobj.RunLand{State: orchestrate.LandState_Landed}
		return nil
	}))
}

func TestContinueOnTheBranchLanding(t *testing.T) {
	for _, merged := range []bool{false, true} {
		t.Run(fmt.Sprintf("merged %v", merged), func(t *testing.T) {
			e, tip, git := stoppedOnABranch(t)
			if merged {
				mergedAway(t, e, git)
				tip = git("rev-parse", "main")
			}
			_, posted := stubConductor(t, nil)
			addChunk := wshrpc.CommandEffortMutateData{EffortOID: e.OID, Ops: []wshrpc.EffortOp{{Op: "addChunk", Label: "c3"}}}
			if _, err := (&WshServer{}).EffortMutateCommand(context.Background(), addChunk); err != nil {
				t.Fatal(err)
			}

			mustAct(t, autoAction(t, wshrpc.CommandEffortAutoData{EffortOID: e.OID, Action: effortauto.Action_Continue, Next: "the docs"}))
			got := mustEffort(t, e.OID)
			a := got.Autonomy
			if a.State != waveobj.EffortAuto_Auto || got.Status != "active" || a.Baseline != 3 || a.StoppedTs != 0 || a.Merge != nil {
				t.Fatalf("continue left status %s, autonomy %+v", got.Status, a)
			}
			if a.Kickoff != e.Autonomy.Kickoff || a.Done != e.Autonomy.Done || a.Landing != effortauto.Landing_Branch || a.Branch != e.Autonomy.Branch {
				t.Fatalf("continue changed what the kickoff settled: %+v, from %+v", a, e.Autonomy)
			}
			if on, head := git("-C", a.Worktree, "rev-parse", "--abbrev-ref", "HEAD"), git("-C", a.Worktree, "rev-parse", "HEAD"); on != a.Branch || head != tip {
				t.Fatalf("the recorded tree %s is on %s at %s, want %s at %s", a.Worktree, on, head, a.Branch, tip)
			}
			if !slices.Equal(*posted, []string{"initiative: continue: the docs"}) {
				t.Fatalf("posted %q", *posted)
			}
			if evs := initiativeEvents(t, e.OID); evs[len(evs)-1] != "auto-continued|the docs" {
				t.Fatalf("events %q, want the last to keep what to do next", evs)
			}
		})
	}
}

// one that cannot open its conductor removes the branch it made, and not one it took up
func TestAContinueThatFailsLeavesTheInitiativeAsItWas(t *testing.T) {
	for _, merged := range []bool{false, true} {
		t.Run(fmt.Sprintf("merged %v", merged), func(t *testing.T) {
			e, tip, git := stoppedOnABranch(t)
			if merged {
				mergedAway(t, e, git)
				tip = ""
			}
			stubConductor(t, errors.New("no memory"))
			mustAct(t, effortstore.Update(context.Background(), e.OID, func(s *waveobj.Effort) error {
				s.Autonomy.Conductor, s.Autonomy.Workspace = "", seedWorkspace(t)
				return nil
			}))
			before := mustEffort(t, e.OID)
			err := autoAction(t, wshrpc.CommandEffortAutoData{EffortOID: e.OID, Action: effortauto.Action_Continue, WorkspaceId: "ws-1"})
			if err == nil || !strings.Contains(err.Error(), "no memory") {
				t.Fatalf("err = %v, want the start's error", err)
			}
			if got := mustEffort(t, e.OID); !reflect.DeepEqual(got.Autonomy, before.Autonomy) || got.Status != before.Status {
				t.Fatalf("the failed continue left status %s, %+v; want %s, %+v", got.Status, got.Autonomy, before.Status, before.Autonomy)
			}
			if got := git("for-each-ref", "--format=%(objectname)", "refs/heads/"+e.Autonomy.Branch); got != tip {
				t.Fatalf("the branch is at %q, want %q", got, tip)
			}
			tree := filepath.Join(orchestrate.WorktreeRoot(), orchestrate.InitiativeKey(e.OID))
			if _, serr := os.Stat(tree); (serr == nil) == merged {
				t.Fatalf("the tree is on disk: %v, want %v", serr == nil, !merged)
			}
		})
	}
}

func TestContinueRefusalsMakeNoBranch(t *testing.T) {
	cases := []struct {
		name    string
		a       waveobj.EffortAutonomy
		wantErr string
	}{
		{"in auto", waveobj.EffortAutonomy{State: waveobj.EffortAuto_Auto}, "EC-AUTO-STATE"},
		{"paused from a stop", waveobj.EffortAutonomy{State: waveobj.EffortAuto_Paused, PausedFrom: waveobj.EffortAuto_Stopped}, "EC-AUTO-STATE"},
		{"its conductor on another machine", waveobj.EffortAutonomy{State: waveobj.EffortAuto_Stopped, Conductor: "tab:" + uuid.NewString(), Workspace: uuid.NewString()}, "another machine"},
		{"its conductor closed on another machine", waveobj.EffortAutonomy{State: waveobj.EffortAuto_Done, Workspace: uuid.NewString()}, "another machine"},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			_, _, git := keptBranchEffort(t)
			starts, posted := stubConductor(t, nil)
			c.a.Landing = effortauto.Landing_Branch
			e := autoEffort(t, c.a, 1)
			err := autoAction(t, wshrpc.CommandEffortAutoData{EffortOID: e.OID, Action: effortauto.Action_Continue, WorkspaceId: "ws-1"})
			if err == nil || !strings.Contains(err.Error(), c.wantErr) {
				t.Fatalf("err = %v, want %s", err, c.wantErr)
			}
			if got := mustEffort(t, e.OID).Autonomy; !reflect.DeepEqual(got, e.Autonomy) || len(*starts) != 0 || len(*posted) != 0 {
				t.Fatalf("the refused continue left %+v, starts %+v, posted %q", got, *starts, *posted)
			}
			if out := git("branch", "--list", "wave/*"); out != "" {
				t.Fatalf("the refused continue made %s", out)
			}
		})
	}
}

// a finish that arrives between the continue and the line it owes would end what the user just continued
func TestAFinishDuringAContinueIsRefused(t *testing.T) {
	stubConductor(t, nil)
	e := autoEffort(t, waveobj.EffortAutonomy{State: waveobj.EffortAuto_Stopped, Landing: effortauto.Landing_Main}, 1)
	tab, err := wstore.DBMustGet[*waveobj.Tab](context.Background(), strings.TrimPrefix(e.Autonomy.Conductor, "tab:"))
	mustAct(t, err)
	report := filepath.Join(t.TempDir(), "report.md")
	mustAct(t, os.WriteFile(report, []byte("# What landed\n"), 0o644))
	finish := func() error {
		return autoAction(t, wshrpc.CommandEffortAutoData{EffortOID: e.OID, Action: effortauto.Action_Finish, Report: report,
			Summary: "stopped", SourceBlock: "block:" + tab.BlockIds[0]})
	}
	var during error
	conductor.Post = func(context.Context, string, string) { during = finish() }
	mustAct(t, autoAction(t, wshrpc.CommandEffortAutoData{EffortOID: e.OID, Action: effortauto.Action_Continue}))
	if a := mustEffort(t, e.OID).Autonomy; during == nil || a.State != waveobj.EffortAuto_Auto || a.Report != "" {
		t.Fatalf("a finish during the continue: err = %v leaving %+v, want it refused", during, a)
	}
	mustAct(t, finish())
}

func TestResumeReopensAKickoffsClosedConductor(t *testing.T) {
	starts, posted := stubConductor(t, nil)
	tabId, _ := seedConductorTab(t, uuid.NewString(), nil)
	var reopened []string
	prev := reopenConductor
	reopenConductor = func(_ context.Context, oid, workspaceId string) (string, error) {
		reopened = append(reopened, oid+" "+workspaceId)
		return tabId, nil
	}
	t.Cleanup(func() { reopenConductor = prev })
	e := autoEffort(t, waveobj.EffortAutonomy{State: waveobj.EffortAuto_Paused, PausedFrom: waveobj.EffortAuto_Kickoff, Session: "sess-1", Workspace: seedWorkspace(t)}, 1)

	mustAct(t, autoAction(t, wshrpc.CommandEffortAutoData{EffortOID: e.OID, Action: effortauto.Action_Resume, WorkspaceId: "ws-1"}))
	if !slices.Equal(reopened, []string{e.OID + " ws-1"}) || len(*starts) != 0 {
		t.Fatalf("reopened %q, started %+v; want the closed session reopened and no new one", reopened, *starts)
	}
	if a := mustEffort(t, e.OID).Autonomy; a.State != waveobj.EffortAuto_Kickoff || a.Conductor != "tab:"+tabId || a.Workspace != "ws-1" {
		t.Fatalf("resume left %+v", a)
	}
	if !slices.Equal(*posted, []string{"initiative: resumed"}) {
		t.Fatalf("posted %q", *posted)
	}
}

func TestAnAnswerToAClosedConductorStartsANewOne(t *testing.T) {
	closed := "tab:" + uuid.NewString()
	cases := []struct {
		name      string
		a         waveobj.EffortAutonomy
		action    string
		workspace string
		wantLine  string // "" when no new conductor starts
		wantErr   string
		elsewhere bool // the conductor runs on another machine: the line is owed to it there
		cleared   bool // the close cleared the record, as each does now; an older one still names the closed tab
	}{
		{"resume", waveobj.EffortAutonomy{State: waveobj.EffortAuto_Paused, PausedFrom: waveobj.EffortAuto_Auto}, effortauto.Action_Resume, "ws-1", "initiative: resumed", "", false, false},
		{"keep going", waveobj.EffortAutonomy{State: waveobj.EffortAuto_CheckIn}, effortauto.Action_KeepGoing, "ws-1", "initiative: check-in: keep going", "", false, false},
		{"keep going after a close that cleared the record", waveobj.EffortAutonomy{State: waveobj.EffortAuto_CheckIn}, effortauto.Action_KeepGoing, "ws-1", "initiative: check-in: keep going", "", false, true},
		{"stop", waveobj.EffortAutonomy{State: waveobj.EffortAuto_Auto}, effortauto.Action_Stop, "ws-1", "initiative: stop", "", false, true},
		{"continue", waveobj.EffortAutonomy{State: waveobj.EffortAuto_Done, Landing: effortauto.Landing_Main}, effortauto.Action_Continue, "ws-1", "initiative: continue", "", false, true},
		{"resume after the kickoff, its session recorded", waveobj.EffortAutonomy{State: waveobj.EffortAuto_Paused, PausedFrom: waveobj.EffortAuto_Auto, Session: "sess-1"}, effortauto.Action_Resume, "ws-1", "initiative: resumed", "", false, true},
		{"resume the kickoff, its session not recorded", waveobj.EffortAutonomy{State: waveobj.EffortAuto_Paused, PausedFrom: waveobj.EffortAuto_Kickoff}, effortauto.Action_Resume, "ws-1", "initiative: resumed", "", false, true},
		{"an action owing no line", waveobj.EffortAutonomy{State: waveobj.EffortAuto_Auto}, effortauto.Action_Pause, "", "", "", false, false},
		{"resume without a workspace", waveobj.EffortAutonomy{State: waveobj.EffortAuto_Paused, PausedFrom: waveobj.EffortAuto_Auto}, effortauto.Action_Resume, "", "", "EC-AUTO-WORKSPACE", false, false},
		{"keep going, the conductor on another machine", waveobj.EffortAutonomy{State: waveobj.EffortAuto_CheckIn}, effortauto.Action_KeepGoing, "ws-1", "initiative: check-in: keep going", "", true, false},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			starts, posted := stubConductor(t, nil)
			c.a.Conductor, c.a.Harness = closed, "pi"
			if c.elsewhere {
				// a workspace this store does not have
				c.a.Workspace = uuid.NewString()
			}
			if c.cleared {
				c.a.Conductor, c.a.Workspace = "", seedWorkspace(t)
			}
			e := autoEffort(t, c.a, 1)
			err := autoAction(t, wshrpc.CommandEffortAutoData{EffortOID: e.OID, Action: c.action, WorkspaceId: c.workspace})
			if c.wantErr != "" {
				if err == nil || !strings.Contains(err.Error(), c.wantErr) {
					t.Fatalf("err = %v, want %s", err, c.wantErr)
				}
				if a := mustEffort(t, e.OID).Autonomy; a.State != c.a.State || len(*starts) != 0 {
					t.Fatalf("a refused answer left %+v and started %d conductors", a, len(*starts))
				}
				return
			}
			if err != nil {
				t.Fatal(err)
			}
			a := mustEffort(t, e.OID).Autonomy
			if c.wantLine == "" || c.elsewhere {
				if len(*starts) != 0 || a.Conductor != closed {
					t.Fatalf("started %d conductors, conductor %q", len(*starts), a.Conductor)
				}
				if c.elsewhere && !slices.Equal(*posted, []string{c.wantLine}) {
					t.Fatalf("posted %q", *posted)
				}
				return
			}
			if len(*starts) != 1 || (*starts)[0] != (conductorStart{e.OID, "ws-1", "pi"}) {
				t.Fatalf("starts = %+v", *starts)
			}
			if a.Conductor == closed || !strings.HasPrefix(a.Conductor, "tab:") {
				t.Fatalf("conductor = %q, want the new tab", a.Conductor)
			}
			if !slices.Equal(*posted, []string{c.wantLine}) {
				t.Fatalf("posted %q", *posted)
			}
		})
	}
}

// a line owed meanwhile opened a replacement (replaceLocked) while the press started a new conductor for its own line
func TestAnAnswerLeavesAReplacementStartedMeanwhile(t *testing.T) {
	ctx := context.Background()
	_, posted := stubConductor(t, nil)
	closed, replacement := "tab:"+uuid.NewString(), "tab:"+uuid.NewString()
	paused := waveobj.EffortAutonomy{State: waveobj.EffortAuto_Paused, PausedFrom: waveobj.EffortAuto_Auto, Conductor: closed, Harness: "pi"}
	e := autoEffort(t, paused, 1)
	var startedTab string
	startConductor = func(ctx context.Context, oid, _, _, _ string) (string, error) {
		startedTab, _ = seedConductorTab(t, oid, nil)
		seedWorkspace(t, startedTab)
		if err := effortstore.Update(ctx, oid, func(s *waveobj.Effort) error {
			s.Autonomy.Conductor = replacement
			return nil
		}); err != nil {
			t.Fatal(err)
		}
		return startedTab, nil
	}

	err := autoAction(t, wshrpc.CommandEffortAutoData{EffortOID: e.OID, Action: effortauto.Action_Resume, WorkspaceId: "ws-1"})
	if !errors.Is(err, effortauto.ErrState) {
		t.Fatalf("err = %v, want ErrState", err)
	}
	a := mustEffort(t, e.OID).Autonomy
	if a.Conductor != replacement || a.State != waveobj.EffortAuto_Paused {
		t.Fatalf("conductor %q in state %s, want the replacement %q kept and the resume not applied", a.Conductor, a.State, replacement)
	}
	if len(*posted) != 0 {
		t.Fatalf("posted %q", *posted)
	}
	if tab, _ := wstore.DBGet[*waveobj.Tab](ctx, startedTab); tab != nil {
		t.Fatalf("the unrecorded new conductor %s stayed open", startedTab)
	}
}

// overlapWindow is how long a test keeps a conductor's start open for a press that does not wait for it.
const overlapWindow = 300 * time.Millisecond

// the phone and the desk answer one check-in while its conductor's tab is closed
func TestTwoPressesStartOneConductor(t *testing.T) {
	noMemory := errors.New("no memory")
	cases := []struct {
		name                  string
		firstStart            error
		wantFirst, wantSecond error
		wantStarts            int32
	}{
		{"the first start works", nil, nil, effortauto.ErrState, 1},
		{"the first start fails", noMemory, noMemory, nil, 2},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			_, posted := stubConductor(t, nil)
			seedWindows(t, "ws-1")
			closed := "tab:" + uuid.NewString()
			e := autoEffort(t, waveobj.EffortAutonomy{State: waveobj.EffortAuto_CheckIn, Conductor: closed}, 1)
			tabs := []string{uuid.NewString(), uuid.NewString()}
			firstOpen, secondOpen := make(chan struct{}), make(chan struct{})
			var starts atomic.Int32
			startConductor = func(ctx context.Context, oid, _, _, _ string) (string, error) {
				if starts.Add(1) == 1 {
					close(firstOpen)
					select {
					case <-secondOpen:
						t.Error("a second conductor started while the first was starting")
					case <-time.After(overlapWindow):
					}
					return tabs[0], c.firstStart
				}
				close(secondOpen)
				if s, err := effortstore.Get(ctx, oid); err != nil || s.Autonomy.State != waveobj.EffortAuto_CheckIn || s.Autonomy.Conductor != closed {
					t.Errorf("the first press left %+v, %v", s, err)
				}
				return tabs[1], nil
			}
			phone := make(chan error, 1)
			go func() { phone <- RemoteInitiative(context.Background(), e.OID, effortauto.Action_KeepGoing) }()
			select {
			case <-firstOpen:
			case err := <-phone:
				t.Fatalf("the first press started no conductor: %v", err)
			}
			second := autoAction(t, wshrpc.CommandEffortAutoData{EffortOID: e.OID, Action: effortauto.Action_KeepGoing, WorkspaceId: "ws-1"})
			first := <-phone
			if !errors.Is(first, c.wantFirst) || !errors.Is(second, c.wantSecond) {
				t.Fatalf("first press %v, second press %v", first, second)
			}
			a := mustEffort(t, e.OID).Autonomy
			if want := "tab:" + tabs[c.wantStarts-1]; starts.Load() != c.wantStarts || a.Conductor != want || a.State != waveobj.EffortAuto_Auto {
				t.Fatalf("%d starts left %+v, want conductor %s", starts.Load(), a, want)
			}
			if !slices.Equal(*posted, []string{"initiative: check-in: keep going"}) {
				t.Fatalf("posted %q", *posted)
			}
		})
	}
}

func TestPauseAndResumeDuringTheFirstStartStartOneConductor(t *testing.T) {
	_, posted := stubConductor(t, nil)
	e := &waveobj.Effort{Title: "Starting"}
	if err := effortstore.Create(context.Background(), e); err != nil {
		t.Fatal(err)
	}
	cleanupEffort(t, e.OID)
	first, _ := seedConductorTab(t, e.OID, nil)
	second, _ := seedConductorTab(t, e.OID, nil)
	var starts atomic.Int32
	var pauseErr, resumeErr error
	pressed := make(chan struct{})
	startConductor = func(context.Context, string, string, string, string) (string, error) {
		if starts.Add(1) > 1 {
			return second, nil
		}
		go func() {
			defer close(pressed)
			pauseErr = autoAction(t, wshrpc.CommandEffortAutoData{EffortOID: e.OID, Action: effortauto.Action_Pause})
			resumeErr = autoAction(t, wshrpc.CommandEffortAutoData{EffortOID: e.OID, Action: effortauto.Action_Resume, WorkspaceId: "ws-1"})
		}()
		select {
		case <-pressed:
		case <-time.After(overlapWindow):
		}
		return first, nil
	}
	if err := autoAction(t, wshrpc.CommandEffortAutoData{EffortOID: e.OID, Action: effortauto.Action_Start, WorkspaceId: "ws-1"}); err != nil {
		t.Fatal(err)
	}
	<-pressed
	if pauseErr != nil || resumeErr != nil {
		t.Fatalf("pause %v, resume %v", pauseErr, resumeErr)
	}
	if a := mustEffort(t, e.OID).Autonomy; starts.Load() != 1 || a.Conductor != "tab:"+first || a.State != waveobj.EffortAuto_Kickoff {
		t.Fatalf("%d starts left %+v, want conductor %s", starts.Load(), a, first)
	}
	if !slices.Equal(*posted, []string{"initiative: resumed"}) {
		t.Fatalf("posted %q", *posted)
	}
}

func TestAResumeBeforeTheFirstStartStartsTheOnlyConductor(t *testing.T) {
	for _, closed := range []bool{false, true} {
		t.Run(fmt.Sprintf("closed since %v", closed), func(t *testing.T) { resumeBeforeTheFirstStart(t, closed) })
	}
}

func resumeBeforeTheFirstStart(t *testing.T, closed bool) {
	starts, _ := stubConductor(t, nil)
	e := &waveobj.Effort{Title: "Not started yet", Autonomy: &waveobj.EffortAutonomy{State: waveobj.EffortAuto_Kickoff}}
	if err := effortstore.Create(context.Background(), e); err != nil {
		t.Fatal(err)
	}
	cleanupEffort(t, e.OID)
	for _, action := range []string{effortauto.Action_Pause, effortauto.Action_Resume} {
		if err := autoAction(t, wshrpc.CommandEffortAutoData{EffortOID: e.OID, Action: action, WorkspaceId: "ws-1"}); err != nil {
			t.Fatal(err)
		}
	}
	if closed {
		// as the close leaves it
		if err := effortstore.Update(context.Background(), e.OID, func(s *waveobj.Effort) error {
			s.Autonomy.Conductor = ""
			return nil
		}); err != nil {
			t.Fatal(err)
		}
	}
	resumed := mustEffort(t, e.OID).Autonomy.Conductor
	rtn, err := launchConductor(context.Background(), e.OID, "ws-1")
	if err != nil {
		t.Fatal(err)
	}
	if a := rtn.Effort.Autonomy; len(*starts) != 1 || a.Conductor != resumed || a.State != waveobj.EffortAuto_Kickoff {
		t.Fatalf("%d starts left %+v, want conductor %s", len(*starts), a, resumed)
	}
}

func TestUnblockingAChunkOwesTheConductor(t *testing.T) {
	ctx := context.Background()
	_, posted := stubConductor(t, nil)
	e := autoEffort(t, waveobj.EffortAutonomy{State: waveobj.EffortAuto_Auto}, 2)
	setStatus := func(status string) {
		t.Helper()
		if _, err := (&WshServer{}).EffortMutateCommand(ctx, wshrpc.CommandEffortMutateData{
			EffortOID: e.OID, Ops: []wshrpc.EffortOp{{Op: "setChunkStatus", Chunk: "c2", Status: status}},
		}); err != nil {
			t.Fatal(err)
		}
	}
	setStatus("blocked")
	setStatus("active")
	if !slices.Equal(*posted, []string{"initiative: chunk unblocked: c2"}) {
		t.Fatalf("posted %q", *posted)
	}
}

func TestFinish(t *testing.T) {
	ctx := context.Background()
	stubConductor(t, nil)
	report := filepath.Join(t.TempDir(), "report.md")
	if err := os.WriteFile(report, []byte("# What landed\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	cases := []struct {
		name, landing, state, status string
		filed                        bool // report data sent; an older wsh sends none
	}{
		{"branch", effortauto.Landing_Branch, waveobj.EffortAuto_Review, "active", true},
		{"main", effortauto.Landing_Main, waveobj.EffortAuto_Done, "done", true},
		{"no report data", effortauto.Landing_Main, waveobj.EffortAuto_Done, "done", false},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			oid := uuid.NewString()
			tabId, block := seedConductorTab(t, oid, nil)
			e := &waveobj.Effort{OID: oid, Title: "Finishing", Chunks: []waveobj.EffortChunk{{Label: "a", Status: "done"}},
				Autonomy: &waveobj.EffortAutonomy{State: waveobj.EffortAuto_Auto, Landing: c.landing, Conductor: "tab:" + tabId}}
			if err := effortstore.Create(ctx, e); err != nil {
				t.Fatal(err)
			}
			cleanupEffort(t, oid)
			finish := wshrpc.CommandEffortAutoData{EffortOID: oid, Action: effortauto.Action_Finish, Report: report, Summary: "all landed"}

			_, worker := seedConductorTab(t, oid, waveobj.MetaMapType{})
			for name, from := range map[string]string{"no block": "", "another block": worker} {
				finish.SourceBlock = from
				if err := autoAction(t, finish); err == nil {
					t.Fatalf("finish from %s was accepted", name)
				}
			}
			if got := mustEffort(t, oid).Autonomy.State; got != waveobj.EffortAuto_Auto {
				t.Fatalf("a refused finish moved the state to %s", got)
			}

			finish.SourceBlock = block
			// the initiative has one chunk, so #2 is out of range
			finish.ReportData = &waveobj.EffortReport{Done: []waveobj.EffortReportClause{{Text: "shipped", Refs: []string{"#2"}}}}
			if err := autoAction(t, finish); err == nil || !strings.Contains(err.Error(), "done[1] refs[1]") {
				t.Fatalf("err = %v, want a refusal naming done[1] refs[1]", err)
			}
			if a := mustEffort(t, oid).Autonomy; a.State != waveobj.EffortAuto_Auto || a.Report != "" || a.Summary != "" || a.ReportData != nil {
				t.Fatalf("a refused finish stored %+v", a)
			}

			finish.ReportData = nil
			if c.filed {
				finish.ReportData = &waveobj.EffortReport{Done: []waveobj.EffortReportClause{{Text: "shipped", Refs: []string{"#1"}}}}
			}
			before := time.Now().UnixMilli()
			if err := autoAction(t, finish); err != nil {
				t.Fatal(err)
			}
			got := mustEffort(t, oid)
			if got.Autonomy.State != c.state || got.Status != c.status || got.Autonomy.Summary != "all landed" {
				t.Fatalf("finish left state %s status %s summary %q", got.Autonomy.State, got.Status, got.Autonomy.Summary)
			}
			switch data := got.Autonomy.ReportData; {
			case !c.filed && data != nil:
				t.Fatalf("a finish with no report data stored %+v", data)
			case c.filed && (data == nil || data.Ts < before || data.Done[0].Text != "shipped"):
				t.Fatalf("stored report data %+v, want it stamped from %d", data, before)
			}
			b, err := os.ReadFile(got.Autonomy.Report)
			if err != nil || string(b) != "# What landed\n" || got.Autonomy.Report == report {
				t.Fatalf("stored report %s: %q, %v", got.Autonomy.Report, b, err)
			}
		})
	}
}

func TestFinishRecordsABranchWithNoCommits(t *testing.T) {
	ctx := context.Background()
	report := filepath.Join(t.TempDir(), "report.md")
	mustAct(t, os.WriteFile(report, []byte("# What landed\n"), 0o644))
	cases := []struct {
		name, landing string
		arrange       func(t *testing.T, tree string, git func(...string) string)
		want          bool
	}{
		{"no commits", effortauto.Landing_Branch, func(*testing.T, string, func(...string) string) {}, true},
		{"a commit main lacks", effortauto.Landing_Branch, func(_ *testing.T, tree string, git func(...string) string) {
			git("-C", tree, "commit", "-q", "--allow-empty", "-m", "work")
		}, false},
		{"git cannot be read", effortauto.Landing_Branch, func(t *testing.T, _ string, _ func(...string) string) {
			initiativeProjectPath = func(string) (string, error) { return t.TempDir(), nil }
		}, false},
		{"on main", effortauto.Landing_Main, func(*testing.T, string, func(...string) string) {}, false},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			e, _, git := keptBranchEffort(t)
			mustAct(t, handoffOn(t, e.OID, c.landing))
			a := mustEffort(t, e.OID).Autonomy
			c.arrange(t, a.Worktree, git)
			tab, err := wstore.DBMustGet[*waveobj.Tab](ctx, strings.TrimPrefix(a.Conductor, "tab:"))
			mustAct(t, err)
			mustAct(t, autoAction(t, wshrpc.CommandEffortAutoData{EffortOID: e.OID, Action: effortauto.Action_Finish, Report: report,
				Summary: "stopped", SourceBlock: "block:" + tab.BlockIds[0]}))
			if got := mustEffort(t, e.OID).Autonomy.NoCommits; got != c.want {
				t.Fatalf("NoCommits = %v, want %v", got, c.want)
			}
		})
	}
}

func TestStanding(t *testing.T) {
	ctx := context.Background()
	stubConductor(t, nil)
	status := &waveobj.EffortStanding{Headline: "two chunks from the done line", Risk: "the merge",
		Points: []waveobj.EffortStandingPoint{{Label: "tests", Text: "one flaky"}}}
	seed := func(t *testing.T, state string) (oid, conductorBlock, otherBlock string) {
		oid = uuid.NewString()
		tabId, block := seedConductorTab(t, oid, nil)
		e := &waveobj.Effort{OID: oid, Title: "Standing " + state, Chunks: []waveobj.EffortChunk{{Label: "a", Status: "pending"}},
			Events:   []waveobj.EffortEvent{{Ts: 1, Kind: "run-started", Text: "r1"}},
			Autonomy: &waveobj.EffortAutonomy{State: state, Conductor: "tab:" + tabId, Standing: &waveobj.EffortStanding{Headline: "old", Risk: "old risk", Ts: 1}}}
		if err := effortstore.Create(ctx, e); err != nil {
			t.Fatal(err)
		}
		cleanupEffort(t, oid)
		_, other := seedConductorTab(t, oid, waveobj.MetaMapType{})
		return oid, block, other
	}
	standing := func(oid, from string, s *waveobj.EffortStanding) error {
		return autoAction(t, wshrpc.CommandEffortAutoData{EffortOID: oid, Action: effortauto.Action_Standing, Standing: s, SourceBlock: from})
	}

	t.Run("the conductor replaces the status and the events stay", func(t *testing.T) {
		oid, block, _ := seed(t, waveobj.EffortAuto_Auto)
		before := mustEffort(t, oid)
		start := time.Now().UnixMilli()
		if err := standing(oid, block, &waveobj.EffortStanding{Headline: "  close  ", Ts: 42, Points: status.Points}); err != nil {
			t.Fatal(err)
		}
		got := mustEffort(t, oid)
		s := got.Autonomy.Standing
		if s == nil || s.Headline != "close" || s.Risk != "" || !slices.Equal(s.Points, status.Points) || s.Ts < start || s.Ts > time.Now().UnixMilli() {
			t.Fatalf("standing = %+v, want the new status with no risk and the server's time", s)
		}
		if !slices.Equal(got.Events, before.Events) || got.Autonomy.State != waveobj.EffortAuto_Auto {
			t.Fatalf("standing changed events %+v or state %s", got.Events, got.Autonomy.State)
		}
	})

	t.Run("refusals leave the status", func(t *testing.T) {
		oid, block, other := seed(t, waveobj.EffortAuto_Auto)
		cases := []struct {
			name, from string
			s          *waveobj.EffortStanding
			want       string
		}{
			{"no block", "", status, "only the initiative's conductor"},
			{"another tab", other, status, "only the initiative's conductor"},
			{"an invalid status", block, &waveobj.EffortStanding{}, "EC-AUTO-STANDING: headline"},
		}
		for _, c := range cases {
			if err := standing(oid, c.from, c.s); err == nil || !strings.Contains(err.Error(), c.want) {
				t.Fatalf("%s: err = %v, want %q", c.name, err, c.want)
			}
		}
		if s := mustEffort(t, oid).Autonomy.Standing; s.Headline != "old" {
			t.Fatalf("a refused standing left %+v", s)
		}
	})

	for _, state := range []string{waveobj.EffortAuto_Kickoff, waveobj.EffortAuto_Done} {
		t.Run("refused in "+state, func(t *testing.T) {
			oid, block, _ := seed(t, state)
			if err := standing(oid, block, status); !errors.Is(err, effortauto.ErrState) {
				t.Fatalf("err = %v, want ErrState", err)
			}
			if s := mustEffort(t, oid).Autonomy.Standing; s.Headline != "old" {
				t.Fatalf("a refused standing left %+v", s)
			}
		})
	}

	t.Run("refused on an initiative that is not autonomous", func(t *testing.T) {
		e := &waveobj.Effort{Title: "Ordinary"}
		if err := effortstore.Create(ctx, e); err != nil {
			t.Fatal(err)
		}
		cleanupEffort(t, e.OID)
		_, block := seedConductorTab(t, e.OID, nil)
		if err := standing(e.OID, block, status); !errors.Is(err, effortauto.ErrState) {
			t.Fatalf("err = %v, want ErrState", err)
		}
	})
}

// the compaction hook reads the conductor's opening through the RPC, by the calling terminal's block
func TestEffortRegroundAnswersTheConductorsBlock(t *testing.T) {
	ctx := context.Background()
	e := autoEffort(t, waveobj.EffortAutonomy{State: waveobj.EffortAuto_Auto, Conductor: "tab:pending", Kickoff: "C:/k.md"}, 1)
	tabId, block := seedConductorTab(t, e.OID, nil)
	if err := effortstore.Update(ctx, e.OID, func(s *waveobj.Effort) error {
		s.Autonomy.Conductor = "tab:" + tabId
		return nil
	}); err != nil {
		t.Fatal(err)
	}
	rtn, err := (&WshServer{}).EffortRegroundCommand(ctx, wshrpc.CommandEffortRegroundData{BlockORef: block})
	if err != nil {
		t.Fatal(err)
	}
	for _, want := range []string{e.Title, e.OID, "C:/k.md"} {
		if !strings.Contains(rtn.Text, want) {
			t.Fatalf("reground text = %q, want the conductor's opening naming %q", rtn.Text, want)
		}
	}
}

func TestLeaveMakesAnOrdinaryInitiativeAndClosesItsConductor(t *testing.T) {
	ctx := context.Background()
	cases := []struct {
		name string
		a    waveobj.EffortAutonomy
	}{
		{"kickoff", waveobj.EffortAutonomy{State: waveobj.EffortAuto_Kickoff}},
		{"auto", waveobj.EffortAutonomy{State: waveobj.EffortAuto_Auto, Pending: []string{effortauto.Line("resumed")}}},
		{"review on a branch", waveobj.EffortAutonomy{State: waveobj.EffortAuto_Review, Landing: effortauto.Landing_Branch, Branch: "wave/x"}},
		{"conductor tab closed", waveobj.EffortAutonomy{State: waveobj.EffortAuto_Paused, Conductor: "tab:" + uuid.NewString()}},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			_, posted := stubConductor(t, nil)
			e := autoEffort(t, c.a, 2)
			tabId := strings.TrimPrefix(e.Autonomy.Conductor, "tab:")
			ws := &waveobj.Workspace{OID: uuid.NewString(), TabIds: []string{tabId}}
			if err := wstore.DBInsert(ctx, ws); err != nil {
				t.Fatal(err)
			}
			t.Cleanup(func() { wstore.DBDelete(ctx, waveobj.OType_Workspace, ws.OID) })
			if err := effortstore.Update(ctx, e.OID, func(s *waveobj.Effort) error {
				s.Chunks[0].WakeTs = time.Now().Add(time.Hour).UnixMilli()
				return nil
			}); err != nil {
				t.Fatal(err)
			}

			if err := autoAction(t, wshrpc.CommandEffortAutoData{EffortOID: e.OID, Action: effortauto.Action_Leave}); err != nil {
				t.Fatal(err)
			}
			after := mustEffort(t, e.OID)
			if after.Autonomy != nil || len(after.Chunks) != 2 {
				t.Fatalf("after leave: autonomy %+v, %d chunks; want none and the 2 chunks kept", after.Autonomy, len(after.Chunks))
			}
			if after.Chunks[0].WakeTs != 0 {
				t.Fatalf("after leave: chunk wake %d, want it cleared (it could never fire)", after.Chunks[0].WakeTs)
			}
			if tab, _ := wstore.DBGet[*waveobj.Tab](ctx, tabId); tab != nil {
				t.Fatalf("the conductor's tab %s stayed open", tabId)
			}
			if len(*posted) != 0 {
				t.Fatalf("posted %q to a conductor that is gone", *posted)
			}
			err := autoAction(t, wshrpc.CommandEffortAutoData{EffortOID: e.OID, Action: effortauto.Action_Leave})
			if !errors.Is(err, effortauto.ErrState) {
				t.Fatalf("a second leave: err = %v, want ErrState", err)
			}
		})
	}
}

func TestReopenGivesAClosedConductorBack(t *testing.T) {
	closed := "tab:" + uuid.NewString()
	cases := []struct {
		name       string
		a          waveobj.EffortAutonomy
		workspace  string
		wantReopen bool
		wantErr    string
	}{
		{"done, its tab closed", waveobj.EffortAutonomy{State: waveobj.EffortAuto_Done, Conductor: closed, Session: "sess-1"}, "ws-1", true, ""},
		{"its tab still open", waveobj.EffortAutonomy{State: waveobj.EffortAuto_Done, Session: "sess-1"}, "ws-1", false, ""},
		{"closed before its session was recorded", waveobj.EffortAutonomy{State: waveobj.EffortAuto_Done, Conductor: closed}, "ws-1", false, "EC-AUTO-REOPEN"},
		{"no workspace to open it in", waveobj.EffortAutonomy{State: waveobj.EffortAuto_Done, Conductor: closed, Session: "sess-1"}, "", false, "EC-AUTO-WORKSPACE"},
		// its tab and the workspace it closed in are not in this store
		{"another machine's", waveobj.EffortAutonomy{State: waveobj.EffortAuto_Auto, Conductor: closed, Session: "sess-1", Workspace: uuid.NewString()}, "ws-1", false, "another machine"},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			stubConductor(t, nil)
			var reopened []string
			prev := reopenConductor
			reopenConductor = func(_ context.Context, oid, workspaceId string) (string, error) {
				reopened = append(reopened, oid+" "+workspaceId)
				return uuid.NewString(), nil
			}
			t.Cleanup(func() { reopenConductor = prev })
			e := autoEffort(t, c.a, 1)

			err := autoAction(t, wshrpc.CommandEffortAutoData{EffortOID: e.OID, Action: effortauto.Action_Reopen, WorkspaceId: c.workspace})
			if c.wantErr != "" {
				if err == nil || !strings.Contains(err.Error(), c.wantErr) {
					t.Fatalf("err = %v, want %s", err, c.wantErr)
				}
			} else if err != nil {
				t.Fatal(err)
			}
			a := mustEffort(t, e.OID).Autonomy
			if !c.wantReopen {
				if len(reopened) != 0 || a.Conductor != e.Autonomy.Conductor {
					t.Fatalf("reopened %q, conductor %q; want neither changed", reopened, a.Conductor)
				}
				return
			}
			if !slices.Equal(reopened, []string{e.OID + " ws-1"}) {
				t.Fatalf("reopened %q", reopened)
			}
			if a.Conductor == closed || !strings.HasPrefix(a.Conductor, "tab:") || a.State != c.a.State {
				t.Fatalf("conductor %q in state %s, want the reopened tab and the state kept", a.Conductor, a.State)
			}
		})
	}
}

// a line owed meanwhile opened a replacement (replaceLocked) while the press reopened the conductor closed at rest
func TestReopenLeavesAReplacementStartedMeanwhile(t *testing.T) {
	ctx := context.Background()
	stubConductor(t, nil)
	e := &waveobj.Effort{Title: "Replaced meanwhile", Autonomy: &waveobj.EffortAutonomy{State: waveobj.EffortAuto_Auto, Session: "sess-1", Workspace: seedWorkspace(t)}}
	if err := effortstore.Create(ctx, e); err != nil {
		t.Fatal(err)
	}
	cleanupEffort(t, e.OID)
	replacement := "tab:" + uuid.NewString()
	var reopenedTab string
	prev := reopenConductor
	reopenConductor = func(ctx context.Context, oid, workspaceId string) (string, error) {
		reopenedTab, _ = seedConductorTab(t, oid, nil)
		seedWorkspace(t, reopenedTab)
		if err := effortstore.Update(ctx, oid, func(s *waveobj.Effort) error {
			s.Autonomy.Conductor = replacement
			return nil
		}); err != nil {
			t.Fatal(err)
		}
		return reopenedTab, nil
	}
	t.Cleanup(func() { reopenConductor = prev })

	err := autoAction(t, wshrpc.CommandEffortAutoData{EffortOID: e.OID, Action: effortauto.Action_Reopen, WorkspaceId: "ws-1"})
	if !errors.Is(err, effortauto.ErrState) {
		t.Fatalf("err = %v, want ErrState", err)
	}
	if a := mustEffort(t, e.OID).Autonomy; a.Conductor != replacement {
		t.Fatalf("conductor = %q, want the replacement %q kept", a.Conductor, replacement)
	}
	if tab, _ := wstore.DBGet[*waveobj.Tab](ctx, reopenedTab); tab != nil {
		t.Fatalf("the unrecorded reopened conductor %s stayed open", reopenedTab)
	}
}

// the request's budget (5 s by default) runs out while the conductor's tab opens: the open runs on under its own bound
// and is recorded, rather than failing with its record dropped
func TestAConductorOpenOutlivesTheRequestBudget(t *testing.T) {
	closed := "tab:" + uuid.NewString()
	cases := []struct {
		name   string
		a      *waveobj.EffortAutonomy // nil: an ordinary initiative entering the mode
		action string
	}{
		{"start", nil, effortauto.Action_Start},
		{"resume, its tab closed", &waveobj.EffortAutonomy{State: waveobj.EffortAuto_Paused, PausedFrom: waveobj.EffortAuto_Auto, Conductor: closed}, effortauto.Action_Resume},
		{"reopen", &waveobj.EffortAutonomy{State: waveobj.EffortAuto_Done, Conductor: closed, Session: "sess-1"}, effortauto.Action_Reopen},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			stubConductor(t, nil)
			ctx, spend := context.WithCancel(context.Background())
			defer spend()
			// the budget runs out mid-launch; a launch whose store writes then fail removes its tab, as launchTab does
			launch := func(lctx context.Context) (string, error) {
				spend()
				if _, bounded := lctx.Deadline(); !bounded {
					t.Error("the launch runs with no bound")
				}
				if err := lctx.Err(); err != nil {
					return "", err
				}
				return uuid.NewString(), nil
			}
			prevStart, prevReopen := startConductor, reopenConductor
			startConductor = func(lctx context.Context, _, _, _, _ string) (string, error) { return launch(lctx) }
			reopenConductor = func(lctx context.Context, _, _ string) (string, error) { return launch(lctx) }
			t.Cleanup(func() { startConductor, reopenConductor = prevStart, prevReopen })
			var oid string
			if c.a == nil {
				e := &waveobj.Effort{Title: "Ordinary"}
				if err := effortstore.Create(context.Background(), e); err != nil {
					t.Fatal(err)
				}
				cleanupEffort(t, e.OID)
				oid = e.OID
			} else {
				oid = autoEffort(t, *c.a, 1).OID
			}

			if _, err := (&WshServer{}).EffortAutoCommand(ctx, wshrpc.CommandEffortAutoData{EffortOID: oid, Action: c.action, WorkspaceId: "ws-1"}); err != nil {
				t.Fatal(err)
			}
			if a := mustEffort(t, oid).Autonomy; a == nil || a.Conductor == closed || !strings.HasPrefix(a.Conductor, "tab:") {
				t.Fatalf("autonomy %+v, want the opened conductor recorded", a)
			}
		})
	}
}

// Manual drops the record first, so a tab close the spent budget cut would leave a conductor nothing records
func TestLeaveClosesTheConductorAfterTheRequestBudget(t *testing.T) {
	stubConductor(t, nil)
	e := autoEffort(t, waveobj.EffortAutonomy{State: waveobj.EffortAuto_Auto}, 1)
	tabId := strings.TrimPrefix(e.Autonomy.Conductor, "tab:")
	seedWorkspace(t, tabId)
	spent, spend := context.WithCancel(context.Background())
	spend()

	if _, err := (&WshServer{}).EffortAutoCommand(spent, wshrpc.CommandEffortAutoData{EffortOID: e.OID, Action: effortauto.Action_Leave}); err != nil {
		t.Fatal(err)
	}
	if tab, _ := wstore.DBGet[*waveobj.Tab](context.Background(), tabId); tab != nil {
		t.Fatalf("the conductor's tab %s stayed open", tabId)
	}
}
