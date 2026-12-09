// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

package wshremote

import (
	"context"
	"os"
	"path/filepath"
	"testing"

	"github.com/wavetermdev/waveterm/pkg/wshrpc"
)

func TestRemoteFileMoveCommand(t *testing.T) {
	tests := []struct {
		name     string
		existing []string
		src      string
		dest     string
		wantErr  bool
		wantName string
	}{
		{name: "case-only rename", existing: []string{"a.txt"}, src: "a.txt", dest: "A.txt", wantName: "A.txt"},
		{name: "onto another existing file", existing: []string{"a.txt", "b.txt"}, src: "a.txt", dest: "b.txt", wantErr: true},
	}
	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			dir := t.TempDir()
			for _, name := range tc.existing {
				if err := os.WriteFile(filepath.Join(dir, name), []byte(name), 0644); err != nil {
					t.Fatal(err)
				}
			}
			uri := func(name string) string { return "wsh://local/" + filepath.Join(dir, name) }

			err := (&ServerImpl{}).RemoteFileMoveCommand(context.Background(), wshrpc.CommandFileCopyData{
				SrcUri:  uri(tc.src),
				DestUri: uri(tc.dest),
			})

			if tc.wantErr {
				if err == nil {
					t.Fatal("move succeeded, want it refused")
				}
				got, _ := os.ReadFile(filepath.Join(dir, tc.dest))
				if string(got) != tc.dest {
					t.Fatalf("destination content = %q, want it untouched", got)
				}
				return
			}
			if err != nil {
				t.Fatalf("move failed: %v", err)
			}
			entries, err := os.ReadDir(dir)
			if err != nil {
				t.Fatal(err)
			}
			if len(entries) != 1 || entries[0].Name() != tc.wantName {
				t.Fatalf("dir holds %v, want only %q", entries, tc.wantName)
			}
		})
	}
}
