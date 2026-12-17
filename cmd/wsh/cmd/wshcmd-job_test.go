// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

package cmd

import (
	"reflect"
	"strings"
	"testing"

	"github.com/wavetermdev/waveterm/pkg/wshrpc"
)

func TestJobStartData(t *testing.T) {
	cases := []struct {
		name    string
		args    []string
		dashAt  int
		effort  string
		blockId string
		want    wshrpc.CommandJobStartData
		wantErr string
	}{
		{
			name: "joins the command after --", args: []string{"python", "x.py", "--flag"}, dashAt: 0, blockId: "blk",
			want: wshrpc.CommandJobStartData{BlockId: "blk", Cwd: "/w", Command: "python x.py --flag", Total: 3, Count: "step"},
		},
		{
			name: "a chunk takes the one argument before --", args: []string{"c2", "make", "bench"}, dashAt: 1, effort: "eff-1", blockId: "blk",
			want: wshrpc.CommandJobStartData{BlockId: "blk", Cwd: "/w", Command: "make bench", EffortOID: "eff-1", Chunk: "c2", Total: 3, Count: "step"},
		},
		{
			name: "quotes each argument of an argv, so a script keeps its spaces", args: []string{"bash", "-c", "for i in 1 2; do echo $i; done"}, dashAt: 0, blockId: "blk",
			want: wshrpc.CommandJobStartData{BlockId: "blk", Cwd: "/w", Command: `bash -c "for i in 1 2; do echo \$i; done"`, Total: 3, Count: "step"},
		},
		{
			name: "runs one argument as a script", args: []string{"make && make test"}, dashAt: 0, blockId: "blk",
			want: wshrpc.CommandJobStartData{BlockId: "blk", Cwd: "/w", Command: "make && make test", Total: 3, Count: "step"},
		},
		{name: "no --", args: []string{"make"}, dashAt: -1, blockId: "blk", wantErr: "--"},
		{name: "nothing after --", args: []string{}, dashAt: 0, blockId: "blk", wantErr: "command"},
		{name: "--chunk with no label", args: []string{"make"}, dashAt: 0, effort: "eff-1", blockId: "blk", wantErr: "chunk label"},
		{name: "a label without --chunk", args: []string{"c2", "make"}, dashAt: 1, blockId: "blk", wantErr: "--chunk"},
		{name: "two labels", args: []string{"c1", "c2", "make"}, dashAt: 2, effort: "eff-1", blockId: "blk", wantErr: "one chunk label"},
		{name: "a caller with no block", args: []string{"make"}, dashAt: 0, wantErr: "WAVETERM_BLOCKID"},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			got, err := jobStartData(tc.args, tc.dashAt, tc.effort, 3, "step", tc.blockId, "/w")
			if tc.wantErr != "" {
				if err == nil || !strings.Contains(err.Error(), tc.wantErr) {
					t.Fatalf("err %v, want one naming %q", err, tc.wantErr)
				}
				return
			}
			if err != nil {
				t.Fatal(err)
			}
			if !reflect.DeepEqual(got, tc.want) {
				t.Fatalf("got %+v, want %+v", got, tc.want)
			}
		})
	}
}
