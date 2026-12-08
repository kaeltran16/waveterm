// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

package effortreport

import (
	"fmt"
	"reflect"
	"testing"

	"github.com/wavetermdev/waveterm/pkg/wshrpc"
)

func TestBuild(t *testing.T) {
	sevenSubs := func() []File {
		var fs []File
		for i, n := range []int{3, 3, 2, 2, 1, 1, 1} {
			for j := range n {
				fs = append(fs, File{Path: fmt.Sprintf("pkg/s%d/f%d.go", i, j), Add: 1})
			}
		}
		return fs
	}
	cases := []struct {
		name  string
		files []File
		check func(t *testing.T, groups []wshrpc.EffortChangeGroup)
	}{
		{"code and test in one folder", []File{{Path: "frontend/app/x.tsx", Add: 3, Del: 1}, {Path: "frontend/app/x.test.tsx", Add: 5}},
			func(t *testing.T, groups []wshrpc.EffortChangeGroup) {
				want := []wshrpc.EffortChangeGroup{{Name: "frontend/", Code: 1, Test: 1, Add: 8, Del: 1,
					Top:   []wshrpc.EffortChangeSub{{Name: "app", Files: 2}},
					Paths: []string{"frontend/app/x.test.tsx", "frontend/app/x.tsx"}}}
				if !reflect.DeepEqual(groups, want) {
					t.Fatalf("groups = %+v, want %+v", groups, want)
				}
			}},
		{"a go test file", []File{{Path: "pkg/a/b_test.go"}}, func(t *testing.T, groups []wshrpc.EffortChangeGroup) {
			if g := groups[0]; g.Test != 1 || g.Code != 0 {
				t.Fatalf("group = %+v, want one test", g)
			}
		}},
		{"a cdp scenario", []File{{Path: "scripts/cdp/s.mjs"}}, func(t *testing.T, groups []wshrpc.EffortChangeGroup) {
			if g := groups[0]; g.Name != "scripts/" || g.Test != 1 || g.Code != 0 {
				t.Fatalf("group = %+v, want one test in scripts/", g)
			}
		}},
		{"other test suffixes", []File{{Path: "a/x.test.ts"}, {Path: "a/y.test.mjs"}, {Path: "a/z.ts"}}, func(t *testing.T, groups []wshrpc.EffortChangeGroup) {
			if g := groups[0]; g.Test != 2 || g.Code != 1 {
				t.Fatalf("group = %+v, want two tests and one code file", g)
			}
		}},
		{"a top-level file", []File{{Path: "package.json"}}, func(t *testing.T, groups []wshrpc.EffortChangeGroup) {
			want := []wshrpc.EffortChangeGroup{{Name: "(root)", Code: 1,
				Top: []wshrpc.EffortChangeSub{{Name: "package.json", Files: 1}}, Paths: []string{"package.json"}}}
			if !reflect.DeepEqual(groups, want) {
				t.Fatalf("groups = %+v, want %+v", groups, want)
			}
		}},
		{"top subfolders cut to three segments", []File{{Path: "frontend/app/view/agents/a.tsx"}, {Path: "frontend/app/view/agents/deep/b.tsx"},
			{Path: "frontend/c.ts"}}, func(t *testing.T, groups []wshrpc.EffortChangeGroup) {
			want := []wshrpc.EffortChangeSub{{Name: "app/view/agents", Files: 2}, {Name: "c.ts", Files: 1}}
			if !reflect.DeepEqual(groups[0].Top, want) {
				t.Fatalf("top = %+v, want %+v", groups[0].Top, want)
			}
		}},
		{"subfolders at two depths stay apart", []File{{Path: "pkg/wshrpc/wshserver/a.go"}, {Path: "pkg/wshrpc/wshserver/b.go"},
			{Path: "pkg/wshrpc/c.go"}}, func(t *testing.T, groups []wshrpc.EffortChangeGroup) {
			want := []wshrpc.EffortChangeSub{{Name: "wshrpc/wshserver", Files: 2}, {Name: "wshrpc", Files: 1}}
			if !reflect.DeepEqual(groups[0].Top, want) {
				t.Fatalf("top = %+v, want %+v", groups[0].Top, want)
			}
		}},
		{"seven subfolders list five", sevenSubs(), func(t *testing.T, groups []wshrpc.EffortChangeGroup) {
			want := []wshrpc.EffortChangeSub{{Name: "s0", Files: 3}, {Name: "s1", Files: 3}, {Name: "s2", Files: 2},
				{Name: "s3", Files: 2}, {Name: "s4", Files: 1}, {Name: "+ 2 more"}}
			if !reflect.DeepEqual(groups[0].Top, want) {
				t.Fatalf("top = %+v, want %+v", groups[0].Top, want)
			}
		}},
		{"groups by file count", []File{{Path: "go.mod"}, {Path: "pkg/a.go"}, {Path: "pkg/b.go"}, {Path: "frontend/a.ts"},
			{Path: "frontend/b.ts"}, {Path: "frontend/c.ts"}}, func(t *testing.T, groups []wshrpc.EffortChangeGroup) {
			var names []string
			for _, g := range groups {
				names = append(names, g.Name)
			}
			if want := []string{"frontend/", "pkg/", "(root)"}; !reflect.DeepEqual(names, want) {
				t.Fatalf("groups %v, want %v", names, want)
			}
		}},
		{"paths most-changed first", []File{{Path: "pkg/small.go", Add: 1}, {Path: "pkg/big.go", Add: 10, Del: 5}, {Path: "pkg/mid.go", Del: 4}},
			func(t *testing.T, groups []wshrpc.EffortChangeGroup) {
				if want := []string{"pkg/big.go", "pkg/mid.go", "pkg/small.go"}; !reflect.DeepEqual(groups[0].Paths, want) {
					t.Fatalf("paths %v, want %v", groups[0].Paths, want)
				}
			}},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			c.check(t, Build(c.files).Groups)
		})
	}
}

