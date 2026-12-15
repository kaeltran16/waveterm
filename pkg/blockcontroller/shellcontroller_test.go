// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

package blockcontroller

import (
	"context"
	"maps"
	"runtime"
	"slices"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/wavetermdev/waveterm/pkg/util/shellutil"
	"github.com/wavetermdev/waveterm/pkg/waveobj"
	"github.com/wavetermdev/waveterm/pkg/wstore"
)

func TestCreateCmdStrAndOptsArgv(t *testing.T) {
	args := []string{"-p", `say "hi" $HOME`, ""}
	stored := []any{args[0], args[1], args[2]} // a list as the store reads it back
	tests := []struct {
		name  string
		shell any // cmd:shell, nil when the block does not set it
		want  []string
	}{
		{"cmd:shell false keeps the program and its args", false, append([]string{"claude"}, args...)},
		{"cmd:shell true is a line for the shell", true, nil},
		{"a block that does not say is a line for the shell", nil, nil},
	}
	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			meta := waveobj.MetaMapType{waveobj.MetaKey_Cmd: "claude", waveobj.MetaKey_CmdArgs: stored}
			if tc.shell != nil {
				meta[waveobj.MetaKey_CmdShell] = tc.shell
			}
			_, opts, err := createCmdStrAndOpts("block-1", meta, "", shellutil.ShellType_pwsh)
			if err != nil {
				t.Fatal(err)
			}
			if !slices.Equal(opts.Argv, tc.want) {
				t.Fatalf("Argv = %q, want %q", opts.Argv, tc.want)
			}
		})
	}
}

func TestMergeEnvSources(t *testing.T) {
	type env = map[string]string
	del := waveobj.MetaMap_DeleteSentinel
	tests := []struct {
		name string
		conn string
		// the connection's cmd:env, the env file, the block's cmd:env, the block's override for the connection
		sources [4]env
		want    env
		// the result where names are case-sensitive, when it differs
		wantCaseSensitive env
	}{
		{name: "the env file replaces the connection's, same case",
			sources: [4]env{{"PATH": "conn", "A": "1"}, {"PATH": "file", "B": "2"}},
			want:    env{"PATH": "file", "A": "1", "B": "2"}},
		{name: "the env file replaces the connection's, other case",
			sources:           [4]env{{"PATH": "conn", "A": "1"}, {"Path": "file", "B": "2"}},
			want:              env{"Path": "file", "A": "1", "B": "2"},
			wantCaseSensitive: env{"PATH": "conn", "Path": "file", "A": "1", "B": "2"}},
		{name: "the block's replaces the env file's, same case",
			sources: [4]env{1: {"PATH": "file"}, 2: {"PATH": "block"}},
			want:    env{"PATH": "block"}},
		{name: "the block's replaces the env file's, other case",
			sources:           [4]env{1: {"PATH": "file"}, 2: {"Path": "block"}},
			want:              env{"Path": "block"},
			wantCaseSensitive: env{"PATH": "file", "Path": "block"}},
		{name: "the override replaces the block's, same case",
			sources: [4]env{2: {"PATH": "block"}, 3: {"PATH": "override"}},
			want:    env{"PATH": "override"}},
		{name: "the override replaces the block's, other case",
			sources:           [4]env{2: {"PATH": "block"}, 3: {"Path": "override"}},
			want:              env{"Path": "override"},
			wantCaseSensitive: env{"PATH": "block", "Path": "override"}},
		{name: "a delete, same case",
			sources: [4]env{1: {"PATH": "file", "A": "1"}, 2: {"PATH": del}},
			want:    env{"A": "1"}},
		{name: "a delete, other case",
			sources:           [4]env{1: {"PATH": "file", "A": "1"}, 2: {"Path": del}},
			want:              env{"A": "1"},
			wantCaseSensitive: env{"PATH": "file", "A": "1"}},
		{name: "a source after the delete sets it again",
			sources: [4]env{1: {"PATH": "file"}, 2: {"PATH": del}, 3: {"PATH": "override"}},
			want:    env{"PATH": "override"}},
		{name: "an empty value is kept, it removes an inherited variable later",
			sources: [4]env{1: {"PATH": "file"}, 2: {"PATH": ""}},
			want:    env{"PATH": ""}},
		{name: "two spellings in one source, the first in sort order wins",
			sources:           [4]env{{"path": "conn"}, {"Path": "mixed", "PATH": "upper", "path": "lower"}},
			want:              env{"PATH": "upper"},
			wantCaseSensitive: env{"Path": "mixed", "PATH": "upper", "path": "lower"}},
		{name: "a remote connection's names are case-sensitive",
			conn:    "user@host",
			sources: [4]env{{"PATH": "conn", "A": "1"}, {"Path": "file"}, {"a": del}, {"A": "2"}},
			want:    env{"PATH": "conn", "Path": "file", "A": "2"}},
	}
	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			want := tc.want
			if runtime.GOOS != "windows" && tc.wantCaseSensitive != nil {
				want = tc.wantCaseSensitive
			}
			if got := mergeEnvSources(tc.conn, tc.sources[:]...); !maps.Equal(got, want) {
				t.Fatalf("env = %q, want %q", got, want)
			}
		})
	}
}

// under `pwsh -c` a program's own exit code was lost: the shell ends with 1 for any failure
func TestBlockRecordsItsProgramsExitCode(t *testing.T) {
	if runtime.GOOS != "windows" {
		t.Skip("only Windows starts a program without a shell")
	}
	for _, tc := range []struct {
		line string
		want int
	}{{"exit 0", 0}, {"exit 7", 7}} {
		t.Run(tc.line, func(t *testing.T) {
			ctx := context.Background()
			tab := &waveobj.Tab{OID: uuid.NewString()}
			block := &waveobj.Block{OID: uuid.NewString(), ParentORef: waveobj.MakeORef(waveobj.OType_Tab, tab.OID).String(),
				Meta: waveobj.MetaMapType{
					waveobj.MetaKey_Controller: BlockController_Cmd,
					waveobj.MetaKey_Cmd:        "cmd.exe",
					waveobj.MetaKey_CmdArgs:    []string{"/c", tc.line},
					waveobj.MetaKey_CmdShell:   false,
					waveobj.MetaKey_CmdNoWsh:   true, // no jwt: the tests hold no signing key
				}}
			tab.BlockIds = []string{block.OID}
			if err := wstore.DBInsert(ctx, tab); err != nil {
				t.Fatal(err)
			}
			if err := wstore.DBInsert(ctx, block); err != nil {
				t.Fatal(err)
			}
			t.Cleanup(func() { DestroyBlockController(block.OID) })

			if err := ResyncController(ctx, tab.OID, block.OID, nil, true); err != nil {
				t.Fatal(err)
			}
			for deadline := time.Now().Add(20 * time.Second); GetBlockControllerRuntimeStatus(block.OID).ShellProcStatus != Status_Done; time.Sleep(20 * time.Millisecond) {
				if time.Now().After(deadline) {
					t.Fatal("the block never read done")
				}
			}
			if got := GetBlockControllerRuntimeStatus(block.OID).ShellProcExitCode; got != tc.want {
				t.Fatalf("the block recorded exit code %d, want %d", got, tc.want)
			}
		})
	}
}
