// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

package wshserver

import (
	"context"
	"os"
	"path/filepath"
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
		{"attach without owned", with(func(d *wshrpc.CommandJobStartData) { d.Attach = true }), "owned"},
		{"a timeout without owned", with(func(d *wshrpc.CommandJobStartData) { d.Attach, d.TimeoutMs = true, 1000 }), "owned"},
		{"an env without owned", with(func(d *wshrpc.CommandJobStartData) { d.Env = map[string]string{"A": "1"} }), "owned"},
		{"a timeout without attach", with(func(d *wshrpc.CommandJobStartData) { d.Owned, d.TimeoutMs = true, 1000 }), "timeout"},
		{"a timeout below 0", with(func(d *wshrpc.CommandJobStartData) { d.Owned, d.Attach, d.TimeoutMs = true, true, -1 }), "timeout"},
		{"an owned chunk job", with(func(d *wshrpc.CommandJobStartData) { d.Owned, d.EffortOID, d.Chunk = true, plain.OID, "c1" }), "--chunk"},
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

func TestJobStartRunsAnOwnedJobInTheGivenEnv(t *testing.T) {
	useJobSigningKey(t)
	prevA := jobs.ToAgent
	jobs.ToAgent = nil
	t.Cleanup(func() { jobs.ToAgent = prevA })
	tabId, blockId := seedAgentBlock(t, nil)
	t.Setenv("JOBS_TEST_SERVER_ONLY", "server")
	probeDir := t.TempDir()
	if err := os.WriteFile(filepath.Join(probeDir, "arc-probe"), []byte("#!/bin/sh\necho probed\n"), 0o755); err != nil {
		t.Fatal(err)
	}
	env := map[string]string{"JOBS_TEST_FOO": "bar", "WAVETERM_BLOCKID": blockId}
	for _, kv := range os.Environ() {
		name, val, _ := strings.Cut(kv, "=")
		switch {
		case name == "JOBS_TEST_SERVER_ONLY":
		case strings.EqualFold(name, "PATH"):
			env[name] = probeDir + string(os.PathListSeparator) + val
		default:
			env[name] = val
		}
	}
	command := `echo "foo=$JOBS_TEST_FOO server=${JOBS_TEST_SERVER_ONLY:-none} jwt=${WAVETERM_JWT:+set} tab=$WAVETERM_TABID block=${WAVETERM_BLOCKID:-none}"; arc-probe`
	rtn, err := (&WshServer{}).JobStartCommand(context.Background(), wshrpc.CommandJobStartData{
		BlockId: blockId, Cwd: t.TempDir(), Command: command, Owned: true, Attach: true, TimeoutMs: 60000, Env: env,
	})
	if err != nil {
		t.Fatal(err)
	}
	job := waitJobEnded(t, rtn.JobId)
	if !job.Owned || !job.Attached || job.TimeoutMs != 60000 {
		t.Fatalf("recorded Owned %v Attached %v TimeoutMs %d", job.Owned, job.Attached, job.TimeoutMs)
	}
	out, err := os.ReadFile(rtn.OutputPath)
	if err != nil {
		t.Fatal(err)
	}
	want := "foo=bar server=none jwt=set tab=" + tabId + " block=none\nprobed\n"
	if string(out) != want {
		t.Fatalf("output %q, want %q", out, want)
	}
}

func TestJobWaitAnswersWithinTheCallLimit(t *testing.T) {
	useJobSigningKey(t)
	prevA := jobs.ToAgent
	jobs.ToAgent = nil
	t.Cleanup(func() { jobs.ToAgent = prevA })
	_, blockId := seedAgentBlock(t, nil)
	_, otherBlockId := seedAgentBlock(t, nil)
	release := filepath.Join(t.TempDir(), "release")
	command := `echo started; while [ ! -e '` + filepath.ToSlash(release) + `' ]; do sleep 0.1; done`
	ws := &WshServer{}
	rtn, err := ws.JobStartCommand(context.Background(), wshrpc.CommandJobStartData{
		BlockId: blockId, Cwd: t.TempDir(), Command: command, Owned: true, Attach: true,
	})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { os.WriteFile(release, nil, 0o644) })
	deadline := time.Now().Add(20 * time.Second)
	for b, _ := os.ReadFile(rtn.OutputPath); len(b) == 0; b, _ = os.ReadFile(rtn.OutputPath) {
		if time.Now().After(deadline) {
			t.Fatal("the job wrote no output")
		}
		time.Sleep(50 * time.Millisecond)
	}

	start := time.Now()
	got, err := ws.JobWaitCommand(context.Background(), wshrpc.CommandJobWaitData{JobId: rtn.JobId, BlockId: blockId})
	if took := time.Since(start); took > 3500*time.Millisecond {
		t.Fatalf("the wait answered after %s, past the 3 s limit", took)
	}
	if err != nil || got.Job.End != "" || got.Tail != "started" {
		t.Fatalf("got %+v, err %v; want the running job with its tail", got, err)
	}
	if _, err := ws.JobWaitCommand(context.Background(), wshrpc.CommandJobWaitData{JobId: rtn.JobId, BlockId: otherBlockId}); err == nil {
		t.Fatal("a wait from another tab's block was not refused")
	}
}
