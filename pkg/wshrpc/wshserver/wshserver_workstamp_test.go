// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

package wshserver

import (
	"context"
	"testing"

	"github.com/google/uuid"
	"github.com/wavetermdev/waveterm/pkg/waveobj"
	"github.com/wavetermdev/waveterm/pkg/wshrpc"
	"github.com/wavetermdev/waveterm/pkg/wstore"
)

func TestSetWorkStampKeepsTheNewerStamp(t *testing.T) {
	ctx := context.Background()
	blockId := uuid.NewString()
	if err := wstore.DBInsert(ctx, &waveobj.Block{OID: blockId, ParentORef: "tab:" + uuid.NewString()}); err != nil {
		t.Fatal(err)
	}
	oref := waveobj.ORef{OType: waveobj.OType_Block, OID: blockId}
	stamp := func(d wshrpc.CommandSetWorkStampData) waveobj.MetaMapType {
		t.Helper()
		d.ORef = oref
		if err := (&WshServer{}).SetWorkStampCommand(ctx, d); err != nil {
			t.Fatal(err)
		}
		block, err := wstore.DBMustGet[*waveobj.Block](ctx, blockId)
		if err != nil {
			t.Fatal(err)
		}
		return block.Meta
	}
	check := func(step string, meta waveobj.MetaMapType, edit, commit float64, branch string) {
		t.Helper()
		if got := meta.GetFloat(waveobj.MetaKey_AgentLastEditTs, 0); got != edit {
			t.Errorf("%s: lasteditts = %v, want %v", step, got, edit)
		}
		if got := meta.GetFloat(waveobj.MetaKey_AgentLastCommitTs, 0); got != commit {
			t.Errorf("%s: lastcommitts = %v, want %v", step, got, commit)
		}
		if got := meta.GetString(waveobj.MetaKey_AgentLastCommitBranch, ""); got != branch {
			t.Errorf("%s: lastcommitbranch = %q, want %q", step, got, branch)
		}
	}
	check("edit", stamp(wshrpc.CommandSetWorkStampData{EditTs: 100}), 100, 0, "")
	check("commit", stamp(wshrpc.CommandSetWorkStampData{CommitTs: 200, CommitBranch: "feat/b"}), 100, 200, "feat/b")
	check("later edit", stamp(wshrpc.CommandSetWorkStampData{EditTs: 300}), 300, 200, "feat/b")
	// the first edit's and an earlier commit's hooks land late: the newer stamps and their branch stay
	check("late edit", stamp(wshrpc.CommandSetWorkStampData{EditTs: 100}), 300, 200, "feat/b")
	check("late commit", stamp(wshrpc.CommandSetWorkStampData{CommitTs: 150, CommitBranch: "feat/a"}), 300, 200, "feat/b")
	// a newer commit outside a linked worktree clears the branch with its own ts
	check("main commit", stamp(wshrpc.CommandSetWorkStampData{CommitTs: 400}), 300, 400, "")
}
