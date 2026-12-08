// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

// Package effortreport builds the parts of an initiative's report that are computed rather than filed.
package effortreport

import (
	"cmp"
	"fmt"
	"slices"
	"strconv"
	"strings"

	"github.com/wavetermdev/waveterm/pkg/wshrpc"
)

// RootGroup names the group of the repo's top-level files.
const RootGroup = "(root)"

const (
	maxTopSubs  = 5
	maxSubDepth = 3
)

var testSuffixes = []string{"_test.go", ".test.ts", ".test.tsx", ".test.mjs"}

const scenarioDir = "scripts/cdp/"

// File is one repo-relative path's line counts over the measured range.
type File struct {
	Path string
	Add  int
	Del  int
}

// ParseNumstat reads `git diff --numstat` output (not -z) into per-path counts, a rename under its new path,
// a binary file as 0/0, and a path listed twice summed.
func ParseNumstat(numstat string) []File {
	out := []File{}
	at := map[string]int{}
	for row := range strings.SplitSeq(numstat, "\n") {
		cols := strings.SplitN(strings.TrimRight(row, "\r"), "\t", 3)
		if len(cols) != 3 || cols[2] == "" {
			continue
		}
		add, _ := strconv.Atoi(cols[0]) // "-" (binary) -> 0
		del, _ := strconv.Atoi(cols[1])
		path := renamedTo(cols[2])
		if i, ok := at[path]; ok {
			out[i].Add += add
			out[i].Del += del
			continue
		}
		at[path] = len(out)
		out = append(out, File{Path: path, Add: add, Del: del})
	}
	return out
}

// renamedTo is the new path of numstat's rename forms, "a/{old => new}/b" and "old => new".
func renamedTo(path string) string {
	open, close := strings.Index(path, "{"), strings.LastIndex(path, "}")
	if open >= 0 && close > open {
		if _, to, ok := strings.Cut(path[open+1:close], " => "); ok {
			return strings.ReplaceAll(path[:open]+to+path[close+1:], "//", "/")
		}
	}
	if _, to, ok := strings.Cut(path, " => "); ok {
		return to
	}
	return path
}

// IsTest reports a test file: a Go or vitest test, or a cdp scenario.
func IsTest(path string) bool {
	if strings.HasPrefix(path, scenarioDir) {
		return true
	}
	for _, s := range testSuffixes {
		if strings.HasSuffix(path, s) {
			return true
		}
	}
	return false
}

// Build groups files by top-level folder, most files first, and totals them. The caller fills the range.
func Build(files []File) wshrpc.EffortChangeMap {
	m := wshrpc.EffortChangeMap{Groups: []wshrpc.EffortChangeGroup{}}
	byName := map[string][]File{}
	for _, f := range files {
		m.Files++
		m.Add += f.Add
		m.Del += f.Del
		name, _ := split(f.Path)
		byName[name] = append(byName[name], f)
	}
	for name, fs := range byName {
		m.Groups = append(m.Groups, group(name, fs))
	}
	slices.SortFunc(m.Groups, func(a, b wshrpc.EffortChangeGroup) int {
		return cmp.Or(cmp.Compare(b.Code+b.Test, a.Code+a.Test), cmp.Compare(a.Name, b.Name))
	})
	return m
}

// split cuts a path into its group's name and the rest below it.
func split(path string) (string, string) {
	top, rest, ok := strings.Cut(path, "/")
	if !ok {
		return RootGroup, path
	}
	return top + "/", rest
}

func group(name string, files []File) wshrpc.EffortChangeGroup {
	g := wshrpc.EffortChangeGroup{Name: name, Paths: []string{}}
	subs := map[string]int{}
	for _, f := range files {
		if IsTest(f.Path) {
			g.Test++
		} else {
			g.Code++
		}
		g.Add += f.Add
		g.Del += f.Del
		_, rest := split(f.Path)
		subs[subfolder(rest)]++
	}
	g.Top = topSubs(subs)
	files = slices.Clone(files)
	slices.SortFunc(files, func(a, b File) int {
		return cmp.Or(cmp.Compare(b.Add+b.Del, a.Add+a.Del), cmp.Compare(a.Path, b.Path))
	})
	for _, f := range files {
		g.Paths = append(g.Paths, f.Path)
	}
	return g
}

// subfolder is the directory of rest (a path below its group) cut to maxSubDepth segments; a file directly in
// the group is its own name.
func subfolder(rest string) string {
	i := strings.LastIndex(rest, "/")
	if i < 0 {
		return rest
	}
	segs := strings.Split(rest[:i], "/")
	return strings.Join(segs[:min(len(segs), maxSubDepth)], "/")
}

func topSubs(counts map[string]int) []wshrpc.EffortChangeSub {
	subs := []wshrpc.EffortChangeSub{}
	for name, n := range counts {
		subs = append(subs, wshrpc.EffortChangeSub{Name: name, Files: n})
	}
	slices.SortFunc(subs, func(a, b wshrpc.EffortChangeSub) int {
		return cmp.Or(cmp.Compare(b.Files, a.Files), cmp.Compare(a.Name, b.Name))
	})
	if len(subs) <= maxTopSubs {
		return subs
	}
	more := wshrpc.EffortChangeSub{Name: fmt.Sprintf("+ %d more", len(subs)-maxTopSubs)}
	return append(subs[:maxTopSubs], more)
}
