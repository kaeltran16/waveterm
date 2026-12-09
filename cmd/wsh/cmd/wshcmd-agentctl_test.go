// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

package cmd

import "testing"

func TestDroppedPrompt(t *testing.T) {
	text := "add a PostToolUse hook to .claude/settings.json — é"
	cases := []struct {
		name    string
		raw     string
		base64  bool
		want    string
		wantErr bool
	}{
		{name: "raw text, as pi sends it", raw: text, want: text},
		{name: "base64, as the arc mod sends it", raw: "YWRkIGEgUG9zdFRvb2xVc2UgaG9vayB0byAuY2xhdWRlL3NldHRpbmdzLmpzb24g4oCUIMOp", base64: true, want: text},
		{name: "base64 with a trailing newline", raw: "aGk=\r\n", base64: true, want: "hi"},
		{name: "base64 that does not decode", raw: "not base64!", base64: true, wantErr: true},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			got, err := droppedPrompt([]byte(c.raw), c.base64)
			if c.wantErr {
				if err == nil {
					t.Fatalf("got %q, want an error", got)
				}
				return
			}
			if err != nil || got != c.want {
				t.Fatalf("got %q, %v; want %q", got, err, c.want)
			}
		})
	}
}
