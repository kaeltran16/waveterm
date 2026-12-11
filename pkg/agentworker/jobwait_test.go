// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

package agentworker

import (
	"context"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/wavetermdev/waveterm/pkg/agentmsg"
	"github.com/wavetermdev/waveterm/pkg/baseds"
	"github.com/wavetermdev/waveterm/pkg/blockcontroller"
	"github.com/wavetermdev/waveterm/pkg/consult"
	"github.com/wavetermdev/waveterm/pkg/jobs"
	"github.com/wavetermdev/waveterm/pkg/memgate"
	"github.com/wavetermdev/waveterm/pkg/orchestrate"
	"github.com/wavetermdev/waveterm/pkg/util/jobobject"
	"github.com/wavetermdev/waveterm/pkg/waveobj"
)

// runningJob stores a plain job the agent in tabId started that still runs.
func runningJob(t *testing.T, tabId string) *waveobj.Job {
	t.Helper()
	job := &waveobj.Job{Command: "make bench", TabId: tabId, StartedTs: time.Now().UnixMilli()}
	if err := jobs.Insert(context.Background(), job); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { jobs.Delete(context.Background(), job.OID) })
	return job
}

// endJob records the job exited, its line owed, as the runner does, and routes the line.
func endJob(t *testing.T, oid string) *waveobj.Job {
	t.Helper()
	job, err := jobs.Update(context.Background(), oid, func(j *waveobj.Job) error {
		j.End, j.EndedTs, j.LineState = jobs.EndExited, time.Now().UnixMilli(), jobs.LineOwed
		j.Line = "job " + oid[:8] + " exited 0 after 1h00m: make bench\nok"
		return nil
	})
	if err != nil {
		t.Fatal(err)
	}
	jobs.Ended(context.Background(), job)
	return job
}

// compactions records each compaction sent in place of typing /compact.
func compactions(t *testing.T) *[]delivery {
	t.Helper()
	sent := &[]delivery{}
	prev := compactSession
	compactSession = func(blockId, instructions string) { *sent = append(*sent, delivery{blockId, instructions}) }
	t.Cleanup(func() { compactSession = prev })
	return sent
}

// reportContext feeds the agent's status line usage: tokens in a 200k window.
func reportContext(blockId string, tokens int) {
	const window = 200_000
	NoteStatus(context.Background(), &baseds.AgentStatusData{
		ORef:  waveobj.MakeORef(waveobj.OType_Block, blockId).String(),
		Ts:    time.Now().UnixMilli(),
		Usage: &baseds.AgentUsage{ContextPct: float64(tokens) * 100 / window, ContextMax: window},
	})
}

// parkedWorker seeds a running claude worker of a running parent, owing its notice and able to resume, with a plain
// job it started running.
func parkedWorker(t *testing.T, f *lifeFakes) (parentBlock, tabId, blockId string, job *waveobj.Job) {
	t.Helper()
	isolateGate(t)
	parentTab, parentBlock := f.agent(t, "", false)
	tabId, blockId = seedWorker(t,
		waveobj.MetaMapType{MetaParentTab: parentTab, metaTabHarness: "claude"},
		waveobj.MetaMapType{
			waveobj.MetaKey_Controller: blockcontroller.BlockController_Cmd,
			waveobj.MetaKey_CmdCwd:     t.TempDir(),
			waveobj.MetaKey_CmdArgs:    []string{"--session-id", "sess-1", "the task"},
			waveobj.MetaKey_CmdEnv:     map[string]any{consult.PromptCacheTTLEnv: consult.ShortSessionCacheTTL},
			MetaSessionId:              "sess-1",
			"agent:baseargs":           []string{},
			MetaNoticeOwed:             true,
		})
	f.running[blockId] = true
	t.Cleanup(func() { memgate.ReleaseOwner(jobobject.Owner{Kind: jobobject.OwnerKind_Block, Id: blockId}) })
	job = runningJob(t, tabId)
	f.report(t, blockId, baseds.AgentState_Working, baseds.AgentHook_UserPromptSubmit)
	f.report(t, blockId, baseds.AgentState_Idle, baseds.AgentHook_Stop)
	return parentBlock, tabId, blockId, job
}

