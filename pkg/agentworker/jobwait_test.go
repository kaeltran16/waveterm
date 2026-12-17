// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

package agentworker

import (
	"context"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/wavetermdev/waveterm/pkg/agentask"
	"github.com/wavetermdev/waveterm/pkg/agentmsg"
	"github.com/wavetermdev/waveterm/pkg/baseds"
	"github.com/wavetermdev/waveterm/pkg/blockcontroller"
	"github.com/wavetermdev/waveterm/pkg/consult"
	"github.com/wavetermdev/waveterm/pkg/jobs"
	"github.com/wavetermdev/waveterm/pkg/memgate"
	"github.com/wavetermdev/waveterm/pkg/orchestrate"
	"github.com/wavetermdev/waveterm/pkg/util/jobobject"
	"github.com/wavetermdev/waveterm/pkg/waveobj"
	"github.com/wavetermdev/waveterm/pkg/wps"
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
		owned     bool
		noPlain   bool
		state     string
		idleFor   time.Duration
		compacted bool
	}{
		{name: "claude worker over 100k", tokens: 120_000, idleFor: workerWindow, compacted: true},
		{name: "claude worker under 100k", tokens: 90_000, idleFor: workerWindow},
		{name: "claude worker whose job ended", tokens: 120_000, jobEnded: true, idleFor: workerWindow},
		{name: "claude worker with only an owned job", tokens: 120_000, owned: true, noPlain: true, idleFor: workerWindow},
		{name: "claude worker with a plain and an owned job", tokens: 120_000, owned: true, idleFor: workerWindow},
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
			if !tc.noPlain {
				job := runningJob(t, tabId)
				if tc.jobEnded {
					endJob(t, job.OID)
				}
			}
			if tc.owned {
				backgroundJob(t, f, tabId, "building")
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

// backgroundJob stores a running owned job of tabId that its worker no longer waits on, started at the fake now.
func backgroundJob(t *testing.T, f *lifeFakes, tabId, lastLine string) *waveobj.Job {
	t.Helper()
	job := &waveobj.Job{Command: "go test ./...", TabId: tabId, Owned: true, StartedTs: f.now.UnixMilli(), LastLine: lastLine}
	if err := jobs.Insert(context.Background(), job); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { jobs.Delete(context.Background(), job.OID) })
	return job
}

func TestProgressLineGoesOncePerIdleStretchJustBeforeTheCacheExpires(t *testing.T) {
	lead := orchestrate.WorkerCacheTTL - time.Minute
	for _, tc := range []struct {
		name    string
		idleFor time.Duration
		want    int
	}{
		{"idle under the lead", lead - time.Second, 0},
		{"idle at the lead", lead, 1},
		{"idle just under the cache's life", orchestrate.WorkerCacheTTL - time.Second, 1},
		{"idle for the cache's life", orchestrate.WorkerCacheTTL, 0},
	} {
		t.Run(tc.name, func(t *testing.T) {
			f := fakeLife(t)
			parentTab, _ := f.agent(t, "", false)
			tabId, blockId := f.agent(t, parentTab, false)
			job := backgroundJob(t, f, tabId, "ok  pkg/foo 3.2s")
			f.reportAt(t, blockId, baseds.AgentState_Idle, baseds.AgentHook_Stop, f.now.Add(-tc.idleFor))

			sweepProgress(context.Background())
			sweepProgress(context.Background())

			got := f.deliveredTo(blockId)
			if len(got) != tc.want {
				t.Fatalf("lines %q, want %d", got, tc.want)
			}
			if tc.want == 1 && (!strings.Contains(got[0], job.OID[:8]) || !strings.Contains(got[0], job.LastLine)) {
				t.Errorf("line %q, want it to name job %s and its newest output %q", got[0], job.OID[:8], job.LastLine)
			}
		})
	}
}

func TestNoProgressLineForAnAgentNotWaitingOnItsBackgroundJob(t *testing.T) {
	for _, tc := range []struct {
		name      string
		attached  bool
		plain     bool
		ended     bool
		working   bool
		asking    bool
		longCache bool
	}{
		{name: "an attached owned job", attached: true},
		{name: "a plain job", plain: true},
		{name: "an ended agent", ended: true},
		{name: "a working agent", working: true},
		{name: "a prompt open", asking: true},
		{name: "a block on the long cache", longCache: true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			f := fakeLife(t)
			parentTab, _ := f.agent(t, "", false)
			ttl := consult.ShortSessionCacheTTL
			if tc.longCache {
				ttl = consult.LongSessionCacheTTL
			}
			tabId, blockId := seedWorker(t, waveobj.MetaMapType{MetaParentTab: parentTab, metaTabHarness: "claude"}, waveobj.MetaMapType{
				waveobj.MetaKey_Controller: blockcontroller.BlockController_Cmd,
				waveobj.MetaKey_CmdEnv:     map[string]any{consult.PromptCacheTTLEnv: ttl},
			})
			f.running[blockId] = true
			switch {
			case tc.plain:
				runningJob(t, tabId)
			case tc.attached:
				attachedJob(t, tabId, false)
			default:
				backgroundJob(t, f, tabId, "building")
			}
			if tc.asking {
				oref := waveobj.MakeORef(waveobj.OType_Block, blockId).String()
				agentask.GlobalRegistry.Set(oref, agentask.PendingAsk{})
				t.Cleanup(func() { agentask.GlobalRegistry.Drop(oref) })
			}
			ev := blockcontroller.AgentStatusEvent(blockId, baseds.AgentState_Idle, "claude", f.now.Add(-(orchestrate.WorkerCacheTTL - time.Minute)).UnixMilli())
			data := ev.Data.(baseds.AgentStatusData)
			data.Hook = baseds.AgentHook_Stop
			if tc.working {
				data.State, data.Hook = baseds.AgentState_Working, baseds.AgentHook_UserPromptSubmit
			}
			if tc.ended {
				data.Hook, data.Ended = "SessionEnd", true
			}
			ev.Data = data
			wps.Broker.Publish(ev)
			// the status alone, for an attached job: NoteStatus would detach it at the turn's end
			if !tc.attached {
				NoteStatus(context.Background(), &data)
			}

			sweepProgress(context.Background())

			if got := f.deliveredTo(blockId); len(got) != 0 {
				t.Errorf("lines %q, want none", got)
			}
		})
	}
}

