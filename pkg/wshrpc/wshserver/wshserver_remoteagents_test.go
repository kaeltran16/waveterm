// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

package wshserver

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"reflect"
	"sync/atomic"
	"testing"
	"time"

	"github.com/wavetermdev/waveterm/pkg/baseds"
	"github.com/wavetermdev/waveterm/pkg/effortstore"
	"github.com/wavetermdev/waveterm/pkg/remotemode"
	"github.com/wavetermdev/waveterm/pkg/waveobj"
)

func workerRun(oid, tab string, mutate func(*waveobj.Run)) *waveobj.Run {
	run := &waveobj.Run{OID: oid, Phases: []waveobj.RunPhase{{WorkerOrefs: []string{"tab:" + tab}}}}
	mutate(run)
	return run
}

func TestRemoteAgentsMarksRunWorkers(t *testing.T) {
	const (
		tabLead, tabTask, tabReview, tabStage, tabChild, tabPlain = "t-lead", "t-task", "t-review", "t-stage", "t-child", "t-plain"
		blockPrefix                                               = "d0000000-0000-4000-8000-00000000000"
	)
	mk := func(tab, block string) agentTabFacts {
		tf := agentFacts(tab, tab, blockPrefix+block, "claude", baseds.AgentState_Idle)
		tf.HasStream = true
		return tf
	}
	plain := mk(tabPlain, "1")
	lead := mk(tabLead, "2")
	task := mk(tabTask, "3")
	review := mk(tabReview, "4")
	stage := mk(tabStage, "5")
	child := mk(tabChild, "6")
	asking := mk("t-ask", "7")
	asking.OpenAsk = true
	noStream := mk("t-exited", "8")
	noStream.HasStream = false
	waiting := mk("t-wait", "9")
	waiting.Status.State = baseds.AgentState_Waiting
	waiting.Status.Hook = baseds.AgentHook_Notification
	waiting.Status.NotificationType = "permission_prompt"
	waiting.Status.TranscriptPath = "/tmp/wait.jsonl"
	scriptAgents(t, &agentRosterFacts{
		Tabs: []agentTabFacts{plain, lead, task, review, stage, child, asking, noStream, waiting},
		Runs: []*waveobj.Run{
			// a lead's own run has no task, review, stage or parent
			workerRun("run-lead", tabLead, func(r *waveobj.Run) {}),
			workerRun("run-task", tabTask, func(r *waveobj.Run) { r.TaskId = "1" }),
			workerRun("run-review", tabReview, func(r *waveobj.Run) { r.Review = true }),
			workerRun("run-stage", tabStage, func(r *waveobj.Run) { r.StageRole = "verifier" }),
			workerRun("run-child", tabChild, func(r *waveobj.Run) { r.ParentLeadORef = "tab:" + tabLead }),
		},
	})

	agents, err := RemoteAgents(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	byTab := map[string]remotemode.Agent{}
	for _, a := range agents {
		byTab[a.TabId] = a
	}
	if len(byTab) != 9 {
		t.Fatalf("got %d agents, want 9: %+v", len(byTab), agents)
	}
	for tab, want := range map[string]bool{
		tabPlain: false, tabLead: false, tabTask: true, tabReview: true, tabStage: true, tabChild: true,
	} {
		if got := byTab[tab].RunWorker; got != want {
			t.Errorf("%s RunWorker = %v, want %v", tab, got, want)
		}
	}
	if !byTab["t-ask"].OpenAsk || byTab[tabPlain].OpenAsk {
		t.Errorf("OpenAsk: asking=%v plain=%v", byTab["t-ask"].OpenAsk, byTab[tabPlain].OpenAsk)
	}
	if !byTab[tabPlain].HasStream || byTab["t-exited"].HasStream {
		t.Errorf("HasStream: live=%v exited=%v", byTab[tabPlain].HasStream, byTab["t-exited"].HasStream)
	}
	w := byTab["t-wait"]
	if w.Status.State != baseds.AgentState_Waiting || w.Status.NotificationType != "permission_prompt" {
		t.Errorf("waiting status folded: %+v", w.Status)
	}
	if w.TranscriptPath != "/tmp/wait.jsonl" || w.BlockId != blockPrefix+"9" || w.Harness != "claude" {
		t.Errorf("waiting agent = %+v", w)
	}
}

func TestRemoteAgentsSayWhatEachIs(t *testing.T) {
	const tabLead, tabQuick, tabWorker, tabConductor, tabReplaced = "r-lead", "r-quick", "r-worker", "r-conductor", "r-replaced"
	effort := &waveobj.Effort{Title: "Phone app", Autonomy: &waveobj.EffortAutonomy{Conductor: "tab:" + tabConductor}}
	if err := effortstore.Create(context.Background(), effort); err != nil {
		t.Fatal(err)
	}
	tabs := []agentTabFacts{}
	for _, tab := range []string{tabLead, tabQuick, tabWorker, tabConductor, tabReplaced} {
		tabs = append(tabs, agentFacts(tab, tab, "blk-"+tab, "claude", baseds.AgentState_Idle))
	}
	worker, conductor, replaced := &tabs[2], &tabs[3], &tabs[4]
	worker.ParentTab, worker.ShellRunning = tabConductor, false
	for _, tf := range []*agentTabFacts{conductor, replaced} {
		tf.Tab.Meta = waveobj.MetaMapType{waveobj.MetaKey_SessionConductor: "effort:" + effort.OID}
	}
	scriptAgents(t, &agentRosterFacts{
		Tabs: tabs,
		Runs: []*waveobj.Run{
			// a run the conductor started nests under it
			workerRun("run-lead", tabLead, func(r *waveobj.Run) { r.Mode, r.ConductorEffort = "orchestrator", effort.OID }),
			workerRun("run-quick", tabQuick, func(r *waveobj.Run) { r.Mode = "quick" }),
		},
	})
	agents, err := RemoteAgents(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	type facts struct {
		lead, stopped bool
		initiative    remotemode.PhoneInitiative
		parent        string
	}
	got := map[string]facts{}
	for _, a := range agents {
		f := facts{lead: a.Lead, stopped: a.Stopped, parent: a.Parent}
		if a.Initiative != nil {
			f.initiative = *a.Initiative
		}
		got[a.TabId] = f
	}
	want := map[string]facts{
		tabLead: {lead: true, parent: tabConductor}, tabQuick: {}, tabWorker: {stopped: true, parent: tabConductor},
		tabConductor: {initiative: remotemode.PhoneInitiative{Id: effort.OID, Title: "Phone app"}},
		// the initiative has a new conductor since
		tabReplaced: {},
	}
	if !reflect.DeepEqual(got, want) {
		t.Errorf("got %+v, want %+v", got, want)
	}
}

func TestRemoteAgentsKeepsRowWhenTranscriptPathErrors(t *testing.T) {
	scriptAgents(t, &agentRosterFacts{Tabs: []agentTabFacts{agentFacts(agentsTabA, "lead", agentsBlockA, "claude", baseds.AgentState_Idle)}})
	blockTranscriptMeta = func(context.Context, string) (string, error) { return "", errors.New("block store down") }
	agents, err := RemoteAgents(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	if len(agents) != 1 || agents[0].TranscriptPath != "" {
		t.Fatalf("agents = %+v, want the row kept with an empty path", agents)
	}
}

func TestRemoteTranscriptSendsBacklogAndAppends(t *testing.T) {
	path := filepath.Join(t.TempDir(), "s.jsonl")
	if err := os.WriteFile(path, []byte("one\ntwo\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	batches := make(chan []string, 8)
	sendErr := errors.New("phone gone")
	var failNext atomic.Bool
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	done := make(chan error, 1)
	go func() {
		done <- RemoteTranscript(ctx, path, 0, func(lines []string) error {
			if failNext.Load() {
				return sendErr
			}
			batches <- lines
			return nil
		})
	}()

	next := func() []string {
		t.Helper()
		select {
		case b := <-batches:
			return b
		case <-time.After(5 * time.Second):
			t.Fatal("no batch arrived")
			return nil
		}
	}
	if got := next(); !reflect.DeepEqual(got, []string{"one", "two"}) {
		t.Fatalf("backlog = %v", got)
	}
	f, err := os.OpenFile(path, os.O_APPEND|os.O_WRONLY, 0o600)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := f.WriteString("three\n"); err != nil {
		t.Fatal(err)
	}
	f.Close()
	if got := next(); !reflect.DeepEqual(got, []string{"three"}) {
		t.Fatalf("append = %v", got)
	}

	failNext.Store(true)
	f, err = os.OpenFile(path, os.O_APPEND|os.O_WRONLY, 0o600)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := f.WriteString("four\n"); err != nil {
		t.Fatal(err)
	}
	f.Close()
	select {
	case err := <-done:
		if !errors.Is(err, sendErr) {
			t.Fatalf("err = %v, want the send error", err)
		}
	case <-time.After(5 * time.Second):
		t.Fatal("RemoteTranscript did not return after a send error")
	}
}

func TestRemoteTranscriptReturnsNilOnCancel(t *testing.T) {
	path := filepath.Join(t.TempDir(), "s.jsonl")
	if err := os.WriteFile(path, []byte("one\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	ctx, cancel := context.WithCancel(context.Background())
	got := make(chan struct{}, 1)
	done := make(chan error, 1)
	go func() {
		done <- RemoteTranscript(ctx, path, 0, func([]string) error { got <- struct{}{}; return nil })
	}()
	<-got
	cancel()
	select {
	case err := <-done:
		if err != nil {
			t.Fatalf("err = %v, want nil on ctx done", err)
		}
	case <-time.After(5 * time.Second):
		t.Fatal("RemoteTranscript did not return on cancel")
	}
}