func TestWorkerParkedOnItsJobStopsPastItsCacheWithoutANotice(t *testing.T) {
	f := fakeLife(t)
	parentBlock, tabId, blockId, _ := parkedWorker(t, f)

	if got := f.deliveredTo(parentBlock); len(got) != 0 {
		t.Fatalf("the parent got %q while the worker's job runs", got)
	}
	f.now = f.now.Add(orchestrate.WorkerCacheTTL - time.Minute)
	sweepIdle(context.Background())
	if !armed(t, blockId) {
		t.Fatal("a parked worker was stopped inside its cache's lifetime")
	}

	f.now = f.now.Add(time.Minute)
	sweepIdle(context.Background())

	if armed(t, blockId) {
		t.Error("a parked worker idle past its cache still runs")
	}
	if !tabExists(t, tabId) {
		t.Error("the parked worker's tab is gone")
	}
	if !blockMeta(t, blockId).GetBool(MetaNoticeOwed, false) {
		t.Error("the parked worker's notice is no longer owed")
	}
	if got := f.deliveredTo(parentBlock); len(got) != 0 {
		t.Errorf("the parent got %q from the parked worker's stop", got)
	}
}

func TestJobLineResumesTheParkedWorkerWhoseTurnThenNotifiesItsParent(t *testing.T) {
	f := fakeLife(t)
	starts := stubStart(t, nil)
	parentBlock, tabId, blockId, job := parkedWorker(t, f)
	f.now = f.now.Add(orchestrate.WorkerCacheTTL)
	sweepIdle(context.Background())

	ended := endJob(t, job.OID)

	if want := (startCall{tabId, blockId}); len(*starts) != 1 || (*starts)[0] != want {
		t.Fatalf("starts = %+v, want the worker resumed once in its own tab %+v", *starts, want)
	}
	if args := blockMeta(t, blockId).GetStringList(waveobj.MetaKey_CmdArgs); len(args) == 0 || args[len(args)-1] != ended.Line {
		t.Fatalf("args = %q, want the job's line as the prompt", args)
	}

	f.now = f.now.Add(time.Second)
	f.report(t, blockId, baseds.AgentState_Working, baseds.AgentHook_UserPromptSubmit)
	f.report(t, blockId, baseds.AgentState_Idle, baseds.AgentHook_Stop)

	got := f.deliveredTo(parentBlock)
	if len(got) != 1 || !agentmsg.IsAgentMessage(got[0]) || !strings.Contains(got[0], tabId) {
		t.Fatalf("the parent got %q, want the worker's usual notice once", got)
	}
	if armed(t, blockId) {
		t.Error("the worker still runs after its notice")
	}
}

func TestAgentWaitingOnItsJobIsCompactedNearItsCacheExpiry(t *testing.T) {
	workerWindow := orchestrate.WorkerCacheTTL - 2*time.Minute
	longWindow := consult.LongSessionCacheLife - 5*time.Minute
	cases := []struct {
		name      string
		topLevel  bool
		longCache bool
		conductor bool
		harness   string
		tokens    int
		jobEnded  bool
		state     string
		idleFor   time.Duration
		compacted bool
	}{
		{name: "claude worker over 100k", tokens: 120_000, idleFor: workerWindow, compacted: true},
		{name: "claude worker under 100k", tokens: 90_000, idleFor: workerWindow},
		{name: "claude worker whose job ended", tokens: 120_000, jobEnded: true, idleFor: workerWindow},
		{name: "pi worker", harness: "pi", tokens: 120_000, idleFor: workerWindow},
		{name: "working worker", tokens: 120_000, state: baseds.AgentState_Working, idleFor: workerWindow},
		{name: "worker idle before its window", tokens: 120_000, idleFor: workerWindow - time.Minute},
		{name: "top-level agent on the long cache", topLevel: true, longCache: true, tokens: 120_000, idleFor: longWindow, compacted: true},
		{name: "top-level agent on the long cache before its window", topLevel: true, longCache: true, tokens: 120_000, idleFor: longWindow - time.Minute},
		{name: "top-level agent on the short cache", topLevel: true, tokens: 120_000, idleFor: workerWindow, compacted: true},
		{name: "conductor", topLevel: true, longCache: true, conductor: true, tokens: 120_000, idleFor: longWindow},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			f := fakeLife(t)
			sent := compactions(t)
			tabMeta := waveobj.MetaMapType{metaTabHarness: "claude"}
			if tc.harness != "" {
				tabMeta[metaTabHarness] = tc.harness
			}
			if !tc.topLevel {
				parentTab, _ := f.agent(t, "", false)
				tabMeta[MetaParentTab] = parentTab
			}
			if tc.conductor {
				tabMeta[waveobj.MetaKey_SessionConductor] = "effort:x"
			}
			ttl := consult.ShortSessionCacheTTL
			if tc.longCache {
				ttl = consult.LongSessionCacheTTL
			}
			tabId, blockId := seedWorker(t, tabMeta, waveobj.MetaMapType{
				waveobj.MetaKey_Controller: blockcontroller.BlockController_Cmd,
				waveobj.MetaKey_CmdEnv:     map[string]any{consult.PromptCacheTTLEnv: ttl},
			})
			f.running[blockId] = true
			job := runningJob(t, tabId)
			if tc.jobEnded {
				endJob(t, job.OID)
			}
			reportContext(blockId, tc.tokens)
			state, hook := baseds.AgentState_Idle, baseds.AgentHook_Stop
			if tc.state != "" {
				state, hook = tc.state, baseds.AgentHook_UserPromptSubmit
			}
			f.reportAt(t, blockId, state, hook, f.now.Add(-tc.idleFor))
			f.delivered = nil

			sweepIdle(context.Background())

			if got := len(*sent) == 1 && (*sent)[0] == (delivery{blockId, ""}); got != tc.compacted {
				t.Errorf("compactions %+v, want a plain /compact sent: %v", *sent, tc.compacted)
			}
		})
	}
}

