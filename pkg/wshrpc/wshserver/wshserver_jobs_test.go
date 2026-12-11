// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

package wshserver

import (
	"context"
	"os"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/wavetermdev/waveterm/pkg/agentworker"
	"github.com/wavetermdev/waveterm/pkg/effortstore"
	"github.com/wavetermdev/waveterm/pkg/jobs"
	"github.com/wavetermdev/waveterm/pkg/wavejwt"
	"github.com/wavetermdev/waveterm/pkg/waveobj"
	"github.com/wavetermdev/waveterm/pkg/wshrpc"
	"github.com/wavetermdev/waveterm/pkg/wstore"
)

// seedAgentBlock is a tab holding one block, as an agent's tab is; meta goes on the tab.
func seedAgentBlock(t *testing.T, meta waveobj.MetaMapType) (tabId, blockId string) {
	t.Helper()
	ctx := context.Background()
	tabId, blockId = uuid.NewString(), uuid.NewString()
	if meta == nil {
		meta = waveobj.MetaMapType{}
	}
	if err := wstore.DBInsert(ctx, &waveobj.Tab{OID: tabId, BlockIds: []string{blockId}, Meta: meta}); err != nil {
		t.Fatal(err)
	}
	if err := wstore.DBInsert(ctx, &waveobj.Block{OID: blockId, ParentORef: "tab:" + tabId}); err != nil {
		t.Fatal(err)
	}
	return tabId, blockId
}

// useJobSigningKey lets the server mint a job's token, as wavesrv's boot does.
func useJobSigningKey(t *testing.T) {
	t.Helper()
	kp, err := wavejwt.GenerateKeyPair()
	if err != nil {
		t.Fatal(err)
	}
	if err := wavejwt.SetPrivateKey(kp.PrivateKey); err != nil {
		t.Fatal(err)
	}
}

func waitJobEnded(t *testing.T, oid string) *waveobj.Job {
	t.Helper()
	deadline := time.Now().Add(20 * time.Second)
	for time.Now().Before(deadline) {
		job, err := jobs.Get(context.Background(), oid)
		if err != nil {
			t.Fatal(err)
		}
		if job.LineState != "" {
			return job
		}
		time.Sleep(50 * time.Millisecond)
	}
	t.Fatalf("job %s did not end", oid)
	return nil
}

func TestJobStartRecordsAndRunsWithTheAgentsIdentity(t *testing.T) {
	useJobSigningKey(t)
	prevA := jobs.ToAgent
	jobs.ToAgent = nil
	t.Cleanup(func() { jobs.ToAgent = prevA })
	tabId, blockId := seedAgentBlock(t, waveobj.MetaMapType{agentworker.MetaParentTab: "tab-parent"})
	cwd := t.TempDir()
	command := `touch here; echo "jwt=${WAVETERM_JWT:+set} tab=$WAVETERM_TABID block=${WAVETERM_BLOCKID:-none}"`
	rtn, err := (&WshServer{}).JobStartCommand(context.Background(), wshrpc.CommandJobStartData{BlockId: blockId, Cwd: cwd, Command: command})
	if err != nil {
		t.Fatal(err)
	}
	job := waitJobEnded(t, rtn.JobId)
	if job.TabId != tabId || job.ParentTabId != "tab-parent" || job.Cwd != cwd || job.OutputPath != rtn.OutputPath {
		t.Fatalf("recorded %+v", job)
	}
	out, err := os.ReadFile(rtn.OutputPath)
	if err != nil {
		t.Fatal(err)
	}
	if want := "jwt=set tab=" + tabId + " block=none"; !strings.Contains(string(out), want) {
		t.Fatalf("output %q, want it to hold %q", out, want)
	}
	if _, err := os.Stat(cwd + "/here"); err != nil {
		t.Fatalf("the command did not run in the caller's directory: %v", err)
	}
}

