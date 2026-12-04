// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

package brainstormcheck

import (
	"strings"
	"testing"
)

func TestApproveBlocker(t *testing.T) {
	cases := []struct {
		name string
		file string
		want []string // each must appear in the blocker; none means approvable
	}{
		{"every part yours, every builder question answered",
			`{"question":null,"working":null,"run":null,"check":{"yours":[{"a":"yes"}]},"parts":[{"id":"p1","state":"yours"},{"id":"n1","state":"guess","kind":"note"}]}`,
			nil},
		// initiative 6d175339: a conductor's builder answers rewrote confirmed parts, then it sent the line
		{"a builder answer rewrote confirmed parts",
			`{"question":null,"working":null,"run":null,"check":{"yours":[{"a":"yes"}]},"parts":[{"id":"p1","state":"guess","was":"old"},{"id":"p2","state":"guess","was":"old"},{"id":"p3","state":"yours"}]}`,
			[]string{"p1, p2", "brainstorm: keep every change"}},
		{"a builder question unanswered",
			`{"question":null,"working":null,"run":null,"check":{"yours":[{"a":"yes"},{}]},"parts":[{"id":"p1","state":"yours"}]}`,
			[]string{"1 builder question", "brainstorm: builder decide"}},
		{"a guess unconfirmed",
			`{"question":null,"working":null,"run":null,"parts":[{"id":"p1","state":"guess"}]}`,
			[]string{"p1", "brainstorm: confirm every guess"}},
		{"a question open, its own part not counted again",
			`{"question":{"n":4,"part":"p1"},"working":null,"run":null,"parts":[{"id":"p1","state":"asked"},{"id":"p2","state":"open"}]}`,
			[]string{"question 4", "parts p2 are still open"}},
		{"the agent still writing", `{"working":"Writing the spec","parts":[]}`, []string{"still writing"}},
		{"a kickoff with no landing", `{"kickoff":{"landing":null},"parts":[]}`, []string{"landing"}},
		{"a run already took the design", `{"run":"r1","working":"x","parts":[{"id":"p1","state":"guess","was":"old"}]}`, nil},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			got, err := ApproveBlocker([]byte(tc.file))
			if err != nil {
				t.Fatal(err)
			}
			if len(tc.want) == 0 {
				if got != "" {
					t.Fatalf("blocker = %q, want approvable", got)
				}
				return
			}
			for _, w := range tc.want {
				if !strings.Contains(got, w) {
					t.Errorf("blocker = %q, want it to name %q", got, w)
				}
			}
		})
	}
	if _, err := ApproveBlocker([]byte("{")); err == nil {
		t.Error("a broken file read as approvable")
	}
}