func TestParkedWorkerOverItsFloorIsCompactedOnceBeforeItsStop(t *testing.T) {
	f := fakeLife(t)
	sent := compactions(t)
	_, _, blockId, _ := parkedWorker(t, f)
	reportContext(blockId, 150_000)

	f.now = f.now.Add(orchestrate.WorkerCacheTTL - 2*time.Minute)
	sweepIdle(context.Background())
	f.now = f.now.Add(time.Minute)
	sweepIdle(context.Background())

	if want := []delivery{{blockId, ""}}; !slices.Equal(*sent, want) {
		t.Fatalf("compactions %+v, want one plain /compact %+v", *sent, want)
	}
	if !armed(t, blockId) {
		t.Fatal("the worker was stopped before its cache expired")
	}
	f.now = f.now.Add(time.Minute)
	sweepIdle(context.Background())
	if armed(t, blockId) {
		t.Error("the compacted parked worker still runs past its cache")
	}
}

func TestTopLevelAgentWaitingOnItsJobIsCompactedOnceAndNeverStopped(t *testing.T) {
	f := fakeLife(t)
	sent := compactions(t)
	tabId, blockId := seedWorker(t, waveobj.MetaMapType{metaTabHarness: "claude"}, waveobj.MetaMapType{
		waveobj.MetaKey_Controller: blockcontroller.BlockController_Cmd,
		waveobj.MetaKey_CmdEnv:     map[string]any{consult.PromptCacheTTLEnv: consult.LongSessionCacheTTL},
	})
	f.running[blockId] = true
	runningJob(t, tabId)
	reportContext(blockId, 150_000)
	f.report(t, blockId, baseds.AgentState_Idle, baseds.AgentHook_Stop)

	idleSince := f.now
	for _, at := range []time.Duration{56 * time.Minute, 58 * time.Minute, 2 * time.Hour} {
		f.now = idleSince.Add(at)
		sweepIdle(context.Background())
	}
	if want := []delivery{{blockId, ""}}; !slices.Equal(*sent, want) {
		t.Errorf("compactions %+v, want one plain /compact %+v", *sent, want)
	}
	if !armed(t, blockId) {
		t.Error("a top-level agent waiting on its job was stopped")
	}
}

func TestAgentIsCompactedAgainOnlyAfterItsNextPrompt(t *testing.T) {
	f := fakeLife(t)
	sent := compactions(t)
	tabId, blockId := f.agent(t, "", false)
	runningJob(t, tabId)
	window := orchestrate.WorkerCacheTTL - 2*time.Minute
	reportContext(blockId, 150_000)
	f.reportAt(t, blockId, baseds.AgentState_Idle, baseds.AgentHook_Stop, f.now.Add(-window))
	sweepIdle(context.Background())

	// the compaction runs, ends in a fresh session, and leaves the context large
	f.report(t, blockId, baseds.AgentState_Working, baseds.AgentHook_UserPromptSubmit)
	f.report(t, blockId, baseds.AgentState_Idle, baseds.AgentHook_SessionStart)
	reportContext(blockId, 150_000)
	f.now = f.now.Add(window)
	sweepIdle(context.Background())
	if len(*sent) != 1 {
		t.Fatalf("compactions %+v, want one inside the idle stretch", *sent)
	}

	f.report(t, blockId, baseds.AgentState_Working, baseds.AgentHook_UserPromptSubmit)
	reportContext(blockId, 150_000)
	f.report(t, blockId, baseds.AgentState_Idle, baseds.AgentHook_Stop)
	f.now = f.now.Add(window)
	sweepIdle(context.Background())
	if len(*sent) != 2 {
		t.Errorf("compactions %+v, want a second after its next prompt's idle", *sent)
	}
}
