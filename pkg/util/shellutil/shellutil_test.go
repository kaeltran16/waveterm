// Copyright 2025, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

package shellutil

import (
	"os/exec"
	"runtime"
	"slices"
	"testing"
)

func TestUpdateCmdEnv(t *testing.T) {
	tests := []struct {
		name string
		env  []string
		set  map[string]string
		want []string
		// the result where names are case-sensitive, when it differs
		wantCaseSensitive []string
	}{
		{
			name: "same case replaces in place",
			env:  []string{"A=1", "PATH=old", "B=2"},
			set:  map[string]string{"PATH": "new"},
			want: []string{"A=1", "PATH=new", "B=2"},
		},
		{
			name:              "other case replaces in place",
			env:               []string{"A=1", "Path=old", "B=2"},
			set:               map[string]string{"PATH": "new"},
			want:              []string{"A=1", "Path=new", "B=2"},
			wantCaseSensitive: []string{"A=1", "Path=old", "B=2", "PATH=new"},
		},
		{
			name:              "two cases already in the env leave one entry",
			env:               []string{"Path=old", "A=1", "PATH=older"},
			set:               map[string]string{"PATH": "new"},
			want:              []string{"Path=new", "A=1"},
			wantCaseSensitive: []string{"Path=old", "A=1", "PATH=new"},
		},
		{
			name:              "two cases in the update leave one entry",
			env:               []string{"A=1"},
			set:               map[string]string{"Path": "mixed", "PATH": "upper"},
			want:              []string{"A=1", "PATH=upper"},
			wantCaseSensitive: []string{"A=1", "PATH=upper", "Path=mixed"},
		},
		{
			name: "empty value removes",
			env:  []string{"A=1", "PATH=old", "B=2"},
			set:  map[string]string{"PATH": ""},
			want: []string{"A=1", "B=2"},
		},
		{
			name:              "empty value in another case removes",
			env:               []string{"A=1", "Path=old", "B=2"},
			set:               map[string]string{"PATH": ""},
			want:              []string{"A=1", "B=2"},
			wantCaseSensitive: []string{"A=1", "Path=old", "B=2", "PATH="},
		},
		{
			name: "new name is added after untouched entries",
			env:  []string{"B=2", "=C:=C:\\work", "A=1"},
			set:  map[string]string{"NEW": "x"},
			want: []string{"B=2", "=C:=C:\\work", "A=1", "NEW=x"},
		},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			want := tt.want
			if runtime.GOOS != "windows" && tt.wantCaseSensitive != nil {
				want = tt.wantCaseSensitive
			}
			cmd := &exec.Cmd{Env: tt.env}
			UpdateCmdEnv(cmd, tt.set)
			if !slices.Equal(cmd.Env, want) {
				t.Fatalf("env = %q, want %q", cmd.Env, want)
			}
		})
	}
}