func TestBuildTotals(t *testing.T) {
	m := Build([]File{{Path: "pkg/a.go", Add: 3, Del: 1}, {Path: "go.mod", Add: 2, Del: 2}})
	if m.Files != 2 || m.Add != 5 || m.Del != 3 {
		t.Fatalf("totals: %d files +%d -%d, want 2 files +5 -3", m.Files, m.Add, m.Del)
	}
}

func TestBuildOfNothingIsAnEmptyList(t *testing.T) {
	if g := Build(nil).Groups; g == nil || len(g) != 0 {
		t.Fatalf("Build(nil).Groups = %#v, want an empty non-nil list", g)
	}
}

func TestParseNumstat(t *testing.T) {
	cases := []struct {
		name    string
		numstat string
		want    []File
	}{
		{"plain and binary", "3\t1\tpkg/a.go\n-\t-\tassets/x.png\n", []File{{Path: "pkg/a.go", Add: 3, Del: 1}, {Path: "assets/x.png"}}},
		{"a rename in a folder", "2\t0\tpkg/{old => new}/a.go\n", []File{{Path: "pkg/new/a.go", Add: 2}}},
		{"a rename out of a folder", "1\t1\tpkg/{sub => }/a.go\n", []File{{Path: "pkg/a.go", Add: 1, Del: 1}}},
		{"a whole-path rename", "0\t0\told.go => new.go\n", []File{{Path: "new.go"}}},
		{"a path seen twice sums", "1\t2\ta.go\n3\t4\ta.go\n", []File{{Path: "a.go", Add: 4, Del: 6}}},
		{"nothing", "", []File{}},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			if got := ParseNumstat(c.numstat); !reflect.DeepEqual(got, c.want) {
				t.Fatalf("ParseNumstat = %+v, want %+v", got, c.want)
			}
		})
	}
}