func TestJobStartRefuses(t *testing.T) {
	useJobSigningKey(t)
	_, blockId := seedAgentBlock(t, nil)
	plain := autoEffort(t, waveobj.EffortAutonomy{State: waveobj.EffortAuto_Auto}, 2)
	done := autoEffort(t, waveobj.EffortAutonomy{State: waveobj.EffortAuto_Done}, 2)
	elsewhere := autoEffort(t, waveobj.EffortAutonomy{State: waveobj.EffortAuto_Auto, Conductor: "tab:" + uuid.NewString(), Workspace: uuid.NewString()}, 2)
	ordinary := &waveobj.Effort{Title: "Ordinary", Chunks: []waveobj.EffortChunk{{Label: "c1", Status: "pending"}}}
	if err := effortstore.Create(context.Background(), ordinary); err != nil {
		t.Fatal(err)
	}
	cleanupEffort(t, ordinary.OID)

	ok := wshrpc.CommandJobStartData{BlockId: blockId, Cwd: t.TempDir(), Command: "true"}
	with := func(f func(*wshrpc.CommandJobStartData)) wshrpc.CommandJobStartData {
		d := ok
		f(&d)
		return d
	}
	cases := []struct {
		name string
		data wshrpc.CommandJobStartData
		want string
	}{
		{"a caller with no block", with(func(d *wshrpc.CommandJobStartData) { d.BlockId = "" }), "WAVETERM_BLOCKID"},
		{"no command", with(func(d *wshrpc.CommandJobStartData) { d.Command = "  " }), "command"},
		{"count without total", with(func(d *wshrpc.CommandJobStartData) { d.Count = "step" }), "--total"},
		{"total without count", with(func(d *wshrpc.CommandJobStartData) { d.Total = 3 }), "--count"},
		{"a chunk with no initiative", with(func(d *wshrpc.CommandJobStartData) { d.Chunk = "c1" }), "--chunk"},
		{"an unknown initiative", with(func(d *wshrpc.CommandJobStartData) { d.EffortOID, d.Chunk = uuid.NewString(), "c1" }), "unknown"},
		{"an initiative that is not autonomous", with(func(d *wshrpc.CommandJobStartData) { d.EffortOID, d.Chunk = ordinary.OID, "c1" }), "not autonomous"},
		{"a done initiative", with(func(d *wshrpc.CommandJobStartData) { d.EffortOID, d.Chunk = done.OID, "c1" }), "done"},
		{"an initiative hosted elsewhere", with(func(d *wshrpc.CommandJobStartData) { d.EffortOID, d.Chunk = elsewhere.OID, "c1" }), "another machine"},
		{"a chunk the initiative lacks", with(func(d *wshrpc.CommandJobStartData) { d.EffortOID, d.Chunk = plain.OID, "c9" }), "c9"},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			before, err := jobs.All(context.Background())
			if err != nil {
				t.Fatal(err)
			}
			_, err = (&WshServer{}).JobStartCommand(context.Background(), tc.data)
			if err == nil || !strings.Contains(err.Error(), tc.want) {
				t.Fatalf("err %v, want a refusal naming %q", err, tc.want)
			}
			after, err := jobs.All(context.Background())
			if err != nil {
				t.Fatal(err)
			}
			if len(after) != len(before) {
				t.Fatalf("a refused start recorded a job (%d -> %d)", len(before), len(after))
			}
		})
	}
}

func TestJobStartTakesAChunkOfALiveInitiative(t *testing.T) {
	useJobSigningKey(t)
	prevC, prevA := jobs.ToConductor, jobs.ToAgent
	jobs.ToConductor, jobs.ToAgent = nil, nil
	t.Cleanup(func() { jobs.ToConductor, jobs.ToAgent = prevC, prevA })
	_, blockId := seedAgentBlock(t, nil)
	e := autoEffort(t, waveobj.EffortAutonomy{State: waveobj.EffortAuto_Kickoff}, 2)
	rtn, err := (&WshServer{}).JobStartCommand(context.Background(), wshrpc.CommandJobStartData{
		BlockId: blockId, Cwd: t.TempDir(), Command: "true", EffortOID: e.OID, Chunk: "c2",
	})
	if err != nil {
		t.Fatal(err)
	}
	job := waitJobEnded(t, rtn.JobId)
	if job.EffortOID != e.OID || job.Chunk != "c2" {
		t.Fatalf("recorded effort %q chunk %q", job.EffortOID, job.Chunk)
	}
}
