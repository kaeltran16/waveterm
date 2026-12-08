// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

package wshserver

import (
	"context"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"

	"github.com/google/uuid"
	"github.com/wavetermdev/waveterm/pkg/effortstore"
	"github.com/wavetermdev/waveterm/pkg/orchestrate"
	"github.com/wavetermdev/waveterm/pkg/waveobj"
	"github.com/wavetermdev/waveterm/pkg/wshrpc"
	"github.com/wavetermdev/waveterm/pkg/wstore"
)

// changeMapRepo is a temp project on main that the initiative's project resolves to, and a commit of one new
// file on the checked-out branch, returning its sha.
func changeMapRepo(t *testing.T) (string, func(args ...string) string, func(path string) string) {
	t.Helper()
	dir, git := copyBaseRepo(t)
	old := initiativeProjectPath
	initiativeProjectPath = func(string) (string, error) { return dir, nil }
	t.Cleanup(func() { initiativeProjectPath = old })
	commit := func(path string) string {
		t.Helper()
		full := filepath.Join(dir, filepath.FromSlash(path))
		if err := os.MkdirAll(filepath.Dir(full), 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(full, []byte(path+"\n"), 0o644); err != nil {
			t.Fatal(err)
		}
		git("add", path)
		git("commit", "-m", path)
		return git("rev-parse", "HEAD")
	}
	return dir, git, commit
}

func changeMapEffort(t *testing.T, a *waveobj.EffortAutonomy, project string) string {
	t.Helper()
	e := &waveobj.Effort{Title: "Change map", Status: "active", Project: project, Autonomy: a}
	if err := effortstore.Create(context.Background(), e); err != nil {
		t.Fatal(err)
	}
	cleanupEffort(t, e.OID)
	return e.OID
}

func changeMap(t *testing.T, oid string) *wshrpc.EffortChangeMap {
	t.Helper()
	m, err := (&WshServer{}).EffortChangeMapCommand(context.Background(), wshrpc.CommandEffortChangeMapData{EffortOID: "effort:" + oid})
	if err != nil {
		t.Fatal(err)
	}
	return m
}

func mapPaths(m *wshrpc.EffortChangeMap) []string {
	var paths []string
	for _, g := range m.Groups {
		paths = append(paths, g.Paths...)
	}
	slices.Sort(paths)
	return paths
}

func TestEffortChangeMapOfABranchInReview(t *testing.T) {
	dir, git, commit := changeMapRepo(t)
	// origin/HEAD names an origin/main left behind local main, before the fork
	git("update-ref", "refs/remotes/origin/main", "HEAD")
	git("symbolic-ref", "refs/remotes/origin/HEAD", "refs/remotes/origin/main")
	commit("pkg/beforefork.go")
	git("branch", "wave/init-abcd1234")
	commit("pkg/afterfork.go")
	git("checkout", "-q", "wave/init-abcd1234")
	commit("frontend/app/x.tsx")
	commit("frontend/app/x.test.tsx")
	git("checkout", "-q", "main")
	oid := changeMapEffort(t, &waveobj.EffortAutonomy{State: waveobj.EffortAuto_Review, Landing: "branch", Branch: "wave/init-abcd1234"}, "p")

	m := changeMap(t, oid)
	if m.Base != "main" || m.Head != "wave/init-abcd1234" || m.Form != "mergebase" || m.Commits != 2 {
		t.Fatalf("range %s %s %s, %d commits; want main wave/init-abcd1234 mergebase, 2 commits", m.Base, m.Head, m.Form, m.Commits)
	}
	if got, want := mapPaths(m), []string{"frontend/app/x.test.tsx", "frontend/app/x.tsx"}; !slices.Equal(got, want) {
		t.Fatalf("paths %v, want %v", got, want)
	}
	if !strings.EqualFold(filepath.Clean(m.Cwd), filepath.Clean(dir)) {
		t.Fatalf("cwd %s, want the repo root %s", m.Cwd, dir)
	}
}

func TestEffortChangeMapOfAMergedBranch(t *testing.T) {
	_, git, commit := changeMapRepo(t)
	git("checkout", "-q", "-b", "wave/init-abcd1234")
	commit("pkg/a/a.go")
	commit("pkg/a/a_test.go")
	git("checkout", "-q", "main")
	commit("main.txt")
	git("merge", "--no-ff", "-q", "-m", "merge", "wave/init-abcd1234")
	merge := git("rev-parse", "HEAD")
	first := git("rev-parse", "HEAD^1")
	commit("later.txt")
	git("branch", "-D", "wave/init-abcd1234")
	oid := changeMapEffort(t, &waveobj.EffortAutonomy{State: waveobj.EffortAuto_Done, Landing: "branch", Branch: "wave/init-abcd1234",
		Merge: &waveobj.RunLand{State: orchestrate.LandState_Landed, Commit: merge}}, "p")

	m := changeMap(t, oid)
	if m.Base != first || m.Head != merge || m.Form != "tips" || m.Commits != 2 {
		t.Fatalf("range %s %s %s, %d commits; want %s %s tips, 2 commits", m.Base, m.Head, m.Form, m.Commits, first, merge)
	}
	if got, want := mapPaths(m), []string{"pkg/a/a.go", "pkg/a/a_test.go"}; !slices.Equal(got, want) {
		t.Fatalf("paths %v, want %v", got, want)
	}
}

func TestEffortChangeMapOfAMainLanding(t *testing.T) {
	ctx := context.Background()
	dir, git, commit := changeMapRepo(t)
	oid := changeMapEffort(t, &waveobj.EffortAutonomy{State: waveobj.EffortAuto_Done, Landing: "main"}, "p")
	ch, err := wstore.CreateChannel(ctx, "change-map", dir)
	if err != nil {
		t.Fatal(err)
	}
	ref := &waveobj.RunEffortRef{EffortOID: oid, ChunkLabel: "c1"}
	addRun := func(r waveobj.Run) {
		t.Helper()
		r.ID = uuid.NewString()
		if err := wstore.AppendRun(ctx, ch.OID, r); err != nil {
			t.Fatal(err)
		}
	}

	// a run landed through its landing tree: its land's merge
	git("checkout", "-q", "-b", "wave/r1")
	commit("landed/l.go")
	git("checkout", "-q", "main")
	commit("noise1.txt")
	git("merge", "--no-ff", "-q", "-m", "land r1", "wave/r1")
	land := git("rev-parse", "HEAD")
	first := git("rev-parse", "HEAD^1")
	addRun(waveobj.Run{EffortRef: ref, DagORef: uuid.NewString(), LandPath: t.TempDir(), Land: &waveobj.RunLand{State: orchestrate.LandState_Landed, Commit: land}})
	commit("noise2.txt")

	// a dag lead on the checkout: its lane merge, the commit on its task's worker
	lane := commit("lane/m.go")
	dag := uuid.NewString()
	addRun(waveobj.Run{ConductorEffort: oid, DagORef: dag})
	addRun(waveobj.Run{DagORef: dag, TaskId: "t-1", EndCommit: lane})

	// a landing-tree run whose land is held: its lane merge sits on its own branch, so counts nothing
	held := commit("held/h.go")
	heldDag := uuid.NewString()
	addRun(waveobj.Run{EffortRef: ref, DagORef: heldDag, LandPath: t.TempDir(), Land: &waveobj.RunLand{State: orchestrate.LandState_Held}})
	addRun(waveobj.Run{DagORef: heldDag, TaskId: "t-1", EndCommit: held})

	// a quick run: every commit in its own range
	quickBase := commit("noise3.txt")
	commit("quick/q1.go")
	quickEnd := commit("quick/q2.go")
	addRun(waveobj.Run{EffortRef: ref, Mode: "quick", BaseCommit: quickBase, EndCommit: quickEnd})
	commit("noise4.txt")

	m := changeMap(t, oid)
	if m.Base != first || m.Head != quickEnd || m.Form != "tips" || m.Commits != 4 {
		t.Fatalf("range %s %s %s, %d commits; want %s %s tips, 4 commits", m.Base, m.Head, m.Form, m.Commits, first, quickEnd)
	}
	if got, want := mapPaths(m), []string{"landed/l.go", "lane/m.go", "quick/q1.go", "quick/q2.go"}; !slices.Equal(got, want) {
		t.Fatalf("paths %v, want %v", got, want)
	}
}

func TestEffortChangeMapOfAMainLandingWithNoCommits(t *testing.T) {
	changeMapRepo(t)
	oid := changeMapEffort(t, &waveobj.EffortAutonomy{State: waveobj.EffortAuto_Done, Landing: "main"}, "p")

	m := changeMap(t, oid)
	if m.Commits != 0 || m.Groups == nil || len(m.Groups) != 0 {
		t.Fatalf("map %+v, want 0 commits and an empty group list", m)
	}
}

func TestEffortChangeMapRefusals(t *testing.T) {
	cases := []struct {
		name    string
		a       *waveobj.EffortAutonomy
		project string
		want    string
	}{
		{"not autonomous", nil, "p", "not autonomous"},
		{"an unregistered project", &waveobj.EffortAutonomy{State: waveobj.EffortAuto_Done, Landing: "main"}, "no-such-project-" + uuid.NewString(), "not a registered project"},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			oid := changeMapEffort(t, c.a, c.project)
			_, err := (&WshServer{}).EffortChangeMapCommand(context.Background(), wshrpc.CommandEffortChangeMapData{EffortOID: oid})
			if err == nil || !strings.Contains(err.Error(), c.want) {
				t.Fatalf("err = %v, want one saying %q", err, c.want)
			}
		})
	}
}