func TestProgressLinesRunAboutFiftyMinutesFromEachJobsFirst(t *testing.T) {
	const span = 50 * time.Minute
	f := fakeLife(t)
	parentTab, _ := f.agent(t, "", false)
	tabId, blockId := f.agent(t, parentTab, false)
	start := f.now
	first := backgroundJob(t, f, tabId, "first's output")
	var second *waveobj.Job
	var firstAt, secondAt time.Time
	for f.now.Sub(start) < 2*span+30*time.Minute {
		if second == nil && f.now.Sub(start) >= 30*time.Minute {
			second = backgroundJob(t, f, tabId, "second's output")
		}
		f.report(t, blockId, baseds.AgentState_Idle, baseds.AgentHook_Stop)
		f.now = f.now.Add(orchestrate.WorkerCacheTTL - time.Minute)
		if firstAt.IsZero() {
			firstAt = f.now
		}
		if second != nil && secondAt.IsZero() {
			secondAt = f.now
		}
		f.delivered = nil

		sweepProgress(context.Background())

		wantFirst := f.now.Sub(firstAt) < span
		wantSecond := second != nil && f.now.Sub(secondAt) < span
		got := f.deliveredTo(blockId)
		if !wantFirst && !wantSecond {
			if len(got) != 0 {
				t.Fatalf("at %v: lines %q after every job's span", f.now.Sub(start), got)
			}
		} else if len(got) != 1 ||
			strings.Contains(got[0], first.OID[:8]) != wantFirst ||
			(second != nil && strings.Contains(got[0], second.OID[:8]) != wantSecond) {
			t.Fatalf("at %v: lines %q, want one naming the first job %v and the second %v", f.now.Sub(start), got, wantFirst, wantSecond)
		}
		// the line opens a turn the worker ends at once
		f.now = f.now.Add(10 * time.Second)
		f.report(t, blockId, baseds.AgentState_Working, baseds.AgentHook_UserPromptSubmit)
	}
	if secondAt.IsZero() || f.now.Sub(secondAt) < span {
		t.Fatal("the loop ended before the second job's span did")
	}
}
